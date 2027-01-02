import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { valueNoise2D } from '../fx/noise';

/**
 * Modelled vegetation for the scenery rebuild. Every species is a real tree: trunk, branches
 * and a leaf crown (blobs or frond cards), built procedurally and drawn instanced. Crown
 * materials are tagged `sway` so the track's wind shader moves them.
 */

export interface TreeGeometrySet {
  trunk: THREE.BufferGeometry;
  crown: THREE.BufferGeometry;
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = mergeGeometries(parts, false);
  if (!g) throw new Error('vegetation merge failed');
  for (const p of parts) p.dispose();
  g.computeBoundingSphere();
  return g;
}

function blob(radius: number, detail: number, seed: number, squashY = 1): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(radius, detail);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const n = valueNoise2D(x * 1.4 + seed * 2.7, z * 1.4 + y * 1.1 + seed * 1.3);
    const k = 0.78 + n * 0.5;
    p.setXYZ(i, x * k, y * k * squashY, z * k);
  }
  g.computeVertexNormals();
  return g;
}

/** Colour every vertex of a geometry with a small tonal variation so flat-shaded crowns read as leaves. */
function tint(g: THREE.BufferGeometry, base: THREE.Color, alt: THREE.Color, seed: number, axis: 'y' | 'xz' = 'y'): THREE.BufferGeometry {
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const cols = new Float32Array(p.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const t = valueNoise2D(axis === 'y' ? y * 1.3 + seed : x * 1.7 + z * 0.9 + seed, x * 0.7 + z * 0.7);
    c.copy(base).lerp(alt, t);
    cols[i * 3] = c.r;
    cols[i * 3 + 1] = c.g;
    cols[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return g;
}

function branch(fromY: number, toX: number, toY: number, toZ: number, r0: number, r1: number, segs = 5): THREE.BufferGeometry {
  const a = new THREE.Vector3(0, fromY, 0);
  const b = new THREE.Vector3(toX, toY, toZ);
  const len = a.distanceTo(b);
  const g = new THREE.CylinderGeometry(r1, r0, len, segs, 1);
  g.translate(0, len / 2, 0);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  g.applyQuaternion(q);
  g.translate(a.x, a.y, a.z);
  return g;
}

// ---------------------------------------------------------------------------------------------
// Palm: curved ringed trunk + arched frond crown
// ---------------------------------------------------------------------------------------------

export function makePalmGeometries(frondMat: THREE.Material, trunkMat: THREE.Material): TreeGeometrySet & { frondMat: THREE.Material; trunkMat: THREE.Material } {
  // Trunk: quarter-circle-ish lean, 6.2 m tall
  const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.15, 3.2, 0), new THREE.Vector3(0.85, 6.0, 0));
  const trunk = new THREE.TubeGeometry(curve, 10, 0.2, 7, false);
  // Taper: shrink radius toward the top
  const tp = trunk.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < tp.count; i++) {
    const y = tp.getY(i);
    const k = 1.18 - (y / 6.2) * 0.42;
    const cx = (y / 6.0) * (y / 6.0) * 0.85;
    tp.setX(i, (tp.getX(i) - cx) * k + cx);
    tp.setZ(i, tp.getZ(i) * k);
  }
  trunk.computeVertexNormals();

  // Crown: 12 fronds, each an arched ribbon (strip of quads) with the frond texture
  const frondParts: THREE.BufferGeometry[] = [];
  const fronds = 12;
  for (let f = 0; f < fronds; f++) {
    const yaw = (f / fronds) * Math.PI * 2 + (f % 3) * 0.18;
    const droop = 0.35 + (f % 4) * 0.13;
    const len = 3.0 + (f % 3) * 0.35;
    const segs = 6;
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    for (let k = 0; k <= segs; k++) {
      const t = k / segs;
      const along = t * len;
      const y = 6.05 + Math.sin(t * Math.PI * 0.72) * 0.9 - t * t * len * droop;
      const w = (0.75 - t * 0.5) * (0.55 + Math.sin(Math.min(1, t + 0.15) * Math.PI) * 0.65);
      const px = Math.cos(yaw) * along;
      const pz = Math.sin(yaw) * along;
      const sx = -Math.sin(yaw);
      const sz = Math.cos(yaw);
      pos.push(px - sx * w, y, pz - sz * w, px + sx * w, y, pz + sz * w);
      uv.push(t, 0, t, 1);
      if (k < segs) {
        const a = k * 2;
        idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    frondParts.push(g);
  }
  const crown = merge(frondParts);
  // Normalise material use: one crown material, one trunk material
  trunkMat.name = 'palmTrunk';
  frondMat.name = 'sway';
  return { trunk, crown, frondMat, trunkMat };
}

// ---------------------------------------------------------------------------------------------
// Cypress: tall, narrow, dark evergreen
// ---------------------------------------------------------------------------------------------

export function makeCypressGeometries(): TreeGeometrySet {
  const trunk = merge([
    (() => {
      const g = new THREE.CylinderGeometry(0.11, 0.2, 2.2, 6);
      g.translate(0, 1.1, 0);
      return g;
    })(),
  ]);
  const blobs: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 6; i++) {
    const t = i / 5;
    const y = 1.2 + t * 5.4;
    const r = 0.95 * (1 - t * 0.72) * (0.85 + valueNoise2D(i * 1.7, 3.1) * 0.35);
    const b = blob(r, 1, 31 + i * 5, 1.55);
    b.translate((valueNoise2D(i * 3.1, 1.2) - 0.5) * 0.28, y, (valueNoise2D(i * 2.3, 7.2) - 0.5) * 0.28);
    blobs.push(b);
  }
  const crown = merge(blobs);
  tint(crown, new THREE.Color(0x27401f), new THREE.Color(0x3f5c2c), 5, 'y');
  return { trunk, crown };
}

