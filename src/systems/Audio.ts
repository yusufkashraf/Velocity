/**
 * Browser-synthesised car and environment audio (Web Audio API, no sample files).
 *
 *  - Engine: per-car voice from EngineAudio.ts (firing order from rpm and cylinder count, harmonic
 *    mix, drive, filter, induction / turbo whistle / blow-off, overrun crackle, limiter, TC cut,
 *    gearshift cut + pop, sequential gearbox whine, cockpit / exterior mix).
 *  - Other cars (AI opponents and the ghost): one light 4-oscillator voice per car, pitch / timbre
 *    from that car's own EngineVoice, with distance attenuation and left/right panning.
 *  - Tyre squeal: band-passed noise driven by wheel slip.
 *  - Wind: low-passed noise driven by speed.
 *  - Impacts and gear shifts: short one-shot envelopes.
 *  - Ambient bed per environment: coast waves, forest birds + breeze, city hum, alpine/desert wind.
 *
 * The AudioContext is only created on a user gesture (resumeAudio) and the whole graph runs into
 * one master gain + limiter chain (compressor + soft clip), so volume and mute changes are instant
 * and click-free, and the output cannot clip.
 */

import { EngineSynth, createLimiterChain, engineVoiceFor, type EngineMix, type EngineVoice } from './EngineAudio';
import { getCarConfig } from '../vehicles/cars';

export type AmbientKind = 'coast' | 'forest' | 'city' | 'wind' | 'none';

/** One other car for the engine mix (AI opponent or ghost). World-space position. */
export interface OtherCarFrame {
  id: string;
  carId: string;
  x: number;
  y: number;
  z: number;
  rpm: number;
  redline: number;
  throttle: number;
  speed: number;
  gear: number;
  shifting: boolean;
  limiter: boolean;
  tc?: boolean;
  active?: boolean;
}

/** Camera position and right vector in world space (for panning the other cars). */
export interface AudioListenerFrame {
  x: number;
  y: number;
  z: number;
  rightX: number;
  rightZ: number;
}

export interface AudioFrame {
  rpm: number;
  redline: number;
  throttle: number;
  speed: number; // m/s
  slip: number; // 0..~1.5 combined wheel slip
  gear: number;
  shifting: boolean;
  surface: string;
  theme: string;
  /** Car id (selects the engine voice) */
  carId: string;
  limiter: boolean;
  /** Traction control ignition-cut active */
  tc?: boolean;
  /** 2 = cockpit; other views use the exterior / chase mix */
  cameraMode?: number;
  /** Listener for the other-car panning (camera position + right vector) */
  listener?: AudioListenerFrame;
  /** AI opponents and the ghost */
  others?: OtherCarFrame[];
}

export interface AudioState {
  ctx: 'none' | 'suspended' | 'running' | 'closed' | 'interrupted';
  active: boolean;
  theme: AmbientKind;
  volume: number;
  muted: boolean;
  master: number;
  engine: number;
  squeal: number;
  wind: number;
  road: number;
  ambient: number;
  samples: number;
  shifts: number;
  impacts: number;
  /** Current engine voice (label), cylinder count and firing frequency */
  voice: string;
  cylinders: number;
  firingHz: number;
  pops: number;
  /** Current output mix: cockpit or exterior */
  mix: EngineMix;
  /** Number of other-car voices running and how many are currently within hearing range */
  otherVoices: number;
  otherAudible: number;
  /** Gramma: last other-car attenuation and pan (for tests) */
  otherLastGain: number;
  otherLastPan: number;
  /** Last engine update cost in milliseconds (player + all other cars) */
  updateMs: number;
  /** Target master gain after active / volume / mute (0 when muted or inactive) */
  masterTarget: number;
}

const AMBIENT_BY_THEME: Record<string, AmbientKind> = {
  coast: 'coast',
  scenic: 'coast',
  forest: 'forest',
  rally: 'forest',
  urban: 'city',
  traffic: 'city',
  highway: 'city',
  alpine: 'wind',
  desert: 'wind',
};

export function ambientForTheme(theme: string): AmbientKind {
  return AMBIENT_BY_THEME[theme] ?? 'wind';
}

