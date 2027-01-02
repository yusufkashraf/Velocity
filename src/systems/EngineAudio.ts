/**
 * Per-car engine synthesis (Web Audio, no sample files) and an offline spectrum probe.
 *
 * Each car gets its own "voice" built from its engine layout: the firing frequency comes from
 * rpm and cylinder count (4-stroke: rpm / 60 * cylinders / 2), the harmonic mix, drive
 * (waveshaper distortion), filter brightness, resonance, induction / turbo whistle, overrun
 * crackle and backfire come from the voice table, and the load character follows the car's
 * torque curve and redline.
 *
 * Graph: 7 oscillators (firing order, half order "lope", 2nd order hard square, 3rd order scream,
 * sub 1/4 order, slightly detuned buzz, 1.5 order rasp) -> pre-gain -> asymmetric waveshaper ->
 * low-pass -> two peaking filters (exhaust / intake resonances) -> engine gain.
 * Extras on top: induction hiss (band-passed noise), turbo / supercharger whistle (sine + 2nd
 * harmonic), exhaust scream (high-passed noise at high rpm) and crackle / backfire pops on lift-off.
 */
import type { CarConfig } from '../vehicles/CarConfig';

export interface EngineVoice {
  id: string;
  /** Short description, e.g. "V10 scream" */
  label: string;
  /** Cylinder count (4-stroke firing frequency = rpm / 60 * cylinders / 2) */
  cylinders: number;
  /** Oscillator mix gains: firing (1x), lope (0.5x), hard (2x square), scream (3x), sub (0.25x), buzz (1.013x), rasp (1.5x) */
  fire: number;
  lope: number;
  hard: number;
  scream: number;
  sub: number;
  buzz: number;
  rasp: number;
  /** Waveshaper drive (0..1) and pre-gain into it */
  drive: number;
  preGain: number;
  /** Low-pass cutoff in Hz at idle, plus rpm and throttle contributions */
  cutBase: number;
  cutRpm: number;
  cutThr: number;
  /** Exhaust resonance peak (Hz, dB) and intake resonance peak (Hz, dB) placed on the sum */
  resHz: number;
  resDb: number;
  intakeHz: number;
  intakeDb: number;
  /** Induction noise level (0..1) and turbo / supercharger whistle level (0..1) */
  induction: number;
  turbo: number;
  /** Overrun crackle / backfire level (0..1) */
  crackle: number;
  /** High-rpm exhaust rasp level (0..1) */
  exhaust: number;
  /** Base engine loudness multiplier */
  loud: number;
}

