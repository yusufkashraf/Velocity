/**
 * Endless mode definitions (Phase 5).
 *
 * Each endless mode is an infinite road generated ahead of the car in deterministic chunks.
 * The mode definition holds the look (palette, width, barriers), the chunk budget and the
 * rules that build the road feature by feature (straights, curves, hairpins, tunnels...).
 */
import type { TrackPalette } from './circuits';

export type EndlessModeId = 'highway' | 'mountain' | 'scenic';

export interface EndlessModeDef {
  id: EndlessModeId;
  name: string;
  region: string;
  description: string;
  palette: TrackPalette;
  /** Half of the asphalt width (m) */
  halfWidth: number;
  /** Width from the road edge to the barrier inner face (m) */
  shoulderWidth: number;
  barrierHeight: number;
  barrierThickness: number;
  /** Distance between centreline samples (m) */
  spacing: number;
  /** Samples per generated chunk */
  chunkSamples: number;
  /** Chunks kept built ahead of / behind the car */
  aheadChunks: number;
  behindChunks: number;
  /** Score multiplier for this mode */
  scoreMul: number;
  terrainSurface: 'grass' | 'sand' | 'snow';
  shoulderSurface: 'grass' | 'sand' | 'snow' | 'asphalt';
  bankMax: number;
  /** Water plane height for coastal stretches (scenic) */
  waterY?: number;
}

/** One sampled point on the endless centreline. */
export interface EndlessSample {
  /** Distance along the road (m) */
  s: number;
  x: number;
  y: number;
  z: number;
  tx: number;
  tz: number;
  /** Side vector (same convention as the circuit centreline) */
  rx: number;
  rz: number;
  bank: number;
  curv: number;
  grade: number;
  tunnel: boolean;
  /** 0..1 widening of the hard-shoulder slip lane */
  slipK: number;
  /** 0..1 strength of the scenic sea drop on the +1 side */
  coastK: number;
  /** Variant index of the feature that owns this sample */
  feature: number;
}

/** One piece of the infinite road plan. */
export interface RoadFeature {
  startS: number;
  len: number;
  kind: 'straight' | 'curve' | 'hairpin';
  /** Constant curvature (1/m); positive turns to +X when heading -Z */
  k: number;
  grade: number;
  /** Curvature ramp length at each end (m) */
  ramp: number;
  tunnel: boolean;
  overpass: boolean;
  slip: boolean;
  coast: boolean;
  sign: boolean;
  /** Running feature index (used to pick sign text, barns, etc.) */
  variant: number;
}

export interface EndlessBest {
  score: number;
  distanceM: number;
  topSpeedKmh: number;
  timeS: number;
  crashes: number;
  resets: number;
}

export const emptyBest = (): EndlessBest => ({
  score: 0,
  distanceM: 0,
  topSpeedKmh: 0,
  timeS: 0,
  crashes: 0,
  resets: 0,
});

export function loadEndlessBest(id: EndlessModeId): EndlessBest {
  const base = emptyBest();
  try {
    const raw = localStorage.getItem(`velocity.endless.${id}`);
    if (!raw) return base;
    const p = JSON.parse(raw) as Partial<EndlessBest>;
    const num = (v: unknown) => (typeof v === 'number' && isFinite(v) && v >= 0 ? v : 0);
    base.score = Math.floor(num(p.score));
    base.distanceM = num(p.distanceM);
    base.topSpeedKmh = num(p.topSpeedKmh);
    base.timeS = num(p.timeS);
    base.crashes = Math.floor(num(p.crashes));
    base.resets = Math.floor(num(p.resets));
  } catch {
    // storage unavailable or corrupt: no saved best
  }
  return base;
}

export function saveEndlessBest(id: EndlessModeId, rec: EndlessBest): void {
  try {
    localStorage.setItem(`velocity.endless.${id}`, JSON.stringify(rec));
  } catch {
    // ignore
  }
}

export function formatScore(n: number): string {
  return Math.floor(n).toLocaleString('en-US');
}

export function formatDistance(m: number): string {
  if (m < 1000) return `${Math.floor(m)} m`;
  return `${(m / 1000).toFixed(2)} km`;
}

