import * as THREE from 'three';
import { makeBarkMaterial, makeBushGeometry, makeFoliageMaterial, makeOakGeometries } from '../tracks/vegetation';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CenterSample } from '../tracks/centerline';
import { makeConcretePanelTexture, makeAsphaltGrainTexture } from './procTextures';

/**
 * Urban Night Circuit scenery: a real city street around the closed circuit, built to the same
 * detailed standard as the coast scenery.
 *
 * Layout in lateral (side) offset from the centreline, outside the barrier (barrierOffset):
 *   barrier -> gutter/sidewalk (1.0 .. 6.6) -> parking bays (6.8 .. 9.6) -> building line (11.2+)
 * Nothing is placed on the racing surface, kerbs, run-off or inside the barrier line. The scenery
 * is visual only: the road, barrier and terrain colliders are untouched.
 *
 * Contents: city blocks with floors / window grids / ledges / roof plant and a few towers, street
 * level shops with awnings and lit interiors, sidewalks with kerbs, lamp posts with light pools,
 * pedestrian barriers, traffic lights, road paint (crosswalks, bays, stop lines), readable signs,
 * bus stops, planters, street trees, gutters / manholes / drain covers, roadworks, billboards,
 * a pedestrian overpass and a distant skyline ring. Night materials are driven by setNight().
 */

export interface UrbanSceneryTrack {
  samples: CenterSample[];
  sampleCount: number;
  spacing: number;
  halfWidth: number;
  barrierOffset: number;
  length: number;
}

