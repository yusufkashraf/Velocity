import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d';
import type { CenterSample } from './centerline';
import {
  makeChainLinkTexture,
  makeConcretePanelTexture,
  makeGravelTexture,
  makeRockTexture,
  makeSandTexture,
  makeSnowTexture,
  makeWoodTexture,
} from '../fx/procTextures';
import { makeLogPileGeometries } from './vegetation';

const DETAILED = new Set(['coast', 'alpine', 'forest', 'desert']);

/**
 * Trackside detail that reads as a real circuit:
 *  - braking boards ("100", "50"), distance markers and readable sponsor boards at real scale
 *  - marshal posts with a cabin, flag, mast and extinguisher
 *  - tyre walls on the outside of tight corners
 *  - gravel traps (trimesh collider with its own surface) on the outside of corners
 *  - modelled grandstands: stepped tiers, bucket seats, roof, trusses, back wall, and a crowd of
 *    instanced seated people (no crowd texture anywhere)
 *  - coastal circuits (`coastal`): W-beam armco with posts and bolts, a concrete retaining wall
 *    with panel joints and stains, catch fencing around the start straight, extra sponsor boards
 *    and a lattice start-line gantry with light pods.
 *
 * Geometry is merged per material, so the whole kit costs a small, fixed number of draw calls.
 */

export interface TracksideTrack {
  id: string;
  theme: string;
  coastal: boolean;
  name: string;
  halfWidth: number;
  kerbWidth: number;
  barrierOffset: number;
  barrierHeight: number;
  barrierThickness: number;
  sampleCount: number;
  spacing: number;
  length: number;
  gridSample: number;
  samples: CenterSample[];
  offSurface: string;
  bridges?: Array<[number, number]>;
}

interface Corner {
  from: number;
  len: number;
  k: number; // signed peak curvature (+ = right turn)
}

interface Part {
  geo: THREE.BufferGeometry;
  matrix: THREE.Matrix4;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3(1, 1, 1);
const _x = new THREE.Vector3();
const _y = new THREE.Vector3(0, 1, 0);
const _z = new THREE.Vector3();

function placed(geo: THREE.BufferGeometry, x: number, y: number, z: number, yaw: number, pitch = 0, sx = 1, sy = 1, sz = 1): Part {
  _e.set(pitch, yaw, 0, 'YXZ');
  _q.setFromEuler(_e);
  _v.set(x, y, z);
  _s.set(sx, sy, sz);
  _m.compose(_v, _q, _s);
  return { geo, matrix: _m.clone() };
}

/** Right-handed basis: local +x = (ex, 0, ez), local +z = (-ez, 0, ex) (the track tangent). */
function basisQuat(ex: number, ez: number): THREE.Quaternion {
  _x.set(ex, 0, ez).normalize();
  _z.set(-ez, 0, ex).normalize();
  _m.makeBasis(_x, _y, _z);
  return new THREE.Quaternion().setFromRotationMatrix(_m);
}

/** Quaternion for a box whose local +z faces (dx, dz). */
function facingQuat(dx: number, dz: number): THREE.Quaternion {
  return new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(dx, dz));
}

function placedQ(geo: THREE.BufferGeometry, x: number, y: number, z: number, q: THREE.Quaternion, sx = 1, sy = 1, sz = 1): Part {
  _v.set(x, y, z);
  _s.set(sx, sy, sz);
  _m.compose(_v, q, _s);
  return { geo, matrix: _m.clone() };
}

