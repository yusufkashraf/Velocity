import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { shapeLayout, tubeGeo, type CarShape } from './carBody';

/**
 * One-piece body builder.
 * The body is ONE continuous closed lofted surface from nose to tail, cabin included:
 * stations along the length, each with a 20-point half cross-section that is mirrored,
 * smoothed and capped with round nose/tail surfaces. The glass openings and the wheel
 * arches are holes cut out of that same shell; glass panes sit 3.4 cm inside the holes
 * with rubber seals around them. Arch lips grow out of the shell edge.
 */

function smooth01(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

function bottomY(shape: CarShape, z: number): number {
  let best = Infinity;
  const p = shape.profile;
  for (let i = 0; i < p.length; i++) {
    const a = p[i];
    const b = p[(i + 1) % p.length];
    if (a[0] === b[0]) continue;
    if (z >= Math.min(a[0], b[0]) && z <= Math.max(a[0], b[0])) {
      const y = a[1] + ((b[1] - a[1]) * (z - a[0])) / (b[0] - a[0]);
      if (y < best) best = y;
    }
  }
  return best === Infinity ? 0.3 : best;
}

/** Catmull-Rom upsample at half steps. */
function catmull(arr: number[]): number[] {
  const n = arr.length;
  if (n < 3) return arr.slice();
  const at = (i: number): number => arr[Math.max(0, Math.min(n - 1, i))];
  const out: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    out.push(p1);
    out.push(0.5 * (2 * p1 + (-p0 + p2) * 0.5 + (2 * p0 - 5 * p1 + 4 * p2 - p3) * 0.25 + (-p0 + 3 * p1 - 3 * p2 + p3) * 0.125));
  }
  out.push(arr[n - 1]);
  return out;
}

function smoothArr(a: number[], passes: number): void {
  for (let p = 0; p < passes; p++) {
    const b = a.slice();
    for (let i = 2; i < a.length - 2; i++) b[i] = (a[i - 2] + 2 * a[i - 1] + 3 * a[i] + 2 * a[i + 1] + a[i + 2]) / 9;
    for (let i = 0; i < a.length; i++) a[i] = b[i];
  }
}

export interface BodyShellPack {
  shell: THREE.BufferGeometry;
  windscreen: THREE.BufferGeometry;
  rearGlass: THREE.BufferGeometry;
  sideL: THREE.BufferGeometry;
  sideR: THREE.BufferGeometry;
  seals: THREE.BufferGeometry;
  wells: THREE.BufferGeometry;
}

function normGeo(g: THREE.BufferGeometry): THREE.BufferGeometry {
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  if (!g.getAttribute('uv')) {
    const n = g.getAttribute('position').count;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  }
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
}