// ---------------------------------------------------------------------------------------------
// Coastal pine: bare lower trunk, spreading branches, flat umbrella canopy
// ---------------------------------------------------------------------------------------------

export function makePineGeometries(): TreeGeometrySet {
  const trunkParts: THREE.BufferGeometry[] = [];
  const t0 = new THREE.CylinderGeometry(0.14, 0.28, 6.4, 7);
  t0.translate(0, 3.2, 0);
  trunkParts.push(t0);
  // Three main limbs near the top
  trunkParts.push(branch(4.5, 1.7, 6.4, 0.4, 0.1, 0.05, 5));
  trunkParts.push(branch(4.9, -1.5, 6.7, -0.8, 0.1, 0.05, 5));
  trunkParts.push(branch(5.3, 0.2, 7.1, 1.8, 0.09, 0.05, 5));
  trunkParts.push(branch(5.5, -0.4, 7.0, -1.6, 0.09, 0.05, 5));
  const trunk = merge(trunkParts);
  const blobs: THREE.BufferGeometry[] = [];
  const spots: Array<[number, number, number, number]> = [
    [0.1, 7.5, 0.0, 2.0],
    [1.8, 7.0, 0.4, 1.45],
    [-1.6, 7.2, -0.8, 1.5],
    [0.3, 7.4, 1.9, 1.4],
    [-0.4, 7.3, -1.7, 1.35],
  ];
  spots.forEach(([x, y, z, r], i) => {
    const b = blob(r, 1, 61 + i * 7, 0.48);
    b.translate(x, y, z);
    blobs.push(b);
  });
  const crown = merge(blobs);
  tint(crown, new THREE.Color(0x2f4a2a), new THREE.Color(0x4a6a34), 9, 'y');
  return { trunk, crown };
}

// ---------------------------------------------------------------------------------------------
// Broadleaf oak: short thick trunk, spreading limbs, rounded multi-blob crown
// ---------------------------------------------------------------------------------------------

