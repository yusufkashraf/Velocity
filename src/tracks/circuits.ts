/**
 * Circuit definitions for Phase 4.
 *
 * Each circuit is described by a sequence of straights and arcs (PathBuilder) so the centreline,
 * elevation profile and closure are easy to control. Track.ts turns a definition into geometry,
 * colliders, scenery, lap timing data and spawn points.
 */

export type ThemeId = 'coast' | 'alpine' | 'forest' | 'desert' | 'urban';

export interface TrackPalette {
  skyTop: number;
  skyHorizon: number;
  skyBottom: number;
  sunDir: [number, number, number];
  sunColor: number;
  sunIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  fogColor: number;
  fogNear: number;
  fogFar: number;
  night: boolean;
  exposure: number;
  groundColor: number;
  groundAccent: number;
  offSurface: 'grass' | 'sand' | 'snow' | 'asphalt';
  asphaltTint: number;
  lineColor: number;
  kerbA: number;
  kerbB: number;
  barrierA: number;
  barrierB: number;
  runoffColor: number;
  terrainSurface: 'grass' | 'sand' | 'snow' | 'asphalt';
}

export interface TrackDef {
  id: string;
  name: string;
  region: string;
  description: string;
  theme: ThemeId;
  palette: TrackPalette;
  /** Sample count along the centreline */
  samples: number;
  /** Half of the asphalt width (m) */
  halfWidth: number;
  kerbWidth: number;
  /** Width of the run-off strip between kerb and barrier (m) */
  runoffWidth: number;
  /** Extra gap from the run-off edge to the barrier inner face (m) */
  barrierGap: number;
  barrierHeight: number;
  barrierThickness: number;
  /** Maximum banking cross-slope (rise/run) */
  bankMax: number;
  /** Grid slot sample (just behind the start line is sampleCount - k; we place cars ahead of the line) */
  gridSample: number;
  /** Sector boundaries as fractions of the lap */
  sectors: [number, number];
  /** Starting elevation of the centreline (m); default 0 */
  baseY?: number;
  /** Elevation of the water plane (coast only) */
  waterY?: number;
  /** Sample ranges (fractions of the lap) that are bridges or tunnels (coast) */
  bridges?: Array<[number, number]>;
  tunnels?: Array<[number, number]>;
  build: (b: PathBuilder) => void;
}

/** Builds centreline control points from straights and arcs. Heading 0 = -Z; positive angle = right turn. */
export class PathBuilder {
  pts: Array<[number, number, number]> = [];
  x = 0;
  z = 0;
  y: number;
  h = 0;

  constructor(y0 = 0) {
    this.y = y0;
    this.pts.push([0, 0, y0]);
  }

  /** Straight of `len` metres with optional elevation change `dy`. */
  line(len: number, dy = 0, step = 8): this {
    const n = Math.max(1, Math.round(len / step));
    for (let i = 0; i < n; i++) {
      this.x += Math.sin(this.h) * (len / n);
      this.z += -Math.cos(this.h) * (len / n);
      this.y += dy / n;
      this.pts.push([this.x, this.z, this.y]);
    }
    return this;
  }

  /** Circular arc of `radius` metres turning `angleDeg` (positive = right) with optional elevation change. */
  arc(radius: number, angleDeg: number, dy = 0, stepDeg = 12): this {
    // Keep control points evenly spaced (about 7 m) so the spline follows the arc closely.
    const maxDeg = (7.5 / radius) * (180 / Math.PI);
    const step = Math.max(1.5, Math.min(stepDeg, maxDeg));
    const n = Math.max(1, Math.ceil(Math.abs(angleDeg) / step));
    const d = ((angleDeg * Math.PI) / 180) / n;
    for (let i = 0; i < n; i++) {
      const mid = this.h + d / 2;
      const step = radius * Math.abs(d);
      this.x += Math.sin(mid) * step;
      this.z += -Math.cos(mid) * step;
      this.y += dy / n;
      this.h += d;
      this.pts.push([this.x, this.z, this.y]);
    }
    return this;
  }

