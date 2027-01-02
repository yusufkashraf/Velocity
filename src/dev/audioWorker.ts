/**
 * Offline audio probe + WAV export helpers (browser only, used by scripts/audio.mjs through the
 * Vite dev server). Not part of the production bundle.
 *
 * - measureAll(): spectrum probe for all eight cars at idle / mid / redline, cockpit vs exterior
 *   mix metrics, event counters (crackle, blow-off, upshift pop, limiter, TC) and the measured
 *   per-frame audio update cost with a full grid.
 * - renderCarWavs(carId): idle loop, rev sweep, lift-off crackle and 1-2-3 upshift WAV files.
 */
import { CARS, getCarConfig } from '../vehicles/cars';
import {
  EngineSynth,
  createLimiterChain,
  engineVoiceFor,
  fftMag,
  measureEngineVoice,
  type EngineFrame,
  type EngineMix,
  type EngineSpectrum,
} from '../systems/EngineAudio';
import { GameAudio, type AudioFrame, type OtherCarFrame } from '../systems/Audio';

const CAR_IDS = ['aurelia', 'kestrel', 'hikari', 'vanguard', 'zephyr', 'sovereign', 'amg', 'mclaren'];
const WAV_SR = 22050;

function makeNoise(ctx: BaseAudioContext, seconds = 2): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * seconds);
  const buf = ctx.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    b0 = 0.99765 * b0 + w * 0.099046;
    b1 = 0.963 * b1 + w * 0.2965164;
    b2 = 0.57 * b2 + w * 1.0526913;
    d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.3;
  }
  return buf;
}

interface Analyze {
  peak: number;
  rms: number;
  centroidHz: number;
  highShare: number;
  clipping: number;
}

function analyze(data: Float32Array, sr: number, startSec = 0.4, analyzeSec = 1.0): Analyze {
  const N = 32768;
  const start = Math.min(data.length - N - 1, Math.floor(sr * startSec));
  let peak = 0;
  let clipping = 0;
  for (let i = 0; i < data.length; i++) {
    const a = Math.abs(data[i]);
    if (a > peak) peak = a;
    if (a >= 0.999) clipping++;
  }
  const re = new Float32Array(N);
  const im = new Float32Array(N);
  let mean = 0;
  for (let i = 0; i < N; i++) mean += data[start + i];
  mean /= N;
  let rms = 0;
  for (let i = 0; i < N; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
    const v = (data[start + i] - mean) * w;
    re[i] = v;
    rms += v * v;
  }
  rms = Math.sqrt(rms / N);
  fftMag(re, im);
  const half = N / 2;
  const binHz = sr / N;
  let cn = 0, cd = 0, hi = 0, tot = 0;
  for (let i = 1; i < half; i++) {
    const m = Math.hypot(re[i], im[i]);
    const p = m * m;
    cn += p * i * binHz;
    cd += p;
    tot += p;
    if (i * binHz >= 1000) hi += p;
  }
  void analyzeSec;
  return {
    peak: +peak.toFixed(4),
    rms: +rms.toFixed(5),
    centroidHz: +(cn / Math.max(1e-12, cd)).toFixed(0),
    highShare: +(hi / Math.max(1e-12, tot)).toFixed(3),
    clipping,
  };
}

async function renderStaticMix(cfg: ReturnType<typeof getCarConfig>, rpm: number, throttle: number, mix: EngineMix): Promise<Analyze> {
  const sr = 44100;
  const seconds = 1.6;
  const off = new OfflineAudioContext(1, Math.floor(sr * seconds), sr);
  const nb = makeNoise(off, 2);
  const lim = createLimiterChain(off);
  const synth = new EngineSynth(off, lim.input, engineVoiceFor(cfg), nb);
  synth.setNoise(nb);
  synth.setMix(mix, 0);
  synth.update(0, 1 / 60, {
    rpm, redline: cfg.engine.redlineRpm, torqueCurve: cfg.engine.torqueCurve,
    throttle, shifting: false, limiter: false, speed: 0, gear: 1,
  }, { crackle: false });
  const buf = await off.startRendering();
  synth.dispose();
  return analyze(buf.getChannelData(0), sr);
}

