/**
 * Per-car engine synthesis (Web Audio, no sample files) and an offline spectrum probe.
 *
 * Each car gets its own "voice" built from its real GT3 engine layout (from docs / gt3-specs):
 * firing frequency = rpm / 60 * cylinders / 2 (4-stroke), plus:
 *  - 7 oscillators: firing (1x saw), lope (0.5x saw), hard (2x square), scream (3x saw),
 *    sub (0.25x triangle), detuned buzz (1.013x saw), rasp (1.5x square)
 *  - uneven-firing amplitude modulation ("burble") for cross-plane V8 and flat-six layouts
 *  - asymmetric waveshaper drive, low-pass, exhaust / intake resonance peaks
 *  - induction hiss + load-dependent induction bark (band-passed noise)
 *  - turbo spool (lagged boost), whistle, blow-off valve burst on lift-off
 *  - high-rpm exhaust rasp, overrun crackle / backfire, limiter bounce, TC ignition stutter,
 *    gearshift cut and an overrun pop on every upshift
 *  - sequential gearbox whine that rises with road speed and gear ratio
 *  - two mixes: cockpit (muffled shell, louder induction + gearbox, quieter exhaust behind) and
 *    exterior / chase (full exhaust, more crackle)
 *  - a master limiter chain (compressor + soft clip) used by GameAudio and the offline renders.
 */
import type { CarConfig } from '../vehicles/CarConfig';

export type EngineMix = 'cockpit' | 'exterior';

export interface EngineVoice {
  id: string;
  /** Short description, e.g. "V10 scream" */
  label: string;
  /** Real engine layout, e.g. "5.2 NA V10" */
  layout: string;
  /** One-line character summary used in the measurement report */
  character: string;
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
  /** Uneven-firing amplitude modulation depth (0..1): high for cross-plane V8 / flat-six, low for V10 / flat-plane V8 / inline-six */
  burble: number;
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
  /** Blow-off valve burst level (0..1), only used when turbo > 0 */
  bov: number;
  /** Turbo spool time constant (seconds); 0 for naturally aspirated cars */
  spool: number;
  /** Overrun crackle / backfire level (0..1) */
  crackle: number;
  /** High-rpm exhaust rasp level (0..1) */
  exhaust: number;
  /** Sequential gearbox whine level (0..1) */
  gearWhine: number;
  /** Base engine loudness multiplier */
  loud: number;
}