  /**
   * Finish the loop with the shortest arc / straight / arc connector (Dubins) that lands on the
   * start point with heading 0 (facing -Z). This closes the circuit exactly, whatever the layout.
   */
  closeAt(radius: number): this {
    // Already closed and pointing the right way: nothing to add.
    const hErr = Math.abs(this.h - Math.round(this.h / (Math.PI * 2)) * Math.PI * 2);
    if (Math.hypot(this.x, this.z) < 1.0 && hErr < 0.02) return this;
    const px = this.x;
    const py = -this.z;
    const pphi = Math.PI / 2 - this.h;
    const dx = 0 - px;
    const dy = 0 - py;
    const D = Math.hypot(dx, dy) / radius;
    const theta = Math.atan2(dy, dx);
    const mod2pi = (a: number) => {
      let v = a % (Math.PI * 2);
      if (v < 0) v += Math.PI * 2;
      return v;
    };
    const alpha = mod2pi(pphi - theta);
    const beta = mod2pi(Math.PI / 2 - theta);
    type Cand = { type: 'LSL' | 'RSR' | 'LSR' | 'RSL'; t: number; p: number; q: number; cost: number };
    const cands: Cand[] = [];
    const p2lsl = 2 + D * D - 2 * Math.cos(alpha - beta) + 2 * D * (Math.sin(alpha) - Math.sin(beta));
    if (p2lsl >= 0) {
      const tmp = Math.atan2(Math.cos(beta) - Math.cos(alpha), D + Math.sin(alpha) - Math.sin(beta));
      const t = mod2pi(-alpha + tmp);
      const p = Math.sqrt(p2lsl);
      const q = mod2pi(beta - tmp);
      cands.push({ type: 'LSL', t, p, q, cost: t + p + q });
    }
    const p2rsr = 2 + D * D - 2 * Math.cos(alpha - beta) + 2 * D * (Math.sin(beta) - Math.sin(alpha));
    if (p2rsr >= 0) {
      const tmp = Math.atan2(Math.cos(alpha) - Math.cos(beta), D - Math.sin(alpha) + Math.sin(beta));
      const t = mod2pi(alpha - tmp);
      const p = Math.sqrt(p2rsr);
      const q = mod2pi(-beta + tmp);
      cands.push({ type: 'RSR', t, p, q, cost: t + p + q });
    }
    const p2lsr = -2 + D * D + 2 * Math.cos(alpha - beta) + 2 * D * (Math.sin(alpha) + Math.sin(beta));
    if (p2lsr >= 0) {
      const p = Math.sqrt(p2lsr);
      const tmp =
        Math.atan2(-Math.cos(alpha) - Math.cos(beta), D + Math.sin(alpha) + Math.sin(beta)) - Math.atan2(-2, p);
      const t = mod2pi(-alpha + tmp);
      const q = mod2pi(-mod2pi(beta) + tmp);
      cands.push({ type: 'LSR', t, p, q, cost: t + p + q });
    }
    const p2rsl = D * D - 2 + 2 * Math.cos(alpha - beta) - 2 * D * (Math.sin(alpha) + Math.sin(beta));
    if (p2rsl >= 0) {
      const p = Math.sqrt(p2rsl);
      const tmp =
        Math.atan2(Math.cos(alpha) + Math.cos(beta), D - Math.sin(alpha) - Math.sin(beta)) - Math.atan2(2, p);
      const t = mod2pi(alpha - tmp);
      const q = mod2pi(beta - tmp);
      cands.push({ type: 'RSL', t, p, q, cost: t + p + q });
    }
    if (cands.length === 0) throw new Error('closeAt: no connector');
    cands.sort((a, b) => a.cost - b.cost);
    const c = cands[0];
    const deg = (r: number) => (r * 180) / Math.PI;
    const turn = (ch: string, a: number) => {
      if (a > 1e-6) this.arc(radius, (ch === 'L' ? -1 : 1) * deg(a), 0);
    };
    turn(c.type[0], c.t);
    if (c.p > 1e-6) this.line(c.p * radius, 0, 6);
    turn(c.type[2], c.q);
    return this;
  }
}

/** Close the loop: spread the residual gap over the loop, drop the duplicate end point and centre it. */
export function finalizePath(pts: Array<[number, number, number]>): Array<[number, number, number]> {
  const n = pts.length;
  const first = pts[0];
  const last = pts[n - 1];
  const rx = last[0] - first[0];
  const rz = last[1] - first[1];
  const ry = last[2] - first[2];
  // Smoothly absorb the residual gap so that the loop closes exactly.
  for (let i = 1; i < n; i++) {
    const t = i / (n - 1);
    const s = t * t * (3 - 2 * t);
    pts[i] = [pts[i][0] - rx * s, pts[i][1] - rz * s, pts[i][2] - ry * s];
  }
  // The corrected last point now equals the first point: drop it (closed Catmull-Rom does not repeat).
  pts.pop();
  const out = pts;
  // Centre on the bounding box
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of out) {
    minX = Math.min(minX, p[0]);
    maxX = Math.max(maxX, p[0]);
    minZ = Math.min(minZ, p[1]);
    maxZ = Math.max(maxZ, p[1]);
  }
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  for (const p of out) {
    p[0] -= cx;
    p[1] -= cz;
  }
  return out;
}