/** Merge geometries (position, normal, uv, index) into one buffer. */
function mergeParts(parts: Part[]): THREE.BufferGeometry {
  const geos = parts.map((p) => {
    const g = p.geo.clone();
    g.applyMatrix4(p.matrix);
    return g;
  });
  let vCount = 0;
  let iCount = 0;
  for (const g of geos) {
    vCount += g.getAttribute('position').count;
    iCount += g.getIndex() ? g.getIndex()!.count : g.getAttribute('position').count;
  }
  const pos = new Float32Array(vCount * 3);
  const nor = new Float32Array(vCount * 3);
  const uv = new Float32Array(vCount * 2);
  const idx = new Uint32Array(iCount);
  let vo = 0;
  let io = 0;
  for (const g of geos) {
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    const u = g.getAttribute('uv');
    pos.set(p.array as Float32Array, vo * 3);
    if (n) nor.set(n.array as Float32Array, vo * 3);
    if (u) uv.set(u.array as Float32Array, vo * 2);
    const gi = g.getIndex();
    if (gi) {
      for (let k = 0; k < gi.count; k++) idx[io + k] = gi.getX(k) + vo;
      io += gi.count;
    } else {
      for (let k = 0; k < p.count; k++) idx[io + k] = vo + k;
      io += p.count;
    }
    vo += p.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  return out;
}

const FONT = '"Arial Black", "Barlow Semi Condensed", Impact, "Liberation Sans", "DejaVu Sans", sans-serif';

function textTexture(text: string, bg: string, fg: string, w = 512, h = 128, border = true, sub?: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  if (border) {
    ctx.strokeStyle = fg;
    ctx.lineWidth = Math.max(5, h * 0.05);
    ctx.strokeRect(ctx.lineWidth * 0.5, ctx.lineWidth * 0.5, w - ctx.lineWidth, h - ctx.lineWidth);
  }
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // Fit the text to 86 % of the board width so every name is fully readable
  let size = Math.floor(h * (sub ? 0.5 : 0.66));
  const fit = (): void => {
    ctx.font = `900 ${size}px ${FONT}`;
  };
  fit();
  while (ctx.measureText(text).width > w * 0.86 && size > 8) {
    size -= 2;
    fit();
  }
  ctx.fillText(text, w / 2, sub ? h * 0.4 : h / 2 + size * 0.04);
  if (sub) {
    let s2 = Math.floor(h * 0.22);
    ctx.font = `700 ${s2}px ${FONT}`;
    while (ctx.measureText(sub).width > w * 0.8 && s2 > 8) {
      s2 -= 1;
      ctx.font = `700 ${s2}px ${FONT}`;
    }
    ctx.fillText(sub, w / 2, h * 0.78);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

export const SPONSOR_NAMES: Array<{ name: string; sub?: string; bg: string; fg: string }> = [
  { name: 'NORTHWIND', sub: 'ENERGY', bg: '#e8e6df', fg: '#17324d' },
  { name: 'VECTRA OIL', sub: 'LUBRICANTS', bg: '#0e1b2a', fg: '#f2c230' },
  { name: 'BLUEFIN AERO', bg: '#0f5c8c', fg: '#eef6fb' },
  { name: 'MONTARA', sub: 'TYRES', bg: '#8c1c1c', fg: '#f6e7c8' },
  { name: 'HERON FUEL', bg: '#f2efe6', fg: '#1f6b3a' },
  { name: 'SOLIS TYRES', bg: '#1a1a1a', fg: '#e4782b' },
];

const CORNER_BOARD_K = 0.008;
const CORNER_GRAVEL_K = 0.011;
const CORNER_TYRE_K = 0.014;
const TYRE_MAX = 330;

interface InstItem {
  x: number;
  y: number;
  z: number;
  q: THREE.Quaternion;
  sx?: number;
  sy?: number;
  sz?: number;
  color?: THREE.Color;
}

export class TracksideDetail {
  readonly group = new THREE.Group();
  /** Coast-only heavy detail (crowd, catch fence, bolts): toggled by the graphics preset (Medium+). */
  readonly detailGroup = new THREE.Group();
  readonly corners: Corner[] = [];
  readonly gravelRanges: Array<{ from: number; len: number; side: number }> = [];
  private readonly disposables: Array<{ dispose(): void }> = [];
  private readonly texCache = new Map<string, THREE.Texture>();
  private counts = {
    brakingBoards: 0,
    distanceMarkers: 0,
    sponsorBoards: 0,
    marshalPosts: 0,
    tyreWalls: 0,
    tyreInstances: 0,
    grandstands: 0,
    grandstandSeats: 0,
    crowdPeople: 0,
    gravelTraps: 0,
    armcoPosts: 0,
    fencePanels: 0,
    draws: 0,
  };

  constructor(
    private readonly t: TracksideTrack,
    private readonly world: RAPIER.World,
    private readonly onBody: (body: RAPIER.RigidBody) => void,
    private readonly registerSurface: (handle: number, id: string) => void,
  ) {
    this.group.name = 'trackside';
    this.detailGroup.name = 'tracksideDetail';
    this.group.add(this.detailGroup);
  }

  stats() {
    return { ...this.counts, groupChildren: this.group.children.length };
  }

  setDetail(on: boolean): void {
    this.detailGroup.visible = on;
  }

  build(): void {
    this.findCorners();
    this.buildGravel();
    this.buildTyres();
    this.buildBoards();
    this.buildMarshalPosts();
    this.buildGrandstands();
    this.buildSponsors();
    if (this.t.coastal) this.buildCoastal();
    else if (this.t.theme === 'alpine') this.buildAlpine();
    else if (this.t.theme === 'forest') this.buildForest();
    else if (this.t.theme === 'desert') this.buildDesert();
    // Lattice start-line gantry on every detailed circuit (urban keeps its own)
    if (DETAILED.has(this.t.theme) && !this.t.coastal) this.buildCoastGantry();
    this.counts.draws = this.group.children.length;
  }

  private findCorners(): void {
    const N = this.t.sampleCount;
    const k = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      k[i] =
        (this.sampleAt(i - 2).curvature + this.sampleAt(i - 1).curvature + this.sampleAt(i).curvature + this.sampleAt(i + 1).curvature + this.sampleAt(i + 2).curvature) / 5;
    }
    const minLen = Math.max(4, Math.round(9 / this.t.spacing));
    const minGap = Math.max(6, Math.round(35 / this.t.spacing));
    let start = -1;
    let peak = 0;
    for (let i = 0; i < N * 2; i++) {
      const idx = i % N;
      if (Math.abs(k[idx]) > CORNER_BOARD_K) {
        if (start < 0) {
          start = i;
          peak = k[idx];
        } else if (Math.abs(k[idx]) > Math.abs(peak)) peak = k[idx];
      } else if (start >= 0) {
        const len = i - start;
        const last = this.corners[this.corners.length - 1];
        const lastEnd = last ? last.from + last.len : -9999;
        if (len >= minLen && start - lastEnd >= minGap && this.corners.length < 14) {
          this.corners.push({ from: start % N, len, k: peak });
        }
        start = -1;
      }
      if (i >= N && start < 0) break;
    }
  }

  private sampleAt(i: number): CenterSample {
    const N = this.t.sampleCount;
    return this.t.samples[((i % N) + N) % N];
  }

  private tex<T extends THREE.Texture>(key: string, make: () => T): T {
    let t = this.texCache.get(key);
    if (!t) {
      t = make();
      this.texCache.set(key, t);
      this.disposables.push(t);
    }
    return t as T;
  }

  private addMesh(parts: Part[], mat: THREE.Material, name: string, parent: THREE.Group = this.group): THREE.Mesh | null {
    if (parts.length === 0) return null;
    const geo = mergeParts(parts);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.frustumCulled = true;
    mesh.castShadow = false;
    parent.add(mesh);
    this.disposables.push(geo, mat);
    return mesh;
  }

  private addInst(geo: THREE.BufferGeometry, mat: THREE.Material, items: InstItem[], name: string, castShadow = false, parent: THREE.Group = this.group): THREE.InstancedMesh | null {
    if (items.length === 0) return null;
    const mesh = new THREE.InstancedMesh(geo, mat, items.length);
    const d = new THREE.Object3D();
    items.forEach((it, i) => {
      d.position.set(it.x, it.y, it.z);
      d.quaternion.copy(it.q);
      d.scale.set(it.sx ?? 1, it.sy ?? 1, it.sz ?? 1);
      d.updateMatrix();
      mesh.setMatrixAt(i, d.matrix);
      if (it.color) mesh.setColorAt(i, it.color);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = false;
    mesh.name = name;
    mesh.computeBoundingSphere();
    mesh.frustumCulled = true;
    parent.add(mesh);
    this.disposables.push(geo, mat);
    return mesh;
  }

  // ------------------------------------------------------------------------------------------
  // Gravel traps: visual ribbon + matching trimesh collider on the gravel surface
  // ------------------------------------------------------------------------------------------

  private buildGravel(): void {
    if (this.t.offSurface === 'snow') return; // snow circuits keep their snow banks
    const N = this.t.sampleCount;
    const pad = Math.round(7 / this.t.spacing);
    const ranges: Array<{ from: number; len: number; side: number }> = [];
    for (const c of this.corners) {
      if (Math.abs(c.k) < CORNER_GRAVEL_K) continue;
      const side = c.k > 0 ? -1 : 1; // outside of the turn
      const from = (((c.from - pad) % N) + N) % N;
      const len = c.len + pad * 2;
      const prev = ranges[ranges.length - 1];
      if (prev && prev.side === side) {
        const gap = ((from - (prev.from + prev.len)) % N + N) % N;
        if (gap < pad * 2) continue;
      }
      ranges.push({ from, len, side });
    }
    if (ranges.length === 0) return;
    this.gravelRanges.push(...ranges);

    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    const cpos: number[] = [];
    const cidx: number[] = [];
    let base = 0;
    for (const r of ranges) {
      const inner = r.side * (this.t.halfWidth + this.t.kerbWidth + 0.02);
      const outer = r.side * (this.t.barrierOffset + 0.25);
      for (let n = 0; n <= r.len; n++) {
        const s = this.sampleAt(r.from + n);
        const yIn = s.y + inner * s.bank + 0.035;
        const yOut = s.y + outer * s.bank + 0.055;
        pos.push(s.x + s.rx * inner, yIn, s.z + s.rz * inner, s.x + s.rx * outer, yOut, s.z + s.rz * outer);
        uv.push(s.dist / 3.2, 0, s.dist / 3.2, 1.2);
        cpos.push(s.x + s.rx * inner, yIn + 0.04, s.z + s.rz * inner, s.x + s.rx * outer, yOut + 0.04, s.z + s.rz * outer);
        if (n < r.len) {
          const a = base + n * 2;
          idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
          cidx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
        }
      }
      base += (r.len + 1) * 2;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const gravelTex = this.tex('gravelTrap', () => makeGravelTexture(74));
    const mat = new THREE.MeshStandardMaterial({ map: gravelTex, roughness: 1, metalness: 0 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.name = 'gravelTraps';
    this.group.add(mesh);
    this.disposables.push(geo, mat);
    this.counts.gravelTraps = ranges.length;

    // Collider (surface id "gravel": grip 0.40, rolling resistance 0.26)
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    this.onBody(body);
    const col = this.world.createCollider(
      RAPIER.ColliderDesc.trimesh(new Float32Array(cpos), new Uint32Array(cidx)).setFriction(1.0).setRestitution(0.0),
      body,
    );
    this.registerSurface(col.handle, 'gravel');
  }

  // ------------------------------------------------------------------------------------------
  // Tyre walls on the outside of tight corners
  // ------------------------------------------------------------------------------------------

  private buildTyres(): void {
    const step = Math.max(1, Math.round(1.25 / this.t.spacing));
    const pad = Math.round(2 / this.t.spacing);
    const q = new THREE.Quaternion();
    // One instanced mesh per corner so only the walls in view are drawn
    const perCorner: InstItem[][] = [];
    let total = 0;
    for (const c of this.corners) {
      if (Math.abs(c.k) < CORNER_TYRE_K) continue;
      const side = c.k > 0 ? -1 : 1;
      const lat = side * (this.t.barrierOffset - 0.42);
      const items: InstItem[] = [];
      let stations = 0;
      for (let n = -pad; n < c.len + pad && total + items.length < TYRE_MAX; n += step) {
        const s = this.sampleAt(c.from + n);
        const x = s.x + s.rx * lat;
        const z = s.z + s.rz * lat;
        const y = s.y + lat * s.bank;
        for (let h = 0; h < 4; h++) items.push({ x, y: y + 0.13 + h * 0.25, z, q });
        stations++;
      }
      if (stations > 0) {
        this.counts.tyreWalls++;
        if (items.length) {
          perCorner.push(items);
          total += items.length;
        }
      }
    }
    if (perCorner.length === 0) return;
    // Stacked tyres modelled as real rings (torus) so the hole and rounded shoulder read up close
    const geo = new THREE.TorusGeometry(0.31, 0.13, 7, 12);
    geo.rotateX(Math.PI / 2);
    geo.scale(1, 1.35, 1);
    const mat = new THREE.MeshStandardMaterial({ color: 0x17181a, roughness: 0.95 });
    const paintMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 });
    // Merge every corner into two shared instanced draws (black tyres + painted top tyres)
    const allBlack: InstItem[] = [];
    const allPaint: InstItem[] = [];
    perCorner.forEach((items) => {
      items.forEach((it, i) => {
        const h = Math.round(i % 4);
        if (h === 3) {
          const stack = Math.floor(i / 4);
          allPaint.push({ ...it, sy: 1, color: new THREE.Color(stack % 2 === 0 ? 0xd02a24 : 0xe9e6de) });
        } else {
          allBlack.push(it);
        }
      });
    });
    if (allBlack.length) this.addInst(geo, mat, allBlack, 'tyreWalls', true);
    if (allPaint.length) this.addInst(geo, paintMat, allPaint, 'tyreWallsPaint', true);
    this.counts.tyreInstances = total;
  }

  // ------------------------------------------------------------------------------------------
  // Braking boards (100 / 50) and distance markers
  // ------------------------------------------------------------------------------------------

  private boardPlacement(i: number, lat: number, up: number, _w: number, _h: number): { x: number; y: number; z: number; yaw: number } {
    const s = this.sampleAt(i);
    return { x: s.x + s.rx * lat, y: s.y + lat * s.bank + up, z: s.z + s.rz * lat, yaw: Math.atan2(s.tx, s.tz) + Math.PI };
  }

  private addBoards(
    list: Array<{ x: number; y: number; z: number; yaw: number; w: number; h: number }>,
    texKey: string,
    makeTex: () => THREE.CanvasTexture,
    backParts: Part[],
    postParts: Part[],
    faceParts: Part[],
  ): void {
    const mat = new THREE.MeshStandardMaterial({ map: this.tex(texKey, makeTex), roughness: 0.6, metalness: 0.05 });
    mat.name = 'boardFace_' + texKey;
    // Store the face material per texture so each board label keeps its own map
    const faceMat = mat;
    const plane = new THREE.PlaneGeometry(1, 1);
    const back = new THREE.BoxGeometry(1, 1, 0.06);
    const frame = new THREE.BoxGeometry(1, 1, 0.09);
    const post = new THREE.BoxGeometry(0.08, 1, 0.08);
    const local: Part[] = [];
    for (const b of list) {
      const nx = Math.sin(b.yaw);
      const nz = Math.cos(b.yaw);
      // Face: front of the board, toward oncoming traffic (the board's yaw already faces it)
      local.push(placed(plane, b.x + nx * 0.056, b.y, b.z + nz * 0.056, b.yaw, 0, b.w, b.h, 1));
      backParts.push(placed(back, b.x + nx * 0.012, b.y, b.z + nz * 0.012, b.yaw, 0, b.w + 0.1, b.h + 0.1, 1));
      // Two legs under the board
      for (const sx of [-0.32, 0.32]) {
        const ox = Math.cos(b.yaw) * sx * b.w;
        const oz = -Math.sin(b.yaw) * sx * b.w;
        postParts.push(placed(post, b.x + ox, b.y - b.h / 2 - 0.35, b.z + oz, b.yaw, 0, 1, 0.7, 1));
      }
    }
    void frame;
    plane.dispose();
    back.dispose();
    frame.dispose();
    post.dispose();
    // Face mesh with its own textured material (kept separate per label)
    if (local.length > 0) {
      const geo = mergeParts(local);
      const mesh = new THREE.Mesh(geo, faceMat);
      mesh.name = 'board_' + texKey;
      this.group.add(mesh);
      this.disposables.push(geo, faceMat);
      faceParts.push(...local);
    } else {
      this.disposables.push(faceMat);
    }
  }

  private buildBoards(): void {
    const sp = this.t.spacing;
    const backParts: Part[] = [];
    const postParts: Part[] = [];
    const faceParts: Part[] = [];
    const byLabel = new Map<string, Array<{ x: number; y: number; z: number; yaw: number; w: number; h: number }>>();
    const push = (label: string, b: { x: number; y: number; z: number; yaw: number }, w: number, h: number): void => {
      const arr = byLabel.get(label) ?? [];
      arr.push({ ...b, w, h });
      byLabel.set(label, arr);
    };
    // Braking boards 100 m and 50 m before the corner, on top of the barrier on the outside
    const up = this.t.barrierHeight + 0.62;
    for (const c of this.corners) {
      const side = c.k > 0 ? -1 : 1;
      const lat = side * (this.t.barrierOffset + 0.25);
      for (const dist of [100, 50]) {
        const i = c.from - Math.round(dist / sp);
        const b = this.boardPlacement(i, lat, up, 1.2, 0.9);
        push(String(dist), b, 1.2, 0.9);
        this.counts.brakingBoards++;
      }
    }
    // Distance markers before the start line (50, 100, 150, 200 m), alternating sides
    const g = this.t.gridSample;
    let k = 0;
    for (const dist of [50, 100, 150, 200]) {
      const i = g - Math.round(dist / sp);
      const side = k++ % 2 === 0 ? 1 : -1;
      const lat = side * (this.t.barrierOffset + 0.25);
      const b = this.boardPlacement(i, lat, up, 1.0, 0.72);
      push('m' + dist, b, 1.0, 0.72);
      this.counts.distanceMarkers++;
    }
    for (const [label, list] of byLabel) {
      const blue = label.startsWith('m');
      const text = label.replace(/^m/, '');
      this.addBoards(
        list,
        label,
        () => textTexture(text, blue ? '#1b4c8a' : '#f4f3ee', blue ? '#f4f6fa' : '#121418'),
        backParts,
        postParts,
        faceParts,
      );
    }
    this.addMesh(backParts, new THREE.MeshStandardMaterial({ color: 0x2b3036, roughness: 0.8 }), 'boardBacks');
    this.addMesh(postParts, new THREE.MeshStandardMaterial({ color: 0x4a4f55, roughness: 0.8 }), 'boardPosts');
  }

  // ------------------------------------------------------------------------------------------
  // Marshal posts
  // ------------------------------------------------------------------------------------------

  private buildMarshalPosts(): void {
    const N = this.t.sampleCount;
    const count = 6;
    const bodyParts: Part[] = [];
    const roofParts: Part[] = [];
    const postParts: Part[] = [];
    const flagParts: Part[] = [];
    const glassParts: Part[] = [];
    const box = new THREE.BoxGeometry(1, 1, 1);
    const pole = new THREE.CylinderGeometry(0.045, 0.045, 1, 6);
    const flag = new THREE.PlaneGeometry(0.72, 0.46);
    for (let k = 0; k < count; k++) {
      const i = Math.round(((k + 0.5) / count) * N);
      const side = this.t.coastal ? 1 : k % 2 === 0 ? 1 : -1;
      const s = this.sampleAt(i);
      // Huts stand just behind the barrier line; alpine keeps clear of the snow banks
      const off = this.t.coastal ? 2.2 : this.t.theme === 'alpine' ? 3.9 : this.t.theme === 'urban' ? 1.0 : 2.6;
      const lat = side * (this.t.barrierOffset + off);
      const x = s.x + s.rx * lat;
      const z = s.z + s.rz * lat;
      const y = this.t.coastal || this.t.theme !== 'urban' ? s.y - 0.36 : s.y + lat * s.bank;
      const yaw = Math.atan2(s.tx, s.tz);
      // Cabin on a concrete plinth, observation window facing the track
      bodyParts.push(placed(box, x, y + 0.18, z, yaw, 0, 1.9, 0.36, 1.6));
      bodyParts.push(placed(box, x, y + 1.35, z, yaw, 0, 1.6, 2.0, 1.3));
      glassParts.push(placed(box, x - s.rx * side * 0.78, y + 1.72, z - s.rz * side * 0.78, yaw, 0, 1.0, 0.72, 1.08));
      roofParts.push(placed(box, x, y + 2.45, z, yaw, 0, 1.95, 0.12, 1.65));
      // Mast with a yellow flag toward the track
      const px = x - s.rx * side * 1.05;
      const pz = z - s.rz * side * 1.05;
      postParts.push(placed(pole, px, y + 3.35, pz, 0, 0, 1, 4.1, 1));
      flagParts.push(placed(flag, px + s.tx * 0.38, y + 4.95, pz + s.tz * 0.38, yaw + Math.PI / 2));
      this.counts.marshalPosts++;
    }
    box.dispose();
    pole.dispose();
    flag.dispose();
    this.addMesh(bodyParts, new THREE.MeshStandardMaterial({ color: 0xd8d4ca, roughness: 0.85 }), 'marshalHuts');
    this.addMesh(roofParts, new THREE.MeshStandardMaterial({ color: 0xc2452c, roughness: 0.7 }), 'marshalRoofs');
    this.addMesh(glassParts, new THREE.MeshStandardMaterial({ color: 0x1b2833, roughness: 0.15, metalness: 0.5 }), 'marshalWindows');
    this.addMesh(postParts, new THREE.MeshStandardMaterial({ color: 0x30343a, roughness: 0.6 }), 'marshalPoles');
    this.addMesh(flagParts, new THREE.MeshBasicMaterial({ color: 0xf2c81f, side: THREE.DoubleSide, fog: true }), 'marshalFlags');
  }

  // ------------------------------------------------------------------------------------------
  // Grandstands: modelled tiers, seats, roof and trusses, with an instanced seated crowd
  // ------------------------------------------------------------------------------------------

  private buildGrandstands(): void {
    const sp = this.t.spacing;
    const concreteParts: Part[] = [];
    const steelParts: Part[] = [];
    const roofParts: Part[] = [];
    const box = new THREE.BoxGeometry(1, 1, 1);
    const coast = this.t.coastal;
    const stands: Array<{ at: number; side: number }> = [
      { at: this.t.gridSample - Math.round(16 / sp), side: 1 },
      // On the coastal circuit the land side carries the parallel highway, so both
      // grandstands stand on the shore side of the start straight.
      { at: this.t.gridSample + Math.round(26 / sp), side: coast ? 1 : -1 },
    ];
    const L = 30;
    const ROWS = 10;
    const ROW_D = 0.95;
    const ROW_RISE = 0.42;
    const FRONT_X = 0.9;
    // Seat and crowd arrays per stand so each stand culls on its own
    const standSeats: InstItem[][] = [];
    const standBodies: InstItem[][] = [];
    const standBodiesB: InstItem[][] = [];
    const standHeads: InstItem[][] = [];
    const standHair: InstItem[][] = [];
    const standCaps: InstItem[][] = [];
    const standScarves: InstItem[][] = [];
    const standFlags: InstItem[][] = [];
    const tunnelParts: Part[] = [];
    const shirtCols = [0x27354a, 0x555c66, 0xa9a59a, 0x662b2b, 0x364f33, 0x857539, 0x3e4f61, 0x594050, 0x202b35, 0x9c988c, 0x4d5940, 0x744d34, 0x31445a, 0x787f84, 0xa08a52, 0x753434];
    const skinCols = [0xe7b99a, 0xc98a63, 0x8d5a3b, 0xf0cdb4, 0x6b452c, 0xd9a380];
    const hairCols = [0x241a12, 0x3a2a1c, 0x5a4630, 0x8a7450, 0x1a1a1c, 0x6b3a22, 0x9a9a94];
    const capCols = [0x8f2525, 0x1a355c, 0xc4c0b6, 0x22252a, 0x285632, 0xa07d22];
    const scarfCols = [0xb02a2a, 0xe6e2d8, 0xd8b22a, 0x25406e, 0x2f6a3a, 0x8a3a6a];
    const flagCols = [0xb02626, 0xcaa81c, 0x1c4f8a, 0x1c7040, 0xc9c5bc, 0xbd6424];
    let seed = 0x51a7d;
    const rnd = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (const st of stands) {
      const seatItems: InstItem[] = [];
      const peopleBody: InstItem[] = [];
      const peopleBodyB: InstItem[] = [];
      const peopleHead: InstItem[] = [];
      const peopleHair: InstItem[] = [];
      const peopleCaps: InstItem[] = [];
      const peopleScarves: InstItem[] = [];
      const peopleFlags: InstItem[] = [];
      const s = this.sampleAt(st.at);
      const lat = st.side * (this.t.barrierOffset + (coast ? 1.15 : 1.4));
      const cx = s.x + s.rx * lat;
      const cz = s.z + s.rz * lat;
      const y = coast ? s.y - 0.47 : this.t.theme === 'urban' ? s.y + lat * s.bank - 0.6 : s.y - 0.44;
      const ex = s.rx * st.side;
      const ez = s.rz * st.side;
      const ax = -ez;
      const az = ex;
      const q = basisQuat(ex, ez);
      // Local (lx = away from track, lz = along the stand) -> world
      const P = (lx: number, ly: number, lz: number): [number, number, number] => [cx + ex * lx + ax * lz, y + ly, cz + ez * lx + az * lz];
      const put = (arr: Part[], g: THREE.BufferGeometry, lx: number, ly: number, lz: number, sx: number, sy: number, sz: number): void => {
        const [wx, wy, wz] = P(lx, ly, lz);
        arr.push(placedQ(g, wx, wy, wz, q, sx, sy, sz));
      };
      // Front wall and steps up to the first row
      put(concreteParts, box, 0.16, 0.75, 0, 0.32, 1.5, L);
      // Stepped terrace rows (solid concrete blocks up to each row top)
      for (let r = 0; r < ROWS; r++) {
        const top = 0.9 + r * ROW_RISE;
        put(concreteParts, box, FRONT_X + r * ROW_D, top / 2, 0, ROW_D + 0.02, top, L - 0.3);
        // Seat pan and backrest on every row (instanced bucket seats)
        const rowTop = top;
        for (let z = -L / 2 + 0.6; z <= L / 2 - 0.6; z += 0.56) {
          // Aisles at z = ±L/4
          if (Math.abs(Math.abs(z) - L / 4) < 0.5) continue;
          const [wx, wy, wz] = P(FRONT_X + r * ROW_D + 0.1, rowTop + 0.44, z);
          // Painted seat pattern: blocks of colour along the stand, alternating by row
          const blk = Math.floor((z + L / 2) / 2.0) % 4;
          const seatPalette = [0x1f3558, 0xc9c4b6, 0x8e2f2f, 0x2c4d6b];
          const sc = new THREE.Color(seatPalette[blk]);
          if ((r + blk) % 2 === 0) sc.multiplyScalar(0.82);
          seatItems.push({ x: wx, y: wy, z: wz, q, color: sc });
          // Crowd: most seats filled, some rows sparse
          const fill = r < 2 ? 0.62 : 0.86;
          if (rnd() > fill) continue;
          const [px, py, pz] = P(FRONT_X + r * ROW_D + 0.1, rowTop + 0.02, z + (rnd() - 0.5) * 0.06);
          // Face the track: track is at local -x, so facing direction is (-ex, -ez)
          const pq0 = facingQuat(-ex, -ez);
          // Some people turn a little toward a neighbour or along the row
          const turn = (rnd() - 0.5) * (rnd() < 0.45 ? 0.7 : 0.16);
          const pq = pq0.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), turn));
          const scale = 0.9 + rnd() * 0.18;
          const shirt = new THREE.Color(shirtCols[Math.floor(rnd() * shirtCols.length)]);
          const skin = new THREE.Color(skinCols[Math.floor(rnd() * skinCols.length)]);
          const raised = rnd() < 0.24;
          const target = raised ? peopleBodyB : peopleBody;
          target.push({ x: px, y: py, z: pz, q: pq, sx: scale, sy: scale, sz: scale, color: shirt });
          peopleHead.push({ x: px, y: py + 1.16 * scale, z: pz, q: pq, sx: scale, sy: scale, sz: scale, color: skin });
          // Hair cap on everyone, and a billed cap on some
          const hair = new THREE.Color(hairCols[Math.floor(rnd() * hairCols.length)]);
          peopleHair.push({ x: px, y: py + 1.2 * scale, z: pz, q: pq, sx: scale, sy: scale, sz: scale, color: hair });
          if (rnd() < 0.28) {
            const cap = new THREE.Color(capCols[Math.floor(rnd() * capCols.length)]);
            peopleCaps.push({ x: px, y: py + 1.25 * scale, z: pz, q: pq, sx: scale, sy: scale, sz: scale, color: cap });
          }
          if (rnd() < 0.34) {
            const scf = new THREE.Color(scarfCols[Math.floor(rnd() * scarfCols.length)]);
            peopleScarves.push({ x: px, y: py + 1.035 * scale, z: pz, q: pq, sx: scale, sy: scale, sz: scale, color: scf });
          }
          if (rnd() < 0.045) {
            const fc = new THREE.Color(flagCols[Math.floor(rnd() * flagCols.length)]);
            peopleFlags.push({ x: px + (rnd() < 0.5 ? -0.22 : 0.22), y: py + 0.98 * scale, z: pz, q: pq, sx: scale, sy: scale, sz: scale, color: fc });
          }
        }
      }
      // Concrete aisles (two stair channels) and side walls
      for (const az2 of [-L / 4, L / 4]) {
        put(concreteParts, box, FRONT_X + (ROWS * ROW_D) / 2 - 0.2, 1.6, az2, ROWS * ROW_D + 0.6, 3.2, 0.9);
      }
      for (const sz of [-L / 2, L / 2]) {
        put(concreteParts, box, FRONT_X + (ROWS * ROW_D) / 2, 3.6, sz, ROWS * ROW_D + 0.4, 7.2, 0.32);
      }
      const backX = FRONT_X + ROWS * ROW_D;
      const topRow = 0.9 + (ROWS - 1) * ROW_RISE;
      // Back wall (tall, behind the top row) with darker plinth, pilasters and a cap
      put(concreteParts, box, backX + 0.2, (topRow + 3.6) / 2, 0, 0.36, topRow + 3.6, L);
      put(concreteParts, box, backX + 0.24, 0.5, 0, 0.46, 1.0, L + 0.1);
      put(concreteParts, box, backX + 0.22, topRow + 3.72, 0, 0.5, 0.24, L + 0.3);
      for (let pz = -L / 2 + 1.5; pz <= L / 2 - 1.4; pz += 3.0) {
        put(concreteParts, box, backX + 0.42, (topRow + 3.4) / 2, pz, 0.12, topRow + 3.3, 0.42);
      }
      // Sponsor name panels on the outside of the back wall (readable from the far side)
      for (const sz2 of [-L / 3, 0, L / 3]) {
        put(steelParts, box, backX + 0.4, topRow + 1.5, sz2, 0.06, 1.5, 6.8);
      }
      // Roof: slab with a small overhang forward of the front wall
      const roofY = topRow + 3.5;
      put(roofParts, box, (backX - 0.6) / 2, roofY, 0, backX + 0.8, 0.22, L + 0.8);
      // Roof fascia beam
      put(steelParts, box, -0.5, roofY - 0.18, 0, 0.26, 0.46, L + 0.8);
      // Roof columns at the back and a steel truss along the front edge
      for (let z = -L / 2 + 0.8; z <= L / 2 - 0.8 + 0.01; z += L / 4) {
        put(steelParts, box, backX + 0.05, (topRow + roofY) / 2, z, 0.24, roofY - topRow + 0.6, 0.24);
      }
      // Front truss: top and bottom chords with diagonal webs
      put(steelParts, box, -0.5, roofY - 0.9, 0, 0.16, 0.16, L + 0.6);
      for (let z = -L / 2; z < L / 2; z += 1.25) {
        const diag = new THREE.Matrix4().compose(
          new THREE.Vector3(...P(-0.5, roofY - 0.45, z + 0.625)),
          q,
          new THREE.Vector3(0.1, 0.1, 1.62),
        );
        const g = box.clone();
        const tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.74);
        _m.copy(diag).multiply(new THREE.Matrix4().makeRotationFromQuaternion(tilt));
        steelParts.push({ geo: g, matrix: _m.clone() });
      }
      // Truss hangers from the roof slab down to the front chord
      for (let z = -L / 2 + 0.8; z <= L / 2 - 0.8 + 0.01; z += L / 4) {
        put(steelParts, box, -0.5, roofY - 0.45, z, 0.14, 0.95, 0.14);
      }
      // Stairs, step handrails and entry tunnels in the stand
      for (const az2 of [-L / 4, L / 4]) {
        for (let r = 0; r < ROWS; r++) {
          const top = 0.9 + r * ROW_RISE;
          // stair tread in the aisle
          put(concreteParts, box, FRONT_X + r * ROW_D, top / 2 + 0.03, az2, ROW_D * 0.96, top + 0.06, 0.92);
          // handrail posts and rail on both sides of the aisle
          for (const sideZ of [-0.5, 0.5]) {
            put(steelParts, box, FRONT_X + r * ROW_D + 0.02, top + 0.52, az2 + sideZ, 0.05, 0.95, 0.05);
            put(steelParts, box, FRONT_X + r * ROW_D + 0.02, top + 0.98, az2 + sideZ, ROW_D + 0.1, 0.055, 0.055);
          }
        }
      }
      // Entry tunnels through the back wall with a concrete frame and dark opening
      for (const tz of [-L / 6, L / 6]) {
        put(concreteParts, box, backX + 0.02, 2.55, tz, 0.18, 0.34, 2.9);
        put(concreteParts, box, backX + 0.02, 1.18, tz - 1.35, 0.18, 2.4, 0.28);
        put(concreteParts, box, backX + 0.02, 1.18, tz + 1.35, 0.18, 2.4, 0.28);
        put(tunnelParts, box, backX - 0.02, 1.2, tz, 0.1, 2.25, 2.45);
      }
      this.counts.grandstands++;
      standSeats.push(seatItems);
      standBodies.push(peopleBody);
      standBodiesB.push(peopleBodyB);
      standHeads.push(peopleHead);
      standHair.push(peopleHair);
      standCaps.push(peopleCaps);
      standScarves.push(peopleScarves);
      standFlags.push(peopleFlags);
    }
    box.dispose();
    const concMat = new THREE.MeshStandardMaterial({ map: this.tex('concStand', () => makeConcretePanelTexture(37)), roughness: 0.92, metalness: 0 });
    this.addMesh(concreteParts, concMat, 'grandstandConcrete');
    this.addMesh(steelParts, new THREE.MeshStandardMaterial({ color: 0x3a4046, roughness: 0.55, metalness: 0.55 }), 'grandstandSteel');
    this.addMesh(roofParts, new THREE.MeshStandardMaterial({ color: 0x606a72, roughness: 0.7, metalness: 0.25, side: THREE.DoubleSide }), 'grandstandRoofs');
    if (tunnelParts.length) this.addMesh(tunnelParts, new THREE.MeshStandardMaterial({ color: 0x0e1116, roughness: 0.95 }), 'grandstandTunnels');

    // Bucket seats (instanced)
    const seatParts: Part[] = [];
    const pan = new THREE.BoxGeometry(0.46, 0.06, 0.42);
    const backr = new THREE.BoxGeometry(0.46, 0.42, 0.05);
    const localQ = new THREE.Quaternion();
    const tmpGeo = mergeParts([
      placed(pan, 0, 0, 0.02, 0),
      placed(backr, 0, 0.2, -0.2, 0, -0.12),
    ]);
    pan.dispose();
    backr.dispose();
    void seatParts;
    void localQ;
    // Seat instances need the facing rotation: reuse seatItems quaternion (stand basis); the seat
    // geometry faces local +z which points along the stand, so rotate it to face the track.
    const seatMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0.05 });
    standSeats.forEach((items, k) => {
      for (const it of items) {
        const ex = _x.set(1, 0, 0).applyQuaternion(it.q);
        it.q = facingQuat(-ex.x, -ex.z);
      }
      this.addInst(tmpGeo, seatMat, items, k === 0 ? 'grandstandSeats' : 'grandstandSeats' + k, false);
      this.counts.grandstandSeats += items.length;
    });

    // Seated people built from body parts: tapered torso, rounded shoulders, upper/lower arms,
    // thighs and shins, neck. Two poses (arms down / arms raised), plus head, hair, cap, scarf
    // and occasional flag, each instanced. Shared tiny shader sway moves the crowd.
    const part = (g: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): THREE.BufferGeometry => {
      if (rx) g.rotateX(rx);
      if (ry) g.rotateY(ry);
      if (rz) g.rotateZ(rz);
      g.translate(x, y, z);
      return g;
    };
    const limb = (r: number, len: number, x: number, y: number, z: number, rx = 0, rz = 0): THREE.BufferGeometry =>
      part(new THREE.CylinderGeometry(r * 0.8, r, len, 6), x, y, z, rx, 0, rz);
    const makeBody = (raised: boolean): THREE.BufferGeometry => {
      const parts: THREE.BufferGeometry[] = [];
      // torso (tapered) and hips
      const torso = new THREE.CylinderGeometry(0.2, 0.17, 0.56, 9, 1);
      torso.scale(1, 1, 0.72);
      parts.push(part(torso, 0, 0.84, 0));
      const shoulders = new THREE.SphereGeometry(0.205, 9, 5);
      shoulders.scale(1.08, 0.55, 0.68);
      parts.push(part(shoulders, 0, 1.07, 0));
      parts.push(part(new THREE.BoxGeometry(0.34, 0.16, 0.3), 0, 0.52, 0.02));
      // neck
      parts.push(part(new THREE.CylinderGeometry(0.052, 0.062, 0.11, 6), 0, 1.16, 0));
      // legs: thighs forward, shins down to the stand floor
      for (const sx of [-0.105, 0.105]) {
        parts.push(limb(0.082, 0.42, sx, 0.5, 0.2, Math.PI / 2));
        parts.push(limb(0.062, 0.4, sx, 0.28, 0.4, 0));
        parts.push(part(new THREE.BoxGeometry(0.11, 0.08, 0.24), sx, 0.045, 0.48));
      }
      // arms
      for (const sx of [-1, 1]) {
        if (raised && sx > 0) {
          parts.push(limb(0.052, 0.3, sx * 0.25, 1.2, 0.02, 0.05, sx * -0.35));
          parts.push(limb(0.045, 0.3, sx * 0.29, 1.44, 0.04, 0.05, sx * -0.12));
          parts.push(part(new THREE.SphereGeometry(0.05, 6, 4), sx * 0.31, 1.6, 0.05));
        } else {
          parts.push(limb(0.055, 0.3, sx * 0.235, 0.92, 0.03, 0.12, sx * -0.08));
          parts.push(limb(0.048, 0.28, sx * 0.215, 0.69, 0.18, 1.02, 0));
        }
      }
      return mergeParts(parts.map((g) => ({ geo: g, matrix: new THREE.Matrix4() })));
    };
    const bodyGeo = makeBody(false);
    const bodyGeoB = makeBody(true);
    const headBase = new THREE.SphereGeometry(0.104, 10, 7);
    headBase.scale(0.92, 1.14, 0.98);
    const nose = new THREE.SphereGeometry(0.022, 5, 3);
    nose.scale(0.8, 1.0, 1.4);
    nose.translate(0, -0.005, 0.101);
    const earL = new THREE.SphereGeometry(0.026, 5, 3);
    earL.scale(0.45, 1.0, 0.75);
    earL.translate(-0.098, 0.0, 0.005);
    const earR = earL.clone();
    earR.translate(0.196, 0, 0);
    const head = mergeParts([headBase, nose, earL, earR].map((g) => ({ geo: g, matrix: new THREE.Matrix4() })));
    const hair = new THREE.SphereGeometry(0.112, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.58);
    hair.scale(0.98, 1.02, 1.02);
    const capParts: THREE.BufferGeometry[] = [
      part(new THREE.SphereGeometry(0.113, 10, 5, 0, Math.PI * 2, 0, Math.PI * 0.5), 0, 0, 0),
      part(new THREE.BoxGeometry(0.16, 0.022, 0.14), 0, 0.012, 0.135, 0.12),
    ];
    const capGeo = mergeParts(capParts.map((g) => ({ geo: g, matrix: new THREE.Matrix4() })));
    const scarf = new THREE.TorusGeometry(0.085, 0.036, 5, 10);
    scarf.rotateX(Math.PI / 2);
    const scarfGeo = mergeParts([{ geo: scarf, matrix: new THREE.Matrix4() }]);
    const flagParts: THREE.BufferGeometry[] = [
      part(new THREE.CylinderGeometry(0.012, 0.014, 0.58, 5), 0, 0.29, 0),
      part(new THREE.PlaneGeometry(0.4, 0.26), 0.21, 0.46, 0),
    ];
    const flagGeo = mergeParts(flagParts.map((g) => ({ geo: g, matrix: new THREE.Matrix4() })));
    // Crowd materials: tiny bob/sway driven by uCrowdTime so the stands feel alive
    const crowdTime = { value: 0 };
    this.crowdTime = crowdTime;
    const patchCrowd = (mat: THREE.MeshStandardMaterial, amp: number): void => {
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uCrowdTime = crowdTime;
        shader.vertexShader =
          'uniform float uCrowdTime;\n' +
          shader.vertexShader.replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
            #ifdef USE_INSTANCING
              float ph = instanceMatrix[3].x * 0.71 + instanceMatrix[3].z * 0.53;
              transformed.x += sin(uCrowdTime * 1.7 + ph) * ${amp.toFixed(3)};
              transformed.y += (sin(uCrowdTime * 2.3 + ph * 1.3) * 0.5 + 0.5) * ${(amp * 1.6).toFixed(3)};
            #endif`,
          );
      };
      mat.needsUpdate = true;
    };
    const crowdBodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 });
    const crowdHeadMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7 });
    const crowdHairMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 });
    const crowdCapMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 });
    const crowdScarfMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
    const crowdFlagMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, side: THREE.DoubleSide });
    patchCrowd(crowdBodyMat, 0.018);
    patchCrowd(crowdHeadMat, 0.018);
    patchCrowd(crowdHairMat, 0.018);
    patchCrowd(crowdCapMat, 0.018);
    patchCrowd(crowdScarfMat, 0.018);
    patchCrowd(crowdFlagMat, 0.03);
    // One shared instanced draw per body part for all stands (7 draws, not 16)
    const all = (arrs: InstItem[][]): InstItem[] => arrs.flat();
    const bA = all(standBodies);
    const bB = all(standBodiesB);
    this.addInst(bodyGeo, crowdBodyMat, bA, 'crowdBodies', false, this.detailGroup);
    this.counts.crowdPeople += bA.length + bB.length;
    if (bB.length) this.addInst(bodyGeoB, crowdBodyMat, bB, 'crowdBodiesRaised', false, this.detailGroup);
    this.addInst(head, crowdHeadMat, all(standHeads), 'crowdHeads', false, this.detailGroup);
    const hairAll = all(standHair);
    if (hairAll.length) this.addInst(hair, crowdHairMat, hairAll, 'crowdHair', false, this.detailGroup);
    const capsAll = all(standCaps);
    if (capsAll.length) this.addInst(capGeo, crowdCapMat, capsAll, 'crowdCaps', false, this.detailGroup);
    const scarvesAll = all(standScarves);
    if (scarvesAll.length) this.addInst(scarfGeo, crowdScarfMat, scarvesAll, 'crowdScarves', false, this.detailGroup);
    const flagsAll = all(standFlags);
    if (flagsAll.length) this.addInst(flagGeo, crowdFlagMat, flagsAll, 'crowdFlags', false, this.detailGroup);
  }

  private crowdTime: { value: number } | null = null;

  /** Advance the crowd sway clock (called from Track.setSway). */
  setTime(t: number): void {
    if (this.crowdTime) this.crowdTime.value = t;
  }

  // ------------------------------------------------------------------------------------------
  // Sponsor boards at the start line (invented names), readable at real scale
  // ------------------------------------------------------------------------------------------

  private buildSponsors(): void {
    const sp = this.t.spacing;
    const g = this.t.gridSample;
    const off = (this.t.id.charCodeAt(0) + this.t.id.length * 3) % SPONSOR_NAMES.length;
    const spots: Array<{ at: number; side: number; dist: number }> = [
      { at: g + Math.round(12 / sp), side: 1, dist: 0.2 },
      { at: g + Math.round(22 / sp), side: -1, dist: 0.2 },
      { at: g - Math.round(8 / sp), side: -1, dist: 0.2 },
      { at: g - Math.round(18 / sp), side: 1, dist: 0.2 },
    ];
    if (this.t.coastal) {
      // Extra boards along the start straight and the first sweep on the sea-side fence line
      for (const at of [g + Math.round(38 / sp), g - Math.round(32 / sp), g + Math.round(56 / sp), g - Math.round(52 / sp), g + Math.round(78 / sp)]) {
        spots.push({ at, side: 1, dist: 0.9 });
      }
      spots.push({ at: g + Math.round(44 / sp), side: -1, dist: 0.35 });
    }
    const byName = new Map<string, Array<{ x: number; y: number; z: number; yaw: number; w: number; h: number }>>();
    const backParts: Part[] = [];
    const postParts: Part[] = [];
    const faceParts: Part[] = [];
    const up = this.t.barrierHeight + (this.t.coastal ? 0.55 : 0.62);
    const W = 5.0;
    const H = 1.1;
    spots.forEach((sp2, k) => {
      const lat = sp2.side * (this.t.barrierOffset + sp2.dist);
      const b = this.boardPlacement(sp2.at, lat, up + H / 2 + 0.15, W, H);
      const spn = SPONSOR_NAMES[(off + k) % SPONSOR_NAMES.length];
      const arr = byName.get(spn.name) ?? [];
      arr.push({ ...b, w: W, h: H });
      byName.set(spn.name, arr);
      this.counts.sponsorBoards++;
    });
    for (const spn of SPONSOR_NAMES) {
      const list = byName.get(spn.name);
      if (!list) continue;
      this.addBoards(
        list,
        'sp_' + spn.name,
        () => textTexture(spn.name, spn.bg, spn.fg, 1024, 224, true, spn.sub),
        backParts,
        postParts,
        faceParts,
      );
    }
    this.addMesh(backParts, new THREE.MeshStandardMaterial({ color: 0x24282d, roughness: 0.8 }), 'sponsorBacks');
    this.addMesh(postParts, new THREE.MeshStandardMaterial({ color: 0x4a4f55, roughness: 0.8 }), 'sponsorPosts');
  }

  // ------------------------------------------------------------------------------------------
  // Coastal extras: armco, concrete retaining wall, catch fencing, gantry
  // ------------------------------------------------------------------------------------------

  // ------------------------------------------------------------------------------------------
  // Theme trackside extras: alpine snow kit, forest timber kit, desert sand drifts
  // ------------------------------------------------------------------------------------------

  /** True where a grandstand (or its apron) sits outside the barrier on this side of the start straight. */
  private nearGrandstand(gm: number, side: number): boolean {
    return side === 1 ? gm > -35 && gm < 2 : gm > 8 && gm < 45;
  }

  /** Metres along the lap from the grid line (wraps at the start). */
  private gridMeters(i: number): number {
    const N = this.t.sampleCount;
    let d = (((i - this.t.gridSample) % N) + N) % N;
    if (d > N / 2) d -= N;
    return d * this.t.spacing;
  }

  /** A soft mound ribbon outside the barrier on both sides (snow bank / sand drift). */
  private buildMoundBank(
    name: string,
    mat: THREE.Material,
    width: number,
    hMin: number,
    hMax: number,
    skip: (gm: number, side: number) => boolean,
  ): void {
    const N = this.t.sampleCount;
    const b = this.t.barrierOffset;
    const cols = 4;
    // Cross profile: base, inner shoulder, crest, outer shoulder
    const prof: Array<[number, number]> = [
      [0.0, 0],
      [0.3, 0.72],
      [0.62, 1.0],
      [1.0, 0.08],
    ];
    const pos: number[] = [];
    const uv: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    for (const side of [-1, 1]) {
      const base = pos.length / 3;
      let prevOk = false;
      for (let i = 0; i <= N; i++) {
        const s = this.sampleAt(i % N);
        const d = i === N ? this.t.length : s.dist;
        const gm = this.gridMeters(i % N);
        const ok = !skip(gm, side);
        const hN = 0.5 + 0.5 * Math.sin(d * 0.11 + side * 2.3) * Math.sin(d * 0.037 + 0.8);
        const h = hMin + (hMax - hMin) * Math.max(0, hN);
        for (let k = 0; k < cols; k++) {
          const lat = side * (b + 0.04 + prof[k][0] * width);
          const bump = (k === 1 || k === 2 ? 1 : 0.25) * (0.88 + 0.24 * Math.sin(d * 0.23 + k * 1.9 + side));
          const y = s.y - 0.34 + prof[k][1] * h * (ok ? 1 : 0.12) * bump;
          pos.push(s.x + s.rx * lat, y, s.z + s.rz * lat);
          uv.push(d / 3.2, prof[k][0] * (width / 3.2));
          const shade = 0.78 + 0.26 * prof[k][1];
          col.push(shade, shade, shade);
        }
        if (i < N && ok && prevOk) {
          for (let k = 0; k < cols - 1; k++) {
            const a = base + i * cols + k;
            const c = a + cols;
            idx.push(a, c, a + 1, a + 1, c, c + 1);
          }
        }
        prevOk = ok;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    this.group.add(mesh);
    this.disposables.push(geo, mat);
  }

  /** Alpine: real snow banks along both barriers, red/white snow poles and boards, a rock face beside the road. */
  private buildAlpine(): void {
    const N = this.t.sampleCount;
    const b = this.t.barrierOffset;
    const nearStand = (gm: number, side: number): boolean => this.nearGrandstand(gm, side);

    // ---- Snow banks (ploughed off the road, 3.4 m wide, 0.65-1.5 m high) ----
    const snowTex = this.tex('snowBank', () => makeSnowTexture(47));
    const bankMat = new THREE.MeshStandardMaterial({ map: snowTex, color: 0xe9eff5, vertexColors: true, roughness: 0.92, metalness: 0 });
    this.buildMoundBank('snowBanks', bankMat, 3.4, 0.65, 1.5, (gm, side) => nearStand(gm, side));

    // ---- Snow poles: slim red/white banded poles every ~7 m on both sides ----
    const poleTex = this.tex('snowPole', () => {
      const c = document.createElement('canvas');
      c.width = 8;
      c.height = 64;
      const ctx = c.getContext('2d')!;
      for (let k = 0; k < 8; k++) {
        ctx.fillStyle = k % 2 === 0 ? '#d92b26' : '#f2f2ee';
        ctx.fillRect(0, k * 8, 8, 8);
      }
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      t.needsUpdate = true;
      return t;
    });
    const poleGeo = new THREE.CylinderGeometry(0.05, 0.055, 2.1, 6);
    const poleMat = new THREE.MeshStandardMaterial({ map: poleTex, roughness: 0.6 });
    const step = Math.max(2, Math.round(7 / this.t.spacing));
    const poles: InstItem[] = [];
    for (const side of [-1, 1]) {
      for (let i = 0; i < N; i += step) {
        if (nearStand(this.gridMeters(i), side)) continue;
        const s = this.sampleAt(i);
        const lat = side * (b + 0.42);
        poles.push({ x: s.x + s.rx * lat, y: s.y - 0.34 + 1.05, z: s.z + s.rz * lat, q: facingQuat(s.tx, s.tz) });
      }
    }
    this.addInst(poleGeo, poleMat, poles, 'snowPoles');

    // ---- Red/white marker boards standing on the bank crest every ~11 m ----
    const boardTex = this.tex('snowBoard', () => {
      const c = document.createElement('canvas');
      c.width = 64;
      c.height = 16;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#f2f2ee';
      ctx.fillRect(0, 0, 64, 16);
      ctx.fillStyle = '#d92b26';
      ctx.fillRect(0, 0, 16, 16);
      ctx.fillRect(32, 0, 16, 16);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      t.needsUpdate = true;
      return t;
    });
    const boardGeo = new THREE.BoxGeometry(1.7, 0.28, 0.07);
    const boardMat = new THREE.MeshStandardMaterial({ map: boardTex, roughness: 0.6 });
    const bStep = Math.max(2, Math.round(11 / this.t.spacing));
    const boards: InstItem[] = [];
    for (const side of [-1, 1]) {
      for (let i = bStep; i < N; i += bStep) {
        if (nearStand(this.gridMeters(i), side)) continue;
        const s = this.sampleAt(i);
        const lat = side * (b + 2.15);
        boards.push({ x: s.x + s.rx * lat, y: s.y - 0.34 + 0.98, z: s.z + s.rz * lat, q: basisQuat(s.tx, s.tz) });
      }
    }
    this.addInst(boardGeo, boardMat, boards, 'snowBarrierBoards', true);

    // ---- Rock face beside the road: a cut cliff ribbon on the outer side of several stretches ----
    const rockTex = this.tex('alpineRock', () => makeRockTexture(87));
    const rockMat = new THREE.MeshStandardMaterial({ map: rockTex, color: 0xb2b6ba, roughness: 1.0, side: THREE.DoubleSide });
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    const stretches: Array<[number, number, number]> = [
      [0.05, 0.11, -1],
      [0.16, 0.23, 1],
      [0.3, 0.36, -1],
      [0.42, 0.49, 1],
      [0.55, 0.62, -1],
      [0.68, 0.75, 1],
      [0.8, 0.87, -1],
      [0.9, 0.97, 1],
    ];
    const latFace = (end: number): number => b + 4.8 + end * 1.9;
    for (const [f0, f1, side] of stretches) {
      const i0 = Math.round(f0 * N);
      const i1 = Math.round(f1 * N);
      const base = pos.length / 3;
      for (let i = i0; i <= i1; i++) {
        const s = this.sampleAt(i);
        const d = s.dist;
        // Height rises and falls along the cut, with a wavy lip
        const t = (i - i0) / Math.max(1, i1 - i0);
        const taper = Math.min(1, t * 5, (1 - t) * 5);
        const h = (4.2 + 4.6 * (0.5 + 0.5 * Math.sin(d * 0.07 + side * 1.3)) + 1.6 * Math.sin(d * 0.19 + 0.4)) * taper;
        const lat = side * latFace(0);
        const latTop = side * latFace(1);
        const yb = s.y - 0.5;
        pos.push(s.x + s.rx * lat, yb, s.z + s.rz * lat);
        pos.push(s.x + s.rx * latTop, yb + h, s.z + s.rz * latTop);
        uv.push(d / 7, 0, d / 7, h / 3.4);
        if (i < i1) {
          const a = base + (i - i0) * 2;
          if (side > 0) idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
          else idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
      }
    }
    if (pos.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      const face = new THREE.Mesh(geo, rockMat);
      face.name = 'rockFace';
      face.castShadow = true;
      face.receiveShadow = true;
      this.group.add(face);
      this.disposables.push(geo, rockMat);
    }
  }

  /** Forest: post-and-rail wooden fences on both sides, plus stacked log piles beside the run-off. */
  private buildForest(): void {
    const N = this.t.sampleCount;
    const b = this.t.barrierOffset;
    const farFromStart = (gm: number): boolean => !(gm > -42 && gm < 54);
    const woodTex = this.tex('fenceWood', () => makeWoodTexture(43));
    const fenceMat = new THREE.MeshStandardMaterial({ map: woodTex, color: 0x8a6c48, roughness: 0.92 });
    const box = new THREE.BoxGeometry(1, 1, 1);
    const parts: Part[] = [];
    const step = Math.max(2, Math.round(2.5 / this.t.spacing));
    for (const side of [-1, 1]) {
      const lat = side * (b + 0.62);
      for (let i = 0; i < N; i += step) {
        if (!farFromStart(this.gridMeters(i))) continue;
        const s = this.sampleAt(i);
        const x = s.x + s.rx * lat;
        const z = s.z + s.rz * lat;
        const y = s.y - 0.34;
        // Post
        parts.push(placed(box, x, y + 0.55, z, Math.atan2(s.tx, s.tz), 0, 0.13, 1.1, 0.13));
        // Two rails spanning to the next post
        const s2 = this.sampleAt(i + step);
        if (farFromStart(this.gridMeters(i + step))) {
          const x2 = s2.x + s2.rx * lat;
          const z2 = s2.z + s2.rz * lat;
          const y2 = s2.y - 0.34;
          const mx = (x + x2) / 2;
          const mz = (z + z2) / 2;
          const my = (y + y2) / 2;
          const len = Math.hypot(x2 - x, z2 - z);
          const yaw = Math.atan2(s2.x - s.x, s2.z - s.z);
          const tilt = Math.atan2(y2 - y, len);
          for (const hh of [0.42, 0.82]) {
            parts.push(placed(box, mx, my + hh, mz, yaw, -tilt, 0.07, 0.15, len + 0.12));
          }
        }
      }
    }
    box.dispose();
    this.addMesh(parts, fenceMat, 'woodFences');

    // Log piles: a handful of stacked timber stacks on the land side outside the barrier
    const logs = makeLogPileGeometries();
    const barkMat = new THREE.MeshStandardMaterial({ map: woodTex, color: 0x6b5540, roughness: 0.95 });
    const endMat = new THREE.MeshStandardMaterial({ color: 0xd9c39a, roughness: 0.9 });
    const piles: InstItem[] = [];
    let seed = 91;
    const rnd = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let k = 0; k < 16; k++) {
      const i = Math.round(((k + 0.35) / 16) * N);
      const gm = this.gridMeters(i);
      if (!farFromStart(gm)) continue;
      const s = this.sampleAt(i);
      const side = k % 2 === 0 ? -1 : 1;
      const lat = side * (b + 2.7 + rnd() * 0.8);
      piles.push({
        x: s.x + s.rx * lat,
        y: s.y - 0.36,
        z: s.z + s.rz * lat,
        q: facingQuat(s.tx, s.tz),
        sx: 0.9 + rnd() * 0.25,
        sy: 0.9 + rnd() * 0.25,
        sz: 0.9 + rnd() * 0.25,
      });
    }
    this.addInst(logs.bark, barkMat, piles, 'logPileBark', true);
    this.addInst(logs.end, endMat, piles, 'logPileEnds');
  }

  /** Desert: wind-blown sand drifts piled against the barrier base on both sides. */
  private buildDesert(): void {
    const sandTex = this.tex('sandDrift', () => makeSandTexture(63));
    const mat = new THREE.MeshStandardMaterial({ map: sandTex, color: 0xd9bd8c, vertexColors: true, roughness: 1.0, metalness: 0 });
    this.buildMoundBank('sandDrifts', mat, 1.9, 0.18, 0.42, (gm, side) => this.nearGrandstand(gm, side));
  }

  private buildCoastal(): void {
    this.buildArmco();
    this.buildRetainingWall();
    this.buildCatchFence();
    this.buildCoastGantry();
  }

  /** W-beam Armco barrier with posts and bolts along both sides (visual; the barrier collider is unchanged). */
  private buildArmco(): void {
    const N = this.t.sampleCount;
    const profile: Array<[number, number]> = [
      [0.0, 0.46],
      [0.075, 0.535],
      [0.015, 0.61],
      [0.08, 0.685],
      [0.015, 0.76],
      [0.07, 0.8],
    ];
    const pos: number[] = [];
    const uv: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    for (const side of [-1, 1]) {
      const base = pos.length / 3;
      const cols = profile.length;
      for (let i = 0; i <= N; i++) {
        const s = this.sampleAt(i % N);
        const d = i === N ? this.t.length : s.dist;
        for (let k = 0; k < cols; k++) {
          const [bump, h] = profile[k];
          const lat = side * (this.t.barrierOffset - bump);
          pos.push(s.x + s.rx * lat, s.y + lat * s.bank + h - 0.02, s.z + s.rz * lat);
          uv.push(d / 1.6, k / (cols - 1));
          // Galvanised steel with occasional rust / dirt tone per station
          const rust = Math.max(0, Math.sin(d * 0.137 + side * 2.1) * Math.sin(d * 0.041 + 0.7)) * 0.55;
          const g = 0.62 - rust * 0.18;
          col.push(g + rust * 0.14, g - rust * 0.02, g - rust * 0.12);
        }
        if (i < N) {
          for (let k = 0; k < cols - 1; k++) {
            const a = base + i * cols + k;
            const b = a + cols;
            idx.push(a, b, a + 1, a + 1, b, b + 1);
          }
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const railMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.44, metalness: 0.55, side: THREE.DoubleSide });
    const rail = new THREE.Mesh(geo, railMat);
    rail.name = 'armcoRail';
    rail.castShadow = true;
    this.group.add(rail);
    this.disposables.push(geo, railMat);

    // Posts: every ~2 m on both sides, planted in the ground just behind the rail
    const step = Math.max(1, Math.round(2.0 / this.t.spacing));
    const posts: InstItem[] = [];
    const bolts: InstItem[] = [];
    const postGeo = new THREE.BoxGeometry(0.12, 0.92, 0.14);
    const boltGeo = new THREE.BoxGeometry(0.035, 0.05, 0.06);
    for (const side of [-1, 1]) {
      for (let i = 0; i < N; i += step) {
        const s = this.sampleAt(i);
        const lat = side * (this.t.barrierOffset + 0.12);
        const x = s.x + s.rx * lat;
        const z = s.z + s.rz * lat;
        const y = s.y + lat * s.bank;
        const q = facingQuat(s.tx, s.tz);
        posts.push({ x, y: y + 0.35, z, q });
        // Two rail bolts on the track face at each post
        for (const bh of [0.575, 0.72]) {
          const bl = side * (this.t.barrierOffset - 0.085);
          bolts.push({ x: s.x + s.rx * bl, y: y + bh, z: s.z + s.rz * bl, q });
        }
      }
    }
    this.addInst(postGeo, new THREE.MeshStandardMaterial({ color: 0x6f7478, roughness: 0.55, metalness: 0.55 }), posts, 'armcoPosts', true);
    this.addInst(boltGeo, new THREE.MeshStandardMaterial({ color: 0x9aa0a4, roughness: 0.4, metalness: 0.7 }), bolts, 'armcoBolts', false, this.detailGroup);
    this.counts.armcoPosts = posts.length;
  }

  /** Concrete retaining wall with panel joints and stains, on the cliff side above the coast highway. */
  private buildRetainingWall(): void {
    const N = this.t.sampleCount;
    const latMag = this.t.barrierOffset + 12.8;
    const H = 1.7;
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    let vbase = 0;
    let runStart = -1;
    const flush = (from: number, to: number): void => {
      if (to - from < 2) return;
      for (let i = from; i <= to; i++) {
        const s = this.sampleAt(i % N);
        const lat = -latMag;
        const x = s.x + s.rx * lat;
        const z = s.z + s.rz * lat;
        const y = s.y - 0.35;
        const d = s.dist + (i === N ? this.t.length : 0);
        // Front face (toward the road)
        pos.push(x, y - 0.4, z, x, y + H, z);
        uv.push(d / 3.0, 0, d / 3.0, 1);
        if (i < to) {
          const a = vbase + (i - from) * 2;
          idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
        }
      }
      // Top coping: a thin strip from the wall face back 0.35 m
      const topBase = pos.length / 3;
      for (let i = from; i <= to; i++) {
        const s = this.sampleAt(i % N);
        const d = s.dist + (i === N ? this.t.length : 0);
        const l1 = -latMag;
        const l2 = -(latMag + 0.35);
        const y = s.y - 0.35 + H;
        pos.push(s.x + s.rx * l1, y, s.z + s.rz * l1, s.x + s.rx * l2, y + 0.04, s.z + s.rz * l2);
        uv.push(d / 3.0, 0.94, d / 3.0, 1);
        if (i < to) {
          const a = topBase + (i - from) * 2;
          idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
        }
      }
      vbase = pos.length / 3;
    };
    const bridges = this.t.bridges;
    for (let i = 0; i <= N; i++) {
      const frac = (i % N) / N;
      let inside = false;
      if (bridges) {
        for (const [a, b] of bridges) if (frac >= a - 0.01 && frac <= b + 0.01) inside = true;
      }
      const ok = !inside;
      if (ok && runStart < 0) runStart = i;
      if ((!ok || i === N) && runStart >= 0) {
        flush(runStart, i - 1);
        runStart = -1;
      }
    }
    if (pos.length === 0) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ map: this.tex('concreteWall', () => makeConcretePanelTexture(37)), roughness: 0.92, metalness: 0, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'retainingWall';
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    this.group.add(mesh);
    this.disposables.push(geo, mat);
  }

  /** Catch fencing around the start straight: posts, upright mesh panels and a leaning top section. */
  private buildCatchFence(): void {
    const sp = this.t.spacing;
    const g = this.t.gridSample;
    const from = g - Math.round(75 / sp);
    const to = g + Math.round(105 / sp);
    const side = 1;
    const lat = side * (this.t.barrierOffset + 0.5);
    const H0 = 0.86;
    const H1 = 3.5;
    const H2 = 4.6;
    const lean = 0.9;
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    for (let i = from; i <= to; i++) {
      const s = this.sampleAt(i);
      const d = s.dist;
      const x = s.x + s.rx * lat;
      const z = s.z + s.rz * lat;
      const y = s.y + lat * s.bank;
      const xl = s.x + s.rx * (lat - side * lean);
      const zl = s.z + s.rz * (lat - side * lean);
      pos.push(x, y + H0, z, x, y + H1, z, xl, y + H2, zl);
      uv.push(d / 1.15, 0, d / 1.15, 2.1, d / 1.15, 3.0);
      if (i < to) {
        const a = (i - from) * 3;
        // Upright panel
        idx.push(a, a + 3, a + 1, a + 1, a + 3, a + 4);
        // Leaning top
        idx.push(a + 1, a + 4, a + 2, a + 2, a + 4, a + 5);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const chain = this.tex('chain', () => makeChainLinkTexture(91));
    const mat = new THREE.MeshStandardMaterial({
      map: chain,
      alphaMap: chain,
      transparent: false,
      alphaTest: 0.22,
      side: THREE.DoubleSide,
      roughness: 0.72,
      metalness: 0.22,
      color: 0xe6eaee,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'catchFence';
    mesh.castShadow = false;
    this.detailGroup.add(mesh);
    this.disposables.push(geo, mat);

    // Posts every ~2.9 m, with a leaning arm to the top wire
    const postStep = Math.max(1, Math.round(2.9 / sp));
    const postParts: Part[] = [];
    const post = new THREE.BoxGeometry(0.09, H1 - H0 + 0.2, 0.09);
    const arm = new THREE.BoxGeometry(0.07, 1.35, 0.07);
    for (let i = from; i <= to; i += postStep) {
      const s = this.sampleAt(i);
      const x = s.x + s.rx * lat;
      const z = s.z + s.rz * lat;
      const y = s.y + lat * s.bank;
      const yaw = Math.atan2(s.tx, s.tz);
      postParts.push(placed(post, x, y + (H0 + H1) / 2, z, yaw));
      const xm = s.x + s.rx * (lat - side * lean * 0.5);
      const zm = s.z + s.rz * (lat - side * lean * 0.5);
      // Leaning arm: tilt in the plane across the track
      const q = basisQuat(s.rx * side, s.rz * side);
      q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -0.62));
      postParts.push(placedQ(arm, xm, y + H1 + 0.5, zm, q));
      this.counts.fencePanels++;
    }
    post.dispose();
    arm.dispose();
    const metal = new THREE.MeshStandardMaterial({ color: 0x8a9096, roughness: 0.5, metalness: 0.55 });
    this.addMesh(postParts, metal, 'catchFencePosts', this.detailGroup);
  }

  /** Start-line gantry: lattice towers, truss beam, light pods and a readable banner. */
  private buildCoastGantry(): void {
    const s = this.sampleAt(0);
    const ex = s.rx;
    const ez = s.rz;
    const ax = s.tx;
    const az = s.tz;
    const P = (lx: number, ly: number, lz: number): [number, number, number] => [s.x + ex * lx + ax * lz, s.y + ly, s.z + ez * lx + az * lz];
    const q = basisQuat(ex, ez);
    const span = this.t.barrierOffset + 1.0;
    const H = 6.2;
    const steel: Part[] = [];
    const box = new THREE.BoxGeometry(1, 1, 1);
    const put = (lx: number, ly: number, lz: number, sx: number, sy: number, sz: number): void => {
      const [wx, wy, wz] = P(lx, ly, lz);
      steel.push(placedQ(box, wx, wy, wz, q, sx, sy, sz));
    };
    // Two lattice towers (4 chords + horizontal and diagonal bracing) each side
    const towerW = 0.62;
    for (const side of [-1, 1]) {
      const tx = side * span;
      for (const dx of [-towerW / 2, towerW / 2]) {
        for (const dz of [-towerW / 2, towerW / 2]) {
          put(tx + dx, H / 2, dz, 0.12, H, 0.12);
        }
      }
      for (let y = 0.8; y < H; y += 1.1) {
        put(tx, y, -towerW / 2, towerW, 0.09, 0.09);
        put(tx, y, towerW / 2, towerW, 0.09, 0.09);
        put(tx - towerW / 2, y, 0, 0.09, 0.09, towerW);
        put(tx + towerW / 2, y, 0, 0.09, 0.09, towerW);
      }
      // Concrete footing
      const [fx, fy, fz] = P(tx, 0.2, 0);
      const foot = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.5, 1.3), new THREE.MeshStandardMaterial({ color: 0x8f8d86, roughness: 0.95 }));
      foot.position.set(fx, fy, fz);
      foot.rotation.y = Math.atan2(-ez, ex);
      foot.castShadow = true;
      this.group.add(foot);
      this.disposables.push(foot.geometry, foot.material as THREE.Material);
    }
    // Truss beam: top and bottom chords, vertical posts and zig-zag diagonals
    const beamY = H - 0.55;
    const halfW = span + towerW / 2;
    for (const dz of [-towerW / 2, towerW / 2]) {
      put(0, beamY + 0.5, dz, halfW * 2, 0.14, 0.14);
      put(0, beamY - 0.5, dz, halfW * 2, 0.14, 0.14);
    }
    for (let x = -halfW + 0.6; x <= halfW - 0.6; x += 1.5) {
      for (const dz of [-towerW / 2, towerW / 2]) {
        put(x, beamY, dz, 0.1, 1.0, 0.1);
        const diag = new THREE.Matrix4().compose(
          new THREE.Vector3(...P(x + 0.75, beamY, dz)),
          q,
          new THREE.Vector3(1.75, 0.09, 0.09),
        );
        const tilt = new THREE.Matrix4().makeRotationZ(0.52 * ((Math.round((x + halfW) / 1.5) % 2) === 0 ? 1 : -1));
        _m.copy(diag).multiply(tilt);
        steel.push({ geo: box.clone(), matrix: _m.clone() });
      }
      put(x, beamY, 0, 0.1, 0.09, towerW);
    }
    box.dispose();
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x2a2f35, roughness: 0.5, metalness: 0.6 });
    this.addMesh(steel, steelMat, 'gantrySteel');

    // Banner with the circuit name on both faces
    const bannerTex = textTexture(this.t.name.toUpperCase(), '#0b0e13', '#f2f5f8', 1024, 112, false);
    bannerTex.wrapS = THREE.ClampToEdgeWrapping;
    bannerTex.wrapT = THREE.ClampToEdgeWrapping;
    const bannerMat = new THREE.MeshStandardMaterial({ map: bannerTex, roughness: 0.6, emissive: 0x111111, emissiveIntensity: 0.2 });
    const bannerGeo = new THREE.PlaneGeometry(span * 2 * 0.86, 0.72);
      const [bx, by, bz] = P(0, beamY, 0);
    void bx;
    void by;
    void bz;
    for (const dir of [-1, 1]) {
      const b = new THREE.Mesh(bannerGeo, bannerMat);
      b.position.set(bx + ax * dir * (towerW / 2 + 0.1), by, bz + az * dir * (towerW / 2 + 0.1));
      b.quaternion.copy(facingQuat(ax * dir, az * dir));
      this.group.add(b);
    }
    // Start light pods: five dark housings with red lamps hanging under the beam
    const podMat = new THREE.MeshStandardMaterial({ color: 0x14171a, roughness: 0.6, metalness: 0.3 });
    const lampMat = new THREE.MeshStandardMaterial({ color: 0x400000, emissive: 0xd21414, emissiveIntensity: 1.4, roughness: 0.3 });
    const podGeo = new THREE.BoxGeometry(0.72, 0.5, 0.34);
    const lampGeo = new THREE.CylinderGeometry(0.13, 0.13, 0.06, 12);
    lampGeo.rotateX(Math.PI / 2);
    const podParts: Part[] = [];
    const lampParts: Part[] = [];
    for (let k = 0; k < 5; k++) {
      const lx = (k - 2) * 0.9;
      const [px, py, pz] = P(lx, beamY - 2.05, 0);
      for (const dir of [-1, 1]) {
        const fq = facingQuat(ex * dir, ez * dir);
        const ox = ex * dir * 0.2;
        const oz = ez * dir * 0.2;
        podParts.push(placedQ(podGeo, px + ox, py, pz + oz, fq));
        lampParts.push(placedQ(lampGeo, px + ox * 1.12, py + 0.05, pz + oz * 1.12, fq));
      }
      // Hanger rod from the beam down to the pod
      const rod = new THREE.BoxGeometry(0.06, 1.4, 0.06);
      const [rx, ry, rz] = P(lx, beamY - 1.0, 0);
      podParts.push(placedQ(rod, rx, ry, rz, q));
    }
    this.addMesh(podParts, podMat, 'gantryPods');
    this.addMesh(lampParts, lampMat, 'gantryLamps');
    this.disposables.push(podGeo, lampGeo, podMat, lampMat);
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.texCache.clear();
  }
}
