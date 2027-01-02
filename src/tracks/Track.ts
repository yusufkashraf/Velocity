import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { makeAsphaltTexture } from '../fx/Textures';
import RAPIER from '@dimforge/rapier3d';
import { SURFACES, type SurfaceDef } from '../engine/Surface';
import { getCircuitDef, type TrackDef } from './circuits';
import { buildCenterline, type CenterSample } from './centerline';
import { TracksideDetail } from './TracksideDetail';
import { fbm2D, NOISE_GLSL } from '../fx/noise';
import {
  makeAsphaltBumpTexture,
  makeAsphaltGrainTexture,
  makeDirtTexture,
  makeFrondTexture,
  makeGrassTexture,
  makeGravelTexture,
  makeKerbBlockTexture,
  makeLeafLitterTexture,
  makeMossTexture,
  makeRockTexture,
  makeSandTexture,
  makeSnowTexture,
  makeWoodTexture,
  makeWornLineTexture,
  makeConcretePanelTexture,
} from '../fx/procTextures';
import {
  Sea,
  buildDistantTerrain,
  makeHeightTexture,
  makeRockGeometry,
  type SeaHeightField,
} from '../fx/CoastScenery';
import { UrbanScenery } from '../fx/UrbanScenery';
import {
  makeBarkMaterial,
  makeConiferMaterial,
  makeFoliageMaterial,
  cardDepthMaterial,
  makeAlpineSpruceGeometries,
  makeBushGeometry,
  makeCypressGeometries,
  makeDesertShrubGeometry,
  makeDryGrassTuftTexture,
  makeForestTreeGeometries,
  makeGrassTuftGeometry,
  makeGrassTuftTexture,
  makeLeafBlobMaterial,
  makeMesaGeometry,
  makeMossyRockGeometry,
  makeOakGeometries,
  makePalmGeometries,
  makePineGeometries,
} from './vegetation';

/**
 * Alpine summit geometry: a multi-peak ridge mass with sharp aretes, a saddle and a pointed
 * main summit (built as the upper envelope of several cone fields plus gaussian ridge spurs).
 * Unit height ~1, footprint x in [-1.5, 1.5], z in [-1.2, 1.2]; vertex colours carry the
 * same rock strata and snow cap as the valley rock work.
 */