export function buildControlPoints(def: TrackDef): Array<[number, number, number]> {
  const b = new PathBuilder(def.baseY ?? 0);
  def.build(b);
  return finalizePath(b.pts);
}

// ---------------------------------------------------------------------------------------------
// 1. Pacific Coastal Highway
// ---------------------------------------------------------------------------------------------
const coast: TrackDef = {
  id: 'coast',
  name: 'Pacific Coastal Highway',
  region: 'West Coast · USA',
  description:
    'A long, flowing coast road between cliffs and the ocean. Fast sweepers, two tunnels and two bridges over sea inlets. Bright, open daylight.',
  theme: 'coast',
  samples: 960,
  halfWidth: 6.0,
  kerbWidth: 0.5,
  runoffWidth: 3.2,
  barrierGap: 0.4,
  barrierHeight: 0.85,
  barrierThickness: 0.28,
  bankMax: 0.045,
  gridSample: 6,
  sectors: [0.33, 0.66],
  baseY: 14,
  waterY: 0,
  bridges: [
    [0.1, 0.2],
    [0.56, 0.65],
  ],
  tunnels: [
    [0.3, 0.37],
    [0.78, 0.85],
  ],
  palette: {
    skyTop: 0x0d4fb8,
    skyHorizon: 0xa2d2f4,
    skyBottom: 0x6f9ec0,
    sunDir: [0.42, 0.72, 0.4],
    sunColor: 0xfff3dd,
    sunIntensity: 3.6,
    hemiSky: 0xa4ccff,
    hemiGround: 0x6a7f5a,
    hemiIntensity: 0.95,
    fogColor: 0xb9d8ee,
    fogNear: 240,
    fogFar: 1500,
    night: false,
    exposure: 1.05,
    groundColor: 0x5e8a45,
    groundAccent: 0xb29a76,
    offSurface: 'asphalt',
    asphaltTint: 0x8a8f96,
    lineColor: 0xf2f2ea,
    kerbA: 0xd62828,
    kerbB: 0xf1f1ee,
    barrierA: 0xe8e8e2,
    barrierB: 0xd42f28,
    runoffColor: 0x9a9a96,
    terrainSurface: 'grass',
  },
  build: (b) => {
    b.arc(150, 90, 1);
    b.line(100, 4);
    b.arc(150, -30, 0);
    b.line(120, 2);
    b.arc(150, 30, 0);
    b.line(120, -1);
    b.arc(140, 90, 1);
    b.line(170, -2);
    b.arc(120, 90, -1);
    b.line(483.9, -2);
    b.arc(160, 90, -2);
    b.line(19.8, 0);
    b.closeAt(90);
  },
};

// ---------------------------------------------------------------------------------------------
// 2. Alpine Mountain Pass
// ---------------------------------------------------------------------------------------------
const alpine: TrackDef = {
  id: 'alpine',
  name: 'Alpine Mountain Pass',
  region: 'Central Alps',
  description:
    'A climb and descent through the mountains. Tight hairpins, a blind crest and snow-capped peaks above the pines. Cool light and thin haze.',
  theme: 'alpine',
  samples: 840,
  halfWidth: 5.2,
  kerbWidth: 0.55,
  runoffWidth: 2.4,
  barrierGap: 0.4,
  barrierHeight: 0.8,
  barrierThickness: 0.28,
  bankMax: 0.035,
  gridSample: 6,
  sectors: [0.33, 0.66],
  palette: {
    skyTop: 0x11499e,
    skyHorizon: 0xb8d5f0,
    skyBottom: 0x8ba6c0,
    sunDir: [0.35, 0.55, 0.55],
    sunColor: 0xeef4ff,
    sunIntensity: 2.7,
    hemiSky: 0xa9c2e0,
    hemiGround: 0x6b7a76,
    hemiIntensity: 0.95,
    fogColor: 0xc4d6e8,
    fogNear: 170,
    fogFar: 1500,
    night: false,
    exposure: 1.0,
    groundColor: 0x6d7f6a,
    groundAccent: 0xe8eef4,
    offSurface: 'snow',
    asphaltTint: 0x8c9298,
    lineColor: 0xf4f4ee,
    kerbA: 0x1f4fa8,
    kerbB: 0xf1f1ee,
    barrierA: 0xf0f0ec,
    barrierB: 0xc8202a,
    runoffColor: 0xdfe7ee,
    terrainSurface: 'snow',
  },
  build: (b) => {
    b.line(150, 8);
    b.arc(16, 180, 2);
    b.line(130, -6);
    b.arc(16, -180, -1);
    b.line(130, 5);
    b.arc(16, 180, 1);
    b.line(150, -4);
    b.line(70, 0);
    b.arc(28, -90, -1);
    b.line(120, 0);
    b.arc(40, 90, -1);
    b.line(100, 0);
    b.arc(45, 90, -1);
    b.line(194, -2);
    b.arc(45, 90, 0);
    b.line(238, 0);
    b.closeAt(40);
  },
};

