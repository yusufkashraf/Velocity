import * as THREE from 'three';
import { makeAsphaltTexture } from '../fx/Textures';
import RAPIER from '@dimforge/rapier3d';
import { SURFACES, type SurfaceDef } from '../engine/Surface';
import {
  EndlessPlan,
  getEndlessDef,
  type EndlessModeDef,
  type EndlessSample,
  type RoadFeature,
} from './endlessModes';

export type { EndlessSample };

interface RibbonArrays {
  positions: number[];
  uvs: number[];
  indices: number[];
}

interface InstanceItem {
  x: number;
  y: number;
  z: number;
  yaw: number;
  sx: number;
  sy: number;
  sz: number;
  color?: THREE.Color;
}

interface Chunk {
  k: number;
  group: THREE.Group;
  body: RAPIER.RigidBody;
  colliders: number[];
  geometries: THREE.BufferGeometry[];
  instanced: THREE.InstancedMesh[];
  meshes: THREE.Mesh[];
}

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

function makeTexture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

const smooth = (t: number): number => t * t * (3 - 2 * t);
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);

function hash2(ix: number, iz: number): number {
  let h = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function vnoise(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = smooth(x - ix);
  const fz = smooth(z - iz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
}

const hex = (c: number): string => '#' + c.toString(16).padStart(6, '0');

/**
 * Infinite generated road for the endless modes.
 *
 * The road plan (straights, curves, hairpins...) is generated feature by feature and sampled
 * into a growing list of centreline samples. Geometry, scenery and physics colliders are built
 * in fixed chunks ahead of the car and unloaded behind it. Chunks share the boundary sample
 * row, so the road, lines, barriers and terrain join without a seam, and every chunk reuses the
 * same materials, textures and prototype geometries.
 */
export class EndlessRoad {
  readonly def: EndlessModeDef;
  readonly id: string;
  readonly name: string;
  readonly plan: EndlessPlan;
  readonly samples: EndlessSample[] = [];
  readonly group = new THREE.Group();
  readonly halfWidth: number;
  readonly roadEdge: number;
  readonly barrierOffset: number;
  readonly barrierThickness: number;
  readonly barrierHeight: number;
  readonly spacing: number;
  /** Sample index and distance where the car starts (a little way in from the first chunk edge) */
  readonly startIdx: number;
  readonly startS: number;
  readonly chunks = new Map<number, Chunk>();
  readonly surfaceMap = new Map<number, SurfaceDef>();

  /** Stats for tests and the debug API */
  chunksBuilt = 0;
  chunksUnloaded = 0;
  lastBuildMs = 0;
  maxBuildMs = 0;
  lastUpdateMs = 0;

  private readonly disposables: Array<{ dispose(): void }> = [];
  private readonly world: RAPIER.World;

  // Sampling state
  private curX = 0;
  private curY = 0;
  private curZ = 0;
  private curH = 0;
  private curGrade = 0;

  // Shared materials / textures / prototypes
  private asphaltMat!: THREE.MeshStandardMaterial;
  private lineMat!: THREE.MeshStandardMaterial;
  private centreMat!: THREE.MeshStandardMaterial;
  private shoulderMat!: THREE.MeshStandardMaterial;
  private barrierMat!: THREE.MeshStandardMaterial;
  private terrainMat!: THREE.MeshStandardMaterial;
  private concreteMat!: THREE.MeshStandardMaterial;
  private poleMat!: THREE.MeshStandardMaterial;
  private bulbMat!: THREE.MeshBasicMaterial;
  private bushMat!: THREE.MeshStandardMaterial;
  private rockMat!: THREE.MeshStandardMaterial;
  private trunkMat!: THREE.MeshStandardMaterial;
  private crownMat!: THREE.MeshStandardMaterial;
  private peakRockMat!: THREE.MeshStandardMaterial;
  private peakSnowMat!: THREE.MeshStandardMaterial;
  private barnMat!: THREE.MeshStandardMaterial;
  private barnRoofMat!: THREE.MeshStandardMaterial;
  private hillMat!: THREE.MeshStandardMaterial;
  private signMats: THREE.MeshStandardMaterial[] = [];
  private signPostMat!: THREE.MeshStandardMaterial;
  private waterMat: THREE.MeshStandardMaterial | null = null;

  private poleGeo!: THREE.BufferGeometry;
  private armGeo!: THREE.BufferGeometry;
  private bulbGeo!: THREE.BufferGeometry;
  private bushGeo!: THREE.BufferGeometry;
  private rockGeo!: THREE.BufferGeometry;
  private pineTrunkGeo!: THREE.BufferGeometry;
  private pineCrownGeo!: THREE.BufferGeometry;
  private peakGeo!: THREE.BufferGeometry;
  private treeTrunkGeo!: THREE.BufferGeometry;
  private treeCrownGeo!: THREE.BufferGeometry;
  private barnBodyGeo!: THREE.BufferGeometry;
  private barnRoofGeo!: THREE.BufferGeometry;
  private hillGeo!: THREE.BufferGeometry;
  private signGeo!: THREE.BufferGeometry;
  private signPostGeo!: THREE.BufferGeometry;
  private stripGeo!: THREE.BufferGeometry;
  private stripMat!: THREE.MeshBasicMaterial;

  private waterMesh: THREE.Mesh | null = null;
  private readonly wetMats: Array<{ mat: THREE.MeshStandardMaterial; rough: number; color: THREE.Color }> = [];
  private wetness = -1;
  private nightLevel = -1;
  private readonly _lampOn = new THREE.Color(0xfff0c4);
  private terrainCols: number[] = [];
  private colliderCols: number[] = [];
  private signTexts: string[];

  constructor(world: RAPIER.World, modeId: string) {
    this.world = world;
    this.def = getEndlessDef(modeId);
    this.id = this.def.id;
    this.name = this.def.name;
    this.plan = new EndlessPlan(this.def);
    this.halfWidth = this.def.halfWidth;
    this.roadEdge = this.def.halfWidth + 0.45;
    this.barrierOffset = this.roadEdge + this.def.shoulderWidth;
    this.barrierThickness = this.def.barrierThickness;
    this.barrierHeight = this.def.barrierHeight;
    this.spacing = this.def.spacing;
    this.startIdx = Math.round(25 / this.spacing);
    this.startS = this.startIdx * this.spacing;
    this.signTexts =
      this.def.id === 'scenic'
        ? ['COAST ROAD', 'VIEWPOINT', 'OLD TOWN', 'HARBOUR', 'VALLEY']
        : ['EXIT 12', 'SERVICES 2 km', 'REST AREA 5 km', 'CITY CENTRE', 'JUNCTION 24'];

    // Terrain lateral columns: coarse far columns, denser near the road
    const edge = this.barrierOffset + 0.2;
    const neg = [-140, -105, -78, -56, -38, -25, -15, -9].filter((c) => c < -(edge + 2));
    const pos = [9, 15, 25, 38, 56, 78, 105, 140].filter((c) => c > edge + 2);
    this.terrainCols = [...neg, -(edge + 0.6), -edge, edge, edge + 0.6, ...pos];
    this.colliderCols = [-(edge + 26), -edge - 12, -edge - 4, -edge - 0.6, -edge, edge, edge + 0.6, edge + 4, edge + 12, edge + 26];

    this.buildShared();
    this.ensureSamples(Math.ceil((this.def.aheadChunks + 3) * this.def.chunkSamples) + this.startIdx);
    this.update(this.startS, 999); // initial fill
  }

  // =============================================================================================
  // Shared resources
  // =============================================================================================

  private buildShared(): void {
    const pal = this.def.palette;
    const id = this.def.id;

    // ---- Textures ----
    const asphaltTex = makeAsphaltTexture();
    const dashTex = makeTexture(32, 128, (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = hex(pal.lineColor);
      ctx.fillRect(0, 8, w, h * 0.42);
    });
    const shoulderTex = makeTexture(128, 128, (ctx, w, h) => {
      ctx.fillStyle = '#c8c8c8';
      ctx.fillRect(0, 0, w, h);
      const rng = mulberry32(13);
      for (let i = 0; i < 1400; i++) {
        const g = 150 + Math.floor(rng() * 80);
        ctx.fillStyle = `rgba(${g},${g},${g},0.35)`;
        ctx.fillRect(rng() * w, rng() * h, 2 + rng() * 4, 2 + rng() * 4);
      }
    });
    const barrierTex = makeTexture(128, 64, (ctx, w, h) => {
      ctx.fillStyle = hex(pal.barrierA);
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = hex(pal.barrierB);
      if (id === 'mountain') {
        // Steel guard rail: posts and a darker lower band
        ctx.fillRect(0, h * 0.18, w, h * 0.14);
        ctx.fillRect(0, h * 0.62, w, h * 0.1);
        ctx.fillRect(0, 0, w * 0.12, h);
        ctx.fillRect(w * 0.5, 0, w * 0.12, h);
      } else {
        ctx.fillRect(0, h * 0.3, w, h * 0.28);
      }
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.fillRect(0, h - 9, w, 9);
    });
    const signTextures = this.signTexts.map((text) =>
      makeTexture(512, 256, (ctx, w, h) => {
        ctx.fillStyle = id === 'scenic' ? '#1f3f7a' : '#0f5a36';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#f2f5f2';
        ctx.lineWidth = 10;
        ctx.strokeRect(12, 12, w - 24, h - 24);
        ctx.font = 'bold 74px Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#f2f5f2';
        ctx.fillText(text, w / 2, h / 2 + 4);
      }),
    );
    const chevronTex = makeTexture(256, 256, (ctx, w, h) => {
      ctx.fillStyle = '#f5c518';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#15171a';
      for (let i = 0; i < 3; i++) {
        const x = i * 86 + 14;
        ctx.beginPath();
        ctx.moveTo(x + 22, 20);
        ctx.lineTo(x + 60, 128);
        ctx.lineTo(x + 22, 236);
        ctx.lineTo(x + 48, 236);
        ctx.lineTo(x + 86, 128);
        ctx.lineTo(x + 48, 20);
        ctx.closePath();
        ctx.fill();
      }
    });

    // ---- Materials ----
    this.asphaltMat = new THREE.MeshStandardMaterial({ map: asphaltTex, color: pal.asphaltTint, roughness: 0.92 });
    this.lineMat = new THREE.MeshStandardMaterial({ color: pal.lineColor, roughness: 0.65, side: THREE.DoubleSide });
    this.centreMat = new THREE.MeshStandardMaterial({
      map: dashTex,
      color: 0xffffff,
      roughness: 0.65,
      transparent: true,
      alphaTest: 0.35,
      side: THREE.DoubleSide,
    });
    this.shoulderMat = new THREE.MeshStandardMaterial({ map: shoulderTex, color: pal.runoffColor, roughness: 0.95 });
    this.barrierMat = new THREE.MeshStandardMaterial({ map: barrierTex, roughness: 0.75, metalness: id === 'mountain' ? 0.35 : 0.05, side: THREE.DoubleSide });
    this.terrainMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1.0, metalness: 0.0 });
    this.concreteMat = new THREE.MeshStandardMaterial({ color: id === 'mountain' ? 0x7d8488 : 0x9a9a94, roughness: 0.92, side: THREE.DoubleSide });
    this.poleMat = new THREE.MeshStandardMaterial({ color: 0x4a4f56, roughness: 0.6, metalness: 0.45 });
    this.bulbMat = new THREE.MeshBasicMaterial({ color: 0xfff0c4 });
    this.bushMat = new THREE.MeshStandardMaterial({ color: 0x6f8a3e, roughness: 1, flatShading: true });
    this.rockMat = new THREE.MeshStandardMaterial({ color: id === 'mountain' ? 0x8a9098 : 0x9a8a6a, roughness: 1, flatShading: true });
    this.trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3626, roughness: 0.95 });
    this.crownMat = new THREE.MeshStandardMaterial({ color: id === 'mountain' ? 0x24483a : 0x3d6a2c, roughness: 0.92, flatShading: true });
    this.peakRockMat = new THREE.MeshStandardMaterial({ color: 0x6c7a86, roughness: 1, flatShading: true });
    this.peakSnowMat = new THREE.MeshStandardMaterial({ color: 0xf2f6fb, roughness: 0.9, flatShading: true });
    this.barnMat = new THREE.MeshStandardMaterial({ color: 0xa8442c, roughness: 0.9 });
    this.barnRoofMat = new THREE.MeshStandardMaterial({ color: 0x4a3a30, roughness: 0.9 });
    this.hillMat = new THREE.MeshStandardMaterial({ color: 0x56804a, roughness: 1, flatShading: true });
    this.signPostMat = new THREE.MeshStandardMaterial({ color: 0x7a8088, roughness: 0.6, metalness: 0.4 });
    this.stripMat = new THREE.MeshBasicMaterial({ color: 0xfff2cc });
    this.signMats = signTextures.map((t) => new THREE.MeshStandardMaterial({ map: t, side: THREE.DoubleSide, roughness: 0.7 }));
    this.wetMats.push(
      { mat: this.asphaltMat, rough: 0.92, color: new THREE.Color(pal.asphaltTint) },
      { mat: this.shoulderMat, rough: 0.95, color: new THREE.Color(pal.runoffColor) },
    );

    this.disposables.push(
      asphaltTex,
      dashTex,
      shoulderTex,
      barrierTex,
      ...signTextures,
      chevronTex,
    );
    this.signMats.push(new THREE.MeshStandardMaterial({ map: chevronTex, side: THREE.DoubleSide, roughness: 0.7 }));
    this.disposables.push(
      this.asphaltMat,
      this.lineMat,
      this.centreMat,
      this.shoulderMat,
      this.barrierMat,
      this.terrainMat,
      this.concreteMat,
      this.poleMat,
      this.bulbMat,
      this.bushMat,
      this.rockMat,
      this.trunkMat,
      this.crownMat,
      this.peakRockMat,
      this.peakSnowMat,
      this.barnMat,
      this.barnRoofMat,
      this.hillMat,
      this.signPostMat,
      this.stripMat,
      ...this.signMats,
    );

    // ---- Prototype geometries ----
    this.poleGeo = new THREE.CylinderGeometry(0.08, 0.12, 9.6, 5);
    this.poleGeo.translate(0, 4.8, 0);
    this.armGeo = new THREE.BoxGeometry(3.4, 0.1, 0.1);
    this.armGeo.translate(0, 9.55, 0);
    this.bulbGeo = new THREE.BoxGeometry(0.72, 0.12, 0.3);
    this.bushGeo = new THREE.IcosahedronGeometry(1.4, 0);
    this.rockGeo = new THREE.DodecahedronGeometry(1.2, 0);
    this.pineTrunkGeo = new THREE.CylinderGeometry(0.12, 0.22, 1.6, 5);
    this.pineTrunkGeo.translate(0, 0.8, 0);
    this.pineCrownGeo = new THREE.ConeGeometry(1.7, 5.2, 6);
    this.pineCrownGeo.translate(0, 3.4, 0);
    this.peakGeo = new THREE.ConeGeometry(1, 1, 6);
    this.peakGeo.translate(0, 0.5, 0);
    this.treeTrunkGeo = new THREE.CylinderGeometry(0.18, 0.32, 3.4, 6);
    this.treeTrunkGeo.translate(0, 1.7, 0);
    this.treeCrownGeo = new THREE.IcosahedronGeometry(2.8, 0);
    this.treeCrownGeo.translate(0, 5.6, 0);
    this.barnBodyGeo = new THREE.BoxGeometry(1, 1, 1);
    this.barnBodyGeo.translate(0, 0.5, 0);
    this.barnRoofGeo = new THREE.ConeGeometry(0.82, 1, 4);
    this.barnRoofGeo.rotateY(Math.PI / 4);
    this.barnRoofGeo.translate(0, 0.5, 0);
    this.hillGeo = new THREE.ConeGeometry(1, 1, 8);
    this.hillGeo.translate(0, 0.5, 0);
    this.signGeo = new THREE.PlaneGeometry(5.2, 2.6);
    this.signPostGeo = new THREE.BoxGeometry(0.14, 3.4, 0.14);
    this.signPostGeo.translate(0, 1.7, 0);
    this.stripGeo = new THREE.BoxGeometry(0.22, 0.08, 1.1);
    this.disposables.push(
      this.poleGeo,
      this.armGeo,
      this.bulbGeo,
      this.bushGeo,
      this.rockGeo,
      this.pineTrunkGeo,
      this.pineCrownGeo,
      this.peakGeo,
      this.treeTrunkGeo,
      this.treeCrownGeo,
      this.barnBodyGeo,
      this.barnRoofGeo,
      this.hillGeo,
      this.signGeo,
      this.signPostGeo,
      this.stripGeo,
    );

    // Water plane for the scenic coast stretches
    if (this.def.waterY !== undefined) {
      const waterGeo = new THREE.PlaneGeometry(2600, 2600);
      waterGeo.rotateX(-Math.PI / 2);
      this.waterMat = new THREE.MeshStandardMaterial({ color: 0x1e6f9e, roughness: 0.18, metalness: 0.25, transparent: true, opacity: 0.94 });
      this.waterMesh = new THREE.Mesh(waterGeo, this.waterMat);
      this.waterMesh.position.y = this.def.waterY;
      this.group.add(this.waterMesh);
      this.disposables.push(waterGeo, this.waterMat);
    }
  }

  // =============================================================================================
  // Sampling
  // =============================================================================================

  /** Generate centreline samples up to index `lastIdx` (inclusive). */
  ensureSamples(lastIdx: number): void {
    const sp = this.spacing;
    this.plan.ensure((lastIdx + 2) * sp + 5);
    while (this.samples.length <= lastIdx) {
      const i = this.samples.length;
      const s = i * sp;
      const f = this.plan.featureAt(s);
      const t = clamp(s - f.startS, 0, f.len);
      let curv = 0;
      if (f.ramp > 0) curv = f.k * smooth(clamp01(t / f.ramp)) * smooth(clamp01((f.len - t) / f.ramp));
      else curv = f.k;
      if (i === 0) this.curGrade = f.grade;
      else {
        const maxD = 0.0045 * sp;
        this.curGrade += clamp(f.grade - this.curGrade, -maxD, maxD);
      }
      if (i === 0) {
        this.curX = 0;
        this.curY = 0;
        this.curZ = 0;
        this.curH = 0;
      } else {
        const hMid = this.curH + curv * sp * 0.5;
        this.curX += Math.sin(hMid) * sp;
        this.curZ += -Math.cos(hMid) * sp;
        this.curY += this.curGrade * sp;
        this.curH += curv * sp;
      }
      const tx = Math.sin(this.curH);
      const tz = -Math.cos(this.curH);
      // Per-sample feature modifiers
      let tunnel = false;
      let slipK = 0;
      let coastK = 0;
      if (f.tunnel) {
        // Leave a small open lead-in / lead-out
        tunnel = t > 6 && t < f.len - 6;
      }
      if (f.slip) slipK = smooth(clamp01(t / 50)) * smooth(clamp01((f.len - t) / 40));
      if (f.coast) coastK = smooth(clamp01(t / 30)) * smooth(clamp01((f.len - t) / 30));
      this.samples.push({
        s,
        x: this.curX,
        y: this.curY,
        z: this.curZ,
        tx,
        tz,
        rx: tz,
        rz: -tx,
        bank: this.def.bankMax * Math.tanh(curv / 0.014),
        curv,
        grade: this.curGrade,
        tunnel,
        slipK,
        coastK,
        feature: f.variant,
      });
    }
  }

  /** Nearest sample index to a world point, using a local window around `hint`. */
  nearestSample(x: number, z: number, hint: number): number {
    const n = this.samples.length;
    let best = -1;
    let bestD = Infinity;
    const scan = (from: number, to: number) => {
      const a = Math.max(0, from);
      const b = Math.min(n - 1, to);
      for (let i = a; i <= b; i++) {
        const s = this.samples[i];
        const dx = s.x - x;
        const dz = s.z - z;
        const d = dx * dx + dz * dz;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
    };
    const half = Math.round(80 / this.spacing) + 8;
    scan(hint - half, hint + half);
    const localBest = best;
    const localD = bestD;
    const limit = Math.max(40, this.barrierOffset + 26);
    if (best >= 0 && bestD <= limit * limit) return best;
    // The car is off the corridor: search the whole generated road, but keep continuity. On a
    // switchback the next leg can be spatially closer than the road under the car; jumping to it
    // would move s by hundreds of metres and unload the chunks the car is actually above.
    best = -1;
    bestD = Infinity;
    scan(0, n - 1);
    const maxJump = Math.round(150 / this.spacing);
    if (localBest >= 0 && Math.abs(best - hint) > maxJump && localD <= limit * limit * 9) return localBest;
    return best < 0 ? 0 : best;
  }

  lateralAt(x: number, z: number, idx: number): { lateral: number; along: number } {
    const s = this.samples[idx];
    const dx = x - s.x;
    const dz = z - s.z;
    return { lateral: dx * s.rx + dz * s.rz, along: dx * s.tx + dz * s.tz };
  }

  /** Distance along the road of a point projected on sample idx. */
  sAt(x: number, z: number, idx: number): number {
    const s = this.samples[idx];
    return s.s + (x - s.x) * s.tx + (z - s.z) * s.tz;
  }

  yAt(idx: number, lateral: number): number {
    const s = this.samples[clamp(idx, 0, this.samples.length - 1)];
    return s.y + lateral * s.bank;
  }

  poseAt(idx: number, cogHeight: number, lateral = 0): { x: number; y: number; z: number; yaw: number } {
    const s = this.samples[clamp(idx, 0, this.samples.length - 1)];
    const yaw = Math.atan2(-s.tx, -s.tz);
    return {
      x: s.x + s.rx * lateral,
      y: s.y + lateral * s.bank + cogHeight + 0.03,
      z: s.z + s.rz * lateral,
      yaw,
    };
  }

  // =============================================================================================
  // Terrain profile
  // =============================================================================================

  private terrainY(s: EndlessSample, lat: number): number {
    const shelf = s.y - 0.28;
    const edge = this.barrierOffset + 0.6;
    const d = Math.abs(lat) - edge;
    if (d <= 0) return shelf;
    const x = s.x + s.rx * lat;
    const z = s.z + s.rz * lat;
    const id = this.def.id;
    if (id === 'highway') {
      const blend = smooth(clamp01(d / 16));
      const n = (vnoise(x * 0.012, z * 0.012) - 0.5) * 12 + (vnoise(x * 0.05, z * 0.05) - 0.5) * 1.6;
      return shelf + blend * (smooth(clamp01(d / 75)) * 10 + n);
    }
    if (id === 'mountain') {
      if (lat > 0) {
        // Drop-off side: a short verge, then the ground falls away into the valley
        const t = smooth(clamp01((d - 3) / 20));
        const n = (vnoise(x * 0.03, z * 0.03) - 0.5) * 5;
        return shelf - t * 40 - n * t;
      }
      // Uphill side: a wide flat shelf beside the barrier (keeps the chase camera clear of the
      // rock wall in the hairpins), then the mountainside rises into a snow-topped wall
      const t = smooth(clamp01((d - 10) / 22));
      const n = (vnoise(x * 0.025, z * 0.025) - 0.5) * 9 + (vnoise(x * 0.07, z * 0.07) - 0.5) * 2;
      return shelf + t * 24 + n * t;
    }
    // Scenic
    const waterY = this.def.waterY ?? -10;
    if (s.coastK > 0.001 && lat > 0) {
      const drop = smooth(clamp01(d / 30));
      const sea = shelf - drop * (shelf - (waterY - 2.5));
      return shelf + (sea - shelf) * s.coastK;
    }
    const rolling = (vnoise(x * 0.008, z * 0.008) - 0.5) * 16 + (vnoise(x * 0.03, z * 0.03) - 0.5) * 2.2;
    return shelf + smooth(clamp01(d / 45)) * (6 + rolling);
  }

  // =============================================================================================
  // Chunk management
  // =============================================================================================

  /**
   * Build/unload chunks around distance `carS`. Chunks are built nearest-first (ahead of the car
   * before behind it) until `maxBuild` or the time budget is used up, and nothing is unloaded
   * until the chunk under the car exists, so the road can never open a hole at the car.
   */
  update(carS: number, maxBuild = 8, budgetMs = 4): void {
    const t0 = performance.now();
    const C = this.def.chunkSamples;
    const chunkLen = C * this.spacing;
    const minK = Math.max(0, Math.floor((carS - this.def.behindChunks * chunkLen) / chunkLen));
    const maxK = Math.floor((carS + this.def.aheadChunks * chunkLen) / chunkLen);
    this.ensureSamples((maxK + 1) * C);

    let built = 0;
    const from = Math.max(0, Math.floor(carS / chunkLen));
    const ensure = (k: number): boolean => {
      if (k < 0 || this.chunks.has(k)) return true;
      if (built >= maxBuild) return false;
      if (built > 0 && performance.now() - t0 > budgetMs) return false;
      const b0 = performance.now();
      this.buildChunk(k);
      const ms = performance.now() - b0;
      this.lastBuildMs = ms;
      if (ms > this.maxBuildMs) this.maxBuildMs = ms;
      built++;
      return true;
    };
    for (let k = from; k <= maxK; k++) if (!ensure(k)) break;
    for (let k = from - 1; k >= minK; k--) if (!ensure(k)) break;

    if (this.chunks.has(from)) {
      for (const [k, ch] of [...this.chunks]) {
        if (k < minK || k > maxK) this.unloadChunk(ch);
      }
    }
    if (this.waterMesh) this.waterMesh.position.x = this.samples[Math.min(this.samples.length - 1, Math.max(0, Math.round(carS / this.spacing)))].x;
    if (this.waterMesh) this.waterMesh.position.z = this.samples[Math.min(this.samples.length - 1, Math.max(0, Math.round(carS / this.spacing)))].z;
    this.lastUpdateMs = performance.now() - t0;
  }

  private unloadChunk(ch: Chunk): void {
    this.group.remove(ch.group);
    for (const col of ch.colliders) this.surfaceMap.delete(col);
    try {
      this.world.removeRigidBody(ch.body);
    } catch {
      // world already freed
    }
    for (const g of ch.geometries) g.dispose();
    for (const im of ch.instanced) im.dispose();
    for (const m of ch.meshes) {
      const mat = m.material as THREE.Material;
      if (!this.disposables.includes(mat)) mat.dispose();
    }
    this.chunks.delete(ch.k);
    this.chunksUnloaded++;
  }

  private buildChunk(k: number): void {
    const C = this.def.chunkSamples;
    const i0 = k * C;
    const i1 = (k + 1) * C;
    this.ensureSamples(i1);
    const group = new THREE.Group();
    const chunk: Chunk = { k, group, body: this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed()), colliders: [], geometries: [], instanced: [], meshes: [] };
    this.chunks.set(k, chunk);
    this.group.add(group);

    this.buildRoadAndBarriers(chunk, i0, i1);
    this.buildTerrain(chunk, i0, i1);
    this.buildTunnelAndOverpass(chunk, i0, i1);
    this.buildScenery(chunk, i0, i1);
    this.buildColliders(chunk, i0, i1);
    this.chunksBuilt++;
  }

  // =============================================================================================
  // Geometry helpers
  // =============================================================================================

  private ribbonData(i0: number, i1: number, latA: number, latB: number, yOff: number, vScale: number, uLat = false): RibbonArrays {
    const rows = i1 - i0 + 1;
    const positions = new Array<number>(rows * 2 * 3);
    const uvs = new Array<number>(rows * 2 * 2);
    const indices: number[] = [];
    for (let r = 0; r < rows; r++) {
      const s = this.samples[i0 + r];
      const p = r * 6;
      positions[p] = s.x + s.rx * latA;
      positions[p + 1] = s.y + latA * s.bank + yOff;
      positions[p + 2] = s.z + s.rz * latA;
      positions[p + 3] = s.x + s.rx * latB;
      positions[p + 4] = s.y + latB * s.bank + yOff;
      positions[p + 5] = s.z + s.rz * latB;
      const q = r * 4;
      if (uLat) {
        uvs[q] = latA / 6;
        uvs[q + 1] = s.s / vScale;
        uvs[q + 2] = latB / 6;
        uvs[q + 3] = s.s / vScale;
      } else {
        uvs[q] = s.s / vScale;
        uvs[q + 1] = 0;
        uvs[q + 2] = s.s / vScale;
        uvs[q + 3] = 1;
      }
    }
    for (let r = 0; r < rows - 1; r++) {
      const a = r * 2;
      indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
    return { positions, uvs, indices };
  }

  private mergedRibbon(parts: RibbonArrays[]): THREE.BufferGeometry {
    let vCount = 0;
    let pCount = 0;
    let uCount = 0;
    let iCount = 0;
    for (const p of parts) {
      vCount += p.positions.length / 3;
      pCount += p.positions.length;
      uCount += p.uvs.length;
      iCount += p.indices.length;
    }
    const positions = new Float32Array(pCount);
    const uvs = new Float32Array(uCount);
    const indices = new Uint32Array(iCount);
    let vOff = 0;
    let iOff = 0;
    for (const p of parts) {
      positions.set(p.positions, vOff * 3);
      uvs.set(p.uvs, vOff * 2);
      for (let n = 0; n < p.indices.length; n++) indices[iOff + n] = p.indices[n] + vOff;
      vOff += p.positions.length / 3;
      iOff += p.indices.length;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.computeVertexNormals();
    return geo;
  }

  private addMesh(chunk: Chunk, geo: THREE.BufferGeometry, mat: THREE.Material, opts: { cast?: boolean; receive?: boolean; ownGeo?: boolean } = {}): THREE.Mesh {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = opts.cast ?? false;
    mesh.receiveShadow = opts.receive ?? false;
    chunk.group.add(mesh);
    if (opts.ownGeo !== false) chunk.geometries.push(geo);
    chunk.meshes.push(mesh);
    return mesh;
  }

  private addInstanced(chunk: Chunk, geo: THREE.BufferGeometry, mat: THREE.Material, items: InstanceItem[], castShadow = false): void {
    if (items.length === 0) return;
    const mesh = new THREE.InstancedMesh(geo, mat, items.length);
    const dummy = new THREE.Object3D();
    let hasColor = false;
    items.forEach((it, i) => {
      dummy.position.set(it.x, it.y, it.z);
      dummy.rotation.set(0, it.yaw, 0);
      dummy.scale.set(it.sx, it.sy, it.sz);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      if (it.color) {
        mesh.setColorAt(i, it.color);
        hasColor = true;
      }
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (hasColor && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = castShadow;
    chunk.group.add(mesh);
    chunk.instanced.push(mesh);
  }

  // =============================================================================================
  // Road, lines, shoulder, barriers, tunnel, overpass
  // =============================================================================================

  private buildRoadAndBarriers(chunk: Chunk, i0: number, i1: number): void {
    const hw = this.halfWidth;
    const edge = this.roadEdge;
    const bo = this.barrierOffset;
    const bt = this.barrierThickness;

    // Asphalt
    this.addMesh(chunk, this.mergedRibbon([this.ribbonData(i0, i1, -hw, hw, 0, 6, true)]), this.asphaltMat, { receive: true });

    // Edge lines + centre dashes (+ lane dashes on the highway)
    const parts: RibbonArrays[] = [
      this.ribbonData(i0, i1, hw - 0.3, hw - 0.16, 0.014, 4),
      this.ribbonData(i0, i1, -hw + 0.16, -hw + 0.3, 0.014, 4),
    ];
    this.addMesh(chunk, this.mergedRibbon(parts), this.lineMat);
    const dashParts: RibbonArrays[] = [this.ribbonData(i0, i1, -0.075, 0.075, 0.015, 12)];
    if (this.def.id === 'highway') {
      dashParts.push(this.ribbonData(i0, i1, hw * 0.5 - 0.07, hw * 0.5 + 0.07, 0.015, 12));
      dashParts.push(this.ribbonData(i0, i1, -hw * 0.5 - 0.07, -hw * 0.5 + 0.07, 0.015, 12));
    }
    this.addMesh(chunk, this.mergedRibbon(dashParts), this.centreMat);

    // Shoulder / verge on both sides
    const shoulders: RibbonArrays[] = [
      this.ribbonData(i0, i1, edge, bo + 0.08, -0.01, 4, true),
      this.ribbonData(i0, i1, -bo - 0.08, -edge, -0.01, 4, true),
    ];
    this.addMesh(chunk, this.mergedRibbon(shoulders), this.shoulderMat, { receive: true });

    // Slip road / hard-shoulder lane that widens over the shoulder on some highway features
    if (this.def.id === 'highway') {
      const sw = this.def.shoulderWidth;
      // Split into runs so the widening tapers to zero at its ends
      const rows: number[] = [];
      for (let i = i0; i <= i1; i++) if (this.samples[i].slipK > 0.01) rows.push(i);
      if (rows.length >= 2) {
        const positions: number[] = [];
        const uvs: number[] = [];
        const indices: number[] = [];
        for (let r = 0; r < rows.length; r++) {
          const s = this.samples[rows[r]];
          const w = sw * s.slipK;
          const la = edge - 0.05;
          const lb = edge + w;
          const p = r * 6;
          positions[p] = s.x + s.rx * la;
          positions[p + 1] = s.y + la * s.bank + 0.006;
          positions[p + 2] = s.z + s.rz * la;
          positions[p + 3] = s.x + s.rx * lb;
          positions[p + 4] = s.y + lb * s.bank + 0.006;
          positions[p + 5] = s.z + s.rz * lb;
          const q = r * 4;
          uvs[q] = la / 6;
          uvs[q + 1] = s.s / 6;
          uvs[q + 2] = lb / 6;
          uvs[q + 3] = s.s / 6;
          if (r > 0 && rows[r] === rows[r - 1] + 1) {
            const a = (r - 1) * 2;
            indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
          }
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
        geo.setIndex(indices);
        geo.computeVertexNormals();
        this.addMesh(chunk, geo, this.asphaltMat, { receive: true });
      }
    }

    // Barrier walls (visual, 3 faces per side)
    const h = this.barrierHeight;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    for (const side of [-1, 1]) {
      const inner = side * bo;
      const outer = side * (bo + bt);
      const base = positions.length / 3;
      const rows = i1 - i0 + 1;
      for (let r = 0; r < rows; r++) {
        const s = this.samples[i0 + r];
        const yIn = s.y + inner * s.bank - 0.04;
        const yOut = s.y + outer * s.bank - 0.04;
        const ix = s.x + s.rx * inner;
        const iz = s.z + s.rz * inner;
        const ox = s.x + s.rx * outer;
        const oz = s.z + s.rz * outer;
        positions.push(ix, yIn, iz, ix, yIn + h, iz, ox, yOut + h, oz, ox, yOut, oz);
        const u = s.s / 2.2;
        uvs.push(u, 0, u, 0.28, u, 0.5, u, 0.78);
        if (r < rows - 1) {
          const a = base + r * 4;
          const b = a + 4;
          indices.push(a, b, b + 1, a, b + 1, a + 1);
          indices.push(a + 1, b + 1, b + 2, a + 1, b + 2, a + 2);
          indices.push(a + 2, b + 2, b + 3, a + 2, b + 3, a + 3);
        }
      }
    }
    const bGeo = new THREE.BufferGeometry();
    bGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    bGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    bGeo.setIndex(indices);
    bGeo.computeVertexNormals();
    this.addMesh(chunk, bGeo, this.barrierMat, { cast: true, receive: true });
  }

  private buildTunnelAndOverpass(chunk: Chunk, i0: number, i1: number): void {
    const W = this.barrierOffset + 0.55;
    const H = 5.2;
    const positions: number[] = [];
    const indices: number[] = [];
    const quad = (a: number[], b: number[], c: number[], d: number[]) => {
      const base = positions.length / 3;
      positions.push(...a, ...b, ...c, ...d);
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };
    const P = (s: EndlessSample, lat: number, up: number) => [s.x + s.rx * lat, s.y + lat * s.bank + up, s.z + s.rz * lat];
    const strips: InstanceItem[] = [];
    let hasTunnel = false;
    for (let i = i0; i < i1; i++) {
      const s0 = this.samples[i];
      const s1 = this.samples[i + 1];
      if (s0.tunnel && s1.tunnel) {
        hasTunnel = true;
        quad(P(s0, -W, -0.2), P(s0, -W, H), P(s1, -W, H), P(s1, -W, -0.2));
        quad(P(s0, W, -0.2), P(s0, W, H), P(s1, W, H), P(s1, W, -0.2));
        quad(P(s0, -W, H), P(s0, W, H), P(s1, W, H), P(s1, -W, H));
      }
      const prev = this.samples[Math.max(0, i - 1)];
      if (s0.tunnel && !prev.tunnel) {
        // Portal header at the entrance
        hasTunnel = true;
        quad(P(s0, -W, H), P(s0, W, H), P(s0, W, H + 0.9), P(s0, -W, H + 0.9));
      }
      if (s0.tunnel && !s1.tunnel) {
        quad(P(s1, -W, H), P(s1, W, H), P(s1, W, H + 0.9), P(s1, -W, H + 0.9));
      }
      if (s0.tunnel && i % 3 === 0) {
        strips.push({ x: s0.x, y: s0.y + H - 0.16, z: s0.z, yaw: Math.atan2(-s0.tx, -s0.tz), sx: 1, sy: 1, sz: 1 });
      }
    }
    if (hasTunnel) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setIndex(indices);
      geo.computeVertexNormals();
      this.addMesh(chunk, geo, this.concreteMat, { cast: true, receive: true });
      this.addInstanced(chunk, this.stripGeo, this.stripMat, strips);
    }

    // Overpass bridge + signs + hairpin chevrons for features starting in this chunk
    const s0 = this.samples[i0].s;
    const s1 = this.samples[i1].s;
    for (const f of this.plan.features) {
      if (f.startS < s0 || f.startS >= s1) continue;
      const i = clamp(Math.round(f.startS / this.spacing), i0, i1);
      const s = this.samples[i];
      if (f.overpass) this.buildOverpass(chunk, s);
      if (f.sign) this.buildSign(chunk, s, f.variant % this.signMats.length, f.variant % 2 === 0 ? 1 : -1);
      if (f.kind === 'hairpin') {
        // Chevron board on the outside of the bend
        const side = f.k > 0 ? -1 : 1;
        this.buildSign(chunk, s, this.signMats.length - 1, side, 2.2, 1.05);
      }
    }
  }

  private buildOverpass(chunk: Chunk, s: EndlessSample): void {
    const g = new THREE.Group();
    const yaw = Math.atan2(-s.rz, s.rx);
    g.position.set(s.x, s.y, s.z);
    g.rotation.y = yaw;
    const span = (this.barrierOffset + 11) * 2;
    const deckGeo = new THREE.BoxGeometry(span, 0.9, 9);
    const wallGeo = new THREE.BoxGeometry(span, 0.8, 0.35);
    const pillarGeo = new THREE.BoxGeometry(1.3, 7.2, 1.3);
    chunk.geometries.push(deckGeo, wallGeo, pillarGeo);
    const deck = new THREE.Mesh(deckGeo, this.concreteMat);
    deck.position.y = 7.5;
    deck.castShadow = true;
    deck.receiveShadow = true;
    g.add(deck);
    chunk.meshes.push(deck);
    for (const z of [-4.4, 4.4]) {
      const wall = new THREE.Mesh(wallGeo, this.concreteMat);
      wall.position.set(0, 8.35, z);
      wall.castShadow = true;
      g.add(wall);
      chunk.meshes.push(wall);
    }
    for (const side of [-1, 1]) {
      const p = new THREE.Mesh(pillarGeo, this.concreteMat);
      p.position.set(side * (this.barrierOffset + 4.2), 3.5, 0);
      p.castShadow = true;
      g.add(p);
      chunk.meshes.push(p);
    }
    chunk.group.add(g);
  }

  private buildSign(chunk: Chunk, s: EndlessSample, textIdx: number, side: number, w = 5.2, yBase = 3.3): void {
    const g = new THREE.Group();
    const yaw = Math.atan2(-s.tx, -s.tz);
    const lat = side * (this.barrierOffset + (w > 3 ? 2.6 : 1.8));
    g.position.set(s.x + s.rx * lat, s.y + yBase, s.z + s.rz * lat);
    g.rotation.y = yaw;
    const face = new THREE.Mesh(this.signGeo, this.signMats[textIdx]);
    face.scale.set(w / 5.2, w > 3 ? 1 : 1.05, 1);
    face.castShadow = true;
    g.add(face);
    chunk.meshes.push(face);
    for (const px of [-w * 0.32, w * 0.32]) {
      const post = new THREE.Mesh(this.signPostGeo, this.signPostMat);
      post.position.set(px, w > 3 ? -1.6 : -0.9, -0.06);
      post.scale.y = w > 3 ? 1.1 : 0.8;
      g.add(post);
      chunk.meshes.push(post);
    }
    chunk.group.add(g);
  }

  // =============================================================================================
  // Terrain
  // =============================================================================================

  private terrainColor(x: number, z: number, h: number, s: EndlessSample, out: THREE.Color, cBase: THREE.Color, cAccent: THREE.Color, cSnow: THREE.Color): void {
    const n = vnoise(x * 0.07, z * 0.07);
    out.copy(cBase).lerp(cAccent, clamp01((n - 0.3) * 1.4));
    if (this.def.id === 'mountain') {
      const snow = clamp01(((h - s.y) - 13) / 12 + (n - 0.5) * 0.5);
      out.lerp(cSnow, snow);
    } else if (this.def.id === 'scenic') {
      const waterY = this.def.waterY ?? -10;
      if (h < waterY + 0.4) {
        out.setHex(0x3a6a6a);
      } else {
        // Patchwork fields
        const u = x * 0.6 + z * 0.35;
        const v = -x * 0.35 + z * 0.6;
        const cell = hash2(Math.floor(u / 34), Math.floor(v / 34));
        const field = new THREE.Color().copy(cBase).lerp(cAccent, cell > 0.66 ? 0.85 : cell > 0.33 ? 0.25 : 0.05);
        out.lerp(field, clamp01((Math.abs((s.rx * 0.6 + s.rz * 0.35)) + 0.2) * 0.2 + 0.75));
      }
    }
  }

  private buildTerrain(chunk: Chunk, i0: number, i1: number): void {
    const pal = this.def.palette;
    const cols = this.terrainCols;
    const rows = i1 - i0 + 1;
    const nc = cols.length;
    const positions = new Float32Array(rows * nc * 3);
    const colors = new Float32Array(rows * nc * 3);
    const indices = new Uint32Array((rows - 1) * (nc - 1) * 6);
    const cBase = new THREE.Color(pal.groundColor);
    const cAccent = new THREE.Color(pal.groundAccent);
    const cSnow = new THREE.Color(0xf2f6fb);
    const tmp = new THREE.Color();
    let p = 0;
    let ci = 0;
    // Mountain: the uphill side is limited so the terrain ribbon never reaches across to the
    // neighbouring switchback leg (the wide valley side stays open)
    const uphillMax = -(this.barrierOffset + 0.6 + 30);
    for (let r = 0; r < rows; r++) {
      const s = this.samples[i0 + r];
      for (let c = 0; c < nc; c++) {
        const rawLat = cols[c];
        const lat = this.def.id === 'mountain' && rawLat < uphillMax ? uphillMax : rawLat;
        const x = s.x + s.rx * lat;
        const z = s.z + s.rz * lat;
        const h = this.terrainY(s, lat);
        positions[p++] = x;
        positions[p++] = h;
        positions[p++] = z;
        this.terrainColor(x, z, h, s, tmp, cBase, cAccent, cSnow);
        colors[ci++] = tmp.r;
        colors[ci++] = tmp.g;
        colors[ci++] = tmp.b;
      }
    }
    let t = 0;
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < nc - 1; c++) {
        const a = r * nc + c;
        const b = a + 1;
        const d = a + nc;
        const e = d + 1;
        indices[t++] = a;
        indices[t++] = d;
        indices[t++] = b;
        indices[t++] = b;
        indices[t++] = d;
        indices[t++] = e;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.computeVertexNormals();
    this.addMesh(chunk, geo, this.terrainMat, { receive: true });
  }

  // =============================================================================================
  // Scenery
  // =============================================================================================

  private buildScenery(chunk: Chunk, i0: number, i1: number): void {
    const seedBase = this.def.id === 'highway' ? 0x51a7 : this.def.id === 'mountain' ? 0x3b0c : 0x5ce1;
    const rng = mulberry32(seedBase + chunk.k * 7919);
    const id = this.def.id;
    const s0 = this.samples[i0].s;
    const s1 = this.samples[i1].s;

    if (id === 'highway') {
      // Light poles every 40 m, alternating sides
      const poles: InstanceItem[] = [];
      const arms: InstanceItem[] = [];
      const bulbs: InstanceItem[] = [];
      const first = Math.ceil(s0 / 40) * 40;
      for (let ls = first; ls <= s1; ls += 40) {
        const i = clamp(Math.round(ls / this.spacing), i0, i1);
        const s = this.samples[i];
        const side = (ls / 40) % 2 === 0 ? 1 : -1;
        const lat = side * (this.barrierOffset + 2.0);
        const x = s.x + s.rx * lat;
        const z = s.z + s.rz * lat;
        const y = s.y + lat * s.bank - 0.05;
        poles.push({ x, y, z, yaw: 0, sx: 1, sy: 1, sz: 1 });
        arms.push({ x, y, z, yaw: Math.atan2(-s.rz, s.rx), sx: 1, sy: 1, sz: 1 });
        bulbs.push({ x: x - s.rx * side * 1.55, y: y + 9.38, z: z - s.rz * side * 1.55, yaw: 0, sx: 1, sy: 1, sz: 1 });
      }
      this.addInstanced(chunk, this.poleGeo, this.poleMat, poles, true);
      this.addInstanced(chunk, this.armGeo, this.poleMat, arms, true);
      this.addInstanced(chunk, this.bulbGeo, this.bulbMat, bulbs);

      // Scrub, bushes and rocks on the verges
      const bushes: InstanceItem[] = [];
      const rocks: InstanceItem[] = [];
      for (let n = 0; n < 14; n++) {
        const i = i0 + Math.floor(rng() * (i1 - i0));
        const s = this.samples[i];
        const side = rng() < 0.5 ? 1 : -1;
        const lat = side * (this.barrierOffset + 4 + rng() * 46);
        const x = s.x + s.rx * lat + (rng() - 0.5) * 3;
        const z = s.z + s.rz * lat + (rng() - 0.5) * 3;
        const y = this.terrainY(s, lat);
        if (n < 9) {
          bushes.push({ x, y: y + 0.4, z, yaw: rng() * 6, sx: 0.7 + rng() * 1.5, sy: 0.5 + rng() * 0.9, sz: 0.7 + rng() * 1.5 });
        } else {
          rocks.push({ x, y: y + 0.3, z, yaw: rng() * 6, sx: 0.7 + rng() * 1.4, sy: 0.5 + rng() * 0.9, sz: 0.7 + rng() * 1.4 });
        }
      }
      this.addInstanced(chunk, this.bushGeo, this.bushMat, bushes);
      this.addInstanced(chunk, this.rockGeo, this.rockMat, rocks);
      return;
    }

    if (id === 'mountain') {
      // Pines: dense on the uphill side, a few on the cliff edge
      const trunks: InstanceItem[] = [];
      const crowns: InstanceItem[] = [];
      for (let n = 0; n < 22; n++) {
        const i = i0 + Math.floor(rng() * (i1 - i0));
        const s = this.samples[i];
        const rise = n < 14;
        const lat = rise ? -(this.barrierOffset + 4 + rng() * 44) : this.barrierOffset + 2.4 + rng() * 5;
        const x = s.x + s.rx * lat + (rng() - 0.5) * 2;
        const z = s.z + s.rz * lat + (rng() - 0.5) * 2;
        const y = this.terrainY(s, lat) - 0.15;
        const sy = 0.75 + rng() * 0.8;
        trunks.push({ x, y, z, yaw: rng() * 6, sx: 1, sy, sz: 1 });
        crowns.push({ x, y, z, yaw: rng() * 6, sx: 1, sy, sz: 1 });
      }
      this.addInstanced(chunk, this.pineTrunkGeo, this.trunkMat, trunks, true);
      this.addInstanced(chunk, this.pineCrownGeo, this.crownMat, crowns, true);

      // Boulders
      const rocks: InstanceItem[] = [];
      for (let n = 0; n < 6; n++) {
        const i = i0 + Math.floor(rng() * (i1 - i0));
        const s = this.samples[i];
        const side = rng() < 0.5 ? 1 : -1;
        const lat = side * (this.barrierOffset + 1.5 + rng() * 9);
        const x = s.x + s.rx * lat;
        const z = s.z + s.rz * lat;
        rocks.push({ x, y: this.terrainY(s, lat) + 0.3, z, yaw: rng() * 6, sx: 0.8 + rng() * 1.5, sy: 0.6 + rng() * 1.0, sz: 0.8 + rng() * 1.5 });
      }
      this.addInstanced(chunk, this.rockGeo, this.rockMat, rocks, true);

      // Snow-capped peaks across the valley every few chunks
      if (chunk.k % 3 === 0) {
        const bases: InstanceItem[] = [];
        const caps: InstanceItem[] = [];
        for (let n = 0; n < 2; n++) {
          const i = i0 + Math.floor(rng() * (i1 - i0));
          const s = this.samples[i];
          const h = 110 + rng() * 80;
          const w = 55 + rng() * 75; // base radius
          // Keep the whole cone footprint clear of every road leg (the switchbacks turn back
          // toward the valley side, so a peak placed by local lateral offset can sit on the road)
          let lat = this.barrierOffset + 45 + w + rng() * 40;
          let x = 0;
          let z = 0;
          let ok = false;
          for (let tries = 0; tries < 4 && !ok; tries++) {
            x = s.x + s.rx * lat + (rng() - 0.5) * 20;
            z = s.z + s.rz * lat + (rng() - 0.5) * 20;
            let minD = 1e9;
            for (let j = 0; j < this.samples.length; j += 2) {
              const q = this.samples[j];
              const dd = Math.hypot(q.x - x, q.z - z);
              if (dd < minD) minD = dd;
            }
            if (minD > w + 18) ok = true;
            else lat += w + 22 - minD;
          }
          if (!ok) continue;
          const y = s.y - 72;
          bases.push({ x, y, z, yaw: rng() * 6, sx: w, sy: h, sz: w });
          caps.push({ x, y: y + h * 0.68, z, yaw: rng() * 6, sx: w * 0.32, sy: h * 0.32 + 0.5, sz: w * 0.32 });
        }
        this.addInstanced(chunk, this.peakGeo, this.peakRockMat, bases);
        this.addInstanced(chunk, this.peakGeo, this.peakSnowMat, caps);
      }
      return;
    }

    // Scenic: broadleaf trees, bushes, farmhouses and distant hills
    const waterY = this.def.waterY ?? -10;
    const trunks: InstanceItem[] = [];
    const crowns: InstanceItem[] = [];
    const greens = [new THREE.Color(0x3d6a2c), new THREE.Color(0x4f7a30), new THREE.Color(0x2f5c2c), new THREE.Color(0x6b8a38)];
    for (let n = 0; n < 24; n++) {
      const i = i0 + Math.floor(rng() * (i1 - i0));
      const s = this.samples[i];
      const side = rng() < 0.5 ? 1 : -1;
      const lat = side * (this.barrierOffset + 5 + rng() * 55);
      const x = s.x + s.rx * lat + (rng() - 0.5) * 4;
      const z = s.z + s.rz * lat + (rng() - 0.5) * 4;
      const y = this.terrainY(s, lat);
      if (y < waterY + 1.8) continue;
      const sy = 0.75 + rng() * 0.75;
      trunks.push({ x, y: y - 0.1, z, yaw: rng() * 6, sx: 1, sy, sz: 1 });
      crowns.push({ x, y: y - 0.1, z, yaw: rng() * 6, sx: 0.8 + rng() * 0.5, sy, sz: 0.8 + rng() * 0.5, color: greens[Math.floor(rng() * greens.length)] });
    }
    this.addInstanced(chunk, this.treeTrunkGeo, this.trunkMat, trunks, true);
    this.addInstanced(chunk, this.treeCrownGeo, this.crownMat, crowns, true);

    const bushes: InstanceItem[] = [];
    for (let n = 0; n < 10; n++) {
      const i = i0 + Math.floor(rng() * (i1 - i0));
      const s = this.samples[i];
      const side = rng() < 0.5 ? 1 : -1;
      const lat = side * (this.barrierOffset + 1.8 + rng() * 10);
      const x = s.x + s.rx * lat;
      const z = s.z + s.rz * lat;
      const y = this.terrainY(s, lat);
      if (y < waterY + 1) continue;
      bushes.push({ x, y: y + 0.4, z, yaw: rng() * 6, sx: 0.8 + rng() * 1.3, sy: 0.5 + rng() * 0.7, sz: 0.8 + rng() * 1.3 });
    }
    this.addInstanced(chunk, this.bushGeo, this.bushMat, bushes);

    // Farmhouse every fourth chunk
    if (chunk.k % 4 === 1) {
      const i = Math.round((i0 + i1) / 2);
      const s = this.samples[i];
      const side = (Math.floor(chunk.k / 4) % 2 === 0 ? 1 : -1) * -1;
      const lat = side * (this.barrierOffset + 17 + rng() * 10);
      const x = s.x + s.rx * lat;
      const z = s.z + s.rz * lat;
      const y = this.terrainY(s, lat);
      if (y > waterY + 2.5) {
        const yaw = Math.atan2(-s.rz, s.rx) + (rng() - 0.5) * 0.5;
        const w = 8 + rng() * 4;
        const d = 6 + rng() * 2;
        const hgt = 3.6 + rng() * 1.4;
        const body = new THREE.Mesh(this.barnBodyGeo, this.barnMat);
        body.position.set(x, y - 0.2, z);
        body.rotation.y = yaw;
        body.scale.set(w, hgt + 0.2, d);
        body.castShadow = true;
        chunk.group.add(body);
        chunk.meshes.push(body);
        const roof = new THREE.Mesh(this.barnRoofGeo, this.barnRoofMat);
        roof.position.set(x, y - 0.2 + hgt + 0.2, z);
        roof.rotation.y = yaw + Math.PI / 4;
        roof.scale.set(w * 1.05, 2.8, d * 1.05);
        roof.castShadow = true;
        chunk.group.add(roof);
        chunk.meshes.push(roof);
      }
    }

    // Distant hills every other chunk
    if (chunk.k % 2 === 0) {
      const hills: InstanceItem[] = [];
      for (let n = 0; n < 2; n++) {
        const i = i0 + Math.floor(rng() * (i1 - i0));
        const s = this.samples[i];
        const side = n === 0 ? -1 : 1;
        if (s.coastK > 0.4 && side === 1) continue;
        const lat = side * (150 + rng() * 60);
        const x = s.x + s.rx * lat;
        const z = s.z + s.rz * lat;
        const w = 120 + rng() * 70;
        const h = 28 + rng() * 26;
        hills.push({ x, y: s.y - 8, z, yaw: rng() * 6, sx: w, sy: h, sz: w * (0.7 + rng() * 0.5) });
      }
      this.addInstanced(chunk, this.hillGeo, this.hillMat, hills);
    }
  }

  // =============================================================================================
  // Colliders
  // =============================================================================================

  private buildColliders(chunk: Chunk, i0: number, i1: number): void {
    const world = this.world;
    const body = chunk.body;
    const add = (col: RAPIER.Collider, surface: SurfaceDef) => {
      chunk.colliders.push(col.handle);
      this.surfaceMap.set(col.handle, surface);
    };

    // Road (asphalt)
    {
      const data = this.ribbonData(i0, i1, -this.roadEdge, this.roadEdge, 0, 1);
      const col = world.createCollider(
        RAPIER.ColliderDesc.trimesh(new Float32Array(data.positions), new Uint32Array(data.indices)).setFriction(1.0).setRestitution(0.02),
        body,
      );
      add(col, SURFACES.asphalt);
    }
    // Shoulder / verge
    {
      const merged = this.mergedRibbon([
        this.ribbonData(i0, i1, this.roadEdge, this.barrierOffset + 0.25, -0.01, 1),
        this.ribbonData(i0, i1, -this.barrierOffset - 0.25, -this.roadEdge, -0.01, 1),
      ]);
      const col = world.createCollider(
        RAPIER.ColliderDesc.trimesh(
          merged.getAttribute('position').array as Float32Array,
          merged.getIndex()!.array as Uint32Array,
        )
          .setFriction(1.0)
          .setRestitution(0.0),
        body,
      );
      add(col, SURFACES[this.def.shoulderSurface]);
      merged.dispose();
    }
    // Terrain strips beside the road
    {
      const cols = this.colliderCols; // sorted, 10 columns
      const rows = i1 - i0 + 1;
      const nc = cols.length;
      const verts = new Float32Array(rows * nc * 3);
      let p = 0;
      for (let r = 0; r < rows; r++) {
        const s = this.samples[i0 + r];
        for (let c = 0; c < nc; c++) {
          const lat = cols[c];
          verts[p++] = s.x + s.rx * lat;
          verts[p++] = this.terrainY(s, lat);
          verts[p++] = s.z + s.rz * lat;
        }
      }
      const idx = new Uint32Array((rows - 1) * (nc - 1) * 6);
      let t = 0;
      for (let r = 0; r < rows - 1; r++) {
        for (let c = 0; c < nc - 1; c++) {
          const a = r * nc + c;
          const b = a + 1;
          const d = a + nc;
          const e = d + 1;
          idx[t++] = a;
          idx[t++] = d;
          idx[t++] = b;
          idx[t++] = b;
          idx[t++] = d;
          idx[t++] = e;
        }
      }
      const col = world.createCollider(RAPIER.ColliderDesc.trimesh(verts, idx).setFriction(1.0).setRestitution(0.0), body);
      add(col, SURFACES[this.def.terrainSurface]);
    }
    // Barrier cuboids
    {
      const step = Math.max(2, Math.round(4 / Math.max(0.5, this.spacing)));
      const halfH = this.barrierHeight * 0.5;
      for (const side of [-1, 1]) {
        const off = side * (this.barrierOffset + this.barrierThickness * 0.5);
        for (let i = i0; i < i1; i += step) {
          const j = Math.min(i1, i + step);
          const a = this.samples[i];
          const b = this.samples[j];
          const ax = a.x + a.rx * off;
          const az = a.z + a.rz * off;
          const ay = a.y + off * a.bank;
          const bx = b.x + b.rx * off;
          const bz = b.z + b.rz * off;
          const by = b.y + off * b.bank;
          const dx = bx - ax;
          const dy = by - ay;
          const dz = bz - az;
          const len = Math.hypot(dx, dy, dz);
          if (len < 0.01) continue;
          const yaw = Math.atan2(dx, dz);
          const pitch = -Math.asin(clamp(dy / len, -0.7, 0.7));
          const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
          q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), pitch));
          const col = world.createCollider(
            RAPIER.ColliderDesc.cuboid(this.barrierThickness * 0.5, halfH, len * 0.5 + 0.15)
              .setTranslation((ax + bx) * 0.5, (ay + by) * 0.5 + halfH, (az + bz) * 0.5)
              .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
              .setFriction(0.15)
              .setRestitution(0.12),
            body,
          );
          add(col, SURFACES.wall);
        }
      }
    }
  }

  // =============================================================================================
  // Queries / stats / dispose
  // =============================================================================================

  surfaceOf(handle: number): SurfaceDef {
    return this.surfaceMap.get(handle) ?? SURFACES.asphalt;
  }

  chunkRange(): { min: number; max: number } {
    let min = Infinity;
    let max = -Infinity;
    for (const k of this.chunks.keys()) {
      if (k < min) min = k;
      if (k > max) max = k;
    }
    return { min: isFinite(min) ? min : 0, max: isFinite(max) ? max : 0 };
  }

  stats() {
    return {
      mode: this.id,
      samples: this.samples.length,
      features: this.plan.features.length,
      chunks: this.chunks.size,
      chunksBuilt: this.chunksBuilt,
      chunksUnloaded: this.chunksUnloaded,
      lastBuildMs: this.lastBuildMs,
      maxBuildMs: this.maxBuildMs,
      lastUpdateMs: this.lastUpdateMs,
      chunkLenM: this.def.chunkSamples * this.spacing,
      aheadM: this.def.aheadChunks * this.def.chunkSamples * this.spacing,
      behindM: this.def.behindChunks * this.def.chunkSamples * this.spacing,
    };
  }

  /** 0..1 night level: lamp bulbs and tunnel light strips come on as it gets dark. */
  setNight(level: number): void {
    const k = Math.max(0, Math.min(1, level));
    if (Math.abs(k - this.nightLevel) < 0.02) return;
    this.nightLevel = k;
    this.bulbMat.color.setHex(0x6f6a5c).lerp(this._lampOn, k);
    this.stripMat.color.setHex(0x6b675c).lerp(this._lampOn, k);
  }

  /** 0..1 wetness: glossy, darker road; 0 restores the dry look. */
  setWetness(w: number): void {
    const wet = Math.max(0, Math.min(1, w));
    if (Math.abs(wet - this.wetness) < 0.01) return;
    this.wetness = wet;
    for (const m of this.wetMats) {
      const isShoulder = m.mat === this.shoulderMat;
      const roughWet = isShoulder ? 0.4 : 0.18;
      m.mat.roughness = m.rough + (roughWet - m.rough) * wet;
      m.mat.metalness = (isShoulder ? 0.0 : 0.05) + (isShoulder ? 0.1 : 0.28) * wet;
      m.mat.color.copy(m.color).multiplyScalar(1 - (isShoulder ? 0.25 : 0.34) * wet);
      m.mat.envMapIntensity = 0.6 + 1.3 * wet;
    }
  }

  dispose(scene: THREE.Scene): void {
    for (const ch of [...this.chunks.values()]) this.unloadChunk(ch);
    scene.remove(this.group);
    for (const d of this.disposables) d.dispose();
    this.surfaceMap.clear();
  }
}

export type { RoadFeature };