export function formatRunTime(s: number): string {
  const total = Math.max(0, Math.floor(s));
  const minutes = Math.floor(total / 60);
  const seconds = total - minutes * 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------------------------
// Palettes (same fields as the circuit palette)
// ---------------------------------------------------------------------------------------------

const highwayPalette: TrackPalette = {
  skyTop: 0x1b57b6,
  skyHorizon: 0xc2e2fa,
  skyBottom: 0x8fb0c8,
  sunDir: [0.45, 0.7, 0.35],
  sunColor: 0xfff4e0,
  sunIntensity: 3.3,
  hemiSky: 0xb4d4ff,
  hemiGround: 0x6a7f5a,
  hemiIntensity: 0.95,
  fogColor: 0xc4def2,
  fogNear: 280,
  fogFar: 1300,
  night: false,
  exposure: 1.04,
  groundColor: 0x648c4a,
  groundAccent: 0xa89a72,
  offSurface: 'grass',
  asphaltTint: 0x8a9098,
  lineColor: 0xf4f4ec,
  kerbA: 0xe0e0da,
  kerbB: 0x3a6ea8,
  barrierA: 0xe0e0da,
  barrierB: 0x3a6ea8,
  runoffColor: 0x8f9398,
  terrainSurface: 'grass',
};

const mountainPalette: TrackPalette = {
  skyTop: 0x3766a4,
  skyHorizon: 0xdbe6f0,
  skyBottom: 0xa8b8c8,
  sunDir: [0.3, 0.6, 0.5],
  sunColor: 0xedf3ff,
  sunIntensity: 2.6,
  hemiSky: 0xa8c0e0,
  hemiGround: 0x5c6a70,
  hemiIntensity: 0.92,
  fogColor: 0xd2dde8,
  fogNear: 90,
  fogFar: 640,
  night: false,
  exposure: 1.0,
  groundColor: 0x74826c,
  groundAccent: 0x9a9488,
  offSurface: 'snow',
  asphaltTint: 0x8c9298,
  lineColor: 0xf4f4ee,
  kerbA: 0x1f4fa8,
  kerbB: 0xf1f1ee,
  barrierA: 0xb4bac0,
  barrierB: 0x5a6268,
  runoffColor: 0xe4ebf1,
  terrainSurface: 'snow',
};

const scenicPalette: TrackPalette = {
  skyTop: 0x2f7ac8,
  skyHorizon: 0xdff0f4,
  skyBottom: 0xa8c8c0,
  sunDir: [0.5, 0.55, 0.45],
  sunColor: 0xfff0d2,
  sunIntensity: 3.0,
  hemiSky: 0xb8dcf0,
  hemiGround: 0x66784a,
  hemiIntensity: 0.92,
  fogColor: 0xd6e8e8,
  fogNear: 220,
  fogFar: 1050,
  night: false,
  exposure: 1.04,
  groundColor: 0x5f9044,
  groundAccent: 0xc8b45c,
  offSurface: 'grass',
  asphaltTint: 0x8e9398,
  lineColor: 0xf6f4e8,
  kerbA: 0xb89a6a,
  kerbB: 0x7a5a3a,
  barrierA: 0xb89a6a,
  barrierB: 0x7a5a3a,
  runoffColor: 0x6e9a4e,
  terrainSurface: 'grass',
};

export const ENDLESS_MODES: EndlessModeDef[] = [
  {
    id: 'highway',
    name: 'Highway Endless',
    region: 'Open motorway · never ends',
    description:
      'A long, fast motorway with gentle curves and long straights. Slip roads, overpasses, tunnels, signs and light poles. Built for high speed and clean overtaking lines.',
    palette: highwayPalette,
    halfWidth: 6.4,
    shoulderWidth: 2.4,
    barrierHeight: 0.85,
    barrierThickness: 0.32,
    spacing: 2.5,
    chunkSamples: 40,
    aheadChunks: 7,
    behindChunks: 2,
    scoreMul: 1.0,
    terrainSurface: 'grass',
    shoulderSurface: 'asphalt',
    bankMax: 0.03,
  },
  {
    id: 'mountain',
    name: 'Mountain Endless',
    region: 'Endless pass · hairpins and drops',
    description:
      'Generated mountain switchbacks that keep climbing and dropping. Hairpins, steep grades, guard rails, rock walls, pines and snow. Slower and more demanding.',
    palette: mountainPalette,
    halfWidth: 4.8,
    shoulderWidth: 1.5,
    barrierHeight: 0.72,
    barrierThickness: 0.16,
    spacing: 2.0,
    chunkSamples: 30,
    aheadChunks: 7,
    behindChunks: 2,
    scoreMul: 1.4,
    terrainSurface: 'snow',
    shoulderSurface: 'snow',
    bankMax: 0.03,
  },
  {
    id: 'scenic',
    name: 'Scenic Endless',
    region: 'Countryside cruise · coast and fields',
    description:
      'A wide, relaxed cruise road through fields, hedgerows and farmhouses, with coastal stretches on one side. Flowing curves and gentle hills reward smooth driving.',
    palette: scenicPalette,
    halfWidth: 5.6,
    shoulderWidth: 2.6,
    barrierHeight: 0.7,
    barrierThickness: 0.26,
    spacing: 2.4,
    chunkSamples: 36,
    aheadChunks: 6,
    behindChunks: 2,
    scoreMul: 1.2,
    terrainSurface: 'grass',
    shoulderSurface: 'grass',
    bankMax: 0.03,
    // Low coast: the sea sits 4.5 m below the road so water and boats stay in view from the chase camera.
    waterY: -4.5,
  },
];

export const ENDLESS_IDS: EndlessModeId[] = ['highway', 'mountain', 'scenic'];

export function getEndlessDef(id: string): EndlessModeDef {
  return ENDLESS_MODES.find((m) => m.id === id) ?? ENDLESS_MODES[0];
}

export function isEndlessId(id: string): id is EndlessModeId {
  return ENDLESS_IDS.includes(id as EndlessModeId);
}

// ---------------------------------------------------------------------------------------------
// Deterministic feature plan
// ---------------------------------------------------------------------------------------------

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DEG = Math.PI / 180;
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

type FeatureSeed = Omit<RoadFeature, 'startS' | 'variant'> & { variant?: number };

/** Builds the road plan feature by feature, starting at s = 0. */
export class EndlessPlan {
  readonly def: EndlessModeDef;
  readonly features: RoadFeature[] = [];
  endS = 0;
  private yEnd = 0;
  private readonly rng: () => number;
  private next = 0;
  private cornerDir = 1;
  private readonly queue: FeatureSeed[] = [];
  private cursor = 0;
  // Approximate pose of the plan end (for corridor steering and exact switchback angles)
  private px = 0;
  private pz = 0;
  private ph = 0;
  // Mountain switchback state
  private mtnNext: 'leg' | 'hairpin' = 'hairpin';
  private hairDir = 1;
  private pairAng = Math.PI;

  constructor(def: EndlessModeDef) {
    this.def = def;
    const seed = def.id === 'highway' ? 101 : def.id === 'mountain' ? 202 : 303;
    this.rng = mulberry32(seed);
    this.pushInitial();
  }

  private add(seed: FeatureSeed): RoadFeature {
    const f: RoadFeature = {
      startS: this.endS,
      variant: seed.variant ?? this.next,
      len: seed.len,
      kind: seed.kind,
      k: seed.k,
      grade: seed.grade,
      ramp: seed.ramp,
      tunnel: seed.tunnel,
      overpass: seed.overpass,
      slip: seed.slip,
      coast: seed.coast,
      sign: seed.sign,
    };
    this.features.push(f);
    // Integrate the heading change and the approximate plan pose. The curvature envelope removes
    // exactly `ramp` metres of arc, so a feature turns by k * (len - ramp).
    const dh = f.k * Math.max(0, f.len - f.ramp);
    const mid = this.ph + dh * 0.5;
    this.px += Math.sin(mid) * f.len;
    this.pz += -Math.cos(mid) * f.len;
    this.ph += dh;
    this.endS += f.len;
    this.yEnd += f.grade * f.len;
    this.next++;
    return f;
  }

  private mk(kind: RoadFeature['kind'], len: number, k: number, grade: number): FeatureSeed {
    const ramp = kind === 'straight' ? 0 : clamp(len * 0.3, 3, 12);
    return { len, kind, k, grade, ramp, tunnel: false, overpass: false, slip: false, coast: false, sign: false };
  }

  /** Grade that stays inside [lo, hi] metres of elevation. */
  private grade(maxG: number, lo: number, hi: number): number {
    const r = this.rng();
    if (this.yEnd > hi) return -(0.45 + 0.55 * r) * maxG;
    if (this.yEnd < lo) return (0.45 + 0.55 * r) * maxG;
    return (r * 2 - 1) * maxG;
  }

  ensure(upToS: number): void {
    let guard = 0;
    while (this.endS < upToS && guard++ < 900) this.pushNext();
  }

  private pushNext(): void {
    if (this.queue.length === 0) {
      if (this.def.id === 'highway') this.refillHighway();
      else if (this.def.id === 'mountain') this.refillMountain();
      else this.refillScenic();
    }
    this.add(this.queue.shift()!);
  }

  private pushInitial(): void {
    if (this.def.id === 'mountain') {
      this.add(this.mk('straight', 95, 0, 0.04));
    } else if (this.def.id === 'scenic') {
      // The opening straight runs along the coast so the first view already shows sea and boats
      const s = this.mk('straight', 150, 0, 0);
      s.coast = true;
      this.add(s);
    } else {
      this.add(this.mk('straight', 210, 0, 0.004));
    }
  }

  // ---- Highway: long straights and gentle sweepers that stay in a forward corridor ----

  private refillHighway(): void {
    const rng = this.rng;
    const odd = this.next % 2 === 1;
    if (odd) {
      let dir: number;
      if (Math.abs(this.ph) > 0.45) dir = -Math.sign(this.ph);
      else dir = rng() < 0.5 ? 1 : -1;
      const R = 620 + rng() * 1300;
      const ang = (8 + rng() * 17) * DEG;
      const len = R * ang;
      const s = this.mk('curve', len, dir / R, this.grade(0.022, -8, 14));
      s.ramp = clamp(len * 0.3, 12, 26);
      this.queue.push(s);
    } else {
      let len = 200 + rng() * 260;
      const s = this.mk('straight', len, 0, this.grade(0.022, -8, 14));
      const roll = rng();
      if (roll < 0.18) {
        s.len = 115 + rng() * 60;
        s.grade *= 0.3;
        s.tunnel = true;
      } else if (roll < 0.4) {
        s.overpass = true;
      }
      if (!s.tunnel && rng() < 0.3) s.slip = true;
      if (!s.tunnel && rng() < 0.4) s.sign = true;
      this.queue.push(s);
    }
  }

  // ---- Mountain: a switchback staircase (legs joined by hairpins, each pair nets to the same heading) ----

  private refillMountain(): void {
    const rng = this.rng;
    if (this.mtnNext === 'hairpin') {
      const ramp = 5;
      if (this.hairDir === 1) this.pairAng = (170 + rng() * 9) * DEG;
      const R = 20 + rng() * 8;
      // len is extended by the ramp so the turn is exactly pairAng
      const len = R * this.pairAng + ramp;
      const s = this.mk('hairpin', len, this.hairDir / R, (rng() * 2 - 1) * 0.02);
      s.ramp = ramp;
      this.queue.push(s);
      this.hairDir = this.hairDir === 1 ? -1 : 1;
      this.mtnNext = 'leg';
      return;
    }
    // Leg between two hairpins: a straight, or an S-kink (two equal opposite bends) that keeps the heading
    if (rng() < 0.42) {
      this.queue.push(this.mk('straight', 34 + rng() * 38, 0, this.grade(0.058, -14, 30)));
    } else {
      // Kink: two equal opposite bends that keep the heading. Kept gentle so the legs never meet.
      const R = 55 + rng() * 40;
      const ang = (6 + rng() * 6) * DEG;
      const ramp = clamp(R * ang * 0.35, 3, 8);
      const len = R * ang + ramp;
      const dir = rng() < 0.5 ? 1 : -1;
      const gA = this.grade(0.05, -14, 30);
      const gB = this.grade(0.05, -14, 30);
      this.queue.push({ ...this.mk('curve', len, dir / R, gA), ramp });
      this.queue.push(this.mk('straight', 14 + rng() * 18, 0, gA * 0.5));
      this.queue.push({ ...this.mk('curve', len, -dir / R, gB), ramp });
      this.queue.push(this.mk('straight', 8 + rng() * 12, 0, gB));
    }
    this.mtnNext = 'hairpin';
  }

  // ---- Scenic: flowing sweepers and straights through the countryside ----

  private refillScenic(): void {
    const rng = this.rng;
    const odd = this.next % 2 === 1;
    if (odd) {
      let dir: number;
      if (Math.abs(this.ph) > 0.8) dir = -Math.sign(this.ph);
      else {
        if (rng() < 0.55) this.cornerDir = -this.cornerDir;
        dir = this.cornerDir;
      }
      const R = 130 + rng() * 210;
      const ang = (18 + rng() * 47) * DEG;
      const s = this.mk('curve', R * ang, dir / R, this.grade(0.028, -5, 6));
      s.ramp = clamp(s.len * 0.3, 10, 20);
      s.coast = this.next <= 3 || rng() < 0.32;
      this.queue.push(s);
    } else {
      const s = this.mk('straight', 90 + rng() * 150, 0, this.grade(0.028, -5, 6));
      s.coast = this.next <= 3 || rng() < 0.26;
      s.sign = rng() < 0.3;
      this.queue.push(s);
    }
  }

  /** Feature that contains distance s. */
  featureAt(s: number): RoadFeature {
    const fs = this.features;
    let i = clamp(this.cursor, 0, fs.length - 1);
    while (i > 0 && s < fs[i].startS) i--;
    while (i < fs.length - 1 && s >= fs[i].startS + fs[i].len) i++;
    this.cursor = i;
    return fs[i];
  }
}