/** Saturation curve for the light other-car voices. */
function otherDriveCurve(k: number): Float32Array {
  const n = 1024;
  const curve = new Float32Array(n);
  const norm = Math.tanh(k);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.max(-1, Math.min(1, Math.tanh(k * (x + 0.06) * 1.1) / norm));
  }
  return curve;
}

/**
 * Light engine voice for an AI car or the ghost: 4 oscillators (firing, half-order lope, hard 2x,
 * 3x scream) through a waveshaper, low-pass, exhaust resonance, induction noise and a stereo
 * panner + distance gain. Timbre and firing frequency come from that car's own EngineVoice.
 */
class OtherEngine {
  readonly voice: EngineVoice;
  private readonly oscs: OscillatorNode[] = [];
  private readonly oscMults = [1, 0.5, 2, 3];
  private readonly gains: GainNode[] = [];
  private readonly pre: GainNode;
  private readonly lp: BiquadFilterNode;
  private readonly res: BiquadFilterNode;
  private readonly out: GainNode;
  private readonly indFilter: BiquadFilterNode;
  private readonly indGain: GainNode;
  private readonly pan: StereoPannerNode;
  private readonly dist: GainNode;
  private lastGain = 0;
  private lastPan = 0;

  constructor(ctx: AudioContext, destination: AudioNode, voice: EngineVoice, noiseBuf: AudioBuffer) {
    this.voice = voice;
    this.pre = ctx.createGain();
    this.pre.gain.value = voice.preGain * 0.9;
    const shaper = ctx.createWaveShaper();
    shaper.curve = otherDriveCurve(1 + voice.drive * 4) as Float32Array<ArrayBuffer>;
    shaper.oversample = '2x';
    this.lp = ctx.createBiquadFilter();
    this.lp.type = 'lowpass';
    this.lp.frequency.value = voice.cutBase;
    this.lp.Q.value = 0.9;
    this.res = ctx.createBiquadFilter();
    this.res.type = 'peaking';
    this.res.frequency.value = voice.resHz;
    this.res.Q.value = 1.1;
    this.res.gain.value = voice.resDb;
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.pan = ctx.createStereoPanner();
    this.pan.pan.value = 0;
    this.dist = ctx.createGain();
    this.dist.gain.value = 0;
    this.pre.connect(shaper).connect(this.lp).connect(this.res).connect(this.out).connect(this.pan).connect(this.dist).connect(destination);

    const keys: Array<'fire' | 'lope' | 'hard' | 'scream'> = ['fire', 'lope', 'hard', 'scream'];
    for (let i = 0; i < this.oscMults.length; i++) {
      const o = ctx.createOscillator();
      o.type = i === 2 ? 'square' : 'sawtooth';
      o.frequency.value = 60 * this.oscMults[i];
      const g = ctx.createGain();
      g.gain.value = voice[keys[i]];
      o.connect(g).connect(this.pre);
      o.start();
      this.oscs.push(o);
      this.gains.push(g);
    }
    // Induction noise (light)
    const n = ctx.createBufferSource();
    n.buffer = noiseBuf;
    n.loop = true;
    this.indFilter = ctx.createBiquadFilter();
    this.indFilter.type = 'bandpass';
    this.indFilter.frequency.value = 1200;
    this.indFilter.Q.value = 0.8;
    this.indGain = ctx.createGain();
    this.indGain.gain.value = 0;
    n.connect(this.indFilter).connect(this.indGain).connect(this.pan);
    n.start();
    (this as unknown as { noiseSrc: AudioBufferSourceNode }).noiseSrc = n;
  }