// ---------------------------------------------------------------------------------------------
// 3. Forest Technical Circuit
// ---------------------------------------------------------------------------------------------
const forest: TrackDef = {
  id: 'forest',
  name: 'Forest Technical Circuit',
  region: 'Black Forest · Germany',
  description:
    'A short, tight handling circuit cut into dense woodland. Linked corners come one after another and the trees stand close to the barriers. Dappled green shade.',
  theme: 'forest',
  samples: 720,
  halfWidth: 4.8,
  kerbWidth: 0.5,
  runoffWidth: 2.0,
  barrierGap: 0.35,
  barrierHeight: 0.75,
  barrierThickness: 0.26,
  bankMax: 0.03,
  gridSample: 6,
  sectors: [0.33, 0.66],
  palette: {
    skyTop: 0x1c587e,
    skyHorizon: 0xa6c9c6,
    skyBottom: 0x6d8f88,
    sunDir: [0.55, 0.62, 0.25],
    sunColor: 0xf3efd0,
    sunIntensity: 2.2,
    hemiSky: 0x9fc3b4,
    hemiGround: 0x33442c,
    hemiIntensity: 0.8,
    fogColor: 0x9cb6a8,
    fogNear: 55,
    fogFar: 430,
    night: false,
    exposure: 1.0,
    groundColor: 0x3b5a2c,
    groundAccent: 0x5a4630,
    offSurface: 'grass',
    asphaltTint: 0x767b80,
    lineColor: 0xe8e8e0,
    kerbA: 0xc82020,
    kerbB: 0xf1f1ee,
    barrierA: 0x7a5c3c,
    barrierB: 0x5e452c,
    runoffColor: 0x4d6b3a,
    terrainSurface: 'grass',
  },
  build: (b) => {
    b.line(45);
    b.arc(20, 90, 1);
    b.line(28);
    b.arc(18, -80, 0);
    b.line(24);
    b.arc(18, 75, 0);
    b.line(26);
    b.arc(22, 95, 0);
    b.line(36);
    b.arc(18, -70, 0);
    b.line(22);
    b.arc(18, 65, 0);
    b.line(40);
    b.arc(22, 85, -1);
    b.line(34);
    b.arc(18, -60, 0);
    b.line(20);
    b.arc(18, 60, 0);
    b.line(30);
    b.arc(20, -50, 0);
    b.line(26);
    b.arc(20, 50, 0);
    b.line(40);
    b.arc(22, 100, 0);
    b.line(40);
    b.closeAt(18);
  },
};

