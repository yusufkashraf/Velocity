import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d';
import type { CenterSample } from './centerline';

/**
 * Trackside detail that reads as a real circuit:
 *  - braking boards ("100", "50") before the corners, distance markers along the start straight
 *  - marshal posts with a yellow flag
 *  - tyre walls on the outside of tight corners
 *  - gravel traps on the outside of corners: a trimesh collider with its own low-grip, high-drag
 *    surface, so running wide is slow and costs time
 *  - grandstands with a simple seated crowd near the start line
 *  - readable sponsor boards at the start line (all names invented)
 *
 * Geometry is merged per material, so the whole kit costs a small, fixed number of draw calls.
 */

export interface TracksideTrack {
  id: string;
  theme: string;
  halfWidth: number;
  kerbWidth: number;
  barrierOffset: number;
  barrierHeight: number;
  sampleCount: number;
  spacing: number;
  gridSample: number;
  samples: CenterSample[];
  offSurface: string;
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

function placed(geo: THREE.BufferGeometry, x: number, y: number, z: number, yaw: number, pitch = 0, sx = 1, sy = 1, sz = 1): Part {
  _e.set(pitch, yaw, 0, 'YXZ');
  _q.setFromEuler(_e);
  _v.set(x, y, z);
  _s.set(sx, sy, sz);
  _m.compose(_v, _q, _s);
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

function textTexture(text: string, bg: string, fg: string, w = 256, h = 128, border = true): THREE.CanvasTexture {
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
  const size = Math.floor(h * (text.length > 8 ? 0.4 : 0.62));
  ctx.font = `900 ${size}px Impact, "Arial Black", sans-serif`;
  ctx.fillText(text, w / 2, h / 2 + size * 0.04);
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

function crowdTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#3c4248';
  ctx.fillRect(0, 0, 256, 64);
  let seed = 0xc0ffee;
  const rnd = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const cols = ['#c9463d', '#3d6fc9', '#e0b53d', '#4dc96b', '#e8e4dc', '#b05fd1', '#e2793a'];
  for (let row = 0; row < 4; row++) {
    for (let i = 0; i < 26; i++) {
      if (rnd() < 0.16) continue;
      ctx.fillStyle = cols[Math.floor(rnd() * cols.length)];
      ctx.beginPath();
      ctx.arc(4 + i * 9.7 + rnd() * 2, 11 + row * 15 + rnd() * 2, 3.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#e3b795';
      ctx.beginPath();
      ctx.arc(4 + i * 9.7 + rnd() * 2, 9.5 + row * 15, 2.0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.needsUpdate = true;
  return t;
}

export const SPONSOR_NAMES: Array<{ name: string; bg: string; fg: string }> = [
  { name: 'NORTHWIND', bg: '#e8e6df', fg: '#17324d' },
  { name: 'VECTRA OIL', bg: '#0e1b2a', fg: '#f2c230' },
  { name: 'BLUEFIN AERO', bg: '#0f5c8c', fg: '#eef6fb' },
  { name: 'MONTARA', bg: '#8c1c1c', fg: '#f6e7c8' },
  { name: 'HERON FUEL', bg: '#f2efe6', fg: '#1f6b3a' },
  { name: 'SOLIS TYRES', bg: '#1a1a1a', fg: '#e4782b' },
];

const CORNER_BOARD_K = 0.008;
const CORNER_GRAVEL_K = 0.011;
const CORNER_TYRE_K = 0.014;
const TYRE_MAX = 330;

export class TracksideDetail {
  readonly group = new THREE.Group();
  readonly corners: Corner[] = [];
  readonly gravelRanges: Array<{ from: number; len: number; side: number }> = [];
  private readonly disposables: Array<{ dispose(): void }> = [];
  private readonly texCache = new Map<string, THREE.CanvasTexture>();
  private counts = {
    brakingBoards: 0,
    distanceMarkers: 0,
    sponsorBoards: 0,
    marshalPosts: 0,
    tyreWalls: 0,
    tyreInstances: 0,
    grandstands: 0,
    gravelTraps: 0,
    draws: 0,
  };

  constructor(
    private readonly t: TracksideTrack,
    private readonly world: RAPIER.World,
    private readonly onBody: (body: RAPIER.RigidBody) => void,
    private readonly registerSurface: (handle: number, id: string) => void,
  ) {
    this.group.name = 'trackside';
  }

  stats() {
    return { ...this.counts, groupChildren: this.group.children.length };
  }

  build(): void {
    this.findCorners();
    this.buildGravel();
    this.buildTyres();
    this.buildBoards();
    this.buildMarshalPosts();
    this.buildGrandstands();
    this.buildSponsors();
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

  private tex(key: string, make: () => THREE.CanvasTexture): THREE.CanvasTexture {
    let t = this.texCache.get(key);
    if (!t) {
      t = make();
      this.texCache.set(key, t);
      this.disposables.push(t);
    }
    return t;
  }

  private addMesh(parts: Part[], mat: THREE.Material, name: string): THREE.Mesh | null {
    if (parts.length === 0) return null;
    const geo = mergeParts(parts);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.frustumCulled = true;
    this.group.add(mesh);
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
      const side = c.k > 0 ? -1 : 1; // outside of the turn (left for a right-hander)
      const from = (((c.from - pad) % N) + N) % N;
      const len = c.len + pad * 2;
      // Skip if it would overlap the previous trap on the same side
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
        // Collider sits 4 cm above the visual run-off so the wheel lands on gravel, not grass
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
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ color: 0xb9a377, roughness: 1, metalness: 0 });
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
    const items: Array<{ x: number; y: number; z: number }> = [];
    const step = Math.max(1, Math.round(1.25 / this.t.spacing));
    const pad = Math.round(2 / this.t.spacing);
    for (const c of this.corners) {
      if (Math.abs(c.k) < CORNER_TYRE_K) continue;
      const side = c.k > 0 ? -1 : 1;
      const lat = side * (this.t.barrierOffset - 0.42);
      let stations = 0;
      for (let n = -pad; n < c.len + pad && items.length < TYRE_MAX; n += step) {
        const s = this.sampleAt(c.from + n);
        const x = s.x + s.rx * lat;
        const z = s.z + s.rz * lat;
        const y = s.y + lat * s.bank;
        for (let h = 0; h < 3; h++) items.push({ x, y: y + 0.13 + h * 0.27, z });
        stations++;
      }
      if (stations > 0) this.counts.tyreWalls++;
    }
    if (items.length === 0) return;
    const geo = new THREE.CylinderGeometry(0.36, 0.36, 0.26, 10);
    const mat = new THREE.MeshStandardMaterial({ color: 0x131415, roughness: 0.95 });
    const mesh = new THREE.InstancedMesh(geo, mat, items.length);
    const dummy = new THREE.Object3D();
    items.forEach((it, i) => {
      dummy.position.set(it.x, it.y, it.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = true;
    mesh.name = 'tyreWalls';
    mesh.frustumCulled = false;
    this.group.add(mesh);
    this.disposables.push(geo, mat, mesh);
    this.counts.tyreInstances = items.length;
  }

  // ------------------------------------------------------------------------------------------
  // Braking boards (100 / 50) and distance markers
  // ------------------------------------------------------------------------------------------

  private boardPlacement(i: number, lat: number, up: number, _w: number, _h: number): { x: number; y: number; z: number; yaw: number } {
    const s = this.sampleAt(i);
    return { x: s.x + s.rx * lat, y: s.y + lat * s.bank + up, z: s.z + s.rz * lat, yaw: Math.atan2(s.tx, s.tz) + Math.PI };
  }

  private addBoards(list: Array<{ x: number; y: number; z: number; yaw: number; w: number; h: number }>, texKey: string, makeTex: () => THREE.CanvasTexture, backParts: Part[], postParts: Part[]): void {
    const mat = new THREE.MeshBasicMaterial({ map: this.tex(texKey, makeTex), fog: true });
    const parts: Part[] = [];
    const plane = new THREE.PlaneGeometry(1, 1);
    const back = new THREE.BoxGeometry(1, 1, 0.07);
    const post = new THREE.BoxGeometry(0.09, 1, 0.09);
    for (const b of list) {
      // Face of the board (slightly in front of its backing board)
      parts.push(placed(plane, b.x - Math.sin(b.yaw) * 0.05, b.y, b.z - Math.cos(b.yaw) * 0.05, b.yaw, 0, b.w, b.h, 1));
      backParts.push(placed(back, b.x, b.y, b.z, b.yaw, 0, b.w + 0.08, b.h + 0.08, 1));
      // Two short legs under the board
      for (const sx of [-0.32, 0.32]) {
        const ox = Math.cos(b.yaw) * sx * b.w;
        const oz = -Math.sin(b.yaw) * sx * b.w;
        postParts.push(placed(post, b.x + ox, b.y - b.h / 2 - 0.32, b.z + oz, b.yaw, 0, 1, 0.7, 1));
      }
    }
    plane.dispose();
    back.dispose();
    post.dispose();
    this.addMesh(parts, mat, 'board_' + texKey);
  }

  private buildBoards(): void {
    const sp = this.t.spacing;
    const backParts: Part[] = [];
    const postParts: Part[] = [];
    const byLabel = new Map<string, Array<{ x: number; y: number; z: number; yaw: number; w: number; h: number }>>();
    const push = (label: string, b: { x: number; y: number; z: number; yaw: number }): void => {
      const arr = byLabel.get(label) ?? [];
      arr.push({ ...b, w: 1.05, h: 0.78 });
      byLabel.set(label, arr);
    };
    // Braking boards 100 m and 50 m before the corner, on top of the barrier on the outside
    const up = this.t.barrierHeight + 0.52;
    for (const c of this.corners) {
      const side = c.k > 0 ? -1 : 1;
      const lat = side * (this.t.barrierOffset + 0.22);
      for (const dist of [100, 50]) {
        const i = c.from - Math.round(dist / sp);
        const b = this.boardPlacement(i, lat, up, 1.05, 0.78);
        push(String(dist), b);
        this.counts.brakingBoards++;
      }
    }
    // Distance markers before the start line (50, 100, 150, 200 m), alternating sides
    const g = this.t.gridSample;
    let k = 0;
    for (const dist of [50, 100, 150, 200]) {
      const i = g - Math.round(dist / sp);
      const side = k++ % 2 === 0 ? 1 : -1;
      const lat = side * (this.t.barrierOffset + 0.22);
      const b = this.boardPlacement(i, lat, up, 0.95, 0.62);
      push('m' + dist, b);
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
      );
    }
    // Backing boards and legs in one shared pair of materials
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
    const poleParts: Part[] = [];
    const flagParts: Part[] = [];
    const box = new THREE.BoxGeometry(1, 1, 1);
    const pole = new THREE.CylinderGeometry(0.05, 0.05, 1, 6);
    const flag = new THREE.PlaneGeometry(0.62, 0.4);
    for (let k = 0; k < count; k++) {
      const i = Math.round(((k + 0.5) / count) * N);
      const side = this.t.theme === 'coast' ? 1 : k % 2 === 0 ? 1 : -1;
      const s = this.sampleAt(i);
      const lat = side * (this.t.barrierOffset + 1.0);
      const x = s.x + s.rx * lat;
      const z = s.z + s.rz * lat;
      const y = s.y + lat * s.bank;
      const yaw = Math.atan2(s.tx, s.tz);
      // Hut behind the barrier (local +x is the "right" side of the track)
      bodyParts.push(placed(box, x, y + 0.95, z, yaw, 0, 1.5, 1.9, 1.3));
      roofParts.push(placed(box, x, y + 1.96, z, yaw, 0, 1.8, 0.12, 1.6));
      // Pole and flag: local offset toward the track a little
      const px = x - s.rx * side * 0.95;
      const pz = z - s.rz * side * 0.95;
      poleParts.push(placed(pole, px, y + 2.9, pz, 0, 0, 1, 3.8, 1));
      flagParts.push(placed(flag, px + s.tx * 0.34, y + 4.45, pz + s.tz * 0.34, yaw + Math.PI / 2));
      this.counts.marshalPosts++;
    }
    box.dispose();
    pole.dispose();
    flag.dispose();
    this.addMesh(bodyParts, new THREE.MeshStandardMaterial({ color: 0xdad7cf, roughness: 0.85 }), 'marshalHuts');
    this.addMesh(roofParts, new THREE.MeshStandardMaterial({ color: 0xc2452c, roughness: 0.7 }), 'marshalRoofs');
    this.addMesh(poleParts, new THREE.MeshStandardMaterial({ color: 0x30343a, roughness: 0.6 }), 'marshalPoles');
    this.addMesh(flagParts, new THREE.MeshBasicMaterial({ color: 0xf2c81f, side: THREE.DoubleSide, fog: true }), 'marshalFlags');
  }

  // ------------------------------------------------------------------------------------------
  // Grandstands near the start line
  // ------------------------------------------------------------------------------------------

  private buildGrandstands(): void {
    const sp = this.t.spacing;
    const concrete: Part[] = [];
    const crowd: Part[] = [];
    const box = new THREE.BoxGeometry(1, 1, 1);
    const plane = new THREE.PlaneGeometry(1, 1);
    const coast = this.t.theme === 'coast';
    const stands: Array<{ at: number; side: number }> = [
      { at: this.t.gridSample - Math.round(16 / sp), side: 1 },
      // On the coastal circuit the land side carries the parallel highway, so both
      // grandstands stand on the shore side of the start straight.
      { at: this.t.gridSample + Math.round(26 / sp), side: coast ? 1 : -1 },
    ];
    const L = 30;
    for (const st of stands) {
      const s = this.sampleAt(st.at);
      const lat = st.side * (this.t.barrierOffset + 6.0);
      const x = s.x + s.rx * lat;
      const z = s.z + s.rz * lat;
      const y = s.y + lat * s.bank - 0.6;
      const yaw = Math.atan2(s.tx, s.tz);
      // Local +x is track-right. Stand block, upper tier, back wall and roof.
      const cx = (lx: number): number => x + Math.cos(yaw) * lx;
      const cz = (lx: number): number => z - Math.sin(yaw) * lx;
      // Note: with yaw aligned to the tangent, local +x points to the track-right vector = (cos yaw, 0, -sin yaw)
      concrete.push(placed(box, cx(0), y + 1.7, cz(0), yaw, 0, 5.6, 3.4, L));
      concrete.push(placed(box, cx(st.side * 2.2), y + 4.4, cz(st.side * 2.2), yaw, 0, 4.6, 2.4, L));
      concrete.push(placed(box, cx(st.side * 0.1), y + 7.4, cz(st.side * 0.1), yaw, 0, 8.4, 0.28, L + 0.6));
      // Roof posts
      for (const oz of [-L / 2 + 1, 0, L / 2 - 1]) {
        for (const lx of [st.side * -0.55, st.side * 4.0]) {
          const px = cx(lx) + s.tx * oz;
          const pz = cz(lx) + s.tz * oz;
          concrete.push(placed(box, px, y + 5.4, pz, yaw, 0, 0.22, 4.0, 0.22));
        }
      }
      // Crowd faces the track: on the front face of the block and on the upper tier
      const yawFace = yaw + st.side * -Math.PI / 2;
      const nx = Math.sin(yawFace);
      const nz = Math.cos(yawFace);
      crowd.push(placed(plane, cx(st.side * -2.86), y + 2.3, cz(st.side * -2.86), yawFace, 0, L - 0.4, 3.2, 1));
      crowd.push(placed(plane, cx(st.side * -0.15), y + 4.9, cz(st.side * -0.15), yawFace, 0, L - 0.4, 2.1, 1));
      void nx;
      void nz;
      this.counts.grandstands++;
    }
    box.dispose();
    plane.dispose();
    this.addMesh(concrete, new THREE.MeshStandardMaterial({ color: 0x9a9b98, roughness: 0.9 }), 'grandstandConcrete');
    const crowdMat = new THREE.MeshBasicMaterial({ map: this.tex('crowd', crowdTexture), fog: true, side: THREE.DoubleSide });
    this.addMesh(crowd, crowdMat, 'grandstandCrowd');
  }

  // ------------------------------------------------------------------------------------------
  // Sponsor boards at the start line (invented names)
  // ------------------------------------------------------------------------------------------

  private buildSponsors(): void {
    const sp = this.t.spacing;
    const g = this.t.gridSample;
    const off = (this.t.id.charCodeAt(0) + this.t.id.length * 3) % SPONSOR_NAMES.length;
    const spots: Array<{ at: number; side: number }> = [
      { at: g + Math.round(12 / sp), side: 1 },
      { at: g + Math.round(22 / sp), side: -1 },
      { at: g - Math.round(8 / sp), side: -1 },
      { at: g - Math.round(18 / sp), side: 1 },
    ];
    const backParts: Part[] = [];
    const postParts: Part[] = [];
    const up = this.t.barrierHeight + 0.62;
    spots.forEach((sp2, k) => {
      const s = this.sampleAt(sp2.at);
      const lat = sp2.side * (this.t.barrierOffset + 0.2);
      const b = this.boardPlacement(sp2.at, lat, up + 0.35, 4.6, 1.05);
      const spn = SPONSOR_NAMES[(off + k) % SPONSOR_NAMES.length];
      this.addBoards(
        [{ ...b, w: 4.6, h: 1.05 }],
        'sp_' + spn.name,
        () => textTexture(spn.name, spn.bg, spn.fg, 512, 128),
        backParts,
        postParts,
      );
      void s;
      this.counts.sponsorBoards++;
    });
    this.addMesh(backParts, new THREE.MeshStandardMaterial({ color: 0x24282d, roughness: 0.8 }), 'sponsorBacks');
    this.addMesh(postParts, new THREE.MeshStandardMaterial({ color: 0x4a4f55, roughness: 0.8 }), 'sponsorPosts');
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.texCache.clear();
  }
}