function makeAlpinePeakGeometry(seed = 11): THREE.BufferGeometry {
  const nx = 49;
  const nz = 41;
  const x0 = -1.65;
  const x1 = 1.65;
  const z0 = -1.35;
  const z1 = 1.35;
  const s = seed * 0.731;
  const peaks: Array<[number, number, number, number]> = [
    [0.02, 0.0, 1.0, 1.02],
    [-0.58, 0.24, 0.74, 0.66],
    [0.54, -0.2, 0.66, 0.6],
    [0.98, 0.34, 0.4, 0.48],
    [-1.0, -0.34, 0.44, 0.52],
    [0.18, 0.62, 0.5, 0.5],
  ];
  const spurs: Array<[number, number, number, number]> = [
    [0.02, 0.0, 0.4, 1.0],
    [0.02, 0.0, 1.7, 0.82],
    [0.02, 0.0, 2.85, 0.9],
    [0.02, 0.0, 4.0, 0.74],
    [0.02, 0.0, 5.25, 0.86],
  ];
  const height = (x: number, z: number): number => {
    let h = 0;
    for (const [px, pz, ph, pr] of peaks) {
      const d = Math.hypot(x - px, z - pz);
      if (d < pr) {
        const v = ph * Math.pow(1 - d / pr, 1.22);
        if (v > h) h = v;
      }
    }
    for (const [px, pz, ang, len] of spurs) {
      const ca = Math.cos(ang + s * 0.17);
      const sa = Math.sin(ang + s * 0.17);
      const rx = x - px;
      const rz = z - pz;
      const t = (rx * ca + rz * sa) / len;
      if (t <= 0 || t >= 1) continue;
      const perp = Math.abs(rx * sa - rz * ca);
      const wdt = 0.2 * (1 - t) + 0.025;
      const fall = Math.max(0, 1 - perp / wdt);
      const v = Math.pow(1 - t, 1.15) * fall * fall * 0.78;
      if (v > h) h = v;
    }
    if (h <= 0.002) return 0;
    // Rock irregularity: broad buttresses and finer crags
    const n1 = vnoise(x * 2.6 + s, z * 2.6 + 3.1) - 0.5;
    const n2 = vnoise(x * 7.5 + 1.3, z * 7.5 + s * 2.0) - 0.5;
    const ridged = 1 - Math.abs(vnoise(x * 5.2 + 0.7, z * 5.2 + s) * 2 - 1);
    const crag = vnoise(x * 13 + s * 1.9, z * 13 + 4.4) - 0.5;
    return Math.max(0, h * (0.84 + 0.24 * n1 + 0.13 * n2 + (ridged - 0.45) * 0.2) + crag * 0.07 * Math.min(1, h * 4));
  };
  const NX = nx;
  const NZ = nz;
  const xs: number[] = [];
  const zs: number[] = [];
  const hs: number[] = [];
  for (let j = 0; j < NZ; j++) {
    const z = z0 + ((z1 - z0) * j) / (NZ - 1);
    for (let i = 0; i < NX; i++) {
      const x = x0 + ((x1 - x0) * i) / (NX - 1);
      xs.push(x);
      zs.push(z);
      hs.push(height(x, z));
    }
  }
  const pos = new Float32Array(NX * NZ * 3);
  const uv = new Float32Array(NX * NZ * 2);
  const col = new Float32Array(NX * NZ * 3);
  const stone = new THREE.Color(0x6d7c8d);
  const stoneDark = new THREE.Color(0x27313d);
  const snow = new THREE.Color(0xeef4fb);
  const tmp = new THREE.Color();
  const dxCell = (x1 - x0) / (NX - 1);
  const dzCell = (z1 - z0) / (NZ - 1);
  for (let j = 0; j < NZ; j++) {
    for (let i = 0; i < NX; i++) {
      const k = j * NX + i;
      const x = xs[k];
      const z = zs[k];
      const y = hs[k];
      pos[k * 3] = x;
      pos[k * 3 + 1] = y;
      pos[k * 3 + 2] = z;
      uv[k * 2] = x * 0.55 + z * 0.22;
      uv[k * 2 + 1] = y * 1.75;
      // Slope for the snow line (snow settles on the gentler crests, bare rock on the faces)
      const hx = (hs[j * NX + Math.min(NX - 1, i + 1)] - hs[j * NX + Math.max(0, i - 1)]) / (2 * dxCell);
      const hz = (hs[Math.min(NZ - 1, j + 1) * NX + i] - hs[Math.max(0, j - 1) * NX + i]) / (2 * dzCell);
      const slope = Math.hypot(hx, hz);
      const n = vnoise(x * 3.1 + 2.0 + s, z * 3.1 + 7.0);
      const band = 0.5 + 0.5 * Math.sin(y * 17 + n * 7.5 + x * 1.8);
      tmp.copy(stoneDark).lerp(stone, band * band * 0.85 + 0.08);
      // Snow follows the gullies: sharper ridge noise keeps low streaks of rock free of snow
      const gully = 1 - Math.abs(vnoise(x * 4.2 + s * 1.7, z * 4.2 + 2.0) * 2 - 1);
      const snowK = clamp01((y / 1.02 - 0.37 + (n - 0.5) * 0.22 + (gully - 0.5) * 0.34) * 4.2) * clamp01(1.5 - slope * 0.72);
      tmp.lerp(snow, snowK);
      col[k * 3] = tmp.r;
      col[k * 3 + 1] = tmp.g;
      col[k * 3 + 2] = tmp.b;
    }
  }
  const idx = new Uint32Array((NX - 1) * (NZ - 1) * 6);
  let t = 0;
  for (let j = 0; j < NZ - 1; j++) {
    for (let i = 0; i < NX - 1; i++) {
      const a = j * NX + i;
      const b = a + 1;
      const c = a + NX;
      const d = c + 1;
      idx[t++] = a;
      idx[t++] = c;
      idx[t++] = b;
      idx[t++] = b;
      idx[t++] = c;
      idx[t++] = d;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

export { type CenterSample };

/** A point near the track used for scenery placement. */
interface ScatterPoint {
  x: number;
  y: number;
  z: number;
  idx: number;
  lat: number;
  dist: number;
}

interface RibbonArrays {
  positions: number[];
  uvs: number[];
  indices: number[];
  colors?: number[];
}

/** Themes that use the detailed (coast-grade) surface, terrain splat and modelled trackside kit. */
const DETAILED_THEMES = new Set(['coast', 'alpine', 'forest', 'desert', 'urban']);

const hexCss = (n: number): string => '#' + n.toString(16).padStart(6, '0');

/** Small deterministic hash used for verge / bank tone variation. */
function h01(x: number, z: number): number {
  const v = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return v - Math.floor(v);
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

function hash2(ix: number, iz: number): number {
  let h = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth value noise in [0, 1]. */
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

/**
 * A circuit: centreline with elevation and banking, road / kerb / run-off / barrier
 * geometry and colliders, terrain, scenery, landmarks and helper queries for the game.
 */
export class Track {
  readonly def: TrackDef;
  readonly id: string;
  readonly name: string;
  readonly samples: CenterSample[];
  readonly sampleCount: number;
  readonly length: number;
  readonly spacing: number;
  readonly halfWidth: number;
  readonly kerbWidth: number;
  readonly runoffWidth: number;
  readonly barrierOffset: number;
  readonly barrierThickness: number;
  readonly barrierHeight: number;
  readonly gridSample: number;
  readonly sectorSamples: [number, number];
  readonly waterY: number;
  readonly bounds: { minX: number; maxX: number; minZ: number; maxZ: number; minY: number; maxY: number };
  readonly overview: { position: THREE.Vector3; target: THREE.Vector3 };

  readonly group = new THREE.Group();
  private readonly surfaceMap = new Map<number, SurfaceDef>();
  private readonly disposables: Array<{ dispose(): void }> = [];
  /** Materials that change when the road is wet (asphalt, kerbs, run-off) */
  private readonly wetMats: Array<{ mat: THREE.MeshStandardMaterial; rough: number; color: THREE.Color }> = [];
  private wetness = -1;
  /** Night-time materials: street lamp bulbs, lamp glow pools, lit windows, neon signs */
  private lampBulb: THREE.MeshBasicMaterial | null = null;
  private lampPool: THREE.MeshBasicMaterial | null = null;
  private bldgMatRef: THREE.MeshStandardMaterial | null = null;
  private readonly neonMats: THREE.MeshBasicMaterial[] = [];
  private nightLevel = -1;
  /** Reflections on wet tarmac (off on the Low preset) */
  private reflectionsOn = true;
  /** Wind sway uniforms shared by all foliage materials */
  private readonly swayUniforms = {
    time: { value: 0 },
    carPos: { value: new THREE.Vector3(0, -999, 0) },
    carVel: { value: new THREE.Vector3() },
  };
  private readonly swayAmps: Array<{ value: number }> = [];
  private swayMeshCount = 0;
  /** Terrain splatting / baked erosion detail (Medium and up) */
  private terrainGeo: THREE.BufferGeometry | null = null;
  private terrainMat: THREE.MeshStandardMaterial | null = null;
  private terrainPosOrig: Float32Array | null = null;
  private terrainPosEroded: Float32Array | null = null;
  private readonly terrainDetailU = { value: 0 };
  /** Subsurface wrap lighting on foliage (0..1) */
  private readonly sssU = {
    level: { value: 0 },
    sunDir: { value: new THREE.Vector3(0, 1, 0) },
    sunK: { value: 1 },
  };
  /** Pacific Coast living sea + distant terrain (coast only) */
  private sea: Sea | null = null;
  private urban: UrbanScenery | null = null;
  private coastSunDir = new THREE.Vector3(0.42, 0.72, 0.4);
  private coastSunColor = new THREE.Color(0xfff3dd);
  private coastSky = new THREE.Color(0x1d5fc4);
  private coastHaze = new THREE.Color(0xc6e0f2);
  private coastDayK = 1;
  private roadDetailU: { value: number } | null = null;
  trackside: TracksideDetail | null = null;
  private readonly fixedBodies: RAPIER.RigidBody[] = [];
  private readonly terrainCell: number;
  private readonly terrainMargin = 140;
  private readonly tx0: number;
  private readonly tz0: number;
  private readonly tnx: number;
  private readonly tnz: number;
  private readonly terrainHeights: Float32Array;
  private readonly nearestStep = 2;

  constructor(private readonly world: RAPIER.World, circuitId: string) {
    this.def = getCircuitDef(circuitId);
    this.id = this.def.id;
    this.name = this.def.name;
    const cl = buildCenterline(this.def);
    this.samples = cl.samples;
    this.sampleCount = this.samples.length;
    this.length = cl.length;
    this.spacing = cl.spacing;
    this.halfWidth = this.def.halfWidth;
    this.kerbWidth = this.def.kerbWidth;
    this.runoffWidth = this.def.runoffWidth;
    this.barrierOffset = this.halfWidth + this.kerbWidth + this.runoffWidth;
    this.barrierThickness = this.def.barrierThickness;
    this.barrierHeight = this.def.barrierHeight;
    this.gridSample = this.def.gridSample;
    this.sectorSamples = [Math.round(this.def.sectors[0] * this.sampleCount), Math.round(this.def.sectors[1] * this.sampleCount)];
    this.waterY = this.def.waterY ?? -50;
    this.bounds = { minX: cl.minX, maxX: cl.maxX, minZ: cl.minZ, maxZ: cl.maxZ, minY: cl.minY, maxY: cl.maxY };

    // Terrain grid dimensions (the coast uses a finer grid so cliffs and beaches read clearly)
    const spanT = Math.max(cl.maxX - cl.minX, cl.maxZ - cl.minZ);
    this.terrainCell =
      this.def.theme === 'coast'
        ? Math.max(4, Math.min(7, spanT / 100))
        : Math.max(8, Math.min(14, spanT / 62));
    this.tx0 = cl.minX - this.terrainMargin;
    this.tz0 = cl.minZ - this.terrainMargin;
    this.tnx = Math.ceil((cl.maxX - cl.minX + this.terrainMargin * 2) / this.terrainCell) + 1;
    this.tnz = Math.ceil((cl.maxZ - cl.minZ + this.terrainMargin * 2) / this.terrainCell) + 1;

    // Terrain height field
    this.terrainHeights = new Float32Array(this.tnx * this.tnz);
    for (let j = 0; j < this.tnz; j++) {
      for (let i = 0; i < this.tnx; i++) {
        const x = this.tx0 + i * this.terrainCell;
        const z = this.tz0 + j * this.terrainCell;
        this.terrainHeights[j * this.tnx + i] = this.terrainHeightAt(x, z);
      }
    }

    // Overview camera framing: look down on the whole circuit from the south-west.
    const cx = (cl.minX + cl.maxX) / 2;
    const cz = (cl.minZ + cl.maxZ) / 2;
    const span = Math.max(cl.maxX - cl.minX, cl.maxZ - cl.minZ);
    this.overview = {
      position: new THREE.Vector3(cx + span * 0.05, Math.max(cl.maxY + 40, 40) + span * 0.62, cz + span * 0.78),
      target: new THREE.Vector3(cx, cl.minY + 4, cz),
    };

    this.buildSurface();
    if (this.def.theme === 'coast') this.buildCoastHighway();
    this.buildTerrain();
    this.buildColliders();
    this.trackside = new TracksideDetail(
      {
        id: this.id,
        theme: this.def.theme,
        coastal: this.def.theme === 'coast',
        name: this.name,
        halfWidth: this.halfWidth,
        kerbWidth: this.kerbWidth,
        barrierOffset: this.barrierOffset,
        barrierHeight: this.barrierHeight,
        barrierThickness: this.barrierThickness,
        sampleCount: this.sampleCount,
        spacing: this.spacing,
        length: this.length,
        gridSample: this.gridSample,
        samples: this.samples,
        offSurface: this.def.palette.offSurface,
        bridges: this.def.bridges,
      },
      this.world,
      (body) => this.fixedBodies.push(body),
      (handle, id) => this.surfaceMap.set(handle, (SURFACES as unknown as Record<string, SurfaceDef>)[id] ?? SURFACES.grass),
    );
    this.trackside.build();
    this.group.add(this.trackside.group);
    this.buildScenery();
    this.setupSway();
    this.buildLandmarks();
    this.buildTerrainCollider();
  }

  // =============================================================================================
  // Terrain profile
  // =============================================================================================

  private inRange(frac: number, ranges?: Array<[number, number]>): boolean {
    if (!ranges) return false;
    for (const [a, b] of ranges) if (frac >= a && frac <= b) return true;
    return false;
  }

  private profileHeight(s: CenterSample, idx: number, lat: number, x: number, z: number): number {
    const frac = idx / this.sampleCount;
    const theme = this.def.theme;
    const shelf = s.y - 0.35;
    if (theme === 'coast') return this.coastProfile(idx, lat, x, z, shelf, frac);
    // Other themes: a flat shelf to hold the barriers and run-off.
    const flatRadius = this.barrierOffset + this.barrierCell();
    const d = Math.abs(lat) - flatRadius;
    if (d <= 0) return theme === 'urban' ? s.y - 0.02 : shelf;
    const blend = clamp01(d / 9);
    const n = vnoise(x * 0.045, z * 0.045) - 0.5;
    let prof: number;
    if (theme === 'alpine') {
      prof = shelf + Math.min(d * 0.5, 46) + n * 5;
    } else if (theme === 'forest') {
      prof = shelf + Math.min(d * 0.05, 3) + n * 2.4;
    } else if (theme === 'desert') {
      prof = shelf + Math.min(d * 0.55, 26) + n * 4;
    } else {
      prof = s.y - 0.02 + n * 0.04;
    }
    return shelf + (prof - shelf) * blend;
  }

  /**
   * Pacific Coastal profile: the highway sits on a cliff-top bench. Sea side (positive lateral):
   * a terrace for the grandstands, then a rock cliff down to a beach and the waterline. Land side:
   * a bench for the coastal highway and parking strip, then a cliff with strata and green hills.
   */
  private coastProfile(idx: number, lat: number, x: number, z: number, shelf: number, frac: number): number {
    const wY = this.waterY;
    const inBridge = this.inRange(frac, this.def.bridges);
    if (lat >= 0) {
      const terraceEnd = this.barrierOffset + 12.0;
      if (lat <= terraceEnd) return shelf;
      const d = lat - terraceEnd;
      const varA = vnoise(idx * 0.05 + 2.3, 4.1);
      const varB = vnoise(x * 0.02 + 7.7, z * 0.02 + 1.3);
      if (inBridge) {
        // Bridge over a sea inlet: rock drops straight from the deck to the water
        const t = smooth(clamp01(d / 7.5));
        const rocky = (vnoise(x * 0.4, z * 0.4) - 0.5) * 1.7;
        return shelf + (wY - 4.0 - shelf) * t + rocky * Math.sin(t * Math.PI);
      }
      const beachTopY = wY + 1.5 + varB * 1.2;
      const cliffRun = 5.0 + varA * 6.5;
      if (d < cliffRun) {
        const t = smooth(d / cliffRun);
        const rocky = (vnoise(x * 0.35, z * 0.35) - 0.5) * 2.0 + (vnoise(x * 0.9 + 3.3, z * 0.9) - 0.5) * 0.6;
        return shelf + (beachTopY - shelf) * t + rocky * Math.sin(t * Math.PI) * (0.45 + varA * 1.2);
      }
      const d2 = d - cliffRun;
      const beachRun = 13.0 + varB * 13.0;
      const beachLow = wY - 2.4;
      if (d2 < beachRun) {
        const t = d2 / beachRun;
        const s2 = t * t * (3 - 2 * t) * 0.55 + t * 0.45;
        return beachTopY + (beachLow - beachTopY) * s2 + Math.sin(t * Math.PI) * 0.35 * (vnoise(x * 0.15, z * 0.15) - 0.25);
      }
      return beachLow - Math.min(28, (d2 - beachRun) * 0.16);
    }
    // Land side: bench for the highway and parking strip, then a cliff and rolling hills
    const flatLand = this.barrierOffset + 12.0;
    const d = -lat - flatLand;
    if (d <= 0) return shelf;
    const n = vnoise(x * 0.045, z * 0.045) - 0.5;
    const cliffW = 6.5 + this.terrainCell * 0.7;
    const hillTop = shelf + 15 + n * 4.5;
    if (d < cliffW) {
      const t = smooth(d / cliffW);
      const ledges = (vnoise(x * 0.45, z * 0.45) - 0.5) * 1.5;
      return shelf + (hillTop - shelf) * t + ledges * Math.sin(t * Math.PI);
    }
    const d2 = d - cliffW;
    const hills = Math.min(d2 * 0.34, 36) + (vnoise(x * 0.03 + 4.4, z * 0.03) - 0.5) * 10 * smooth(clamp01(d2 / 30));
    return hillTop + hills;
  }

  private barrierCell(): number {
    return this.terrainCell * 1.15;
  }

  private terrainHeightAt(x: number, z: number): number {
    const idx = this.nearestIdx(x, z);
    const s = this.samples[idx];
    const lat = (x - s.x) * s.rx + (z - s.z) * s.rz;
    return this.profileHeight(s, idx, lat, x, z);
  }

  /** Height of the road plane at lateral offset from a sample. */
  yAt(idx: number, lateral: number): number {
    const s = this.samples[((idx % this.sampleCount) + this.sampleCount) % this.sampleCount];
    return s.y + lateral * s.bank;
  }

  /** Ground height (terrain height field) at a world position; used to seat parked objects. */
  groundYAt(x: number, z: number): number {
    return this.terrainHeightAt(x, z);
  }

  /** Nearest sample by horizontal distance (full scan; used for terrain and scenery). */
  private nearestIdx(x: number, z: number): number {
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < this.sampleCount; i += this.nearestStep) {
      const s = this.samples[i];
      const dx = s.x - x;
      const dz = s.z - z;
      const d = dx * dx + dz * dz;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  // =============================================================================================
  // Surface geometry (road, lines, kerbs, run-off, barriers, start line)
  // =============================================================================================

  private ribbonData(
    latA: number,
    latB: number,
    yOff: number,
    uScale: number,
    filter?: (idx: number) => boolean,
    tone?: (s: CenterSample, d: number, corner: 0 | 1) => number,
  ): RibbonArrays {
    const N = this.sampleCount;
    const rows = N + 1;
    const positions = new Array<number>(rows * 2 * 3);
    const uvs = new Array<number>(rows * 2 * 2);
    const colors = tone ? new Array<number>(rows * 2 * 3) : undefined;
    const indices: number[] = [];
    let seg = 0;
    for (let i = 0; i < rows; i++) {
      const k = i % N;
      const s = this.samples[k];
      const d = i === N ? this.length : s.dist;
      const yA = s.y + latA * s.bank + yOff;
      const yB = s.y + latB * s.bank + yOff;
      const p = i * 6;
      positions[p] = s.x + s.rx * latA;
      positions[p + 1] = yA;
      positions[p + 2] = s.z + s.rz * latA;
      positions[p + 3] = s.x + s.rx * latB;
      positions[p + 4] = yB;
      positions[p + 5] = s.z + s.rz * latB;
      const q = i * 4;
      uvs[q] = d / uScale;
      uvs[q + 1] = 0;
      uvs[q + 2] = d / uScale;
      uvs[q + 3] = 1;
      if (colors && tone) {
        const cA = tone(s, d, 0);
        const cB = tone(s, d, 1);
        colors[p] = cA;
        colors[p + 1] = cA * 0.985;
        colors[p + 2] = cA * 0.95;
        colors[p + 3] = cB;
        colors[p + 4] = cB * 0.985;
        colors[p + 5] = cB * 0.95;
      }
    }
    for (let i = 0; i < N; i++) {
      if (filter && !(filter(i) && filter((i + 1) % N))) continue;
      const a = i * 2;
      const t = seg * 6;
      indices[t] = a;
      indices[t + 1] = a + 2;
      indices[t + 2] = a + 1;
      indices[t + 3] = a + 1;
      indices[t + 4] = a + 2;
      indices[t + 5] = a + 3;
      seg++;
    }
    return { positions, uvs, indices, colors };
  }

  private mergedRibbon(parts: RibbonArrays[]): THREE.BufferGeometry {
    let vCount = 0;
    let pCount = 0;
    let uCount = 0;
    let cCount = 0;
    let iCount = 0;
    let anyColor = false;
    for (const p of parts) {
      vCount += p.positions.length / 3;
      pCount += p.positions.length;
      uCount += p.uvs.length;
      iCount += p.indices.length;
      if (p.colors) {
        anyColor = true;
        cCount += p.colors.length;
      }
    }
    const positions = new Float32Array(pCount);
    const uvs = new Float32Array(uCount);
    const indices = new Uint32Array(iCount);
    const colors = anyColor ? new Float32Array(vCount * 3).fill(1) : null;
    let vOff = 0;
    let iOff = 0;
    for (const p of parts) {
      positions.set(p.positions, vOff * 3);
      uvs.set(p.uvs, vOff * 2);
      if (colors && p.colors) colors.set(p.colors, vOff * 3);
      for (let k = 0; k < p.indices.length; k++) indices[iOff + k] = p.indices[k] + vOff;
      vOff += p.positions.length / 3;
      iOff += p.indices.length;
    }
    void cCount;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    if (colors) geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.computeVertexNormals();
    return geo;
  }

  private buildSurface(): void {
    if (DETAILED_THEMES.has(this.def.theme)) {
      this.buildCoastSurface();
      return;
    }
    const pal = this.def.palette;
    const N = this.sampleCount;

    // ---- Textures ----
    const asphaltTex = makeAsphaltTexture();
    const kerbTex = makeTexture(128, 16, (ctx, w, h) => {
      ctx.fillStyle = '#' + pal.kerbA.toString(16).padStart(6, '0');
      ctx.fillRect(0, 0, w / 2, h);
      ctx.fillStyle = '#' + pal.kerbB.toString(16).padStart(6, '0');
      ctx.fillRect(w / 2, 0, w / 2, h);
    });
    const barrierTex = makeTexture(128, 64, (ctx, w, h) => {
      ctx.fillStyle = '#' + pal.barrierA.toString(16).padStart(6, '0');
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#' + pal.barrierB.toString(16).padStart(6, '0');
      ctx.fillRect(0, 0, w / 2, h);
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.fillRect(0, h - 9, w, 9);
    });
    const runoffTex = makeTexture(128, 128, (ctx, w, h) => {
      ctx.fillStyle = '#c8c8c8';
      ctx.fillRect(0, 0, w, h);
      const rng = mulberry32(13);
      for (let i = 0; i < 1400; i++) {
        const g = 150 + Math.floor(rng() * 80);
        ctx.fillStyle = `rgba(${g},${g},${g},0.35)`;
        ctx.fillRect(rng() * w, rng() * h, 2 + rng() * 4, 2 + rng() * 4);
      }
    });
    const startTex = makeTexture(256, 32, (ctx, w, h) => {
      const cols = 16;
      const rows = 2;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          ctx.fillStyle = (r + c) % 2 === 0 ? '#f4f4f2' : '#15171a';
          ctx.fillRect((c * w) / cols, (r * h) / rows, w / cols, (h + 1) / rows);
        }
      }
    });

    const asphaltMat = new THREE.MeshStandardMaterial({ map: asphaltTex, color: pal.asphaltTint, roughness: 0.92 });
    const kerbMat = new THREE.MeshStandardMaterial({ map: kerbTex, roughness: 0.7, side: THREE.DoubleSide });
    const lineMat = new THREE.MeshStandardMaterial({ color: pal.lineColor, roughness: 0.65, side: THREE.DoubleSide });
    const barrierMat = new THREE.MeshStandardMaterial({ map: barrierTex, roughness: 0.75, metalness: 0.05, side: THREE.DoubleSide });
    const runoffMat = new THREE.MeshStandardMaterial({ map: runoffTex, color: pal.runoffColor, roughness: 0.95 });
    const startMat = new THREE.MeshStandardMaterial({ map: startTex, roughness: 0.7, side: THREE.DoubleSide });
    this.disposables.push(
      asphaltTex,
      kerbTex,
      barrierTex,
      runoffTex,
      startTex,
      asphaltMat,
      kerbMat,
      lineMat,
      barrierMat,
      runoffMat,
      startMat,
    );
    this.wetMats.push(
      { mat: asphaltMat, rough: 0.92, color: new THREE.Color(pal.asphaltTint) },
      { mat: kerbMat, rough: 0.7, color: new THREE.Color(0xffffff) },
      { mat: runoffMat, rough: 0.95, color: new THREE.Color(pal.runoffColor) },
    );

    // ---- Road ----
    const roadGeo = this.mergedRibbon([this.ribbonData(-this.halfWidth, this.halfWidth, 0, 6)]);
    const road = new THREE.Mesh(roadGeo, asphaltMat);
    road.receiveShadow = true;
    this.group.add(road);
    this.disposables.push(roadGeo);

    // ---- Painted edge lines (both sides in one mesh) ----
    const edgeParts: RibbonArrays[] = [];
    for (const side of [-1, 1]) {
      const a = side > 0 ? this.halfWidth - 0.3 : -this.halfWidth + 0.14;
      const b = side > 0 ? this.halfWidth - 0.14 : -this.halfWidth + 0.3;
      edgeParts.push(this.ribbonData(a, b, 0.014, 4));
    }
    const lineGeo = this.mergedRibbon(edgeParts);
    this.group.add(new THREE.Mesh(lineGeo, lineMat));
    this.disposables.push(lineGeo);

    // ---- Kerbs (both sides in one mesh) ----
    const kerbParts: RibbonArrays[] = [];
    for (const side of [-1, 1]) {
      const a = side > 0 ? this.halfWidth : -this.halfWidth - this.kerbWidth;
      const b = side > 0 ? this.halfWidth + this.kerbWidth : -this.halfWidth;
      kerbParts.push(this.ribbonData(a, b, 0.012, 1.4));
    }
    const kerbGeo = this.mergedRibbon(kerbParts);
    const kerb = new THREE.Mesh(kerbGeo, kerbMat);
    kerb.receiveShadow = true;
    this.group.add(kerb);
    this.disposables.push(kerbGeo);

    // ---- Run-off areas (between kerb and barrier) ----
    const runParts: RibbonArrays[] = [];
    for (const side of [-1, 1]) {
      const a = side > 0 ? this.halfWidth + this.kerbWidth : -this.barrierOffset;
      const b = side > 0 ? this.barrierOffset : -(this.halfWidth + this.kerbWidth);
      runParts.push(this.ribbonData(a, b, -0.01, 4));
    }
    const runGeo = this.mergedRibbon(runParts);
    const run = new THREE.Mesh(runGeo, runoffMat);
    run.receiveShadow = true;
    this.group.add(run);
    this.disposables.push(runGeo);

    // ---- Start / finish line ----
    {
      const s = this.samples[0];
      const halfLen = 0.9;
      const hw = this.halfWidth;
      const corner = (lat: number, along: number): [number, number, number] => [
        s.x + s.rx * lat + s.tx * along,
        s.y + lat * s.bank + 0.02,
        s.z + s.rz * lat + s.tz * along,
      ];
      const A0 = corner(-hw, halfLen);
      const B0 = corner(hw, halfLen);
      const A1 = corner(-hw, -halfLen);
      const B1 = corner(hw, -halfLen);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute([...A0, ...B0, ...A1, ...B1], 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 1, 1, 0, 0, 1, 0], 2));
      geo.setIndex([0, 2, 1, 1, 2, 3]);
      geo.computeVertexNormals();
      this.group.add(new THREE.Mesh(geo, startMat));
      this.disposables.push(geo);
    }

    // ---- Barriers (visual) ----
    for (const side of [-1, 1]) {
      const geo = this.buildBarrierGeometry(side);
      const wall = new THREE.Mesh(geo, barrierMat);
      wall.castShadow = true;
      wall.receiveShadow = true;
      this.group.add(wall);
      this.disposables.push(geo);
    }
    void N;
  }

  // =============================================================================================
  // Pacific Coast surface: asphalt material, crowned road, raised kerbs, worn lines, gravel + verge
  // =============================================================================================

  /** Road ribbon with a slight crown (centre 0, edges 4.5 cm lower; visual only, physics stays flat). */
  private coastRoadGeometry(): THREE.BufferGeometry {
    const N = this.sampleCount;
    const hw = this.halfWidth;
    const cross: Array<[number, number]> = [
      [-1, -0.045],
      [-0.5, -0.012],
      [0, 0],
      [0.5, -0.012],
      [1, -0.045],
    ];
    const cols = cross.length;
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= N; i++) {
      const s = this.samples[i % N];
      const d = i === N ? this.length : s.dist;
      for (let k = 0; k < cols; k++) {
        const lat = cross[k][0] * hw;
        pos.push(s.x + s.rx * lat, s.y + lat * s.bank + cross[k][1], s.z + s.rz * lat);
        uv.push(d / 6, k / (cols - 1));
      }
      if (i < N) {
        for (let k = 0; k < cols - 1; k++) {
          const a = i * cols + k;
          const b = a + cols;
          idx.push(a, b, a + 1, a + 1, b, b + 1);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  }

  /** Raised kerb blocks: chamfered profile above the road edge on both sides. */
  private coastKerbGeometry(): THREE.BufferGeometry {
    const N = this.sampleCount;
    const hw = this.halfWidth;
    const kw = this.kerbWidth;
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    const profile: Array<[number, number, number]> = [
      [hw, 0.0, 0.02],
      [hw + 0.03, 0.075, 0.065],
      [hw + kw - 0.04, 0.07, 0.175],
      [hw + kw, 0.004, 0.22],
    ];
    const cols = profile.length;
    for (const side of [-1, 1]) {
      const base = pos.length / 3;
      for (let i = 0; i <= N; i++) {
        const s = this.samples[i % N];
        const d = i === N ? this.length : s.dist;
        for (let k = 0; k < cols; k++) {
          const lat = side * profile[k][0];
          pos.push(s.x + s.rx * lat, s.y + lat * s.bank + profile[k][1], s.z + s.rz * lat);
          uv.push(d / 2.0, profile[k][2]);
        }
        if (i < N) {
          for (let k = 0; k < cols - 1; k++) {
            const a = base + i * cols + k;
            const b = a + cols;
            if (side > 0) idx.push(a, b, a + 1, a + 1, b, b + 1);
            else idx.push(a, a + 1, b, a + 1, b + 1, b);
          }
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  }

  private buildCoastSurface(): void {
    const pal = this.def.palette;
    const theme = this.def.theme;
    // ---- Materials ----
    const asphaltMap = makeAsphaltGrainTexture();
    const asphaltBump = makeAsphaltBumpTexture();
    const roadDetailU = { value: 1 };
    this.roadDetailU = roadDetailU;
    // Grey tarmac in sun: darker grain texture + mid-grey base tint for every detailed circuit
    const asphaltBase = theme === 'coast' ? 0xc6c9cd : 0xbcbfc2;
    const asphaltMat = new THREE.MeshStandardMaterial({
      map: asphaltMap,
      bumpMap: asphaltBump,
      bumpScale: 0.7,
      color: asphaltBase,
      roughness: 0.9,
      metalness: 0.0,
    });
    asphaltMat.customProgramCacheKey = () => 'velocity-coast-asphalt';
    asphaltMat.onBeforeCompile = (shader) => {
      shader.uniforms.uRoadDetail = roadDetailU;
      shader.fragmentShader = 'uniform float uRoadDetail;\n' + NOISE_GLSL + shader.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n' + COAST_ROAD_GLSL);
    };
    const kerbTex = makeKerbBlockTexture(hexCss(pal.kerbA), hexCss(pal.kerbB));
    const kerbMat = new THREE.MeshStandardMaterial({ map: kerbTex, roughness: 0.62, side: THREE.DoubleSide });
    const lineTex = makeWornLineTexture();
    const lineMat = new THREE.MeshStandardMaterial({ map: lineTex, color: pal.lineColor, roughness: 0.62, side: THREE.DoubleSide });
    const gravelTex = makeGravelTexture();
    const gravelTint = theme === 'coast' ? 0xc4beb2 : theme === 'desert' ? 0xc9a878 : theme === 'alpine' ? 0xc2c4c2 : theme === 'urban' ? 0x8a8d92 : 0x8f8172;
    const gravelMat = new THREE.MeshStandardMaterial({ map: gravelTex, color: gravelTint, roughness: 1.0, side: THREE.DoubleSide });
    // Verge ground by theme: grass (coast), snow (alpine), leaf litter (forest), sand (desert)
    let vergeMap: THREE.Texture;
    let vergeTint: number;
    let vergeUV = 2.0;
    let vergeTone: (s: CenterSample, d: number, corner: 0 | 1) => number;
    if (theme === 'urban') {
      vergeMap = makeConcretePanelTexture(41);
      vergeTint = 0x878a90;
      vergeUV = 1.8;
      vergeTone = (s, d, c) => 0.74 + 0.2 * h01(Math.floor(d * 0.2) + c * 3.9, s.x * 0.05 + s.z * 0.04) + 0.06 * Math.sin(d * 0.15 + c * 1.3);
    } else if (theme === 'alpine') {
      vergeMap = makeSnowTexture(47);
      vergeTint = 0xd6dde5;
      vergeTone = (s, d, c) => 0.84 + 0.12 * h01(Math.floor(d * 0.22) + c * 3.1, s.x * 0.05);
    } else if (theme === 'forest') {
      vergeMap = makeLeafLitterTexture(53);
      vergeTint = 0x9c8e78;
      vergeUV = 2.4;
      vergeTone = (s, d, c) => 0.6 + 0.36 * h01(Math.floor(d * 0.35) + c * 5.3, s.z * 0.06) + 0.06 * Math.sin(d * 0.21 + c * 2.0);
    } else if (theme === 'desert') {
      vergeMap = makeSandTexture(63);
      vergeTint = 0xcdb083;
      vergeUV = 2.6;
      vergeTone = (s, d, c) => 0.82 + 0.16 * h01(Math.floor(d * 0.18) + c * 4.7, s.x * 0.04);
    } else {
      vergeMap = makeGrassTexture(41);
      vergeTint = 0x9aa886;
      vergeTone = (s, d, c) =>
        0.68 + 0.24 * h01(Math.floor(d * 0.3) + c * 4.1, s.x * 0.05 + s.z * 0.03) + 0.08 * Math.sin(d * 0.17 + c * 1.7);
    }
    const vergeMat = new THREE.MeshStandardMaterial({ map: vergeMap, color: vergeTint, vertexColors: true, roughness: 1.0, side: THREE.DoubleSide });
    const startTex = makeTexture(256, 32, (ctx, w, h) => {
      const cols = 16;
      const rows = 2;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          ctx.fillStyle = (r + c) % 2 === 0 ? '#f4f4f2' : '#15171a';
          ctx.fillRect((c * w) / cols, (r * h) / rows, w / cols, (h + 1) / rows);
        }
      }
    });
    const startMat = new THREE.MeshStandardMaterial({ map: startTex, roughness: 0.7, side: THREE.DoubleSide });
    this.disposables.push(asphaltMap, asphaltBump, kerbTex, lineTex, gravelTex, vergeMap, startTex, asphaltMat, kerbMat, lineMat, gravelMat, vergeMat, startMat);
    this.wetMats.push(
      { mat: asphaltMat, rough: 0.9, color: new THREE.Color(asphaltBase) },
      { mat: kerbMat, rough: 0.62, color: new THREE.Color(0xffffff) },
      { mat: gravelMat, rough: 1.0, color: new THREE.Color(gravelTint) },
    );

    // ---- Road ----
    const roadGeo = this.coastRoadGeometry();
    const road = new THREE.Mesh(roadGeo, asphaltMat);
    road.receiveShadow = true;
    road.name = 'road';
    this.group.add(road);
    this.disposables.push(roadGeo);

    // ---- Painted edge lines (worn paint) ----
    const edgeParts: RibbonArrays[] = [];
    for (const side of [-1, 1]) {
      const a = side > 0 ? this.halfWidth - 0.3 : -this.halfWidth + 0.14;
      const b = side > 0 ? this.halfWidth - 0.14 : -this.halfWidth + 0.3;
      edgeParts.push(this.ribbonData(a, b, 0.014, 2.4));
    }
    const lineGeo = this.mergedRibbon(edgeParts);
    const line = new THREE.Mesh(lineGeo, lineMat);
    line.name = 'edgeLines';
    this.group.add(line);
    this.disposables.push(lineGeo);

    // ---- Raised kerbs both sides ----
    const kerbGeo = this.coastKerbGeometry();
    const kerb = new THREE.Mesh(kerbGeo, kerbMat);
    kerb.receiveShadow = true;
    kerb.castShadow = true;
    kerb.name = 'kerbs';
    this.group.add(kerb);
    this.disposables.push(kerbGeo);

    // ---- Run-off: gravel strip + themed verge (collider surface unchanged) ----
    const runParts: RibbonArrays[] = [];
    const vergeParts: RibbonArrays[] = [];
    const gravelW = theme === 'coast' ? 2.1 : theme === 'alpine' ? 0.9 : theme === 'urban' ? 0.4 : 1.4;
    for (const side of [-1, 1]) {
      const innerA = this.halfWidth + this.kerbWidth;
      const innerB = innerA + gravelW;
      const outer = this.barrierOffset;
      if (side > 0) {
        runParts.push(this.ribbonData(innerA, innerB, -0.01, 3.0));
        vergeParts.push(this.ribbonData(innerB, outer, -0.012, vergeUV, undefined, vergeTone));
      } else {
        runParts.push(this.ribbonData(-innerB, -innerA, -0.01, 3.0));
        vergeParts.push(this.ribbonData(-outer, -innerB, -0.012, vergeUV, undefined, vergeTone));
      }
    }
    const runGeo = this.mergedRibbon(runParts);
    const run = new THREE.Mesh(runGeo, gravelMat);
    run.receiveShadow = true;
    run.name = 'gravelRunoff';
    this.group.add(run);
    this.disposables.push(runGeo);
    const vergeGeo = this.mergedRibbon(vergeParts);
    const verge = new THREE.Mesh(vergeGeo, vergeMat);
    verge.receiveShadow = true;
    verge.name = 'grassVerge';
    this.group.add(verge);
    this.disposables.push(vergeGeo);

    // ---- Start / finish line ----
    {
      const s = this.samples[0];
      const halfLen = 0.9;
      const hw = this.halfWidth;
      const corner = (lat: number, along: number): [number, number, number] => [
        s.x + s.rx * lat + s.tx * along,
        s.y + lat * s.bank + 0.02,
        s.z + s.rz * lat + s.tz * along,
      ];
      const A0 = corner(-hw, halfLen);
      const B0 = corner(hw, halfLen);
      const A1 = corner(-hw, -halfLen);
      const B1 = corner(hw, -halfLen);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute([...A0, ...B0, ...A1, ...B1], 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 1, 1, 0, 0, 1, 0], 2));
      geo.setIndex([0, 2, 1, 1, 2, 3]);
      geo.computeVertexNormals();
      const m = new THREE.Mesh(geo, startMat);
      m.name = 'startLine';
      this.group.add(m);
      this.disposables.push(geo);
    }
    // The barrier visuals on the coast are the modelled Armco in TracksideDetail (colliders unchanged).
    // Alpine / forest / desert keep the coloured barrier walls from the base circuit, themed by palette.
    if (theme !== 'coast') {
      const barrierTex = makeTexture(128, 64, (ctx, w, h) => {
        ctx.fillStyle = hexCss(pal.barrierA);
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = hexCss(pal.barrierB);
        if (theme === 'alpine') {
          // Red / white snow barrier: one red block per white run
          ctx.fillRect(0, 0, w * 0.42, h);
        } else {
          ctx.fillRect(0, 0, w / 2, h);
        }
        if (theme === 'forest') {
          // Weathered plank grain
          const r = mulberry32(77);
          for (let i = 0; i < 60; i++) {
            ctx.fillStyle = `rgba(0,0,0,${0.05 + r() * 0.1})`;
            ctx.fillRect(0, r() * h, w, 1 + r() * 2);
          }
        }
        ctx.fillStyle = 'rgba(0,0,0,0.22)';
        ctx.fillRect(0, h - 9, w, 9);
      });
      const barrierMat = new THREE.MeshStandardMaterial({ map: barrierTex, roughness: theme === 'forest' ? 0.9 : 0.55, side: THREE.DoubleSide });
      this.disposables.push(barrierTex, barrierMat);
      for (const side of [-1, 1]) {
        const geo = this.buildBarrierGeometry(side);
        const wall = new THREE.Mesh(geo, barrierMat);
        wall.castShadow = true;
        wall.receiveShadow = true;
        wall.name = 'barrier';
        this.group.add(wall);
        this.disposables.push(geo);
      }
    }
  }

  /** Texture splatting for the detailed terrain (coast, alpine, forest, desert). */
  private applyThemeSplat(mat: THREE.MeshStandardMaterial, detailU: { value: number }): void {
    const theme = this.def.theme;
    const grassTex = makeGrassTexture(41);
    const dirtTex = makeDirtTexture(52);
    const rockTex = makeRockTexture(87);
    this.disposables.push(grassTex, dirtTex, rockTex);
    const uniforms: Record<string, THREE.IUniform> = {
      uSplat: detailU,
      uGrass: { value: grassTex },
      uDirt: { value: dirtTex },
      uRock: { value: rockTex },
    };
    let decl = 'uniform float uSplat; uniform sampler2D uGrass; uniform sampler2D uDirt; uniform sampler2D uRock;';
    let glsl: string;
    if (theme === 'alpine') {
      const snowTex = makeSnowTexture(47);
      const mossTex = makeMossTexture(61);
      this.disposables.push(snowTex, mossTex);
      uniforms.uSnow = { value: snowTex };
      uniforms.uMoss = { value: mossTex };
      // Snow line sits a little above the average track height; high ground turns white, lower slopes stay forest green
      let sum = 0;
      for (const s of this.samples) sum += s.y;
      let maxY = -Infinity;
      for (const s of this.samples) maxY = Math.max(maxY, s.y);
      uniforms.uSnowLine = { value: Math.max(sum / this.samples.length + 12, maxY + 3) };
      decl = 'uniform float uSplat; uniform float uSnowLine; uniform sampler2D uGrass; uniform sampler2D uDirt; uniform sampler2D uRock; uniform sampler2D uSnow; uniform sampler2D uMoss;';
      glsl = ALPINE_SPLAT_GLSL;
    } else if (theme === 'forest') {
      const leafTex = makeLeafLitterTexture(53);
      const mossTex = makeMossTexture(61);
      this.disposables.push(leafTex, mossTex);
      uniforms.uLeaf = { value: leafTex };
      uniforms.uMoss = { value: mossTex };
      decl = 'uniform float uSplat; uniform sampler2D uGrass; uniform sampler2D uDirt; uniform sampler2D uRock; uniform sampler2D uLeaf; uniform sampler2D uMoss;';
      glsl = FOREST_SPLAT_GLSL;
    } else if (theme === 'desert') {
      const sandTex = makeSandTexture(63);
      const dryTex = makeDryGrassTuftTexture();
      this.disposables.push(sandTex, dryTex);
      uniforms.uSand = { value: sandTex };
      uniforms.uDry = { value: dryTex };
      decl = 'uniform float uSplat; uniform sampler2D uGrass; uniform sampler2D uDirt; uniform sampler2D uRock; uniform sampler2D uSand; uniform sampler2D uDry;';
      glsl = DESERT_SPLAT_GLSL;
    } else if (theme === 'urban') {
      const paveTex = makeConcretePanelTexture(71);
      this.disposables.push(paveTex);
      uniforms.uPave = { value: paveTex };
      decl = 'uniform float uSplat; uniform sampler2D uPave; uniform sampler2D uGrass; uniform sampler2D uDirt; uniform sampler2D uRock;';
      glsl = URBAN_SPLAT_GLSL;
    } else {
      const sandTex = makeSandTexture(63);
      const gravelTex = makeGravelTexture(74);
      this.disposables.push(sandTex, gravelTex);
      uniforms.uSand = { value: sandTex };
      uniforms.uGravel = { value: gravelTex };
      uniforms.uWaterY = { value: this.waterY };
      decl = 'uniform float uSplat; uniform float uWaterY; uniform sampler2D uGrass; uniform sampler2D uSand; uniform sampler2D uDirt; uniform sampler2D uGravel; uniform sampler2D uRock;';
      glsl = COAST_SPLAT_GLSL;
    }
    mat.customProgramCacheKey = () => 'velocity-terrain-' + theme + '-splat';
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader =
        'attribute float aSediment; attribute float aSlope; varying vec3 vWPos; varying float vSed; varying float vSlope;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz; vSed = aSediment; vSlope = aSlope;',
        );
      shader.fragmentShader =
        decl +
        ' varying vec3 vWPos; varying float vSed; varying float vSlope;\n' +
        NOISE_GLSL +
        shader.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n' + glsl);
    };
  }

  private buildBarrierGeometry(side: number): THREE.BufferGeometry {
    const N = this.sampleCount;
    const rows = N + 1;
    const inner = side * this.barrierOffset;
    const outer = side * (this.barrierOffset + this.barrierThickness);
    const h = this.barrierHeight;
    const positions = new Float32Array(rows * 4 * 3);
    const uvs = new Float32Array(rows * 4 * 2);
    const indices: number[] = [];
    for (let i = 0; i < rows; i++) {
      const s = this.samples[i % N];
      const d = i === N ? this.length : s.dist;
      const p = i * 12;
      const yIn = s.y + inner * s.bank - 0.03;
      const yOut = s.y + outer * s.bank - 0.03;
      const ix = s.x + s.rx * inner;
      const iz = s.z + s.rz * inner;
      const ox = s.x + s.rx * outer;
      const oz = s.z + s.rz * outer;
      positions.set([ix, yIn, iz, ix, yIn + h, iz, ox, yOut + h, oz, ox, yOut, oz], p);
      const u = d / 2.2;
      const q = i * 8;
      uvs.set([u, 0, u, 0.28, u, 0.5, u, 0.78], q);
      if (i < N) {
        const a = i * 4;
        const b = a + 4;
        const quad = (i0: number, i1: number, i2: number, i3: number) => indices.push(i0, i1, i2, i0, i2, i3);
        quad(a + 0, b + 0, b + 1, a + 1);
        quad(a + 1, b + 1, b + 2, a + 2);
        quad(a + 2, b + 2, b + 3, a + 3);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  // =============================================================================================
  // Terrain
  // =============================================================================================

  /**
   * Pacific Coastal Highway: a real two-lane highway running along the land side of the
   * circuit on the flat shelf outside the barrier, with edge lines and a dashed centre
   * line. Ambient traffic drives on this strip instead of over the sea.
   */
  private buildCoastHighway(): void {
    const N = this.sampleCount;
    const latIn = -(this.barrierOffset + 1.2);
    const latOut = -(this.barrierOffset + 8.6);
    const yOff = -0.332;
    const roadPos: number[] = [];
    const roadUv: number[] = [];
    const roadIdx: number[] = [];
    for (let i = 0; i <= N; i++) {
      const s = this.samples[i % N];
      const d = i === N ? this.length : s.dist;
      const y = s.y + yOff;
      // Vertex order matches ribbonData: more-negative lateral first, so normals face up.
      roadPos.push(s.x + s.rx * latOut, y, s.z + s.rz * latOut);
      roadPos.push(s.x + s.rx * latIn, y, s.z + s.rz * latIn);
      roadUv.push(d / 6, 0, d / 6, 1);
      if (i < N) {
        const a = i * 2;
        roadIdx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }
    const roadGeo = new THREE.BufferGeometry();
    roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadPos, 3));
    roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roadUv, 2));
    roadGeo.setIndex(roadIdx);
    roadGeo.computeVertexNormals();
    const hwyMap = makeAsphaltGrainTexture(19);
    const roadMat = new THREE.MeshStandardMaterial({ map: hwyMap, color: 0xb4b8bd, roughness: 0.9 });
    const road = new THREE.Mesh(roadGeo, roadMat);
    road.receiveShadow = true;
    road.name = 'coastHighway';
    this.disposables.push(hwyMap);
    this.group.add(road);
    this.disposables.push(roadGeo, roadMat);

    // edge lines (continuous) and dashed centre line
    const linePos: number[] = [];
    const lineIdx: number[] = [];
    const pushStrip = (lat: number, halfW: number, y: number, segments: number[]): void => {
      for (let k = 0; k < segments.length - 1; k++) {
        const i0 = segments[k];
        const i1 = segments[k + 1];
        const s0 = this.samples[((i0 % N) + N) % N];
        const s1 = this.samples[((i1 % N) + N) % N];
        const base = linePos.length / 3;
        for (const si of [s0, s1]) {
          for (const dl of [-halfW, halfW]) {
            linePos.push(si.x + si.rx * (lat + dl), si.y + y, si.z + si.rz * (lat + dl));
          }
        }
        lineIdx.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
      }
    };
    const all: number[] = [];
    for (let i = 0; i < N; i++) all.push(i);
    all.push(N);
    pushStrip(latIn + 0.18, 0.06, yOff + 0.012, all);
    pushStrip(latOut - 0.18, 0.06, yOff + 0.012, all);
    // centre dashes: 3 m long, 9 m gap, every fourth sample
    const latMid = (latIn + latOut) * 0.5;
    const step = Math.max(1, Math.round(4 / this.spacing));
    for (let i = 0; i + step < N; i += step * 3) {
      const seg: number[] = [];
      for (let k = 0; k <= step; k++) seg.push(i + k);
      pushStrip(latMid, 0.07, yOff + 0.012, seg);
    }
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(linePos, 3));
    lineGeo.setIndex(lineIdx);
    lineGeo.computeVertexNormals();
    const lineMat = new THREE.MeshStandardMaterial({ color: 0xe8e8e0, roughness: 0.7, side: THREE.DoubleSide });
    const line = new THREE.Mesh(lineGeo, lineMat);
    line.name = 'coastHighwayLines';
    this.group.add(line);
    this.disposables.push(lineGeo, lineMat);
  }

  private buildTerrain(): void {
    const pal = this.def.palette;
    const nx = this.tnx;
    const nz = this.tnz;
    const positions = new Float32Array(nx * nz * 3);
    const colors = new Float32Array(nx * nz * 3);
    const sediment = new Float32Array(nx * nz);
    const slopeAttr = new Float32Array(nx * nz);
    const indices = new Uint32Array((nx - 1) * (nz - 1) * 6);
    const cBase = new THREE.Color(pal.groundColor);
    const cAccent = new THREE.Color(pal.groundAccent);
    const cSnow = new THREE.Color(0xf2f6fb);
    const tmp = new THREE.Color();
    const waterY = this.def.waterY ?? -50;
    const cell = this.terrainCell;

    // ---- Baked hydraulic erosion (visual only; the physics collider keeps the base heights) ----
    const orig = this.terrainHeights;
    const ero = new Float32Array(orig);
    const sedMap = new Float32Array(orig.length);
    {
      const rng = mulberry32(9187 + this.id.length * 31);
      const drops = Math.min(9000, nx * nz * 2);
      const maxSteps = 24;
      const inertia = 0.25;
      const capacityK = 4.0;
      const minCap = 0.01;
      const erodeK = 0.28;
      const depositK = 0.28;
      const evaporate = 0.02;
      const gravity = 4.0;
      const sample = (px: number, pz: number, arr: Float32Array): number => {
        const gx = (px - this.tx0) / cell;
        const gz = (pz - this.tz0) / cell;
        const ix = Math.floor(gx);
        const iz = Math.floor(gz);
        if (ix < 0 || iz < 0 || ix >= nx - 1 || iz >= nz - 1) return NaN;
        const fx = gx - ix;
        const fz = gz - iz;
        const a = arr[iz * nx + ix];
        const b = arr[iz * nx + ix + 1];
        const c = arr[(iz + 1) * nx + ix];
        const d = arr[(iz + 1) * nx + ix + 1];
        return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
      };
      for (let d = 0; d < drops; d++) {
        let px = this.tx0 + rng() * (nx - 1) * cell;
        let pz = this.tz0 + rng() * (nz - 1) * cell;
        let dirX = 0;
        let dirZ = 0;
        let speed = 1;
        let water = 1;
        let sedimentCarried = 0;
        for (let step = 0; step < maxSteps; step++) {
          const gx = (px - this.tx0) / cell;
          const gz = (pz - this.tz0) / cell;
          const ix = Math.floor(gx);
          const iz = Math.floor(gz);
          if (ix < 1 || iz < 1 || ix >= nx - 2 || iz >= nz - 2) break;
          const fx = gx - ix;
          const fz = gz - iz;
          const h = sample(px, pz, ero);
          if (Number.isNaN(h)) break;
          const hx = sample(px + 1, pz, ero) - sample(px - 1, pz, ero);
          const hz = sample(px, pz + 1, ero) - sample(px, pz - 1, ero);
          dirX = dirX * inertia - hx * (1 - inertia) * 0.5;
          dirZ = dirZ * inertia - hz * (1 - inertia) * 0.5;
          const dl = Math.hypot(dirX, dirZ);
          if (dl < 1e-5) {
            const a = rng() * Math.PI * 2;
            dirX = Math.cos(a);
            dirZ = Math.sin(a);
          } else {
            dirX /= dl;
            dirZ /= dl;
          }
          const nx2 = px + dirX;
          const nz2 = pz + dirZ;
          const hNew = sample(nx2, nz2, ero);
          if (Number.isNaN(hNew)) break;
          const dh = hNew - h;
          const cap = Math.max(-dh * speed * water * capacityK, minCap);
          if (sedimentCarried > cap || dh > 0) {
            const amount = dh > 0 ? Math.min(dh, sedimentCarried) : (sedimentCarried - cap) * depositK;
            const dep = Math.max(0, amount);
            const k = iz * nx + ix;
            const w00 = (1 - fx) * (1 - fz);
            const w10 = fx * (1 - fz);
            const w01 = (1 - fx) * fz;
            const w11 = fx * fz;
            ero[k] += dep * w00;
            ero[k + 1] += dep * w10;
            ero[k + nx] += dep * w01;
            ero[k + nx + 1] += dep * w11;
            sedMap[k] += dep * w00;
            sedMap[k + 1] += dep * w10;
            sedMap[k + nx] += dep * w01;
            sedMap[k + nx + 1] += dep * w11;
            sedimentCarried -= dep;
          } else {
            const er = Math.min((cap - sedimentCarried) * erodeK, -dh);
            if (er > 0) {
              const k = iz * nx + ix;
              const w00 = (1 - fx) * (1 - fz);
              const w10 = fx * (1 - fz);
              const w01 = (1 - fx) * fz;
              const w11 = fx * fz;
              ero[k] -= er * w00;
              ero[k + 1] -= er * w10;
              ero[k + nx] -= er * w01;
              ero[k + nx + 1] -= er * w11;
              sedimentCarried += er;
            }
          }
          speed = Math.sqrt(Math.max(0, speed * speed - dh * gravity));
          water *= 1 - evaporate;
          px = nx2;
          pz = nz2;
        }
      }
    }

    const posEroded = new Float32Array(nx * nz * 3);
    let p = 0;
    let ci = 0;
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const x = this.tx0 + i * cell;
        const z = this.tz0 + j * cell;
        const k = j * nx + i;
        const h = orig[k];
        positions[p] = x;
        positions[p + 1] = h;
        positions[p + 2] = z;
        // Slope from the base height grid
        const hl = orig[j * nx + Math.max(0, i - 1)];
        const hr = orig[j * nx + Math.min(nx - 1, i + 1)];
        const hd = orig[Math.max(0, j - 1) * nx + i];
        const hu = orig[Math.min(nz - 1, j + 1) * nx + i];
        const slope = Math.hypot((hr - hl) / (2 * cell), (hu - hd) / (2 * cell));
        // Eroded visual height: clamped erosion + procedural gully detail on slopes
        let d = Math.max(-0.55, Math.min(0.22, ero[k] - h));
        const rough = (fbm2D(x * 0.35, z * 0.35) - 0.5) * 0.22 + (fbm2D(x * 1.3 + 7.1, z * 1.3 + 3.7) - 0.5) * 0.07;
        d += rough * Math.min(1, slope * 2.6);
        posEroded[p] = x;
        posEroded[p + 1] = h + d;
        posEroded[p + 2] = z;
        p += 3;
        slopeAttr[k] = clamp01(slope * (this.def.theme === 'coast' ? 1.0 : 2.2));
        sediment[k] = clamp01(sedMap[k] * 1.6 + Math.max(0, -d) * 0.9);

        const noise = vnoise(x * 0.08, z * 0.08);
        tmp.copy(cBase).lerp(cAccent, clamp01((noise - 0.35) * 1.6));
        if (this.def.theme === 'alpine') {
          const snow = clamp01((h - 24) / 14 + (noise - 0.5) * 0.5);
          tmp.lerp(cSnow, snow);
        } else if (this.def.theme === 'coast') {
          if (h < waterY + 0.5) tmp.copy(cAccent).multiplyScalar(0.7);
        }
        colors[ci++] = tmp.r;
        colors[ci++] = tmp.g;
        colors[ci++] = tmp.b;
      }
    }
    let t = 0;
    for (let j = 0; j < nz - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        const a = j * nx + i;
        const b = a + 1;
        const c = a + nx;
        const d = c + 1;
        indices[t++] = a;
        indices[t++] = c;
        indices[t++] = b;
        indices[t++] = b;
        indices[t++] = c;
        indices[t++] = d;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('aSediment', new THREE.BufferAttribute(sediment, 1));
    geo.setAttribute('aSlope', new THREE.BufferAttribute(slopeAttr, 1));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.computeVertexNormals();
    this.terrainPosOrig = positions;
    this.terrainPosEroded = posEroded;
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1.0, metalness: 0.0 });
    const detailU = this.terrainDetailU;
    if (DETAILED_THEMES.has(this.def.theme)) this.applyThemeSplat(mat, detailU);
    if (!DETAILED_THEMES.has(this.def.theme)) {
    mat.customProgramCacheKey = () => 'velocity-terrain-splat';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uSplat = detailU;
      shader.vertexShader =
        'attribute float aSediment; attribute float aSlope; varying vec3 vWPos; varying float vSed; varying float vSlope;\n' +
        shader.vertexShader
          .replace(
            '#include <begin_vertex>',
            '#include <begin_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz; vSed = aSediment; vSlope = aSlope;',
          );
      shader.fragmentShader =
        'uniform float uSplat; varying vec3 vWPos; varying float vSed; varying float vSlope;\n' +
        NOISE_GLSL +
        shader.fragmentShader.replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          if (uSplat > 0.001) {
            vec3 base = diffuseColor.rgb;
            float n1 = vFbm(vWPos.xz * 0.12);
            float n2 = vFbm(vWPos.xz * 0.95 + 5.3);
            float micro = vFbm(vWPos.xz * 4.3 + 1.7);
            float ridges = vRidged(vWPos.xz * 1.7 + 9.1);
            // Rock on steep slopes, with ridged procedural breakup
            float rock = smoothstep(0.34, 0.68, vSlope + (n1 - 0.5) * 0.28 + (ridges - 0.5) * 0.18);
            vec3 rockCol = mix(vec3(0.27, 0.26, 0.25), vec3(0.47, 0.44, 0.40), n2) * (0.82 + 0.36 * micro);
            // Dark damp sediment lines in gullies and at slope feet
            float sed = smoothstep(0.12, 0.68, vSed + (n1 - 0.5) * 0.22);
            vec3 sedCol = mix(vec3(0.20, 0.16, 0.11), vec3(0.36, 0.29, 0.20), n2) * (0.62 + 0.38 * micro);
            // Gravel patches by procedural noise
            float gravel = smoothstep(0.60, 0.80, vFbm(vWPos.xz * 0.36 + 11.0)) * (1.0 - rock * 0.55);
            vec3 gravelCol = mix(vec3(0.44, 0.41, 0.37), vec3(0.62, 0.58, 0.52), micro);
            base = mix(base, gravelCol, gravel * 0.5);
            base = mix(base, sedCol, sed * 0.7);
            base = mix(base, rockCol, rock * 0.82);
            base *= 0.80 + 0.40 * micro;
            diffuseColor.rgb = mix(diffuseColor.rgb, base, uSplat);
          }`,
        );
    };
    }
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.name = 'terrain';
    this.group.add(mesh);
    this.terrainGeo = geo;
    this.terrainMat = mat;
    this.disposables.push(geo, mat);
  }

  /** Toggle the baked erosion mesh and ground material splatting (Medium and up). */
  setDetail(on: boolean): void {
    const geo = this.terrainGeo;
    const attr = geo?.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (geo && attr && this.terrainPosOrig && this.terrainPosEroded) {
      const target = on ? this.terrainPosEroded : this.terrainPosOrig;
      const cur = attr.array as Float32Array;
      let same = true;
      for (let i = 1; i < cur.length; i += 3) {
        if (cur[i] !== target[i]) {
          same = false;
          break;
        }
      }
      if (!same) {
        cur.set(target);
        attr.needsUpdate = true;
        geo.computeVertexNormals();
      }
    }
    this.terrainDetailU.value = on ? 1 : 0;
    this.trackside?.setDetail(on);
    if (this.roadDetailU) this.roadDetailU.value = on ? 1 : 0;
  }

  /** Subsurface wrap lighting base level for foliage materials (0 = off). */
  setSubsurface(level: number): void {
    this.sssU.level.value = Math.max(0, Math.min(1, level));
  }

  /** Sun direction and daylight factor for the foliage wrap lighting. */
  setSunForSss(dir: THREE.Vector3, dayK: number, cloud: number): void {
    this.sssU.sunDir.value.copy(dir);
    this.sssU.sunK.value = (0.12 + 0.88 * dayK) * (1 - cloud * 0.45);
    // Sea lighting follows the same sun, time of day and weather as the sky
    this.coastDayK = dayK * (1 - cloud * 0.55) + 0.06;
    this.coastSunDir.copy(dir);
    this.coastSunColor.setHex(this.def.palette.sunColor).multiplyScalar(0.35 + 0.85 * dayK * (1 - cloud * 0.6));
    this.coastSky.setHex(this.def.palette.skyTop);
    this.coastHaze.setHex(this.def.palette.fogColor);
  }

  private buildTerrainCollider(): void {
    const nx = this.tnx;
    const nz = this.tnz;
    const verts = new Float32Array(nx * nz * 3);
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const k = (j * nx + i) * 3;
        verts[k] = this.tx0 + i * this.terrainCell;
        verts[k + 1] = this.terrainHeights[j * nx + i];
        verts[k + 2] = this.tz0 + j * this.terrainCell;
      }
    }
    const idx = new Uint32Array((nx - 1) * (nz - 1) * 6);
    let t = 0;
    for (let j = 0; j < nz - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        const a = j * nx + i;
        const b = a + 1;
        const c = a + nx;
        const d = c + 1;
        idx[t++] = a;
        idx[t++] = c;
        idx[t++] = b;
        idx[t++] = b;
        idx[t++] = c;
        idx[t++] = d;
      }
    }
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    this.fixedBodies.push(body);
    const col = this.world.createCollider(
      RAPIER.ColliderDesc.trimesh(verts, idx).setFriction(1.0).setRestitution(0.0),
      body,
    );
    this.surfaceMap.set(col.handle, SURFACES[this.def.palette.terrainSurface]);
  }

  // =============================================================================================
  // Colliders for road, run-off and barriers
  // =============================================================================================

  private buildColliders(): void {
    const world = this.world;

    // Road + kerbs as a trimesh (collision surface is slightly wider than the asphalt paint)
    const roadData = this.ribbonData(-(this.halfWidth + this.kerbWidth), this.halfWidth + this.kerbWidth, 0, 1);
    const roadPos = new Float32Array(roadData.positions);
    const roadIdx = new Uint32Array(roadData.indices);
    const roadBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    this.fixedBodies.push(roadBody);
    const roadCol = world.createCollider(
      RAPIER.ColliderDesc.trimesh(roadPos, roadIdx).setFriction(1.0).setRestitution(0.02),
      roadBody,
    );
    this.surfaceMap.set(roadCol.handle, SURFACES.asphalt);

    // Run-off areas (grass / sand / snow / asphalt by theme)
    const runA = this.ribbonData(this.halfWidth + this.kerbWidth, this.barrierOffset + 0.3, -0.01, 1);
    const runB = this.ribbonData(-this.barrierOffset - 0.3, -(this.halfWidth + this.kerbWidth), -0.01, 1);
    const runMerged = this.mergedRibbon([runA, runB]);
    const runPos = runMerged.getAttribute('position').array as Float32Array;
    const runIdx = runMerged.getIndex()!.array as Uint32Array;
    const runBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    this.fixedBodies.push(runBody);
    const runCol = world.createCollider(
      RAPIER.ColliderDesc.trimesh(runPos.slice(), runIdx.slice()).setFriction(1.0).setRestitution(0.0),
      runBody,
    );
    this.surfaceMap.set(runCol.handle, SURFACES[this.def.palette.offSurface]);
    runMerged.dispose();

    // Barriers: cuboid segments along both edges
    const barrierBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    this.fixedBodies.push(barrierBody);
    const step = Math.max(2, Math.round(4 / Math.max(0.5, this.spacing)));
    const N = this.sampleCount;
    const halfH = this.barrierHeight * 0.5;
    for (const side of [-1, 1]) {
      const off = side * (this.barrierOffset + this.barrierThickness * 0.5);
      for (let i = 0; i < N; i += step) {
        const a = this.samples[i];
        const b = this.samples[(i + step) % N];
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
        // Orientation: local Z along the segment, tilted to follow the slope.
        const yaw = Math.atan2(dx, dz);
        const pitch = -Math.asin(Math.max(-0.7, Math.min(0.7, dy / len)));
        const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
        const qPitch = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), pitch);
        const q = qYaw.multiply(qPitch);
        const col = world.createCollider(
          RAPIER.ColliderDesc.cuboid(this.barrierThickness * 0.5, halfH, len * 0.5 + 0.15)
            .setTranslation((ax + bx) * 0.5, (ay + by) * 0.5 + halfH, (az + bz) * 0.5)
            .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
            .setFriction(0.15)
            .setRestitution(0.12),
          barrierBody,
        );
        this.surfaceMap.set(col.handle, SURFACES.wall);
      }
    }
  }

  // =============================================================================================
  // Scenery helpers
  // =============================================================================================

  private scatter(rng: () => number, count: number, opts: { minClear: number; maxSpread: number; radius: number; side?: -1 | 1; minLat?: number }): ScatterPoint[] {
    const out: ScatterPoint[] = [];
    const N = this.sampleCount;
    let guard = 0;
    while (out.length < count && guard < count * 14) {
      guard++;
      const idx = Math.floor(rng() * N);
      const s = this.samples[idx];
      const side = opts.side ?? (rng() < 0.5 ? 1 : -1);
      const lat = side * (Math.max(opts.minClear, this.barrierOffset + opts.radius + 1.5) + rng() * opts.maxSpread);
      const x = s.x + s.rx * lat + (rng() - 0.5) * 4;
      const z = s.z + s.rz * lat + (rng() - 0.5) * 4;
      // Keep clear of every part of the circuit
      let ok = true;
      const need = this.barrierOffset + opts.radius + 1.2;
      for (let j = 0; j < N; j += 2) {
        const o = this.samples[j];
        const dx = o.x - x;
        const dz = o.z - z;
        if (dx * dx + dz * dz < need * need) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      out.push({ x, y: this.terrainHeightAt(x, z), z, idx, lat, dist: s.dist });
    }
    return out;
  }

  private addInstanced(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    items: Array<{ x: number; y: number; z: number; yaw: number; sx: number; sy: number; sz: number; color?: THREE.Color }>,
    castShadow = false,
  ): THREE.InstancedMesh | null {
    if (items.length === 0) return null;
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
    const depthMat = cardDepthMaterial(mat);
    if (depthMat) mesh.customDepthMaterial = depthMat;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = false;
    this.group.add(mesh);
    this.disposables.push(mesh);
    return mesh;
  }

  /**
   * Draw a tree species with three crown LODs: full foliage cards near the track, fewer and
   * larger cards at mid distance, very cheap cards far away. Trunks use one geometry.
   */
  private addTreeLods(
    trunkGeo: THREE.BufferGeometry,
    trunkMat: THREE.Material,
    crowns: readonly [THREE.BufferGeometry, THREE.BufferGeometry, THREE.BufferGeometry],
    crownMat: THREE.Material,
    items: Array<{ x: number; y: number; z: number; yaw: number; sx: number; sy: number; sz: number; color?: THREE.Color }>,
    pts: ScatterPoint[],
    castShadow = true,
  ): void {
    this.addInstanced(trunkGeo, trunkMat, items, castShadow);
    const bands: Array<typeof items> = [[], [], []];
    items.forEach((it, i) => {
      const d = Math.abs(pts[i]?.lat ?? 0);
      bands[d < 30 ? 0 : d < 62 ? 1 : 2].push(it);
    });
    bands.forEach((b, k) => {
      if (b.length) this.addInstanced(crowns[k], crownMat, b, castShadow);
    });
  }

  // =============================================================================================
  // Scenery (trees, rocks, buildings, street furniture)
  // =============================================================================================

  /** Patch foliage materials so vertices sway with wind and push away from a car at speed. */
  private setupSway(): void {
    const uTime = this.swayUniforms.time;
    const uCar = this.swayUniforms.carPos;
    const uVel = this.swayUniforms.carVel;
    this.group.traverse((o) => {
      const mesh = o as THREE.InstancedMesh;
      if (!(mesh as unknown as { isInstancedMesh?: boolean }).isInstancedMesh) return;
      const mat = mesh.material as THREE.MeshStandardMaterial;
      if (!mat || mat.name !== 'sway' || mat.userData.swayPatched) return;
      mat.userData.swayPatched = true;
      const amp = { value: 0.24 };
      this.swayAmps.push(amp);
      this.swayMeshCount++;
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uSwayTime = uTime;
        shader.uniforms.uSwayCar = uCar;
        shader.uniforms.uSwayVel = uVel;
        shader.uniforms.uSwayAmp = amp;
        shader.uniforms.uSSS = this.sssU.level;
        shader.uniforms.uSSSunDir = this.sssU.sunDir;
        shader.uniforms.uSSSunK = this.sssU.sunK;
        shader.vertexShader =
          'uniform float uSwayTime; uniform float uSwayAmp; uniform vec3 uSwayCar; uniform vec3 uSwayVel;\n' +
          shader.vertexShader.replace('#include <project_vertex>', SWAY_PROJECT);
        shader.fragmentShader =
          'uniform float uSSS; uniform float uSSSunK; uniform vec3 uSSSunDir;\n' +
          shader.fragmentShader.replace(
            '#include <lights_fragment_end>',
            `#include <lights_fragment_end>
            if (uSSS > 0.001) {
              vec3 sunV = normalize((viewMatrix * vec4(uSSSunDir, 0.0)).xyz);
              float back = clamp(dot(normalize(normal), -sunV), 0.0, 1.0);
              reflectedLight.directDiffuse += uSSS * uSSSunK * back * back * vec3(0.30, 0.42, 0.14);
            }`,
          );
      };
      mat.needsUpdate = true;
    });
  }

  private buildScenery(): void {
    const theme = this.def.theme;
    const rng = mulberry32(2027 + this.id.length * 97);
    if (theme === 'coast') this.sceneryCoast(rng);
    else if (theme === 'alpine') this.sceneryAlpine(rng);
    else if (theme === 'forest') this.sceneryForest(rng);
    else if (theme === 'desert') this.sceneryDesert(rng);
    else this.sceneryUrban(rng);
  }

  private sceneryCoast(rng: () => number): void {
    const centerX = (this.bounds.minX + this.bounds.maxX) / 2;
    const centerZ = (this.bounds.minZ + this.bounds.maxZ) / 2;
    const span = Math.max(this.bounds.maxX - this.bounds.minX, this.bounds.maxZ - this.bounds.minZ);

    // ---- Sea: moving wave surface, depth colour, shore foam, sun glint ----
    const hf: SeaHeightField = {
      texture: makeHeightTexture(this.terrainHeights, this.tnx, this.tnz),
      originX: this.tx0,
      originZ: this.tz0,
      cell: this.terrainCell,
      nx: this.tnx,
      nz: this.tnz,
    };
    this.sea = new Sea(hf, centerX, centerZ, this.waterY, Math.max(2600, span * 4.4), 180);
    this.group.add(this.sea.mesh);
    this.disposables.push(hf.texture, this.sea);
    const outer = this.sea.makeOuterOcean(Math.max(9000, span * 14));
    outer.userData.sharedMat = false;
    this.group.add(outer);
    this.disposables.push(outer.geometry, outer.material as THREE.Material);

    // ---- Distant terrain: headlands in the sea and inland ridges ----
    const dist = buildDistantTerrain(centerX, centerZ, span, this.waterY);
    this.group.add(dist.group);
    dist.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) this.disposables.push(m.geometry);
    });
    this.disposables.push(dist.group.userData.mat as THREE.Material);

    // ---- Bridge piers: tall concrete piers with a crosshead under each sea bridge ----
    const bridgeSamples: number[] = [];
    for (let i = 0; i < 4; i++) bridgeSamples.push(1);
    bridgeSamples.length = 0;
    for (let i = 0; i < this.sampleCount; i++) if (this.inRange(i / this.sampleCount, this.def.bridges)) bridgeSamples.push(i);
    const concTex = makeConcretePanelTexture(39);
    this.disposables.push(concTex);
    const pierMat = new THREE.MeshStandardMaterial({ map: concTex, color: 0xb8b4aa, roughness: 0.92 });
    const pierGeo = new THREE.BoxGeometry(2.4, 1, 2.4);
    const headGeo = new THREE.BoxGeometry(1, 1, 1);
    this.disposables.push(pierGeo, pierMat, headGeo);
    const piers: Array<{ x: number; y: number; z: number; yaw: number; sx: number; sy: number; sz: number }> = [];
    const heads: typeof piers = [];
    const pierStep = Math.max(6, Math.round(bridgeSamples.length / 9));
    for (let k = 0; k < bridgeSamples.length; k += pierStep) {
      const idx = bridgeSamples[k];
      const s = this.samples[idx];
      const deckY = s.y - 1.1;
      const baseY = this.waterY - 4;
      const h = deckY - baseY - 0.5;
      piers.push({ x: s.x, y: baseY + h / 2, z: s.z, yaw: Math.atan2(s.tx, s.tz), sx: 1, sy: h, sz: 1 });
      heads.push({
        x: s.x,
        y: deckY - 0.55,
        z: s.z,
        yaw: Math.atan2(s.tx, s.tz),
        sx: 1.3,
        sy: 0.85,
        sz: (this.barrierOffset + 2.2) * 2,
      });
    }
    this.addInstanced(pierGeo, pierMat, piers, false);
    this.addInstanced(headGeo, pierMat, heads, false);

    // ---- Vegetation, bushes, grass tufts and rocks ----
    this.coastVegetation(rng, centerX, centerZ, span);

    // ---- Parked cars / traffic ground stays on the bench (AmbientLife uses groundYAt) ----
  }

  /** Scatter points on the coast, kept off the road corridor, highway bench and trenches. */
  private scatterCoast(
    rng: () => number,
    count: number,
    o: { side: -1 | 1; minLat: number; maxLat: number; radius: number; minY?: number; maxY?: number },
  ): ScatterPoint[] {
    const out: ScatterPoint[] = [];
    const N = this.sampleCount;
    let guard = 0;
    while (out.length < count && guard < count * 16) {
      guard++;
      const idx = Math.floor(rng() * N);
      const s = this.samples[idx];
      const lat = o.side * (o.minLat + rng() * (o.maxLat - o.minLat));
      const along = (rng() - 0.5) * 6;
      const x = s.x + s.rx * lat + s.tx * along;
      const z = s.z + s.rz * lat + s.tz * along;
      const y = this.terrainHeightAt(x, z);
      if (!isFinite(y)) continue;
      if (o.minY !== undefined && y < o.minY) continue;
      if (o.maxY !== undefined && y > o.maxY) continue;
      const need = this.barrierOffset + 12.4 + o.radius;
      let ok = true;
      for (let j = 0; j < N; j += 2) {
        const q = this.samples[j];
        const dx = q.x - x;
        const dz = q.z - z;
        if (dx * dx + dz * dz < need * need) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      out.push({ x, y, z, idx, lat, dist: s.dist });
    }
    return out;
  }

  private coastVegetation(rng: () => number, _cx: number, _cz: number, _span: number): void {
    const wY = this.waterY;
    const bOff = this.barrierOffset;
    // ---- Materials and species geometry ----
    const frondTex = makeFrondTexture(59);
    const frondMat = new THREE.MeshStandardMaterial({ map: frondTex, alphaTest: 0.32, side: THREE.DoubleSide, roughness: 0.85, color: 0xc8d2a4 });
    frondMat.name = 'sway';
    const woodTex = makeWoodTexture(43);
    const palmTrunkMat = new THREE.MeshStandardMaterial({ map: woodTex, color: 0xa08e74, roughness: 0.95 });
    const barkMat = makeBarkMaterial(81);
    const crownMat = makeLeafBlobMaterial();
    const coniferMat = makeConiferMaterial(0xccdcc4);
    const palm = makePalmGeometries(frondMat, palmTrunkMat, 0);
    const palmMid = makePalmGeometries(frondMat, palmTrunkMat, 1);
    const palmFar = makePalmGeometries(frondMat, palmTrunkMat, 2);
    const cypress = makeCypressGeometries(0);
    const cypressMid = makeCypressGeometries(1);
    const cypressFar = makeCypressGeometries(2);
    const pine = makePineGeometries(0);
    const pineMid = makePineGeometries(1);
    const pineFar = makePineGeometries(2);
    const oak = makeOakGeometries(0);
    const oakMid = makeOakGeometries(1);
    const oakFar = makeOakGeometries(2);
    this.disposables.push(frondTex, frondMat, woodTex, palmTrunkMat, barkMat, crownMat, coniferMat, palm.trunk, palm.crown, palmMid.crown, palmFar.crown, cypress.trunk, cypress.crown, cypressMid.crown, cypressFar.crown, pine.trunk, pine.crown, pineMid.crown, pineFar.crown, oak.trunk, oak.crown, oakMid.crown, oakFar.crown);

    const makeItems = (pts: ScatterPoint[], sMin: number, sMax: number, hMin: number, hMax: number): Array<{ x: number; y: number; z: number; yaw: number; sx: number; sy: number; sz: number }> =>
      pts.map((p) => {
        const sx = sMin + rng() * (sMax - sMin);
        return { x: p.x, y: p.y - 0.25, z: p.z, yaw: rng() * Math.PI * 2, sx, sy: hMin + rng() * (hMax - hMin), sz: sx };
      });

    // Palms: the coast bluff and beach edge on the sea side, plus a grove on the land shelf edge
    const palmSea = this.scatterCoast(rng, 200, { side: 1, minLat: bOff + 14, maxLat: 50, radius: 1.6, minY: wY + 1.1, maxY: wY + 15 });
    const palmLand = this.scatterCoast(rng, 90, { side: -1, minLat: bOff + 14, maxLat: 38, radius: 1.8, minY: wY + 1.1 });
    const palmPts = [...palmSea, ...palmLand];
    this.addTreeLods(palm.trunk, palm.trunkMat, [palm.crown, palmMid.crown, palmFar.crown], palm.frondMat, makeItems(palmPts, 0.85, 1.25, 0.85, 1.25), palmPts, true);

    // Cypress: dark wind-bent evergreens on the hills and the bluff
    const cypPts = [...this.scatterCoast(rng, 190, { side: -1, minLat: bOff + 15, maxLat: 100, radius: 2.2 }), ...this.scatterCoast(rng, 60, { side: 1, minLat: bOff + 16, maxLat: 70, radius: 2.2, minY: wY + 1.6 })];
    this.addTreeLods(cypress.trunk, barkMat, [cypress.crown, cypressMid.crown, cypressFar.crown], coniferMat, makeItems(cypPts, 0.85, 1.3, 0.85, 1.35), cypPts, true);

    // Coastal pines: umbrella crowns on the cliff tops inland
    const pinePts = this.scatterCoast(rng, 230, { side: -1, minLat: bOff + 16, maxLat: 110, radius: 2.4 });
    this.addTreeLods(pine.trunk, barkMat, [pine.crown, pineMid.crown, pineFar.crown], crownMat, makeItems(pinePts, 0.85, 1.35, 0.85, 1.4), pinePts, true);

    // Broadleaf oaks: denser, rounder crowns in the sheltered gullies
    const oakPts = this.scatterCoast(rng, 190, { side: -1, minLat: bOff + 15, maxLat: 90, radius: 2.4 });
    this.addTreeLods(oak.trunk, barkMat, [oak.crown, oakMid.crown, oakFar.crown], crownMat, makeItems(oakPts, 0.8, 1.25, 0.8, 1.3), oakPts, true);

    // Bushes: cliff tops, bluff and the strip behind the terrace
    const bushGeo = makeBushGeometry();
    const bushMat = makeLeafBlobMaterial();
    this.disposables.push(bushGeo, bushMat);
    const bushPts = [...this.scatterCoast(rng, 300, { side: -1, minLat: bOff + 14, maxLat: 70, radius: 1.0, minY: wY + 8 }), ...this.scatterCoast(rng, 130, { side: 1, minLat: bOff + 15, maxLat: 55, radius: 1.0, minY: wY + 1.4 })];
    this.addInstanced(
      bushGeo,
      bushMat,
      bushPts.map((p) => ({ x: p.x, y: p.y - 0.1, z: p.z, yaw: rng() * 6, sx: 0.7 + rng() * 1.0, sy: 0.55 + rng() * 0.85, sz: 0.7 + rng() * 1.0 })),
      false,
    );

    // Rocks: shore boulders in the surf and fallen blocks on the cliff slopes
    const rockTex = makeRockTexture(87);
    const rockMat = new THREE.MeshStandardMaterial({ map: rockTex, vertexColors: false, roughness: 1.0, flatShading: true, color: 0xb0a48f });
    const rockGeo = makeRockGeometry(3, 1);
    this.disposables.push(rockTex, rockMat, rockGeo);
    const shoreRocks = this.scatterCoast(rng, 90, { side: 1, minLat: bOff + 22, maxLat: 80, radius: 1.2, minY: wY - 1.4, maxY: wY + 6 });
    const cliffRocks = this.scatterCoast(rng, 50, { side: -1, minLat: bOff + 13.5, maxLat: 26, radius: 1.2, minY: wY + 6 });
    this.addInstanced(
      rockGeo,
      rockMat,
      [...shoreRocks, ...cliffRocks].map((p) => ({ x: p.x, y: p.y + 0.1, z: p.z, yaw: rng() * 6, sx: 0.8 + rng() * 2.4, sy: 0.6 + rng() * 1.6, sz: 0.8 + rng() * 2.4 })),
      true,
    );

    // Grass tufts close to the road: terrace strip on the sea side and the cliff top on the land side
    const tuftGeo = makeGrassTuftGeometry();
    const tuftTex = makeGrassTuftTexture();
    const tuftMat = new THREE.MeshStandardMaterial({ map: tuftTex, alphaTest: 0.35, side: THREE.DoubleSide, roughness: 1.0, color: 0xa8b890 });
    tuftMat.name = 'sway';
    this.disposables.push(tuftGeo, tuftTex, tuftMat);
    const tufts: Array<{ x: number; y: number; z: number; yaw: number; sx: number; sy: number; sz: number }> = [];
    const g = this.gridSample;
    const nearStart = (idx: number): number => {
      let d = idx - g;
      if (d > this.sampleCount / 2) d -= this.sampleCount;
      if (d < -this.sampleCount / 2) d += this.sampleCount;
      return d * this.spacing;
    };
    let guard = 0;
    while (tufts.length < 900 && guard < 7000) {
      guard++;
      const idx = Math.floor(rng() * this.sampleCount);
      const s = this.samples[idx];
      const side = rng() < 0.42 ? 1 : -1;
      const lat = side > 0 ? bOff + 1.0 + rng() * 10.4 : bOff + 13.2 + rng() * 24;
      const along = (rng() - 0.5) * 3;
      const x = s.x + s.rx * lat + s.tx * along;
      const z = s.z + s.rz * lat + s.tz * along;
      const y = this.terrainHeightAt(x, z);
      if (y < wY + 1.4) continue;
      // Keep the grandstand and catch-fence apron clear of tufts
      if (side > 0) {
        const dist = nearStart(idx);
        if (dist > -34 && dist < 58) continue;
      }
      const sc = 0.7 + rng() * 0.9;
      tufts.push({ x, y: y - 0.02, z, yaw: rng() * Math.PI, sx: sc, sy: sc * (0.75 + rng() * 0.7), sz: sc });
    }
    this.addInstanced(tuftGeo, tuftMat, tufts, false);
  }

  /**
   * Wide ground around the terrain. Detailed themes get a sloped apron that carries the terrain
   * material (same splat, colours and attributes) from the boundary heights down to the outer
   * ground, so there is no tone edge or step where the terrain tile ends.
   */
  private addGroundSkirt(color: number): void {
    if (this.terrainMat && this.def.theme !== 'coast') {
      this.addTerrainApron();
      return;
    }
    let minY = Infinity;
    for (let i = 0; i < this.terrainHeights.length; i++) minY = Math.min(minY, this.terrainHeights[i]);
    const cx = (this.bounds.minX + this.bounds.maxX) / 2;
    const cz = (this.bounds.minZ + this.bounds.maxZ) / 2;
    const span = Math.max(this.bounds.maxX - this.bounds.minX, this.bounds.maxZ - this.bounds.minZ);
    const geo = new THREE.CircleGeometry(span * 9, 40);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 1, metalness: 0 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(cx, minY - 1.5, cz);
    mesh.name = 'groundSkirt';
    mesh.receiveShadow = false;
    this.group.add(mesh);
    this.disposables.push(geo, mat);
  }

  private addTerrainApron(): void {
    const mat = this.terrainMat;
    if (!mat) return;
    const nx = this.tnx;
    const nz = this.tnz;
    const cell = this.terrainCell;
    const x0 = this.tx0;
    const z0 = this.tz0;
    const heights = this.terrainHeights;
    const pal = this.def.palette;
    const cBase = new THREE.Color(pal.groundColor);
    const cAccent = new THREE.Color(pal.groundAccent);
    const cSnow = new THREE.Color(0xf2f6fb);
    const tmp = new THREE.Color();
    const loop: Array<[number, number]> = [];
    for (let i = 0; i < nx; i++) loop.push([i, 0]);
    for (let j = 1; j < nz; j++) loop.push([nx - 1, j]);
    for (let i = nx - 2; i >= 0; i--) loop.push([i, nz - 1]);
    for (let j = nz - 2; j >= 1; j--) loop.push([0, j]);
    const M = loop.length;
    const cx = x0 + (nx - 1) * cell * 0.5;
    const cz = z0 + (nz - 1) * cell * 0.5;
    let minY = Infinity;
    for (let i = 0; i < heights.length; i++) minY = Math.min(minY, heights[i]);
    const skirtY = minY - 1.5;
    const F = [1, 1.32, 2.1, 6.5];
    const R = F.length;
    const vCount = M * R;
    const pos = new Float32Array(vCount * 3);
    const cols = new Float32Array(vCount * 3);
    const sed = new Float32Array(vCount);
    const slope = new Float32Array(vCount);
    let p = 0;
    let ci = 0;
    for (let r = 0; r < R; r++) {
      for (let m = 0; m < M; m++) {
        const [ii, jj] = loop[m];
        const bx = x0 + ii * cell;
        const bz = z0 + jj * cell;
        const bh = heights[jj * nx + ii];
        let x = bx;
        let z = bz;
        let y = bh;
        if (r > 0) {
          const f = F[r];
          x = cx + (bx - cx) * f;
          z = cz + (bz - cz) * f;
          y = r === R - 1 ? skirtY : skirtY + (bh - skirtY) * (r === 1 ? 0.68 : 0.24);
        }
        pos[p++] = x;
        pos[p++] = y;
        pos[p++] = z;
        const noise = vnoise(x * 0.08, z * 0.08);
        tmp.copy(cBase).lerp(cAccent, clamp01((noise - 0.35) * 1.6));
        if (this.def.theme === 'alpine') {
          const snow = clamp01((y - 24) / 14 + (noise - 0.5) * 0.5);
          tmp.lerp(cSnow, snow);
        }
        cols[ci++] = tmp.r;
        cols[ci++] = tmp.g;
        cols[ci++] = tmp.b;
        const vi = r * M + m;
        sed[vi] = 0;
        slope[vi] = r === 0 || r === R - 1 ? 0.45 : 0.28;
      }
    }
    const indices: number[] = [];
    for (let r = 0; r < R - 1; r++) {
      for (let m = 0; m < M; m++) {
        const a = r * M + m;
        const b = r * M + ((m + 1) % M);
        const c = a + M;
        const d = b + M;
        indices.push(a, b, c, b, d, c);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    geo.setAttribute('aSediment', new THREE.BufferAttribute(sed, 1));
    geo.setAttribute('aSlope', new THREE.BufferAttribute(slope, 1));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.name = 'terrainApron';
    this.group.add(mesh);
    this.disposables.push(geo);

    // Outer flat ground in the same material so the apron edge is invisible
    const span = Math.max(this.bounds.maxX - this.bounds.minX, this.bounds.maxZ - this.bounds.minZ);
    const cg = new THREE.CircleGeometry(span * 9, 40);
    cg.rotateX(-Math.PI / 2);
    const n = cg.getAttribute('position').count;
    const cc = new Float32Array(n * 3);
    const cs = new Float32Array(n);
    const csl = new Float32Array(n);
    tmp.copy(cBase).lerp(cAccent, 0.4);
    for (let i = 0; i < n; i++) {
      cc[i * 3] = tmp.r;
      cc[i * 3 + 1] = tmp.g;
      cc[i * 3 + 2] = tmp.b;
      cs[i] = 0;
      csl[i] = 0.45;
    }
    cg.setAttribute('color', new THREE.BufferAttribute(cc, 3));
    cg.setAttribute('aSediment', new THREE.BufferAttribute(cs, 1));
    cg.setAttribute('aSlope', new THREE.BufferAttribute(csl, 1));
    const cm = new THREE.Mesh(cg, mat);
    cm.position.set(cx, skirtY, cz);
    cm.name = 'groundSkirt';
    cm.receiveShadow = false;
    this.group.add(cm);
    this.disposables.push(cg);
  }

  /** Tall grass tufts near the road edge for the non-coast detailed themes (one instanced draw call). */
  private scatterTufts(rng: () => number, count: number, spread: number, tint: number, densityPow = 1.6): void {
    const N = this.sampleCount;
    const pts: Array<{ x: number; y: number; z: number }> = [];
    let guard = 0;
    while (pts.length < count && guard < count * 12) {
      guard++;
      const idx = Math.floor(rng() * N);
      const s = this.samples[idx];
      const side = rng() < 0.5 ? 1 : -1;
      const off = this.barrierOffset + 0.9 + Math.pow(rng(), densityPow) * spread;
      const lat = side * off;
      const along = (rng() - 0.5) * 3;
      const x = s.x + s.rx * lat + s.tx * along;
      const z = s.z + s.rz * lat + s.tz * along;
      // Keep tufts off the tarmac / run-off in case of tight hairpins
      if (Math.abs(this.terrainHeightAt(x, z) - s.y) < 0.05 && off < this.barrierOffset + 1.0) continue;
      pts.push({ x, y: this.terrainHeightAt(x, z), z });
    }
    if (pts.length === 0) return;
    const geo = makeGrassTuftGeometry();
    const tex = makeGrassTuftTexture();
    const mat = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.35, side: THREE.DoubleSide, roughness: 1.0, color: tint });
    mat.name = 'sway';
    this.addInstanced(
      geo,
      mat,
      pts.map((p) => {
        const sc = 0.8 + rng() * 1.1;
        return { x: p.x, y: p.y - 0.03, z: p.z, yaw: rng() * Math.PI, sx: sc, sy: sc * (0.75 + rng() * 0.8), sz: sc };
      }),
      false,
    );
    this.disposables.push(geo, tex, mat);
  }

  private sceneryAlpine(rng: () => number): void {
    this.addGroundSkirt(0xcfd8e0);
    const woodTex = makeWoodTexture(43);
    const rockTex = makeRockTexture(87);
    const barkMat = makeBarkMaterial(83);
    const crownMat = makeLeafBlobMaterial();
    const coniferMat = makeConiferMaterial(0xc4d6c8);
    const spruce = makeAlpineSpruceGeometries(0);
    const spruceMid = makeAlpineSpruceGeometries(1);
    const spruceFar = makeAlpineSpruceGeometries(2);
    const pine = makePineGeometries(0);
    const pineMid = makePineGeometries(1);
    const pineFar = makePineGeometries(2);
    const cypress = makeCypressGeometries(0);
    const cypressMid = makeCypressGeometries(1);
    const cypressFar = makeCypressGeometries(2);
    this.disposables.push(woodTex, rockTex, barkMat, crownMat, coniferMat, spruce.trunk, spruce.crown, spruceMid.crown, spruceFar.crown, pine.trunk, pine.crown, pineMid.crown, pineFar.crown, cypress.trunk, cypress.crown, cypressMid.crown, cypressFar.crown);

    const place = (pts: ScatterPoint[], sMin: number, sMax: number, hMin: number, hMax: number, draw = true) =>
      pts.map((p) => {
        const sx = sMin + rng() * (sMax - sMin);
        return {
          x: p.x,
          y: p.y - 0.25,
          z: p.z,
          yaw: rng() * Math.PI * 2,
          sx,
          sy: hMin + rng() * (hMax - hMin),
          sz: sx,
          color: draw ? new THREE.Color().setRGB(0.86 + rng() * 0.22, 0.9 + rng() * 0.2, 0.86 + rng() * 0.2) : undefined,
        };
      });

    // Spruce forest: dense on the lower slopes (below the snow line), thinning as the ground climbs
    let sum = 0;
    for (const s of this.samples) sum += s.y;
    let maxY = -Infinity;
    for (const s of this.samples) maxY = Math.max(maxY, s.y);
    const snowLine = Math.max(sum / this.samples.length + 12, maxY + 3);
    const sprucePts = this.scatter(rng, 600, { minClear: 0, maxSpread: 82, radius: 2.0 }).filter((p) => p.y < snowLine + 4);
    const spruceItems = place(sprucePts, 0.75, 1.3, 0.78, 1.35);
    this.addTreeLods(spruce.trunk, barkMat, [spruce.crown, spruceMid.crown, spruceFar.crown], coniferMat, spruceItems, sprucePts, true);

    // A few mountain pines and dark cypress on the upper slopes and ridge tops
    const upper = this.scatter(rng, 150, { minClear: 0, maxSpread: 110, radius: 2.2 }).filter((p) => p.y >= snowLine - 6);
    const pineItems = place(upper, 0.7, 1.1, 0.72, 1.15);
    this.addTreeLods(cypress.trunk, barkMat, [cypress.crown, cypressMid.crown, cypressFar.crown], coniferMat, pineItems, upper, true);
    const ridge = this.scatter(rng, 90, { minClear: 0, maxSpread: 130, radius: 2.4 }).filter((p) => p.y >= snowLine + 2);
    const ridgeItems = place(ridge, 0.7, 1.1, 0.7, 1.15);
    this.addTreeLods(pine.trunk, barkMat, [pine.crown, pineMid.crown, pineFar.crown], crownMat, ridgeItems, ridge, true);

    // Boulders and outcrops: grey alpine rock blocks, many half buried in the slope
    const rockGeo = makeRockGeometry(5, 1);
    const rockMat = new THREE.MeshStandardMaterial({ map: rockTex, color: 0x9a9c9e, roughness: 1.0, flatShading: true });
    this.disposables.push(rockGeo, rockMat);
    const rocks = this.scatter(rng, 150, { minClear: 0, maxSpread: 95, radius: 2.0 });
    this.addInstanced(
      rockGeo,
      rockMat,
      rocks.map((p) => ({ x: p.x, y: p.y + 0.1, z: p.z, yaw: rng() * 6, sx: 0.8 + rng() * 2.6, sy: 0.6 + rng() * 1.5, sz: 0.8 + rng() * 2.6 })),
      true,
    );

    // Distant snow-capped peaks ringing the valley (rock-textured, snow on the upper faces)
    const cx = (this.bounds.minX + this.bounds.maxX) / 2;
    const cz = (this.bounds.minZ + this.bounds.maxZ) / 2;
    const span = Math.max(this.bounds.maxX - this.bounds.minX, this.bounds.maxZ - this.bounds.minZ);
    const peakGeo = makeAlpinePeakGeometry(11);
    const peakMat = new THREE.MeshStandardMaterial({ map: rockTex, bumpMap: rockTex, bumpScale: 1.8, color: 0x9fb0c4, vertexColors: true, roughness: 0.95, flatShading: true });
    this.disposables.push(peakGeo, peakMat);
    const peaks: Array<{ x: number; y: number; z: number; yaw: number; sx: number; sy: number; sz: number }> = [];
    const peakCount = 16;
    for (let i = 0; i < peakCount; i++) {
      const a = (i / peakCount) * Math.PI * 2 + 0.3 + rng() * 0.2;
      const r = span * (0.88 + rng() * 0.42);
      const h = 180 + rng() * 260;
      const w = h * (0.42 + rng() * 0.2);
      peaks.push({ x: cx + Math.cos(a) * r, y: -26 - rng() * 20, z: cz + Math.sin(a) * r, yaw: rng() * 6, sx: w, sy: h, sz: w * (0.8 + rng() * 0.3) });
    }
    this.addInstanced(peakGeo, peakMat, peaks, false);
    this.scatterTufts(rng, 260, 22, 0x8a9878);
  }

  private sceneryForest(rng: () => number): void {
    this.addGroundSkirt(0x3b3d2c);
    const woodTex = makeWoodTexture(43);
    const rockTex = makeRockTexture(87);
    const barkMat = makeBarkMaterial(85);
    const crownMat = makeLeafBlobMaterial();
    const coniferMat = makeConiferMaterial(0xb8cdb4);
    const tree = makeForestTreeGeometries(0);
    const treeMid = makeForestTreeGeometries(1);
    const treeFar = makeForestTreeGeometries(2);
    const oak = makeOakGeometries(0);
    const oakMid = makeOakGeometries(1);
    const oakFar = makeOakGeometries(2);
    const pine = makePineGeometries(0);
    const pineMid = makePineGeometries(1);
    const pineFar = makePineGeometries(2);
    this.disposables.push(woodTex, rockTex, barkMat, crownMat, coniferMat, tree.trunk, tree.crown, treeMid.crown, treeFar.crown, oak.trunk, oak.crown, oakMid.crown, oakFar.crown, pine.trunk, pine.crown, pineMid.crown, pineFar.crown);

    // Mixed, deeper greens: less yellow (lime) and more blue-green so the canopy is not uniform
    const greens = [
      new THREE.Color().setRGB(0.24, 0.38, 0.25),
      new THREE.Color().setRGB(0.3, 0.44, 0.29),
      new THREE.Color().setRGB(0.4, 0.43, 0.27),
      new THREE.Color().setRGB(0.2, 0.34, 0.29),
      new THREE.Color().setRGB(0.33, 0.4, 0.25),
      new THREE.Color().setRGB(0.27, 0.39, 0.23),
    ];
    const items = (pts: ScatterPoint[], sMin: number, sMax: number, hMin: number, hMax: number) =>
      pts.map((p) => {
        const sx = sMin + rng() * (sMax - sMin);
        return {
          x: p.x,
          y: p.y - 0.3,
          z: p.z,
          yaw: rng() * Math.PI * 2,
          sx,
          sy: hMin + rng() * (hMax - hMin),
          sz: sx,
          color: greens[Math.floor(rng() * greens.length)],
        };
      });

    // Dense tall broadleaf canopy right up to the barriers
    const treePts = this.scatter(rng, 720, { minClear: 0, maxSpread: 68, radius: 2.4 });
    const treeItems = items(treePts, 0.9, 1.5, 0.9, 1.42);
    this.addTreeLods(tree.trunk, barkMat, [tree.crown, treeMid.crown, treeFar.crown], crownMat, treeItems, treePts, true);

    // Mid-story oaks and a few tall forest pines for a broken canopy with gaps of light
    const oakPts = this.scatter(rng, 200, { minClear: 0, maxSpread: 50, radius: 2.2 });
    const oakItems = items(oakPts, 0.8, 1.25, 0.8, 1.25);
    this.addTreeLods(oak.trunk, barkMat, [oak.crown, oakMid.crown, oakFar.crown], crownMat, oakItems, oakPts, true);
    const pinePts = this.scatter(rng, 140, { minClear: 0, maxSpread: 86, radius: 2.2 });
    const pineItems = items(pinePts, 0.85, 1.3, 0.9, 1.35);
    this.addTreeLods(pine.trunk, barkMat, [pine.crown, pineMid.crown, pineFar.crown], coniferMat, pineItems, pinePts, true);

    // Undergrowth: bushes and saplings crowding the forest floor
    const bushGeo = makeBushGeometry();
    const bushMat = makeLeafBlobMaterial();
    this.disposables.push(bushGeo, bushMat);
    const bushPts = this.scatter(rng, 600, { minClear: 0, maxSpread: 44, radius: 1.1 });
    this.addInstanced(
      bushGeo,
      bushMat,
      bushPts.map((p) => ({
        x: p.x,
        y: p.y - 0.12,
        z: p.z,
        yaw: rng() * 6,
        sx: 0.7 + rng() * 1.1,
        sy: 0.6 + rng() * 0.9,
        sz: 0.7 + rng() * 1.1,
        color: greens[Math.floor(rng() * greens.length)],
      })),
    );

    // Mossy boulders
    const mossGeo = makeMossyRockGeometry(7);
    const mossMat = new THREE.MeshStandardMaterial({ map: rockTex, vertexColors: true, roughness: 1.0, flatShading: true, color: 0xdfe8d8 });
    this.disposables.push(mossGeo, mossMat);
    const rocks = this.scatter(rng, 110, { minClear: 0, maxSpread: 48, radius: 1.4 });
    this.addInstanced(
      mossGeo,
      mossMat,
      rocks.map((p) => ({ x: p.x, y: p.y + 0.1, z: p.z, yaw: rng() * 6, sx: 0.7 + rng() * 1.8, sy: 0.5 + rng() * 1.0, sz: 0.7 + rng() * 1.8 })),
      true,
    );

    this.scatterTufts(rng, 760, 22, 0x6f8a5a, 1.5);
  }

  private sceneryDesert(rng: () => number): void {
    this.addGroundSkirt(0xcaa877);
    const rockTex = makeRockTexture(87);
    const woodTex = makeWoodTexture(43);

    // ---- Mesas and buttes: flat-topped rock towers with banded strata, set back from the road
    const mesaGeo = makeMesaGeometry(3);
    mesaGeo.translate(0, 0.5, 0);
    const mesaMat = new THREE.MeshStandardMaterial({ map: rockTex, color: 0xc27a48, roughness: 1.0, flatShading: true });
    this.disposables.push(mesaGeo, mesaMat);
    const mesaPts = this.scatter(rng, 44, { minClear: 0, maxSpread: 190, radius: 12 });
    const mesaCols = [new THREE.Color(0.95, 0.82, 0.72), new THREE.Color(1.0, 0.88, 0.76), new THREE.Color(0.82, 0.68, 0.6), new THREE.Color(1.0, 0.78, 0.62)];
    this.addInstanced(
      mesaGeo,
      mesaMat,
      mesaPts.map((p) => {
        const r = 12 + rng() * 26;
        const h = 12 + rng() * 40;
        return {
          x: p.x,
          y: p.y - 2,
          z: p.z,
          yaw: rng() * 6,
          sx: r,
          sy: h,
          sz: r * (0.7 + rng() * 0.5),
          color: mesaCols[Math.floor(rng() * mesaCols.length)],
        };
      }),
      true,
    );

    // ---- Rock formations and boulders: red sandstone blocks, some tall hoodoos
    const rockGeo = makeRockGeometry(9, 1);
    const rockMat = new THREE.MeshStandardMaterial({ map: rockTex, color: 0xbf7a4e, roughness: 1.0, flatShading: true });
    this.disposables.push(rockGeo, rockMat);
    const near = this.scatter(rng, 130, { minClear: 0, maxSpread: 70, radius: 2.0 });
    const far = this.scatter(rng, 70, { minClear: 0, maxSpread: 160, radius: 6.0 });
    this.addInstanced(
      rockGeo,
      rockMat,
      [...near, ...far].map((p, i) => {
        const big = i >= near.length;
        return {
          x: p.x,
          y: p.y + (big ? -1.5 : 0.1),
          z: p.z,
          yaw: rng() * 6,
          sx: big ? 4 + rng() * 9 : 0.8 + rng() * 2.6,
          sy: big ? 5 + rng() * 14 : 0.6 + rng() * 1.8,
          sz: big ? 4 + rng() * 9 : 0.8 + rng() * 2.6,
          color: rng() < 0.5 ? new THREE.Color().setRGB(0.96, 0.84, 0.74) : new THREE.Color().setRGB(1.04, 0.86, 0.7),
        };
      }),
      true,
    );

    // ---- Dry scrub: low sage bushes in olive and straw tones
    const shrubGeo = makeDesertShrubGeometry();
    const shrubMat = makeFoliageMaterial('leaf', 0xd9cfa8);
    this.disposables.push(shrubGeo, shrubMat);
    const shrubPts = this.scatter(rng, 760, { minClear: 0, maxSpread: 40, radius: 0.8 });
    const shrubCols = [new THREE.Color().setRGB(0.95, 0.95, 0.82), new THREE.Color().setRGB(1.05, 1.0, 0.82), new THREE.Color().setRGB(0.86, 0.88, 0.74)];
    this.addInstanced(
      shrubGeo,
      shrubMat,
      shrubPts.map((p) => {
        const sc = 0.6 + rng() * 1.1;
        return {
          x: p.x,
          y: p.y - 0.05,
          z: p.z,
          yaw: rng() * 6,
          sx: sc,
          sy: sc * (0.7 + rng() * 0.5),
          sz: sc,
          color: shrubCols[Math.floor(rng() * shrubCols.length)],
        };
      }),
    );

    // ---- Cacti: tall saguaro-style columns with a couple of arms on some
    const cacti = this.scatter(rng, 60, { minClear: 0, maxSpread: 60, radius: 1.6 });
    const cactusGeo = new THREE.CylinderGeometry(0.24, 0.3, 3.8, 7);
    cactusGeo.translate(0, 1.9, 0);
    const cactusMat = new THREE.MeshStandardMaterial({ color: 0x5c7a44, roughness: 0.9 });
    this.disposables.push(cactusGeo, cactusMat);
    this.addInstanced(
      cactusGeo,
      cactusMat,
      cacti.map((p) => ({ x: p.x, y: p.y - 0.1, z: p.z, yaw: rng() * 6, sx: 0.9 + rng() * 0.3, sy: 0.7 + rng() * 0.8, sz: 0.9 + rng() * 0.3 })),
      true,
    );

    // ---- Dry grass tufts and roadside scrub near the road edges
    const tuftGeo = makeGrassTuftGeometry();
    const tuftTex = makeDryGrassTuftTexture();
    const tuftMat = new THREE.MeshStandardMaterial({ map: tuftTex, alphaTest: 0.34, side: THREE.DoubleSide, roughness: 1.0, color: 0xd8c090 });
    tuftMat.name = 'sway';
    this.disposables.push(tuftGeo, tuftTex, tuftMat);
    const tuftPts = this.scatter(rng, 1250, { minClear: 0, maxSpread: 30, radius: 0.5 });
    this.addInstanced(
      tuftGeo,
      tuftMat,
      tuftPts.map((p) => {
        const sc = 0.8 + rng() * 0.9;
        return { x: p.x, y: p.y - 0.03, z: p.z, yaw: rng() * Math.PI, sx: sc, sy: sc * (0.7 + rng() * 0.7), sz: sc };
      }),
    );
    // Desert start straight: extra dry grass and low scrub on the sand beside the grid
    const startTufts: Array<{ x: number; y: number; z: number; yaw: number; sx: number; sy: number; sz: number }> = [];
    const startScrub: Array<{ x: number; y: number; z: number; yaw: number; sx: number; sy: number; sz: number; color: THREE.Color }> = [];
    const nS = this.sampleCount;
    for (let k = 0; k < 260; k++) {
      const s = this.samples[Math.floor(rng() * nS)];
      const side = rng() < 0.5 ? 1 : -1;
      const lat = side * (this.barrierOffset + 1.2 + rng() * 14);
      const x = s.x + s.rx * lat;
      const z = s.z + s.rz * lat;
      const y = this.terrainHeightAt(x, z);
      const sc = 0.7 + rng() * 1.0;
      startTufts.push({ x, y: y - 0.03, z, yaw: rng() * Math.PI, sx: sc, sy: sc * (0.7 + rng() * 0.6), sz: sc });
    }
    for (let k = 0; k < 140; k++) {
      const s = this.samples[Math.floor(rng() * nS)];
      const side = rng() < 0.5 ? 1 : -1;
      const lat = side * (this.barrierOffset + 2.2 + rng() * 12);
      const x = s.x + s.rx * lat + (rng() - 0.5) * 2;
      const z = s.z + s.rz * lat + (rng() - 0.5) * 2;
      const y = this.terrainHeightAt(x, z);
      const sc = 0.6 + rng() * 0.9;
      startScrub.push({ x, y: y - 0.05, z, yaw: rng() * 6, sx: sc, sy: sc * (0.65 + rng() * 0.4), sz: sc, color: shrubCols[Math.floor(rng() * shrubCols.length)] });
    }
    this.addInstanced(tuftGeo, tuftMat, startTufts);
    const shrubGeo2 = makeDesertShrubGeometry();
    const shrubMat2 = makeFoliageMaterial('leaf', 0xd9cfa8);
    this.disposables.push(shrubGeo2, shrubMat2);
    this.addInstanced(shrubGeo2, shrubMat2, startScrub);
    void woodTex;
  }

  private sceneryUrban(rng: () => number): void {
    void rng;
    this.addGroundSkirt(0x23262d);
    const urban = new UrbanScenery({
      samples: this.samples,
      sampleCount: this.sampleCount,
      spacing: this.spacing,
      halfWidth: this.halfWidth,
      barrierOffset: this.barrierOffset,
      length: this.length,
    });
    this.urban = urban;
    this.group.add(urban.group);
    if (this.nightLevel >= 0) urban.setNight(this.nightLevel);
  }

  // =============================================================================================
  // Landmarks: gantry, pit building, tunnels, bridges
  // =============================================================================================

  private buildLandmarks(): void {
    this.buildGantry();
    this.buildPit();
    if (this.def.tunnels) this.buildTunnels();
    if (this.def.bridges) this.buildBridgeDecks();
  }

  private buildGantry(): void {
    // The coast uses the modelled lattice start gantry built in TracksideDetail.
    // The detailed circuits (coast, alpine, forest, desert) get the lattice gantry from TracksideDetail.
    if (DETAILED_THEMES.has(this.def.theme)) return;
    const s = this.samples[0];
    const g = new THREE.Group();
    g.position.set(s.x, s.y, s.z);
    g.rotation.y = Math.atan2(-s.rz, s.rx);
    const metal = new THREE.MeshStandardMaterial({ color: 0x1c1f24, metalness: 0.6, roughness: 0.4 });
    this.disposables.push(metal);
    const span = this.barrierOffset + 0.9;
    const pillarGeo = new THREE.BoxGeometry(0.42, 6.6, 0.42);
    const beamGeo = new THREE.BoxGeometry(span * 2 + 0.42, 0.95, 0.42);
    this.disposables.push(pillarGeo, beamGeo);
    for (const side of [-1, 1]) {
      const p = new THREE.Mesh(pillarGeo, metal);
      p.position.set(side * span, 3.3, 0);
      p.castShadow = true;
      g.add(p);
    }
    const beam = new THREE.Mesh(beamGeo, metal);
    beam.position.set(0, 6.6, 0);
    beam.castShadow = true;
    g.add(beam);
    const bannerTex = makeTexture(1024, 96, (ctx, w, h) => {
      ctx.fillStyle = '#0b0e13';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#d8ff3c';
      ctx.fillRect(0, h - 6, w, 6);
      ctx.font = 'bold 48px Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#f2f5f8';
      ctx.fillText(this.name.toUpperCase(), w / 2, h / 2 - 2);
    });
    const bannerMat = new THREE.MeshBasicMaterial({ map: bannerTex });
    const bannerGeo = new THREE.PlaneGeometry(Math.min(span * 1.8, 26), 0.8);
    this.disposables.push(bannerTex, bannerMat, bannerGeo);
    for (const side of [-1, 1]) {
      const b = new THREE.Mesh(bannerGeo, bannerMat);
      b.position.set(0, 6.6, side * 0.225);
      if (side < 0) b.rotation.y = Math.PI;
      g.add(b);
    }
    this.group.add(g);
  }

  private buildPit(): void {
    const s = this.samples[Math.min(this.sampleCount - 1, 26)];
    const side = 1;
    const lat = side * (this.barrierOffset + 13);
    const g = new THREE.Group();
    g.position.set(s.x + s.rx * lat, s.y - 0.05, s.z + s.rz * lat);
    g.rotation.y = Math.atan2(-s.rz, s.rx) + Math.PI / 2;
    const night = this.def.palette.night;
    const concTex = makeConcretePanelTexture(37);
    const wallTex = makeTexture(256, 256, (ctx, w, h) => {
      ctx.fillStyle = night ? '#3a4254' : '#e9ebec';
      ctx.fillRect(0, 0, w, h);
      const rng = mulberry32(417);
      // Panel joints
      ctx.strokeStyle = 'rgba(0,0,0,0.16)';
      ctx.lineWidth = 2;
      for (let y = 0; y <= h; y += 64) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }
      for (let x = 0; x <= w; x += 128) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      // Stains and grime under the roofline
      for (let i = 0; i < 26; i++) {
        const x = rng() * w;
        const len = 20 + rng() * 80;
        const gr = ctx.createLinearGradient(0, 0, 0, len);
        gr.addColorStop(0, `rgba(60,58,52,${0.12 + rng() * 0.12})`);
        gr.addColorStop(1, 'rgba(60,58,52,0)');
        ctx.fillStyle = gr;
        ctx.fillRect(x, 0, 2 + rng() * 5, len);
      }
      for (let i = 0; i < 500; i++) {
        ctx.fillStyle = `rgba(90,90,84,${0.04 + rng() * 0.06})`;
        ctx.fillRect(rng() * w, rng() * h, 2 + rng() * 5, 1 + rng() * 3);
      }
    });
    const shutterTex = makeTexture(128, 128, (ctx, w, h) => {
      ctx.fillStyle = night ? '#4a5364' : '#b8bcc0';
      ctx.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 8) {
        ctx.fillStyle = 'rgba(0,0,0,0.24)';
        ctx.fillRect(0, y, w, 2);
        ctx.fillStyle = 'rgba(255,255,255,0.18)';
        ctx.fillRect(0, y + 2, w, 2);
      }
      ctx.fillStyle = 'rgba(40,40,40,0.25)';
      ctx.fillRect(0, h - 10, w, 10);
    });
    const timingTex = makeTexture(512, 192, (ctx, w, h) => {
      ctx.fillStyle = '#070b10';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#ffd24a';
      ctx.font = 'bold 30px Arial, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('LIVE TIMING', 16, 36);
      ctx.fillStyle = '#e8eef4';
      ctx.font = 'bold 24px monospace';
      const rows = [['1', 'R. VEGA', '54.975'], ['2', 'M. SATO', '+1.075'], ['3', 'L. DUVAL', '+2.333'], ['4', 'A. NOVAK', '+2.908'], ['5', 'YOU', '+3.408']];
      rows.forEach((r, i) => {
        ctx.fillStyle = i === 4 ? '#ffd24a' : '#e8eef4';
        ctx.fillText(r[0], 18, 72 + i * 25);
        ctx.fillText(r[1], 55, 72 + i * 25);
        ctx.fillText(r[2], 330, 72 + i * 25);
      });
      ctx.fillStyle = '#22c55e';
      ctx.fillRect(0, 0, 6, h);
    });
    const signTex = makeTexture(512, 128, (ctx, w, h) => {
      ctx.fillStyle = night ? '#122036' : '#13263d';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#f2f5f8';
      ctx.font = 'bold 58px Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('VELOCITY PIT', w / 2, h / 2);
      ctx.fillStyle = '#d23b2a';
      ctx.fillRect(0, h - 12, w, 12);
    });
    const wallMat = new THREE.MeshStandardMaterial({ map: wallTex, color: 0xffffff, roughness: 0.72 });
    const concMat = new THREE.MeshStandardMaterial({ map: concTex, bumpMap: concTex, bumpScale: 0.6, color: night ? 0x8a90a0 : 0xc4c6c4, roughness: 0.9 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x1e2329, roughness: 0.55, metalness: 0.35 });
    const glassMat = new THREE.MeshStandardMaterial({
      color: night ? 0x2a3142 : 0x16232e,
      emissive: night ? 0xffdf9a : 0x000000,
      emissiveIntensity: night ? 0.85 : 0,
      roughness: 0.08,
      metalness: 0.65,
    });
    const frameMat = new THREE.MeshStandardMaterial({ color: night ? 0x1c2330 : 0x2b3036, roughness: 0.5, metalness: 0.5 });
    const shutterMat = new THREE.MeshStandardMaterial({ map: shutterTex, roughness: 0.65, metalness: 0.3 });
    const awningMat = new THREE.MeshStandardMaterial({ color: night ? 0x161c26 : 0x1d2a3a, roughness: 0.7, metalness: 0.15 });
    const timingMat = new THREE.MeshBasicMaterial({ map: timingTex, toneMapped: false });
    const signMat = new THREE.MeshBasicMaterial({ map: signTex, toneMapped: false });
    this.disposables.push(concTex, wallTex, shutterTex, timingTex, signTex, wallMat, concMat, roofMat, glassMat, frameMat, shutterMat, awningMat, timingMat, signMat);

    // Collect geometry per material and merge into one mesh per material (about 10 draws total)
    const buckets = new Map<THREE.Material, { geos: THREE.BufferGeometry[]; cast: boolean }>();
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, cast = false): void => {
      geo.translate(x, y, z);
      const flat = geo.index ? geo.toNonIndexed() : geo;
      if (flat !== geo) geo.dispose();
      let b = buckets.get(mat);
      if (!b) {
        b = { geos: [], cast: false };
        buckets.set(mat, b);
      }
      b.geos.push(flat);
      b.cast = b.cast || cast;
    };
    const box = (w: number, h: number, d: number): THREE.BufferGeometry => new THREE.BoxGeometry(w, h, d);

    // ---- Main block, plinth, parapet and roof ----
    add(box(24, 6.2, 10), wallMat, 0, 3.1, 0, true);
    add(box(24.4, 0.5, 10.4), concMat, 0, 0.28, 0, true);
    add(box(24.3, 0.42, 0.36), concMat, 0, 6.42, -5.02, true);
    add(box(24.3, 0.42, 0.36), concMat, 0, 6.42, 5.02);
    add(box(0.36, 0.42, 10.3), concMat, 12.02, 6.42, 0, true);
    add(box(0.36, 0.42, 10.3), concMat, -12.02, 6.42, 0);
    add(box(23.4, 0.22, 9.4), roofMat, 0, 6.3, 0);
    // Roof plant: air handling boxes, vents and a satellite dish
    add(box(2.6, 1.0, 1.8), frameMat, -7.5, 6.95, -1.8, true);
    add(box(2.0, 0.8, 1.6), frameMat, 6.8, 6.85, 2.2, true);
    add(box(0.9, 0.6, 0.9), frameMat, 1.2, 6.75, 2.6);
    const dish = new THREE.SphereGeometry(0.75, 12, 6, 0, Math.PI * 2, 0, Math.PI * 0.42);
    dish.rotateX(-0.9);
    add(dish, frameMat, 8.8, 7.06, -2.8);
    for (let i = 0; i < 3; i++) add(box(0.5, 0.45, 0.5), concMat, -2 + i * 2.4, 6.75, 2.9);

    // ---- Front face (local -z faces the track): recessed glazing band with frames and sills ----
    const faceZ = -5.02;
    // dark glass band behind the frame
    const gl = new THREE.PlaneGeometry(20.4, 1.72);
    gl.rotateY(Math.PI);
    add(gl, glassMat, 0, 3.72, faceZ - 0.03);
    // sill and head
    add(box(21.0, 0.16, 0.28), frameMat, 0, 2.82, faceZ - 0.12);
    add(box(21.0, 0.2, 0.3), frameMat, 0, 4.62, faceZ - 0.13);
    // mullions every bay
    for (let x = -10.2; x <= 10.21; x += 2.04) add(box(0.1, 1.86, 0.22), frameMat, x, 3.72, faceZ - 0.11);
    // glass reflections: lighter strips
    for (let x = -9.2; x <= 9.21; x += 4.08) add(box(0.06, 1.4, 0.02), frameMat, x + 0.5, 3.8, faceZ - 0.06);

    // ---- Pit lane garages: roller shutters with frames and bollards ----
    for (let i = 0; i < 4; i++) {
      const gx = -8.4 + i * 5.6;
      const shq = new THREE.PlaneGeometry(4.4, 2.55);
      shq.rotateY(Math.PI);
      add(shq, shutterMat, gx, 1.42, faceZ - 0.04);
      add(box(4.7, 0.24, 0.3), concMat, gx, 2.78, faceZ - 0.14);
      add(box(0.22, 2.7, 0.3), concMat, gx - 2.32, 1.35, faceZ - 0.14);
      add(box(0.22, 2.7, 0.3), concMat, gx + 2.32, 1.35, faceZ - 0.14);
      // painted team stripe above each garage
      add(box(3.0, 0.16, 0.06), i % 2 === 0 ? frameMat : concMat, gx, 5.05, faceZ - 0.08);
    }
    // side door with frame and stairs
    add(box(1.1, 2.2, 0.12), frameMat, 10.8, 1.15, faceZ - 0.05);
    add(box(1.3, 0.16, 0.3), concMat, 10.8, 2.34, faceZ - 0.1);

    // ---- Upper balcony with railing and supports ----
    add(box(21.0, 0.2, 1.5), concMat, 0, 4.86, faceZ - 0.8, true);
    add(box(21.0, 0.1, 0.08), frameMat, 0, 5.86, faceZ - 1.5);
    add(box(21.0, 0.06, 0.06), frameMat, 0, 5.42, faceZ - 1.5);
    for (let x = -10.3; x <= 10.31; x += 2.06) {
      add(box(0.06, 1.0, 0.06), frameMat, x, 5.36, faceZ - 1.5);
      // diagonal-looking bracket under the deck
      add(box(0.08, 1.1, 0.08), frameMat, x, 4.3, faceZ - 0.55);
    }
    // glass balustrade panels between the rails
    add(box(20.8, 0.7, 0.03), glassMat, 0, 5.45, faceZ - 1.48);

    // ---- Pit-lane canopy over the wall: steel columns and a long roof ----
    const canopyZ = faceZ - 3.4;
    add(box(25.0, 0.22, 4.2), awningMat, 0, 5.05, canopyZ, true);
    add(box(25.0, 0.3, 0.16), frameMat, 0, 4.92, canopyZ - 2.1);
    add(box(25.0, 0.24, 0.14), concMat, 0, 5.32, canopyZ + 2.05);
    for (let x = -11.5; x <= 11.51; x += 4.6) {
      add(box(0.18, 4.9, 0.18), frameMat, x, 2.5, canopyZ - 1.95, true);
      // beam from column up to the building face
      add(box(0.12, 0.12, 4.0), frameMat, x, 4.8, canopyZ + 0.1);
    }
    // timing screen hanging from the front edge of the canopy
    const tq = new THREE.PlaneGeometry(6.4, 2.4);
    tq.rotateY(Math.PI);
    add(tq, timingMat, 6.2, 6.35, canopyZ - 2.14);
    add(box(6.7, 2.7, 0.22), frameMat, 6.2, 6.35, canopyZ - 2.0, true);
    // fascia sign on the building front
    const sq = new THREE.PlaneGeometry(9.2, 2.3);
    sq.rotateY(Math.PI);
    add(sq, signMat, -5.6, 7.4, -5.14);
    add(box(9.6, 2.65, 0.24), frameMat, -5.6, 7.4, -5.02);
    for (const sx of [-8.2, -3.0]) add(box(0.16, 2.2, 0.4), frameMat, sx, 6.9, -4.95);

    // Wall-mounted AC units and conduit
    for (const ax of [-10.5, 10.4]) {
      add(box(1.2, 0.7, 0.5), concMat, ax, 5.5, faceZ - 0.28, true);
      add(box(1.05, 0.55, 0.04), frameMat, ax, 5.5, faceZ - 0.56);
    }
    // Pit wall (low concrete wall along the pit lane edge with caps and joints)
    for (let i = 0; i < 12; i++) {
      add(box(2.0, 0.95, 0.36), concMat, -11 + i * 2.0, 0.48, faceZ - 4.1, true);
      add(box(2.04, 0.1, 0.44), concMat, -11 + i * 2.0, 1.0, faceZ - 4.1);
    }
    // Timing stand / marshal table under the canopy
    add(box(3.2, 0.12, 0.9), concMat, -8.4, 1.1, faceZ - 1.5);
    add(box(0.12, 1.1, 0.12), frameMat, -9.9, 0.55, faceZ - 1.5);
    add(box(0.12, 1.1, 0.12), frameMat, -6.9, 0.55, faceZ - 1.5);

    for (const [mat, b] of buckets) {
      const merged = mergeGeometries(b.geos, false);
      for (const gg of b.geos) gg.dispose();
      if (!merged) continue;
      const m = new THREE.Mesh(merged, mat);
      m.castShadow = b.cast;
      m.receiveShadow = true;
      g.add(m);
      this.disposables.push(merged);
    }
    this.group.add(g);
  }

  private buildTunnels(): void {
    const N = this.sampleCount;
    const range = (i: number) => this.inRange(((i % N) + N) % N / N, this.def.tunnels);
    // Only build complete runs inside tunnel ranges.
    const runs: Array<[number, number]> = [];
    let start = -1;
    for (let i = 0; i <= N; i++) {
      const inside = i < N && range(i);
      if (inside && start < 0) start = i;
      if (!inside && start >= 0) {
        runs.push([start, i - 1]);
        start = -1;
      }
    }
    if (runs.length === 0) return;
    const W = this.barrierOffset + 0.55;
    const H = 5.2;
    const positions: number[] = [];
    const indices: number[] = [];
    const quad = (a: number[], b: number[], c: number[], d: number[]) => {
      const base = positions.length / 3;
      positions.push(...a, ...b, ...c, ...d);
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };
    for (const [a, b] of runs) {
      for (let i = a; i < b; i++) {
        const s0 = this.samples[i];
        const s1 = this.samples[i + 1];
        const P = (s: CenterSample, lat: number, up: number) => [s.x + s.rx * lat, s.y + lat * s.bank + up, s.z + s.rz * lat];
        // Left wall, right wall, roof
        quad(P(s0, -W, -0.2), P(s0, -W, H), P(s1, -W, H), P(s1, -W, -0.2));
        quad(P(s0, W, -0.2), P(s0, W, H), P(s1, W, H), P(s1, W, -0.2));
        quad(P(s0, -W, H), P(s0, W, H), P(s1, W, H), P(s1, -W, H));
      }
      // Portal headers
      for (const end of [a, b]) {
        const s = this.samples[((end % N) + N) % N];
        const P = (lat: number, up: number) => [s.x + s.rx * lat, s.y + lat * s.bank + up, s.z + s.rz * lat];
        quad(P(-W, H), P(W, H), P(W, H + 0.9), P(-W, H + 0.9));
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ color: 0x8a8d90, roughness: 0.95, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    this.disposables.push(geo, mat);

    // Ceiling light strips inside each tunnel
    const stripGeo = new THREE.BoxGeometry(0.22, 0.08, 1.1);
    const stripMat = new THREE.MeshBasicMaterial({ color: 0xfff2cc });
    this.disposables.push(stripGeo, stripMat);
    const strips: Array<{ x: number; y: number; z: number; yaw: number; sx: number; sy: number; sz: number }> = [];
    for (const [a, b] of runs) {
      for (let i = a + 4; i < b - 2; i += Math.max(4, Math.round(12 / Math.max(0.5, this.spacing)))) {
        const s = this.samples[i];
        strips.push({ x: s.x, y: s.y + H - 0.16, z: s.z, yaw: Math.atan2(-s.tx, -s.tz), sx: 1, sy: 1, sz: 1 });
      }
    }
    this.addInstanced(stripGeo, stripMat, strips, false);
  }

  private buildBridgeDecks(): void {
    const N = this.sampleCount;
    const runs: Array<[number, number]> = [];
    let start = -1;
    for (let i = 0; i <= N; i++) {
      const inside = i < N && this.inRange(i / N, this.def.bridges);
      if (inside && start < 0) start = i;
      if (!inside && start >= 0) {
        runs.push([start, i - 1]);
        start = -1;
      }
    }
    if (runs.length === 0) return;
    const W = this.barrierOffset + this.barrierThickness;
    const positions: number[] = [];
    const indices: number[] = [];
    const quad = (a: number[], b: number[], c: number[], d: number[]) => {
      const base = positions.length / 3;
      positions.push(...a, ...b, ...c, ...d);
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };
    const DECK = 1.1;
    for (const [a, b] of runs) {
      for (let i = a; i < b; i++) {
        const s0 = this.samples[i];
        const s1 = this.samples[i + 1];
        const P = (s: CenterSample, lat: number, dy: number) => [s.x + s.rx * lat, s.y + lat * s.bank + dy, s.z + s.rz * lat];
        // Underside + two outer faces
        quad(P(s0, -W, -DECK), P(s0, W, -DECK), P(s1, W, -DECK), P(s1, -W, -DECK));
        quad(P(s0, -W, -DECK), P(s1, -W, -DECK), P(s1, -W, 0), P(s0, -W, 0));
        quad(P(s0, W, -DECK), P(s1, W, -DECK), P(s1, W, 0), P(s0, W, 0));
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ color: 0x9a9a94, roughness: 0.9, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    this.group.add(mesh);
    this.disposables.push(geo, mat);
  }

  // =============================================================================================
  // Queries
  // =============================================================================================

  surfaceOf(handle: number): SurfaceDef {
    return this.surfaceMap.get(handle) ?? SURFACES.asphalt;
  }

  /** Nearest centreline sample. Uses a local window first, then a full scan if far away. */
  nearestSample(x: number, z: number, hint: number): number {
    const N = this.sampleCount;
    let best = -1;
    let bestD = Infinity;
    const scan = (from: number, to: number) => {
      for (let k = from; k <= to; k++) {
        const idx = ((k % N) + N) % N;
        const s = this.samples[idx];
        const dx = s.x - x;
        const dz = s.z - z;
        const d = dx * dx + dz * dz;
        if (d < bestD) {
          bestD = d;
          best = idx;
        }
      }
    };
    const half = Math.min(N - 1, Math.round(45 / Math.max(0.5, this.spacing)) + 8);
    scan(hint - half, hint + half);
    const limit = Math.max(30, this.barrierOffset + 22);
    if (bestD > limit * limit || best < 0) {
      best = -1;
      bestD = Infinity;
      scan(0, N - 1);
    }
    return best;
  }

  /** Lateral offset (m, positive to the right) of a point from the centreline sample. */
  lateralAt(x: number, z: number, idx: number): { lateral: number; along: number } {
    const s = this.samples[idx];
    const dx = x - s.x;
    const dz = z - s.z;
    return { lateral: dx * s.rx + dz * s.rz, along: dx * s.tx + dz * s.tz };
  }

  /** Centreline pose at a sample: returns world position (at CoG height) and heading. */
  poseAt(idx: number, cogHeight: number, lateral = 0): { x: number; y: number; z: number; yaw: number } {
    const s = this.samples[((idx % this.sampleCount) + this.sampleCount) % this.sampleCount];
    const yaw = Math.atan2(-s.tx, -s.tz);
    return {
      x: s.x + s.rx * lateral,
      y: s.y + lateral * s.bank + cogHeight + 0.03,
      z: s.z + s.rz * lateral,
      yaw,
    };
  }

  /** Circuit theme (coast, alpine, forest, desert, urban). */
  get theme(): string {
    return this.def.theme;
  }

  /** 0..1 night level: street lamps, lamp glow pools, lit windows and neon come on as it gets dark. */
  setNight(level: number): void {
    const k = Math.max(0, Math.min(1, level));
    if (Math.abs(k - this.nightLevel) < 0.02) return;
    this.nightLevel = k;
    if (this.lampBulb) this.lampBulb.color.setHex(0x6f6a5c).lerp(this._lampOn, k);
    if (this.lampPool) {
      this.lampPool.opacity = 0.16 * k;
      this.lampPool.visible = k > 0.04;
    }
    if (this.bldgMatRef) this.bldgMatRef.emissiveIntensity = 0.12 + 1.05 * k;
    for (const m of this.neonMats) m.color.setScalar(0.3 + 0.7 * k);
    this.urban?.setNight(k);
  }
  private readonly _lampOn = new THREE.Color(0xfff0c4);

  /** 0..1 wetness: glossy, darker road; 0 restores the dry look. */
  setWetness(w: number): void {
    const wet = Math.max(0, Math.min(1, w));
    if (Math.abs(wet - this.wetness) < 0.01) return;
    this.wetness = wet;
    for (const m of this.wetMats) {
      const isRunoff = m.mat === this.wetMats[2].mat;
      const roughDry = m.rough;
      const roughWet = isRunoff ? 0.6 : 0.18;
      m.mat.roughness = roughDry + (roughWet - roughDry) * wet;
      m.mat.metalness = (isRunoff ? 0.0 : 0.05) + (isRunoff ? 0.05 : 0.28) * wet;
      m.mat.color.copy(m.color).multiplyScalar(1 - (isRunoff ? 0.22 : 0.34) * wet);
      m.mat.envMapIntensity = (0.6 + 1.3 * wet) * (this.reflectionsOn ? 1 : 0.4);
    }
  }

  /** Wet-tarmac reflections (glossy env-map sheen): off on the Low preset. */
  setReflections(on: boolean): void {
    if (this.reflectionsOn === on) return;
    this.reflectionsOn = on;
    const w = this.wetness;
    this.wetness = -1;
    this.setWetness(w);
  }

  /** Per-frame sway: wind time, car position and velocity (reacts to cars passing close at speed). */
  setSway(time: number, carPos: THREE.Vector3, vel: THREE.Vector3, enabled: boolean): void {
    this.swayUniforms.time.value = time;
    this.swayUniforms.carPos.value.copy(carPos);
    this.swayUniforms.carVel.value.copy(vel);
    const target = enabled ? 0.24 : 0.0;
    for (const a of this.swayAmps) a.value = target;
    this.trackside?.setTime(time);
    this.sea?.update(time, this.coastSunDir, this.coastSunColor, this.coastSky, this.coastHaze, Math.max(0, Math.min(1, this.coastDayK)));
  }

  swayStats(): { meshes: number; enabled: boolean } {
    return { meshes: this.swayMeshCount, enabled: this.swayAmps.some((a) => a.value > 0.01) };
  }

  tracksideStats() {
    return this.trackside ? this.trackside.stats() : null;
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.group);
    this.urban?.dispose();
    this.urban = null;
    this.trackside?.dispose();
    this.trackside = null;
    for (const d of this.disposables) d.dispose();
    for (const body of this.fixedBodies) this.world.removeRigidBody(body);
    this.fixedBodies.length = 0;
    this.surfaceMap.clear();
  }
}

export { Track as Circuit };

/** Procedural asphalt detail (patches, tar seams, racing-line rubber) added inside map_fragment. */
const COAST_ROAD_GLSL = /* glsl */ `
if (uRoadDetail > 0.001) {
  float along = vMapUv.x * 6.0;
  float across = vMapUv.y;
  float macro = vFbm(vec2(along * 0.04, across * 1.4) + 3.0);
  diffuseColor.rgb *= 0.84 + 0.32 * macro;
  // Repair patches with straight edges
  vec2 pp = vec2(along * 0.055, across * 2.2);
  vec2 pid = floor(pp);
  float ph = vHash21(pid + 7.0);
  float pm = step(0.74, ph) * smoothstep(0.03, 0.06, fract(pp.x)) * smoothstep(0.10, 0.14, fract(pp.y)) * (1.0 - smoothstep(0.86, 0.90, fract(pp.y)));
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * (ph > 0.88 ? 1.26 : 0.70), pm);
  // Tar seams: one wandering longitudinal seam and transverse joints
  float seamL = 1.0 - smoothstep(0.0, 0.005, abs(across - (0.52 + 0.07 * sin(along * 0.07))));
  float seamT = 1.0 - smoothstep(0.0004, 0.0014, abs(fract(along / 43.0 + 0.5) - 0.5));
  diffuseColor.rgb *= 1.0 - 0.5 * max(seamL, seamT);
  // Faint tyre rubber in the racing line: wandering band with two wheel tracks
  float line = 0.5 + 0.13 * sin(along * 0.03 + 1.7) + 0.05 * sin(along * 0.11);
  float body = exp(-pow((across - line) / 0.12, 2.0));
  float w1 = exp(-pow((across - line - 0.085) / 0.035, 2.0));
  float w2 = exp(-pow((across - line + 0.085) / 0.035, 2.0));
  float grain = 0.55 + 0.45 * vFbm(vec2(along * 0.9, across * 22.0));
  float rubber = (body * 0.20 + (w1 + w2) * 0.10) * grain;
  diffuseColor.rgb *= 1.0 - rubber;
  diffuseColor.rgb *= 0.94 + 0.10 * vNoise(vec2(along * 0.15, across * 5.0));
}
`;

/** Texture splatting for the coast ground: grass, dirt, sand, gravel and banded cliff rock. */
const COAST_SPLAT_GLSL = /* glsl */ `
if (uSplat > 0.001) {
  vec2 wp = vWPos.xz;
  float hAbove = vWPos.y - uWaterY;
  float macro = vFbm(wp * 0.014 + 4.2);
  float mid = vFbm(wp * 0.06 + 1.3);
  float micro = vFbm(wp * 3.1 + 7.7);
  float rockW = smoothstep(0.76, 1.02, vSlope + (mid - 0.5) * 0.22);
  // Cliff rock: strata run along height, warped by noise so the bands are not ruler straight
  vec2 ruv = vec2((wp.x + wp.y) * 0.04 + vFbm(wp * 0.03) * 0.16, vWPos.y * 0.075 + vFbm(wp * 0.04) * 0.26);
  vec3 rock = texture2D(uRock, ruv).rgb * vec3(0.52, 0.47, 0.41);
  rock *= 0.62 + 0.7 * texture2D(uRock, ruv * 1.7 + 0.37).g;
  rock *= 0.68 + 0.5 * vFbm(wp * 0.5 + 3.3);
  // Sand at the shore: low ground just above the sea; a soft, wide, noisy edge
  float sandW = (1.0 - smoothstep(0.6, 5.5 + macro * 3.0, hAbove + (mid - 0.5) * 2.4)) * (1.0 - rockW * 0.85);
  vec3 sand = texture2D(uSand, wp * 0.15).rgb * (0.64 + 0.46 * texture2D(uSand, wp * 0.52 + 0.3).g);
  // Grass on the hills
  vec3 grass = texture2D(uGrass, wp * 0.11).rgb * (0.6 + 0.52 * texture2D(uGrass, wp * 0.37 + 0.31).g);
  // Dirt patches: broad, soft-edged and low contrast
  float dirtW = smoothstep(0.4, 0.82, vFbm(wp * 0.028 + 8.1) + (mid - 0.5) * 0.45) * (1.0 - sandW);
  vec3 dirt = texture2D(uDirt, wp * 0.13).rgb * (0.7 + 0.42 * texture2D(uDirt, wp * 0.5 + 0.2).g);
  // Gravel patches: small soft flecks, not slabs
  float gravelW = smoothstep(0.52, 0.86, vFbm(wp * 0.05 + 2.7) + (mid - 0.5) * 0.35) * (1.0 - sandW) * (1.0 - rockW * 0.7);
  vec3 gravel = texture2D(uGravel, wp * 0.19).rgb * (0.72 + 0.4 * texture2D(uGravel, wp * 0.71 + 0.5).g);
  grass *= 0.84 + 0.32 * vFbm(wp * 0.45 + 6.1);
  vec3 base = mix(grass, dirt, dirtW * 0.6);
  base = mix(base, gravel, gravelW * 0.45);
  base = mix(base, sand * 0.88, clamp(sandW, 0.0, 1.0));
  base = mix(base, rock, rockW);
  base *= 0.9 + 0.2 * micro;
  // Wet dark band just above the waterline
  float wet = 1.0 - smoothstep(0.1, 1.1, hAbove);
  base *= 1.0 - 0.38 * wet;
  // Keep a little of the track palette colour
  base = mix(base, base * (diffuseColor.rgb * 2.2), 0.14);
  diffuseColor.rgb = mix(diffuseColor.rgb, base, uSplat);
}
`;

/** Alpine: pine-forest floor on the lower slopes, bare rock faces, snow on the high ground. */
const ALPINE_SPLAT_GLSL = /* glsl */ `
if (uSplat > 0.001) {
  vec2 wp = vWPos.xz;
  float macro = vFbm(wp * 0.015 + 2.2);
  float mid = vFbm(wp * 0.07 + 5.3);
  float micro = vFbm(wp * 3.0 + 1.7);
  float slopeW = vSlope + (mid - 0.5) * 0.28;
  // Rock faces on the steep valley sides (layered strata, snow only gathers on gentler tops)
  float rockW = smoothstep(0.10, 0.42, slopeW);
  float snowSlope = 1.0 - smoothstep(0.12, 0.38, slopeW);
  float snowW = smoothstep(uSnowLine - 5.0, uSnowLine + 12.0, vWPos.y + (macro - 0.5) * 12.0 + (mid - 0.5) * 3.0) * snowSlope;
  snowW *= 1.0 - rockW * 0.92;
  // Small snow dusting patches on the forest floor near the road
  float lowSnow = smoothstep(0.7, 0.92, vFbm(wp * 0.04 + 9.4) + (mid - 0.5) * 0.25) * 0.5 * (1.0 - rockW);
  snowW = clamp(max(snowW, lowSnow), 0.0, 1.0);
  vec2 ruv = vec2((wp.x + wp.y) * 0.035 + macro * 0.26, vWPos.y * 0.07 + mid * 0.34);
  vec3 rock = texture2D(uRock, ruv).rgb * vec3(0.62, 0.62, 0.64);
  rock *= 0.64 + 0.62 * texture2D(uRock, ruv * 1.6 + 0.37).g;
  rock *= 0.72 + 0.46 * vFbm(wp * 0.5 + 3.3);
  // Layered strata: broad dark ledges and pale faces warped by noise so the bands are not straight
  float strata = 0.5 + 0.5 * sin(vWPos.y * 0.55 + (mid - 0.5) * 3.4 + macro * 5.0);
  float strataFine = 0.5 + 0.5 * sin(vWPos.y * 1.7 + (macro - 0.5) * 4.0 + wp.x * 0.04);
  rock *= 0.72 + 0.40 * strata + 0.14 * strataFine;
  rock = mix(rock * vec3(0.78, 0.80, 0.86), rock * vec3(1.08, 1.02, 0.94), strata);
  vec3 grass = texture2D(uGrass, wp * 0.12).rgb * (0.55 + 0.55 * texture2D(uGrass, wp * 0.4 + 0.3).g);
  grass = mix(grass, texture2D(uMoss, wp * 0.1).rgb, 0.4) * vec3(0.72, 0.82, 0.68);
  vec3 dirt = texture2D(uDirt, wp * 0.15).rgb * (0.62 + 0.4 * texture2D(uDirt, wp * 0.55 + 0.2).g);
  float dirtW = smoothstep(0.4, 0.82, vFbm(wp * 0.03 + 8.1) + (mid - 0.5) * 0.4) * (1.0 - rockW) * (1.0 - snowW);
  vec3 snow = texture2D(uSnow, wp * 0.13).rgb * (0.86 + 0.22 * texture2D(uSnow, wp * 0.5 + 0.2).g);
  snow *= 0.88 + 0.22 * mid;
  vec3 base = mix(grass, dirt, dirtW * 0.55);
  base = mix(base, rock, rockW);
  base = mix(base, snow, snowW);
  base *= 0.86 + 0.22 * micro;
  diffuseColor.rgb = mix(diffuseColor.rgb, base, uSplat);
}
`;

/** Forest: soft leaf-litter and soil floor with grass and moss patches, rock only where steep. */
const FOREST_SPLAT_GLSL = /* glsl */ `
if (uSplat > 0.001) {
  vec2 wp = vWPos.xz;
  float macro = vFbm(wp * 0.03 + 1.2);
  float mid = vFbm(wp * 0.1 + 4.3);
  float micro = vFbm(wp * 3.2 + 2.7);
  float rockW = smoothstep(0.7, 1.05, vSlope + (mid - 0.5) * 0.25);
  vec3 leaf = texture2D(uLeaf, wp * 0.14).rgb * (0.44 + 0.36 * texture2D(uLeaf, wp * 0.5 + 0.3).g);
  vec3 grass = texture2D(uGrass, wp * 0.12).rgb * (0.36 + 0.42 * texture2D(uGrass, wp * 0.42 + 0.31).g);
  grass *= 0.74 + 0.3 * mid;
  vec3 moss = texture2D(uMoss, wp * 0.16 + 0.4).rgb * (0.46 + 0.36 * texture2D(uMoss, wp * 0.6 + 0.1).g);
  vec3 rock = texture2D(uRock, wp * 0.12).rgb * vec3(0.34, 0.37, 0.31) * (0.66 + 0.46 * micro);
  float mossW = smoothstep(0.38, 0.8, vFbm(wp * 0.06 + 6.7) + (mid - 0.5) * 0.4);
  float grassW = smoothstep(0.42, 0.82, vFbm(wp * 0.035 + 9.1) + (macro - 0.5) * 0.4);
  vec3 base = mix(leaf, grass, grassW * 0.62);
  base = mix(base, moss, mossW * 0.55);
  base = mix(base, rock, rockW * 0.85);
  base *= 0.86 + 0.26 * micro;
  diffuseColor.rgb = mix(diffuseColor.rgb, base, uSplat);
}
`;

/** Desert: rippled sand, dry scrub soil and red banded rock on steep slopes. */
const DESERT_SPLAT_GLSL = /* glsl */ `
if (uSplat > 0.001) {
  vec2 wp = vWPos.xz;
  float macro = vFbm(wp * 0.013 + 3.2);
  float mid = vFbm(wp * 0.06 + 6.3);
  float micro = vFbm(wp * 3.1 + 0.7);
  float rockW = smoothstep(0.5, 0.92, vSlope + (mid - 0.5) * 0.25);
  // Wind ripples: warped uv stretched across the wind direction, broken into dune drifts
  vec2 ruv = vec2(wp.x * 0.14 + wp.y * 0.2, wp.y * 0.5 - wp.x * 0.12) + vec2(mid, macro) * 0.6;
  float ripple = sin((ruv.y * 2.2 + sin(ruv.x * 1.7) * 0.9) * 6.2831) * 0.5 + 0.5;
  float crest = smoothstep(0.55, 0.95, ripple) * (0.55 + 0.45 * mid);
  float trough = smoothstep(0.45, 0.05, ripple);
  // Broad dune ridges sweep under the fine wind ripples
  float dune = sin(wp.x * 0.085 - wp.y * 0.12 + macro * 2.4) * 0.5 + 0.5;
  vec3 sand = texture2D(uSand, wp * 0.22 + ruv * 0.04).rgb * vec3(0.94, 0.87, 0.77);
  sand *= 0.78 + 0.22 * ripple + 0.16 * crest - 0.09 * trough;
  sand *= 0.9 + 0.13 * dune;
  sand = mix(sand, sand * vec3(1.07, 1.05, 0.98), crest * 0.5);
  sand *= 0.92 + 0.16 * micro;
  vec3 dry = texture2D(uDirt, wp * 0.15).rgb * vec3(1.25, 1.1, 0.86) * (0.7 + 0.45 * texture2D(uDirt, wp * 0.6 + 0.2).g);
  float dryW = smoothstep(0.46, 0.84, vFbm(wp * 0.032 + 8.1) + (mid - 0.5) * 0.4) * (1.0 - rockW);
  vec2 kuv = vec2((wp.x + wp.y) * 0.05 + macro * 0.2, vWPos.y * 0.09 + mid * 0.32);
  vec3 rock = texture2D(uRock, kuv).rgb * vec3(0.82, 0.5, 0.3) * (0.7 + 0.55 * texture2D(uRock, kuv * 1.6 + 0.3).g);
  rock *= 0.74 + 0.45 * vFbm(wp * 0.6 + 4.3);
  vec3 base = mix(sand, dry, dryW * 0.5);
  base = mix(base, rock, rockW);
  diffuseColor.rgb = mix(diffuseColor.rgb, base, uSplat);
}
`;


/** Vertex replacement: wind sway (world space) + push from a passing car. */
const SWAY_PROJECT = /* glsl */ `
  vec4 wPos = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    wPos = instanceMatrix * wPos;
  #endif
  wPos = modelMatrix * wPos;
  float swayH = clamp(transformed.y * 0.4, 0.0, 1.3);
  float gust = sin(uSwayTime * 1.25 + wPos.x * 0.06 + wPos.z * 0.045) * 0.62 + sin(uSwayTime * 2.9 + wPos.x * 0.19 + wPos.z * 0.13) * 0.38;
  vec2 sd = wPos.xz - uSwayCar.xz;
  float sdist = max(length(sd), 0.001);
  float spd = length(uSwayVel.xz);
  float push = (1.0 - smoothstep(0.6, 8.0, sdist)) * clamp(spd / 14.0, 0.0, 1.0) * (0.55 + swayH * 0.5);
  vec2 swayOff = vec2(gust, gust * 0.45) * uSwayAmp + (sd / sdist) * push;
  wPos.x += swayOff.x * swayH;
  wPos.z += swayOff.y * swayH;
  vec4 mvPosition = viewMatrix * wPos;
  gl_Position = projectionMatrix * mvPosition;
