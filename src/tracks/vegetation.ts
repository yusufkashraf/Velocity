import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { valueNoise2D } from '../fx/noise';
import { makeBarkTexture, makeConiferBoughTexture, makeLeafClusterTexture, makeFrondTexture } from '../fx/procTextures';

/**
 * Modelled vegetation for the scenery: every species is a real tree with a textured trunk,
 * branching limbs and a crown built from alpha-tested foliage cards (clustered leaf planes or
 * drooping conifer boughs). Cards use a shared texture, double-sided rendering and an alpha
 * cut-out depth material so the shadows are leaf-shaped, not square. Crown materials are tagged
 * `sway` so the track's wind shader moves them.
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

function branch(fromY: number, toX: number, toY: number, toZ: number, r0: number, r1: number, segs = 5): THREE.BufferGeometry {
  const a = new THREE.Vector3(0, fromY, 0);
  const b = new THREE.Vector3(toX, toY, toZ);
  const len = a.distanceTo(b);
  const g = new THREE.CylinderGeometry(r1, r0, len, segs, 1);
  g.translate(0, len / 2, 0);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  g.applyQuaternion(q);
  g.translate(a.x, a.y, a.z);
  paintWhite(g);
  return g;
}

/** Fill a neutral white vertex colour so parts merge with card geometry. */
function paintWhite(g: THREE.BufferGeometry): void {
  const n = g.getAttribute('position').count;
  const c = new Float32Array(n * 3);
  c.fill(1);
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
}

// ---------------------------------------------------------------------------------------------
// Foliage materials and card geometry helpers
// ---------------------------------------------------------------------------------------------

const texCache = new Map<string, THREE.Texture>();

function cachedTex<T extends THREE.Texture>(key: string, make: () => T): T {
  let t = texCache.get(key) as T | undefined;
  if (!t) {
    t = make();
    texCache.set(key, t);
  }
  return t;
}

/** Shared foliage card material. `kind` selects the leaf-cluster or conifer-bough texture. */
export function makeFoliageMaterial(kind: 'leaf' | 'conifer' = 'leaf', tint = 0xffffff): THREE.MeshStandardMaterial {
  const map = kind === 'conifer' ? cachedTex('coniferBough', () => makeConiferBoughTexture(59)) : cachedTex('leafCluster', () => makeLeafClusterTexture(67));
  const m = new THREE.MeshStandardMaterial({
    map,
    color: tint,
    alphaTest: 0.42,
    vertexColors: true,
    side: THREE.DoubleSide,
    roughness: 0.86,
    metalness: 0,
  });
  m.name = 'sway';
  m.userData.cardDepth = true;
  return m;
}

export function makeConiferMaterial(tint = 0xd8e6d8): THREE.MeshStandardMaterial {
  return makeFoliageMaterial('conifer', tint);
}

/** Backwards-compatible leaf material used by broadleaf crowns and bushes. */
export function makeLeafBlobMaterial(): THREE.MeshStandardMaterial {
  return makeFoliageMaterial('leaf');
}

/** Alpha-cut-out depth material so card foliage casts leaf-shaped shadows. */
export function cardDepthMaterial(mat: THREE.Material): THREE.MeshDepthMaterial | null {
  if (!mat.userData.cardDepth) return null;
  const std = mat as THREE.MeshStandardMaterial;
  const d = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: std.map, alphaTest: std.alphaTest });
  return d;
}

/**
 * A cloud of foliage cards: for each cluster centre, place several quads with random yaw and
 * tilt. `up` biases cards toward vertical (conifer tiers use a droop), `flat` biases them
 * horizontal. Normals point mostly up/outward so the lighting stays soft and never flips.
 */