interface FrameProgram {
  seconds: number;
  frame: (t: number, dt: number) => EngineFrame;
  crackle?: boolean;
  /** Parameter update rate for the offline render (default 60 Hz; WAV files use 30 Hz) */
  rate?: number;
}

interface RenderResult {
  data: Float32Array;
  sr: number;
  pops: number;
  bovs: number;
  upshiftPops: number;
}

async function renderProgram(cfg: ReturnType<typeof getCarConfig>, prog: FrameProgram, sr: number): Promise<RenderResult> {
  const off = new OfflineAudioContext(1, Math.floor(sr * prog.seconds), sr);
  const nb = makeNoise(off, 2);
  const lim = createLimiterChain(off);
  const voice = engineVoiceFor(cfg);
  const synth = new EngineSynth(off, lim.input, voice, nb);
  synth.setNoise(nb);
  synth.setMix('exterior', 0);
  const dt = 1 / (prog.rate ?? 60);
  for (let t = 0; t < prog.seconds - 1e-6; t += dt) {
    synth.update(t, dt, prog.frame(t, dt), { crackle: prog.crackle });
  }
  const buf = await off.startRendering();
  const res: RenderResult = {
    data: buf.getChannelData(0), sr,
    pops: synth.pops, bovs: synth.bovs, upshiftPops: synth.upshiftPops,
  };
  synth.dispose();
  return res;
}

function encodeWav16(data: Float32Array, sr: number): Uint8Array {
  const n = data.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const wr = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  wr(0, 'RIFF');
  v.setUint32(4, 36 + n * 2, true);
  wr(8, 'WAVE');
  wr(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, sr, true);
  v.setUint32(28, sr * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  wr(36, 'data');
  v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, data[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(buf);
}

function toBase64(bytes: Uint8Array): string {
  let out = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(bytes.length, i + chunk)) as unknown as number[]);
  }
  return btoa(out);
}

function smootherstep(x: number): number {
  const k = Math.max(0, Math.min(1, x));
  return k * k * k * (k * (k * 6 - 15) + 10);
}