  update(now: number, dt: number, f: OtherCarFrame, listener: AudioListenerFrame | undefined, masterActive: number): void {
    const v = this.voice;
    const on = f.active === false ? 0 : 1;
    const rpm = Math.max(300, Math.min(f.redline + 250, f.rpm));
    const firingHz = (rpm / 60) * (v.cylinders / 2);
    const rpmN = Math.max(0, Math.min(1, (rpm - 700) / Math.max(1, f.redline - 700)));
    const thr = Math.max(0, Math.min(1, f.throttle));
    for (let i = 0; i < this.oscs.length; i++) {
      this.oscs[i].frequency.setTargetAtTime(Math.max(6, firingHz * this.oscMults[i]), now, 0.02);
    }
    this.gains[0].gain.setTargetAtTime(v.fire * (0.85 + 0.25 * rpmN), now, 0.05);
    this.gains[1].gain.setTargetAtTime(v.lope * (1.1 - 0.4 * rpmN), now, 0.06);
    this.gains[2].gain.setTargetAtTime(v.hard * (0.35 + 0.8 * rpmN + 0.25 * thr), now, 0.05);
    this.gains[3].gain.setTargetAtTime(v.scream * (0.12 + 1.1 * rpmN * rpmN), now, 0.05);
    this.pre.gain.setTargetAtTime(v.preGain * (0.7 + 0.55 * thr + 0.3 * rpmN), now, 0.04);
    this.lp.frequency.setTargetAtTime(Math.max(160, v.cutBase + rpmN * v.cutRpm + thr * v.cutThr), now, 0.05);
    this.res.gain.setTargetAtTime(v.resDb * (0.6 + 0.4 * rpmN), now, 0.06);

    const shiftCut = f.shifting ? 0.25 : 1;
    const limitCut = f.limiter ? (Math.floor(now * 34) % 2 === 0 ? 1 : 0.2) : 1;
    const tcCut = f.tc ? (Math.floor(now * 48) % 3 === 0 ? 0.35 : 1) : 1;
    const lvl = on * (0.06 + 0.12 * thr + 0.06 * rpmN + 0.03 * thr * rpmN) * v.loud * shiftCut * limitCut * tcCut;
    this.out.gain.setTargetAtTime(lvl, now, f.tc || f.limiter ? 0.008 : 0.035);
    this.indGain.gain.setTargetAtTime(on * v.induction * thr * (0.3 + 0.7 * rpmN) * 0.35, now, 0.06);
    this.indFilter.frequency.setTargetAtTime(900 + v.induction * 1400 + thr * 1100 + rpmN * 900, now, 0.08);

    // Spatialisation: distance attenuation + left/right pan relative to the camera
    let gain = 0;
    let pan = 0;
    if (listener) {
      const dx = f.x - listener.x;
      const dz = f.z - listener.z;
      const d = Math.hypot(dx, dz);
      const near = 4;
      const far = 140;
      if (d < far) {
        // Inverse-power falloff: full level within ~near metres, ~-27 dB at 50 m, silent at 140 m
        const fall = 1 / (1 + Math.pow(Math.max(0, d - near) / 7, 1.35));
        const fade = d > far * 0.75 ? Math.max(0, (far - d) / (far * 0.25)) : 1;
        gain = fall * fade * masterActive;
        pan = d > 0.5 ? Math.max(-1, Math.min(1, (dx * listener.rightX + dz * listener.rightZ) / d)) * 0.9 : 0;
      }
    } else {
      gain = masterActive;
    }
    this.dist.gain.setTargetAtTime(gain, now, 0.05);
    this.pan.pan.setTargetAtTime(pan, now, 0.05);
    this.lastGain = gain;
    this.lastPan = pan;
    void dt;
  }

  get gainNow(): number {
    return this.lastGain;
  }
  get panNow(): number {
    return this.lastPan;
  }

  dispose(): void {
    try {
      for (const o of this.oscs) o.stop();
      const ns = (this as unknown as { noiseSrc?: AudioBufferSourceNode }).noiseSrc;
      ns?.stop();
    } catch {
      // already stopped
    }
    this.dist.disconnect();
    this.pan.disconnect();
  }
}