// ---------------------------------------------------------------------------------------------
// 4. Desert Canyon Sprint
// ---------------------------------------------------------------------------------------------
const desert: TrackDef = {
  id: 'desert',
  name: 'Desert Canyon Sprint',
  region: 'Red Rock · Arizona',
  description:
    'A fast, open sprint through red sandstone country. Long sweepers, rock walls and mesas, sand and dust under a harsh overhead sun.',
  theme: 'desert',
  samples: 900,
  halfWidth: 6.4,
  kerbWidth: 0.5,
  runoffWidth: 4.5,
  barrierGap: 0.4,
  barrierHeight: 0.8,
  barrierThickness: 0.3,
  bankMax: 0.035,
  gridSample: 6,
  sectors: [0.33, 0.66],
  palette: {
    skyTop: 0x1b5cba,
    skyHorizon: 0xe9d0ac,
    skyBottom: 0xc09a70,
    sunDir: [0.1, 0.95, 0.25],
    sunColor: 0xfff2d2,
    sunIntensity: 3.9,
    hemiSky: 0xffe6c4,
    hemiGround: 0xa06a3c,
    hemiIntensity: 0.85,
    fogColor: 0xe8c48f,
    fogNear: 140,
    fogFar: 1050,
    night: false,
    exposure: 1.02,
    groundColor: 0xc78a50,
    groundAccent: 0x9a5a32,
    offSurface: 'sand',
    asphaltTint: 0x9a948c,
    lineColor: 0xf4efe2,
    kerbA: 0xd9491f,
    kerbB: 0xf3ead6,
    barrierA: 0xe9dcc4,
    barrierB: 0xb5481f,
    runoffColor: 0xcfa36c,
    terrainSurface: 'sand',
  },
  build: (b) => {
    b.line(80, 2);
    b.arc(120, 55, 1);
    b.line(90, 0);
    b.arc(150, -45, -1);
    b.line(70, -1);
    b.arc(110, 70, 0);
    b.line(90, 1);
    b.arc(140, 60, 0);
    b.line(70, 0);
    b.arc(160, -50, 0);
    b.line(80, 1);
    b.arc(125, 75, 0);
    b.line(65, 0);
    b.arc(150, 60, 0);
    b.line(90, -1);
    b.arc(180, -50, 0);
    b.line(65, 0);
    b.arc(130, 65, 0);
    b.line(55, 0);
    b.arc(120, 40, 0);
    b.line(50, -2);
    b.arc(140, 80, 0);
    b.closeAt(80);
  },
};

// ---------------------------------------------------------------------------------------------
// 5. Urban Night Circuit
// ---------------------------------------------------------------------------------------------
const urban: TrackDef = {
  id: 'urban',
  name: 'Urban Night Circuit',
  region: 'Downtown · Tokyo',
  description:
    'A street circuit closed for the night. Ninety-degree corners, chicanes, concrete walls, towers with lit windows, street lights and neon signage. Car headlights show the road.',
  theme: 'urban',
  samples: 760,
  halfWidth: 5.0,
  kerbWidth: 0.45,
  runoffWidth: 1.0,
  barrierGap: 0.3,
  barrierHeight: 1.1,
  barrierThickness: 0.35,
  bankMax: 0.015,
  gridSample: 6,
  sectors: [0.33, 0.66],
  palette: {
    skyTop: 0x050814,
    skyHorizon: 0x1a2444,
    skyBottom: 0x070910,
    sunDir: [-0.35, 0.55, 0.4],
    sunColor: 0x9fb4ff,
    sunIntensity: 0.55,
    hemiSky: 0x3a4c86,
    hemiGround: 0x191b28,
    hemiIntensity: 0.65,
    fogColor: 0x121a30,
    fogNear: 80,
    fogFar: 520,
    night: true,
    exposure: 1.15,
    groundColor: 0x1a1c22,
    groundAccent: 0x262932,
    offSurface: 'asphalt',
    asphaltTint: 0x6d727a,
    lineColor: 0xf0f0ea,
    kerbA: 0xd8ff3c,
    kerbB: 0x15171a,
    barrierA: 0x2a2e38,
    barrierB: 0xd8ff3c,
    runoffColor: 0x5a5f68,
    terrainSurface: 'asphalt',
  },
  build: (b) => {
    b.line(200, 0);
    b.arc(22, 90, 0);
    b.line(120, 0);
    b.arc(22, -90, 0);
    b.line(80, 0);
    b.arc(20, 90, 0);
    b.line(140, 0);
    b.arc(22, 90, 0);
    b.line(90, 0);
    b.arc(20, -90, 0);
    b.line(90, 0);
    b.arc(20, 90, 0);
    b.line(140, 0);
    b.arc(22, 90, 0);
    b.line(80, 0);
    b.arc(20, -90, 0);
    b.line(120, 0);
    b.arc(22, 90, 0);
    b.line(90, 0);
    b.arc(20, 90, 0);
    b.line(70, 0);
    b.closeAt(20);
  },
};

export const CIRCUITS: TrackDef[] = [coast, alpine, forest, desert, urban];
export const DEFAULT_CIRCUIT_ID = 'coast';
export function getCircuitDef(id: string): TrackDef {
  return CIRCUITS.find((c) => c.id === id) ?? CIRCUITS[0];
}