/** Render the four WAV files for one car. */
export async function renderCarWavs(carId: string): Promise<Array<{ file: string; base64: string; seconds: number; peak: number; clipping: number; pops: number; bovs: number; upshiftPops: number }>> {
  const cfg = getCarConfig(carId);
  const e = cfg.engine;
  const idle = e.idleRpm;
  const red = e.redlineRpm;
  const tc = e.torqueCurve;
  const out: Array<{ file: string; base64: string; seconds: number; peak: number; clipping: number; pops: number; bovs: number; upshiftPops: number }> = [];

  // 1) Idle loop: 5 s
  const idleProg: FrameProgram = {
    seconds: 5,
    rate: 30,
    frame: (t) => ({ rpm: idle + Math.sin(t * 6) * 10, redline: red, torqueCurve: tc, throttle: 0.04, shifting: false, limiter: false, speed: 0, gear: 1 }),
    crackle: false,
  };
  // 2) Rev sweep: idle -> redline -> lift -> back to idle (7.8 s)
  const sweepProg: FrameProgram = {
    seconds: 7.8,
    rate: 30,
    frame: (t) => {
      let rpm: number;
      let throttle: number;
      if (t < 0.45) {
        rpm = idle; throttle = 0.04;
      } else if (t < 4.85) {
        const k = (t - 0.45) / 4.4;
        rpm = idle + (red - idle) * (0.35 * k + 0.65 * smootherstep(k));
        throttle = Math.min(1, 0.04 + k * 12);
      } else {
        const k = Math.min(1, (t - 4.85) / 2.7);
        rpm = red - (red - idle) * (1 - Math.pow(1 - k, 2.2));
        throttle = 0;
      }
      const speed = Math.max(0, ((rpm - idle) / Math.max(1, red - idle)) * 58);
      return { rpm, redline: red, torqueCurve: tc, throttle, shifting: false, limiter: false, speed, gear: 3 };
    },
  };
  // 3) Lift-off crackle + blow-off: 4.2 s at 82 % redline, snaps shut at 1.6 s
  const liftProg: FrameProgram = {
    seconds: 4.2,
    rate: 30,
    frame: (t) => {
      const lift = 1.6;
      const top = 0.82 * red;
      const rpm = t < lift ? top : top - (top - 0.42 * red) * smootherstep((t - lift) / 1.6);
      return { rpm, redline: red, torqueCurve: tc, throttle: t < lift ? 1 : 0, shifting: false, limiter: false, speed: 44, gear: 4 };
    },
  };
  // 4) 1-2-3 upshift: full throttle through 1st, 2nd and 3rd with shift cuts and pops (6.2 s)
  const shiftProg: FrameProgram = {
    seconds: 6.2,
    rate: 30,
    frame: () => ({ rpm: idle, redline: red, torqueCurve: tc, throttle: 0, shifting: false, limiter: false, speed: 0, gear: 1 }),
  };
  // Build the upshift program with state (speed integration, shift timers)
  {
    const gearTopSpeed = [17, 25.5, 34, 42, 50, 60];
    let gear = 1;
    let speed = 10;
    let shiftT = 0;
    shiftProg.frame = (_t, dt) => {
      if (shiftT > 0) {
        shiftT -= dt;
        speed += 1.5 * dt;
      } else {
        speed += (4.8 * (1 - speed / 60)) * dt;
      }
      const rpmNow = idle + (speed / gearTopSpeed[gear - 1]) * (red - idle);
      if (shiftT <= 0 && rpmNow >= red * 0.97 && gear < 3) {
        gear++;
        shiftT = 0.12;
      }
      const rpmClamped = shiftT > 0
        ? idle + (speed / gearTopSpeed[gear - 1]) * (red - idle)
        : Math.min(red, rpmNow);
      const shifting = shiftT > 0;
      return {
        rpm: rpmClamped, redline: red, torqueCurve: tc,
        throttle: shifting ? 0 : 1, shifting, limiter: false, speed, gear,
      };
    };
  }

  const jobs: Array<[string, FrameProgram]> = [
    ['idle', idleProg],
    ['rev_sweep', sweepProg],
    ['lift_off', liftProg],
    ['upshift_1_2_3', shiftProg],
  ];
  for (const [name, prog] of jobs) {
    const r = await renderProgram(cfg, prog, WAV_SR);
    const a = analyze(r.data, r.sr, 0.2, 0.8);
    const bytes = encodeWav16(r.data, r.sr);
    out.push({
      file: `${name}.wav`, base64: toBase64(bytes), seconds: prog.seconds,
      peak: a.peak, clipping: a.clipping, pops: r.pops, bovs: r.bovs, upshiftPops: r.upshiftPops,
    });
  }
  return out;
}

/** Event behaviour check: limiter bounce, TC stutter, blow-off and upshift pop for one car. */
async function eventCheck(carId: string): Promise<{
  limiterModDepth: number;
  tcModDepth: number;
  liftPops: number;
  liftBovs: number;
  upshiftPops: number;
}> {
  const cfg = getCarConfig(carId);
  const e = cfg.engine;
  const sr = WAV_SR;
  const base: EngineFrame = { rpm: e.redlineRpm, redline: e.redlineRpm, torqueCurve: e.torqueCurve, throttle: 1, shifting: false, limiter: false, speed: 50, gear: 4 };
  const modDepth = async (over: Partial<EngineFrame>, seconds = 1.0): Promise<number> => {
    const off = new OfflineAudioContext(1, Math.floor(sr * seconds), sr);
    const nb = makeNoise(off, 1);
    const lim = createLimiterChain(off);
    const synth = new EngineSynth(off, lim.input, engineVoiceFor(cfg), nb);
    synth.setNoise(nb);
    const dt = 1 / 60;
    for (let t = 0; t < seconds - 1e-6; t += dt) synth.update(t, dt, { ...base, ...over }, { crackle: false });
    const buf = await off.startRendering();
    synth.dispose();
    const d = buf.getChannelData(0);
    // Envelope modulation: RMS of short 10 ms windows, max/min ratio over the steady half
    const from = Math.floor(d.length * 0.5);
    const win = Math.floor(sr * 0.01);
    let mn = Infinity, mx = 0;
    for (let i = from; i + win < d.length; i += win) {
      let s = 0;
      for (let k = 0; k < win; k++) s += d[i + k] * d[i + k];
      const r = Math.sqrt(s / win);
      if (r < mn) mn = r;
      if (r > mx) mx = r;
    }
    return +((mx - mn) / Math.max(1e-9, mx)).toFixed(3);
  };
  const limiterModDepth = await modDepth({ limiter: true });
  const tcModDepth = await modDepth({ tc: true });
  // Lift-off frame sequence: blow-off + backfire pops
  const lift = await renderProgram(cfg, {
    seconds: 2.0,
    frame: (t) => ({ rpm: e.redlineRpm * 0.85, redline: e.redlineRpm, torqueCurve: e.torqueCurve, throttle: t < 0.7 ? 1 : 0, shifting: false, limiter: false, speed: 44, gear: 4 }),
  }, WAV_SR);
  const up = await renderProgram(cfg, {
    seconds: 1.2,
    frame: (t) => ({ rpm: e.redlineRpm * 0.9, redline: e.redlineRpm, torqueCurve: e.torqueCurve, throttle: t > 0.3 && t < 0.42 ? 0 : 1, shifting: t > 0.3 && t < 0.42, limiter: false, speed: 45, gear: t > 0.3 ? 2 : 1 }),
  }, WAV_SR);
  return { limiterModDepth, tcModDepth, liftPops: lift.pops, liftBovs: lift.bovs, upshiftPops: up.upshiftPops };
}