function cardCloud(
  spots: Array<[number, number, number, number]>,
  perSpot: number,
  cardW: number,
  cardH: number,
  seed: number,
  opts: { droop?: number; upright?: number; flatY?: number; lod?: number } = {},
): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const lod = opts.lod ?? 0;
  const cardsHere = lod === 0 ? perSpot : Math.max(1, perSpot - 1);
  let s = seed >>> 0;
  const rnd = (): number => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  let vi = 0;
  for (const [cx, cy, cz, r] of spots) {
    for (let k = 0; k < cardsHere; k++) {
      // Card centre inside the cluster volume (biased to the outer shell)
      const a = rnd() * Math.PI * 2;
      const elev = (rnd() - 0.5) * 1.5;
      const rr = r * (0.35 + 0.65 * Math.sqrt(rnd()));
      const px = cx + Math.cos(a) * Math.cos(elev) * rr;
      const py = cy + Math.sin(elev) * rr * (opts.flatY ?? 0.85);
      const pz = cz + Math.sin(a) * Math.cos(elev) * rr;
      const w = cardW * (0.72 + rnd() * 0.56) * (0.65 + r * 0.35);
      const h = cardH * (0.72 + rnd() * 0.56) * (0.65 + r * 0.35);
      const yaw = rnd() * Math.PI * 2;
      let tilt = (rnd() - 0.5) * 1.25;
      if (opts.upright) tilt = tilt * (1 - opts.upright) + (rnd() - 0.5) * 0.35 * opts.upright;
      if (opts.droop !== undefined) tilt = opts.droop + (rnd() - 0.5) * 0.45;
      // Card basis: local x across, local y up the card
      const cyw = Math.cos(yaw);
      const syw = Math.sin(yaw);
      const ct = Math.cos(tilt);
      const st = Math.sin(tilt);
      const ux = cyw, uy = 0, uz = syw; // across
      const vx = -syw * st, vy = ct, vz = cyw * st; // up the card
      // Normal: mostly up + outward from the tree centre, softened
      const nx = Math.cos(a) * 0.55, ny = 1.0, nz = Math.sin(a) * 0.55;
      const nl = Math.hypot(nx, ny, nz) || 1;
      const corners: Array<[number, number, number, number]> = [
        [-w / 2, -h / 2, 0, 1],
        [w / 2, -h / 2, 1, 1],
        [w / 2, h / 2, 1, 0],
        [-w / 2, h / 2, 0, 0],
      ];
      // Per-card shade: lighter sunlit top, darker shaded underside; plus random tone per card
      const tone = 0.78 + rnd() * 0.34;
      for (const [lx, ly, u, v] of corners) {
        pos.push(px + ux * lx + vx * ly, py + uy * lx + vy * ly, pz + uz * lx + vz * ly);
        uv.push(u, v);
        nor.push(nx / nl, ny / nl, nz / nl);
        const sh = tone * (0.72 + (1 - v) * 0.38);
        col.push(sh, sh, sh * 0.94);
      }
      idx.push(vi, vi + 1, vi + 2, vi, vi + 2, vi + 3);
      vi += 4;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

// ---------------------------------------------------------------------------------------------
// Palm: curved ringed trunk + arched frond crown
// ---------------------------------------------------------------------------------------------

export function makePalmGeometries(frondMat: THREE.Material, trunkMat: THREE.Material, lod: 0 | 1 | 2 = 0): TreeGeometrySet & { frondMat: THREE.Material; trunkMat: THREE.Material } {
  const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.15, 3.2, 0), new THREE.Vector3(0.85, 6.0, 0));
  const trunk = new THREE.TubeGeometry(curve, 10, 0.2, 7, false);
  const tp = trunk.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < tp.count; i++) {
    const y = tp.getY(i);
    const k = 1.18 - (y / 6.2) * 0.42;
    const cx = (y / 6.0) * (y / 6.0) * 0.85;
    tp.setX(i, (tp.getX(i) - cx) * k + cx);
    tp.setZ(i, tp.getZ(i) * k);
  }
  trunk.computeVertexNormals();

  const frondParts: THREE.BufferGeometry[] = [];
  const fronds = lod === 0 ? 12 : lod === 1 ? 8 : 5;
  for (let f = 0; f < fronds; f++) {
    const yaw = (f / fronds) * Math.PI * 2 + (f % 3) * 0.18;
    const droop = 0.35 + (f % 4) * 0.13;
    const len = 3.0 + (f % 3) * 0.35;
    const segs = lod === 0 ? 6 : lod === 1 ? 4 : 2;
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
  trunkMat.name = 'palmTrunk';
  frondMat.name = 'sway';
  void makeFrondTexture;
  return { trunk, crown, frondMat, trunkMat };
}