/** One voice per car: the character requested for each engine (real layouts from gt3-specs). */
export const ENGINE_VOICES: Record<string, EngineVoice> = {
  // 5.2 NA 90-degree V10 (Huracan GT3 EVO2): even firing, bright razor scream, hard upper harmonics
  aurelia: {
    id: 'aurelia', label: 'NA V10 scream', layout: '5.2 NA 90° V10', cylinders: 10,
    character: 'Even-firing V10: razor top end, dominant 1x/3x scream, huge high-rpm rasp, sharp crackle',
    fire: 0.5, lope: 0.06, hard: 0.4, scream: 0.62, sub: 0.08, buzz: 0.18, rasp: 0.34,
    burble: 0.03,
    drive: 0.85, preGain: 2.3,
    cutBase: 560, cutRpm: 2100, cutThr: 2800,
    resHz: 1900, resDb: 7, intakeHz: 4600, intakeDb: 5,
    induction: 0.42, turbo: 0.0, bov: 0, spool: 0, crackle: 0.9, exhaust: 0.62, gearWhine: 0.8, loud: 1.06,
  },
  // 4.2 NA flat-six (911 GT3 R 992): boxer burble on the half order + metallic howl at 1.5x/3x
  kestrel: {
    id: 'kestrel', label: 'flat-six howl', layout: '4.2 NA flat-six', cylinders: 6,
    character: 'Flat-six: boxer half-order burble under a hard 1.5x/3x howl, revs to 9250, metallic rasp',
    fire: 0.52, lope: 0.24, hard: 0.32, scream: 0.55, sub: 0.12, buzz: 0.16, rasp: 0.46,
    burble: 0.26,
    drive: 0.88, preGain: 2.5,
    cutBase: 460, cutRpm: 1750, cutThr: 2500,
    resHz: 1250, resDb: 8, intakeHz: 3300, intakeDb: 6,
    induction: 0.36, turbo: 0.0, bov: 0, spool: 0, crackle: 0.8, exhaust: 0.52, gearWhine: 0.85, loud: 0.98,
  },
  // 3.0 twin-turbo inline-six (BMW M4 GT3): smooth even 1x/3x, big induction, turbo spool + blow-off
  hikari: {
    id: 'hikari', label: 'twin-turbo inline-six', layout: '3.0 twin-turbo inline-six', cylinders: 6,
    character: 'Smooth boosted inline-six: even 1x/3x tone, strong induction bark, turbo spool, whistle, blow-off',
    fire: 0.58, lope: 0.08, hard: 0.28, scream: 0.34, sub: 0.18, buzz: 0.14, rasp: 0.26,
    burble: 0.06,
    drive: 0.74, preGain: 2.2,
    cutBase: 380, cutRpm: 1400, cutThr: 2200,
    resHz: 1000, resDb: 5.5, intakeHz: 2700, intakeDb: 7,
    induction: 0.86, turbo: 1.0, bov: 0.9, spool: 0.35, crackle: 0.62, exhaust: 0.4, gearWhine: 0.8, loud: 1.0,
  },
  // 5.4 NA cross-plane V8 (Mustang GT3): heavy half-order lope and sub, deep low filter, hard crackle
  vanguard: {
    id: 'vanguard', label: 'cross-plane V8 lope', layout: '5.4 NA cross-plane V8', cylinders: 8,
    character: 'Cross-plane V8: heavy half-order lope, big sub thump, deep filter, loud overrun crackle',
    fire: 0.52, lope: 0.5, hard: 0.22, scream: 0.26, sub: 0.42, buzz: 0.14, rasp: 0.2,
    burble: 0.5,
    drive: 0.94, preGain: 2.55,
    cutBase: 250, cutRpm: 760, cutThr: 1550,
    resHz: 520, resDb: 9, intakeHz: 1750, intakeDb: 5,
    induction: 0.24, turbo: 0.0, bov: 0, spool: 0, crackle: 1.0, exhaust: 0.46, gearWhine: 0.8, loud: 1.06,
  },
  // 5.2 NA 90-degree V10 (Audi R8 LMS GT3 evo II): light screaming V10, more intake note, hard high end
  zephyr: {
    id: 'zephyr', label: 'NA V10 scream', layout: '5.2 NA 90° V10', cylinders: 10,
    character: 'Even-firing V10: hard 1x/2x/3x scream, strong induction note, bright centroid, sharp crackle',
    fire: 0.48, lope: 0.07, hard: 0.36, scream: 0.58, sub: 0.1, buzz: 0.22, rasp: 0.36,
    burble: 0.04,
    drive: 0.84, preGain: 2.2,
    cutBase: 520, cutRpm: 1900, cutThr: 2600,
    resHz: 1650, resDb: 7, intakeHz: 4000, intakeDb: 6,
    induction: 0.5, turbo: 0.0, bov: 0, spool: 0, crackle: 0.82, exhaust: 0.62, gearWhine: 0.8, loud: 1.04,
  },
  // 4.0 cross-plane twin-turbo V8 (Vantage GT3): loping V8 burble + turbo rush, whistle and blow-off
  sovereign: {
    id: 'sovereign', label: 'twin-turbo cross-plane V8', layout: '4.0 twin-turbo cross-plane V8', cylinders: 8,
    character: 'Cross-plane twin-turbo V8: V8 lope and sub under a boosted mid-range, spool, whistle, blow-off',
    fire: 0.55, lope: 0.42, hard: 0.24, scream: 0.32, sub: 0.36, buzz: 0.14, rasp: 0.26,
    burble: 0.42,
    drive: 0.72, preGain: 2.25,
    cutBase: 310, cutRpm: 1050, cutThr: 1900,
    resHz: 680, resDb: 7, intakeHz: 2200, intakeDb: 6,
    induction: 0.68, turbo: 0.85, bov: 0.75, spool: 0.28, crackle: 0.62, exhaust: 0.46, gearWhine: 0.8, loud: 1.04,
  },
  // 6.2 NA cross-plane V8 (AMG GT3): big urgent rumble, strong lope/sub, hard crackle
  amg: {
    id: 'amg', label: 'big NA cross-plane V8', layout: '6.2 NA cross-plane V8', cylinders: 8,
    character: 'Big cross-plane NA V8: deep urgent rumble, strong half-order lope and sub, crackling overrun',
    fire: 0.56, lope: 0.46, hard: 0.26, scream: 0.3, sub: 0.4, buzz: 0.15, rasp: 0.26,
    burble: 0.46,
    drive: 0.82, preGain: 2.35,
    cutBase: 290, cutRpm: 1050, cutThr: 1850,
    resHz: 610, resDb: 8.5, intakeHz: 2000, intakeDb: 5,
    induction: 0.28, turbo: 0.0, bov: 0, spool: 0, crackle: 0.82, exhaust: 0.52, gearWhine: 0.8, loud: 1.06,
  },
  // 4.0 flat-plane twin-turbo V8 (720S GT3 Evo): flat-plane scream, little lope, turbo rush + blow-off
  mclaren: {
    id: 'mclaren', label: 'twin-turbo flat-plane V8', layout: '4.0 twin-turbo flat-plane V8', cylinders: 8,
    character: 'Flat-plane twin-turbo V8: even-firing scream on 1x/2x/3x with turbo spool, whistle and blow-off',
    fire: 0.52, lope: 0.05, hard: 0.34, scream: 0.6, sub: 0.14, buzz: 0.18, rasp: 0.4,
    burble: 0.04,
    drive: 0.8, preGain: 2.25,
    cutBase: 420, cutRpm: 1700, cutThr: 2300,
    resHz: 1100, resDb: 7, intakeHz: 3000, intakeDb: 7,
    induction: 0.78, turbo: 0.9, bov: 0.9, spool: 0.22, crackle: 0.72, exhaust: 0.56, gearWhine: 0.82, loud: 1.04,
  },
};