/** One voice per car: the character requested for each engine. */
export const ENGINE_VOICES: Record<string, EngineVoice> = {
  // High-revving screaming V10: bright, hard, lots of upper harmonics, sharp crackle
  aurelia: {
    id: 'aurelia', label: 'V10 scream', cylinders: 10,
    fire: 0.5, lope: 0.1, hard: 0.42, scream: 0.5, sub: 0.1, buzz: 0.2, rasp: 0.26,
    drive: 0.82, preGain: 2.2,
    cutBase: 520, cutRpm: 1900, cutThr: 2600,
    resHz: 1750, resDb: 7, intakeHz: 4200, intakeDb: 5,
    induction: 0.35, turbo: 0.0, crackle: 0.85, exhaust: 0.55, loud: 1.0,
  },
  // Hard flat-six howl: strong firing + 1.5/3rd orders, boxer burble in the half order
  kestrel: {
    id: 'kestrel', label: 'flat-six howl', cylinders: 6,
    fire: 0.55, lope: 0.26, hard: 0.34, scream: 0.46, sub: 0.14, buzz: 0.18, rasp: 0.4,
    drive: 0.86, preGain: 2.4,
    cutBase: 430, cutRpm: 1550, cutThr: 2300,
    resHz: 1150, resDb: 8, intakeHz: 3000, intakeDb: 5,
    induction: 0.3, turbo: 0.0, crackle: 0.75, exhaust: 0.45, loud: 0.95,
  },
  // Turbo-charged rush: softer low end, big induction hiss + whistle, boost builds with throttle
  hikari: {
    id: 'hikari', label: 'turbocharged inline-four', cylinders: 4,
    fire: 0.46, lope: 0.12, hard: 0.34, scream: 0.32, sub: 0.2, buzz: 0.24, rasp: 0.22,
    drive: 0.72, preGain: 2.15,
    cutBase: 360, cutRpm: 1150, cutThr: 1900,
    resHz: 900, resDb: 5, intakeHz: 2400, intakeDb: 6,
    induction: 0.88, turbo: 1.0, crackle: 0.55, exhaust: 0.34, loud: 0.94,
  },
  // Deep lopey pushrod V8: heavy half-order lope at idle, big sub, low filter, loud crackle
  vanguard: {
    id: 'vanguard', label: 'deep lopey V8', cylinders: 8,
    fire: 0.58, lope: 0.52, hard: 0.22, scream: 0.2, sub: 0.42, buzz: 0.16, rasp: 0.16,
    drive: 0.92, preGain: 2.5,
    cutBase: 260, cutRpm: 720, cutThr: 1500,
    resHz: 520, resDb: 8, intakeHz: 1800, intakeDb: 4,
    induction: 0.2, turbo: 0.0, crackle: 1.0, exhaust: 0.4, loud: 1.04,
  },
  // Raspy, buzzy lightweight four: thin sub, strong 2nd/3rd orders and detuned buzz, high cutoff
  zephyr: {
    id: 'zephyr', label: 'angry buzzy inline-four', cylinders: 4,
    fire: 0.42, lope: 0.06, hard: 0.42, scream: 0.5, sub: 0.06, buzz: 0.55, rasp: 0.32,
    drive: 0.86, preGain: 1.8,
    cutBase: 620, cutRpm: 1700, cutThr: 2400,
    resHz: 1500, resDb: 6, intakeHz: 3400, intakeDb: 6,
    induction: 0.55, turbo: 0.0, crackle: 0.72, exhaust: 0.64, loud: 1.04,
  },
  // Smooth big-capacity GT V8: strong low end, rounder filter, lower drive, mellow crackle
  sovereign: {
    id: 'sovereign', label: 'muscular GT V8', cylinders: 8,
    fire: 0.56, lope: 0.32, hard: 0.2, scream: 0.18, sub: 0.34, buzz: 0.12, rasp: 0.14,
    drive: 0.6, preGain: 1.85,
    cutBase: 300, cutRpm: 860, cutThr: 1700,
    resHz: 620, resDb: 6, intakeHz: 2000, intakeDb: 4,
    induction: 0.25, turbo: 0.0, crackle: 0.55, exhaust: 0.32, loud: 1.0,
  },
  // Big naturally aspirated GT3 V8: deep, urgent, crackling on the overrun
  amg: {
    id: 'amg', label: 'GT3 V8', cylinders: 8,
    fire: 0.56, lope: 0.36, hard: 0.24, scream: 0.22, sub: 0.36, buzz: 0.14, rasp: 0.2,
    drive: 0.7, preGain: 2.1,
    cutBase: 300, cutRpm: 900, cutThr: 1800,
    resHz: 580, resDb: 7, intakeHz: 2100, intakeDb: 4,
    induction: 0.24, turbo: 0.0, crackle: 0.7, exhaust: 0.4, loud: 1.0,
  },
  // Twin-turbo flat-plane GT3 V8: sharper, more induction and turbo whistle
  mclaren: {
    id: 'mclaren', label: 'twin-turbo GT3 V8', cylinders: 8,
    fire: 0.54, lope: 0.16, hard: 0.3, scream: 0.3, sub: 0.2, buzz: 0.18, rasp: 0.24,
    drive: 0.7, preGain: 2.1,
    cutBase: 340, cutRpm: 1000, cutThr: 1900,
    resHz: 760, resDb: 6, intakeHz: 2600, intakeDb: 6,
    induction: 0.62, turbo: 0.7, crackle: 0.6, exhaust: 0.38, loud: 0.98,
  },
};

