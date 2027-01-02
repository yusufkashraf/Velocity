import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildBodyShell } from './bodyShell';

/**
 * Procedural car body builder (Stage 1 realism overhaul).
 *
 * A car is no longer one lofted blob. The shell is built from real parts:
 *  - lower body: a lofted skin from the side profile with a near-vertical side, a shoulder
 *    crease, a crowned bonnet/deck and wheel arches cut into the lower edge and flared
 *  - greenhouse: separate roof panel, windscreen, rear glass, side glass panes, A/C pillars,
 *    roof rails, B-pillar and window trim
 *  - arch lips with real thickness and dark wheel wells behind the wheels
 *  - bonnet top patch (also used as the detachable bonnet panel)
 *
 * All geometry is in the car frame with y measured above the ground (cogHeight = 0).
 * The player model translates it down by cogHeight when it builds its parts.
 */

export interface CabinSpec {
  windshieldBase: [number, number];
  roofFront: [number, number];
  roofRear: [number, number];
  rearGlassBase: [number, number];
  /** Kept for damage placement and the garage: midpoint of the side glass */
  side: { z: number; y: number; len: number; h: number };
  /** Split the side glass with a B-pillar (four-seat cars) */
  bPillar?: boolean;
}

export interface CarShape {
  width: number;
  wheelbase: number;
  frontWeight: number;
  wheelRadius: number;
  profile: Array<[number, number]>;
  cabin: CabinSpec;
  taperStart: number;
  taperTop: number;
  taperAmount: number;
  /** Detail level: player cars use dense tessellation, civilians a lighter one */
  detail?: 'player' | 'civilian';
  /** Extra radius around the tyre for the arch opening (m). Default 0.075 */
  archPad?: number;
  /** Extra outward flare of the wheel arches (m). Default 0.034 */
  archFlare?: number;
  /** Override the roof half-width (vans and buses are boxy) */
  roofHalf?: number;
  /** Override the belt half-width where the side glass sits on the body */
  beltHalf?: number;
  /** How far below the roof centre line the top of the side glass sits (buses: high band) */
  glassTopInset?: number;
  /** Explicit side glass ranges [z0, z1] in metres; otherwise the cabin is split at side.z */
  sideWindows?: Array<[number, number]>;
  /** Visible arch lips / wheel wells */
  lightDetail?: boolean;
}

export interface ShapeLayout {
  minZ: number;
  maxZ: number;
  halfW: number;
  beltHalf: number;
  roofHalf: number;
  archR: number;
  wheelZFront: number;
  wheelZRear: number;
  cog: number;
  profileTop(z: number): number;
  beltAt(z: number): number;
  lowerTop(z: number): number;
  roofEdge(z: number): number;
}

const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
function profileLines(profile: Array<[number, number]>): {
  top(z: number): number;
  bottom(z: number): number;
  minZ: number;
  maxZ: number;
} {
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [z] of profile) {
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const segs: Array<[number, number, number, number]> = [];
  for (let i = 0; i < profile.length; i++) {
    const a = profile[i];
    const b = profile[(i + 1) % profile.length];
    segs.push([a[0], a[1], b[0], b[1]]);
  }
  const top = (z: number): number => {
    let best = -Infinity;
    for (const [z0, y0, z1, y1] of segs) {
      if (z0 === z1) continue;
      if (z >= Math.min(z0, z1) && z <= Math.max(z0, z1)) {
        const y = y0 + ((y1 - y0) * (z - z0)) / (z1 - z0);
        if (y > best) best = y;
      }
    }
    return best === -Infinity ? 0.5 : best;
  };
  const bottom = (z: number): number => {
    let best = Infinity;
    for (const [z0, y0, z1, y1] of segs) {
      if (z0 === z1) continue;
      if (z >= Math.min(z0, z1) && z <= Math.max(z0, z1)) {
        const y = y0 + ((y1 - y0) * (z - z0)) / (z1 - z0);
        if (y < best) best = y;
      }
    }
    return best === Infinity ? 0.25 : best;
  };
  return { top, bottom, minZ, maxZ };
}

function smoothArr(arr: number[], passes: number): void {
  for (let p = 0; p < passes; p++) {
    let prev = arr[0];
    for (let i = 1; i < arr.length - 1; i++) {
      const cur = arr[i];
      arr[i] = (prev + cur * 2 + arr[i + 1]) * 0.25;
      prev = cur;
    }
  }
}

export function shapeLayout(shape: CarShape): ShapeLayout {
  const lines = profileLines(shape.profile);
  const ws = shape.cabin.windshieldBase;
  const rg = shape.cabin.rearGlassBase;
  const halfW = shape.width * 0.5;
  const beltHalf = shape.beltHalf ?? halfW - 0.08;
  const roofHalf = shape.roofHalf ?? Math.max(0.5, shape.width * 0.36);
  const beltSpan = Math.max(0.01, rg[0] - ws[0]);
  const beltAt = (z: number): number => ws[1] + (rg[1] - ws[1]) * clamp((z - ws[0]) / beltSpan, 0, 1);
  const lowerTop = (z: number): number => {
    if (z > ws[0] + 0.001 && z < rg[0] - 0.001) return Math.min(lines.top(z), beltAt(z));
    return lines.top(z);
  };
  const glassInset = shape.glassTopInset ?? 0.04;
  const roofEdge = (z: number): number => lines.top(z) - glassInset;
  return {
    minZ: lines.minZ,
    maxZ: lines.maxZ,
    halfW,
    beltHalf,
    roofHalf,
    archR: shape.wheelRadius + (shape.archPad ?? 0.05),
    wheelZFront: -(shape.wheelbase * (1 - shape.frontWeight)),
    wheelZRear: shape.wheelbase * shape.frontWeight,
    cog: 0,
    profileTop: lines.top,
    beltAt,
    lowerTop,
    roofEdge,
  };
}

// ---------------------------------------------------------------------------------------------
// Small geometry helpers
// ---------------------------------------------------------------------------------------------

function ensureUv(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  if (!geo.getAttribute('uv')) {
    const n = geo.getAttribute('position').count;
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  }
  return geo;
}

