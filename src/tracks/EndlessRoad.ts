import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { makeAsphaltTexture } from '../fx/Textures';
import { makeConcretePanelTexture, makeGroundDetailTexture, makeRockTexture } from '../fx/procTextures';
import {
  makeBarkMaterial,
  makeBushGeometry,
  makeConiferMaterial,
  makeFoliageMaterial,
  makeForestTreeGeometries,
  makeGrassTuftGeometry,
  makeGrassTuftTexture,
  makeAlpineSpruceGeometries,
  cardDepthMaterial,
} from './vegetation';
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

function seed2(n: number): number {
  return Math.sin(n * 12.9898) * 43758.5453 % 1;
}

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

interface ChunkAmbient {
  i0: number;
  C: number;
  birds?: { mesh: THREE.InstancedMesh; cx: number; cy: number; cz: number; n: number; seed: number; radius: number };
  traffic?: { mesh: THREE.InstancedMesh; items: Array<{ u: number; speed: number; dir: number; lat: number }> };
  boats?: { mesh: THREE.InstancedMesh; items: Array<{ x: number; z: number; yaw: number; phase: number; speed: number; tx: number; tz: number }> };
}

interface Chunk {
  k: number;
  group: THREE.Group;
  body: RAPIER.RigidBody;
  colliders: number[];
  geometries: THREE.BufferGeometry[];
  instanced: THREE.InstancedMesh[];
  meshes: THREE.Mesh[];
  ambient?: ChunkAmbient;
}

/** One chunk being built across frames, one stage per slice. */
interface ChunkJob {
  chunk: Chunk;
  i0: number;
  i1: number;
  stage: number;
  sceneRng: () => number;
  ambRng: () => number;
  totalMs: number;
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
  /** Time spent on chunk building in the last update() call that built anything (ms) */
  lastBuildMs = 0;
  /** Largest single-frame chunk-building slice (ms, frame budget target 16.7 ms) */
  maxBuildMs = 0;
  /** Largest single build stage (ms) */
  maxStageMs = 0;
  /** Largest total build time for one complete chunk across its stages (ms) */
  maxChunkMs = 0;
  lastChunkMs = 0;
  lastUpdateMs = 0;
  private pending: ChunkJob | null = null;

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
  private coniferMat!: THREE.MeshStandardMaterial;
  private tuftMat!: THREE.MeshStandardMaterial;
  private hillTex!: THREE.Texture;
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
  private tuftGeo!: THREE.BufferGeometry;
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

  // Endless mode scenery upgrades + per-chunk ambient life
  private unitBoxGeo!: THREE.BufferGeometry;
  private birdGeo!: THREE.BufferGeometry;
  private boatGeo!: THREE.BufferGeometry;
  private trafficGeo!: THREE.BufferGeometry;
  private soundMat!: THREE.MeshStandardMaterial;
  private serviceMat!: THREE.MeshStandardMaterial;
  private houseWallMat!: THREE.MeshStandardMaterial;
  private houseRoofMat!: THREE.MeshStandardMaterial;
  private birdMat!: THREE.MeshBasicMaterial;
  private boatMat!: THREE.MeshStandardMaterial;
  private trafficMat!: THREE.MeshStandardMaterial;
  private marshalMat!: THREE.MeshStandardMaterial;
  private serviceSignMat!: THREE.MeshBasicMaterial;
  private ambientOn = true;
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
    const rockTex = makeRockTexture(87);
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
    const detailTex = makeGroundDetailTexture(id === 'mountain' ? 137 : 131);
    this.terrainMat = new THREE.MeshStandardMaterial({
      map: detailTex,
      bumpMap: detailTex,
      bumpScale: 0.7,
      vertexColors: true,
      roughness: 1.0,
      metalness: 0.0,
    });
    const panelTex = makeConcretePanelTexture(id === 'mountain' ? 41 : 37);
    this.concreteMat = new THREE.MeshStandardMaterial({ map: panelTex, bumpMap: panelTex, bumpScale: 0.5, color: id === 'mountain' ? 0x8d9498 : 0xaaaaa4, roughness: 0.92, side: THREE.DoubleSide });
    this.poleMat = new THREE.MeshStandardMaterial({ color: 0x4a4f56, roughness: 0.6, metalness: 0.45 });
    this.bulbMat = new THREE.MeshBasicMaterial({ color: 0xfff0c4 });
    this.bushMat = makeFoliageMaterial('leaf', 0xd4d8b8);
    this.coniferMat = makeConiferMaterial(id === 'mountain' ? 0xbfd2c4 : 0xc6d6be);
    this.rockMat = new THREE.MeshStandardMaterial({
      map: rockTex,
      bumpMap: rockTex,
      bumpScale: 0.9,
      color: id === 'mountain' ? 0x93979a : 0x9a8a6a,
      roughness: 1,
      flatShading: true,
    });
    this.trunkMat = makeBarkMaterial(87);
    this.crownMat = makeFoliageMaterial('leaf');
    this.peakRockMat = new THREE.MeshStandardMaterial({ map: rockTex, bumpMap: rockTex, bumpScale: 0.8, color: 0x7d8892, roughness: 1, flatShading: true });
    this.peakSnowMat = new THREE.MeshStandardMaterial({ color: 0xf2f6fb, roughness: 0.9, flatShading: true });
    this.barnMat = new THREE.MeshStandardMaterial({ color: 0xa8442c, roughness: 0.9 });
    this.barnRoofMat = new THREE.MeshStandardMaterial({ color: 0x4a3a30, roughness: 0.9 });
    const hillTex = detailTex.clone();
    hillTex.repeat.set(26, 26);
    hillTex.needsUpdate = true;
    this.hillTex = hillTex;
    this.hillMat = new THREE.MeshStandardMaterial({ map: hillTex, bumpMap: hillTex, bumpScale: 0.4, color: 0x6f9a5c, roughness: 1 });
    // Roadside grass clumps: alpha-tested crossed cards
    const tuftTex = makeGrassTuftTexture();
    this.tuftMat = new THREE.MeshStandardMaterial({ map: tuftTex, alphaTest: 0.36, side: THREE.DoubleSide, roughness: 1.0, color: id === 'mountain' ? 0xc8d0b4 : 0xd4dfb8 });
    this.tuftMat.name = 'sway';
    this.signPostMat = new THREE.MeshStandardMaterial({ color: 0x7a8088, roughness: 0.6, metalness: 0.4 });
    this.stripMat = new THREE.MeshBasicMaterial({ color: 0xfff2cc });
    this.signMats = signTextures.map((t) => new THREE.MeshStandardMaterial({ map: t, side: THREE.DoubleSide, roughness: 0.7 }));
    this.wetMats.push(
      { mat: this.asphaltMat, rough: 0.92, color: new THREE.Color(pal.asphaltTint) },
      { mat: this.shoulderMat, rough: 0.95, color: new THREE.Color(pal.runoffColor) },
    );