export function makeOakGeometries(): TreeGeometrySet {
  const trunkParts: THREE.BufferGeometry[] = [];
  const t0 = new THREE.CylinderGeometry(0.26, 0.42, 2.8, 7);
  t0.translate(0, 1.4, 0);
  trunkParts.push(t0);
  trunkParts.push(branch(2.2, 1.3, 3.9, 0.6, 0.2, 0.1, 5));
  trunkParts.push(branch(2.4, -1.2, 4.1, -0.9, 0.19, 0.1, 5));
  trunkParts.push(branch(2.5, 0.2, 4.4, 1.4, 0.17, 0.09, 5));
  trunkParts.push(branch(2.6, -0.3, 4.3, -1.5, 0.17, 0.09, 5));
  const trunk = merge(trunkParts);
  const blobs: THREE.BufferGeometry[] = [];
  const spots: Array<[number, number, number, number]> = [
    [0, 5.6, 0, 2.4],
    [1.7, 5.0, 0.6, 1.85],
    [-1.6, 5.1, -0.9, 1.9],
    [0.3, 5.1, 1.9, 1.8],
    [-0.4, 5.0, -1.9, 1.75],
  ];
  spots.forEach(([x, y, z, r], i) => {
    const b = blob(r, 1, 101 + i * 11, 0.88);
    b.translate(x, y, z);
    blobs.push(b);
  });
  const crown = merge(blobs);
  tint(crown, new THREE.Color(0x3a6226), new THREE.Color(0x6a8a38), 13, 'y');
  return { trunk, crown };
}

// ---------------------------------------------------------------------------------------------
// Bush, grass tuft, rock
// ---------------------------------------------------------------------------------------------

export function makeBushGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const spots: Array<[number, number, number, number]> = [
    [0, 0.55, 0, 0.95],
    [0.8, 0.42, 0.3, 0.7],
    [-0.7, 0.45, -0.2, 0.75],
    [0.1, 0.4, -0.8, 0.6],
  ];
  spots.forEach(([x, y, z, r], i) => {
    const b = blob(r, 1, 201 + i * 13, 0.8);
    b.translate(x, y, z);
    parts.push(b);
  });
  const g = merge(parts);
  tint(g, new THREE.Color(0x44652c), new THREE.Color(0x7a8f42), 17, 'y');
  return g;
}

export function makeGrassTuftTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 128);
  let seed = 977;
  const rnd = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 90; i++) {
    const x = 12 + rnd() * 104;
    const h = 26 + rnd() * 82;
    const lean = (rnd() - 0.5) * 34;
    const g = 92 + Math.floor(rnd() * 86);
    ctx.strokeStyle = `rgba(${58 + Math.floor(rnd() * 50)},${g},${30 + Math.floor(rnd() * 34)},0.95)`;
    ctx.lineWidth = 1.6 + rnd() * 2.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, 128);
    ctx.quadraticCurveTo(x + lean * 0.3, 128 - h * 0.6, x + lean, 128 - h);
    ctx.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/** Grass tuft: three crossed cards (alpha-tested blades) with pivot at the root. */
export function makeGrassTuftGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 3; i++) {
    const g = new THREE.PlaneGeometry(0.9, 0.62);
    g.translate(0, 0.31, 0);
    g.rotateY((i / 3) * Math.PI);
    parts.push(g);
  }
  return merge(parts);
}

export function makeLeafBlobMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, flatShading: true });
  m.name = 'sway';
  return m;
}

/** Dry desert grass tuft texture (straw and olive blades). */
export function makeDryGrassTuftTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 128);
  let seed = 613;
  const rnd = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 80; i++) {
    const x = 12 + rnd() * 104;
    const h = 22 + rnd() * 74;
    const lean = (rnd() - 0.5) * 40;
    const g = 116 + Math.floor(rnd() * 62);
    const r = 128 + Math.floor(rnd() * 48);
    ctx.strokeStyle = `rgba(${r},${g},${40 + Math.floor(rnd() * 30)},0.95)`;
    ctx.lineWidth = 1.4 + rnd() * 2.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, 128);
    ctx.quadraticCurveTo(x + lean * 0.3, 128 - h * 0.6, x + lean, 128 - h);
    ctx.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