function rng32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvasTex(w: number, h: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, srgb = true): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  draw(ctx, w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

interface FacadeSet {
  map: THREE.CanvasTexture;
  emissive: THREE.CanvasTexture;
  mat: THREE.MeshStandardMaterial;
}

interface Item {
  x: number; y: number; z: number; yaw: number; sx: number; sy: number; sz: number; color?: THREE.Color;
}

/** Tile = 2 bays (3.2 m each) x 1 floor (3.2 m); box sides are scaled to 6.4 m x 3.2 m. */
function makeFacade(seed: number, wall: string, wall2: string, winDay: string, lit: string[]): FacadeSet {
  const W = 256;
  const H = 128;
  const r = rng32(seed);
  const litMask: boolean[] = [];
  for (let i = 0; i < 4; i++) litMask.push(r() < 0.62);
  // One floor band across the bottom of the tile: a dark shadow groove and a pale stone sill.
  const drawBands = (ctx: CanvasRenderingContext2D) => {
    ctx.fillStyle = wall2;
    ctx.fillRect(0, 0, W, 10);
    ctx.fillStyle = 'rgba(20,22,28,0.62)';
    ctx.fillRect(0, 10, W, 5);
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.fillRect(0, 15, W, 3);
    ctx.fillStyle = wall2;
    ctx.fillRect(0, H - 8, W, 8);
    ctx.fillStyle = 'rgba(18,20,26,0.55)';
    ctx.fillRect(0, H - 12, W, 4);
  };
  const windows = (ctx: CanvasRenderingContext2D, on: boolean, emit: boolean) => {
    for (let i = 0; i < 2; i++) {
      const x = i * (W / 2) + 22;
      const y = 20;
      const ww = W / 2 - 44;
      const wh = H - 46;
      // Recessed reveal: dark outer frame, inner shadow, then the glass or warm lit room
      if (!emit) {
        ctx.fillStyle = '#171b22';
        ctx.fillRect(x - 7, y - 7, ww + 14, wh + 14);
        ctx.fillStyle = '#262d38';
        ctx.fillRect(x - 4, y - 4, ww + 8, wh + 8);
        ctx.fillStyle = winDay;
        ctx.fillRect(x, y, ww, wh);
        ctx.fillStyle = 'rgba(8,10,14,0.8)';
        ctx.fillRect(x, y, ww, 5);
        ctx.fillRect(x, y, 5, wh);
        // soft sky reflection in the upper pane
        ctx.fillStyle = 'rgba(170,200,225,0.18)';
        ctx.fillRect(x + 5, y + 5, ww - 10, wh * 0.3);
      } else {
        ctx.fillStyle = lit[Math.floor(r() * lit.length)];
        ctx.fillRect(x, y, ww, wh);
        // interior depth: brighter top (ceiling light) and dark furniture silhouettes at the sill
        const g = ctx.createLinearGradient(0, y, 0, y + wh);
        g.addColorStop(0, 'rgba(255,255,255,0.18)');
        g.addColorStop(0.6, 'rgba(0,0,0,0)');
        g.addColorStop(1, 'rgba(40,24,10,0.34)');
        ctx.fillStyle = g;
        ctx.fillRect(x, y, ww, wh);
        ctx.fillStyle = 'rgba(30,22,16,0.55)';
        ctx.fillRect(x + 12, y + wh - 18, 16, 18);
        ctx.fillRect(x + ww - 34, y + wh - 14, 14, 14);
      }
      // Mullions
      ctx.fillStyle = emit ? 'rgba(8,8,10,0.85)' : '#2b313b';
      ctx.fillRect(x + ww / 2 - 1.5, y, 3, wh);
      ctx.fillRect(x, y + wh * 0.46, ww, 3);
      // Pale sill under the window
      ctx.fillStyle = on ? 'rgba(220,216,204,0.85)' : 'rgba(180,178,170,0.7)';
      ctx.fillRect(x - 9, y + wh + 7, ww + 18, 4);
    }
  };
  const map = canvasTex(W, H, (ctx) => {
    ctx.fillStyle = wall;
    ctx.fillRect(0, 0, W, H);
    // subtle vertical panel joints and weathering
    ctx.fillStyle = wall2;
    for (let i = 0; i < 26; i++) ctx.fillRect(r() * W, 0, 1 + r() * 2, H);
    for (let i = 0; i < 18; i++) {
      ctx.fillStyle = `rgba(0,0,0,${0.04 + r() * 0.06})`;
      ctx.fillRect(r() * W, 16, 2 + r() * 8, H);
    }
    windows(ctx, false, false);
    drawBands(ctx);
  });
  const emissive = canvasTex(W, H, (ctx) => {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    // lit windows drawn in two bays, using the same lit mask
    for (let i = 0; i < 2; i++) {
      if (!litMask[i]) continue;
      const x = i * (W / 2) + 22;
      const y = 20;
      const ww = W / 2 - 44;
      const wh = H - 46;
      ctx.fillStyle = lit[Math.floor(r() * lit.length)];
      ctx.fillRect(x, y, ww, wh);
      ctx.fillStyle = '#000';
      ctx.fillRect(x + ww / 2 - 1.5, y, 3, wh);
      ctx.fillRect(x, y + wh * 0.46, ww, 3);
      // softer dark lower band (furniture shadow)
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fillRect(x, y + wh - 16, ww, 16);
    }
  });
  const mat = new THREE.MeshStandardMaterial({
    map,
    emissiveMap: emissive,
    emissive: 0xffffff,
    emissiveIntensity: 0.55,
    roughness: 0.82,
    metalness: 0.04,
  });
  return { map, emissive, mat };
}

function makeShopTexture(): { map: THREE.CanvasTexture; emissive: THREE.CanvasTexture } {
  const W = 256;
  const H = 96;
  const r = rng32(7711);
  const map = canvasTex(W, H, (ctx) => {
    ctx.fillStyle = '#2a2e35';
    ctx.fillRect(0, 0, W, H);
    // glass panes with a bright interior and silhouettes
    for (let i = 0; i < 4; i++) {
      const x = 6 + i * 62;
      ctx.fillStyle = '#3a3e45';
      ctx.fillRect(x - 3, 6, 58, H - 12);
      const g = ctx.createLinearGradient(0, 8, 0, H - 8);
      g.addColorStop(0, '#ffe6b0');
      g.addColorStop(0.55, '#e7b77a');
      g.addColorStop(1, '#8c6a48');
      ctx.fillStyle = g;
      ctx.fillRect(x, 9, 52, H - 18);
      ctx.fillStyle = 'rgba(30,24,20,0.72)';
      for (let k = 0; k < 3; k++) {
        const sx = x + 5 + r() * 34;
        ctx.fillRect(sx, H - 34 - r() * 10, 7, 26);
        ctx.beginPath();
        ctx.arc(sx + 3.5, H - 38 - r() * 8, 4.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = 'rgba(40,40,44,0.9)';
      ctx.fillRect(x + 22, 9, 3, H - 18);
    }
    ctx.fillStyle = '#15171b';
    ctx.fillRect(0, H - 9, W, 9);
  });
  const emissive = canvasTex(W, H, (ctx) => {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 4; i++) {
      const x = 6 + i * 62;
      const g = ctx.createLinearGradient(0, 9, 0, H - 9);
      g.addColorStop(0, '#ffd994');
      g.addColorStop(1, '#7a5630');
      ctx.fillStyle = g;
      ctx.fillRect(x, 9, 52, H - 18);
      ctx.fillStyle = '#000';
      ctx.fillRect(x + 22, 9, 3, H - 18);
    }
  });
  return { map, emissive };
}

/** Box whose side UVs are scaled so one facade tile = 6.4 m wide x 3.2 m tall. */
function facadeBox(w: number, h: number, d: number, x: number, y: number, z: number, yaw: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  // BoxGeometry face order: +x, -x, +y, -y, +z, -z. Side faces tile 6.4 m wide and 3.2 m per
  // floor (the old code left the x faces unscaled in v, stretching them into dark slabs).
  for (let f = 0; f < 6; f++) {
    let uScale: number;
    let vScale: number;
    if (f < 2) { uScale = d / 6.4; vScale = h / 3.2; }
    else if (f < 4) { uScale = w / 6.4; vScale = d / 3.2; }
    else { uScale = w / 6.4; vScale = h / 3.2; }
    for (let k = 0; k < 4; k++) {
      const i = f * 4 + k;
      uv.setXY(i, uv.getX(i) * uScale, uv.getY(i) * vScale);
    }
  }
  g.rotateY(yaw);
  g.translate(x, y, z);
  return g;
}

function boxAt(w: number, h: number, d: number, x: number, y: number, z: number, yaw = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  if (yaw) g.rotateY(yaw);
  g.translate(x, y, z);
  return g;
}

const merge = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry | null => {
  if (!parts.length) return null;
  const m = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  return m;
};

export class UrbanScenery {
  readonly group = new THREE.Group();
  private readonly disposables: Array<{ dispose(): void }> = [];
  private readonly lampBulb: THREE.MeshBasicMaterial;
  private readonly lampPool: THREE.MeshBasicMaterial;
  private readonly facades: FacadeSet[] = [];
  private readonly shopMat: THREE.MeshStandardMaterial;
  private readonly signMats: THREE.MeshBasicMaterial[] = [];
  private readonly neonMats: THREE.MeshBasicMaterial[] = [];
  counts = { buildings: 0, towers: 0, lamps: 0, trees: 0, shops: 0, pedsPaths: 0, bays: 0 };

  constructor(t: UrbanSceneryTrack) {
    this.group.name = 'urbanScenery';
    const N = t.sampleCount;
    const sp = t.spacing;
    const bo = t.barrierOffset;
    const rng = rng32(0x0b0c17);
    const sampleAt = (i: number): CenterSample => t.samples[((i % N) + N) % N];

    // ------------------------------------------------------------------ textures & materials
    const sidewalkTex = makeConcretePanelTexture(41);
    const sidewalkMat = new THREE.MeshStandardMaterial({ map: sidewalkTex, color: 0x9ea1a6, roughness: 0.94, side: THREE.DoubleSide });
    const kerbMat = new THREE.MeshStandardMaterial({ color: 0xb9bbbe, roughness: 0.86, side: THREE.DoubleSide });
    const bayTex = makeAsphaltGrainTexture(17);
    const bayMat = new THREE.MeshStandardMaterial({ map: bayTex, color: 0x8f949a, roughness: 0.93, side: THREE.DoubleSide });
    const paintMat = new THREE.MeshStandardMaterial({ color: 0xe8e8e0, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x2a2d33, roughness: 0.9 });
    const concreteMat = new THREE.MeshStandardMaterial({ map: sidewalkTex, color: 0x8c8f95, roughness: 0.92 });
    const metalMat = new THREE.MeshStandardMaterial({ color: 0x3a3f47, roughness: 0.55, metalness: 0.55 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x4b4f57, roughness: 0.95 });
    // All four awning colours share one vertex-coloured material (one merged draw)
    const awningCols = [0xb33a2f, 0x2f6f4f, 0x2d568c, 0xc28a2a].map((c) => new THREE.Color(c));
    const awningMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x8fb2c4, roughness: 0.12, metalness: 0.4, transparent: true, opacity: 0.55 });
    this.lampBulb = new THREE.MeshBasicMaterial({ color: 0x8c876f });
    this.lampPool = new THREE.MeshBasicMaterial({ color: 0xffd9a0, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: true });
    this.disposables.push(
      sidewalkTex, sidewalkMat, kerbMat, bayTex, bayMat, paintMat, darkMat, concreteMat, metalMat, roofMat,
      glassMat, awningMat, this.lampBulb, this.lampPool,
    );

    // ------------------------------------------------------------------ continuous strips
    // Sidewalk ribbon (raised 0.16 m) with kerb face at the barrier side, and the parking bay strip.
    const strip = (latA: number, latB: number, yOff: number, uS: number, vS: number): THREE.BufferGeometry => {
      const pos: number[] = [];
      const uv: number[] = [];
      const idx: number[] = [];
      for (let i = 0; i <= N; i++) {
        const s = sampleAt(i);
        const d = i === N ? t.length : s.dist;
        const p = i * 2;
        pos.push(s.x + s.rx * latA, s.y + latA * s.bank + yOff, s.z + s.rz * latA);
        pos.push(s.x + s.rx * latB, s.y + latB * s.bank + yOff, s.z + s.rz * latB);
        uv.push(0, d / vS, (latB - latA) / uS, d / vS);
        if (i < N) idx.push(p, p + 2, p + 1, p + 1, p + 2, p + 3);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      return g;
    };
    const swIn = bo + 1.0;
    const swOut = bo + 6.6;
    const bayIn = bo + 6.8;
    const bayOut = bo + 9.6;
    const faceParts: THREE.BufferGeometry[] = [];
    const walkParts: THREE.BufferGeometry[] = [];
    const bayParts: THREE.BufferGeometry[] = [];
    const kerbParts: THREE.BufferGeometry[] = [];
    for (const side of [1, -1]) {
      const a = side > 0 ? swIn : -swOut;
      const b = side > 0 ? swOut : -swIn;
      walkParts.push(strip(a, b, 0.16, 2.4, 2.4));
      const ka = side > 0 ? swIn : -swIn;
      // kerb face on the inner sidewalk edge
      const kpos: number[] = [];
      const kidx: number[] = [];
      for (let i = 0; i <= N; i++) {
        const s = sampleAt(i);
        const x = s.x + s.rx * ka;
        const z = s.z + s.rz * ka;
        const yb = s.y + ka * s.bank;
        kpos.push(x, yb - 0.05, z, x, yb + 0.16, z);
        if (i < N) kidx.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
      }
      const kg = new THREE.BufferGeometry();
      kg.setAttribute('position', new THREE.Float32BufferAttribute(kpos, 3));
      kg.setIndex(kidx);
      kg.computeVertexNormals();
      kerbParts.push(kg);
      const ba = side > 0 ? bayIn : -bayOut;
      const bb = side > 0 ? bayOut : -bayIn;
      bayParts.push(strip(ba, bb, 0.005, 3, 3));
      // dark gutter channel on the run-off just outside the kerb
      void faceParts;
    }
    const addMerged = (parts: THREE.BufferGeometry[], mat: THREE.Material, name: string, shadow = false): THREE.Mesh | null => {
      const g = merge(parts);
      if (!g) return null;
      g.computeBoundingSphere();
      const m = new THREE.Mesh(g, mat);
      m.name = name;
      m.castShadow = shadow;
      m.receiveShadow = true;
      this.group.add(m);
      this.disposables.push(g);
      return m;
    };
    addMerged(walkParts, sidewalkMat, 'urbanSidewalks');
    addMerged(kerbParts, kerbMat, 'urbanKerb');
    addMerged(bayParts, bayMat, 'urbanParkingBays');

    // ------------------------------------------------------------------ building blocks
    this.facades.push(
      makeFacade(101, '#6d6f76', '#5c5e65', '#3d4c5e', ['#ffd28a', '#ffe4b0', '#bfe2ff']),
      makeFacade(202, '#7d6f63', '#6a5d53', '#354352', ['#ffcf88', '#d6ecff']),
      makeFacade(303, '#59626e', '#4a535e', '#3a4a58', ['#ffe0a6', '#ffeecb']),
      makeFacade(404, '#8a8580', '#75706b', '#3c4a57', ['#ffd596', '#c9e6ff']),
    );
    this.disposables.push(...this.facades.flatMap((f) => [f.map, f.emissive, f.mat]));
    const shopTex = makeShopTexture();
    this.shopMat = new THREE.MeshStandardMaterial({
      map: shopTex.map,
      emissiveMap: shopTex.emissive,
      emissive: 0xffffff,
      emissiveIntensity: 0.5,
      roughness: 0.35,
      metalness: 0.05,
    });
    this.disposables.push(shopTex.map, shopTex.emissive, this.shopMat);

    const facadeParts: THREE.BufferGeometry[][] = this.facades.map(() => []);
    const concreteParts: THREE.BufferGeometry[][] = Array.from({ length: 4 }, () => []);
    const roofParts: THREE.BufferGeometry[][] = Array.from({ length: 4 }, () => []);
    const metalParts: THREE.BufferGeometry[][] = Array.from({ length: 4 }, () => []);
    const shopParts: THREE.BufferGeometry[] = [];
    const awningParts: THREE.BufferGeometry[] = [];
    const signTexts = [
      ['CAFE', '#15171c', '#f4e7c8', '#d8ff3c'],
      ['NOODLES', '#7a1c1c', '#ffe9c2', '#ffd24a'],
      ['PHARMACY', '#0f5c3a', '#f2fff4', '#7ff0b0'],
      ['BOOKS', '#1f3a6e', '#f4f6ff', '#8cc8ff'],
      ['MARKET', '#3b2a58', '#fff0d6', '#f0a6ff'],
      ['GARAGE', '#1a1c20', '#ffd24a', '#ff8a3c'],
      ['RAMEN', '#5e1717', '#fff0d0', '#ffcf5c'],
      ['HOTEL', '#26313c', '#ffffff', '#d8ff3c'],
    ];
    // All eight shop signs share one 2x4 texture atlas and one material (one merged draw)
    const signAtlasTex = canvasTex(512, 256, (ctx) => {
      signTexts.forEach(([txt, bg, fg, ac], i) => {
        const ox = (i % 2) * 256;
        const oy = Math.floor(i / 2) * 64;
        ctx.fillStyle = bg;
        ctx.fillRect(ox, oy, 256, 64);
        if (ac) {
          ctx.fillStyle = ac;
          ctx.fillRect(ox, oy + 57, 256, 7);
        }
        ctx.strokeStyle = fg;
        ctx.lineWidth = 3;
        ctx.strokeRect(ox + 4, oy + 4, 248, 56);
        ctx.fillStyle = fg;
        ctx.font = 'bold 34px Arial, Helvetica, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(txt, ox + 128, oy + 33);
      });
    });
    const signAtlasMat = new THREE.MeshBasicMaterial({ map: signAtlasTex, side: THREE.DoubleSide });
    this.signMats.push(signAtlasMat);
    this.disposables.push(signAtlasMat, signAtlasTex);
    const signParts: THREE.BufferGeometry[] = [];

    // A building sits 11 m+ from its own street, so the old check (all round samples inside
    // `need`) rejected every candidate and no near buildings were ever placed. Skip the samples
    // of the building's own street and only reject when another part of the circuit comes close.
    const roadClear = (x: number, z: number, need: number, sArc: number, halfLen: number): boolean => {
      const skip = halfLen + bo + t.halfWidth + 8;
      for (let j = 0; j < N; j += 2) {
        const q = t.samples[j];
        let dArc = Math.abs(q.dist - sArc);
        if (dArc > sLen / 2) dArc = sLen - dArc;
        if (dArc < skip) continue;
        const dx = q.x - x;
        const dz = q.z - z;
        if (dx * dx + dz * dz < need * need) return false;
      }
      return true;
    };

    const placed: Array<{ x: number; z: number; r: number }> = [];
    const sLen = t.length;
    // Track is split into six arc sectors for culling of merged and instanced static sets
    const SEC = 4;
    const secOf = (d: number): number => Math.min(SEC - 1, Math.floor((d / sLen) * SEC));
    const addMergedSectors = (parts: THREE.BufferGeometry[][], mat: THREE.Material, name: string, shadow = false): void => {
      for (let k = 0; k < SEC; k++) addMerged(parts[k], mat, name + k, shadow);
    };
    const paintVert = (g: THREE.BufferGeometry, c: THREE.Color): THREE.BufferGeometry => {
      const n = g.getAttribute('position').count;
      const arr = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        arr[i * 3] = c.r;
        arr[i * 3 + 1] = c.g;
        arr[i * 3 + 2] = c.b;
      }
      g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
      return g;
    };
    let s = 8 + rng() * 8;
    let bi = 0;
    while (s < sLen - 10) {
      for (const side of [1, -1]) {
        // occasional alley gap
        if (rng() < 0.16) continue;
        const idx = Math.round((s / sp) % N) % N;
        const sm = t.samples[idx];
        const sec = secOf(s);
        const w = 12 + rng() * 10; // along the street
        const d = 13 + rng() * 9; // depth
        const lat = side * (bo + 11.2 + d / 2);
        const x = sm.x + sm.rx * lat;
        const z = sm.z + sm.rz * lat;
        const yaw = Math.atan2(-sm.tz, sm.tx);
        const need = bo + 11.0 + Math.hypot(w, d) * 0.5;
        if (!roadClear(x, z, need, s, w * 0.5)) continue;
        let clash = false;
        for (const p of placed) if (Math.hypot(p.x - x, p.z - z) < p.r + Math.hypot(w, d) * 0.42) { clash = true; break; }
        if (clash) continue;
        placed.push({ x, z, r: Math.hypot(w, d) * 0.42 });
        const ground = sm.y - 0.02;
        const tower = rng() < 0.13;
        const floors = tower ? 11 + Math.floor(rng() * 11) : 3 + Math.floor(rng() * 6);
        const baseH = 4.2;
        const h = floors * 3.2;
        const style = bi % facadeParts.length;
        const faceZ = side;
        // main mass (starts above the shop floor)
        facadeParts[style].push(facadeBox(w, h, d, x, ground + baseH + h / 2, z, yaw));
        // ground floor core, slightly recessed behind the shopfront
        concreteParts[sec].push(boxAt(w - 0.5, baseH, d - 0.5, x, ground + baseH / 2, z, yaw));
        // shop glass on the street face
        const sx = sm.x + sm.rx * (side * (bo + 11.2 + 0.22));
        const sz = sm.z + sm.rz * (side * (bo + 11.2 + 0.22));
        const shopW = w - 1.4;
        const sg = new THREE.PlaneGeometry(shopW, 2.9);
        sg.rotateY(yaw + (faceZ > 0 ? 0 : Math.PI));
        sg.translate(sx, ground + 1.65, sz);
        shopParts.push(sg);
        this.counts.shops++;
        // awning above the shopfront
        const aw = w - 1.8;
        const ax = sm.x + sm.rx * (side * (bo + 11.2 - 0.55));
        const az = sm.z + sm.rz * (side * (bo + 11.2 - 0.55));
        const ag = new THREE.BoxGeometry(aw, 0.12, 1.5);
        ag.rotateX(side > 0 ? 0.16 : -0.16);
        ag.rotateY(yaw);
        ag.translate(ax, ground + 3.5, az);
        awningParts.push(paintVert(ag, awningCols[Math.floor(rng() * awningCols.length)]));
        // shop sign board with readable type
        const sIdx = Math.floor(rng() * signTexts.length);
        const signW = Math.min(6.4, w - 2.2);
        const sg2 = new THREE.PlaneGeometry(signW, 0.72);
        // Map the plane UVs onto its tile of the 2x4 sign atlas
        {
          const uv = sg2.getAttribute('uv') as THREE.BufferAttribute;
          const col = sIdx % 2;
          const row = Math.floor(sIdx / 2);
          for (let k = 0; k < uv.count; k++) uv.setXY(k, (col + uv.getX(k)) / 2, 1 - (row + 1) / 4 + uv.getY(k) / 4);
        }
        const sgx = sm.x + sm.rx * (side * (bo + 11.2 + 0.18));
        const sgz = sm.z + sm.rz * (side * (bo + 11.2 + 0.18));
        sg2.rotateY(yaw + (faceZ > 0 ? 0 : Math.PI));
        sg2.translate(sgx, ground + 4.05, sgz);
        signParts.push(sg2);
        // ledges / floor bands on every floor so the storeys read from the chase camera
        for (let f = 1; f < floors; f++) {
          concreteParts[sec].push(boxAt(w + 0.34, 0.16, d + 0.34, x, ground + baseH + f * 3.2, z, yaw));
          // Balconies on the street face: concrete slab, metal rails and brackets on some bays
          if (rng() < 0.55 && f >= 2) {
            const balN = rng() < 0.4 ? 2 : 1;
            for (let b = 0; b < balN; b++) {
              const lz = (b === 0 ? -1 : 1) * (w * 0.22) + (rng() - 0.5) * 1.2;
              const bl = 2.5 + rng() * 1.0;
              const by = ground + baseH + (f - 1) * 3.2 + 0.55;
              const bx = sm.x + sm.rx * (side * (bo + 11.2 - 0.55)) + sm.tx * lz;
              const bz = sm.z + sm.rz * (side * (bo + 11.2 - 0.55)) + sm.tz * lz;
              concreteParts[sec].push(boxAt(bl, 0.14, 1.05, bx, by, bz, yaw));
              // rail: top bar, mid bar and end posts
              metalParts[sec].push(boxAt(bl, 0.06, 0.05, bx - sm.rx * side * 0.42, by + 1.0, bz - sm.rz * side * 0.42, yaw));
              metalParts[sec].push(boxAt(bl, 0.045, 0.04, bx - sm.rx * side * 0.42, by + 0.55, bz - sm.rz * side * 0.42, yaw));
              for (const e of [-bl * 0.46, 0, bl * 0.46]) {
                metalParts[sec].push(boxAt(0.05, 1.0, 0.05, bx - sm.rx * side * 0.42 + sm.tx * e, by + 0.5, bz - sm.rz * side * 0.42 + sm.tz * e, yaw));
              }
            }
          }
        }
        // Recessed shop door with frame beside the glass
        {
          const dlz = -(w / 2 - 1.0);
          const dx = sm.x + sm.rx * (side * (bo + 11.2 + 0.2)) + sm.tx * dlz;
          const dz = sm.z + sm.rz * (side * (bo + 11.2 + 0.2)) + sm.tz * dlz;
          const dg = boxAt(1.05, 2.2, 0.12, dx, ground + 1.12, dz, yaw);
          metalParts[sec].push(dg);
          concreteParts[sec].push(boxAt(1.35, 0.14, 0.22, dx, ground + 2.3, dz, yaw));
          concreteParts[sec].push(boxAt(0.12, 2.3, 0.22, dx, ground + 1.15, dz, yaw));
        }
        // cornice / roof slab
        const top = ground + baseH + h;
        concreteParts[sec].push(boxAt(w + 0.5, 0.32, d + 0.5, x, top + 0.16, z, yaw));
        roofParts[sec].push(boxAt(w - 0.6, 0.14, d - 0.6, x, top + 0.36, z, yaw));
        // roof plant: AC boxes, water tank and an antenna on some roofs
        const plantN = 1 + Math.floor(rng() * 3);
        for (let k = 0; k < plantN; k++) {
          const lx = (rng() - 0.5) * (w - 3);
          const lz = (rng() - 0.5) * (d - 3);
          const c = Math.cos(yaw);
          const sn = Math.sin(yaw);
          const px = x + lx * c + lz * sn;
          const pz = z - lx * sn + lz * c;
          roofParts[sec].push(boxAt(1.2 + rng() * 1.4, 0.7 + rng() * 0.8, 1.0 + rng() * 1.2, px, top + 0.9, pz, yaw));
        }
        if (rng() < 0.45) {
          const tank = new THREE.CylinderGeometry(0.9, 0.9, 1.9, 8);
          tank.translate(x + (rng() - 0.5) * 2, top + 1.3, z + (rng() - 0.5) * 2);
          metalParts[sec].push(tank);
        }
        if (tower) {
          metalParts[sec].push(boxAt(0.14, 7 + rng() * 5, 0.14, x, top + 5.5, z, 0));
          concreteParts[sec].push(boxAt(w * 0.5, 1.8, d * 0.5, x, top + 1.25, z, yaw));
          this.counts.towers++;
        }
        this.counts.buildings++;
        bi++;
      }
      s += 17 + rng() * 9;
    }
    for (let i = 0; i < facadeParts.length; i++) {
      const g = merge(facadeParts[i]);
      if (g) {
        g.computeBoundingSphere();
        const m = new THREE.Mesh(g, this.facades[i].mat);
        m.name = 'urbanBuildings' + i;
        m.castShadow = true;
        m.receiveShadow = true;
        this.group.add(m);
        this.disposables.push(g);
      }
    }
    addMerged(shopParts, this.shopMat, 'urbanShopfronts');
    addMerged(awningParts, awningMat, 'urbanAwnings');
    addMerged(signParts, signAtlasMat, 'urbanShopSigns');

    // ------------------------------------------------------------------ instanced helpers
    const addInst = (geo: THREE.BufferGeometry, mat: THREE.Material, items: Item[], name: string, cast = false): THREE.InstancedMesh | null => {
      if (!items.length) { geo.dispose(); return null; }
      const mesh = new THREE.InstancedMesh(geo, mat, items.length);
      const dummy = new THREE.Object3D();
      items.forEach((it, i) => {
        dummy.position.set(it.x, it.y, it.z);
        dummy.rotation.set(0, it.yaw, 0);
        dummy.scale.set(it.sx, it.sy, it.sz);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        if (it.color) mesh.setColorAt(i, it.color);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.castShadow = cast;
      mesh.receiveShadow = false;
      mesh.name = name;
      mesh.computeBoundingSphere();
      mesh.frustumCulled = true;
      this.group.add(mesh);
      this.disposables.push(mesh, geo);
      return mesh;
    };
    // Bake an instanced set into one static geometry so sets that share a material can be merged
    const bakeInst = (geo: THREE.BufferGeometry, items: Item[]): THREE.BufferGeometry | null => {
      if (!items.length) return null;
      const dummy = new THREE.Object3D();
      const parts: THREE.BufferGeometry[] = [];
      for (const it of items) {
        dummy.position.set(it.x, it.y, it.z);
        dummy.rotation.set(0, it.yaw, 0);
        dummy.scale.set(it.sx, it.sy, it.sz);
        dummy.updateMatrix();
        const g = geo.clone();
        g.applyMatrix4(dummy.matrix);
        parts.push(g);
      }
      const merged = mergeGeometries(parts, false);
      for (const g of parts) g.dispose();
      return merged;
    };

    // ------------------------------------------------------------------ parking bays paint
    const bayLineGeoParts: THREE.BufferGeometry[][] = Array.from({ length: SEC }, () => []);
    const bayStep = 5.6;
    for (let d = 0; d < sLen; d += bayStep) {
      const i = Math.round((d / sp) % N) % N;
      const sm = t.samples[i];
      const yaw = Math.atan2(-sm.tz, sm.tx);
      for (const side of [1, -1]) {
        const lat = side * (bayIn + 0.3);
        const x = sm.x + sm.rx * lat;
        const z = sm.z + sm.rz * lat;
        bayLineGeoParts[secOf(d)].push(boxAt(0.12, 0.012, bayOut - bayIn - 0.2, x, sm.y + 0.02, z, yaw));
      }
    }
    addMergedSectors(bayLineGeoParts, paintMat, 'urbanRoadPaint');
    this.counts.bays = Math.floor(sLen / bayStep) * 2;

    // ------------------------------------------------------------------ road paint: crosswalks, stop lines, manholes, drains
    const darkRoadParts: THREE.BufferGeometry[][] = Array.from({ length: SEC }, () => []);
    const crossFracs = [0.06, 0.22, 0.41, 0.61, 0.79, 0.93];
    for (const fr of crossFracs) {
      const i = Math.round(fr * N) % N;
      const sec = secOf(fr * sLen);
      const sm = t.samples[i];
      const yaw = Math.atan2(-sm.tz, sm.tx);
      const stripes = 9;
      const roadW = (t.halfWidth - 0.4) * 2;
      for (let k = 0; k < stripes; k++) {
        const lat = -t.halfWidth + 0.6 + (k + 0.5) * ((roadW - 0.4) / stripes);
        const x = sm.x + sm.rx * lat;
        const z = sm.z + sm.rz * lat;
        bayLineGeoParts[sec].push(boxAt(0.42, 0.014, 3.2, x, sm.y + lat * sm.bank + 0.03, z, yaw));
      }
      // stop line on the approach side
      const slLat = t.halfWidth * 0.5;
      const slx = sm.x + sm.rx * slLat + sm.tx * 2.6;
      const slz = sm.z + sm.rz * slLat + sm.tz * 2.6;
      bayLineGeoParts[sec].push(boxAt(t.halfWidth - 0.2, 0.014, 0.42, slx, sm.y + 0.03, slz, yaw));
    }
    // centre broken lane line + kerb-side gutter drains and manholes
    for (let d = 0; d < sLen; d += 26) {
      const i = Math.round((d / sp) % N) % N;
      const sm = t.samples[i];
      const yaw = Math.atan2(-sm.tz, sm.tx);
      for (const side of [1, -1]) {
        const lat = side * (t.halfWidth + 0.62);
        const x = sm.x + sm.rx * lat;
        const z = sm.z + sm.rz * lat;
        darkRoadParts[secOf(d)].push(boxAt(0.34, 0.016, 0.9, x, sm.y + lat * sm.bank + 0.028, z, yaw));
      }
    }
    for (let d = 14; d < sLen; d += 44) {
      const i = Math.round((d / sp) % N) % N;
      const sm = t.samples[i];
      const lat = (rng() < 0.5 ? -1 : 1) * (1.2 + rng() * (t.halfWidth - 2.4));
      const g = new THREE.CylinderGeometry(0.42, 0.42, 0.016, 12);
      g.translate(sm.x + sm.rx * lat, sm.y + lat * sm.bank + 0.028, sm.z + sm.rz * lat);
      darkRoadParts[secOf(d)].push(g);
    }


    // ------------------------------------------------------------------ lamp posts with pools of light
    const lampGeo = (() => {
      const pole = new THREE.CylinderGeometry(0.08, 0.13, 7.4, 6);
      pole.translate(0, 3.7, 0);
      const arm = new THREE.BoxGeometry(1.9, 0.09, 0.09);
      arm.translate(0.85, 7.32, 0);
      const m = mergeGeometries([pole, arm], false);
      pole.dispose();
      arm.dispose();
      return m!;
    })();
    const bulbGeo = new THREE.BoxGeometry(0.8, 0.12, 0.3);
    const secItems = (): Item[][] => Array.from({ length: SEC }, () => []);
    const poles: Item[][] = secItems();
    const bulbs: Item[][] = secItems();
    const pools: Item[][] = secItems();
    const poolGeo = new THREE.CircleGeometry(5.2, 16);
    poolGeo.rotateX(-Math.PI / 2);
    for (let d = 14; d < sLen; d += 30) {
      for (const side of [1, -1]) {
        const i = Math.round((d / sp) % N) % N;
        const sm = t.samples[i];
        const lat = side * (bo + 1.45);
        const x = sm.x + sm.rx * lat;
        const z = sm.z + sm.rz * lat;
        const y = sm.y + lat * sm.bank + 0.16;
        const yaw = Math.atan2(-sm.rz, sm.rx) + (side > 0 ? Math.PI : 0);
        const sec = secOf(d);
        poles[sec].push({ x, y, z, yaw, sx: 1, sy: 1, sz: 1 });
        const bx = x - sm.rx * side * 1.55;
        const bz = z - sm.rz * side * 1.55;
        bulbs[sec].push({ x: bx, y: y + 7.3, z: bz, yaw, sx: 1, sy: 1, sz: 1 });
        pools[sec].push({ x: bx, y: y + 0.03, z: bz, yaw, sx: 1, sy: 1, sz: 1 });
        this.counts.lamps++;
      }
    }
    for (let k = 0; k < SEC; k++) {
      const g = bakeInst(lampGeo, poles[k]);
      if (g) metalParts[k].push(g);
      addInst(bulbGeo, this.lampBulb, bulbs[k], 'urbanLampBulbs' + k);
      const poolMesh = addInst(poolGeo, this.lampPool, pools[k], 'urbanLampPools' + k);
      if (poolMesh) poolMesh.visible = false;
    }
    lampGeo.dispose();
    bulbGeo.dispose();
    poolGeo.dispose();

    // ------------------------------------------------------------------ pedestrian barrier rails along the kerb
    const postGeo = new THREE.BoxGeometry(0.07, 1.0, 0.07);
    postGeo.translate(0, 0.5, 0);
    const railGeo = (() => {
      const a = new THREE.BoxGeometry(3.2, 0.06, 0.06);
      const b = new THREE.BoxGeometry(3.2, 0.06, 0.06);
      a.translate(0, 0.86, 0);
      b.translate(0, 0.48, 0);
      const m = mergeGeometries([a, b], false);
      a.dispose();
      b.dispose();
      return m!;
    })();
    const railPosts: Item[][] = secItems();
    const railBars: Item[][] = secItems();
    for (let d = 6; d < sLen - 6; d += 3.2) {
      // gaps at crosswalks
      let near = false;
      for (const fr of crossFracs) if (Math.abs(d - fr * sLen) < 4) near = true;
      if (near) continue;
      for (const side of [1, -1]) {
        const i = Math.round((d / sp) % N) % N;
        const sm = t.samples[i];
        const lat = side * (bo + 1.18);
        const x = sm.x + sm.rx * lat;
        const z = sm.z + sm.rz * lat;
        const y = sm.y + lat * sm.bank + 0.16;
        const yaw = Math.atan2(-sm.tz, sm.tx);
        const sec = secOf(d);
        railBars[sec].push({ x, y, z, yaw, sx: 1, sy: 1, sz: 1 });
        if (Math.round(d / 3.2) % 2 === 0) railPosts[sec].push({ x, y, z, yaw, sx: 1, sy: 1, sz: 1 });
      }
    }
    for (let k = 0; k < SEC; k++) {
      const p = bakeInst(postGeo, railPosts[k]);
      const r = bakeInst(railGeo, railBars[k]);
      if (p) metalParts[k].push(p);
      if (r) metalParts[k].push(r);
    }
    postGeo.dispose();
    railGeo.dispose();

    // ------------------------------------------------------------------ street trees in planters on the pavement
    // Street trees: branching trunk with alpha-tested leaf clusters; low shrubs in the planters
    const oak = makeOakGeometries();
    const trunkGeo = oak.trunk;
    const crownGeo = oak.crown;
    const barkMat = makeBarkMaterial(81);
    const leafMat = makeFoliageMaterial('leaf', 0x9cb894);
    const planterGeo = new THREE.BoxGeometry(1.5, 0.45, 1.5);
    planterGeo.translate(0, 0.225, 0);
    const shrubGeo = makeBushGeometry();
    shrubGeo.scale(0.75, 0.75, 0.75);
    this.disposables.push(barkMat, leafMat);
    const trunks: Item[][] = secItems();
    const crowns: Item[][] = secItems();
    const planters: Item[][] = secItems();
    const shrubs: Item[][] = secItems();
    for (let d = 24; d < sLen - 10; d += 21) {
      const side = Math.round(d / 21) % 2 === 0 ? 1 : -1;
      const i = Math.round((d / sp) % N) % N;
      const sm = t.samples[i];
      const lat = side * (bo + 5.3);
      const x = sm.x + sm.rx * lat;
      const z = sm.z + sm.rz * lat;
      const y = sm.y + lat * sm.bank + 0.16;
      const sc = 0.85 + rng() * 0.35;
      const sec = secOf(d);
      trunks[sec].push({ x, y: y + 0.35, z, yaw: rng() * 6, sx: sc * 0.8, sy: sc * 0.72, sz: sc * 0.8 });
      crowns[sec].push({ x, y: y + 0.35, z, yaw: rng() * 6, sx: sc * 0.8, sy: sc * 0.72, sz: sc * 0.8 });
      planters[sec].push({ x, y, z, yaw: Math.atan2(-sm.tz, sm.tx), sx: 1, sy: 1, sz: 1 });
      shrubs[sec].push({ x, y, z, yaw: rng() * 6, sx: 0.9, sy: 0.7, sz: 0.9 });
      this.counts.trees++;
    }
    // extra shrubs in planters along the building edge
    for (let d = 33; d < sLen - 10; d += 37) {
      const side = Math.round(d / 37) % 2 === 0 ? -1 : 1;
      const i = Math.round((d / sp) % N) % N;
      const sm = t.samples[i];
      const lat = side * (bo + 5.9);
      const x = sm.x + sm.rx * lat;
      const z = sm.z + sm.rz * lat;
      const y = sm.y + lat * sm.bank + 0.16;
      const sec = secOf(d);
      planters[sec].push({ x, y, z, yaw: Math.atan2(-sm.tz, sm.tx), sx: 0.9, sy: 0.9, sz: 0.9 });
      shrubs[sec].push({ x, y, z, yaw: rng() * 6, sx: 1.1, sy: 0.9, sz: 1.1 });
    }
    for (let k = 0; k < SEC; k++) {
      const tG = bakeInst(trunkGeo, trunks[k]);
      if (tG) addMerged([tG], barkMat, 'urbanTreeTrunks' + k, true);
      const lf = bakeInst(crownGeo, crowns[k]);
      const sh = bakeInst(shrubGeo, shrubs[k]);
      const leafParts = [lf, sh].filter(Boolean) as THREE.BufferGeometry[];
      if (leafParts.length) addMerged(leafParts, leafMat, 'urbanFoliage' + k, true);
      const pl = bakeInst(planterGeo, planters[k]);
      if (pl) concreteParts[k].push(pl);
    }
    trunkGeo.dispose();
    crownGeo.dispose();
    shrubGeo.dispose();
    planterGeo.dispose();

    // ------------------------------------------------------------------ traffic lights
    const tlPoleGeo = new THREE.CylinderGeometry(0.08, 0.1, 5.0, 6);
    tlPoleGeo.translate(0, 2.5, 0);
    const tlArmGeo = new THREE.BoxGeometry(3.4, 0.1, 0.1);
    tlArmGeo.translate(1.6, 4.8, 0);
    const tlHeadGeo = new THREE.BoxGeometry(0.36, 1.05, 0.3);
    const tlLensGeo = new THREE.CircleGeometry(0.12, 10);
    const tlPoles: Item[][] = secItems();
    const tlArms: Item[][] = secItems();
    const tlHeads: Item[] = [];
    const tlLens: Array<{ x: number; y: number; z: number; yaw: number; kind: 'red' | 'amber' | 'green' }> = [];
    const tlPositions = [0.105, 0.36, 0.53, 0.69, 0.86];
    tlPositions.forEach((fr, k) => {
      const i = Math.round(fr * N) % N;
      const sm = t.samples[i];
      const side = k % 2 === 0 ? 1 : -1;
      const lat = side * (bo + 1.35);
      const x = sm.x + sm.rx * lat;
      const z = sm.z + sm.rz * lat;
      const y = sm.y + lat * sm.bank + 0.16;
      const yaw = Math.atan2(-sm.rz, sm.rx) + (side > 0 ? Math.PI : 0);
      tlPoles[secOf(fr * sLen)].push({ x, y, z, yaw, sx: 1, sy: 1, sz: 1 });
      tlArms[secOf(fr * sLen)].push({ x, y, z, yaw, sx: 1, sy: 1, sz: 1 });
      const hx = x - sm.rx * side * 2.9;
      const hz = z - sm.rz * side * 2.9;
      tlHeads.push({ x: hx, y: y + 4.35, z: hz, yaw: yaw + Math.PI / 2, sx: 1, sy: 1, sz: 1 });
      const on = k % 3; // 0 red, 1 amber, 2 green per light
      (['red', 'amber', 'green'] as const).forEach((kind, j) => {
        tlLens.push({ x: hx + sm.tx * 0.16, y: y + 4.7 - j * 0.34, z: hz + sm.tz * 0.16, yaw: Math.atan2(sm.tx, sm.tz), kind });
      });
      void on;
    });
    for (let k = 0; k < SEC; k++) {
      const tp = bakeInst(tlPoleGeo, tlPoles[k]);
      const ta = bakeInst(tlArmGeo, tlArms[k]);
      if (tp) metalParts[k].push(tp);
      if (ta) metalParts[k].push(ta);
    }
    tlPoleGeo.dispose();
    tlArmGeo.dispose();
    const th = bakeInst(tlHeadGeo, tlHeads);
    if (th) darkRoadParts[secOf(0.105 * sLen)].push(th);
    tlHeadGeo.dispose();
    addMergedSectors(concreteParts, concreteMat, 'urbanConcrete', true);
    addMergedSectors(roofParts, roofMat, 'urbanRoofPlant', true);
    addMergedSectors(metalParts, metalMat, 'urbanMetal', true);
    addMergedSectors(darkRoadParts, darkMat, 'urbanDrainsManholes');
    tlLensGeo.dispose();
    // small emissive globes (one material per colour, three instanced draws)
    const lensMats: Record<string, THREE.MeshBasicMaterial> = {
      red: new THREE.MeshBasicMaterial({ color: 0xff3b30 }),
      amber: new THREE.MeshBasicMaterial({ color: 0xffb020 }),
      green: new THREE.MeshBasicMaterial({ color: 0x39e06a }),
    };
    this.disposables.push(lensMats.red, lensMats.amber, lensMats.green);
    // only the active globe of each light is lit; the others are drawn in their dark tone (single
    // mesh each keeps this cheap and readable at distance)
    for (const kind of ['red', 'amber', 'green'] as const) {
      const items = tlLens.filter((_, i) => i % 3 === (kind === 'red' ? 0 : kind === 'amber' ? 1 : 2)).map((l) => ({ x: l.x, y: l.y, z: l.z, yaw: l.yaw, sx: 1, sy: 1, sz: 1 }));
      addInst(new THREE.CircleGeometry(0.1, 10), lensMats[kind], items, 'urbanTL' + kind);
    }

    // ------------------------------------------------------------------ bus stops
    const shelterFrame: THREE.BufferGeometry[] = [];
    const shelterGlass: THREE.BufferGeometry[] = [];
    let busCount = 0;
    for (const fr of [0.14, 0.48, 0.83]) {
      const i = Math.round(fr * N) % N;
      const sm = t.samples[i];
      const side = busCount % 2 === 0 ? 1 : -1;
      const lat = side * (bo + 3.1);
      const x = sm.x + sm.rx * lat;
      const z = sm.z + sm.rz * lat;
      const y = sm.y + lat * sm.bank + 0.16;
      const yaw = Math.atan2(-sm.tz, sm.tx);
      // roof, two posts, back glass, bench
      const roof = new THREE.BoxGeometry(5.0, 0.12, 2.0);
      roof.rotateY(yaw);
      roof.translate(x, y + 2.5, z);
      shelterFrame.push(roof);
      for (const dx of [-2.2, 2.2]) {
        const ox = Math.cos(yaw) * dx;
        const oz = -Math.sin(yaw) * dx;
        shelterFrame.push(boxAt(0.12, 2.5, 0.12, x + ox, y + 1.25, z + oz, yaw));
        const bx = x + ox - sm.rx * side * 0.85;
        const bz = z + oz - sm.rz * side * 0.85;
        shelterFrame.push(boxAt(0.12, 2.5, 0.12, bx, y + 1.25, bz, yaw));
      }
      const back = new THREE.PlaneGeometry(4.6, 1.9);
      back.rotateY(yaw + (side > 0 ? 0 : Math.PI));
      back.translate(x - sm.rx * side * 0.85, y + 1.35, z - sm.rz * side * 0.85);
      shelterGlass.push(back);
      shelterFrame.push(boxAt(3.0, 0.1, 0.45, x - sm.rx * side * 0.55, y + 0.55, z - sm.rz * side * 0.55, yaw));
      // bus stop flag pole with readable sign
      const poleX = x + sm.tx * 3.2;
      const poleZ = z + sm.tz * 3.2;
      shelterFrame.push(boxAt(0.08, 2.9, 0.08, poleX, y + 1.45, poleZ, yaw));
      const flagG = new THREE.PlaneGeometry(0.9, 0.9);
      flagG.rotateY(yaw + Math.PI / 2);
      flagG.translate(poleX, y + 2.55, poleZ);
      const flagMat = new THREE.MeshBasicMaterial({
        map: canvasTex(128, 128, (ctx, w, h) => {
          ctx.fillStyle = '#1d4f9c';
          ctx.fillRect(0, 0, w, h);
          ctx.fillStyle = '#fff';
          ctx.fillRect(16, 22, 96, 58);
          ctx.fillStyle = '#1d4f9c';
          ctx.font = 'bold 40px Arial, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('BUS', w / 2, 52);
          ctx.fillStyle = '#fff';
          ctx.font = 'bold 20px Arial, sans-serif';
          ctx.fillText('STOP', w / 2, 102);
        }),
        side: THREE.DoubleSide,
      });
      const flag = new THREE.Mesh(flagG, flagMat);
      this.group.add(flag);
      this.disposables.push(flagG, flagMat, flagMat.map as THREE.Texture);
      busCount++;
    }
    addMerged(shelterFrame, metalMat, 'urbanBusShelters', true);
    addMerged(shelterGlass, glassMat, 'urbanBusGlass');

    // ------------------------------------------------------------------ roadworks (in the parking bays, off the road)
    const coneGeo = new THREE.ConeGeometry(0.2, 0.62, 8);
    coneGeo.translate(0, 0.31, 0);
    const coneMat = new THREE.MeshStandardMaterial({ color: 0xff6a1a, roughness: 0.7 });
    const boardGeo = new THREE.BoxGeometry(1.5, 0.34, 0.08);
    const boardMat = new THREE.MeshStandardMaterial({
      map: canvasTex(128, 32, (ctx, w, h) => {
        for (let i = 0; i < 8; i++) {
          ctx.fillStyle = i % 2 === 0 ? '#ff7a1a' : '#f4f4ee';
          ctx.beginPath();
          ctx.moveTo((i * w) / 8, 0);
          ctx.lineTo(((i + 1) * w) / 8, 0);
          ctx.lineTo(((i + 0.5) * w) / 8 + 12, h);
          ctx.lineTo(((i - 0.5) * w) / 8 + 12, h);
          ctx.closePath();
          ctx.fill();
        }
      }),
      roughness: 0.8,
    });
    this.disposables.push(coneMat, boardMat);
    const cones: Item[] = [];
    const boards: Item[] = [];
    const spoilGeo = new THREE.ConeGeometry(1.1, 0.8, 7);
    const spoilItems: Item[] = [];
    const spoilMat = new THREE.MeshStandardMaterial({ color: 0x9a8a70, roughness: 1 });
    this.disposables.push(spoilMat);
    for (const fr of [0.3, 0.56, 0.9]) {
      for (const side of [1, -1]) {
        if (fr === 0.56 && side < 0) continue;
        const i = Math.round(fr * N) % N;
        const sm = t.samples[i];
        const lat = side * (bo + 8.3);
        const x = sm.x + sm.rx * lat;
        const z = sm.z + sm.rz * lat;
        const y = sm.y + lat * sm.bank + 0.01;
        const yaw = Math.atan2(-sm.tz, sm.tx);
        for (let k = 0; k < 4; k++) {
          const off = -3 + k * 2;
          cones.push({ x: x + sm.tx * off, y, z: z + sm.tz * off, yaw: 0, sx: 1, sy: 1, sz: 1 });
        }
        boards.push({ x: x + sm.tx * 3.8, y: y + 0.5, z: z + sm.tz * 3.8, yaw: yaw, sx: 1, sy: 1, sz: 1 });
        boards.push({ x: x - sm.tx * 3.8, y: y + 0.5, z: z - sm.tz * 3.8, yaw: yaw, sx: 1, sy: 1, sz: 1 });
        spoilItems.push({ x, y: y + 0.35, z, yaw: 0, sx: 1, sy: 1, sz: 1.6 });
      }
    }
    addInst(coneGeo, coneMat, cones, 'urbanCones');
    addInst(boardGeo, boardMat, boards, 'urbanWorkBoards');
    addInst(spoilGeo, spoilMat, spoilItems, 'urbanSpoil');

    // ------------------------------------------------------------------ billboards
    const billboardDefs: Array<{ text: string; sub: string; bg: string; fg: string; fr: number; side: number }> = [
      { text: 'VELOCITY', sub: 'NIGHT SERIES', bg: '#0b0e13', fg: '#d8ff3c', fr: 0.18, side: 1 },
      { text: 'DOWNTOWN', sub: 'CITY CENTRE 2 km', bg: '#12305c', fg: '#f4f7ff', fr: 0.44, side: -1 },
      { text: 'NIGHT GP', sub: 'URBAN CIRCUIT', bg: '#3a0d1d', fg: '#ffd24a', fr: 0.72, side: 1 },
    ];
    const bbFrame: THREE.BufferGeometry[] = [];
    for (const bd of billboardDefs) {
      const tex = canvasTex(512, 256, (ctx, w, h) => {
        ctx.fillStyle = bd.bg;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = bd.fg;
        ctx.fillRect(0, h - 14, w, 14);
        ctx.font = 'bold 92px Arial, Helvetica, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(bd.text, w / 2, h / 2 - 20);
        ctx.font = 'bold 34px Arial, Helvetica, sans-serif';
        ctx.fillText(bd.sub, w / 2, h / 2 + 62);
      });
      const mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide });
      this.neonMats.push(mat);
      this.disposables.push(mat, tex);
      const i = Math.round(bd.fr * N) % N;
      const sm = t.samples[i];
      const lat = bd.side * (bo + 12.4);
      const x = sm.x + sm.rx * lat;
      const z = sm.z + sm.rz * lat;
      const y = sm.y + 15.5;
      const yaw = Math.atan2(-sm.tz, sm.tx);
      const geo = new THREE.PlaneGeometry(11, 5.5);
      geo.rotateY(yaw + Math.PI / 2);
      geo.translate(x, y, z);
      const mesh = new THREE.Mesh(geo, mat);
      this.group.add(mesh);
      this.disposables.push(geo);
      // support posts down to the ground
      bbFrame.push(boxAt(0.22, 9, 0.22, x - sm.tx * 3, sm.y + 5, z - sm.tz * 3, yaw));
      bbFrame.push(boxAt(0.22, 9, 0.22, x + sm.tx * 3, sm.y + 5, z + sm.tz * 3, yaw));
    }
    addMerged(bbFrame, metalMat, 'urbanBillboardPosts', true);

    // ------------------------------------------------------------------ pedestrian overpass
    {
      const i = Math.round(0.5 * N) % N;
      const sm = t.samples[i];
      const yaw = Math.atan2(-sm.tz, sm.tx);
      const deckY = sm.y + 5.9;
      const span = (bo + 3.4) * 2;
      const deck = new THREE.BoxGeometry(4.2, 0.4, span);
      deck.rotateY(yaw);
      deck.translate(sm.x, deckY, sm.z);
      const railParts: THREE.BufferGeometry[] = [deck];
      for (const sgn of [-1, 1]) {
        const rail = new THREE.BoxGeometry(0.12, 1.05, span);
        rail.rotateY(yaw);
        rail.translate(sm.x + sm.tx * sgn * 2.05, deckY + 0.72, sm.z + sm.tz * sgn * 2.05);
        railParts.push(rail);
      }
      for (const side of [1, -1]) {
        const lx = sm.x + sm.rx * side * (bo + 2.4);
        const lz = sm.z + sm.rz * side * (bo + 2.4);
        railParts.push(boxAt(2.2, 5.9, 2.2, lx, sm.y + 2.95, lz, yaw));
        // stair flight descending along the sidewalk
        const stair = new THREE.BoxGeometry(2.0, 0.3, 4.6);
        stair.rotateX(0.62);
        stair.rotateY(yaw);
        stair.translate(lx + sm.tx * 3.4, sm.y + 2.4, lz + sm.tz * 3.4);
        railParts.push(stair);
      }
      addMerged(railParts, concreteMat, 'urbanFootbridge', true);
    }

    // ------------------------------------------------------------------ distant city skyline ring
    const skyMat = new THREE.MeshStandardMaterial({ color: 0x232833, roughness: 1 });
    const skyGeo = new THREE.BoxGeometry(1, 1, 1);
    skyGeo.translate(0, 0.5, 0);
    this.disposables.push(skyMat);
    const skyItems: Item[] = [];
    let cx = 0;
    let cz = 0;
    for (const sm of t.samples) { cx += sm.x; cz += sm.z; }
    cx /= N;
    cz /= N;
    for (let k = 0; k < 90; k++) {
      const ang = (k / 90) * Math.PI * 2 + rng() * 0.05;
      const rad = 360 + rng() * 280;
      const w = 24 + rng() * 38;
      const h = 34 + rng() * 95;
      skyItems.push({
        x: cx + Math.cos(ang) * rad,
        y: -4,
        z: cz + Math.sin(ang) * rad,
        yaw: ang,
        sx: w, sy: h, sz: w * (0.8 + rng() * 0.6),
        color: new THREE.Color().setHSL(0.6, 0.12, 0.14 + rng() * 0.1),
      });
    }
    addInst(skyGeo, skyMat, skyItems, 'urbanSkyline');
  }

  /** 0..1 night: windows, shop interiors, lamps, light pools, neon and traffic lights. */
  setNight(level: number): void {
    const k = Math.max(0, Math.min(1, level));
    for (const f of this.facades) f.mat.emissiveIntensity = 0.72 + 1.05 * k;
    this.shopMat.emissiveIntensity = 0.32 + 1.55 * k;
    this.lampBulb.color.setHex(0x6f6a5c).lerp(_lampOn, k);
    this.lampPool.opacity = 0.2 * k;
    this.lampPool.visible = k > 0.04;
    for (const m of this.signMats) m.color.setScalar(0.62 + 0.38 * k);
    for (const m of this.neonMats) m.color.setScalar(0.4 + 0.6 * k);
  }

  stats() {
    return { ...this.counts };
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
  }
}

const _lampOn = new THREE.Color(0xfff0c4);