/** Measure the GameAudio update cost per frame with a full six-car grid (player + 5 opponents). */
async function measureUpdateCost(): Promise<{ avgMs: number; p95Ms: number; perUpdateEngineMs: number; others: number }> {
  const audio = new GameAudio();
  try {
    await audio.resumeAudio();
  } catch {
    // ignore
  }
  const ids = ['aurelia', 'kestrel', 'hikari', 'vanguard', 'zephyr', 'sovereign', 'amg', 'mclaren'];
  const cfg = getCarConfig('aurelia');
  const others: OtherCarFrame[] = ids.slice(1, 6).map((id, i) => {
    const c = getCarConfig(id);
    const ang = (i / 5) * Math.PI * 2;
    return {
      id: `ai${i + 1}`, carId: id, x: Math.cos(ang) * (8 + i * 7), y: 0, z: Math.sin(ang) * (8 + i * 7),
      rpm: c.engine.redlineRpm * (0.5 + 0.08 * i), redline: c.engine.redlineRpm, throttle: 0.8, speed: 40,
      gear: 4, shifting: false, limiter: false, tc: false,
    };
  });
  const frame: AudioFrame = {
    rpm: cfg.engine.redlineRpm * 0.8, redline: cfg.engine.redlineRpm, throttle: 0.9, speed: 52, slip: 0,
    gear: 4, shifting: false, surface: 'asphalt', theme: 'coast', carId: 'aurelia', limiter: false, tc: false,
    cameraMode: 0, listener: { x: 0, y: 1, z: 0, rightX: 1, rightZ: 0 }, others,
  };
  for (let i = 0; i < 120; i++) audio.update(1 / 60, frame);
  const times: number[] = [];
  let engineMs = 0;
  const N = 1200;
  for (let i = 0; i < N; i++) {
    const t0 = performance.now();
    audio.update(1 / 60, frame);
    times.push(performance.now() - t0);
    engineMs += audio.getState().updateMs;
  }
  times.sort((a, b) => a - b);
  const avg = times.reduce((a, b) => a + b, 0) / times.length;
  const st = audio.getState();
  audio.dispose();
  return {
    avgMs: +avg.toFixed(3),
    p95Ms: +times[Math.floor(times.length * 0.95)].toFixed(3),
    perUpdateEngineMs: +(engineMs / N).toFixed(3),
    others: st.otherVoices,
  };
}