`;

const URBAN_SPLAT_GLSL = /* glsl */ `
  if (uSplat > 0.001) {
    vec3 base = diffuseColor.rgb;
    vec2 p = vWPos.xz;
    float n1 = vFbm(p * 0.09 + 2.1);
    float micro = vFbm(p * 2.6 + 5.3);
    vec3 pave = texture2D(uPave, p * 0.09).rgb * vec3(0.40, 0.41, 0.44);
    pave *= 0.70 + 0.42 * micro;
    // road / lot asphalt variation
    vec3 tarmac = vec3(0.11, 0.12, 0.14) * (0.8 + 0.45 * micro);
    // expansion joints and dark patches
    vec2 grid = abs(fract(p / 7.5) - 0.5);
    float joint = 1.0 - smoothstep(0.0, 0.012, min(grid.x, grid.y));
    float patchW = smoothstep(0.52, 0.72, vFbm(p * 0.045 + 8.4));
    base = mix(pave, tarmac, clamp(patchW * 0.8 + (n1 - 0.5) * 0.35, 0.0, 1.0));
    base *= 1.0 - 0.35 * joint * (1.0 - patchW * 0.5);
    base = mix(vec3(0.10, 0.11, 0.13), base, 0.82 + 0.25 * n1);
    diffuseColor.rgb = mix(diffuseColor.rgb, base, uSplat);
  }
`;