/** Voice for a car config. Unknown cars get a voice scaled from their redline and torque curve. */
export function engineVoiceFor(cfg: Pick<CarConfig, 'id' | 'engine'>): EngineVoice {
  const known = ENGINE_VOICES[cfg.id];
  if (known) return known;
  const e = cfg.engine;
  const peakRpm = e.torqueCurve.reduce((best, p) => (p.torque > best.torque ? p : best), e.torqueCurve[0]).rpm;
  const rev = Math.max(0, Math.min(1, (e.redlineRpm - 6000) / 3000));
  const cyls = e.redlineRpm > 7500 ? 10 : 6;
  return {
    id: cfg.id, label: `${cyls}-cylinder`, cylinders: cyls,
    fire: 0.5, lope: 0.15 + (1 - rev) * 0.25, hard: 0.3, scream: 0.2 + rev * 0.25, sub: 0.2, buzz: 0.15, rasp: 0.2,
    drive: 0.7, preGain: 2.0,
    cutBase: 320 + rev * 200 + (peakRpm / e.redlineRpm) * 200, cutRpm: 700 + rev * 1100, cutThr: 1800,
    resHz: 600 + rev * 900, resDb: 6, intakeHz: 2200 + rev * 1500, intakeDb: 4,
    induction: 0.3, turbo: 0, crackle: 0.6, exhaust: 0.3, loud: 0.95,
  };
}

const VOICE_OSC: Array<{ key: 'fire' | 'lope' | 'hard' | 'scream' | 'sub' | 'buzz' | 'rasp'; mult: number; type: OscillatorType }> = [
  { key: 'fire', mult: 1, type: 'sawtooth' },
  { key: 'lope', mult: 0.5, type: 'sawtooth' },
  { key: 'hard', mult: 2, type: 'square' },
  { key: 'scream', mult: 3, type: 'sawtooth' },
  { key: 'sub', mult: 0.25, type: 'triangle' },
  { key: 'buzz', mult: 1.013, type: 'sawtooth' },
  { key: 'rasp', mult: 1.5, type: 'square' },
];

/** Asymmetric saturation curve (even + odd harmonics, like an exhaust pulse). */
function makeDriveCurve(k: number): Float32Array {
  const n = 2048;
  const curve = new Float32Array(n);
  const norm = Math.tanh(k);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const y = Math.tanh(k * (x + 0.08) * 1.15) / norm - Math.tanh(k * 0.08 * 1.15) / norm;
    curve[i] = Math.max(-1, Math.min(1, y));
  }
  return curve;
}

export interface EngineFrame {
  rpm: number;
  redline: number;
  torqueCurve: Array<{ rpm: number; torque: number }>;
  throttle: number;
  shifting: boolean;
  limiter: boolean;
  speed: number;
  /** False mutes the engine (garage / inactive) */
  active?: boolean;
}

export class EngineSynth {
  readonly voice: EngineVoice;
  private readonly ctx: BaseAudioContext;
  private readonly oscs: OscillatorNode[] = [];
  private readonly gains: GainNode[] = [];
  private readonly pre: GainNode;
  private readonly shaper: WaveShaperNode;
  private readonly lp: BiquadFilterNode;
  private readonly res: BiquadFilterNode;
  private readonly intake: BiquadFilterNode;
  private readonly out: GainNode;
  // Extras
  private readonly noise: AudioBufferSourceNode;
  private readonly indFilter: BiquadFilterNode;
  private readonly indGain: GainNode;
  private readonly exFilter: BiquadFilterNode;
  private readonly exGain: GainNode;
  private readonly turboOsc: OscillatorNode;
  private readonly turboOsc2: OscillatorNode;
  private readonly turboGain: GainNode;
  // State
  private firingHz = 0;
  private prevThrottle = 0;
  private prevRpm = 0;
  private popTimer = 0;
  private readonly peakTq: number;