// ---------------------------------------------------------------------------------------------
// Cypress: tall narrow dark evergreen column of dense foliage cards
// ---------------------------------------------------------------------------------------------

export function makeCypressGeometries(lod: 0 | 1 | 2 = 0): TreeGeometrySet {
  const trunk = merge([
    (() => {
      const g = new THREE.CylinderGeometry(0.11, 0.2, 2.2, 6);
      g.translate(0, 1.1, 0);
      return g;
    })(),
  ]);
  const spots: Array<[number, number, number, number]> = [];
  for (let i = 0; i < 9; i++) {
    const t = i / 8;
    spots.push([0, 1.6 + t * 6.0, 0, 0.62 * (1 - t * 0.62) + 0.14]);
  }
  const crown = cardCloud(spots, lod === 0 ? 5 : lod === 1 ? 3 : 2, lod === 2 ? 3.2 : 1.5, lod === 2 ? 4.0 : 2.3, 131, { upright: 0.85, flatY: 0.8, lod });
  return { trunk, crown };
}

// ---------------------------------------------------------------------------------------------
// Coastal pine: bare lower trunk, spreading limbs, layered umbrella canopy
// ---------------------------------------------------------------------------------------------

export function makePineGeometries(lod: 0 | 1 | 2 = 0): TreeGeometrySet {
  const trunkParts: THREE.BufferGeometry[] = [];
  const t0 = new THREE.CylinderGeometry(0.14, 0.28, 6.4, 7);
  t0.translate(0, 3.2, 0);
  paintWhite(t0);
  trunkParts.push(t0);
  trunkParts.push(branch(4.5, 1.7, 6.4, 0.4, 0.1, 0.05, 5));
  trunkParts.push(branch(4.9, -1.5, 6.7, -0.8, 0.1, 0.05, 5));
  trunkParts.push(branch(5.3, 0.2, 7.1, 1.8, 0.09, 0.05, 5));
  trunkParts.push(branch(5.5, -0.4, 7.0, -1.6, 0.09, 0.05, 5));
  const trunk = merge(trunkParts);
  const spots: Array<[number, number, number, number]> = [
    [0.1, 7.4, 0.0, 1.75],
    [1.8, 7.0, 0.4, 1.35],
    [-1.6, 7.2, -0.8, 1.4],
    [0.3, 7.3, 1.9, 1.3],
    [-0.4, 7.2, -1.7, 1.25],
    [0.9, 7.9, -0.5, 1.25],
  ];
  const crown = cardCloud(spots, lod === 0 ? 5 : lod === 1 ? 3 : 2, lod === 2 ? 4.0 : 2.3, lod === 2 ? 3.0 : 1.7, 151, { flatY: 0.45, lod });
  return { trunk, crown };
}

// ---------------------------------------------------------------------------------------------
// Broadleaf oak: short thick trunk, spreading limbs, wide rounded leaf canopy
// ---------------------------------------------------------------------------------------------

export function makeOakGeometries(lod: 0 | 1 | 2 = 0): TreeGeometrySet {
  const trunkParts: THREE.BufferGeometry[] = [];
  const t0 = new THREE.CylinderGeometry(0.26, 0.42, 2.8, 7);
  t0.translate(0, 1.4, 0);
  paintWhite(t0);
  trunkParts.push(t0);
  trunkParts.push(branch(2.2, 1.3, 3.9, 0.6, 0.2, 0.1, 5));
  trunkParts.push(branch(2.4, -1.2, 4.1, -0.9, 0.19, 0.1, 5));
  trunkParts.push(branch(2.5, 0.2, 4.4, 1.4, 0.17, 0.09, 5));
  trunkParts.push(branch(2.6, -0.3, 4.3, -1.5, 0.17, 0.09, 5));
  const trunk = merge(trunkParts);
  const spots: Array<[number, number, number, number]> = [
    [0, 5.6, 0, 1.95],
    [1.7, 5.0, 0.6, 1.55],
    [-1.6, 5.1, -0.9, 1.6],
    [0.3, 5.1, 1.9, 1.5],
    [-0.4, 5.0, -1.9, 1.45],
    [0.6, 6.4, 0.2, 1.35],
  ];
  const crown = cardCloud(spots, lod === 0 ? 6 : lod === 1 ? 3 : 2, lod === 2 ? 4.2 : 2.5, lod === 2 ? 3.8 : 2.2, 171, { flatY: 0.95, lod });
  return { trunk, crown };
}