    this.disposables.push(
      asphaltTex,
      detailTex,
      rockTex,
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
      this.coniferMat,
      this.rockMat,
      this.trunkMat,
      this.crownMat,
      this.peakRockMat,
      this.peakSnowMat,
      this.barnMat,
      this.barnRoofMat,
      this.hillMat,
      this.tuftMat,
      this.signPostMat,
      this.hillTex,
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
    {
      // Irregular boulder with enough faces for a faceted rock silhouette; the strata texture and
      // bump map give the faces their rock read at low cost (about 80 triangles).
      const rg = new THREE.IcosahedronGeometry(1.2, 1);
      const rp = rg.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < rp.count; i++) {
        const x = rp.getX(i);
        const y = rp.getY(i);
        const z = rp.getZ(i);
        const n = vnoise(x * 2.2 + 3.7, z * 2.2 + y * 1.6 + 1.3);
        const k = 0.8 + n * 0.42;
        rp.setXYZ(i, x * k, y * k * 0.86, z * k);
      }
      rg.computeVertexNormals();
      this.rockGeo = rg;
    }
    {
      const pine = makeAlpineSpruceGeometries();
      this.pineTrunkGeo = pine.trunk;
      this.pineCrownGeo = pine.crown;
      const tree = makeForestTreeGeometries();
      this.treeTrunkGeo = tree.trunk;
      this.treeCrownGeo = tree.crown;
    }
    this.bushGeo = makeBushGeometry();
    this.tuftGeo = makeGrassTuftGeometry();
    // Smooth displaced mountain peak (rock and snow caps both use it at different scales)
    {
      const rings = 9;
      const segs = 14;
      const pos: number[] = [];
      const uv: number[] = [];
      const idx: number[] = [];
      for (let r = 0; r <= rings; r++) {
        const t = r / rings;
        const y = t * t * (3 - 2 * t);
        const rad = Math.pow(1 - t, 0.72);
        for (let j = 0; j <= segs; j++) {
          const a = (j / segs) * Math.PI * 2;
          const n = vnoise(Math.cos(a) * 2.2 + seed2(r), Math.sin(a) * 2.2 + t * 4.1);
          const rr = rad * (0.86 + n * 0.24);
          pos.push(Math.cos(a) * rr, y, Math.sin(a) * rr);
          uv.push((j / segs) * 4, t * 3);
        }
      }
      for (let r = 0; r < rings; r++) {
        for (let j = 0; j < segs; j++) {
          const a = r * (segs + 1) + j;
          const b = a + 1;
          const c = a + segs + 1;
          const d = c + 1;
          idx.push(a, b, c, b, d, c);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      this.peakGeo = g;
    }
    // Rolling dome hill
    {
      const hg = new THREE.SphereGeometry(1, 18, 9, 0, Math.PI * 2, 0, Math.PI / 2);
      const hp = hg.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < hp.count; i++) {
        const x = hp.getX(i);
        const y = hp.getY(i);
        const z = hp.getZ(i);
        const n = vnoise(x * 1.7 + 4.1, z * 1.7 + 2.3);
        const k = 0.82 + n * 0.36 + (1 - y) * 0.12;
        hp.setXYZ(i, x * k, Math.pow(y, 0.85), z * k);
      }
      hg.computeVertexNormals();
      this.hillGeo = hg;
    }
    this.barnBodyGeo = new THREE.BoxGeometry(1, 1, 1);
    this.barnBodyGeo.translate(0, 0.5, 0);
    this.barnRoofGeo = new THREE.ConeGeometry(0.82, 1, 4);
    this.barnRoofGeo.rotateY(Math.PI / 4);
    this.barnRoofGeo.translate(0, 0.5, 0);
    this.signGeo = new THREE.PlaneGeometry(5.2, 2.6);
    this.signPostGeo = new THREE.BoxGeometry(0.14, 3.4, 0.14);
    this.signPostGeo.translate(0, 1.7, 0);
    this.stripGeo = new THREE.BoxGeometry(0.22, 0.08, 1.1);
    this.disposables.push(
      this.poleGeo,
      this.armGeo,
      this.bulbGeo,
      this.bushGeo,
      this.tuftGeo,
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

    // ---- Endless scenery upgrade prototypes ----
    const houseTex = makeTexture(128, 128, (ctx, w, h) => {
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, w, h);
      for (let j = 0; j < 2; j++) {
        for (let i = 0; i < 2; i++) {
          ctx.fillStyle = (i + j) % 2 === 0 ? '#ffd894' : '#ffefc8';
          ctx.fillRect(14 + i * 62, 18 + j * 56, 34, 30);
        }
      }
    });
    const serviceTex = makeTexture(512, 128, (ctx, w, h) => {
      ctx.fillStyle = '#0f5a36';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#f2f5f2';
      ctx.lineWidth = 8;
      ctx.strokeRect(8, 8, w - 16, h - 16);
      ctx.fillStyle = '#f2f5f2';
      ctx.font = 'bold 66px Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('SERVICES', w / 2, h / 2 - 16);
      ctx.font = 'bold 34px Arial, sans-serif';
      ctx.fillText('FUEL · FOOD · REST', w / 2, h / 2 + 36);
    });
    this.serviceSignMat = new THREE.MeshBasicMaterial({ map: serviceTex, side: THREE.DoubleSide, fog: true });
    this.soundMat = new THREE.MeshStandardMaterial({ map: houseTex, color: 0x9aa0a6, roughness: 0.85, metalness: 0.05, side: THREE.DoubleSide });
    this.serviceMat = new THREE.MeshStandardMaterial({ color: 0xb0b2b4, roughness: 0.92 });
    this.houseWallMat = new THREE.MeshStandardMaterial({
      map: houseTex,
      color: 0xd8d2c4,
      roughness: 0.9,
      emissiveMap: houseTex,
      emissive: 0xffd9a0,
      emissiveIntensity: 0.12,
    });
    this.houseRoofMat = new THREE.MeshStandardMaterial({ color: 0x8a3a2c, roughness: 0.9 });
    this.birdMat = new THREE.MeshBasicMaterial({ color: 0x262b30, side: THREE.DoubleSide, fog: true });
    this.boatMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.05 });
    this.trafficMat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.6, metalness: 0.2 });
    this.marshalMat = new THREE.MeshStandardMaterial({ color: 0xe0ddd4, roughness: 0.85 });
    this.unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
    {
      const bg = new THREE.BufferGeometry();
      bg.setAttribute('position', new THREE.Float32BufferAttribute([
        -0.55, 0.12, 0, 0, 0, 0.22, 0.55, 0.12, 0,
        -0.55, 0.12, 0, 0, 0, -0.22, 0.55, 0.12, 0,
      ], 3));
      bg.computeVertexNormals();
      this.birdGeo = bg;
      // Small sailing boat: white hull, blue cabin, mast and two crossed sails so it reads
      // as a boat from the chase view (the old single sail lay edge-on to the camera).
      const paint = (g: THREE.BufferGeometry, r: number, gr: number, b: number): THREE.BufferGeometry => {
        const ng = g.index ? g.toNonIndexed() : g;
        if (ng !== g) g.dispose();
        const n = ng.getAttribute('position').count;
        const col = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) { col[i * 3] = r; col[i * 3 + 1] = gr; col[i * 3 + 2] = b; }
        ng.setAttribute('color', new THREE.BufferAttribute(col, 3));
        if (!ng.getAttribute('uv')) ng.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
        return ng;
      };
      const boatParts: THREE.BufferGeometry[] = [];
      const hull = new THREE.BoxGeometry(1.9, 0.75, 5.4);
      hull.translate(0, 0.38, 0);
      boatParts.push(paint(hull, 0.94, 0.93, 0.9));
      const cabin = new THREE.BoxGeometry(1.15, 0.6, 1.9);
      cabin.translate(0, 1.05, -0.45);
      boatParts.push(paint(cabin, 0.24, 0.36, 0.54));
      const mast = new THREE.BoxGeometry(0.1, 6.2, 0.1);
      mast.translate(0, 3.75, 0.15);
      boatParts.push(paint(mast, 0.72, 0.68, 0.6));
      // Sail A: broad triangle facing along the boat (visible from the chase camera); Bow A
      const sailA = new THREE.BufferGeometry();
      sailA.setAttribute('position', new THREE.Float32BufferAttribute([
        0, 1.1, -1.5, -2.0, 1.1, 1.0, 0, 6.5, 0.15,
        0, 1.1, -1.5, 0, 6.5, 0.15, -2.0, 1.1, 1.0,
      ], 3));
      sailA.computeVertexNormals();
      boatParts.push(paint(sailA, 0.98, 0.97, 0.94));
      // Sail B: crossed triangle along the mast, visible from the side
      const sailB = new THREE.BufferGeometry();
      sailB.setAttribute('position', new THREE.Float32BufferAttribute([
        0, 1.1, -1.6, 0, 1.1, 2.2, 0, 6.2, 0.25,
        0, 1.1, -1.6, 0, 6.2, 0.25, 0, 1.1, 2.2,
      ], 3));
      sailB.computeVertexNormals();
      boatParts.push(paint(sailB, 0.96, 0.95, 0.92));
      this.boatGeo = mergeGeometries(boatParts, false) ?? boatParts[0];
      if (this.boatGeo !== boatParts[0]) for (const g of boatParts) g.dispose();
      // Low-poly distant car (about 200 triangles): tinted body, dark glazing band, roof slab,
      // four wheels and small lamps. The body parts are white so the instance colour tints them;
      // glazing and wheels are dark vertex colours.
      {
        const paintGeo = (g: THREE.BufferGeometry, r: number, gr: number, b: number): THREE.BufferGeometry => {
          const ng = g.index ? g.toNonIndexed() : g;
          if (ng !== g) g.dispose();
          const n = ng.getAttribute('position').count;
          const cols = new Float32Array(n * 3);
          for (let i = 0; i < n; i++) {
            cols[i * 3] = r;
            cols[i * 3 + 1] = gr;
            cols[i * 3 + 2] = b;
          }
          ng.setAttribute('color', new THREE.BufferAttribute(cols, 3));
          if (!ng.getAttribute('uv')) ng.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
          return ng;
        };
        const parts: THREE.BufferGeometry[] = [];
        const body = new THREE.BoxGeometry(1.78, 0.5, 4.15);
        body.translate(0, 0.58, 0);
        parts.push(paintGeo(body, 1, 1, 1));
        const lower = new THREE.BoxGeometry(1.82, 0.16, 4.22);
        lower.translate(0, 0.3, 0);
        parts.push(paintGeo(lower, 0.62, 0.62, 0.64));
        const glassBand = new THREE.BoxGeometry(1.58, 0.36, 2.25);
        glassBand.translate(0, 1.02, -0.12);
        parts.push(paintGeo(glassBand, 0.1, 0.14, 0.19));
        const roof = new THREE.BoxGeometry(1.44, 0.07, 1.62);
        roof.translate(0, 1.235, -0.18);
        parts.push(paintGeo(roof, 1, 1, 1));
        for (const sx of [-0.82, 0.82]) {
          for (const wz of [-1.32, 1.32]) {
            const wg = new THREE.CylinderGeometry(0.32, 0.32, 0.22, 7);
            wg.rotateZ(Math.PI / 2);
            wg.translate(sx, 0.32, wz);
            parts.push(paintGeo(wg, 0.035, 0.035, 0.04));
          }
        }
        for (const sx of [-0.55, 0.55]) {
          const hl = new THREE.BoxGeometry(0.32, 0.12, 0.04);
          hl.translate(sx, 0.66, -2.08);
          parts.push(paintGeo(hl, 0.95, 0.93, 0.8));
          const tl = new THREE.BoxGeometry(0.34, 0.12, 0.04);
          tl.translate(sx, 0.68, 2.08);
          parts.push(paintGeo(tl, 0.72, 0.07, 0.06));
        }
        this.trafficGeo = mergeGeometries(parts, false) ?? parts[0];
        for (const p of parts) if (p !== this.trafficGeo) p.dispose();
      }
    }
    this.disposables.push(
      houseTex, serviceTex, this.serviceSignMat, this.soundMat, this.serviceMat, this.houseWallMat,
      this.houseRoofMat, this.birdMat, this.boatMat, this.trafficMat, this.marshalMat, this.unitBoxGeo,
      this.birdGeo, this.boatGeo, this.trafficGeo,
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

    const from = Math.max(0, Math.floor(carS / chunkLen));
    // Cancel an unfinished chunk that has fallen outside the live range
    if (this.pending && (this.pending.chunk.k < minK || this.pending.chunk.k > maxK)) {
      this.unloadChunk(this.pending.chunk);
      this.pending = null;
    }
    const nextMissing = (): number => {
      for (let k = from; k <= maxK; k++) if (!this.chunks.has(k)) return k;
      for (let k = from - 1; k >= minK; k--) if (!this.chunks.has(k)) return k;
      return -1;
    };

    // Build one stage at a time. A stage is a small piece of a chunk (colliders, road, terrain,
    // scenery, extras, ambient), so no frame spends more than a few milliseconds on streaming.
    // `hardCapMs` also limits synchronous fills (mode start, recovery) so one frame never takes
    // more than about 10 ms + one small stage.
    const hardCapMs = Math.min(budgetMs, 9);
    let built = 0;
    let didWork = false;
    let workMs = 0;
    let guard = 0;
    while (built < maxBuild && guard++ < 128) {
      if (!this.pending) {
        if (didWork && performance.now() - t0 > hardCapMs) break;
        const k = nextMissing();
        if (k < 0) break;
        this.pending = this.startChunk(k);
      }
      if (didWork && performance.now() - t0 > hardCapMs) break;
      workMs += this.advanceChunk(this.pending);
      didWork = true;
      if (!this.pending) built++;
    }
    this.lastBuildMs = didWork ? workMs : 0;
    if (workMs > this.maxBuildMs) this.maxBuildMs = workMs;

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

  private startChunk(k: number): ChunkJob {
    const C = this.def.chunkSamples;
    const i0 = k * C;
    const i1 = (k + 1) * C;
    this.ensureSamples(i1);
    const group = new THREE.Group();
    const chunk: Chunk = { k, group, body: this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed()), colliders: [], geometries: [], instanced: [], meshes: [] };
    this.chunks.set(k, chunk);
    this.group.add(group);
    const seedBase = this.def.id === 'highway' ? 0x51a7 : this.def.id === 'mountain' ? 0x3b0c : 0x5ce1;
    return {
      chunk,
      i0,
      i1,
      stage: 0,
      sceneRng: mulberry32(seedBase + k * 7919),
      ambRng: mulberry32(0x9e37 + k * 4409),
      totalMs: 0,
    };
  }

  /** Advance the pending chunk by exactly one stage and return the time that stage took. */
  private readonly stageMaxMs = new Array<number>(8).fill(0);
  private maxStageIdx = -1;

  private advanceChunk(job: ChunkJob): number {
    const { chunk, i0, i1 } = job;
    const stageIdx = job.stage;
    const t0 = performance.now();
    switch (job.stage) {
      case 0:
        this.buildColliders(chunk, i0, i1);
        break;
      case 1:
        this.buildRoadAndBarriers(chunk, i0, i1);
        break;
      case 2:
        this.buildTerrain(chunk, i0, i1);
        break;
      case 3:
        this.buildTunnelAndOverpass(chunk, i0, i1);
        break;
      case 4:
        this.buildSceneryBase(chunk, i0, i1, job.sceneRng);
        break;
      case 5:
        this.buildSceneryStageA(chunk, i0, i1, job.sceneRng);
        break;
      case 6:
        this.buildSceneryStageB(chunk, i0, i1, job.sceneRng);
        break;
      case 7:
        this.buildChunkAmbient(chunk, i0, i1, job.ambRng);
        break;
    }
    job.stage++;
    const ms = performance.now() - t0;
    job.totalMs += ms;
    if (ms > this.stageMaxMs[stageIdx]) this.stageMaxMs[stageIdx] = ms;
    if (ms > this.maxStageMs) {
      this.maxStageMs = ms;
      this.maxStageIdx = stageIdx;
    }
    if (job.stage >= 8) {
      this.pending = null;
      this.chunksBuilt++;
      this.lastChunkMs = job.totalMs;
      if (job.totalMs > this.maxChunkMs) this.maxChunkMs = job.totalMs;
    }
    return ms;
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
    const dm = cardDepthMaterial(mat);
    if (dm) mesh.customDepthMaterial = dm;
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
    const uvs = new Float32Array(rows * nc * 2);
    const indices = new Uint32Array((rows - 1) * (nc - 1) * 6);
    const cBase = new THREE.Color(pal.groundColor);
    const cAccent = new THREE.Color(pal.groundAccent);
    const cSnow = new THREE.Color(0xf2f6fb);
    const tmp = new THREE.Color();
    let p = 0;
    let ci = 0;
    let ui = 0;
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
        uvs[ui++] = x / 5.5;
        uvs[ui++] = z / 5.5;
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
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.computeVertexNormals();
    this.addMesh(chunk, geo, this.terrainMat, { receive: true });
  }

  // =============================================================================================
  // Scenery
  // =============================================================================================

  private buildSceneryBase(chunk: Chunk, i0: number, i1: number, rng: () => number): void {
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
      // Roadside trees and grass clumps for depth along the motorway
      const htrunks: InstanceItem[] = [];
      const hcrowns: InstanceItem[] = [];
      const hgreens = [new THREE.Color(0.85, 1, 0.8), new THREE.Color(0.72, 0.92, 0.72), new THREE.Color(0.95, 0.98, 0.74), new THREE.Color(0.7, 0.88, 0.86)];
      for (let n = 0; n < 5; n++) {
        const i = i0 + Math.floor(rng() * (i1 - i0));
        const s = this.samples[i];
        const side = n % 2 === 0 ? 1 : -1;
        const lat = side * (this.barrierOffset + 11 + rng() * 46);
        const x = s.x + s.rx * lat + (rng() - 0.5) * 4;
        const z = s.z + s.rz * lat + (rng() - 0.5) * 4;
        const y = this.terrainY(s, lat) - 0.15;
        const sc = 0.7 + rng() * 0.65;
        const col = hgreens[Math.floor(rng() * hgreens.length)];
        htrunks.push({ x, y, z, yaw: rng() * 6, sx: sc, sy: sc * (0.85 + rng() * 0.35), sz: sc });
        hcrowns.push({ x, y, z, yaw: rng() * 6, sx: sc, sy: sc * (0.85 + rng() * 0.35), sz: sc, color: col });
      }
      this.addInstanced(chunk, this.treeTrunkGeo, this.trunkMat, htrunks, true);
      this.addInstanced(chunk, this.treeCrownGeo, this.crownMat, hcrowns, true);
      const tufts: InstanceItem[] = [];
      for (let n = 0; n < 26; n++) {
        const i = i0 + Math.floor(rng() * (i1 - i0));
        const s = this.samples[i];
        const side = rng() < 0.5 ? 1 : -1;
        const lat = side * (this.barrierOffset + 0.5 + rng() * 5.5);
        const x = s.x + s.rx * lat;
        const z = s.z + s.rz * lat;
        const sc = 0.8 + rng() * 1.1;
        tufts.push({ x, y: this.terrainY(s, lat) - 0.03, z, yaw: rng() * 3, sx: sc, sy: sc * (0.8 + rng() * 0.6), sz: sc });
      }
      this.addInstanced(chunk, this.tuftGeo, this.tuftMat, tufts);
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
      this.addInstanced(chunk, this.pineCrownGeo, this.coniferMat, crowns, true);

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
      const mtufts: InstanceItem[] = [];
      for (let n = 0; n < 34; n++) {
        const i = i0 + Math.floor(rng() * (i1 - i0));
        const s = this.samples[i];
        const side = rng() < 0.6 ? -1 : 1;
        const lat = side * (this.barrierOffset + 0.5 + rng() * 7);
        const x = s.x + s.rx * lat;
        const z = s.z + s.rz * lat;
        const sc = 0.7 + rng() * 0.9;
        mtufts.push({ x, y: this.terrainY(s, lat) - 0.03, z, yaw: rng() * 3, sx: sc, sy: sc * (0.7 + rng() * 0.5), sz: sc });
      }
      this.addInstanced(chunk, this.tuftGeo, this.tuftMat, mtufts);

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
          caps.push({ x, y: y + h * 0.78, z, yaw: rng() * 6, sx: w * 0.24, sy: h * 0.22 + 0.5, sz: w * 0.24 });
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
    const stufts: InstanceItem[] = [];
    for (let n = 0; n < 40; n++) {
      const i = i0 + Math.floor(rng() * (i1 - i0));
      const s = this.samples[i];
      const side = rng() < 0.5 ? 1 : -1;
      const lat = side * (this.barrierOffset + 0.5 + rng() * 6);
      const x = s.x + s.rx * lat;
      const z = s.z + s.rz * lat;
      const y = this.terrainY(s, lat);
      if (y < waterY + 0.8) continue;
      const sc = 0.8 + rng() * 1.0;
      stufts.push({ x, y: y - 0.03, z, yaw: rng() * 3, sx: sc, sy: sc * (0.8 + rng() * 0.5), sz: sc });
    }
    this.addInstanced(chunk, this.tuftGeo, this.tuftMat, stufts);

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

  /** Scenery extras, first slice (highway sound barrier + gantry, mountain cliffs, scenic extras). */
  private buildSceneryStageA(chunk: Chunk, i0: number, i1: number, rng: () => number): void {
    if (this.def.id === 'highway') this.buildHighwayExtras(chunk, i0, i1, rng, 0);
    else if (this.def.id === 'mountain') this.buildMountainExtras(chunk, i0, i1, rng);
    else this.buildScenicExtras(chunk, i0, i1, rng);
  }

  /** Scenery extras, second slice (highway service area, parallel carriageway, horizon hills). */
  private buildSceneryStageB(chunk: Chunk, i0: number, i1: number, rng: () => number): void {
    if (this.def.id === 'highway') this.buildHighwayExtras(chunk, i0, i1, rng, 1);
  }

  // =============================================================================================
  // Endless scenery upgrades (motorway, mountain and countryside detail) and ambient life
  // =============================================================================================

  /** Ribbon whose vertices follow the terrain surface (or the road plane) with texture UVs. */
  private surfaceRibbon(i0: number, i1: number, latA: number, latB: number, useTerrain: boolean, yOff: number, vScale: number): THREE.BufferGeometry {
    const rows = i1 - i0 + 1;
    const positions = new Float32Array(rows * 2 * 3);
    const uvs = new Float32Array(rows * 2 * 2);
    const indices: number[] = [];
    for (let r = 0; r < rows; r++) {
      const s = this.samples[i0 + r];
      for (let k = 0; k < 2; k++) {
        const lat = k === 0 ? latA : latB;
        const x = s.x + s.rx * lat;
        const z = s.z + s.rz * lat;
        const y = useTerrain ? this.terrainY(s, lat) + yOff : s.y + lat * s.bank + yOff;
        const p = (r * 2 + k) * 3;
        positions[p] = x;
        positions[p + 1] = y;
        positions[p + 2] = z;
        const q = (r * 2 + k) * 2;
        uvs[q] = lat / 6;
        uvs[q + 1] = s.s / vScale;
      }
      if (r < rows - 1) {
        const a = r * 2;
        indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    g.setIndex(indices);
    g.computeVertexNormals();
    return g;
  }

  /** Vertical panel wall that follows the barrier line (sound barriers on the motorway). */
  private panelWall(i0: number, i1: number, side: number, latOff: number, yBase: number, height: number): THREE.BufferGeometry {
    const rows = i1 - i0 + 1;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const lat = side * (this.barrierOffset + this.barrierThickness + latOff);
    for (let r = 0; r < rows; r++) {
      const s = this.samples[i0 + r];
      const x = s.x + s.rx * lat;
      const z = s.z + s.rz * lat;
      const yb = s.y + lat * s.bank - 0.04 + yBase;
      positions.push(x, yb, z, x, yb + height, z);
      const u = s.s / 3.2;
      uvs.push(u, 0, u, height / 2.4);
      if (r < rows - 1) {
        const a = r * 2;
        if (side > 0) indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        else indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(indices);
    g.computeVertexNormals();
    return g;
  }

  private buildHighwayExtras(chunk: Chunk, i0: number, i1: number, rng: () => number, part: 0 | 1 = 0): void {
    const bo = this.barrierOffset;
    const bt = this.barrierThickness;
    const hasTunnel = this.samples[i0].tunnel || this.samples[i1].tunnel;
    // ---- Sound barriers along both verges (2.5 m panel wall on the barrier) ----
    if (!hasTunnel) {
      // Sound barrier on the +1 verge only: the -1 verge stays open so the parallel carriageway
      // and its distant traffic are visible from the cockpit and chase camera.
      const hL = 2.5;
      this.addMesh(chunk, this.panelWall(i0, i1, 1, 0.18, this.barrierHeight, hL), this.soundMat, { cast: true, receive: true });
      const posts: InstanceItem[] = [];
      for (let i = i0; i <= i1; i += 4) {
        const s = this.samples[i];
        const lat = bo + bt + 0.16;
        posts.push({
          x: s.x + s.rx * lat, y: s.y + lat * s.bank - 0.04 + this.barrierHeight + hL * 0.5, z: s.z + s.rz * lat,
          yaw: Math.atan2(-s.tx, -s.tz), sx: 0.18, sy: hL + 0.16, sz: 0.18,
        });
      }
      this.addInstanced(chunk, this.unitBoxGeo, this.poleMat, posts);
    }

    // ---- Overhead sign gantries every third chunk ----
    if (chunk.k % 3 === 1) {
      const i = Math.round((i0 + i1) / 2);
      const s = this.samples[i];
      const yaw = Math.atan2(-s.tx, -s.tz);
      const span = (bo + 1.4) * 2;
      const items: InstanceItem[] = [];
      for (const side of [-1, 1]) {
        const lat = side * (bo + 1.4);
        items.push({ x: s.x + s.rx * lat, y: s.y + 3.5, z: s.z + s.rz * lat, yaw, sx: 0.42, sy: 7.2, sz: 0.42 });
      }
      items.push({ x: s.x, y: s.y + 6.9, z: s.z, yaw, sx: span + 0.5, sy: 0.55, sz: 0.45 });
      items.push({ x: s.x, y: s.y + 6.1, z: s.z, yaw, sx: span, sy: 0.28, sz: 0.28 });
      this.addInstanced(chunk, this.unitBoxGeo, this.poleMat, items, true);
      for (const lat of [-2.0, 2.0]) {
        const sign = new THREE.Mesh(this.signGeo, this.signMats[(chunk.k + (lat > 0 ? 1 : 0)) % this.signMats.length]);
        sign.position.set(s.x + s.rx * lat, s.y + 5.6, s.z + s.rz * lat);
        sign.rotation.y = yaw;
        sign.scale.set(0.72, 0.61, 1);
        chunk.group.add(sign);
        chunk.meshes.push(sign);
      }
    }

    if (part === 0) return;

    // ---- Service areas (apron, building, fuel canopy and a totem sign) every seventh chunk ----
    if (chunk.k % 7 === 3) {
      const i = Math.round((i0 + i1) / 2);
      const s = this.samples[i];
      const side = Math.floor(chunk.k / 7) % 2 === 0 ? 1 : -1;
      const yaw = Math.atan2(-s.tz, s.tx);
      const y0 = s.y - 0.32;
      const conc: InstanceItem[] = [];
      const wall: InstanceItem[] = [];
      const roof: InstanceItem[] = [];
      const pole: InstanceItem[] = [];
      const put = (arr: InstanceItem[], w: number, h: number, d: number, lat: number, up: number) => {
        arr.push({
          x: s.x + s.rx * (side * lat), y: y0 + up, z: s.z + s.rz * (side * lat),
          yaw, sx: w, sy: h, sz: d,
        });
      };
      put(conc, 30, 0.26, 24, bo + 16, 0.13);
      put(wall, 11, 4.4, 8, bo + 21, 2.2);
      put(roof, 12, 0.45, 9, bo + 21, 4.6);
      put(conc, 12, 0.35, 7, bo + 10.5, 5.0);
      for (const dx of [-4.6, 4.6]) {
        for (const dz of [-2.4, 2.4]) {
          pole.push({
            x: s.x + s.tx * dx + s.rx * (side * (bo + 10.5 + dz)), y: y0 + 2.5,
            z: s.z + s.tz * dx + s.rz * (side * (bo + 10.5 + dz)), yaw, sx: 0.32, sy: 5.0, sz: 0.32,
          });
        }
      }
      put(pole, 0.3, 4.4, 0.3, bo + 5.0, 2.2);
      this.addInstanced(chunk, this.unitBoxGeo, this.concreteMat, conc, true);
      this.addInstanced(chunk, this.unitBoxGeo, this.houseWallMat, wall, true);
      this.addInstanced(chunk, this.unitBoxGeo, this.houseRoofMat, roof, true);
      this.addInstanced(chunk, this.unitBoxGeo, this.poleMat, pole);
      const totem = new THREE.Mesh(this.signGeo, this.serviceSignMat);
      totem.position.set(s.x + s.rx * (side * (bo + 5.0)), y0 + 4.9, s.z + s.rz * (side * (bo + 5.0)));
      totem.rotation.y = Math.atan2(-s.tx, -s.tz);
      totem.scale.set(0.85, 0.72, 1);
      chunk.group.add(totem);
      chunk.meshes.push(totem);
    }

    // ---- Parallel carriageway on the far side with distant traffic (ambient mesh moves on it) ----
    {
      const strip = this.surfaceRibbon(i0, i1, -(bo + 4.2), -(bo + 10.6), true, 0.07, 6);
      this.addMesh(chunk, strip, this.asphaltMat, { receive: true });
      const edge = this.surfaceRibbon(i0, i1, -(bo + 4.25), -(bo + 4.4), true, 0.09, 4);
      this.addMesh(chunk, edge, this.lineMat);
    }

    // ---- Hills on the horizon ----
    {
      const hills: InstanceItem[] = [];
      const i = Math.round((i0 + i1) / 2);
      const s = this.samples[i];
      for (const side of [-1, 1]) {
        for (let n = 0; n < 2; n++) {
          const lat = side * (150 + rng() * 110);
          const w = 120 + rng() * 90;
          const h = 26 + rng() * 34;
          hills.push({
            x: s.x + s.rx * lat + (rng() - 0.5) * 40,
            y: s.y - 10,
            z: s.z + s.rz * lat + (rng() - 0.5) * 40,
            yaw: rng() * 6, sx: w, sy: h, sz: w * (0.7 + rng() * 0.5),
          });
        }
      }
      this.addInstanced(chunk, this.hillGeo, this.hillMat, hills);
    }
  }

  private buildMountainExtras(chunk: Chunk, i0: number, i1: number, rng: () => number): void {
    const bo = this.barrierOffset;
    // ---- Rock faces on the uphill side: big instanced boulders forming a cliff wall ----
    const rocks: InstanceItem[] = [];
    for (let i = i0; i < i1; i += 2) {
      const s = this.samples[i];
      const lat = -(bo + 2.5 + rng() * 5.5);
      const x = s.x + s.rx * lat + (rng() - 0.5) * 1.5;
      const z = s.z + s.rz * lat + (rng() - 0.5) * 1.5;
      const y = this.terrainY(s, lat);
      const sy = 5 + rng() * 8;
      rocks.push({ x, y: y + sy * 0.18, z, yaw: rng() * 6, sx: 3.4 + rng() * 4.4, sy, sz: 2.6 + rng() * 3.2 });
    }
    this.addInstanced(chunk, this.rockGeo, this.rockMat, rocks, true);

    // ---- Valley-side marker posts (red snow poles) ----
    const posts: InstanceItem[] = [];
    for (let i = i0; i <= i1; i += 5) {
      const s = this.samples[i];
      const lat = bo + 1.1;
      posts.push({ x: s.x + s.rx * lat, y: s.y + lat * s.bank + 0.35, z: s.z + s.rz * lat, yaw: 0, sx: 0.12, sy: 1.3, sz: 0.12 });
    }
    this.addInstanced(chunk, this.unitBoxGeo, this.houseRoofMat, posts);

    // ---- Marshal posts every third chunk on the valley side ----
    if (chunk.k % 3 === 1) {
      const i = Math.round((i0 + i1) / 2);
      const s = this.samples[i];
      const lat = bo + 2.2;
      const x = s.x + s.rx * lat;
      const z = s.z + s.rz * lat;
      const y = this.terrainY(s, lat) - 0.35;
      const yaw = Math.atan2(-s.tz, s.tx);
      this.addInstanced(chunk, this.unitBoxGeo, this.marshalMat, [
        { x, y: y + 0.2, z, yaw, sx: 2.0, sy: 0.4, sz: 1.7 },
        { x, y: y + 1.4, z, yaw, sx: 1.7, sy: 2.0, sz: 1.4 },
      ], true);
      this.addInstanced(chunk, this.unitBoxGeo, this.houseRoofMat, [
        { x, y: y + 2.56, z, yaw, sx: 2.1, sy: 0.14, sz: 1.8 },
      ]);
      this.addInstanced(chunk, this.unitBoxGeo, this.poleMat, [
        { x: x + s.tx * 0.9, y: y + 3.6, z: z + s.tz * 0.9, yaw, sx: 0.09, sy: 4.2, sz: 0.09 },
      ]);
    }

    // ---- Extra peaks across the valley for depth ----
    if (chunk.k % 2 === 0) {
      const i = Math.round((i0 + i1) / 2);
      const s = this.samples[i];
      const bases: InstanceItem[] = [];
      const caps: InstanceItem[] = [];
      for (let n = 0; n < 2; n++) {
        const lat = bo + 120 + rng() * 140;
        const x = s.x + s.rx * lat + (rng() - 0.5) * 50;
        const z = s.z + s.rz * lat + (rng() - 0.5) * 50;
        let minD = 1e9;
        for (let j = 0; j < this.samples.length; j += 2) {
          const q = this.samples[j];
          minD = Math.min(minD, Math.hypot(q.x - x, q.z - z));
        }
        const w = 46 + rng() * 40;
        if (minD < w + 20) continue;
        const h = 80 + rng() * 70;
        bases.push({ x, y: s.y - 60, z, yaw: rng() * 6, sx: w, sy: h, sz: w });
        caps.push({ x, y: s.y - 60 + h * 0.68, z, yaw: rng() * 6, sx: w * 0.32, sy: h * 0.32 + 0.5, sz: w * 0.32 });
      }
      this.addInstanced(chunk, this.peakGeo, this.peakRockMat, bases);
      this.addInstanced(chunk, this.peakGeo, this.peakSnowMat, caps);
    }
  }

  private buildScenicExtras(chunk: Chunk, i0: number, i1: number, rng: () => number): void {
    const bo = this.barrierOffset;
    const waterY = this.def.waterY ?? -10;
    const iM = Math.round((i0 + i1) / 2);
    const sm = this.samples[iM];

    // ---- Rural lane beside the road for distant traffic ----
    {
      const strip = this.surfaceRibbon(i0, i1, -(bo + 3.0), -(bo + 7.0), true, 0.06, 6);
      this.addMesh(chunk, strip, this.shoulderMat, { receive: true });
    }

    // ---- Hedgerows along the field boundaries ----
    const hedges: InstanceItem[] = [];
    for (let n = 0; n < 5; n++) {
      const i = i0 + Math.floor(rng() * (i1 - i0));
      const s = this.samples[i];
      const lat = -(bo + 10 + rng() * 34);
      const x = s.x + s.rx * lat;
      const z = s.z + s.rz * lat;
      const y = this.terrainY(s, lat);
      if (y < waterY + 1.2) continue;
      hedges.push({ x, y: y + 0.55, z, yaw: rng() * 6, sx: 2.6 + rng() * 1.8, sy: 0.9 + rng() * 0.4, sz: 1.2 + rng() * 0.6 });
    }
    if (hedges.length) this.addInstanced(chunk, this.bushGeo, this.bushMat, hedges);

    // ---- Shore rocks on coastal stretches ----
    let maxCoast = 0;
    for (let i = i0; i <= i1; i++) maxCoast = Math.max(maxCoast, this.samples[i].coastK);
    if (maxCoast > 0.35) {
      const rocks: InstanceItem[] = [];
      for (let n = 0; n < 5; n++) {
        const i = i0 + Math.floor(rng() * (i1 - i0));
        const s = this.samples[i];
        const lat = bo + 26 + rng() * 70;
        const y = this.terrainY(s, lat);
        if (y > waterY + 2.5) continue;
        rocks.push({
          x: s.x + s.rx * lat, y: Math.max(y, waterY - 0.4) + 0.5, z: s.z + s.rz * lat,
          yaw: rng() * 6, sx: 1.4 + rng() * 2.6, sy: 1.0 + rng() * 1.8, sz: 1.4 + rng() * 2.6,
        });
      }
      if (rocks.length) this.addInstanced(chunk, this.rockGeo, this.rockMat, rocks, true);
    }

    // ---- Villages: a cluster of cottages with a small church tower every fifth chunk ----
    if (chunk.k % 5 === 2) {
      const side = -1;
      const yaw0 = Math.atan2(-sm.tz, sm.tx);
      const count = 4 + Math.floor(rng() * 3);
      const placeHouse = (latOff: number, along: number, w: number, d: number, h: number) => {
        const lat = side * (bo + latOff);
        const x = sm.x + sm.rx * lat + sm.tx * along;
        const z = sm.z + sm.rz * lat + sm.tz * along;
        const y = this.terrainY(sm, lat) - 0.15;
        if (y < waterY + 1.4) return;
        const yaw = yaw0 + (rng() - 0.5) * 0.7;
        const body = new THREE.Mesh(this.barnBodyGeo, this.houseWallMat);
        body.position.set(x, y, z);
        body.rotation.y = yaw;
        body.scale.set(w, h, d);
        body.castShadow = true;
        chunk.group.add(body);
        chunk.meshes.push(body);
        const rf = new THREE.Mesh(this.barnRoofGeo, this.houseRoofMat);
        rf.position.set(x, y + h, z);
        rf.rotation.y = yaw + Math.PI / 4;
        rf.scale.set(w * 1.08, 2.6 + rng() * 1.2, d * 1.08);
        rf.castShadow = true;
        chunk.group.add(rf);
        chunk.meshes.push(rf);
      };
      for (let n = 0; n < count; n++) {
        placeHouse(24 + rng() * 30, (rng() - 0.5) * 16, 7 + rng() * 3, 5.5 + rng() * 2, 3.2 + rng() * 1.4);
      }
      const tLat = side * (bo + 40);
      const tx = sm.x + sm.rx * tLat;
      const tz = sm.z + sm.rz * tLat;
      const ty = this.terrainY(sm, tLat) - 0.15;
      if (ty > waterY + 1.6) {
        const tower = new THREE.Mesh(this.barnBodyGeo, this.marshalMat);
        tower.position.set(tx, ty, tz);
        tower.rotation.y = yaw0;
        tower.scale.set(4.2, 11, 4.2);
        tower.castShadow = true;
        chunk.group.add(tower);
        chunk.meshes.push(tower);
        const spire = new THREE.Mesh(this.barnRoofGeo, this.houseRoofMat);
        spire.position.set(tx, ty + 11, tz);
        spire.rotation.y = yaw0 + Math.PI / 4;
        spire.scale.set(4.6, 6.5, 4.6);
        spire.castShadow = true;
        chunk.group.add(spire);
        chunk.meshes.push(spire);
      }
    }
  }

  // ---- Per-chunk ambient life: birds on every mode, distant traffic on a parallel lane, boats on water ----

  private trafficLaneLat(lane: number): number {
    const bo = this.barrierOffset;
    if (this.def.id === 'highway') return -(bo + (lane === 0 ? 5.3 : 9.4));
    if (this.def.id === 'mountain') return -(bo + (lane === 0 ? 4.3 : 6.0));
    return -(bo + (lane === 0 ? 3.6 : 5.4));
  }

  private buildChunkAmbient(chunk: Chunk, i0: number, i1: number, rng: () => number): void {
    const C = i1 - i0;
    const mid = Math.round((i0 + i1) / 2);
    const sm = this.samples[mid];
    const amb: ChunkAmbient = { i0, C };

    // Birds: a small flock circling above the chunk (all three modes)
    {
      const n = 6;
      const mesh = new THREE.InstancedMesh(this.birdGeo, this.birdMat, n);
      mesh.frustumCulled = false;
      mesh.name = 'endlessBirds';
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      chunk.group.add(mesh);
      chunk.instanced.push(mesh);
      amb.birds = { mesh, cx: sm.x, cy: sm.y + 24 + rng() * 8, cz: sm.z, n, seed: rng() * 6.28, radius: 9 + rng() * 9 };
    }

    // Distant traffic: cars moving along the parallel lane (never on the race road)
    {
      const items: Array<{ u: number; speed: number; dir: number; lat: number }> = [];
      const baseSpeed = this.def.id === 'highway' ? 22 : this.def.id === 'mountain' ? 11 : 15;
      for (let lane = 0; lane < 2; lane++) {
        const lat = this.trafficLaneLat(lane);
        for (let k = 0; k < 2; k++) {
          items.push({ u: (k / 2 + rng() * 0.3) % 1, speed: baseSpeed + rng() * 8, dir: lane === 0 ? 1 : -1, lat });
        }
      }
      const mesh = new THREE.InstancedMesh(this.trafficGeo, this.trafficMat, items.length);
      mesh.frustumCulled = false;
      mesh.name = 'endlessTraffic';
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      const cols = [0xc0392b, 0x2c3e50, 0xd9d9d9, 0x2980b9, 0x7f8c8d, 0xe0b53d];
      for (let k = 0; k < items.length; k++) mesh.setColorAt(k, new THREE.Color(cols[(chunk.k + k) % cols.length]));
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      chunk.group.add(mesh);
      chunk.instanced.push(mesh);
      amb.traffic = { mesh, items };
    }

    // Boats: only on scenic coastal stretches, out on the water away from the shore
    if (this.def.id === 'scenic' && this.def.waterY !== undefined) {
      let maxCoast = 0;
      let iCoast = mid;
      for (let i = i0; i <= i1; i++) {
        if (this.samples[i].coastK > maxCoast) {
          maxCoast = this.samples[i].coastK;
          iCoast = i;
        }
      }
      if (maxCoast > 0.3) {
        const waterY = this.def.waterY;
        const cands: number[] = [];
        for (let i = i0; i <= i1; i++) if (this.samples[i].coastK > 0.5) cands.push(i);
        const picks = cands.length
          ? [cands[Math.min(cands.length - 1, Math.round((cands.length - 1) * 0.78))], cands[Math.round((cands.length - 1) * 0.4)]]
          : [iCoast, iCoast];
        const items: Array<{ x: number; z: number; yaw: number; phase: number; speed: number; tx: number; tz: number }> = [];
        for (let k = 0; k < 2; k++) {
          const sc = this.samples[picks[k]];
          // Close enough to the shore to stay in the chase view, well out on the water
          const lat = this.barrierOffset + 31 + k * 13 + rng() * 8;
          const y = this.terrainY(sc, lat);
          if (y > waterY - 0.6) continue;
          items.push({
            x: sc.x + sc.rx * lat,
            z: sc.z + sc.rz * lat,
            yaw: Math.atan2(sc.tx, sc.tz) + (rng() - 0.5) * 1.2,
            phase: rng() * 6.28,
            speed: 0.6 + rng() * 1.2,
            tx: sc.tx,
            tz: sc.tz,
          });
        }
        if (items.length) {
          const mesh = new THREE.InstancedMesh(this.boatGeo, this.boatMat, items.length);
          mesh.frustumCulled = false;
          mesh.name = 'endlessBoats';
          mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          chunk.group.add(mesh);
          chunk.instanced.push(mesh);
          amb.boats = { mesh, items };
        }
      }
    }
    chunk.ambient = amb;
  }

  /** Toggle endless ambient life (graphics preset / user setting). */
  setAmbient(on: boolean): void {
    this.ambientOn = on;
    for (const ch of this.chunks.values()) {
      const a = ch.ambient;
      if (!a) continue;
      if (a.birds) a.birds.mesh.visible = on;
      if (a.traffic) a.traffic.mesh.visible = on;
      if (a.boats) a.boats.mesh.visible = on;
    }
  }

  /**
   * Animate the ambient life of the live chunks (birds, distant traffic, boats). Only chunks that
   * exist are touched; unloaded chunks and their ambient meshes are gone, so it stops cleanly.
   */
  animate(dt: number, time: number, carPos?: THREE.Vector3): void {
    if (!this.ambientOn) return;
    const step = Math.min(0.05, dt);
    const m = _em;
    const q = _eq;
    const p = _ep;
    const sc = _es;
    const e = _ee;
    const qe = _eqe;
    const up = _eup;
    for (const ch of this.chunks.values()) {
      const a = ch.ambient;
      if (!a) continue;
      if (carPos) {
        const sm = this.samples[a.i0 + Math.round(a.C / 2)];
        const dx = sm.x - carPos.x;
        const dz = sm.z - carPos.z;
        if (dx * dx + dz * dz > 420 * 420) continue;
      }
      if (a.birds) {
        const b = a.birds;
        for (let i = 0; i < b.n; i++) {
          const ang = b.seed + i * 0.9 + time * (0.22 + (i % 3) * 0.04) * (i % 2 === 0 ? 1 : -1);
          const r = b.radius * (0.7 + (i % 4) * 0.14);
          p.set(b.cx + Math.cos(ang) * r, b.cy + Math.sin(ang * 2.1 + i) * 1.6, b.cz + Math.sin(ang) * r);
          e.set(0, -ang + Math.PI, Math.sin(time * 6 + i) * 0.25, 'YXZ');
          q.setFromEuler(e);
          sc.set(0.75 + 0.25 * Math.sin(time * 7 + i * 1.3), 1, 1);
          m.compose(p, q, sc);
          b.mesh.setMatrixAt(i, m);
        }
        b.mesh.instanceMatrix.needsUpdate = true;
      }
      if (a.traffic) {
        const tr = a.traffic;
        const mode = this.def.id;
        const chunkLen = a.C * this.spacing;
        for (let i = 0; i < tr.items.length; i++) {
          const c = tr.items[i];
          c.u += (c.dir * c.speed * step) / chunkLen;
          if (c.u > 1) c.u -= 1;
          if (c.u < 0) c.u += 1;
          const fi = c.u * a.C;
          const r0 = Math.floor(fi);
          const f = fi - r0;
          const ia = Math.min(this.samples.length - 1, a.i0 + r0);
          const ib = Math.min(this.samples.length - 1, ia + 1);
          const sa = this.samples[ia];
          const sb = this.samples[ib];
          const ax = sa.x + sa.rx * c.lat;
          const az = sa.z + sa.rz * c.lat;
          const bx = sb.x + sb.rx * c.lat;
          const bz = sb.z + sb.rz * c.lat;
          const x = ax + (bx - ax) * f;
          const z = az + (bz - az) * f;
          const ya = mode === 'mountain' ? sa.y + c.lat * sa.bank - 0.24 : this.terrainY(sa, c.lat) + 0.08;
          const yb = mode === 'mountain' ? sb.y + c.lat * sb.bank - 0.24 : this.terrainY(sb, c.lat) + 0.08;
          p.set(x, ya + (yb - ya) * f, z);
          q.setFromAxisAngle(up, Math.atan2(ax - bx, az - bz) + (c.dir < 0 ? Math.PI : 0));
          sc.set(1, 1, 1);
          m.compose(p, q, sc);
          tr.mesh.setMatrixAt(i, m);
        }
        tr.mesh.instanceMatrix.needsUpdate = true;
      }
      if (a.boats && this.def.waterY !== undefined) {
        const waterY = this.def.waterY;
        const b = a.boats;
        for (let i = 0; i < b.items.length; i++) {
          const it = b.items[i];
          it.x += it.tx * it.speed * step;
          it.z += it.tz * it.speed * step;
          p.set(it.x, waterY + 0.22 + Math.sin(time * 1.3 + it.phase) * 0.16, it.z);
          q.setFromAxisAngle(up, it.yaw + Math.sin(time * 0.12 + it.phase) * 0.3);
          e.set(Math.sin(time * 1.1 + it.phase) * 0.05, 0, Math.sin(time * 1.5 + it.phase) * 0.08, 'YXZ');
          qe.setFromEuler(e);
          q.multiply(qe);
          sc.set(1, 1, 1);
          m.compose(p, q, sc);
          b.mesh.setMatrixAt(i, m);
        }
        b.mesh.instanceMatrix.needsUpdate = true;
      }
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
      maxStageMs: this.maxStageMs,
      maxStageIdx: this.maxStageIdx,
      stageMaxMs: this.stageMaxMs.map((v) => +v.toFixed(2)),
      maxChunkMs: this.maxChunkMs,
      lastChunkMs: this.lastChunkMs,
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
    if (this.houseWallMat) this.houseWallMat.emissiveIntensity = 0.06 + 1.3 * k;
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

const _em = new THREE.Matrix4();
const _eq = new THREE.Quaternion();
const _eqe = new THREE.Quaternion();
const _ee = new THREE.Euler();
const _ep = new THREE.Vector3();
const _es = new THREE.Vector3(1, 1, 1);
const _eup = new THREE.Vector3(0, 1, 0);