  constructor(ctx: BaseAudioContext, destination: AudioNode, voice: EngineVoice, noiseBuf: AudioBuffer) {
    this.ctx = ctx;
    this.voice = voice;
    this.peakTq = 400;

    this.pre = ctx.createGain();
    this.pre.gain.value = voice.preGain;
    this.shaper = ctx.createWaveShaper();
    this.shaper.curve = makeDriveCurve(1 + voice.drive * 5) as Float32Array<ArrayBuffer>;
    this.shaper.oversample = '2x';
    this.lp = ctx.createBiquadFilter();
    this.lp.type = 'lowpass';
    this.lp.frequency.value = voice.cutBase;
    this.lp.Q.value = 0.9;
    this.res = ctx.createBiquadFilter();
    this.res.type = 'peaking';
    this.res.frequency.value = voice.resHz;
    this.res.Q.value = 1.1;
    this.res.gain.value = voice.resDb;
    this.intake = ctx.createBiquadFilter();
    this.intake.type = 'peaking';
    this.intake.frequency.value = voice.intakeHz;
    this.intake.Q.value = 1.6;
    this.intake.gain.value = voice.intakeDb;
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.pre.connect(this.shaper).connect(this.lp).connect(this.res).connect(this.intake).connect(this.out).connect(destination);

    for (const spec of VOICE_OSC) {
      const o = ctx.createOscillator();
      o.type = spec.type;
      o.frequency.value = 40 * spec.mult;
      const g = ctx.createGain();
      g.gain.value = voice[spec.key];
      o.connect(g).connect(this.pre);
      o.start();
      this.oscs.push(o);
      this.gains.push(g);
      (o as OscillatorNode & { _mult?: number })._mult = spec.mult;
    }

    // Induction hiss (band-passed noise), exhaust rasp (high-passed noise), turbo whistle
    this.noise = ctx.createBufferSource();
    this.noise.buffer = noiseBuf;
    this.noiseBufRef = noiseBuf;
    this.noise.loop = true;
    this.indFilter = ctx.createBiquadFilter();
    this.indFilter.type = 'bandpass';
    this.indFilter.frequency.value = 320 + voice.induction * 1600 + voice.turbo * 400;
    this.indFilter.Q.value = 0.7;
    this.indGain = ctx.createGain();
    this.indGain.gain.value = 0;
    this.noise.connect(this.indFilter).connect(this.indGain).connect(destination);
    this.exFilter = ctx.createBiquadFilter();
    this.exFilter.type = 'highpass';
    this.exFilter.frequency.value = 2600;
    this.exGain = ctx.createGain();
    this.exGain.gain.value = 0;
    this.noise.connect(this.exFilter).connect(this.exGain).connect(destination);
    this.noise.start();

    this.turboOsc = ctx.createOscillator();
    this.turboOsc.type = 'sine';
    this.turboOsc.frequency.value = 800;
    this.turboOsc2 = ctx.createOscillator();
    this.turboOsc2.type = 'triangle';
    this.turboOsc2.frequency.value = 1600;
    const t2g = ctx.createGain();
    t2g.gain.value = 0.3;
    this.turboGain = ctx.createGain();
    this.turboGain.gain.value = 0;
    this.turboOsc.connect(this.turboGain);
    this.turboOsc2.connect(t2g).connect(this.turboGain).connect(destination);
    this.turboOsc.start();
    this.turboOsc2.start();
  }

  get firing(): number {
    return this.firingHz;
  }

  /** Current target level (for state / tests). */
  level = 0;
  /** Number of crackle / backfire pops scheduled since construction (tests). */
  pops = 0;