function makeGrid(rows: number, cols: number, fn: (u: number, v: number) => [number, number, number]): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < rows; i++) {
    const v = i / (rows - 1);
    for (let j = 0; j < cols; j++) {
      const u = (j / (cols - 1)) * 2 - 1;
      const p = fn(u, v);
      pos.push(p[0], p[1], p[2]);
      uv.push(j / (cols - 1), v);
    }
  }
  for (let i = 0; i < rows - 1; i++) {
    for (let j = 0; j < cols - 1; j++) {
      const a = i * cols + j;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Tube between two points (pillars, rails, trim). */
export function tubeGeo(a: [number, number, number], b: [number, number, number], radius: number, segments = 10): THREE.BufferGeometry {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const dir = vb.clone().sub(va);
  const len = dir.length();
  const g = new THREE.CylinderGeometry(radius, radius, len, segments, 1, false);
  g.translate(0, len / 2, 0);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  g.applyQuaternion(q);
  g.translate(va.x, va.y, va.z);
  return ensureUv(g);
}

// ---------------------------------------------------------------------------------------------
// Lower body skin
// ---------------------------------------------------------------------------------------------

/** Cross-section template: [xScale, t] from bottom centre to top centre. */
const RING_LEVELS: Array<[number, number]> = [
  [0.0, 0.0],
  [0.62, 0.004],
  [0.9, 0.012],
  [0.975, 0.05],
  [0.995, 0.16],
  [1.0, 0.36],
  [1.0, 0.52],
  [0.995, 0.62],
  [0.99, 0.74],
  [0.985, 0.86],
  [0.965, 0.945],
  [0.87, 0.985],
  [0.0, 1.0],
];

function ringFor(shape: CarShape): Array<[number, number]> {
  if (shape.detail === 'civilian') {
    const pick = [0, 2, 3, 4, 5, 6, 8, 10, 11, 12];
    return pick.map((i) => RING_LEVELS[i]);
  }
  return RING_LEVELS;
}

/** Build the lower body skin (everything below the beltline). Ground-relative y. */
export function buildLowerBody(shape: CarShape): THREE.BufferGeometry {
  const L = shapeLayout(shape);
  const player = shape.detail === 'player' || shape.detail === undefined;
  const stations = player ? 44 : 20;
  const zs: number[] = [];
  const tops: number[] = [];
  const bots: number[] = [];
  const len = L.maxZ - L.minZ;
  for (let i = 0; i <= stations; i++) {
    const z = L.minZ + (len * i) / stations;
    zs.push(z);
    tops.push(L.lowerTop(z));
    bots.push(profileLines(shape.profile).bottom(z));
  }
  smoothArr(tops, 2);
  smoothArr(bots, 2);

  const levels = ringFor(shape);
  const halfCount = levels.length - 1;
  const ringPts = halfCount * 2;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const halfW = L.halfW;
  const tapStart = shape.taperStart;
  const tapTop = shape.taperTop;
  const taperAmount = shape.taperAmount;
  const maxHalf = halfW + 0.035;

  for (let s = 0; s <= stations; s++) {
    const z = zs[s];
    // Wheel arch cut: the lower edge follows the arch circle over each axle
    let yBase = bots[s];
    let flare = 0;
    for (const wz of [L.wheelZFront, L.wheelZRear]) {
      const dz = Math.abs(z - wz);
      if (dz < L.archR) {
        const q = Math.sqrt(Math.max(0, 1 - (dz / L.archR) * (dz / L.archR)));
        const yArch = shape.wheelRadius + L.archR * q;
        if (yArch > yBase) yBase = yArch;
        flare = Math.max(flare, 0.032 * q * q);
      }
    }
    const yT = Math.max(yBase + 0.035, tops[s]);
    const baseHalf = halfW - 0.025 + flare;
    for (let k = 0; k < ringPts; k++) {
      const right = k < halfCount;
      const li = right ? k : ringPts - k;
      const [xs, t] = levels[li];
      const y = yBase + (yT - yBase) * t + (li === levels.length - 1 ? 0.012 : 0);
      // Upper taper (tumblehome above the shoulder) and the wheel-arch flare
      const tt = clamp((y - tapStart) / Math.max(0.01, tapTop - tapStart), 0, 1);
      const taper = 1 - taperAmount * tt * tt;
      const w = Math.min(maxHalf, (baseHalf + (li >= 5 ? 0.01 : 0)) * taper);
      const x = right ? xs * w : -xs * w;
      pos.push(x, y, z);
      uv.push(k / ringPts, s / stations);
    }
    if (s > 0) {
      const a = (s - 1) * ringPts;
      const b = s * ringPts;
      // Player cars have a cockpit: leave the top deck open over the cabin so the
      // interior is not covered by a painted lid at belt height.
      const zA = zs[s - 1];
      const zB = zs[s];
      const wsZ = shape.cabin.windshieldBase[0];
      const rgZ = shape.cabin.rearGlassBase[0];
      const openDeck = player && zA >= wsZ + 0.015 && zB <= rgZ - 0.02;
      for (let k = 0; k < ringPts; k++) {
        if (openDeck && (k === halfCount - 1 || k === halfCount)) continue;
        const k1 = (k + 1) % ringPts;
        idx.push(a + k, a + k1, b + k);
        idx.push(a + k1, b + k1, b + k);
      }
    }
  }

  // Rounded nose and tail caps
  const addCap = (atFront: boolean): void => {
    const s = atFront ? 0 : stations;
    const zEdge = atFront ? L.minZ - 0.008 : L.maxZ + 0.008;
    const yB = bots[s];
    const yT = Math.max(yB + 0.05, tops[s]);
    const mid = (yB + yT) * 0.5;
    const capBase = pos.length / 3;
    const ringStart = s * ringPts;
    for (let k = 0; k < ringPts; k++) {
      const px = pos[(ringStart + k) * 3];
      const py = pos[(ringStart + k) * 3 + 1];
      pos.push(px * 0.88, mid + (py - mid) * 0.88, zEdge);
      uv.push(0, 0);
    }
    const centre = pos.length / 3;
    pos.push(0, mid, zEdge + (atFront ? -0.008 : 0.008));
    uv.push(0, 0);
    for (let k = 0; k < ringPts; k++) {
      const k1 = (k + 1) % ringPts;
      if (atFront) idx.push(ringStart + k, capBase + k, capBase + k1, ringStart + k, capBase + k1, ringStart + k1);
      else idx.push(ringStart + k, capBase + k1, capBase + k, ringStart + k, ringStart + k1, capBase + k1);
    }
    for (let k = 0; k < ringPts; k++) {
      const k1 = (k + 1) % ringPts;
      if (atFront) idx.push(capBase + k, centre, capBase + k1);
      else idx.push(capBase + k, capBase + k1, centre);
    }
  };
  addCap(true);
  addCap(false);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

// ---------------------------------------------------------------------------------------------
// Greenhouse: roof, glass and frames
// ---------------------------------------------------------------------------------------------

/** Roof panel (ground-relative y). */
export function buildRoof(shape: CarShape): THREE.BufferGeometry {
  const L = shapeLayout(shape);
  const rf = shape.cabin.roofFront;
  const rr = shape.cabin.roofRear;
  const z0 = rf[0] - 0.02;
  const z1 = rr[0] + 0.02;
  const steps = shape.detail === 'civilian' ? 5 : 9;
  const rows: number[] = [];
  for (let i = 0; i < steps; i++) rows.push(z0 + ((z1 - z0) * i) / (steps - 1));
  const cols = shape.detail === 'civilian' ? 5 : 9;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < rows.length; i++) {
    const z = rows[i];
    const yC = L.profileTop(z);
    for (let j = 0; j < cols; j++) {
      const u = (j / (cols - 1)) * 2 - 1;
      const x = u * L.roofHalf;
      const y = yC - 0.035 * Math.pow(Math.abs(u), 2.2);
      pos.push(x, y, z);
      uv.push(j / (cols - 1), i / (rows.length - 1));
    }
  }
  for (let i = 0; i < rows.length - 1; i++) {
    for (let j = 0; j < cols - 1; j++) {
      const a = i * cols + j;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Curved windscreen glass. */
export function buildWindscreen(shape: CarShape, bulge = 0.055): THREE.BufferGeometry {
  const L = shapeLayout(shape);
  const ws = shape.cabin.windshieldBase;
  const rf = shape.cabin.roofFront;
  const rows = shape.detail === 'civilian' ? 4 : 7;
  const cols = shape.detail === 'civilian' ? 5 : 11;
  return makeGrid(rows, cols, (u, v) => {
    const half = L.beltHalf * 0.94 + (L.roofHalf - L.beltHalf * 0.94) * v;
    const x = u * half;
    const z = ws[0] + (rf[0] - ws[0]) * v - bulge * (1 - u * u) * Math.sin(Math.PI * v);
    const y = ws[1] + (rf[1] - ws[1]) * v + 0.012 * (1 - u * u) * Math.sin(Math.PI * v);
    return [x, y, z];
  });
}

/** Curved rear window. */
export function buildRearGlass(shape: CarShape, bulge = 0.04): THREE.BufferGeometry {
  const L = shapeLayout(shape);
  const rr = shape.cabin.roofRear;
  const rg = shape.cabin.rearGlassBase;
  const rows = shape.detail === 'civilian' ? 4 : 6;
  const cols = shape.detail === 'civilian' ? 5 : 9;
  return makeGrid(rows, cols, (u, v) => {
    const half = L.roofHalf + (L.beltHalf * 0.92 - L.roofHalf) * v;
    const x = u * half;
    const z = rr[0] + (rg[0] - rr[0]) * v + bulge * (1 - u * u) * Math.sin(Math.PI * v);
    const y = rr[1] + (rg[1] - rr[1]) * v + 0.008 * (1 - u * u) * Math.sin(Math.PI * v);
    return [x, y, z];
  });
}

/** Side window pane for one side (+1 right, -1 left), ground-relative y. */
export function buildSideGlass(shape: CarShape, side: 1 | -1, zStart?: number, zEnd?: number): THREE.BufferGeometry {
  const L = shapeLayout(shape);
  const ws = shape.cabin.windshieldBase;
  const rf = shape.cabin.roofFront;
  const rr = shape.cabin.roofRear;
  const rg = shape.cabin.rearGlassBase;
  const aZ = ws[0] + 0.1;
  const bZ = rf[0] + 0.015;
  const cZ = rr[0] - 0.015;
  const dZ = rg[0] - 0.08;
  const zA = zStart ?? aZ;
  const zD = zEnd ?? dZ;
  const topAt = (z: number): number => {
    if (z <= bZ) {
      const t = clamp((z - aZ) / Math.max(0.01, bZ - aZ), 0, 1);
      return (L.beltAt(zA) + 0.02) + (rf[1] - 0.035 - (L.beltAt(zA) + 0.02)) * t;
    }
    if (z <= cZ) return L.roofEdge(z) - 0.012;
    const t = clamp((z - cZ) / Math.max(0.01, dZ - cZ), 0, 1);
    return (rr[1] - 0.035) + (L.beltAt(zD) + 0.02 - (rr[1] - 0.035)) * t;
  };
  const rows = shape.detail === 'civilian' ? 3 : 6;
  const cols = shape.detail === 'civilian' ? 4 : 9;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < rows; i++) {
    const t = i / (rows - 1);
    for (let j = 0; j < cols; j++) {
      const f = j / (cols - 1);
      const z = zA + (zD - zA) * f;
      const yB = L.beltAt(z) + 0.012;
      const yT = Math.max(yB + 0.03, topAt(z));
      const y = yB + (yT - yB) * t;
      const xb = L.beltHalf - 0.005;
      const xt = L.roofHalf - 0.008;
      const x = side * (xb + (xt - xb) * t + 0.01 * Math.sin(Math.PI * t));
      pos.push(x, y, z);
      uv.push(f, t);
    }
  }
  for (let i = 0; i < rows - 1; i++) {
    for (let j = 0; j < cols - 1; j++) {
      const a = i * cols + j;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      if (side > 0) idx.push(a, b, c, b, d, c);
      else idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * Closed cabin shell: a solid painted canopy from the windscreen base over the roof to
 * the rear glass base. It joins the lower body at the beltline, gives real A/B/C pillars
 * and quarter panels, and forms the windscreen, roof and rear-window surface. Glass panes
 * and rubber seals are laid onto it as overlays, so the cabin is never see-through.
 */
export function buildCabinShell(shape: CarShape): THREE.BufferGeometry {
  const L = shapeLayout(shape);
  const light = shape.detail === 'civilian';
  const ws = shape.cabin.windshieldBase;
  const rg = shape.cabin.rearGlassBase;
  const stations = light ? 10 : 26;
  const K = 11;
  const crown = 0.024;
  const edgeInset = light ? 0.035 : 0.048;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= stations; i++) {
    const z = ws[0] + ((rg[0] - ws[0]) * i) / stations;
    const topY = L.profileTop(z);
    const yB = L.beltAt(z);
    const yR = Math.max(yB + 0.01, topY - edgeInset);
    for (let j = 0; j < K; j++) {
      let x: number;
      let y: number;
      if (j <= 3) {
        const t = j / 3;
        x = L.beltHalf + (L.roofHalf - L.beltHalf) * t + 0.012 * Math.sin(Math.PI * t);
        y = (yB - 0.07) + (yR - (yB - 0.07)) * t;
        if (j === 0) x = L.beltHalf + 0.004;
      } else if (j === 4) {
        x = L.roofHalf * 0.5;
        y = topY - crown * 0.25;
      } else if (j === 5) {
        x = 0;
        y = topY;
      } else if (j === 6) {
        x = -L.roofHalf * 0.5;
        y = topY - crown * 0.25;
      } else {
        const t = (10 - j) / 3;
        x = -(L.beltHalf + (L.roofHalf - L.beltHalf) * t + 0.012 * Math.sin(Math.PI * t));
        y = (yB - 0.07) + (yR - (yB - 0.07)) * t;
        if (j === 10) x = -(L.beltHalf + 0.004);
      }
      pos.push(x, y, z);
      uv.push(j / (K - 1), i / stations);
    }
    if (i > 0) {
      const a = (i - 1) * K;
      const b = i * K;
      for (let j = 0; j < K - 1; j++) {
        idx.push(a + j, a + j + 1, b + j);
        idx.push(a + j + 1, b + j + 1, b + j);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

export interface ShapeGeos {
  lower: THREE.BufferGeometry;
  roof: THREE.BufferGeometry;
  windscreen: THREE.BufferGeometry;
  rearGlass: THREE.BufferGeometry;
  sideL: THREE.BufferGeometry;
  sideR: THREE.BufferGeometry;
  /** Painted pillars, roof rails and headers */
  framePaint: THREE.BufferGeometry;
  /** Dark window trim, B-pillars and seals */
  frameTrim: THREE.BufferGeometry;
  /** Painted wheel-arch lips */
  archLips: THREE.BufferGeometry;
  /** Dark wheel wells behind the wheels */
  wheelWells: THREE.BufferGeometry;
}

/** Build everything that belongs to the body silhouette and greenhouse. */
export function buildShapeGeosLegacy(shape: CarShape): ShapeGeos {
  const L = shapeLayout(shape);
  const ws = shape.cabin.windshieldBase;
  const rf = shape.cabin.roofFront;
  const rr = shape.cabin.roofRear;
  const rg = shape.cabin.rearGlassBase;
  const light = shape.detail === 'civilian';
  const sideR = buildSideGlass(shape, 1);
  const sideL = buildSideGlass(shape, -1);
  const windscreen = buildWindscreen(shape);
  const rearGlass = buildRearGlass(shape);

  // ---- Greenhouse: solid cabin shell (paint) + rubber seals around the glass ----
  // The old painted tube frame is gone: pillars and quarter panels are part of the
  // cabin shell, so the roof and sides are closed surfaces.
  const fp: THREE.BufferGeometry[] = [];
  const ft: THREE.BufferGeometry[] = [];
  const seg = light ? 5 : 8;
  const sealR = light ? 0.016 : 0.017;
  // windscreen seal (base, top/header, both A-pillar edges)
  const wsHalfBase = L.beltHalf * 0.94;
  ft.push(tubeGeo([-wsHalfBase, ws[1] + 0.01, ws[0]], [wsHalfBase, ws[1] + 0.01, ws[0]], sealR, seg));
  ft.push(tubeGeo([-L.roofHalf, rf[1] + 0.006, rf[0] - 0.01], [L.roofHalf, rf[1] + 0.006, rf[0] - 0.01], sealR, seg));
  for (const sgn of [-1, 1] as const) {
    const n = light ? 2 : 4;
    for (let k = 0; k < n; k++) {
      const t0 = k / n;
      const t1 = (k + 1) / n;
      const px = (t: number): [number, number, number] => [
        sgn * (wsHalfBase + (L.roofHalf - wsHalfBase) * t),
        ws[1] + (rf[1] - ws[1]) * t + 0.008,
        ws[0] + (rf[0] - ws[0]) * t + 0.004 * Math.sin(Math.PI * t),
      ];
      ft.push(tubeGeo(px(t0), px(t1), sealR, seg));
    }
  }
  // rear glass seal
  const rgHalf = L.beltHalf * 0.92;
  ft.push(tubeGeo([-L.roofHalf, rr[1] + 0.006, rr[0] + 0.01], [L.roofHalf, rr[1] + 0.006, rr[0] + 0.01], sealR, seg));
  ft.push(tubeGeo([-rgHalf, rg[1] + 0.01, rg[0]], [rgHalf, rg[1] + 0.01, rg[0]], sealR, seg));
  for (const sgn of [-1, 1] as const) {
    const n = light ? 2 : 4;
    for (let k = 0; k < n; k++) {
      const t0 = k / n;
      const t1 = (k + 1) / n;
      const px = (t: number): [number, number, number] => [
        sgn * (L.roofHalf + (rgHalf - L.roofHalf) * t),
        rr[1] + (rg[1] - rr[1]) * t + 0.008,
        rr[0] + (rg[0] - rr[0]) * t - 0.004 * Math.sin(Math.PI * t),
      ];
      ft.push(tubeGeo(px(t0), px(t1), sealR, seg));
    }
  }
  // side glass seals along the belt and the roof line of every pane
  const sideRanges: Array<[number, number]> = shape.sideWindows ?? (
    shape.cabin.bPillar
      ? (() => {
          const p0 = ws[0] + 0.1;
          const pz = shape.cabin.side.z;
          const p1 = rg[0] - 0.08;
          return [[p0, pz - 0.022], [pz + 0.022, p1]] as Array<[number, number]>;
        })()
      : [[ws[0] + 0.1, rg[0] - 0.08]]
  );
  const sideTopY = (z: number): number => {
    const bZ = rf[0] + 0.015;
    const cZ = rr[0] - 0.015;
    const dZ = rg[0] - 0.08;
    const aZ = ws[0] + 0.1;
    const sd = (sideRanges[0][0] + sideRanges[sideRanges.length - 1][1]) * 0.5;
    if (z <= bZ) {
      const t = clamp((z - aZ) / Math.max(0.01, bZ - aZ), 0, 1);
      return L.beltAt(aZ) + 0.02 + (rf[1] - 0.035 - (L.beltAt(aZ) + 0.02)) * t;
    }
    if (z <= cZ) return L.roofEdge(z) - 0.012;
    const t = clamp((z - cZ) / Math.max(0.01, dZ - cZ), 0, 1);
    void sd;
    return rr[1] - 0.035 + (L.beltAt(dZ) + 0.02 - (rr[1] - 0.035)) * t;
  };
  const sideX = (z: number, y: number): number => {
    const yB = L.beltAt(z) + 0.012;
    const yT = Math.max(yB + 0.03, sideTopY(z));
    const t = clamp((y - yB) / Math.max(0.01, yT - yB), 0, 1);
    const xb = L.beltHalf - 0.005;
    const xt = L.roofHalf - 0.008;
    return xb + (xt - xb) * t + 0.01 * Math.sin(Math.PI * t);
  };
  const paneRanges: Array<[number, number]> = shape.sideWindows ?? (
    shape.cabin.bPillar
      ? (() => {
          const pz = shape.cabin.side.z;
          const p0 = ws[0] + 0.1;
          const p1 = rg[0] - 0.08;
          return [[p0, pz - 0.045], [pz + 0.03, p1 - 0.02]] as Array<[number, number]>;
        })()
      : [[ws[0] + 0.1, rg[0] - 0.08]]
  );
  for (const sgn of [-1, 1] as const) {
    for (const [z0, z1] of paneRanges) {
      const steps = light ? 2 : 4;
      const off = 0.014;
      for (let k = 0; k < steps; k++) {
        const za = z0 + ((z1 - z0) * k) / steps;
        const zb = z0 + ((z1 - z0) * (k + 1)) / steps;
        // belt line
        ft.push(tubeGeo(
          [sgn * (sideX(za, L.beltAt(za) + 0.02) + off), L.beltAt(za) + 0.018, za],
          [sgn * (sideX(zb, L.beltAt(zb) + 0.02) + off), L.beltAt(zb) + 0.018, zb], sealR, seg));
        // roof line of the pane
        ft.push(tubeGeo(
          [sgn * (sideX(za, sideTopY(za)) + off), sideTopY(za) - 0.008, za],
          [sgn * (sideX(zb, sideTopY(zb)) + off), sideTopY(zb) - 0.008, zb], sealR, seg));
      }
      // front and rear edges of each pane
      for (const z of [z0, z1]) {
        const yb = L.beltAt(z) + 0.02;
        const yt = Math.max(yb + 0.03, sideTopY(z)) - 0.008;
        ft.push(tubeGeo(
          [sgn * (sideX(z, yb) + off), yb, z],
          [sgn * (sideX(z, yt) + off), yt, z], sealR, seg));
      }
    }
  }
  // cowl trim at the base of the windscreen and rear glass
  ft.push(tubeGeo([-L.beltHalf * 0.95, ws[1] + 0.012, ws[0] + 0.005], [L.beltHalf * 0.95, ws[1] + 0.012, ws[0] + 0.005], light ? 0.014 : 0.02, 6));

  // ---- Arch lips and dark wheel wells ----
  const lips: THREE.BufferGeometry[] = [];
  const wells: THREE.BufferGeometry[] = [];
  for (const wz of [L.wheelZFront, L.wheelZRear]) {
    for (const s of [-1, 1] as const) {
      const lip = new THREE.TorusGeometry(L.archR, light ? 0.02 : 0.028, light ? 4 : 8, light ? 12 : 24, Math.PI);
      lip.rotateY(Math.PI / 2);
      lip.translate(s * (L.halfW + 0.012), shape.wheelRadius, wz);
      lips.push(ensureUv(lip));
      // dark half-disc wheel-well back wall just inside the body side
      const disc = new THREE.CircleGeometry(L.archR * 0.985, light ? 10 : 18, 0, Math.PI);
      disc.rotateY(s * Math.PI * 0.5);
      disc.translate(s * (L.halfW - 0.24), shape.wheelRadius, wz);
      wells.push(ensureUv(disc));
    }
  }

  const mergeOr = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry => {
    const clean = parts.map((p) => {
      const g = ensureUv(p);
      if (!g.getAttribute('normal')) g.computeVertexNormals();
      for (const name of Object.keys(g.attributes)) {
        if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
      }
      if (!g.index) {
        const n = g.getAttribute('position').count;
        const seq = new Uint32Array(n);
        for (let i = 0; i < n; i++) seq[i] = i;
        g.setIndex(new THREE.BufferAttribute(seq, 1));
      }
      return g;
    });
    if (!clean.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute([], 2));
      return g;
    }
    const m = clean.length === 1 ? clean[0] : mergeGeometries(clean, false);
    if (clean.length > 1) for (const p of clean) p.dispose();
    return m ?? new THREE.BufferGeometry();
  };

  // Cabin shell is the painted roof/pillars/quarter surfaces; roof is no longer a
  // separate floating panel (kept as an empty geometry so the ShapeGeos shape holds).
  const empty = new THREE.BufferGeometry();
  empty.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
  empty.setAttribute('uv', new THREE.Float32BufferAttribute([], 2));
  void fp;
  return {
    lower: buildLowerBody(shape),
    roof: empty,
    windscreen,
    rearGlass,
    sideL,
    sideR,
    framePaint: buildCabinShell(shape),
    frameTrim: mergeOr(ft),
    archLips: mergeOr(lips),
    wheelWells: mergeOr(wells),
  };
}

/** Top surface patch of the lower body between two z values (bonnet / deck). */
export function buildTopPatch(shape: CarShape, z0: number, z1: number, yOff = 0.012): THREE.BufferGeometry {
  const L = shapeLayout(shape);
  const levels = ringFor(shape);
  const startIdx = levels.findIndex(([, t]) => t >= 0.88);
  const topLevels = levels.slice(Math.max(0, startIdx));
  const halfCount = topLevels.length - 1;
  const ringPts = halfCount * 2;
  const stations = 10;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const lines = profileLines(shape.profile);
  for (let s = 0; s <= stations; s++) {
    const z = z0 + ((z1 - z0) * s) / stations;
    const yB = lines.bottom(z);
    let yT = L.lowerTop(z);
    // same smoothing as the shell so the patch hugs it
    let yBase = yB;
    let flare = 0;
    for (const wz of [L.wheelZFront, L.wheelZRear]) {
      const dz = Math.abs(z - wz);
      if (dz < L.archR) {
        const q = Math.sqrt(Math.max(0, 1 - (dz / L.archR) * (dz / L.archR)));
        yBase = Math.max(yBase, shape.wheelRadius + L.archR * q);
        flare = Math.max(flare, 0.032 * q * q);
      }
    }
    yT = Math.max(yBase + 0.035, yT);
    const baseHalf = L.halfW - 0.025 + flare;
    const tt = clamp((yT - shape.taperStart) / Math.max(0.01, shape.taperTop - shape.taperStart), 0, 1);
    const taper = 1 - shape.taperAmount * tt * tt;
    const wBase = Math.min(L.halfW + 0.035, (baseHalf + 0.01) * taper);
    for (let k = 0; k < ringPts; k++) {
      const right = k < halfCount;
      const li = right ? k : ringPts - k;
      const [xs, t] = topLevels[li];
      const y = yBase + (yT - yBase) * t + (li === topLevels.length - 1 ? 0.012 : 0) + yOff;
      pos.push(right ? xs * wBase : -xs * wBase, y, z);
      uv.push(k / ringPts, s / stations);
    }
    if (s > 0) {
      const a = (s - 1) * ringPts;
      const b = s * ringPts;
      for (let k = 0; k < ringPts; k++) {
        const k1 = (k + 1) % ringPts;
        idx.push(a + k, a + k1, b + k);
        idx.push(a + k1, b + k1, b + k);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// ================================================================================================
// Civilian vehicles: real procedural cars (hatch, saloon, van, truck, bus), one merged
// vertex-coloured geometry per kind. Body vertices are white so the per-instance / per-slot
// paint colour tints them; glass, tyres, trim, lights and bumpers keep their own colours.
// ================================================================================================

export type CivilianKind = 'hatch' | 'saloon' | 'van' | 'truck' | 'bus';

interface CivSpec {
  width: number;
  wheelbase: number;
  frontWeight: number;
  wheelRadius: number;
  wheelWidth: number;
  wheelZFront: number;
  wheelZRear: number;
  shape: CarShape;
  headY: number;
  tailY: number;
  box?: { z0: number; z1: number; y0: number; y1: number; mat: 'paint' | 'grey' };
}

function civShape(
  width: number,
  profile: Array<[number, number]>,
  cabin: CabinSpec,
  wheelbase: number,
  frontWeight: number,
  wheelRadius: number,
  extra: Partial<CarShape> = {},
): CarShape {
  return {
    width,
    wheelbase,
    frontWeight,
    wheelRadius,
    profile,
    cabin,
    taperStart: (extra.taperStart ?? 0.8),
    taperTop: (extra.taperTop ?? 1.4),
    taperAmount: extra.taperAmount ?? 0.16,
    detail: 'civilian',
    lightDetail: true,
    ...extra,
  };
}

const CIV_SPECS: Record<CivilianKind, CivSpec> = {
  hatch: (() => {
    const width = 1.74;
    const wheelbase = 2.51;
    const frontWeight = 0.6;
    const wheelRadius = 0.335;
    const profile: Array<[number, number]> = [
      [-1.98, 0.3], [-1.99, 0.56], [-1.94, 0.74], [-1.78, 0.86], [-1.1, 0.93],
      [-1.05, 0.94], [-0.46, 1.41], [0.72, 1.45], [1.33, 1.09], [1.8, 1.05],
      [1.94, 1.0], [1.99, 0.88], [2.0, 0.52], [1.95, 0.3],
    ];
    const cabin: CabinSpec = {
      windshieldBase: [-1.05, 0.94], roofFront: [-0.46, 1.41], roofRear: [0.72, 1.45], rearGlassBase: [1.33, 1.09],
      side: { z: 0.12, y: 1.2, len: 1.9, h: 0.42 }, bPillar: true,
    };
    return {
      width, wheelbase, frontWeight, wheelRadius, wheelWidth: 0.225,
      wheelZFront: -wheelbase * (1 - frontWeight), wheelZRear: wheelbase * frontWeight,
      shape: civShape(width, profile, cabin, wheelbase, frontWeight, wheelRadius, { taperStart: 0.92, taperTop: 1.45, taperAmount: 0.17, roofHalf: 0.6 }),
      headY: 0.72, tailY: 0.9,
    };
  })(),
  saloon: (() => {
    const width = 1.82;
    const wheelbase = 2.82;
    const frontWeight = 0.53;
    const wheelRadius = 0.36;
    const profile: Array<[number, number]> = [
      [-2.3, 0.3], [-2.31, 0.58], [-2.26, 0.76], [-2.08, 0.87], [-1.44, 0.93],
      [-1.38, 0.94], [-0.72, 1.4], [0.4, 1.42], [1.02, 1.06], [1.5, 1.04],
      [2.16, 1.03], [2.28, 0.99], [2.32, 0.86], [2.32, 0.52], [2.26, 0.3],
    ];
    const cabin: CabinSpec = {
      windshieldBase: [-1.38, 0.94], roofFront: [-0.72, 1.4], roofRear: [0.4, 1.42], rearGlassBase: [1.02, 1.06],
      side: { z: -0.2, y: 1.2, len: 2.1, h: 0.4 }, bPillar: true,
    };
    return {
      width, wheelbase, frontWeight, wheelRadius, wheelWidth: 0.25,
      wheelZFront: -wheelbase * (1 - frontWeight), wheelZRear: wheelbase * frontWeight,
      shape: civShape(width, profile, cabin, wheelbase, frontWeight, wheelRadius, { taperStart: 0.92, taperTop: 1.44, taperAmount: 0.16, roofHalf: 0.62 }),
      headY: 0.74, tailY: 0.82,
    };
  })(),
  van: (() => {
    const width = 2.0;
    const wheelbase = 3.22;
    const frontWeight = 0.52;
    const wheelRadius = 0.39;
    const profile: Array<[number, number]> = [
      [-2.55, 0.34], [-2.56, 0.62], [-2.5, 0.88], [-2.34, 1.0], [-2.2, 1.04],
      [-1.55, 2.2], [2.25, 2.24], [2.48, 2.2], [2.55, 2.0], [2.56, 0.42], [2.42, 0.34],
    ];
    const cabin: CabinSpec = {
      windshieldBase: [-2.2, 1.04], roofFront: [-1.55, 2.2], roofRear: [2.25, 2.24], rearGlassBase: [2.5, 1.5],
      side: { z: -1.6, y: 1.55, len: 0.55, h: 0.6 },
    };
    return {
      width, wheelbase, frontWeight, wheelRadius, wheelWidth: 0.27,
      wheelZFront: -wheelbase * (1 - frontWeight), wheelZRear: wheelbase * frontWeight,
      shape: civShape(width, profile, cabin, wheelbase, frontWeight, wheelRadius, {
        taperStart: 1.0, taperTop: 2.25, taperAmount: 0.06, roofHalf: 0.93, beltHalf: 0.96,
        glassTopInset: 0.12, sideWindows: [[-2.08, -1.5]],
      }),
      headY: 0.86, tailY: 1.1,
    };
  })(),
  truck: (() => {
    const width = 2.3;
    const wheelbase = 3.9;
    const frontWeight = 0.62;
    const wheelRadius = 0.5;
    const profile: Array<[number, number]> = [
      [-3.4, 0.5], [-3.42, 0.82], [-3.38, 1.12], [-3.28, 1.28], [-2.92, 1.38],
      [-2.75, 1.44], [-2.46, 2.5], [-1.82, 2.6], [-1.7, 1.5], [-1.68, 1.02],
      [3.28, 1.02], [3.4, 0.92], [3.4, 0.46],
    ];
    const cabin: CabinSpec = {
      windshieldBase: [-2.75, 1.44], roofFront: [-2.46, 2.5], roofRear: [-1.82, 2.6], rearGlassBase: [-1.7, 1.5],
      side: { z: -2.2, y: 1.95, len: 0.7, h: 0.6 },
    };
    return {
      width, wheelbase, frontWeight, wheelRadius, wheelWidth: 0.3,
      wheelZFront: -wheelbase * (1 - frontWeight), wheelZRear: wheelbase * frontWeight,
      shape: civShape(width, profile, cabin, wheelbase, frontWeight, wheelRadius, {
        taperStart: 1.5, taperTop: 2.6, taperAmount: 0.05, roofHalf: 1.0, beltHalf: 1.06,
        glassTopInset: 0.1, sideWindows: [[-2.62, -1.8]], archPad: 0.09,
      }),
      headY: 0.95, tailY: 0.95,
      box: { z0: -1.66, z1: 3.3, y0: 1.06, y1: 2.92, mat: 'paint' },
    };
  })(),
  bus: (() => {
    const width = 2.5;
    const wheelbase = 6.5;
    const frontWeight = 0.36;
    const wheelRadius = 0.52;
    const profile: Array<[number, number]> = [
      [-5.2, 0.42], [-5.2, 2.55], [-5.05, 2.92], [-4.7, 3.0], [4.85, 3.0],
      [5.15, 2.92], [5.2, 2.55], [5.2, 0.42], [5.05, 0.36], [-5.05, 0.36],
    ];
    const cabin: CabinSpec = {
      windshieldBase: [-5.16, 1.35], roofFront: [-4.92, 2.68], roofRear: [4.95, 2.72], rearGlassBase: [5.18, 1.5],
      side: { z: 0, y: 1.95, len: 9.5, h: 1.0 },
    };
    return {
      width, wheelbase, frontWeight, wheelRadius, wheelWidth: 0.3,
      wheelZFront: -wheelbase * (1 - frontWeight), wheelZRear: wheelbase * frontWeight,
      shape: civShape(width, profile, cabin, wheelbase, frontWeight, wheelRadius, {
        taperStart: 1.5, taperTop: 3.0, taperAmount: 0.02, roofHalf: 1.19, beltHalf: 1.21,
        glassTopInset: 0.5, archPad: 0.09,
        sideWindows: [[-4.6, -3.3], [-3.05, -1.75], [-1.5, -0.2], [0.05, 1.35], [1.6, 2.9], [3.15, 4.45], [4.6, 4.9]],
      }),
      headY: 0.95, tailY: 1.25,
    };
  })(),
};

function colorize(geo: THREE.BufferGeometry, r: number, g: number, b: number): THREE.BufferGeometry {
  const flat = geo.index ? geo.toNonIndexed() : geo;
  const n = flat.getAttribute('position').count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    col[i * 3] = r;
    col[i * 3 + 1] = g;
    col[i * 3 + 2] = b;
  }
  flat.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (flat.getAttribute('uv')) flat.deleteAttribute('uv');
  return flat;
}

function partBox(w: number, h: number, d: number, x: number, y: number, z: number, col: [number, number, number], rotX = 0, rotY = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rotX) g.rotateX(rotX);
  if (rotY) g.rotateY(rotY);
  g.translate(x, y, z);
  const f = colorize(g, col[0], col[1], col[2]);
  g.dispose();
  return f;
}

/** A simple but real civilian wheel: rounded tyre + rim + five spokes + hub. */
function civWheel(R: number, width: number, x: number, z: number, mirror: boolean): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  const parts: Array<{ geo: THREE.BufferGeometry; col: [number, number, number] }> = [];
  const tyre: [number, number, number] = [0.075, 0.08, 0.09];
  const rim: [number, number, number] = [0.3, 0.32, 0.35];
  const dark: [number, number, number] = [0.08, 0.09, 0.11];
  const hw = width * 0.5;
  const rimR = R * 0.58;
  const prof: Array<[number, number]> = [
    [-hw * 0.8, rimR], [-hw, R * 0.62], [-hw * 0.97, R * 0.9], [-hw * 0.8, R * 0.99],
    [hw * 0.8, R * 0.99], [hw * 0.97, R * 0.9], [hw, R * 0.62], [hw * 0.8, rimR],
  ];
  const lathe = new THREE.LatheGeometry(prof.map(([px, r]) => new THREE.Vector2(r, px)), 14);
  lathe.rotateZ(-Math.PI / 2);
  parts.push({ geo: lathe, col: tyre });
  // rim disc + spokes
  const face = new THREE.CylinderGeometry(rimR, rimR, 0.035, 12);
  face.rotateZ(Math.PI / 2);
  face.translate(hw * 0.5, 0, 0);
  parts.push({ geo: face, col: dark });
  for (let k = 0; k < 5; k++) {
    const spoke = new THREE.BoxGeometry(0.03, rimR * 1.7, rimR * 0.28);
    spoke.translate(hw * 0.68, 0, 0);
    spoke.rotateX((k / 5) * Math.PI * 2);
    parts.push({ geo: spoke, col: rim });
  }
  const hub = new THREE.CylinderGeometry(rimR * 0.26, rimR * 0.26, 0.05, 8);
  hub.rotateZ(Math.PI / 2);
  hub.translate(hw * 0.72, 0, 0);
  parts.push({ geo: hub, col: rim });
  for (const { geo, col } of parts) {
    if (mirror) geo.rotateY(Math.PI);
    geo.translate(x, R, z);
    out.push(colorize(geo, col[0], col[1], col[2]));
    geo.dispose();
  }
  return out;
}

/** Civilian vehicle geometry in car-local space: y up from the ground (0), front = -z. */
export function civilianGeometry(kind: CivilianKind, paint?: number): THREE.BufferGeometry {
  const sp = CIV_SPECS[kind];
  const shape = sp.shape;
  const geos = buildShapeGeos(shape);
  const parts: THREE.BufferGeometry[] = [];
  const white: [number, number, number] = [1, 1, 1];
  const dark: [number, number, number] = [0.1, 0.11, 0.13];
  const glassCol: [number, number, number] = [0.045, 0.06, 0.08];
  const lampF: [number, number, number] = [1, 0.97, 0.86];
  const lampR: [number, number, number] = [0.72, 0.05, 0.04];
  const trim: [number, number, number] = [0.14, 0.15, 0.17];
  const grey: [number, number, number] = [0.55, 0.57, 0.6];

  parts.push(colorize(geos.lower, ...white));
  parts.push(colorize(geos.roof, ...white));
  parts.push(colorize(geos.framePaint, ...white));
  parts.push(colorize(geos.archLips, ...white));
  parts.push(colorize(geos.wheelWells, ...dark));
  parts.push(colorize(geos.frameTrim, ...trim));
  parts.push(colorize(geos.windscreen, ...glassCol));
  parts.push(colorize(geos.rearGlass, ...glassCol));

  parts.push(colorize(geos.sideL, ...glassCol));
  parts.push(colorize(geos.sideR, ...glassCol));

  const L = shapeLayout(shape);
  const frontZ = L.minZ;
  const rearZ = L.maxZ;
  // Bumpers
  parts.push(partBox(sp.width * 0.84, 0.13, 0.07, 0, 0.42, frontZ + 0.14, trim));
  parts.push(partBox(sp.width * 0.84, 0.12, 0.07, 0, 0.44, rearZ - 0.14, trim));
  // Headlights (with a dark surround), grille and number plate
  for (const sx of [-1, 1]) {
    parts.push(partBox(0.34, 0.13, 0.05, sx * sp.width * 0.33, sp.headY, frontZ - 0.005, lampF));
    parts.push(partBox(0.38, 0.17, 0.04, sx * sp.width * 0.33, sp.headY, frontZ + 0.012, trim));
    parts.push(partBox(0.36, 0.19, 0.05, sx * sp.width * 0.33, sp.tailY, rearZ - 0.04, trim));
    parts.push(partBox(0.3, 0.13, 0.04, sx * sp.width * 0.33, sp.tailY, rearZ - 0.022, lampR));
    // side wrap of the tail lamp around the rear corner
    parts.push(partBox(0.03, 0.1, 0.18, sx * (sp.width * 0.5 - 0.045), sp.tailY, rearZ - 0.16, lampR));
  }
  parts.push(partBox(sp.width * 0.42, 0.15, 0.05, 0, sp.headY - 0.16, frontZ - 0.005, dark));
  for (let k = 0; k < 3; k++) parts.push(partBox(sp.width * 0.36, 0.018, 0.025, 0, sp.headY - 0.21 + k * 0.045, frontZ - 0.03, trim));
  // Mirrors
  const mZ = shape.cabin.windshieldBase[0] + 0.22;
  const mY = shape.cabin.windshieldBase[1] + 0.06;
  for (const sx of [-1, 1]) {
    parts.push(partBox(0.16, 0.1, 0.09, sx * (sp.width * 0.5 + 0.06), mY, mZ, trim));
    parts.push(partBox(0.06, 0.06, 0.04, sx * (sp.width * 0.5 + 0.01), mY, mZ, trim));
  }
  // Door shut lines (thin dark vertical strips on the body side)
  const sideX = sp.width * 0.5 - 0.006;
  const beltY = shape.cabin.windshieldBase[1];
  for (const zdd of [shape.cabin.windshieldBase[0] + 0.12, shape.cabin.side.z, shape.cabin.rearGlassBase[0] - 0.15]) {
    for (const sx of [-1, 1]) parts.push(partBox(0.012, beltY - 0.3, 0.012, sx * sideX, (beltY + 0.3) * 0.5, zdd, trim));
  }
  // Truck cargo box
  if (sp.box) {
    const b = sp.box;
    const col = b.mat === 'paint' ? white : grey;
    parts.push(partBox(sp.width * 0.96, b.y1 - b.y0, b.z1 - b.z0, 0, (b.y0 + b.y1) * 0.5, (b.z0 + b.z1) * 0.5, col));
    for (const sx of [-1, 1]) {
      parts.push(partBox(0.04, b.y1 - b.y0 - 0.1, 0.04, sx * sp.width * 0.48, (b.y0 + b.y1) * 0.5, b.z0 + 0.04, trim));
    }
  }
  // Wheels
  for (const g of civWheels(sp)) parts.push(g);

  // Normalise every part (position/normal/uv/color, indexed) so the merge never fails.
  const norm = parts.map((g) => {
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    if (!g.getAttribute('uv')) {
      const n = g.getAttribute('position').count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    }
    if (!g.getAttribute('color')) {
      const n = g.getAttribute('position').count;
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
    }
    for (const name of Object.keys(g.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv' && name !== 'color') g.deleteAttribute(name);
    }
    if (!g.index) {
      const n = g.getAttribute('position').count;
      const seq = new Uint32Array(n);
      for (let i = 0; i < n; i++) seq[i] = i;
      g.setIndex(new THREE.BufferAttribute(seq, 1));
    }
    return g;
  });
  const merged = mergeGeometries(norm, false);
  for (const p of parts) p.dispose();
  if (merged && paint !== undefined) {
    const c = new THREE.Color(paint);
    const attr = merged.getAttribute('color') as THREE.BufferAttribute;
    for (let i = 0; i < attr.count; i++) {
      if (attr.getX(i) > 0.99 && attr.getY(i) > 0.99 && attr.getZ(i) > 0.99) attr.setXYZ(i, c.r, c.g, c.b);
    }
    attr.needsUpdate = true;
  }
  if (merged) {
    merged.computeBoundingSphere();
    merged.computeBoundingBox();
  }
  return merged ?? new THREE.BufferGeometry();
}

/** Wheel geometries (tyre, rim, spokes, hub) for a civilian vehicle in car-local space. */
function civWheels(sp: (typeof CIV_SPECS)[CivilianKind]): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  const wVis = sp.wheelWidth * 1.14;
  const wxs = sp.width * 0.5 - wVis * 0.5 - 0.012;
  for (const [z, mirror] of [[sp.wheelZFront, false], [sp.wheelZFront, true], [sp.wheelZRear, false], [sp.wheelZRear, true]] as Array<[number, boolean]>) {
    for (const g of civWheel(sp.wheelRadius, wVis, mirror ? -wxs : wxs, z, mirror)) out.push(g);
  }
  return out;
}

/** Normalise part attributes (position/normal/uv/color, indexed) so merges never fail. */
function normalizeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry[] {
  return parts.map((g) => {
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    if (!g.getAttribute('uv')) {
      const n = g.getAttribute('position').count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    }
    if (!g.getAttribute('color')) {
      const n = g.getAttribute('position').count;
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
    }
    for (const name of Object.keys(g.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv' && name !== 'color') g.deleteAttribute(name);
    }
    if (!g.index) {
      const n = g.getAttribute('position').count;
      const seq = new Uint32Array(n);
      for (let i = 0; i < n; i++) seq[i] = i;
      g.setIndex(new THREE.BufferAttribute(seq, 1));
    }
    return g;
  });
}

/**
 * Wheel-only geometry for the same civilian vehicle, in car-local space. Drawn with its own
 * un-tinted material (vertex colours: dark tyre, grey rim) so per-instance body paint never
 * colours the wheels or rims.
 */
export function civilianWheelGeometry(kind: CivilianKind): THREE.BufferGeometry {
  const sp = CIV_SPECS[kind];
  const parts = civWheels(sp);
  const merged = mergeGeometries(normalizeParts(parts), false);
  for (const p of parts) p.dispose();
  if (merged) {
    merged.computeBoundingSphere();
    merged.computeBoundingBox();
  }
  return merged ?? new THREE.BufferGeometry();
}

/** Dull civilian paint colours (per-instance tint). */
export const CIVILIAN_COLOURS: number[] = [0x9aa3ad, 0xb8b3a8, 0x7d8a94, 0x6c7a6b, 0x8c6f5a, 0x5f6f86, 0xa7a29a, 0x4d5560];


export function buildShapeGeos(shape: CarShape): ShapeGeos {
  const pack = buildBodyShell(shape);
  const empty = (): THREE.BufferGeometry => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([], 2));
    return g;
  };
  return {
    lower: pack.shell,
    roof: empty(),
    windscreen: pack.windscreen,
    rearGlass: pack.rearGlass,
    sideL: pack.sideL,
    sideR: pack.sideR,
    framePaint: empty(),
    frameTrim: pack.seals,
    archLips: empty(),
    wheelWells: pack.wells,
  };
}