// ---------------------------------------------------------------------------------------------
// Alpine spruce: tall bare lower trunk, whorls of branches, layered dark needle tiers
// ---------------------------------------------------------------------------------------------

export function makeAlpineSpruceGeometries(): TreeGeometrySet {
  const trunkParts: THREE.BufferGeometry[] = [];
  const t0 = new THREE.CylinderGeometry(0.1, 0.26, 12.5, 6);
  t0.translate(0, 6.25, 0);
  trunkParts.push(t0);
  // Whorls of down-swept branches from 3 m up to the crown
  for (let k = 0; k < 9; k++) {
    const y = 3.2 + k * 1.05;
    const a = k * 2.399;
    const r = 1.9 - k * 0.16;
    trunkParts.push(branch(y, Math.cos(a) * r, y + 0.5, Math.sin(a) * r, 0.07, 0.03, 4));
    trunkParts.push(branch(y + 0.35, Math.cos(a + 2.0) * r * 0.9, y + 0.8, Math.sin(a + 2.0) * r * 0.9, 0.06, 0.03, 4));
  }
  const trunk = merge(trunkParts);
  const blobs: THREE.BufferGeometry[] = [];
  // Needle tiers: squashed blobs, wide at the bottom and narrow at the top
  for (let k = 0; k < 7; k++) {
    const t = k / 6;
    const y = 3.0 + k * 1.35;
    const r = 2.5 * (1 - t * 0.68) + 0.25;
    const b = blob(r, 1, 301 + k * 17, 0.5);
    b.translate((k % 2 === 0 ? 0.16 : -0.16), y, (k % 3 === 0 ? 0.12 : -0.12));
    blobs.push(b);
  }
  const crown = merge(blobs);
  tint(crown, new THREE.Color(0x1d3524), new THREE.Color(0x35543a), 23, 'y');
  return { trunk, crown };
}

// ---------------------------------------------------------------------------------------------
// Forest broadleaf: tall clear trunk, spreading limbs and a wide high canopy
// ---------------------------------------------------------------------------------------------

export function makeForestTreeGeometries(): TreeGeometrySet {
  const trunkParts: THREE.BufferGeometry[] = [];
  const t0 = new THREE.CylinderGeometry(0.2, 0.36, 7.4, 7);
  t0.translate(0, 3.7, 0);
  trunkParts.push(t0);
  trunkParts.push(branch(5.2, 2.0, 7.6, 0.9, 0.17, 0.08, 5));
  trunkParts.push(branch(5.6, -1.8, 7.9, -1.0, 0.16, 0.08, 5));
  trunkParts.push(branch(6.0, 0.4, 8.4, 1.9, 0.14, 0.07, 5));
  trunkParts.push(branch(6.2, -0.5, 8.3, -2.0, 0.14, 0.07, 5));
  trunkParts.push(branch(6.6, 1.3, 9.2, -0.6, 0.12, 0.06, 5));
  const trunk = merge(trunkParts);
  const blobs: THREE.BufferGeometry[] = [];
  const spots: Array<[number, number, number, number]> = [
    [0, 9.6, 0, 3.1],
    [2.4, 8.8, 0.8, 2.3],
    [-2.2, 8.9, -0.9, 2.4],
    [0.6, 9.0, 2.5, 2.2],
    [-0.8, 8.8, -2.4, 2.1],
    [1.5, 10.4, -1.6, 1.9],
  ];
  spots.forEach(([x, y, z, r], i) => {
    const b = blob(r, 1, 401 + i * 13, 0.82);
    b.translate(x, y, z);
    blobs.push(b);
  });
  const crown = merge(blobs);
  // Deeper forest greens with more tonal range (less lime-yellow than before)
  tint(crown, new THREE.Color(0x1b3319), new THREE.Color(0x3e5c28), 29, 'y');
  return { trunk, crown };
}

