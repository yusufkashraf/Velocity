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