export class GameAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;

  // Engine
  private engine: EngineSynth | null = null;
  private engineCarId = '';
  private mix: EngineMix = 'exterior';
  private readonly others = new Map<string, OtherEngine>();
  private otherVoices = 0;
  private otherAudible = 0;
  private otherLastGain = 0;
  private otherLastPan = 0;
  private updateMs = 0;

  // Noise-driven layers
  private noiseBuf!: AudioBuffer;
  private squealGain!: GainNode;
  private windGain!: GainNode;
  private windFilter!: BiquadFilterNode;
  private roadGain!: GainNode;
  private roadFilter!: BiquadFilterNode;

  // Ambient
  private theme: AmbientKind = 'none';
  private ambNodes: { gain: GainNode; filter?: BiquadFilterNode; oscs?: OscillatorNode[]; noise?: AudioBufferSourceNode } | null = null;
  private ambKind: AmbientKind | null = null;
  private birdTimer = 1.2;
  private ambPhase = 0;

  private active = true;
  private volume = 0.7;
  private muted = false;
  private samples = 0;
  private shiftCount = 0;
  private impactCount = 0;
  private lastGear = 1;
  private lastShiftT = 0;
  private lastEngine = 0;
  private lastSqueal = 0;
  private lastWind = 0;
  private lastRoad = 0;
  private lastAmb = 0;

  /** Create the graph and resume the context. Must be called from a user gesture handler. */
  async resumeAudio(): Promise<string> {
    try {
      if (!this.ctx) this.build();
      if (this.ctx && this.ctx.state !== 'running') await this.ctx.resume();
    } catch {
      // Audio is optional: a blocked or missing AudioContext must never break the game.
    }
    return this.ctx ? this.ctx.state : 'none';
  }

  setActive(on: boolean): void {
    this.active = on;
    if (!on) this.silenceSource(this.ambNodes);
    this.applyMaster();
  }

  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    this.applyMaster();
  }

  setMuted(m: boolean): void {
    this.muted = m;
    this.applyMaster();
  }

  /** Pause/resume the whole browser audio context (e.g. tab hidden). */
  suspend(): void {
    if (this.ctx && this.ctx.state === 'running') void this.ctx.suspend();
  }

  dispose(): void {
    try {
      this.ctx?.close();
    } catch {
      // ignore
    }
    this.engine?.dispose();
    this.engine = null;
    this.engineCarId = '';
    for (const o of this.others.values()) o.dispose();
    this.others.clear();
    this.ctx = null;
    this.ambNodes = null;
    this.ambKind = null;
  }

  private targetMaster(): number {
    return this.active && !this.muted ? this.volume : 0;
  }

  private applyMaster(): void {
    if (!this.ctx) return;
    this.master.gain.setTargetAtTime(this.targetMaster(), this.ctx.currentTime, 0.04);
  }

  private silenceSource(n: { gain: GainNode } | null): void {
    if (!n || !this.ctx) return;
    n.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
  }

  private build(): void {
    const AC: typeof AudioContext =
      window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;

    this.master = ctx.createGain();
    this.master.gain.value = this.targetMaster();
    const limiter = createLimiterChain(ctx);
    this.master.connect(limiter.input);

    // ---- Shared 2 s white-noise loop (pink-ish) ----
    const len = Math.floor(ctx.sampleRate * 2);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.099046;
      b1 = 0.963 * b1 + w * 0.2965164;
      b2 = 0.57 * b2 + w * 1.0526913;
      d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.22;
    }
    this.noiseBuf = buf;

    const mkLoop = (): AudioBufferSourceNode => {
      const s = ctx.createBufferSource();
      s.buffer = buf;
      s.loop = true;
      return s;
    };

    // Tyre squeal: narrow band-pass around 1.9 kHz, Q high enough to sound like a squeal
    const sq = mkLoop();
    const sqF = ctx.createBiquadFilter();
    sqF.type = 'bandpass';
    sqF.frequency.value = 1850;
    sqF.Q.value = 7.5;
    this.squealGain = ctx.createGain();
    this.squealGain.gain.value = 0;
    sq.connect(sqF).connect(this.squealGain).connect(this.master);
    sq.start();

    // Wind: low-passed noise, cutoff opens with speed
    const wd = mkLoop();
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.windFilter.frequency.value = 500;
    this.windFilter.Q.value = 0.6;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    wd.connect(this.windFilter).connect(this.windGain).connect(this.master);
    wd.start();

    // Road / tyre roar: band-passed noise around 500 Hz that rises with speed
    const rd = mkLoop();
    this.roadFilter = ctx.createBiquadFilter();
    this.roadFilter.type = 'bandpass';
    this.roadFilter.frequency.value = 420;
    this.roadFilter.Q.value = 0.7;
    this.roadGain = ctx.createGain();
    this.roadGain.gain.value = 0;
    rd.connect(this.roadFilter).connect(this.roadGain).connect(this.master);
    rd.start();

    this.setTheme(this.theme);
    this.applyMaster();
  }

  /** Switch the ambient bed. Safe to call every frame (same theme is a no-op). */
  setTheme(theme: string): void {
    this.theme = ambientForTheme(theme);
    if (!this.ctx || this.ambKind === this.theme) return;
    const ctx = this.ctx;
    // Stop the old bed
    if (this.ambNodes) {
      const old = this.ambNodes;
      old.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.25);
      const t = ctx.currentTime + 1.2;
      old.noise?.stop(t);
      old.oscs?.forEach((o) => o.stop(t));
      this.ambNodes = null;
    }
    this.ambKind = this.theme;
    if (this.theme === 'none') return;

    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.connect(this.master);
    const mkLoop = (): AudioBufferSourceNode => {
      const s = ctx.createBufferSource();
      s.buffer = this.noiseBuf;
      s.loop = true;
      s.start();
      return s;
    };

    if (this.theme === 'coast') {
      // Surf: low-passed noise with a slow swell
      const n = mkLoop();
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 520;
      f.Q.value = 0.4;
      n.connect(f).connect(gain);
      this.ambNodes = { gain, filter: f, noise: n };
    } else if (this.theme === 'forest') {
      // Breeze + birds (birds are scheduled in update())
      const n = mkLoop();
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 1100;
      f.Q.value = 0.5;
      n.connect(f).connect(gain);
      this.ambNodes = { gain, filter: f, noise: n };
      this.birdTimer = 0.6;
    } else if (this.theme === 'city') {
      // Low drone (two detuned saws) + a little traffic wash
      const o1 = ctx.createOscillator();
      o1.type = 'sawtooth';
      o1.frequency.value = 55;
      const o2 = ctx.createOscillator();
      o2.type = 'sawtooth';
      o2.frequency.value = 82.6;
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 190;
      const og = ctx.createGain();
      og.gain.value = 0.55;
      o1.connect(og);
      o2.connect(og);
      og.connect(f).connect(gain);
      o1.start();
      o2.start();
      const n = mkLoop();
      const nf = ctx.createBiquadFilter();
      nf.type = 'bandpass';
      nf.frequency.value = 420;
      nf.Q.value = 0.4;
      const ng = ctx.createGain();
      ng.gain.value = 0.5;
      n.connect(nf).connect(ng).connect(gain);
      this.ambNodes = { gain, filter: f, oscs: [o1, o2], noise: n };
    } else {
      // Alpine / desert wind: band-passed noise that wanders
      const n = mkLoop();
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 360;
      f.Q.value = 0.8;
      n.connect(f).connect(gain);
      this.ambNodes = { gain, filter: f, noise: n };
    }
  }

  /** Called every rendered frame with the current car state. */
  update(dt: number, s: AudioFrame): void {
    const step = Math.min(dt, 0.1);
    this.samples++;
    if (!this.ctx || this.ctx.state === 'closed') {
      // Track gear changes even without audio so the first sound is consistent
      if (s.gear !== this.lastGear) this.lastGear = s.gear;
      return;
    }
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const on = this.active ? 1 : 0;

    // ---- Engine (per-car voice: rebuild the synth when the car changes) ----
    if (!this.engine || this.engineCarId !== s.carId) {
      this.engine?.dispose();
      const cfg = getCarConfig(s.carId);
      this.engine = new EngineSynth(ctx, this.master, engineVoiceFor(cfg), this.noiseBuf);
      this.engineCarId = s.carId;
      this.engine.setMix(this.mix, now);
    }
    const tAudio0 = performance.now();
    {
      const cfg = getCarConfig(s.carId);
      const wantMix: EngineMix = s.cameraMode === 2 ? 'cockpit' : 'exterior';
      if (wantMix !== this.mix) {
        this.mix = wantMix;
        this.engine.setMix(wantMix, now);
      }
      this.engine.update(now, step, {
        rpm: s.rpm,
        redline: s.redline,
        torqueCurve: cfg.engine.torqueCurve,
        throttle: s.throttle,
        shifting: s.shifting,
        limiter: s.limiter,
        speed: s.speed,
        gear: s.gear,
        tc: s.tc,
        active: this.active,
      });
      this.lastEngine = this.engine.level;
    }

    // ---- Other cars (AI opponents + ghost): distance attenuation and panning ----
    {
      const list = s.others ?? [];
      const seen = new Set<string>();
      let audible = 0;
      let lastGain = 0;
      let lastPan = 0;
      for (const o of list) {
        seen.add(o.id);
        let oe = this.others.get(o.id);
        if (!oe || oe.voice.id !== o.carId) {
          oe?.dispose();
          oe = new OtherEngine(ctx, this.master, engineVoiceFor(getCarConfig(o.carId)), this.noiseBuf);
          this.others.set(o.id, oe);
        }
        oe.update(now, step, o, s.listener, on);
        if (oe.gainNow > 0.02) audible++;
        if (o.id === 'ai1' || lastGain === 0) {
          lastGain = oe.gainNow;
          lastPan = oe.panNow;
        }
      }
      for (const [id, oe] of this.others) {
        if (!seen.has(id)) {
          oe.dispose();
          this.others.delete(id);
        }
      }
      this.otherVoices = this.others.size;
      this.otherAudible = audible;
      this.otherLastGain = lastGain;
      this.otherLastPan = lastPan;
    }
    this.updateMs = performance.now() - tAudio0;

    // ---- Tyre squeal ----
    const surfSq = s.surface === 'asphalt' ? 1 : s.surface === 'snow' ? 0.35 : 0.2;
    const slip = Math.max(0, s.slip - 0.22);
    const sq = on * surfSq * Math.min(1, slip * 1.5) * (0.35 + Math.min(0.45, s.speed / 60));
    this.squealGain.gain.setTargetAtTime(sq * 0.5, now, 0.05);
    this.lastSqueal = sq;

    // ---- Wind ----
    const sp = Math.abs(s.speed);
    const windCut = 260 + Math.min(1, sp / 60) * 1900;
    this.windFilter.frequency.setTargetAtTime(windCut, now, 0.08);
    const wg = on * Math.min(1, (sp / 62) ** 1.6) * 0.34;
    this.windGain.gain.setTargetAtTime(wg, now, 0.1);
    this.lastWind = wg;

    // ---- Road / tyre noise ----
    const asphalt = s.surface === 'asphalt' ? 1 : s.surface === 'snow' ? 0.55 : 0.8;
    const rg = on * asphalt * Math.min(1, (sp / 68) ** 1.35) * 0.26;
    this.roadFilter.frequency.setTargetAtTime(260 + Math.min(1, sp / 70) * 720, now, 0.1);
    this.roadGain.gain.setTargetAtTime(rg, now, 0.12);
    this.lastRoad = rg;

    // ---- Ambient bed ----
    if (this.ambNodes) {
      const a = this.ambNodes;
      this.ambPhase += step;
      let target = 0;
      if (this.theme === 'coast') {
        // Wave swells about every 6-8 s
        const swell = 0.5 + 0.5 * Math.sin(this.ambPhase * 0.85 + Math.sin(this.ambPhase * 0.31) * 1.6);
        target = (0.045 + swell * 0.13) * on;
        if (a.filter) a.filter.frequency.setTargetAtTime(330 + swell * 520, now, 0.35);
      } else if (this.theme === 'forest') {
        target = 0.055 * on;
        if (a.filter) a.filter.frequency.setTargetAtTime(950 + Math.sin(this.ambPhase * 0.4) * 260, now, 0.5);
      } else if (this.theme === 'city') {
        target = 0.085 * on;
        if (a.filter) a.filter.frequency.setTargetAtTime(170 + Math.sin(this.ambPhase * 0.27) * 40, now, 0.4);
      } else {
        const g = 0.55 + 0.45 * Math.sin(this.ambPhase * 0.5 + Math.sin(this.ambPhase * 0.23) * 1.3);
        target = (0.05 + g * 0.1) * on;
        if (a.filter) a.filter.frequency.setTargetAtTime(280 + g * 420, now, 0.4);
      }
      a.gain.gain.setTargetAtTime(target, now, 0.3);
      this.lastAmb = target;

      // Forest birds: short FM chirps scheduled at random intervals
      if (this.theme === 'forest' && on > 0.5) {
        this.birdTimer -= step;
        if (this.birdTimer <= 0) {
          this.birdTimer = 1.4 + Math.random() * 3.4;
          this.chirp(now + 0.02);
        }
      }
    } else {
      this.lastAmb = 0;
    }

    // ---- Gear shift ----
    if (s.gear !== this.lastGear) {
      // Ignore the tick where shifting starts (it already lowers the engine)
      if (!s.shifting || this.lastShiftT === 0) this.shiftClunk(s.gear > this.lastGear ? 1 : -1);
      this.lastGear = s.gear;
    }
    this.lastShiftT = s.shifting ? 1 : 0;
  }

  /** One or two short bird chirps from a sine oscillator with a quick pitch sweep. */
  private chirp(when: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const notes = Math.random() < 0.4 ? 2 : 1;
    for (let i = 0; i < notes; i++) {
      const t0 = when + i * (0.11 + Math.random() * 0.05);
      const o = ctx.createOscillator();
      o.type = 'sine';
      const base = 2200 + Math.random() * 1600;
      const g = ctx.createGain();
      g.gain.value = 0;
      o.frequency.setValueAtTime(base, t0);
      o.frequency.exponentialRampToValueAtTime(base * (1.25 + Math.random() * 0.5), t0 + 0.045);
      o.frequency.exponentialRampToValueAtTime(base * 0.92, t0 + 0.11);
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(0.045, t0 + 0.018);
      g.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.13);
      o.connect(g).connect(this.master);
      o.start(t0);
      o.stop(t0 + 0.16);
    }
  }

  /** Short mechanical clunk for a gear change. dir: +1 up, -1 down. */
  shiftClunk(dir: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.active) return;
    this.shiftCount++;
    const t0 = ctx.currentTime + 0.01;
    const n = ctx.createBufferSource();
    n.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = dir > 0 ? 520 : 380;
    f.Q.value = 1.8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(0.11, t0 + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0005, t0 + 0.07);
    n.connect(f).connect(g).connect(this.master);
    n.start(t0, Math.random());
    n.stop(t0 + 0.1);
    // Low mechanical thud
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(dir > 0 ? 150 : 110, t0);
    o.frequency.exponentialRampToValueAtTime(55, t0 + 0.08);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.0001, t0);
    og.gain.linearRampToValueAtTime(0.09, t0 + 0.008);
    og.gain.exponentialRampToValueAtTime(0.0005, t0 + 0.1);
    o.connect(og).connect(this.master);
    o.start(t0);
    o.stop(t0 + 0.12);
  }

  /** Impact thump + noise burst. strength 0..1. */
  impact(strength: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.active) return;
    this.impactCount++;
    const k = Math.max(0.05, Math.min(1, strength));
    const t0 = ctx.currentTime + 0.005;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(110, t0);
    o.frequency.exponentialRampToValueAtTime(34, t0 + 0.16);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.0001, t0);
    og.gain.linearRampToValueAtTime(0.42 * k, t0 + 0.008);
    og.gain.exponentialRampToValueAtTime(0.0005, t0 + 0.28);
    o.connect(og).connect(this.master);
    o.start(t0);
    o.stop(t0 + 0.3);

    const n = ctx.createBufferSource();
    n.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 900 + k * 2200;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, t0);
    ng.gain.linearRampToValueAtTime(0.34 * k, t0 + 0.005);
    ng.gain.exponentialRampToValueAtTime(0.0005, t0 + 0.12 + k * 0.22);
    n.connect(f).connect(ng).connect(this.master);
    n.start(t0, Math.random());
    n.stop(t0 + 0.5);
  }

  /** Snapshot for tests and debugging. */
  getState(): AudioState {
    return {
      ctx: this.ctx ? (this.ctx.state as AudioState['ctx']) : 'none',
      active: this.active,
      theme: this.theme,
      volume: this.volume,
      muted: this.muted,
      master: this.master ? this.master.gain.value : 0,
      engine: this.lastEngine,
      squeal: this.lastSqueal,
      wind: this.lastWind,
      road: this.lastRoad,
      ambient: this.lastAmb,
      samples: this.samples,
      shifts: this.shiftCount,
      impacts: this.impactCount,
      voice: this.engine ? this.engine.voice.label : '',
      cylinders: this.engine ? this.engine.voice.cylinders : 0,
      firingHz: this.engine ? +this.engine.firing.toFixed(1) : 0,
      pops: this.engine ? this.engine.pops : 0,
      mix: this.mix,
      otherVoices: this.otherVoices,
      otherAudible: this.otherAudible,
      otherLastGain: +this.otherLastGain.toFixed(4),
      otherLastPan: +this.otherLastPan.toFixed(3),
      updateMs: +this.updateMs.toFixed(4),
      masterTarget: this.targetMaster(),
    };
  }
}