/** Moss-covered boulder: a displaced rock with green vertex colour on the upward faces. */
export function makeMossyRockGeometry(seed = 7): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, 1);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const cols = new Float32Array(p.count * 3);
  const stone = new THREE.Color(0x8a8c84);
  const moss = new THREE.Color(0x4f6a38);
  const tmp = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const n = valueNoise2D(x * 1.8 + seed * 2.3, z * 1.8 + y * 1.4);
    const k = 0.74 + n * 0.5;
    p.setXYZ(i, x * k, y * k * 0.8, z * k);
    const up = Math.max(0, Math.min(1, y * 0.9 + n * 0.35));
    tmp.copy(stone).lerp(moss, up * 0.85);
    cols[i * 3] = tmp.r;
    cols[i * 3 + 1] = tmp.g;
    cols[i * 3 + 2] = tmp.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  g.computeVertexNormals();
  return g;
}

/** Log pile: a few stacked cut logs (bark cylinders with a pale sawn end). */
export function makeLogPileGeometries(): { bark: THREE.BufferGeometry; end: THREE.BufferGeometry } {
  const barkParts: THREE.BufferGeometry[] = [];
  const endParts: THREE.BufferGeometry[] = [];
  const rows: Array<[number, number, number]> = [
    [-0.42, 0.24, 0],
    [0, 0.24, 0.02],
    [0.42, 0.24, -0.02],
    [-0.21, 0.7, 0.01],
    [0.21, 0.7, -0.01],
    [0, 1.14, 0],
  ];
  for (const [x, y, z] of rows) {
    const log = new THREE.CylinderGeometry(0.23, 0.24, 3.4, 8);
    log.rotateZ(Math.PI / 2);
    log.translate(x, y, z);
    barkParts.push(log);
    const end = new THREE.CircleGeometry(0.2, 8);
    end.rotateY(Math.PI / 2);
    end.translate(x + 1.71, y, z);
    endParts.push(end);
    const end2 = new THREE.CircleGeometry(0.2, 8);
    end2.rotateY(-Math.PI / 2);
    end2.translate(x - 1.71, y, z);
    endParts.push(end2);
  }
  return { bark: merge(barkParts), end: merge(endParts) };
}

/** Desert scrub: low dry sage bush, olive and straw tones. */
export function makeDesertShrubGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const spots: Array<[number, number, number, number]> = [
    [0, 0.42, 0, 0.7],
    [0.55, 0.34, 0.2, 0.5],
    [-0.5, 0.36, -0.18, 0.52],
    [0.1, 0.62, -0.5, 0.42],
  ];
  spots.forEach(([x, y, z, r], i) => {
    const b = blob(r, 1, 501 + i * 11, 0.62);
    b.translate(x, y, z);
    parts.push(b);
  });
  const g = merge(parts);
  tint(g, new THREE.Color(0x5c6236), new THREE.Color(0x8c8448), 31, 'y');
  return g;
}

/** Mesa / butte: tapered rock tower with a flat cap and strata UVs. */
export function makeMesaGeometry(seed = 3): THREE.BufferGeometry {
  const segs = 9;
  const geo = new THREE.CylinderGeometry(0.78, 1.0, 1, segs, 5, false);
  const p = geo.getAttribute('position') as THREE.BufferAttribute;
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const n = valueNoise2D(x * 2.2 + seed * 3.7, z * 2.2 + y * 3.1);
    const k = 0.82 + n * 0.36;
    p.setX(i, x * k);
    p.setZ(i, z * k);
    // Strata bands run along height: stretch V so the rock texture reads as layers
    uv.setXY(i, (x + z) * 1.6, (y + 0.5) * 3.2);
  }
  geo.computeVertexNormals();
  return geo;
}