export function buildBodyShell(shape: CarShape): BodyShellPack {
  const L = shapeLayout(shape);
  const light = shape.detail !== 'player';
  const ws = shape.cabin.windshieldBase;
  const rf = shape.cabin.roofFront;
  const rr = shape.cabin.roofRear;
  const rg = shape.cabin.rearGlassBase;
  const halfW = shape.width * 0.5;
  const roofHalf = shape.roofHalf ?? Math.max(0.5, shape.width * 0.36);
  const zMin = L.minZ;
  const zMax = L.maxZ;
  const R = shape.wheelRadius;
  const archR = L.archR;
  const wheels = [L.wheelZFront, L.wheelZRear];

  const topAt = (z: number): number => L.profileTop(z);
  const botAt = (z: number): number => bottomY(shape, z);
  const sideBaseX = (z: number): number => {
    let p = 1;
    const dn = z - zMin;
    const dt = zMax - z;
    if (dn < 0.2) p *= 0.95 + 0.05 * Math.sin(Math.max(0, dn / 0.2) * Math.PI * 0.5);
    if (dt < 0.18) p *= 0.985 + 0.015 * Math.sin(Math.max(0, dt / 0.18) * Math.PI * 0.5);
    let flare = 0;
    const flareAmt = shape.archFlare ?? 0.034;
    for (const wz of wheels) {
      const dz = Math.abs(z - wz);
      if (dz < archR) {
        const q = Math.sqrt(Math.max(0, 1 - (dz / archR) * (dz / archR)));
        flare = Math.max(flare, flareAmt * (flareAmt > 0.05 ? Math.pow(q, 1.4) : q * q));
      }
    }
    return (halfW - 0.02) * p + flare;
  };
  // Top-skin half width around the cabin (wide over bonnet/deck, narrow over the roof).
  const topHalfAt = (z: number): number => {
    const xb = sideBaseX(z);
    const roofRatio = Math.min(0.8, roofHalf / Math.max(0.5, xb));
    if (z <= ws[0] - 0.12) return xb * 0.93;
    if (z < ws[0]) return xb * (0.93 + (0.86 - 0.93) * smooth01((z - (ws[0] - 0.12)) / 0.12));
    if (z <= rf[0]) return xb * (0.86 + (roofRatio - 0.86) * smooth01((z - ws[0]) / Math.max(0.01, rf[0] - ws[0])));
    if (z <= rr[0]) return xb * roofRatio;
    if (z <= rg[0]) return xb * (roofRatio + (0.84 - roofRatio) * smooth01((z - rr[0]) / Math.max(0.01, rg[0] - rr[0])));
    if (z < rg[0] + 0.12) return xb * (0.84 + (0.93 - 0.84) * smooth01((z - rg[0]) / 0.12));
    return xb * 0.93;
  };
  const shoulderAt = (z: number): number => {
    const bot = botAt(z);
    const top = topAt(z);
    if (z > ws[0] && z < rg[0]) return Math.max(bot + 0.16, Math.min(top - 0.045, L.beltAt(z)));
    return Math.max(bot + 0.12, top - 0.05);
  };
  const roofEdgeAt = (z: number): number => {
    const top = topAt(z);
    const sh = shoulderAt(z);
    return Math.min(top - 0.008, Math.max(sh + 0.012, top - 0.046));
  };

  // 20-point half cross-section (floor centre -> sill -> door -> shoulder -> glass zone -> roof centre)
  const section = (z: number): Array<[number, number]> => {
    const bot = botAt(z);
    const top = topAt(z);
    const sh = shoulderAt(z);
    const re = roofEdgeAt(z);
    const x0 = sideBaseX(z);
    const th = Math.max(0.3, Math.min(x0 * 0.97, topHalfAt(z)));
    const pts: Array<[number, number]> = [];
    pts.push([0, bot]);
    pts.push([x0 * 0.56, bot]);
    pts.push([x0 * 0.88, bot + 0.014]);
    pts.push([x0 * 0.962, bot + 0.06]);
    pts.push([x0 * 0.994, bot + (sh - bot) * 0.28]);
    pts.push([x0, bot + (sh - bot) * 0.48]);
    pts.push([x0 * 0.998, bot + (sh - bot) * 0.75]);
    pts.push([x0 * 0.99, sh - 0.05]);
    pts.push([x0 * 0.972, sh]);
    const ts = [0.16, 0.36, 0.57, 0.77, 0.93];
    for (const t of ts) pts.push([x0 * 0.972 + (th - x0 * 0.972) * t + 0.016 * Math.sin(Math.PI * t), sh + (re - sh) * t]);
    const crown = 0.022;
    pts.push([th, re]);
    pts.push([th * 0.86, top - 0.022 + crown * 0.12]);
    pts.push([th * 0.64, top - 0.009 + crown * 0.42]);
    pts.push([th * 0.42, top - 0.002 + crown * 0.7]);
    pts.push([th * 0.2, top + crown * 0.9]);
    pts.push([0, top + crown]);
    return pts;
  };

  const K = 38; // 20 right + 18 left
  const bandOf = (k: number): number => (k <= 18 ? k : k === 37 ? 0 : 37 - k);

  const paneRanges: Array<[number, number]> = shape.sideWindows
    ? shape.sideWindows
    : shape.cabin.bPillar
      ? (() => {
          const p0 = ws[0] + (light ? 0.26 : 0.32);
          const pz = shape.cabin.side.z;
          const p1 = rg[0] - (light ? 0.3 : 0.36);
          return [[p0, Math.max(p0 + 0.25, Math.min(pz - 0.065, p1 - 0.2))], [Math.min(p1 - 0.25, Math.max(pz + 0.065, p0 + 0.2)), p1]] as Array<[number, number]>;
        })()
      : [[ws[0] + (light ? 0.28 : 0.34), rg[0] - (light ? 0.32 : 0.4)]];
  const wsHole: [number, number] = [ws[0] + (light ? 0.07 : 0.11), rf[0] - 0.025];
  const rgHole: [number, number] = [rr[0] + 0.06, rg[0] - 0.06];

  // Stations along the length, with the roofline smoothed and Catmull-Rom upsampled.
  const nSt = light ? 46 : 84;
  const rawTop: number[] = [];
  const rawBot: number[] = [];
  for (let i = 0; i <= nSt; i++) {
    const z = zMin + ((zMax - zMin) * i) / nSt;
    rawTop.push(topAt(z));
    rawBot.push(botAt(z));
  }
  smoothArr(rawTop, light ? 2 : 3);
  smoothArr(rawBot, 1);
  const topSm = catmull(rawTop);
  const botSm = catmull(rawBot);
  const rings: Array<Array<[number, number, number]>> = [];
  const ringZ: number[] = [];
  for (let i = 0; i < topSm.length; i++) {
    const z = zMin + ((zMax - zMin) * i) / (topSm.length - 1);
    const sec = section(z);
    const dTop = topSm[i] - topAt(z);
    const dBot = botSm[i] - botAt(z);
    const yT = topAt(z) + 0.022;
    const yB = botAt(z);
    const r: Array<[number, number, number]> = [];
    for (let k = 0; k < K; k++) {
      const j = k <= 19 ? k : 38 - k;
      const sgn = k <= 19 ? 1 : -1;
      const y = sec[j][1];
      const w = Math.max(0, Math.min(1, (y - yB) / Math.max(0.01, yT - yB)));
      r.push([sec[j][0] * sgn, y + dTop * w + dBot * (1 - w), z]);
    }
    rings.push(r);
    ringZ.push(z);
  }

  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const ringBase: number[] = [];
  for (let i = 0; i < rings.length; i++) {
    ringBase.push(pos.length / 3);
    for (let k = 0; k < K; k++) {
      pos.push(rings[i][k][0], rings[i][k][1], rings[i][k][2]);
      uv.push(k / K, i / Math.max(1, rings.length - 1));
    }
  }
  const keep = (zmid: number, band: number, my: number): boolean => {
    if (band >= 14 && band <= 18) {
      if (zmid > wsHole[0] && zmid < wsHole[1]) return false;
      if (zmid > rgHole[0] && zmid < rgHole[1]) return false;
      return true;
    }
    if (band >= 9 && band <= 12) {
      for (const [p0, p1] of paneRanges) if (zmid > p0 && zmid < p1) return false;
      return true;
    }
    if (band >= 2 && band <= 8) {
      for (const wz of wheels) {
        const dz = zmid - wz;
        const dy = my - R;
        if (dz * dz + dy * dy < (archR - 0.004) * (archR - 0.004)) return false;
      }
      return true;
    }
    return true;
  };
  for (let i = 0; i < rings.length - 1; i++) {
    const a = ringBase[i], b = ringBase[i + 1];
    const zmid = (ringZ[i] + ringZ[i + 1]) * 0.5;
    for (let k = 0; k < K; k++) {
      const k1 = (k + 1) % K;
      const band = bandOf(k);
      const same = bandOf(k1) === band;
      if (band >= 2 && band <= 8) {
        // Cut an arch triangle only when all four corners are inside the arch circle. A midpoint
        // test could drop a triangle whose corners reach outside the lip, leaving small dark
        // gaps through to the wheel well beside the arch lip.
        const corners: Array<[number, number, number]> = [
          [rings[i][k][2], rings[i][k][1], ringZ[i]],
          [rings[i][k1][2], rings[i][k1][1], ringZ[i]],
          [rings[i + 1][k][2], rings[i + 1][k][1], ringZ[i + 1]],
          [rings[i + 1][k1][2], rings[i + 1][k1][1], ringZ[i + 1]],
        ];
        let allIn = true;
        for (const [, cy, cz] of corners) {
          let inside = false;
          for (const wz of wheels) {
            const dz = cz - wz;
            const dy = cy - R;
            if (dz * dz + dy * dy < (archR - 0.004) * (archR - 0.004)) { inside = true; break; }
          }
          if (!inside) { allIn = false; break; }
        }
        if (allIn) continue;
      } else {
        const my = same
          ? (rings[i][k][1] + rings[i + 1][k][1] + rings[i][k1][1] + rings[i + 1][k1][1]) * 0.25
          : (rings[i][k][1] + rings[i + 1][k][1]) * 0.5;
        if (!keep(zmid, band, my)) continue;
      }
      idx.push(a + k, a + k1, b + k);
      idx.push(a + k1, b + k1, b + k);
    }
  }
  // Rounded nose and tail caps: rings shrinking to a centre point (no flat plates).
  const addCap = (front: boolean): void => {
    const ri = front ? 0 : rings.length - 1;
    const base = rings[ri];
    const z = ringZ[ri];
    const dir = front ? -1 : 1;
    const yMid = (botAt(z) + topAt(z)) * 0.5;
    let prev = ringBase[ri];
    for (let c = 0; c < 2; c++) {
      const s = c === 0 ? 0.82 : 0.55;
      const zz = z + dir * (0.004 + 0.005 * (c + 1));
      const start = pos.length / 3;
      for (let k = 0; k < K; k++) {
        pos.push(base[k][0] * s, yMid + (base[k][1] - yMid) * s, zz);
        uv.push(k / K, front ? 0 : 1);
      }
      for (let k = 0; k < K; k++) {
        const k1 = (k + 1) % K;
        if (front) idx.push(start + k, prev + k, start + k1, start + k1, prev + k, prev + k1);
        else idx.push(prev + k, start + k, prev + k1, prev + k1, start + k, start + k1);
      }
      prev = start;
    }
    const tip = pos.length / 3;
    pos.push(0, yMid, z + dir * 0.02);
    uv.push(0.5, front ? 0 : 1);
    for (let k = 0; k < K; k++) {
      const k1 = (k + 1) % K;
      if (front) idx.push(tip, prev + k, prev + k1);
      else idx.push(tip, prev + k1, prev + k);
    }
  };
  addCap(true);
  addCap(false);

  const shellParts: THREE.BufferGeometry[] = [];
  const bodyGeo = new THREE.BufferGeometry();
  bodyGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  bodyGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  bodyGeo.setIndex(idx);
  bodyGeo.computeVertexNormals();
  shellParts.push(bodyGeo);
  const wellParts: THREE.BufferGeometry[] = [];
  for (const wz of wheels) {
    for (const sgn of [-1, 1] as const) {
      // Arch lip with thickness, sitting on the shell edge.
      const lip = new THREE.TorusGeometry(archR, light ? 0.05 : 0.062, 8, light ? 14 : 28, Math.PI);
      lip.rotateY(Math.PI / 2);
      lip.translate(sgn * (sideBaseX(wz) - 0.004), R, wz);
      shellParts.push(lip);
      const wd = new THREE.CircleGeometry(archR * 0.88, light ? 12 : 18, 0, Math.PI);
      wd.rotateY(sgn * Math.PI * 0.5);
      wd.translate(sgn * (halfW - 0.3), R, wz);
      wellParts.push(wd);
    }
  }
  const normShell = shellParts.map(normGeo);
  const shellMerged = mergeGeometries(normShell, false) ?? bodyGeo;
  if (shellMerged !== bodyGeo) bodyGeo.dispose();

  // ---- Glass: grid surface inset 3.4 cm inside each opening ----
  const gridGeo = (rows: number, cols: number, fn: (u: number, v: number) => [number, number, number]): THREE.BufferGeometry => {
    const p: number[] = [];
    const uu: number[] = [];
    const ix: number[] = [];
    for (let i = 0; i < rows; i++) {
      const v = i / (rows - 1);
      for (let j = 0; j < cols; j++) {
        const u = (j / (cols - 1)) * 2 - 1;
        const q = fn(u, v);
        p.push(q[0], q[1], q[2]);
        uu.push((u + 1) * 0.5, v);
      }
    }
    for (let i = 0; i < rows - 1; i++) {
      for (let j = 0; j < cols - 1; j++) {
        const a = i * cols + j, b = a + 1, c = a + cols, d = c + 1;
        ix.push(a, c, b, b, c, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uu, 2));
    g.setIndex(ix);
    g.computeVertexNormals();
    return g;
  };
  const topPane = (z0: number, z1: number, rows: number): THREE.BufferGeometry => gridGeo(rows, 9, (u, v) => {
    const z = z0 + (z1 - z0) * v;
    const th = topHalfAt(z);
    const half = Math.max(0.08, th - 0.05);
    const x = u * half;
    const crown = 0.022 * (1 - (x / Math.max(0.1, th)) ** 2);
    return [x, topAt(z) + crown - 0.034, z];
  });
  const windscreen = topPane(wsHole[0] + 0.004, wsHole[1] - 0.004, light ? 7 : 12);
  const rearGlass = topPane(rgHole[0] + 0.004, rgHole[1] - 0.004, light ? 7 : 12);
  const sidePoint = (z: number, t: number, sgn: number, inset: number): [number, number, number] => {
    const x0 = sideBaseX(z);
    const sh = shoulderAt(z);
    const re = roofEdgeAt(z);
    const th = topHalfAt(z);
    const x = x0 * 0.972 + (th - x0 * 0.972) * t + 0.016 * Math.sin(Math.PI * t) - inset;
    return [sgn * x, sh + (re - sh) * t, z];
  };
  const makeSide = (sgn: number): THREE.BufferGeometry => {
    const parts: THREE.BufferGeometry[] = [];
    for (const [p0, p1] of paneRanges) {
      if (p1 - p0 < 0.08) continue;
      parts.push(gridGeo(light ? 5 : 9, 6, (u, v) => {
        const z = p0 + (p1 - p0) * v;
        const t = 0.12 + ((u + 1) * 0.5) * 0.76;
        return sidePoint(z, t, sgn, 0.034);
      }));
    }
    const g = parts.length === 1 ? parts[0] : mergeGeometries(parts.map(normGeo), false) ?? new THREE.BufferGeometry();
    return g;
  };
  const sideR = makeSide(1);
  const sideL = makeSide(-1);

  // ---- Rubber seals around every opening ----
  const sealParts: THREE.BufferGeometry[] = [];
  const sealR = light ? 0.007 : 0.008;
  const seg = light ? 4 : 7;
  {
    const z0 = wsHole[0], z1 = wsHole[1];
    sealParts.push(tubeGeo([-topHalfAt(z0) - 0.01, topAt(z0) + 0.008, z0], [topHalfAt(z0) - 0.01, topAt(z0) + 0.008, z0], sealR, seg));
    sealParts.push(tubeGeo([-topHalfAt(z1) - 0.01, topAt(z1) + 0.008, z1], [topHalfAt(z1) - 0.01, topAt(z1) + 0.008, z1], sealR, seg));
    for (const sgn of [-1, 1]) {
      for (let k = 0; k < 4; k++) {
        const za = z0 + ((z1 - z0) * k) / 4, zb = z0 + ((z1 - z0) * (k + 1)) / 4;
        sealParts.push(tubeGeo([sgn * (topHalfAt(za) - 0.012), topAt(za) + 0.006, za], [sgn * (topHalfAt(zb) - 0.012), topAt(zb) + 0.006, zb], sealR, seg));
      }
    }
    const r0 = rgHole[0], r1 = rgHole[1];
    sealParts.push(tubeGeo([-topHalfAt(r0) - 0.01, topAt(r0) + 0.008, r0], [topHalfAt(r0) - 0.01, topAt(r0) + 0.008, r0], sealR, seg));
    sealParts.push(tubeGeo([-topHalfAt(r1) - 0.01, topAt(r1) + 0.008, r1], [topHalfAt(r1) - 0.01, topAt(r1) + 0.008, r1], sealR, seg));
    for (const sgn of [-1, 1]) {
      for (let k = 0; k < 4; k++) {
        const za = r0 + ((r1 - r0) * k) / 4, zb = r0 + ((r1 - r0) * (k + 1)) / 4;
        sealParts.push(tubeGeo([sgn * (topHalfAt(za) + 0.004), topAt(za) + 0.014, za], [sgn * (topHalfAt(zb) + 0.004), topAt(zb) + 0.014, zb], sealR, seg));
      }
    }
    for (const sgn of [-1, 1]) {
      for (const [p0, p1] of paneRanges) {
        if (p1 - p0 < 0.08) continue;
        for (let k = 0; k < 3; k++) {
          const za = p0 + ((p1 - p0) * k) / 3, zb = p0 + ((p1 - p0) * (k + 1)) / 3;
          sealParts.push(
            tubeGeo(sidePoint(za, 0.045, sgn, 0.006), sidePoint(zb, 0.045, sgn, 0.006), sealR, seg),
            tubeGeo(sidePoint(za, 0.955, sgn, 0.006), sidePoint(zb, 0.955, sgn, 0.006), sealR, seg),
          );
        }
        for (const zdd of [p0, p1]) sealParts.push(tubeGeo(sidePoint(zdd, 0.045, sgn, 0.006), sidePoint(zdd, 0.955, sgn, 0.006), sealR, seg));
      }
    }
  }
  const seals = mergeGeometries(sealParts.map(normGeo), false) ?? new THREE.BufferGeometry();
  const wells = mergeGeometries(wellParts.map(normGeo), false) ?? new THREE.BufferGeometry();

  return { shell: shellMerged, windscreen, rearGlass, sideL, sideR, seals, wells };
}
