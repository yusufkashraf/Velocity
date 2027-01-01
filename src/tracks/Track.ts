import * as THREE from 'three';
import { makeAsphaltTexture } from '../fx/Textures';
import RAPIER from '@dimforge/rapier3d';
import { SURFACES, type SurfaceDef } from '../engine/Surface';
import { getCircuitDef, type TrackDef } from './circuits';
import { buildCenterline, type CenterSample } from './centerline';
import { TracksideDetail } from './TracksideDetail';
import { fbm2D, NOISE_GLSL } from '../fx/noise';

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
  private terrainPosOrig: Float32Array | null = null;
  private terrainPosEroded: Float32Array | null = null;
  private readonly terrainDetailU = { value: 0 };
  /** Subsurface wrap lighting on foliage (0..1) */
  private readonly sssU = {
    level: { value: 0 },
    sunDir: { value: new THREE.Vector3(0, 1, 0) },
    sunK: { value: 1 },
  };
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

    // Terrain grid dimensions
    this.terrainCell = Math.max(8, Math.min(14, Math.max(cl.maxX - cl.minX, cl.maxZ - cl.minZ) / 62));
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
        halfWidth: this.halfWidth,
        kerbWidth: this.kerbWidth,
        barrierOffset: this.barrierOffset,
        barrierHeight: this.barrierHeight,
        sampleCount: this.sampleCount,
        spacing: this.spacing,
        gridSample: this.gridSample,
        samples: this.samples,
        offSurface: this.def.palette.offSurface,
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
    // Pacific Coast: the land side (inside the lap) has a wider flat shelf to hold the
    // coastal highway and a parking strip outside the circuit barrier.
    const flatRadius = this.barrierOffset + this.barrierCell() + (theme === 'coast' && lat < 0 ? 5.5 : 0);
    const d = Math.abs(lat) - flatRadius;
    const shelf = s.y - 0.35;
    if (d <= 0) return theme === 'urban' ? s.y - 0.02 : shelf;
    const blend = clamp01(d / 9);
    const n = vnoise(x * 0.045, z * 0.045) - 0.5;
    let prof: number;
    if (theme === 'coast') {
      if (lat > 0) {
        // Sea side (left of the clockwise lap): drops into the ocean, also under the bridges
        const bridge = this.inRange(frac, this.def.bridges);
        const drop = bridge ? 1 : clamp01(d / 26);
        prof = shelf - smooth(drop) * (shelf - (this.waterY - 3));
        return shelf + (prof - shelf) * Math.min(1, d / 4) * blend;
      }
      // Cliff side (inside the lap): rock climbs inland
      prof = shelf + Math.min(d * 0.72, 40) + n * 4.5;
      return shelf + (prof - shelf) * blend;
    }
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

  private ribbonData(latA: number, latB: number, yOff: number, uScale: number, filter?: (idx: number) => boolean): RibbonArrays {
    const N = this.sampleCount;
    const rows = N + 1;
    const positions = new Array<number>(rows * 2 * 3);
    const uvs = new Array<number>(rows * 2 * 2);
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
      for (let k = 0; k < p.indices.length; k++) indices[iOff + k] = p.indices[k] + vOff;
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

  private buildSurface(): void {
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
    const roadMat = new THREE.MeshStandardMaterial({ color: 0x34383e, roughness: 0.93 });
    const road = new THREE.Mesh(roadGeo, roadMat);
    road.receiveShadow = true;
    road.name = 'coastHighway';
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
        slopeAttr[k] = clamp01(slope * 2.2);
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
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    this.group.add(mesh);
    this.terrainGeo = geo;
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
  }

  /** Subsurface wrap lighting base level for foliage materials (0 = off). */
  setSubsurface(level: number): void {
    this.sssU.level.value = Math.max(0, Math.min(1, level));
  }

  /** Sun direction and daylight factor for the foliage wrap lighting. */
  setSunForSss(dir: THREE.Vector3, dayK: number, cloud: number): void {
    this.sssU.sunDir.value.copy(dir);
    this.sssU.sunK.value = (0.12 + 0.88 * dayK) * (1 - cloud * 0.45);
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
    mesh.castShadow = castShadow;
    mesh.receiveShadow = false;
    this.group.add(mesh);
    this.disposables.push(mesh);
    return mesh;
  }

  // =============================================================================================
  // Scenery (trees, rocks, buildings, street furniture)
  // =============================================================================================

  /** Low grass tufts at the edge of the run-off (one instanced draw call, swaying with the wind). */
  private scatterGrass(rng: () => number, count: number, spread: number): void {
    const pts = this.scatter(rng, count, { minClear: 0, maxSpread: spread, radius: 0.4, minLat: this.barrierOffset + 0.8 });
    if (pts.length === 0) return;
    const geo = new THREE.ConeGeometry(0.16, 0.7, 3);
    geo.translate(0, 0.35, 0);
    const mat = new THREE.MeshStandardMaterial({ color: 0x5c7a3a, roughness: 1, flatShading: true });
    mat.name = 'sway';
    this.disposables.push(geo, mat);
    this.addInstanced(
      geo,
      mat,
      pts.map((p) => ({ x: p.x, y: p.y - 0.02, z: p.z, yaw: rng() * 6, sx: 1 + rng() * 0.6, sy: 0.7 + rng() * 0.9, sz: 1 + rng() * 0.6 })),
    );
  }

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
    // Palms along the cliff side (left = -1)
    const coastClear = this.barrierOffset + 12.5;
    const pts = this.scatter(rng, 150, { minClear: coastClear, maxSpread: 30, radius: 3, side: -1 });
    const trunkGeo = new THREE.CylinderGeometry(0.14, 0.24, 5.6, 6);
    trunkGeo.translate(0, 2.8, 0);
    const crownGeo = new THREE.ConeGeometry(2.6, 1.9, 7);
    crownGeo.translate(0, 6.2, 0);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x7a5c3c, roughness: 0.95 });
    const crownMat = new THREE.MeshStandardMaterial({ color: 0x3d7a34, roughness: 0.9 })
    crownMat.name = 'sway';
    this.disposables.push(trunkGeo, crownGeo, trunkMat, crownMat);
    const items = pts.map((p) => ({ x: p.x, y: p.y - 0.1, z: p.z, yaw: rng() * Math.PI * 2, sx: 1, sy: 0.85 + rng() * 0.45, sz: 1 }));
    this.addInstanced(trunkGeo, trunkMat, items, true);
    this.addInstanced(crownGeo, crownMat, items, true);

    // Scrub and rocks on the cliff side
    const bushy = this.scatter(rng, 150, { minClear: coastClear, maxSpread: 60, radius: 2, side: -1 });
    const bushGeo = new THREE.IcosahedronGeometry(1.4, 0);
    const bushMat = new THREE.MeshStandardMaterial({ color: 0x6f8a3e, roughness: 1, flatShading: true })
    bushMat.name = 'sway';
    this.disposables.push(bushGeo, bushMat);
    const cols = [new THREE.Color(0x8a7a5c), new THREE.Color(0x6f8a3e), new THREE.Color(0x9a8a6a)];
    this.addInstanced(
      bushGeo,
      bushMat,
      bushy.map((p) => ({ x: p.x, y: p.y + 0.5, z: p.z, yaw: rng() * 6, sx: 0.7 + rng() * 1.5, sy: 0.5 + rng() * 0.9, sz: 0.7 + rng() * 1.5, color: cols[Math.floor(rng() * 3)] })),
    );

    // Water plane
    const waterGeo = new THREE.PlaneGeometry(5200, 5200);
    waterGeo.rotateX(-Math.PI / 2);
    const waterMat = new THREE.MeshStandardMaterial({ color: 0x1e6f9e, roughness: 0.18, metalness: 0.25, transparent: true, opacity: 0.94 });
    const water = new THREE.Mesh(waterGeo, waterMat);
    water.position.y = this.waterY;
    this.group.add(water);
    this.disposables.push(waterGeo, waterMat);

    this.scatterGrass(rng, 140, 26);

    // Bridge piers
    const bridgeSamples: number[] = [];
    for (let i = 0; i < this.sampleCount; i++) if (this.inRange(i / this.sampleCount, this.def.bridges)) bridgeSamples.push(i);
    const pierGeo = new THREE.BoxGeometry(1.9, 1, 1.9);
    const pierMat = new THREE.MeshStandardMaterial({ color: 0x9a9a94, roughness: 0.9 });
    this.disposables.push(pierGeo, pierMat);
    const piers: Array<{ x: number; y: number; z: number; yaw: number; sx: number; sy: number; sz: number }> = [];
    for (let k = 0; k < bridgeSamples.length; k += Math.max(4, Math.floor(bridgeSamples.length / 12))) {
      const s = this.samples[bridgeSamples[k]];
      const h = s.y - this.waterY + 3;
      piers.push({ x: s.x, y: this.waterY - 3 + h / 2, z: s.z, yaw: 0, sx: 1, sy: h, sz: 1 });
    }
    this.addInstanced(pierGeo, pierMat, piers, false);
  }

  private sceneryAlpine(rng: () => number): void {
    // Pines on both sides
    const pts = this.scatter(rng, 260, { minClear: 0, maxSpread: 45, radius: 2.4 });
    const trunkGeo = new THREE.CylinderGeometry(0.12, 0.22, 1.6, 5);
    trunkGeo.translate(0, 0.8, 0);
    const crownGeo = new THREE.ConeGeometry(1.7, 5.2, 6);
    crownGeo.translate(0, 3.4, 0);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3626, roughness: 0.95 });
    const crownMat = new THREE.MeshStandardMaterial({ color: 0x24483a, roughness: 0.9 })
    crownMat.name = 'sway';
    this.disposables.push(trunkGeo, crownGeo, trunkMat, crownMat);
    const items = pts.map((p) => ({ x: p.x, y: p.y - 0.1, z: p.z, yaw: rng() * 6, sx: 1, sy: 0.8 + rng() * 0.8, sz: 1 }));
    this.addInstanced(trunkGeo, trunkMat, items, true);
    this.addInstanced(crownGeo, crownMat, items, true);

    // Boulders
    const rocks = this.scatter(rng, 70, { minClear: 0, maxSpread: 60, radius: 2 });
    const rockGeo = new THREE.DodecahedronGeometry(1.2, 0);
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x8a9098, roughness: 1, flatShading: true });
    this.disposables.push(rockGeo, rockMat);
    this.addInstanced(
      rockGeo,
      rockMat,
      rocks.map((p) => ({ x: p.x, y: p.y + 0.3, z: p.z, yaw: rng() * 6, sx: 0.8 + rng() * 1.4, sy: 0.6 + rng() * 0.9, sz: 0.8 + rng() * 1.4 })),
      true,
    );

    // Snow-capped peaks in the distance
    const cx = (this.bounds.minX + this.bounds.maxX) / 2;
    const cz = (this.bounds.minZ + this.bounds.maxZ) / 2;
    const span = Math.max(this.bounds.maxX - this.bounds.minX, this.bounds.maxZ - this.bounds.minZ);
    const peakGeo = new THREE.ConeGeometry(1, 1, 6);
    peakGeo.translate(0, 0.5, 0);
    const rockPeakMat = new THREE.MeshStandardMaterial({ color: 0x6c7a86, roughness: 1, flatShading: true });
    const snowPeakMat = new THREE.MeshStandardMaterial({ color: 0xf2f6fb, roughness: 0.9, flatShading: true });
    this.disposables.push(peakGeo, rockPeakMat, snowPeakMat);
    const base: Array<{ x: number; y: number; z: number; yaw: number; sx: number; sy: number; sz: number }> = [];
    const caps: typeof base = [];
    const peakCount = 12;
    for (let i = 0; i < peakCount; i++) {
      const a = (i / peakCount) * Math.PI * 2 + 0.3;
      const r = span * (0.9 + rng() * 0.5);
      const h = 120 + rng() * 190;
      const w = h * (0.55 + rng() * 0.25);
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      base.push({ x, y: -10, z, yaw: rng() * 6, sx: w, sy: h, sz: w });
      caps.push({ x, y: -10 + h * 0.7, z, yaw: rng() * 6, sx: w * 0.3, sy: h * 0.3 + 0.5, sz: w * 0.3 });
    }
    this.addInstanced(peakGeo, rockPeakMat, base, false);
    this.addInstanced(peakGeo, snowPeakMat, caps, false);
    this.scatterGrass(rng, 160, 24);
  }

  private sceneryForest(rng: () => number): void {
    // Dense broadleaf trees close to the barriers
    const pts = this.scatter(rng, 520, { minClear: 0, maxSpread: 48, radius: 2.2 });
    const trunkGeo = new THREE.CylinderGeometry(0.16, 0.28, 3.2, 6);
    trunkGeo.translate(0, 1.6, 0);
    const crownGeo = new THREE.IcosahedronGeometry(2.6, 0);
    crownGeo.translate(0, 5.2, 0);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x40301f, roughness: 0.95 });
    const crownMat = new THREE.MeshStandardMaterial({ color: 0x3d6a2c, roughness: 0.95, flatShading: true })
    crownMat.name = 'sway';
    this.disposables.push(trunkGeo, crownGeo, trunkMat, crownMat);
    const greens = [new THREE.Color(0x3d6a2c), new THREE.Color(0x4f7a30), new THREE.Color(0x2f5c2c), new THREE.Color(0x5b8238)];
    const items = pts.map((p) => ({
      x: p.x,
      y: p.y - 0.1,
      z: p.z,
      yaw: rng() * 6,
      sx: 0.8 + rng() * 0.6,
      sy: 0.75 + rng() * 0.75,
      sz: 0.8 + rng() * 0.6,
      color: greens[Math.floor(rng() * greens.length)],
    }));
    this.addInstanced(trunkGeo, trunkMat, items, true);
    this.addInstanced(crownGeo, crownMat, items, true);

    // Undergrowth
    const bushes = this.scatter(rng, 220, { minClear: 0, maxSpread: 40, radius: 1.4 });
    const bushGeo = new THREE.IcosahedronGeometry(1.0, 0);
    const bushMat = new THREE.MeshStandardMaterial({ color: 0x4d7a34, roughness: 1, flatShading: true })
    bushMat.name = 'sway';
    this.disposables.push(bushGeo, bushMat);
    this.addInstanced(
      bushGeo,
      bushMat,
      bushes.map((p) => ({ x: p.x, y: p.y + 0.3, z: p.z, yaw: rng() * 6, sx: 0.8 + rng() * 1.2, sy: 0.5 + rng() * 0.6, sz: 0.8 + rng() * 1.2 })),
    );
    this.scatterGrass(rng, 180, 24);
  }

  private sceneryDesert(rng: () => number): void {
    // Mesas and buttes around the circuit
    const pts = this.scatter(rng, 46, { minClear: 0, maxSpread: 110, radius: 7 });
    const mesaGeo = new THREE.CylinderGeometry(0.78, 1, 1, 7);
    mesaGeo.translate(0, 0.5, 0);
    const mesaMat = new THREE.MeshStandardMaterial({ color: 0xb26a3c, roughness: 1, flatShading: true });
    const capMat = new THREE.MeshStandardMaterial({ color: 0xd09055, roughness: 1, flatShading: true });
    this.disposables.push(mesaGeo, mesaMat, capMat);
    const cols = [new THREE.Color(0xb26a3c), new THREE.Color(0xc47a48), new THREE.Color(0x9a5a34)];
    const mesaItems = pts.map((p) => {
      const r = 6 + rng() * 12;
      const h = 10 + rng() * 24;
      return { x: p.x, y: p.y - 1, z: p.z, yaw: rng() * 6, sx: r, sy: h, sz: r * (0.8 + rng() * 0.4), color: cols[Math.floor(rng() * cols.length)] };
    });
    this.addInstanced(mesaGeo, mesaMat, mesaItems, true);

    // Rocks
    const rocks = this.scatter(rng, 170, { minClear: 0, maxSpread: 70, radius: 2 });
    const rockGeo = new THREE.DodecahedronGeometry(1.3, 0);
    const rockMat = new THREE.MeshStandardMaterial({ color: 0xb87a4c, roughness: 1, flatShading: true });
    this.disposables.push(rockGeo, rockMat);
    this.addInstanced(
      rockGeo,
      rockMat,
      rocks.map((p) => ({ x: p.x, y: p.y + 0.35, z: p.z, yaw: rng() * 6, sx: 0.8 + rng() * 1.6, sy: 0.6 + rng() * 1.1, sz: 0.8 + rng() * 1.6 })),
    );

    // Cacti
    const cacti = this.scatter(rng, 70, { minClear: 0, maxSpread: 45, radius: 1.6 });
    const cactusGeo = new THREE.CylinderGeometry(0.24, 0.3, 3.6, 6);
    cactusGeo.translate(0, 1.8, 0);
    const cactusMat = new THREE.MeshStandardMaterial({ color: 0x5c7a44, roughness: 0.9 });
    this.disposables.push(cactusGeo, cactusMat);
    this.addInstanced(
      cactusGeo,
      cactusMat,
      cacti.map((p) => ({ x: p.x, y: p.y - 0.1, z: p.z, yaw: rng() * 6, sx: 1, sy: 0.7 + rng() * 0.7, sz: 1 })),
      true,
    );

    // Dry grass tufts
    const tufts = this.scatter(rng, 160, { minClear: 0, maxSpread: 50, radius: 1.0 });
    const tuftGeo = new THREE.ConeGeometry(0.7, 1.0, 5);
    tuftGeo.translate(0, 0.5, 0);
    const tuftMat = new THREE.MeshStandardMaterial({ color: 0xbda268, roughness: 1 });
    this.disposables.push(tuftGeo, tuftMat);
    this.addInstanced(
      tuftGeo,
      tuftMat,
      tufts.map((p) => ({ x: p.x, y: p.y, z: p.z, yaw: rng() * 6, sx: 0.8 + rng() * 0.9, sy: 0.7 + rng() * 0.8, sz: 0.8 + rng() * 0.9 })),
    );
  }

  private sceneryUrban(rng: () => number): void {
    const N = this.sampleCount;
    // ---- Buildings with lit windows ----
    const windowTex = makeTexture(64, 128, (ctx, w, h) => {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, w, h);
      const cols = 4;
      const rows = 10;
      const r = mulberry32(99);
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++) {
          const lit = r() < 0.55;
          if (lit) {
            const warm = r();
            ctx.fillStyle = warm < 0.7 ? `rgba(255,214,140,${0.65 + r() * 0.35})` : `rgba(150,210,255,${0.6 + r() * 0.4})`;
          } else {
            ctx.fillStyle = 'rgba(20,26,40,0.9)';
          }
          ctx.fillRect(i * (w / cols) + 2, j * (h / rows) + 3, w / cols - 4, h / rows - 6);
        }
      }
    });
    const bldgGeo = new THREE.BoxGeometry(1, 1, 1);
    bldgGeo.translate(0, 0.5, 0);
    const bldgMat = new THREE.MeshStandardMaterial({
      color: 0x1d2230,
      roughness: 0.85,
      map: windowTex,
      emissiveMap: windowTex,
      emissive: 0xffffff,
      emissiveIntensity: 1.1,
    });
    this.disposables.push(windowTex, bldgGeo, bldgMat);
    this.bldgMatRef = bldgMat;

    const bldgs: Array<{ x: number; y: number; z: number; yaw: number; sx: number; sy: number; sz: number; color?: THREE.Color }> = [];
    const tints = [new THREE.Color(0x8a93a8), new THREE.Color(0x707a90), new THREE.Color(0xa8a4b0), new THREE.Color(0x60809a)];
    let guard = 0;
    while (bldgs.length < 90 && guard < 2000) {
      guard++;
      const idx = Math.floor(rng() * N);
      const s = this.samples[idx];
      const side = rng() < 0.5 ? 1 : -1;
      const w = 11 + rng() * 13;
      const d = 11 + rng() * 13;
      const lat = side * (this.barrierOffset + 5.5 + w * 0.5 + rng() * 9);
      const x = s.x + s.rx * lat;
      const z = s.z + s.rz * lat;
      // Clearance from every part of the circuit (rectangle approximated by radius)
      const need = this.barrierOffset + Math.max(w, d) * 0.72 + 1.5;
      let ok = true;
      for (let j = 0; j < N; j += 2) {
        const o = this.samples[j];
        const ddx = o.x - x;
        const ddz = o.z - z;
        if (ddx * ddx + ddz * ddz < need * need) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      orangeCheck: {
        for (const b of bldgs) {
          if (Math.hypot(b.x - x, b.z - z) < 16) {
            ok = false;
            break orangeCheck;
          }
        }
      }
      if (!ok) continue;
      const h = 16 + rng() * 46 + (rng() < 0.15 ? 30 : 0);
      const yaw = Math.atan2(-s.rz, s.rx);
      bldgs.push({ x, y: -0.2, z, yaw, sx: w, sy: h, sz: d, color: tints[Math.floor(rng() * tints.length)] });
    }
    this.addInstanced(bldgGeo, bldgMat, bldgs, false);

    // ---- Street lights ----
    const poleGeo = new THREE.CylinderGeometry(0.07, 0.1, 7.5, 5);
    poleGeo.translate(0, 3.75, 0);
    const armGeo = new THREE.BoxGeometry(1.9, 0.09, 0.09);
    armGeo.translate(0.95, 7.45, 0);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x3a3f48, roughness: 0.6, metalness: 0.5 });
    const bulbGeo = new THREE.BoxGeometry(0.7, 0.12, 0.28);
    const bulbMat = new THREE.MeshBasicMaterial({ color: 0xfff0c4 });
    this.disposables.push(poleGeo, armGeo, poleMat, bulbGeo, bulbMat);
    const poles: Array<{ x: number; y: number; z: number; yaw: number; sx: number; sy: number; sz: number }> = [];
    const bulbs: typeof poles = [];
    const lightStep = Math.max(4, Math.round(12 / Math.max(0.5, this.spacing)));
    for (const side of [-1, 1]) {
      for (let i = 0; i < N; i += lightStep) {
        const s = this.samples[i];
        // Coastal highway on the land side (negative): lamps stand on the verge between
        // the highway and the parking strip instead of in the carriageway.
        const lampOff = side < 0 && this.def.theme === 'coast' ? 9.4 : 1.1;
        const lat = side * (this.barrierOffset + lampOff);
        const x = s.x + s.rx * lat;
        const z = s.z + s.rz * lat;
        const y = side < 0 && this.def.theme === 'coast' ? s.y - 0.35 : s.y + lat * s.bank - 0.05;
        const yaw = Math.atan2(-s.rz, s.rx) + (side > 0 ? 0 : Math.PI);
        poles.push({ x, y, z, yaw, sx: 1, sy: 1, sz: 1 });
        const bx = x - s.rx * side * 1.6;
        const bz = z - s.rz * side * 1.6;
        bulbs.push({ x: bx, y: y + 7.38, z: bz, yaw, sx: 1, sy: 1, sz: 1 });
      }
    }
    this.addInstanced(poleGeo, poleMat, poles, false);
    this.addInstanced(armGeo, poleMat, poles, false);
    this.addInstanced(bulbGeo, bulbMat, bulbs, false);

    // Warm glow pools under the lamps (cheap fake lighting: flat additive quads)
    const poolGeo = new THREE.CircleGeometry(4.2, 12);
    poolGeo.rotateX(-Math.PI / 2);
    const poolMat = new THREE.MeshBasicMaterial({ color: 0xffd9a0, transparent: true, opacity: 0.13, depthWrite: false, blending: THREE.AdditiveBlending });
    this.disposables.push(poolGeo, poolMat);
    this.lampBulb = bulbMat;
    this.lampPool = poolMat;
    this.addInstanced(
      poolGeo,
      poolMat,
      poles.map((p, i) => ({ ...bulbs[i], y: p.y + 0.06 })),
    );

    // ---- Neon signs on some corners ----
    const signDefs: Array<{ text: string; color: string; frac: number; side: number }> = [
      { text: 'NIGHT GP', color: '#d8ff3c', frac: 0.02, side: 1 },
      { text: 'VELOCITY', color: '#ff4fa3', frac: 0.24, side: -1 },
      { text: 'DOWNTOWN', color: '#4fd8ff', frac: 0.48, side: 1 },
      { text: 'TURBO', color: '#ffb020', frac: 0.72, side: -1 },
      { text: 'RUSH', color: '#b06bff', frac: 0.9, side: 1 },
    ];
    for (const sd of signDefs) {
      const tex = makeTexture(512, 128, (ctx, w, h) => {
        ctx.fillStyle = '#07090d';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = sd.color;
        ctx.lineWidth = 6;
        ctx.strokeRect(6, 6, w - 12, h - 12);
        ctx.font = 'bold 78px Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = sd.color;
        ctx.fillText(sd.text, w / 2, h / 2 + 4);
      });
      const mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide });
      this.neonMats.push(mat);
      const geo = new THREE.PlaneGeometry(7.5, 1.9);
      this.disposables.push(tex, mat, geo);
      const idx = Math.floor(sd.frac * N);
      const s = this.samples[idx];
      const lat = sd.side * (this.barrierOffset + 1.9);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(s.x + s.rx * lat, s.y + 6.4, s.z + s.rz * lat);
      mesh.rotation.y = Math.atan2(-s.tx, -s.tz) + (sd.side > 0 ? Math.PI / 2 : -Math.PI / 2);
      this.group.add(mesh);
    }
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
    const wallMat = new THREE.MeshStandardMaterial({ color: night ? 0x2a3040 : 0xe6e8ea, roughness: 0.7 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x1a1d22, roughness: 0.5, metalness: 0.4 });
    const glassMat = new THREE.MeshStandardMaterial({
      color: night ? 0xffdf9a : 0x14202e,
      emissive: night ? 0xffcf7a : 0x000000,
      emissiveIntensity: night ? 0.9 : 0,
      roughness: 0.1,
      metalness: 0.6,
    });
    const bodyGeo = new THREE.BoxGeometry(22, 5.4, 9);
    const roofGeo = new THREE.BoxGeometry(24, 0.4, 11);
    const glassGeo = new THREE.BoxGeometry(19, 1.9, 0.14);
    this.disposables.push(wallMat, roofMat, glassMat, bodyGeo, roofGeo, glassGeo);
    const body = new THREE.Mesh(bodyGeo, wallMat);
    body.position.y = 2.7;
    body.castShadow = true;
    body.receiveShadow = true;
    const roof = new THREE.Mesh(roofGeo, roofMat);
    roof.position.y = 5.6;
    roof.castShadow = true;
    const glass = new THREE.Mesh(glassGeo, glassMat);
    glass.position.set(0, 3.5, -4.53);
    g.add(body, roof, glass);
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
  }

  swayStats(): { meshes: number; enabled: boolean } {
    return { meshes: this.swayMeshCount, enabled: this.swayAmps.some((a) => a.value > 0.01) };
  }

  tracksideStats() {
    return this.trackside ? this.trackside.stats() : null;
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.group);
    this.trackside?.dispose();
    this.trackside = null;
    for (const d of this.disposables) d.dispose();
    for (const body of this.fixedBodies) this.world.removeRigidBody(body);
    this.fixedBodies.length = 0;
    this.surfaceMap.clear();
  }
}

export { Track as Circuit };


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