  /**
   * Constant-parameter update. `dt` is only used for crackle scheduling on the live graph.
   */
  update(now: number, dt: number, f: EngineFrame, opts: { crackle?: boolean } = {}): void {
    const v = this.voice;
    const on = f.active === false ? 0 : 1;
    const clampedRpm = Math.max(300, Math.min(f.redline + 250, f.rpm));
    const firingHz = (clampedRpm / 60) * (v.cylinders / 2);
    this.firingHz = firingHz;
    const rpmN = Math.max(0, Math.min(1.3, (clampedRpm - 700) / Math.max(1, f.redline - 700)));
    const thr = Math.max(0, Math.min(1, f.throttle));

    // Torque curve: normalised torque at this rpm drives brightness, and its peak location sets
    // the "rev-happy" factor (how early the engine pulls).
    let tq = 0;
    let tqNorm = 1;
    if (f.torqueCurve.length > 1) {
      const tc = f.torqueCurve;
      tq = tc[0].torque;
      for (let i = 1; i < tc.length; i++) {
        if (clampedRpm <= tc[i].rpm) {
          const a = tc[i - 1];
          const b = tc[i];
          const k = (clampedRpm - a.rpm) / Math.max(1, b.rpm - a.rpm);
          tq = a.torque + (b.torque - a.torque) * k;
          break;
        }
        tq = tc[i].torque;
      }
      let maxTq = 0;
      for (const p of tc) maxTq = Math.max(maxTq, p.torque);
      tqNorm = Math.max(0, Math.min(1, tq / Math.max(1, maxTq)));
    }

    for (let i = 0; i < this.oscs.length; i++) {
      const mult = (this.oscs[i] as OscillatorNode & { _mult?: number })._mult ?? 1;
      this.oscs[i].frequency.setTargetAtTime(Math.max(6, firingHz * mult), now, 0.018);
    }
    // Harmonic balance: higher harmonics bloom with rpm and torque (the engine "comes on cam")
    const top = Math.min(1, rpmN);
    this.gains[0].gain.setTargetAtTime(v.fire * (0.8 + 0.3 * tqNorm), now, 0.05);
    this.gains[1].gain.setTargetAtTime(v.lope * (1.15 - 0.45 * top), now, 0.06);
    this.gains[2].gain.setTargetAtTime(v.hard * (0.35 + 0.85 * top + 0.3 * thr), now, 0.05);
    this.gains[3].gain.setTargetAtTime(v.scream * (0.1 + 1.25 * top * top) * (0.6 + 0.5 * tqNorm), now, 0.05);
    this.gains[4].gain.setTargetAtTime(v.sub * (1.1 - 0.35 * top), now, 0.06);
    this.gains[5].gain.setTargetAtTime(v.buzz * (0.5 + 0.6 * top), now, 0.05);
    this.gains[6].gain.setTargetAtTime(v.rasp * (0.25 + 0.9 * top), now, 0.05);

    // Drive: hotter with throttle and rpm
    const drive = 0.75 + 0.65 * thr + 0.35 * top;
    this.pre.gain.setTargetAtTime(v.preGain * drive, now, 0.04);
    // Low-pass opens with rpm and throttle; slightly closes on overrun for exhaust "burbling"
    const cutoff = v.cutBase + top * v.cutRpm + thr * v.cutThr;
    this.lp.frequency.setTargetAtTime(Math.max(120, cutoff), now, 0.045);
    this.res.gain.setTargetAtTime(v.resDb * (0.6 + 0.5 * top), now, 0.06);
    this.intake.gain.setTargetAtTime(v.intakeDb * (0.3 + 0.7 * thr * (0.4 + 0.6 * top)), now, 0.06);

    // Level: idle rumble, load from throttle + rpm + torque; cut on shifts and on the limiter
    const shiftCut = f.shifting ? 0.3 : 1;
    const limitCut = f.limiter ? 0.55 + 0.45 * Math.abs(Math.sin(now * 90)) : 1;
    const lvl = on * (0.05 + 0.115 * thr + 0.05 * top + 0.06 * thr * top * (0.5 + 0.5 * tqNorm)) * v.loud * shiftCut * limitCut;
    this.out.gain.setTargetAtTime(lvl, now, 0.035);
    this.level = lvl;

    // Induction hiss + exhaust scream + turbo whistle
    const ind = on * v.induction * (0.15 * top + 0.85 * thr * (0.25 + 0.75 * top)) * 0.5;
    this.indGain.gain.setTargetAtTime(ind, now, 0.06);
    this.indFilter.frequency.setTargetAtTime(300 + v.induction * 1400 + thr * 1400 + top * 1200, now, 0.08);
    const ex = on * v.exhaust * Math.pow(top, 2.2) * (0.35 + 0.65 * thr) * 0.34;
    this.exGain.gain.setTargetAtTime(ex, now, 0.06);
    const turboN = on * v.turbo * (0.25 + 0.75 * thr) * (0.2 + 0.8 * top);
    this.turboGain.gain.setTargetAtTime(turboN * 0.085, now, 0.09);
    const tf = 650 + top * 2600 + thr * 500;
    this.turboOsc.frequency.setTargetAtTime(tf, now, 0.06);
    this.turboOsc2.frequency.setTargetAtTime(tf * 2.01, now, 0.06);

    // Overrun crackle / backfire pops: throttle lifted, engine turning fast, not shifting
    const overrun = on > 0.5 && thr < 0.08 && rpmN > 0.25 && !f.shifting && !f.limiter;
    if (opts.crackle !== false) {
      if (overrun && v.crackle > 0.05) {
        // Rate rises with rpm; random gaps give the irregular "pop-pop-bang" pattern
        const rate = v.crackle * (3.5 + 11 * top);
        this.popTimer -= dt;
        if (this.popTimer <= 0) {
          this.popTimer = (0.6 + Math.random() * 1.4) / rate;
          const strong = Math.random() < 0.22 || (this.prevThrottle > 0.5 && rpmN > 0.55 && this.prevRpm < 0);
          this.pop(now + Math.random() * 0.02, v.crackle, strong || (this.prevThrottle > 0.5 && rpmN > 0.5));
          if (Math.random() < 0.3) this.pop(now + 0.045 + Math.random() * 0.04, v.crackle * 0.75, false);
          if (Math.random() < 0.14) this.pop(now + 0.1 + Math.random() * 0.05, v.crackle * 0.6, false);
        }
      } else {
        this.popTimer = Math.min(this.popTimer, 0.05);
      }
      // Big backfire when the throttle snaps shut at high rpm
      if (on > 0.5 && this.prevThrottle > 0.45 && thr < 0.08 && clampedRpm > f.redline * 0.52 && v.crackle > 0.2) {
        this.pop(now + 0.015, v.crackle, true);
      }
    }
    this.prevThrottle = thr;
    this.prevRpm = clampedRpm;
    void this.peakTq;
  }