/** Run the whole spectrum probe for all eight cars. */
export async function measureAll(): Promise<{
  cars: Array<{ id: string; name: string; redline: number; idleRpm: number; layout: string; character: string; idleSpec: EngineSpectrum; mid: EngineSpectrum; redlineSpec: EngineSpectrum; events: Awaited<ReturnType<typeof eventCheck>>; cockpit: Analyze; exterior: Analyze; mixRatio: { engineDb: number; centroidRatio: number; highRatio: number }; cost: number }>;
  cost: Awaited<ReturnType<typeof measureUpdateCost>>;
}> {
  const cars = [];
  for (const id of CAR_IDS) {
    const cfg = getCarConfig(id);
    const e = cfg.engine;
    const idle = e.idleRpm;
    const mid = Math.round((idle + e.redlineRpm) * 0.5);
    const [si, sm, sr] = await Promise.all([
      measureEngineVoice(cfg, idle, 0.08, false),
      measureEngineVoice(cfg, mid, 1, false),
      measureEngineVoice(cfg, e.redlineRpm, 1, false),
    ]);
    const events = await eventCheck(id);
    const cockpit = await renderStaticMix(cfg, sr_v(e.redlineRpm), 1, 'cockpit');
    const exterior = await renderStaticMix(cfg, sr_v(e.redlineRpm), 1, 'exterior');
    cars.push({
      id, name: cfg.name, redline: e.redlineRpm, idleRpm: idle, layout: engineVoiceFor(cfg).layout, character: engineVoiceFor(cfg).character,
      idleSpec: si, mid: sm, redlineSpec: sr, events, cockpit, exterior,
      mixRatio: {
        engineDb: +(20 * Math.log10(Math.max(1e-9, cockpit.rms / Math.max(1e-9, exterior.rms)))).toFixed(2),
        centroidRatio: +(cockpit.centroidHz / Math.max(1, exterior.centroidHz)).toFixed(2),
        highRatio: +(cockpit.highShare / Math.max(1e-9, exterior.highShare)).toFixed(2),
      },
      cost: 0,
    });
  }
  const cost = await measureUpdateCost();
  return { cars, cost };
}

function sr_v(redline: number): number {
  return Math.round(redline * 0.85);
}

/** Live integration check: player + 5 AI opponents + ghost, panning, distance, mute and volume. */
export async function testGameAudio(): Promise<{
  mix: string;
  others: number;
  audible: number;
  nearGain: number;
  farGain: number;
  rightPan: number;
  leftPan: number;
  mutedMaster: number;
  unmutedMaster: number;
}> {
  const audio = new GameAudio();
  await audio.resumeAudio();
  const cfg = getCarConfig('amg');
  const mkOther = (id: string, carId: string, x: number, z: number): OtherCarFrame => {
    const c = getCarConfig(carId);
    return {
      id, carId, x, y: 0.5, z, rpm: c.engine.redlineRpm * 0.7, redline: c.engine.redlineRpm,
      throttle: 0.9, speed: 45, gear: 4, shifting: false, limiter: false,
    };
  };
  const listener = { x: 0, y: 1, z: 0, rightX: 1, rightZ: 0 };
  const near = mkOther('ai1', 'aurelia', 6, 0);
  const far = mkOther("ai2", "kestrel", 125, 0);
  const left = mkOther('ai3', 'zephyr', -8, 1);
  const right = mkOther('ai4', 'mclaren', 8, 1);
  const frame: AudioFrame = {
    rpm: cfg.engine.redlineRpm * 0.75, redline: cfg.engine.redlineRpm, throttle: 1, speed: 55, slip: 0,
    gear: 4, shifting: false, surface: 'asphalt', theme: 'coast', carId: 'amg', limiter: false, tc: false,
    cameraMode: 0, listener, others: [near, far, left, right],
  };
  // Move the listener so each car becomes ai1 for a reading of its gain/pan
  const readGain = (o: OtherCarFrame): { gain: number; pan: number } => {
    audio.update(1 / 60, { ...frame, others: [o] });
    const st = audio.getState();
    return { gain: st.otherLastGain, pan: st.otherLastPan };
  };
  readGain(near);
  const nearG = readGain(near);
  const farG = readGain(far);
  const leftG = readGain(left);
  const rightG = readGain(right);
  audio.update(1 / 60, { ...frame, cameraMode: 2 });
  const mix = audio.getState().mix;
  audio.setMuted(true);
  audio.update(1 / 60, frame);
  const mutedMaster = audio.getState().masterTarget;
  audio.setMuted(false);
  audio.setVolume(0.5);
  audio.update(1 / 60, frame);
  const st = audio.getState();
  const out = {
    mix, others: st.otherVoices, audible: st.otherAudible,
    nearGain: nearG.gain, farGain: farG.gain, rightPan: rightG.pan, leftPan: leftG.pan,
    mutedMaster: +mutedMaster.toFixed(4), unmutedMaster: +st.masterTarget.toFixed(4), volume: st.volume,
  };
  audio.dispose();
  return out;
}

void CARS;
