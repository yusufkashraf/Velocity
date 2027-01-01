/**
 * Browser-synthesised car and environment audio (Web Audio API, no sample files).
 *
 *  - Engine: three detuned oscillators (saw / square / octave saw) through a low-pass filter;
 *    pitch follows rpm, brightness and gain follow throttle + rpm.
 *  - Tyre squeal: band-passed noise driven by wheel slip.
 *  - Wind: low-passed noise driven by speed.
 *  - Impacts and gear shifts: short one-shot envelopes.
 *  - Ambient bed per environment: coast waves, forest birds + breeze, city hum, alpine/desert wind.
 *
 * The AudioContext is only created on a user gesture (resumeAudio) and the whole graph is muted
 * through one master gain, so volume and mute changes are instant and click-free.
 */

export type AmbientKind = 'coast' | 'forest' | 'city' | 'wind' | 'none';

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
  ambient: number;
  samples: number;
  shifts: number;
  impacts: number;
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

export class GameAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;

  // Engine
  private engOsc: OscillatorNode[] = [];
  private engGainMix!: GainNode;
  private engFilter!: BiquadFilterNode;
  private engGain!: GainNode;

  // Noise-driven layers
  private noiseBuf!: AudioBuffer;
  private squealGain!: GainNode;
  private windGain!: GainNode;
  private windFilter!: BiquadFilterNode;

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
    this.master.connect(ctx.destination);

    // ---- Engine: three oscillators into a resonant-ish low-pass ----
    this.engFilter = ctx.createBiquadFilter();
    this.engFilter.type = 'lowpass';
    this.engFilter.frequency.value = 600;
    this.engFilter.Q.value = 0.9;
    this.engGain = ctx.createGain();
    this.engGain.gain.value = 0;
    this.engGainMix = ctx.createGain();
    this.engGainMix.gain.value = 1;
    const specs: Array<[OscillatorType, number, number]> = [
      ['sawtooth', 1, 0.5],
      ['square', 0.5, 0.32],
      ['sawtooth', 2.01, 0.16],
      ['triangle', 0.25, 0.45],
    ];
    for (const [type, mult, g] of specs) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = 40 * mult;
      const og = ctx.createGain();
      og.gain.value = g;
      o.connect(og).connect(this.engGainMix);
      o.start();
      this.engOsc.push(o);
      (o as OscillatorNode & { _mult?: number })._mult = mult;
    }
    this.engGainMix.connect(this.engFilter).connect(this.engGain).connect(this.master);

    // ---- Shared 2 s white-noise loop ----
    const len = Math.floor(ctx.sampleRate * 2);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    // Pink-ish noise (Paul Kellet filter) sounds less harsh than white noise.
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

    // ---- Engine ----
    const rpmN = Math.max(0, Math.min(1.3, (s.rpm - 700) / Math.max(1, s.redline - 700)));
    // 4-stroke 4-cylinder firing frequency at the crank is rpm/30; add half order for body
    const f = s.rpm / 30;
    for (const o of this.engOsc) {
      const mult = (o as OscillatorNode & { _mult?: number })._mult ?? 1;
      o.frequency.setTargetAtTime(Math.max(8, f * mult), now, 0.025);
    }
    const thr = Math.max(0, Math.min(1, s.throttle));
    const shiftCut = s.shifting ? 0.35 : 1;
    const cutoff = 180 + rpmN * 900 + thr * 1500;
    this.engFilter.frequency.setTargetAtTime(cutoff, now, 0.04);
    // Load: louder with throttle and rpm, softer on idle
    const engTarget = on * shiftCut * (0.035 + thr * 0.075 + rpmN * 0.045 + thr * rpmN * 0.035);
    this.engGain.gain.setTargetAtTime(engTarget, now, 0.05);
    this.lastEngine = engTarget;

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
      ambient: this.lastAmb,
      samples: this.samples,
      shifts: this.shiftCount,
      impacts: this.impactCount,
    };
  }
}