  /** One exhaust pop / backfire: low-mid noise burst with a short thump, through the engine out gain. */
  private pop(when: number, strength: number, big: boolean): void {
    const ctx = this.ctx as AudioContext;
    if (!ctx.createGain) return;
    this.pops++;
    const v = this.voice;
    const t0 = Math.max(when, ctx.currentTime + 0.001);
    const dur = big ? 0.16 + Math.random() * 0.1 : 0.035 + Math.random() * 0.05;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBufRef ?? null;
    if (!src.buffer) return;
    // Pick a random start so consecutive pops do not sound identical
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = (big ? 130 : 190) + Math.random() * (big ? 170 : 280) * (0.5 + v.crackle * 0.5);
    f.Q.value = big ? 0.9 : 1.4;
    const g = ctx.createGain();
    const amp = (big ? 0.55 : 0.28) * (0.45 + 0.55 * strength) * v.loud * 0.6;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(amp, t0 + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0004, t0 + dur);
    src.connect(f).connect(g).connect(this.out);
    src.start(t0, Math.random() * 1.5);
    src.stop(t0 + dur + 0.02);
    if (big) {
      // Low "thump" layer
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(95, t0);
      o.frequency.exponentialRampToValueAtTime(38, t0 + 0.14);
      const og = ctx.createGain();
      og.gain.setValueAtTime(0.0001, t0);
      og.gain.linearRampToValueAtTime(amp * 0.9, t0 + 0.006);
      og.gain.exponentialRampToValueAtTime(0.0004, t0 + 0.19);
      o.connect(og).connect(this.out);
      o.start(t0);
      o.stop(t0 + 0.22);
    }
  }

  private noiseBufRef: AudioBuffer | null = null;
  setNoise(buf: AudioBuffer): void {
    this.noiseBufRef = buf;
    if (!this.noise.buffer) this.noise.buffer = buf;
  }

  dispose(): void {
    try {
      for (const o of this.oscs) o.stop();
      this.noise.stop();
      this.turboOsc.stop();
      this.turboOsc2.stop();
    } catch {
      // already stopped
    }
    this.out.disconnect();
    this.indGain.disconnect();
    this.exGain.disconnect();
    this.turboGain.disconnect();
  }
}

// -----------------------------------------------------------------------------------------------
// Offline spectrum probe: renders the real engine graph for a car at a fixed rpm and measures
// the dominant frequency and the harmonic series relative to the firing frequency.
// -----------------------------------------------------------------------------------------------

function fftMag(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i];
      re[i] = re[j];
      re[j] = t;
      t = im[i];
      im[i] = im[j];
      im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const ur = re[i + j];
        const ui = im[i + j];
        const vr = re[i + j + len / 2] * cr - im[i + j + len / 2] * ci;
        const vi = re[i + j + len / 2] * ci + im[i + j + len / 2] * cr;
        re[i + j] = ur + vr;
        im[i + j] = ui + vi;
        re[i + j + len / 2] = ur - vr;
        im[i + j + len / 2] = ui - vi;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