/** Voice for a car config. Unknown cars get a voice scaled from their redline and torque curve. */
export function engineVoiceFor(cfg: Pick<CarConfig, 'id' | 'engine'>): EngineVoice {
  const known = ENGINE_VOICES[cfg.id];
  if (known) return known;
  const e = cfg.engine;
  const peakRpm = e.torqueCurve.reduce((best, p) => (p.torque > best.torque ? p : best), e.torqueCurve[0]).rpm;
  const rev = Math.max(0, Math.min(1, (e.redlineRpm - 6000) / 3000));
  const cyls = e.redlineRpm > 7500 ? 8 : 6;
  return {
    id: cfg.id, label: `${cyls}-cylinder`, layout: `${cyls}-cylinder`, character: 'Generic voice scaled from redline and torque curve', cylinders: cyls,
    fire: 0.5, lope: 0.15 + (1 - rev) * 0.25, hard: 0.3, scream: 0.2 + rev * 0.25, sub: 0.2, buzz: 0.15, rasp: 0.2,
    burble: 0.2,
    drive: 0.7, preGain: 2.0,
    cutBase: 320 + rev * 200 + (peakRpm / e.redlineRpm) * 200, cutRpm: 700 + rev * 1100, cutThr: 1800,
    resHz: 600 + rev * 900, resDb: 6, intakeHz: 2200 + rev * 1500, intakeDb: 4,
    induction: 0.3, turbo: 0, bov: 0, spool: 0, crackle: 0.6, exhaust: 0.3, gearWhine: 0.8, loud: 0.95,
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

/** Sequential-gearbox ratio factors for the gearbox whine (1st..6th + reverse). */
const GEAR_RATIO_FACTOR = [3.4, 2.35, 1.75, 1.38, 1.12, 0.94];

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

/** Soft-clip transfer curve for the master limiter (never exceeds ±1). */
function makeClipCurve(drive: number): Float32Array {
  const n = 2048;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = ((i / (n - 1)) * 2 - 1) * drive;
    curve[i] = Math.tanh(x * 1.15) / Math.tanh(1.15);
  }
  return curve;
}

/**
 * Master bus limiter: compressor (ratio 16, fast attack) into a 2x oversampled soft-clip shaper.
 * Connect the mix into `input`; the chain feeds ctx.destination. Keeps peaks below 0 dBFS.
 */
export function createLimiterChain(ctx: BaseAudioContext): { input: GainNode } {
  const input = ctx.createGain();
  input.gain.value = 1;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -10;
  comp.knee.value = 8;
  comp.ratio.value = 16;
  comp.attack.value = 0.002;
  comp.release.value = 0.12;
  const clip = ctx.createWaveShaper();
  clip.curve = makeClipCurve(0.92) as Float32Array<ArrayBuffer>;
  clip.oversample = '2x';
  input.connect(comp).connect(clip).connect(ctx.destination);
  return { input };
}

export interface EngineFrame {
  rpm: number;
  redline: number;
  torqueCurve: Array<{ rpm: number; torque: number }>;
  throttle: number;
  shifting: boolean;
  limiter: boolean;
  speed: number;
  /** Current forward gear (used for the gearbox whine and the upshift pop). */
  gear?: number;
  /** Traction control ignition cut active this frame. */
  tc?: boolean;
  /** False mutes the engine (garage / inactive) */
  active?: boolean;
}

export class EngineSynth {
  readonly voice: EngineVoice;
  readonly ctx: BaseAudioContext;
  private readonly oscs: OscillatorNode[] = [];
  private readonly oscMults: number[] = [];
  private readonly gains: GainNode[] = [];
  private readonly pre: GainNode;
  private readonly am: GainNode;
  private readonly shaper: WaveShaperNode;
  private readonly lp: BiquadFilterNode;
  private readonly res: BiquadFilterNode;
  private readonly intake: BiquadFilterNode;
  private readonly out: GainNode;
  // Buses (cockpit / exterior mix)
  private readonly mixOut: GainNode;
  private readonly mixLp: BiquadFilterNode;
  private readonly engMix: GainNode;
  private readonly indMix: GainNode;
  private readonly exMix: GainNode;
  private readonly turboMix: GainNode;
  private readonly popMix: GainNode;
  private readonly gearMix: GainNode;
  // Extras
  private readonly noise: AudioBufferSourceNode;
  private readonly indFilter: BiquadFilterNode;
  private readonly indGain: GainNode;
  private readonly barkFilter: BiquadFilterNode;
  private readonly barkGain: GainNode;
  private readonly exFilter: BiquadFilterNode;
  private readonly exGain: GainNode;
  private readonly turboOsc: OscillatorNode;
  private readonly turboOsc2: OscillatorNode;
  private readonly turboGain: GainNode;
  private readonly whineOsc: OscillatorNode;
  private readonly whineOsc2: OscillatorNode;
  private readonly whineFilter: BiquadFilterNode;
  private readonly whineGain: GainNode;
  // State
  private firingHz = 0;
  private prevThrottle = 0;
  private prevGear = 1;
  private popTimer = 0;
  private boost = 0;
  private mix: EngineMix = 'exterior';
  private readonly peakTq: number;

  constructor(ctx: BaseAudioContext, destination: AudioNode, voice: EngineVoice, noiseBuf: AudioBuffer) {
    this.ctx = ctx;
    this.voice = voice;
    this.peakTq = 400;

    // Buses to the destination
    this.mixOut = ctx.createGain();
    this.mixOut.gain.value = 1;
    this.mixOut.connect(destination);
    const bus = (g: number): GainNode => {
      const n = ctx.createGain();
      n.gain.value = g;
      n.connect(this.mixOut);
      return n;
    };
    this.engMix = bus(1);
    this.indMix = bus(0.8);
    this.exMix = bus(1.2);
    this.turboMix = bus(1);
    this.popMix = bus(1.25);
    this.gearMix = bus(0.75);
    this.mixLp = ctx.createBiquadFilter();
    this.mixLp.type = 'lowpass';
    this.mixLp.frequency.value = 22000;
    this.mixLp.Q.value = 0.7;
    this.mixLp.connect(this.engMix);

    // Main chain: oscillators -> pre -> AM -> waveshaper -> low-pass -> resonances -> out -> mix
    this.pre = ctx.createGain();
    this.pre.gain.value = voice.preGain;
    this.am = ctx.createGain();
    this.am.gain.value = 1;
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
    this.pre.connect(this.am).connect(this.shaper).connect(this.lp).connect(this.res).connect(this.intake).connect(this.out).connect(this.mixLp);

    for (const spec of VOICE_OSC) {
      const o = ctx.createOscillator();
      o.type = spec.type;
      o.frequency.value = 40 * spec.mult;
      const g = ctx.createGain();
      g.gain.value = voice[spec.key];
      o.connect(g).connect(this.pre);
      o.start();
      this.oscs.push(o);
      this.oscMults.push(spec.mult);
      this.gains.push(g);
    }
    // Uneven-firing burble: the half-order oscillator modulates the main signal amplitude.
    if (voice.burble > 0.001) {
      const amGain = ctx.createGain();
      amGain.gain.value = voice.burble;
      this.gains[1].connect(amGain).connect(this.am.gain);
    }

    // Shared noise: induction hiss, induction bark, exhaust rasp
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
    this.noise.connect(this.indFilter).connect(this.indGain).connect(this.indMix);
    this.barkFilter = ctx.createBiquadFilter();
    this.barkFilter.type = 'bandpass';
    this.barkFilter.frequency.value = 380;
    this.barkFilter.Q.value = 1.0;
    this.barkGain = ctx.createGain();
    this.barkGain.gain.value = 0;
    this.noise.connect(this.barkFilter).connect(this.barkGain).connect(this.indMix);
    this.exFilter = ctx.createBiquadFilter();
    this.exFilter.type = 'highpass';
    this.exFilter.frequency.value = 2600;
    this.exFilter.Q.value = 0.8;
    this.exGain = ctx.createGain();
    this.exGain.gain.value = 0;
    this.noise.connect(this.exFilter).connect(this.exGain).connect(this.exMix);
    this.noise.start();

    // Turbo whistle: sine + 2.01x triangle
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
    this.turboOsc2.connect(t2g).connect(this.turboGain);
    this.turboGain.connect(this.turboMix);
    this.turboOsc.start();
    this.turboOsc2.start();

    // Sequential gearbox whine: triangle at gear-mesh frequency + sine 2x harmonic
    this.whineOsc = ctx.createOscillator();
    this.whineOsc.type = 'triangle';
    this.whineOsc.frequency.value = 240;
    this.whineOsc2 = ctx.createOscillator();
    this.whineOsc2.type = 'sine';
    this.whineOsc2.frequency.value = 480;
    const w2g = ctx.createGain();
    w2g.gain.value = 0.35;
    this.whineFilter = ctx.createBiquadFilter();
    this.whineFilter.type = 'bandpass';
    this.whineFilter.frequency.value = 700;
    this.whineFilter.Q.value = 2.2;
    this.whineGain = ctx.createGain();
    this.whineGain.gain.value = 0;
    this.whineOsc.connect(this.whineFilter);
    this.whineOsc2.connect(w2g).connect(this.whineFilter);
    this.whineFilter.connect(this.whineGain).connect(this.gearMix);
    this.whineOsc.start();
    this.whineOsc2.start();
  }

  get firing(): number {
    return this.firingHz;
  }

  get currentMix(): EngineMix {
    return this.mix;
  }

  get currentBoost(): number {
    return this.boost;
  }

  /** Switch the output mix: cockpit (muffled shell, loud intake + gearbox) or exterior (full exhaust). */
  setMix(mode: EngineMix, now = this.ctx.currentTime): void {
    if (mode === this.mix) return;
    this.mix = mode;
    const cockpit = mode === 'cockpit';
    const tc = 0.04;
    this.engMix.gain.setTargetAtTime(cockpit ? 0.55 : 1.0, now, tc);
    this.mixLp.frequency.setTargetAtTime(cockpit ? 780 : 22000, now, tc);
    this.indMix.gain.setTargetAtTime(cockpit ? 1.7 : 0.8, now, tc);
    this.exMix.gain.setTargetAtTime(cockpit ? 0.22 : 1.2, now, tc);
    this.turboMix.gain.setTargetAtTime(cockpit ? 1.1 : 1.0, now, tc);
    this.popMix.gain.setTargetAtTime(cockpit ? 0.32 : 1.25, now, tc);
    this.gearMix.gain.setTargetAtTime(cockpit ? 2.4 : 0.75, now, tc);
  }

  /** Current target level (for state / tests). */
  level = 0;
  /** Number of crackle / backfire pops scheduled since construction (tests). */
  pops = 0;
  /** Number of blow-off valve bursts scheduled since construction (tests). */
  bovs = 0;
  /** Number of upshift pops scheduled since construction (tests). */
  upshiftPops = 0;

  /**
   * Constant-parameter update. `now` is context time (live or absolute offline time); `dt` is used
   * for crackle, turbo spool and gearshift state.
   */
  update(now: number, dt: number, f: EngineFrame, opts: { crackle?: boolean } = {}): void {
    const v = this.voice;
    const on = f.active === false ? 0 : 1;
    const clampedRpm = Math.max(300, Math.min(f.redline + 250, f.rpm));
    const firingHz = (clampedRpm / 60) * (v.cylinders / 2);
    this.firingHz = firingHz;
    const rpmN = Math.max(0, Math.min(1.3, (clampedRpm - 700) / Math.max(1, f.redline - 700)));
    const thr = Math.max(0, Math.min(1, f.throttle));

    // Torque curve: normalised torque at this rpm drives brightness.
    let tqNorm = 1;
    if (f.torqueCurve.length > 1) {
      const tc = f.torqueCurve;
      let tq = tc[0].torque;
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
      this.oscs[i].frequency.setTargetAtTime(Math.max(6, firingHz * this.oscMults[i]), now, 0.018);
    }
    // Harmonic balance: higher harmonics bloom with rpm and torque (the engine "comes on cam")
    const top = Math.min(1, rpmN);
    const gear = f.gear ?? this.prevGear;
    let gearShiftCut = 1;
    // Upshift detection: gear went up since last frame -> cut + overrun pop
    let upshifted = false;
    if (gear > this.prevGear && this.prevGear >= 1) {
      upshifted = true;
      if (on > 0.5 && v.crackle > 0.05 && opts.crackle !== false) {
        this.pop(now + 0.035, v.crackle, true);
        this.pop(now + 0.085 + Math.random() * 0.03, v.crackle * 0.7, false);
        this.upshiftPops++;
      }
    }
    if (f.shifting || upshifted) gearShiftCut = f.shifting ? 0.22 : 0.7;
    this.prevGear = gear;

    this.gains[0].gain.setTargetAtTime(v.fire * (0.8 + 0.3 * tqNorm), now, 0.05);
    this.gains[1].gain.setTargetAtTime(v.lope * (1.15 - 0.45 * top), now, 0.06);
    this.gains[2].gain.setTargetAtTime(v.hard * (0.35 + 0.85 * top + 0.3 * thr), now, 0.05);
    this.gains[3].gain.setTargetAtTime(v.scream * (0.1 + 1.25 * top * top) * (0.6 + 0.5 * tqNorm), now, 0.05);
    this.gains[4].gain.setTargetAtTime(v.sub * (1.1 - 0.35 * top), now, 0.06);
    this.gains[5].gain.setTargetAtTime(v.buzz * (0.5 + 0.6 * top), now, 0.05);
    this.gains[6].gain.setTargetAtTime(v.rasp * (0.25 + 0.9 * top), now, 0.05);

    // Turbo spool: lagged boost builds with throttle and rpm, drops faster on lift-off
    const boostTarget = on * v.turbo * Math.min(1, thr * (0.25 + 0.75 * top));
    if (v.turbo > 0) {
      const rise = Math.max(0.02, v.spool);
      const tau = boostTarget > this.boost ? rise : rise * 0.35;
      this.boost += (boostTarget - this.boost) * Math.min(1, dt / Math.max(1e-4, tau));
    } else {
      this.boost = 0;
    }
    const boost = Math.max(0, Math.min(1, this.boost));

    // Drive: hotter with throttle and rpm (+ a little boost)
    const drive = 0.75 + 0.65 * thr + 0.35 * top + 0.25 * boost;
    this.pre.gain.setTargetAtTime(v.preGain * drive * gearShiftCut, now, 0.04);
    // Low-pass opens with rpm and throttle; slightly closes on overrun for exhaust "burbling"
    const cutoff = v.cutBase + top * v.cutRpm + thr * v.cutThr + boost * 500;
    this.lp.frequency.setTargetAtTime(Math.max(120, cutoff), now, 0.045);
    this.res.gain.setTargetAtTime(v.resDb * (0.6 + 0.5 * top), now, 0.06);
    this.intake.gain.setTargetAtTime(v.intakeDb * (0.3 + 0.7 * thr * (0.4 + 0.6 * top)), now, 0.06);

    // Level: idle rumble, load from throttle + rpm + torque; cut on shifts, limiter bounce and TC stutter
    const shiftCut = gearShiftCut;
    // Limiter bounce: hard fuel-cut gate at ~34 Hz with a tiny residual
    const limiterGate = f.limiter ? (Math.floor(now * 34) % 2 === 0 ? 1 : 0.18) : 1;
    // TC ignition-cut stutter: faster, sharper gate at ~48 Hz, slightly less deep than the limiter
    const tcGate = f.tc ? (Math.floor(now * 48) % 3 === 0 ? 0.3 : 1) : 1;
    const cut = shiftCut * limiterGate * tcGate;
    const loaded = on * (0.05 + 0.115 * thr + 0.05 * top + 0.06 * thr * top * (0.5 + 0.5 * tqNorm) + 0.04 * boost) * v.loud;
    const lvl = loaded * cut;
    this.out.gain.setTargetAtTime(lvl, now, f.tc || f.limiter ? 0.008 : 0.03);
    this.level = lvl;

    // Induction hiss + induction bark under load
    const ind = on * v.induction * (0.15 * top + 0.85 * thr * (0.25 + 0.75 * top)) * 0.5;
    this.indGain.gain.setTargetAtTime(ind, now, 0.06);
    this.indFilter.frequency.setTargetAtTime(300 + v.induction * 1400 + thr * 1400 + top * 1200, now, 0.08);
    // Bark: low-mid intake roar under load, peaking mid rpm, cuts on shifts
    const bark = on * v.induction * thr * (0.35 + 0.65 * Math.sin(Math.PI * Math.min(1, top * 1.1))) * (0.06 + 0.1 * boost) * gearShiftCut;
    this.barkGain.gain.setTargetAtTime(bark * 0.55, now, 0.05);
    this.barkFilter.frequency.setTargetAtTime(230 + top * 360 + boost * 140, now, 0.08);

    // High-rpm exhaust rasp
    const ex = on * v.exhaust * Math.pow(top, 2.2) * (0.35 + 0.65 * thr) * 0.34 * gearShiftCut;
    this.exGain.gain.setTargetAtTime(ex, now, 0.06);

    // Turbo whistle + spool
    const turboN = on * v.turbo * (0.25 + 0.75 * thr) * (0.2 + 0.8 * top);
    this.turboGain.gain.setTargetAtTime(turboN * (0.03 + 0.07 * boost), now, 0.09);
    const tf = 650 + top * 2600 + thr * 500 + boost * 900;
    this.turboOsc.frequency.setTargetAtTime(tf, now, 0.06);
    this.turboOsc2.frequency.setTargetAtTime(tf * 2.01, now, 0.06);

    // Sequential gearbox whine: frequency rises with road speed and gear ratio
    const sp = Math.abs(f.speed);
    const ratio = GEAR_RATIO_FACTOR[Math.max(0, Math.min(GEAR_RATIO_FACTOR.length - 1, (gear >= 1 ? gear : 1) - 1))];
    const whineHz = Math.max(60, sp * ratio * 13 + 45 * ratio);
    this.whineOsc.frequency.setTargetAtTime(whineHz, now, 0.05);
    this.whineOsc2.frequency.setTargetAtTime(whineHz * 2.01, now, 0.05);
    this.whineFilter.frequency.setTargetAtTime(whineHz * 1.1, now, 0.05);
    const whine = on * v.gearWhine * Math.min(1, sp / 34) * (0.045 + 0.025 * Math.min(1, 1.8 / ratio)) * (0.6 + 0.4 * top) * (f.shifting ? 0.35 : 1);
    this.whineGain.gain.setTargetAtTime(whine, now, 0.05);

    // Blow-off valve: throttle snaps shut while boosted
    if (on > 0.5 && v.turbo > 0 && v.bov > 0 && this.prevThrottle > 0.4 && thr < 0.08 && this.boost > 0.22) {
      this.bovBurst(now + 0.01, v.bov * (0.5 + 0.5 * this.boost));
    }

    // Overrun crackle / backfire pops: throttle lifted, engine turning fast, not shifting
    const overrun = on > 0.5 && thr < 0.08 && rpmN > 0.25 && !f.shifting && !f.limiter;
    if (opts.crackle !== false) {
      if (overrun && v.crackle > 0.05) {
        // Rate rises with rpm; random gaps give the irregular "pop-pop-bang" pattern
        const rate = v.crackle * (3.5 + 11 * top);
        this.popTimer -= dt;
        if (this.popTimer <= 0) {
          this.popTimer = (0.6 + Math.random() * 1.2) / rate;
          const strong = Math.random() < 0.24;
          this.pop(now + Math.random() * 0.02, v.crackle, strong);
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
      // Limiter bounce crackle
      if (on > 0.5 && f.limiter && v.crackle > 0.2 && Math.floor(now * 12) !== Math.floor((now - dt) * 12)) {
        this.pop(now + 0.01, v.crackle * 0.7, Math.random() < 0.4);
      }
    }
    this.prevThrottle = thr;
    void this.peakTq;
  }

  /** Blow-off valve burst: band-passed noise sweeping down, short and sharp. Routed to the turbo bus. */
  private bovBurst(when: number, strength: number): void {
    const ctx = this.ctx as AudioContext;
    if (!ctx.createGain) return;
    const buf = this.noiseBufRef;
    if (!buf) return;
    this.bovs++;
    const t0 = Math.max(when, ctx.currentTime + 0.001);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 1.2;
    f.frequency.setValueAtTime(2600 + 600 * strength, t0);
    f.frequency.exponentialRampToValueAtTime(620, t0 + 0.26);
    const g = ctx.createGain();
    const amp = 0.42 * this.voice.loud * (0.4 + 0.6 * strength) * (0.5 + this.voice.bov * 0.5);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(amp, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0004, t0 + 0.3);
    src.connect(f).connect(g).connect(this.turboMix);
    src.start(t0, Math.random() * 1.2);
    src.stop(t0 + 0.33);
  }

  /** One exhaust pop / backfire: sharp band-passed noise burst with a short thump. Routed to the pop bus. */
  private pop(when: number, strength: number, big: boolean): void {
    const ctx = this.ctx as AudioContext;
    if (!ctx.createGain) return;
    this.pops++;
    const v = this.voice;
    const t0 = Math.max(when, ctx.currentTime + 0.001);
    const dur = big ? 0.11 + Math.random() * 0.07 : 0.028 + Math.random() * 0.035;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBufRef ?? null;
    if (!src.buffer) return;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = (big ? 150 : 420) + Math.random() * (big ? 220 : 520) * (0.5 + v.crackle * 0.5);
    f.Q.value = big ? 0.8 : 1.6;
    const g = ctx.createGain();
    const amp = (big ? 0.62 : 0.32) * (0.45 + 0.55 * strength) * v.loud * 0.6;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(amp, t0 + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0004, t0 + dur);
    src.connect(f).connect(g).connect(this.popMix);
    src.start(t0, Math.random() * 1.5);
    src.stop(t0 + dur + 0.02);
    if (big) {
      // Low "thump" layer
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(100, t0);
      o.frequency.exponentialRampToValueAtTime(36, t0 + 0.14);
      const og = ctx.createGain();
      og.gain.setValueAtTime(0.0001, t0);
      og.gain.linearRampToValueAtTime(amp * 0.95, t0 + 0.005);
      og.gain.exponentialRampToValueAtTime(0.0004, t0 + 0.17);
      o.connect(og).connect(this.popMix);
      o.start(t0);
      o.stop(t0 + 0.2);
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
      this.whineOsc.stop();
      this.whineOsc2.stop();
    } catch {
      // already stopped
    }
    this.mixOut.disconnect();
    this.out.disconnect();
    this.indGain.disconnect();
    this.barkGain.disconnect();
    this.exGain.disconnect();
    this.turboGain.disconnect();
    this.whineGain.disconnect();
  }
}

// -----------------------------------------------------------------------------------------------
// Offline spectrum probe: renders the real engine graph for a car at a fixed rpm and measures
// the firing frequency and the harmonic series relative to the firing frequency.
// -----------------------------------------------------------------------------------------------

export function fftMag(re: Float32Array, im: Float32Array): void {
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
  layout: string;
  character: string;
  cylinders: number;
  rpm: number;
  throttle: number;
  /** Expected firing frequency rpm / 60 * cylinders / 2 */
  firingHz: number;
  /** Measured peak in the band ±8 % around the expected firing frequency */
  measuredFiringHz: number;
  /** (measured - expected) / expected * 100 */
  firingErrorPct: number;
  /** Strongest spectral peak (Hz) */
  dominantHz: number;
  /** Dominant peak as an order of the firing frequency (1 = firing, 0.5 = half order, 2 = 2nd ...) */
  dominantOrder: number;
  /** Harmonic amplitudes at orders [0.5, 1, 2, 3, 4, 5, 6] relative to the strongest one (dB) */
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
 * run an FFT and report the firing frequency, dominant frequency and harmonic content.
 */
export async function measureEngineVoice(cfg: CarConfig, rpm: number, throttle = 1, crackle = false, mix: EngineMix = 'exterior'): Promise<EngineSpectrum> {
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
  synth.setMix(mix, 0);
  synth.update(0, 1 / 60, {
    rpm, redline: cfg.engine.redlineRpm, torqueCurve: cfg.engine.torqueCurve,
    throttle, shifting: false, limiter: false, speed: 0, gear: 1,
  }, { crackle });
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
  for (let i = 1; i < half; i++) mag[i] = Math.hypot(re[i], im[i]);
  let peakBin = 0;
  for (let i = 1; i < half; i++) if (mag[i] > mag[peakBin]) peakBin = i;
  const peak = mag[peakBin];
  const dominantHz = peakBin * binHz;
  const firingHz = (rpm / 60) * (voice.cylinders / 2);
  // Firing frequency: strongest peak within ±8 % of the expected firing frequency
  let fireBin = 0;
  let fireMag = 0;
  const loBin = Math.max(1, Math.floor((firingHz * 0.92) / binHz));
  const hiBin = Math.min(half - 1, Math.ceil((firingHz * 1.08) / binHz));
  for (let b = loBin; b <= hiBin; b++) {
    if (mag[b] > fireMag) {
      fireMag = mag[b];
      fireBin = b;
    }
  }
  const measuredFiringHz = fireBin * binHz;
  const maxAt = (hz: number): number => {
    const c = Math.round(hz / binHz);
    let m = 0;
    for (let k = -2; k <= 2; k++) {
      const b = c + k;
      if (b > 0 && b < half) m = Math.max(m, mag[b]);
    }
    return m;
  };
  const ordersList = [0.5, 1, 2, 3, 4, 5, 6];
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
  // Measure crackle / blow-off events when requested: an overrun-like static frame schedules pops.
  let crackleEvents = 0;
  if (crackle) {
    const off2 = new OAC(1, Math.floor(sr * 1.2), sr);
    const nb2 = off2.createBuffer(1, len, sr);
    const d2 = nb2.getChannelData(0);
    for (let i = 0; i < len; i++) d2[i] = (Math.random() * 2 - 1) * 0.25;
    const s2 = new EngineSynth(off2, off2.destination, voice, nb2);
    s2.setNoise(nb2);
    // 0.6 s at high rpm with throttle snapped shut
    s2.update(0, 1 / 60, {
      rpm: cfg.engine.redlineRpm * 0.85, redline: cfg.engine.redlineRpm, torqueCurve: cfg.engine.torqueCurve,
      throttle: 1, shifting: false, limiter: false, speed: 40, gear: 4,
    }, { crackle: false });
    for (let t = 1 / 60; t < 0.6; t += 1 / 60) {
      s2.update(t, 1 / 60, {
        rpm: cfg.engine.redlineRpm * 0.85, redline: cfg.engine.redlineRpm, torqueCurve: cfg.engine.torqueCurve,
        throttle: 0, shifting: false, limiter: false, speed: 40, gear: 4,
      });
    }
    crackleEvents = s2.pops + s2.bovs;
    s2.dispose();
  }
  synth.dispose();
  return {
    carId: cfg.id, voice: voice.label, layout: voice.layout, character: voice.character,
    cylinders: voice.cylinders, rpm, throttle,
    firingHz: +firingHz.toFixed(2),
    measuredFiringHz: +measuredFiringHz.toFixed(2),
    firingErrorPct: +(((measuredFiringHz - firingHz) / Math.max(1e-9, firingHz)) * 100).toFixed(2),
    dominantHz: +dominantHz.toFixed(1),
    dominantOrder: nearest,
    orders,
    centroidHz: +(centNum / Math.max(1e-12, centDen)).toFixed(0),
    rms: +rms.toFixed(5),
    highShare: +(highE / Math.max(1e-12, totE)).toFixed(3),
    crackleEvents,
  };
}
