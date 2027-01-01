import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Parametric car body generator.
 *
 * The body shell is a smooth loft: the side profile gives the top and bottom line along the car
 * (z axis, front = -z), and at every station a rounded cross-section is built from the bottom
 * centre, over the sill, the shoulder (widest point), the tumblehome of the greenhouse, to the
 * roof centre, then mirrored. Vertex normals are computed on the indexed grid, so the paint
 * shades as curved panels instead of flat box faces. Wheel arches raise the lower edge and flare
 * the width around each axle.
 */

export interface LoftCfg {
  width: number;
  wheelbase: number;
  frontWeight: number;
  wheelRadius: number;
  cogHeight?: number;
  /** Tessellation override (civilian vehicles use fewer stations / cross-section points) */
  stations?: number;
  halfCount?: number;
  body: {
    profile: Array<[number, number]>;
    taperStart: number;
    taperTop: number;
    taperAmount: number;
  };
}

const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);

interface Lines {
  top(z: number): number;
  bottom(z: number): number;
  minZ: number;
  maxZ: number;
}

/** Split a closed side profile into its upper and lower lines (z -> y). */
function profileLines(body: LoftCfg['body']): Lines {
  const pts = body.profile;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    if (pts[i][0] < minZ) minZ = pts[i][0];
    if (pts[i][0] > maxZ) maxZ = pts[i][0];
  }
  // For each z, take the max and min y of all edges crossing that z.
  const segs: Array<[number, number, number, number]> = [];
  for (let i = 0; i < pts.length; i++) {
    const a = { z: pts[i][0], y: pts[i][1] };
    const b = { z: pts[(i + 1) % pts.length][0], y: pts[(i + 1) % pts.length][1] };
    segs.push([a.z, a.y, b.z, b.y]);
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

/** Smooth a 1D sample array with a few passes of 1-2-1 averaging (keeps the end values). */
function smooth(arr: number[], passes: number): void {
  const n = arr.length;
  for (let p = 0; p < passes; p++) {
    let prev = arr[0];
    for (let i = 1; i < n - 1; i++) {
      const cur = arr[i];
      arr[i] = (prev + cur * 2 + arr[i + 1]) * 0.25;
      prev = cur;
    }
  }
}

/**
 * Smooth lofted shell for a player car. Returns a closed indexed BufferGeometry in the body
 * frame (y measured from the centre of gravity, like the rest of CarModel's body group).
 */
export function loftBodyGeometry(cfg: LoftCfg): THREE.BufferGeometry {
  const body = cfg.body;
  const cog = cfg.cogHeight ?? 0;
  const lines = profileLines(body);
  const minZ = lines.minZ;
  const maxZ = lines.maxZ;
  const len = maxZ - minZ;
  const wheelZFront = -(cfg.wheelbase * (1 - cfg.frontWeight));
  const wheelZRear = cfg.wheelbase * cfg.frontWeight;
  const R = cfg.wheelRadius * 1.12;
  const baseHalf = cfg.width * 0.5 - 0.075;
  const bevel = 0.03;

  // 20 stations x 14 ring points keeps the silhouette smooth at a third of the old cost
  const stations = cfg.stations ?? 20;
  const zs: number[] = [];
  const tops: number[] = [];
  const bots: number[] = [];
  for (let i = 0; i <= stations; i++) {
    const z = minZ + (len * i) / stations;
    zs.push(z);
    tops.push(lines.top(z));
    bots.push(lines.bottom(z));
  }
  smooth(tops, 3);
  smooth(bots, 3);

  // Cross-section template: [xScale, t] with t from 0 (bottom) to 1 (top). xScale is the
  // half-width factor relative to the station width at that height.
  const fullLevels: Array<[number, number]> = [
    [0.0, 0.0],
    [0.58, 0.015],
    [0.9, 0.075],
    [0.985, 0.22],
    [1.0, 0.4],
    [0.985, 0.55],
    [0.95, 0.7],
    [0.86, 0.85],
    [0.66, 0.95],
    [0.32, 0.995],
    [0.0, 1.0],
  ];
  const wantLevels = cfg.halfCount ?? 8;
  const ringLevels = wantLevels >= fullLevels.length
    ? fullLevels
    : Array.from({ length: wantLevels }, (_, i) => fullLevels[Math.round((i * (fullLevels.length - 1)) / (wantLevels - 1))]);
  const halfCount = ringLevels.length - 1; // right side + centre top, mirrored below
  const ringPts = halfCount * 2; // number of points around one ring

  const positions: number[] = [];
  const indices: number[] = [];

  const widthAt = (y: number, stationBase: number, arch: number): number => {
    const t = clamp((y - body.taperStart) / Math.max(0.01, body.taperTop - body.taperStart), 0, 1);
    const taper = 1 - body.taperAmount * t;
    // Slight shoulder bulge at the beltline and fender flare over the wheels, capped to the
    // collider width so the visual body never sticks out beyond the physics box.
    const maxHalf = cfg.width * 0.5 + 0.005;
    const grooved = stationBase * taper + arch * (1 - t);
    return Math.min(maxHalf, grooved);
  };

  for (let s = 0; s <= stations; s++) {
    const z = zs[s];
    const yB = bots[s];
    const yT = Math.max(yB + 0.05, tops[s]);
    // Arch opening height and fender flare at this station
    let archY = 0;
    let archFlare = 0;
    for (const wz of [wheelZFront, wheelZRear]) {
      const dz = Math.abs(z - wz);
      if (dz < R) {
        const q = Math.sqrt(Math.max(0, 1 - (dz / R) * (dz / R)));
        archY = Math.max(archY, R * q);
        archFlare = Math.max(archFlare, 0.045 * q);
      }
    }
    // Lower edge follows the wheel arches a little; keep the floor flat between the axles
    const yBase = yB + archY * 0.55;
    const baseNow = baseHalf + archFlare + bevel * 0.3;
    for (let k = 0; k < ringPts; k++) {
      const right = k < halfCount;
      const li = right ? k : ringPts - k;
      const [xs, tRaw] = ringLevels[li];
      const t = tRaw;
      const y = yBase + (yT - yBase) * t + (li === ringLevels.length - 1 ? 0.018 : 0);
      const w = widthAt(y, baseNow, archFlare);
      const x = right ? xs * w : -xs * w;
      positions.push(x, y - cog, z);
    }
    if (s > 0) {
      const a = (s - 1) * ringPts;
      const b = s * ringPts;
      for (let k = 0; k < ringPts; k++) {
        const k1 = (k + 1) % ringPts;
        indices.push(a + k, a + k1, b + k);
        indices.push(a + k1, b + k1, b + k);
      }
    }
  }

  // Rounded nose and tail caps: shrink a small extra ring and close it with a fan.
  const addCap = (atFront: boolean): void => {
    const s = atFront ? 0 : stations;
    const zEdge = atFront ? minZ - 0.012 : maxZ + 0.012;
    const yB = bots[s];
    const yT = Math.max(yB + 0.05, tops[s]);
    const mid = (yB + yT) * 0.5;
    const capBase = positions.length / 3;
    const ringStart = s * ringPts;
    for (let k = 0; k < ringPts; k++) {
      const px = positions[(ringStart + k) * 3];
      const py = positions[(ringStart + k) * 3 + 1] + cog;
      const cx = px * 0.42;
      const cy = mid + (py - mid) * 0.42;
      positions.push(cx, cy - cog, zEdge);
    }
    const centre = positions.length / 3;
    positions.push(0, mid - cog, zEdge + (atFront ? -0.006 : 0.006));
    for (let k = 0; k < ringPts; k++) {
      const k1 = (k + 1) % ringPts;
      if (atFront) indices.push(ringStart + k, capBase + k, capBase + k1, ringStart + k, capBase + k1, ringStart + k1);
      else indices.push(ringStart + k, capBase + k1, capBase + k, ringStart + k, ringStart + k1, capBase + k1);
    }
    for (let k = 0; k < ringPts; k++) {
      const k1 = (k + 1) % ringPts;
      if (atFront) indices.push(capBase + k, centre, capBase + k1);
      else indices.push(capBase + k, capBase + k1, centre);
    }
  };
  addCap(true);
  addCap(false);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  geo.computeBoundingBox();
  return geo;
}

// ================================================================================================
// Civilian vehicles: low-poly, one merged geometry with vertex colours per type. Body vertices
// are white so the per-instance colour tints the paint; glass, tyres and lights stay dark/bright.
// ================================================================================================

export type CivilianKind = 'hatch' | 'saloon' | 'van' | 'truck' | 'bus';

export interface CivilianSpec {
  width: number;
  height: number;
  length: number;
  /** roofline points [z, y]: rear->front or front->rear, front = -z */
  profile: Array<[number, number]>;
  cabin: [number, number, number, number]; // z0, z1, y0, y1 of the glass band
  wheels: Array<[number, number, number]>; // z, radius, width
  boxBody?: boolean;
}

const CIV_SPECS: Record<CivilianKind, CivilianSpec> = {
  hatch: {
    width: 1.72, height: 1.48, length: 3.95,
    profile: [[-1.98, 0.28], [-1.97, 0.62], [-1.72, 0.82], [-0.85, 0.92], [-0.42, 1.42], [0.55, 1.46], [1.55, 1.32], [1.95, 1.0], [1.98, 0.42], [1.9, 0.28]],
    cabin: [-0.55, 1.15, 0.96, 1.34],
    wheels: [[-1.25, 0.31, 0.2], [1.25, 0.31, 0.2]],
  },
  saloon: {
    width: 1.82, height: 1.45, length: 4.6,
    profile: [[-2.3, 0.28], [-2.29, 0.62], [-2.02, 0.8], [-1.05, 0.9], [-0.55, 1.38], [0.45, 1.4], [1.2, 1.2], [1.85, 1.0], [2.3, 0.86], [2.31, 0.4], [2.2, 0.28]],
    cabin: [-0.75, 0.95, 0.94, 1.3],
    wheels: [[-1.42, 0.33, 0.22], [1.42, 0.33, 0.22]],
  },
  van: {
    width: 2.0, height: 2.25, length: 5.1,
    profile: [[-2.55, 0.32], [-2.54, 0.8], [-2.35, 1.05], [-1.95, 1.18], [-1.55, 2.1], [2.1, 2.2], [2.55, 2.05], [2.56, 0.4], [2.4, 0.32]],
    cabin: [-2.0, -0.85, 1.24, 1.86],
    wheels: [[-1.62, 0.36, 0.24], [1.6, 0.36, 0.24]],
  },
  truck: {
    width: 2.35, height: 2.95, length: 6.8,
    profile: [[-3.4, 0.45], [-3.39, 1.0], [-3.2, 1.25], [-2.75, 1.4], [-2.55, 2.6], [-1.7, 2.66], [-1.62, 1.0], [3.3, 1.0], [3.4, 0.9], [3.4, 0.42]],
    cabin: [-2.6, -1.75, 1.6, 2.25],
    wheels: [[-2.35, 0.46, 0.3], [1.5, 0.46, 0.3], [2.35, 0.46, 0.3]],
    boxBody: true,
  },
  bus: {
    width: 2.5, height: 3.05, length: 10.4,
    profile: [[-5.2, 0.38], [-5.19, 2.7], [-4.95, 2.95], [4.9, 2.98], [5.18, 2.8], [5.2, 0.42], [5.05, 0.38]],
    cabin: [-4.7, 4.6, 1.45, 2.35],
    wheels: [[-3.4, 0.48, 0.3], [3.1, 0.48, 0.3]],
  },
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

/** Scale a box and place it; returns a non-indexed geometry with the given vertex colour. */
function partBox(w: number, h: number, d: number, x: number, y: number, z: number, col: [number, number, number], rotX = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rotX) g.rotateX(rotX);
  g.translate(x, y, z);
  const f = colorize(g, col[0], col[1], col[2]);
  g.dispose();
  return f;
}

/** Civilian vehicle geometry in car-local space: y up from the ground (0), front = -z. */
export function civilianGeometry(kind: CivilianKind, paint?: number): THREE.BufferGeometry {
  const sp = CIV_SPECS[kind];
  const parts: THREE.BufferGeometry[] = [];
  const white: [number, number, number] = [1, 1, 1];
  const dark: [number, number, number] = [0.16, 0.18, 0.21];
  const glassCol: [number, number, number] = [0.07, 0.09, 0.12];
  const lampF: [number, number, number] = [1, 0.96, 0.85];
  const lampR: [number, number, number] = [0.65, 0.06, 0.05];

  // Body: rounded loft from the spec profile (no wheel arch carving to keep it low poly)
  const bodyCfg: LoftCfg = {
    width: sp.width,
    wheelbase: sp.wheels.length ? Math.abs(sp.wheels[sp.wheels.length - 1][0] - sp.wheels[0][0]) : sp.length * 0.55,
    frontWeight: 0.5,
    wheelRadius: sp.wheels[0]?.[1] ?? 0.32,
    // Low detail: these are background vehicles drawn in one instanced mesh per kind
    stations: 10,
    halfCount: 6,
    body: {
      profile: sp.profile,
      taperStart: sp.height * 0.58,
      taperTop: sp.height * 0.96,
      taperAmount: kind === 'truck' ? 0.05 : 0.16,
    },
  };
  // The loft helper is in body-space (y relative to cog); here we pass cog = 0 so y is from ground.
  const shell = loftBodyGeometry(bodyCfg);
  parts.push(colorize(shell, white[0], white[1], white[2]));
  shell.dispose();

  // Glass band around the cabin
  const [cz0, cz1, cy0, cy1] = sp.cabin;
  const cLen = cz1 - cz0;
  const cH = cy1 - cy0;
  const cW = sp.width * (kind === 'truck' ? 0.84 : 0.8);
  parts.push(partBox(cW, cH, cLen, 0, (cy0 + cy1) * 0.5, (cz0 + cz1) * 0.5, glassCol));
  // Wheels: simple dark cylinders across the car
  for (const [wz, wr, ww] of sp.wheels) {
    for (const sx of [-1, 1]) {
      const g = new THREE.CylinderGeometry(wr, wr, ww, 5);
      g.rotateZ(Math.PI / 2);
      g.translate(sx * (sp.width * 0.5 - ww * 0.4), wr, wz);
      parts.push(colorize(g, dark[0], dark[1], dark[2]));
      g.dispose();
    }
  }
  // Lights
  const frontZ = Math.min(...sp.profile.map((p) => p[0]));
  const rearZ = Math.max(...sp.profile.map((p) => p[0]));
  if (kind !== 'bus' && kind !== 'truck') {
    for (const sx of [-1, 1]) {
      parts.push(partBox(0.32, 0.11, 0.05, sx * sp.width * 0.32, sp.height * 0.58, frontZ - 0.01, lampF));
      parts.push(partBox(0.3, 0.1, 0.05, sx * sp.width * 0.34, sp.height * 0.62, rearZ + 0.01, lampR));
    }
  } else {
    for (const sx of [-1, 1]) {
      parts.push(partBox(0.26, 0.12, 0.05, sx * sp.width * 0.32, kind === 'truck' ? 0.85 : 0.9, frontZ - 0.01, lampF));
      parts.push(partBox(0.26, 0.16, 0.05, sx * sp.width * 0.34, kind === 'truck' ? 0.86 : 1.0, rearZ + 0.01, lampR));
    }
  }
  // Bumpers / bump strip
  parts.push(partBox(sp.width * 0.9, 0.14, 0.12, 0, 0.36, frontZ + 0.02, dark));
  parts.push(partBox(sp.width * 0.9, 0.14, 0.12, 0, 0.36, rearZ - 0.02, dark));

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (merged && paint !== undefined) {
    // Multiply only the white body vertices by the paint colour (dark glass, lamps and
    // bumpers keep their own colours).
    const c = new THREE.Color(paint);
    const attr = merged.getAttribute('color') as THREE.BufferAttribute;
    for (let i = 0; i < attr.count; i++) {
      if (attr.getX(i) > 0.99 && attr.getY(i) > 0.99 && attr.getZ(i) > 0.99) {
        attr.setXYZ(i, c.r, c.g, c.b);
      }
    }
    attr.needsUpdate = true;
  }
  if (merged) {
    merged.computeBoundingSphere();
    merged.computeBoundingBox();
  }
  return merged ?? new THREE.BufferGeometry();
}

/** Dull civilian paint colours (per-instance tint). */
export const CIVILIAN_COLOURS: number[] = [0x9aa3ad, 0xb8b3a8, 0x7d8a94, 0x6c7a6b, 0x8c6f5a, 0x5f6f86, 0xa7a29a, 0x4d5560];