export interface EngineSpectrum {
  carId: string;
  voice: string;
  cylinders: number;
  rpm: number;
  throttle: number;
  firingHz: number;
  /** Strongest spectral peak (Hz) */
  dominantHz: number;
  /** Dominant peak as an order of the firing frequency (1 = firing, 0.5 = half order, 2 = 2nd ...) */
  dominantOrder: number;
  /** Harmonic amplitudes at orders [0.25, 0.5, 1, 1.5, 2, 3, 4, 6, 8] relative to the strongest one (dB) */
  orders: Array<{ order: number; hz: number; db: number }>;
  /** Spectral centroid (Hz) and RMS level */
  centroidHz: number;
  rms: number;
  /** Total harmonic energy above 1 kHz relative to total (brightness share) */
  highShare: number;
  crackleEvents: number;
}

/**
 * Render the real live engine graph for `cfg.id` at a fixed rpm / throttle in an OfflineAudioContext,
 * run an FFT and report the dominant frequency and the harmonic content.
 */
export async function measureEngineVoice(cfg: CarConfig, rpm: number, throttle = 1, crackle = false): Promise<EngineSpectrum> {
  const voice = engineVoiceFor(cfg);
  const sr = 44100;
  const seconds = 1.4;
  const OAC: typeof OfflineAudioContext =
    window.OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  const off = new OAC(1, Math.floor(sr * seconds), sr);
  const len = sr; // 1 s noise loop
  const nb = off.createBuffer(1, len, sr);
  const d = nb.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * 0.25;
  const synth = new EngineSynth(off, off.destination, voice, nb);
  synth.setNoise(nb);
  synth.update(0, 1 / 60, {
    rpm, redline: cfg.engine.redlineRpm, torqueCurve: cfg.engine.torqueCurve,
    throttle, shifting: false, limiter: false, speed: 0,
  }, { crackle: false });
  const buf = await off.startRendering();
  const data = buf.getChannelData(0);
  const N = 32768;
  const start = Math.floor(sr * 0.4);
  const re = new Float32Array(N);
  const im = new Float32Array(N);
  let mean = 0;
  for (let i = 0; i < N; i++) mean += data[start + i];
  mean /= N;
  let rms = 0;
  for (let i = 0; i < N; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)); // Hann window
    const v = (data[start + i] - mean) * w;
    re[i] = v;
    rms += v * v;
  }
  rms = Math.sqrt(rms / N);
  fftMag(re, im);
  const half = N / 2;
  const binHz = sr / N;
  const mag = new Float32Array(half);
  let peak = 0;
  let peakBin = 0;
  for (let i = 1; i < half; i++) {
    mag[i] = Math.hypot(re[i], im[i]);
    if (mag[i] > mag[peakBin]) peakBin = i;
  }
  peak = mag[peakBin];
  const dominantHz = peakBin * binHz;
  const firingHz = (rpm / 60) * (voice.cylinders / 2);
  const maxAt = (hz: number): number => {
    const c = Math.round(hz / binHz);
    let m = 0;
    for (let k = -2; k <= 2; k++) {
      const b = c + k;
      if (b > 0 && b < half) m = Math.max(m, mag[b]);
    }
    return m;
  };
  const ordersList = [0.25, 0.5, 1, 1.5, 2, 3, 4, 6, 8];
  const orders = ordersList.map((order) => ({
    order,
    hz: +(firingHz * order).toFixed(1),
    db: +(20 * Math.log10(Math.max(1e-9, maxAt(firingHz * order) / peak))).toFixed(1),
  }));
  let centNum = 0;
  let centDen = 0;
  let highE = 0;
  let totE = 0;
  for (let i = 1; i < half; i++) {
    const p = mag[i] * mag[i];
    centNum += p * i * binHz;
    centDen += p;
    totE += p;
    if (i * binHz >= 1000) highE += p;
  }
  const domOrderRaw = firingHz > 0 ? dominantHz / firingHz : 0;
  const nearest = ordersList.reduce((best, o) => (Math.abs(o - domOrderRaw) < Math.abs(best - domOrderRaw) ? o : best), ordersList[0]);
  synth.dispose();
  return {
    carId: cfg.id, voice: voice.label, cylinders: voice.cylinders, rpm, throttle,
    firingHz: +firingHz.toFixed(1),
    dominantHz: +dominantHz.toFixed(1),
    dominantOrder: nearest,
    orders,
    centroidHz: +(centNum / Math.max(1e-12, centDen)).toFixed(0),
    rms: +rms.toFixed(5),
    highShare: +(highE / Math.max(1e-12, totE)).toFixed(3),
    crackleEvents: crackle ? 0 : 0,
  };
}
