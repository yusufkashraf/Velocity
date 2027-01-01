import * as THREE from 'three';
import { buildControlPoints, type TrackDef } from './circuits';

export interface CenterSample {
  x: number;
  y: number;
  z: number;
  /** Horizontal unit tangent (direction of travel) */
  tx: number;
  tz: number;
  /** Vertical slope (rise / run) */
  grade: number;
  /** Horizontal unit right vector */
  rx: number;
  rz: number;
  /** Banking cross-slope (rise per metre to the right; negative = outside edge raised on a right turn) */
  bank: number;
  /** Signed curvature (1/m); positive = right turn */
  curvature: number;
  /** Distance along the centreline from the start line (m) */
  dist: number;
}

export interface Centerline {
  samples: CenterSample[];
  length: number;
  spacing: number;
  /** Distance between the first and last control point before closing (0 after finalize) */
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minY: number;
  maxY: number;
}

const angleDiff = (a: number) => {
  let d = a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
};

/** Sample a closed circuit centreline at `def.samples` evenly spaced points. */
export function buildCenterline(def: TrackDef): Centerline {
  const N = def.samples;
  const pts = buildControlPoints(def).map(([x, z, y]) => new THREE.Vector3(x, y, z));
  const curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal');
  const spaced = curve.getSpacedPoints(N);

  const samples: CenterSample[] = [];
  let dist = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < N; i++) {
    const p = spaced[i];
    const prev = spaced[(i - 1 + N) % N];
    const next = spaced[(i + 1) % N];
    let tx = next.x - prev.x;
    let tz = next.z - prev.z;
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl;
    tz /= tl;
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const dz = next.z - prev.z;
    const grade = dy / (Math.hypot(dx, dz) || 1);
    if (i > 0) dist += Math.hypot(p.x - spaced[i - 1].x, p.z - spaced[i - 1].z);
    samples.push({
      x: p.x,
      y: p.y,
      z: p.z,
      tx,
      tz,
      grade,
      rx: tz,
      rz: -tx,
      bank: 0,
      curvature: 0,
      dist,
    });
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.z);
    maxZ = Math.max(maxZ, p.z);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  dist += Math.hypot(spaced[N].x - spaced[N - 1].x, spaced[N].z - spaced[N - 1].z);
  const length = dist;
  const spacing = length / N;

  // Curvature and banking from the heading change over a small window.
  const win = Math.max(2, Math.round(4.5 / spacing));
  for (let i = 0; i < N; i++) {
    const a = samples[(i - win + N) % N];
    const b = samples[(i + win) % N];
    const ha = Math.atan2(a.tx, -a.tz);
    const hb = Math.atan2(b.tx, -b.tz);
    const ds = win * 2 * spacing;
    const kappa = angleDiff(hb - ha) / ds;
    samples[i].curvature = kappa;
    // rx/rz is the unit vector to the LEFT of the direction of travel; on a right turn (kappa > 0)
    // the outside is on the left, so the left edge is raised (positive cross-slope).
    samples[i].bank = def.bankMax * Math.tanh(kappa / 0.014);
  }

  return { samples, length, spacing, minX, maxX, minZ, maxZ, minY, maxY };
}

/** Quick summary of a circuit for design checks and documents. */
export function circuitSummary(id: string): Record<string, number | string> {
  const def = getDef(id);
  const cl = buildCenterline(def);
  let maxK = 0;
  let maxGrade = 0;
  let maxBank = 0;
  for (const s of cl.samples) {
    maxK = Math.max(maxK, Math.abs(s.curvature));
    maxGrade = Math.max(maxGrade, Math.abs(s.grade));
    maxBank = Math.max(maxBank, Math.abs(s.bank));
  }
  return {
    id: def.id,
    name: def.name,
    lengthM: Math.round(cl.length),
    samples: def.samples,
    spacingM: +cl.spacing.toFixed(2),
    minRadiusM: +(1 / maxK).toFixed(1),
    maxGradePct: +(maxGrade * 100).toFixed(1),
    maxBankDeg: +((Math.atan(maxBank) * 180) / Math.PI).toFixed(2),
    elevRangeM: `${cl.minY.toFixed(1)}..${cl.maxY.toFixed(1)}`,
    sizeX: Math.round(cl.maxX - cl.minX),
    sizeZ: Math.round(cl.maxZ - cl.minZ),
  };
}

import { getCircuitDef as getDef } from './circuits';