// ---------------------------------------------------------------------------------------------
// Bush, grass tuft, rock
// ---------------------------------------------------------------------------------------------

export function makeBushGeometry(): THREE.BufferGeometry {
  const spots: Array<[number, number, number, number]> = [
    [0, 0.55, 0, 0.8],
    [0.8, 0.42, 0.3, 0.6],
    [-0.7, 0.45, -0.2, 0.65],
    [0.1, 0.4, -0.8, 0.55],
  ];
  return cardCloud(spots, 3, 1.25, 1.05, 201, { flatY: 0.85 });
}

/** Desert scrub: low dry sage bush, olive and straw tones (cards over a sparse twig core). */
export function makeDesertShrubGeometry(): THREE.BufferGeometry {
  const spots: Array<[number, number, number, number]> = [
    [0, 0.42, 0, 0.62],
    [0.55, 0.34, 0.2, 0.46],
    [-0.5, 0.36, -0.18, 0.48],
    [0.1, 0.62, -0.5, 0.4],
  ];
  const parts: THREE.BufferGeometry[] = [cardCloud(spots, 3, 1.05, 0.85, 211, { flatY: 0.7 })];
  // A few dry twigs poke out of the cards
  parts.push(branch(0, 0.25, 0.75, 0.1, 0.025, 0.008, 4));
  parts.push(branch(0, -0.22, 0.62, 0.28, 0.022, 0.008, 4));
  parts.push(branch(0, 0.05, 0.58, -0.3, 0.02, 0.008, 4));
  return merge(parts);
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
  for (let i = 0; i < 110; i++) {
    const x = 8 + rnd() * 112;
    const h = 30 + rnd() * 88;
    const lean = (rnd() - 0.5) * 38;
    const g = 92 + Math.floor(rnd() * 86);
    ctx.strokeStyle = `rgba(${52 + Math.floor(rnd() * 54)},${g},${26 + Math.floor(rnd() * 34)},0.96)`;
    ctx.lineWidth = 1.6 + rnd() * 2.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, 128);
    ctx.quadraticCurveTo(x + lean * 0.3, 128 - h * 0.6, x + lean, 128 - h);
    ctx.stroke();
    // Seed head on some blades
    if (rnd() < 0.16) {
      ctx.fillStyle = `rgba(${150 + Math.floor(rnd() * 50)},${140 + Math.floor(rnd() * 40)},${70 + Math.floor(rnd() * 30)},0.9)`;
      ctx.beginPath();
      ctx.ellipse(x + lean, 128 - h, 2.2, 5, lean * 0.03, 0, Math.PI * 2);
      ctx.fill();
    }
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
    const g = new THREE.PlaneGeometry(0.95, 0.66);
    g.translate(0, 0.33, 0);
    g.rotateY((i / 3) * Math.PI);
    parts.push(g);
  }
  const m = merge(parts);
  // Normals up so the lighting is soft
  const n = m.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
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
  for (let i = 0; i < 96; i++) {
    const x = 10 + rnd() * 108;
    const h = 24 + rnd() * 78;
    const lean = (rnd() - 0.5) * 42;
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
// Alpine spruce: tall bare lower trunk, whorls of branches, layered drooping needle boughs
// ---------------------------------------------------------------------------------------------

export function makeAlpineSpruceGeometries(lod: 0 | 1 | 2 = 0): TreeGeometrySet {
  const trunkParts: THREE.BufferGeometry[] = [];
  const t0 = new THREE.CylinderGeometry(0.1, 0.28, 13.0, 6);
  t0.translate(0, 6.5, 0);
  paintWhite(t0);
  trunkParts.push(t0);
  // A few bare lower branches
  for (let k = 0; k < 5; k++) {
    const y = 2.4 + k * 1.4;
    const a = k * 2.399;
    const r = 1.5 - k * 0.2;
    trunkParts.push(branch(y, Math.cos(a) * r, y + 0.25, Math.sin(a) * r, 0.055, 0.02, 4));
  }
  const trunk = merge(trunkParts);
  // Drooping bough tiers: 9 tiers, each a ring of 5 tilted cards, narrowing to a spire
  const spots: Array<[number, number, number, number]> = [];
  const tiers = 10;
  for (let k = 0; k < tiers; k++) {
    const t = k / (tiers - 1);
    const y = 2.9 + k * 1.02;
    const r = 2.45 * (1 - t * 0.78) + 0.18;
    const n = 4;
    for (let j = 0; j < n; j++) {
      const a = (j / n) * Math.PI * 2 + k * 0.7;
      spots.push([Math.cos(a) * r * 0.42, y, Math.sin(a) * r * 0.42, r * 0.62]);
    }
  }
  spots.push([0, 12.5, 0, 0.35]);
  const crown = cardCloud(spots, lod === 0 ? 3 : lod === 1 ? 2 : 1, lod === 2 ? 3.4 : 2.0, lod === 2 ? 2.8 : 1.65, 231, { droop: 0.62, flatY: 0.55, lod });
  return { trunk, crown };
}

// ---------------------------------------------------------------------------------------------
// Forest broadleaf: tall clear trunk, spreading limbs and a wide high leaf canopy
// ---------------------------------------------------------------------------------------------

export function makeForestTreeGeometries(lod: 0 | 1 | 2 = 0): TreeGeometrySet {
  const trunkParts: THREE.BufferGeometry[] = [];
  const t0 = new THREE.CylinderGeometry(0.2, 0.38, 7.6, 7);
  t0.translate(0, 3.8, 0);
  paintWhite(t0);
  trunkParts.push(t0);
  trunkParts.push(branch(5.2, 2.0, 7.6, 0.9, 0.17, 0.08, 5));
  trunkParts.push(branch(5.6, -1.8, 7.9, -1.0, 0.16, 0.08, 5));
  trunkParts.push(branch(6.0, 0.4, 8.4, 1.9, 0.14, 0.07, 5));
  trunkParts.push(branch(6.2, -0.5, 8.3, -2.0, 0.14, 0.07, 5));
  trunkParts.push(branch(6.6, 1.3, 9.2, -0.6, 0.12, 0.06, 5));
  const trunk = merge(trunkParts);
  const spots: Array<[number, number, number, number]> = [
    [0, 9.7, 0, 2.5],
    [2.4, 8.8, 0.8, 1.95],
    [-2.2, 8.9, -0.9, 2.0],
    [0.6, 9.0, 2.5, 1.85],
    [-0.8, 8.8, -2.4, 1.8],
    [1.5, 10.5, -1.6, 1.6],
    [-1.3, 10.2, 1.4, 1.6],
  ];
  const crown = cardCloud(spots, lod === 0 ? 6 : lod === 1 ? 3 : 2, lod === 2 ? 5.4 : 3.1, lod === 2 ? 4.6 : 2.6, 251, { flatY: 0.9, lod });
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
    uv.setXY(i, (x + z) * 1.6, (y + 0.5) * 3.2);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Shared bark material for trunks and logs. */
export function makeBarkMaterial(seed = 83): THREE.MeshStandardMaterial {
  const tex = cachedTex('bark' + seed, () => makeBarkTexture(seed));
  return new THREE.MeshStandardMaterial({ map: tex, color: 0xb8a894, roughness: 0.96 });
}

export { blob };
