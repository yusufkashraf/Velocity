import * as THREE from 'three';
import type { Track } from '../tracks/Track';
import type { RacingLine } from '../systems/RacingLine';
import type { WeatherState } from '../systems/Weather';
import type { GraphicsDef } from '../systems/Graphics';

/**
 * Road that reacts to laps and weather:
 *  - rubbered-in racing line: a dark ribbon on the racing line whose opacity grows with the laps
 *    driven on that circuit by that car class. Stored in localStorage (`velocity.rubber.v1`).
 *  - puddles: a pooled set of flat reflective patches on the road that appear while it rains and
 *    dry out over about a minute after the rain stops.
 *  - snow / slush edges: two pale ribbons on the kerb edge and run-off that fade in with snowfall.
 *  - tyre spray: a small particle pool thrown up behind the rear wheels in the wet.
 *  - wet sheen: the road material gloss is handled by Track.setWetness + setReflections().
 *
 * Everything here is pooled (fixed buffers), so nothing is allocated per frame.
 */

const RUBBER_KEY = 'velocity.rubber.v1';
const PUDDLE_MAX = 36;
const SPRAY_MAX = 260;

interface Puddle {
  x: number;
  y: number;
  z: number;
  yaw: number;
  sx: number;
  sz: number;
}

const _f = new THREE.Vector3();
const _r = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

function loadRubber(): Record<string, Record<string, number>> {
  try {
    const raw = localStorage.getItem(RUBBER_KEY);
    if (!raw) return {};
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? (v as Record<string, Record<string, number>>) : {};
  } catch {
    return {};
  }
}

function saveRubber(data: Record<string, Record<string, number>>): void {
  try {
    localStorage.setItem(RUBBER_KEY, JSON.stringify(data));
  } catch {
    // Storage unavailable: rubber still shows for this session
  }
}

export class RoadFx {
  readonly group = new THREE.Group();
  private track: Track | null = null;
  private rubber: THREE.Mesh | null = null;
  private rubberMat: THREE.MeshBasicMaterial | null = null;
  private rubberLevel = 0;
  private rubberLaps = 0;
  private rubberKey = '';
  private rubberClass = '';

  private puddles: THREE.InstancedMesh | null = null;
  private puddleMat: THREE.MeshStandardMaterial | null = null;
  private puddleList: Puddle[] = [];
  private puddleLevel = 0;
  private puddleShown = -1;
  private puddleCap = 1;

  private snowMats: THREE.MeshStandardMaterial[] = [];
  private snowAmount = -1;

  private sprayGeo: THREE.BufferGeometry | null = null;
  private sprayMesh: THREE.Points | null = null;
  private sprayMat: THREE.PointsMaterial | null = null;
  private sprayPos = new Float32Array(SPRAY_MAX * 3);
  private sprayVel = new Float32Array(SPRAY_MAX * 3);
  private sprayLife = new Float32Array(SPRAY_MAX);
  private sprayNext = 0;
  private sprayAcc = 0;
  private sprayQuality = 1;
  private sprayCount = 0;

  private reflections = true;
  private disposables: Array<{ dispose(): void }> = [];

  constructor() {
    this.group.name = 'roadfx';
    // ---- Spray pool ----
    this.sprayGeo = new THREE.BufferGeometry();
    this.sprayGeo.setAttribute('position', new THREE.BufferAttribute(this.sprayPos, 3));
    this.sprayGeo.setDrawRange(0, 0);
    const c = document.createElement('canvas');
    c.width = 16;
    c.height = 16;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(8, 8, 0, 8, 8, 8);
    g.addColorStop(0, 'rgba(255,255,255,0.9)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.45)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 16, 16);
    const tex = new THREE.CanvasTexture(c);
    this.sprayMat = new THREE.PointsMaterial({
      color: 0xe4eef6,
      size: 0.42,
      map: tex,
      transparent: true,
      opacity: 0.4,
      depthWrite: false,
      sizeAttenuation: true,
      fog: true,
    });
    this.sprayMesh = new THREE.Points(this.sprayGeo, this.sprayMat);
    this.sprayMesh.frustumCulled = false;
    this.sprayMesh.visible = false;
    this.sprayMesh.renderOrder = 5;
    this.group.add(this.sprayMesh);
    this.disposables.push(this.sprayGeo, this.sprayMat, tex);
  }

  // ------------------------------------------------------------------------------------------
  // Rubbered racing line
  // ------------------------------------------------------------------------------------------

  /** Total laps on record for a circuit / car class, and the 0..1 rubber level. */
  static rubberInfo(trackId: string, carClass: string): { laps: number; level: number } {
    const data = loadRubber();
    const laps = Math.max(0, Math.floor(Number(data?.[trackId]?.[carClass] ?? 0)));
    return { laps, level: this.levelForLaps(laps) };
  }

  /** Rubber grows quickly over the first laps, then levels off (25 laps = fully dark). */
  static levelForLaps(laps: number): number {
    return Math.max(0, Math.min(1, Math.pow(Math.max(0, laps) / 25, 0.62)));
  }

  /** Count one completed lap and save it (per circuit, per car class). */
  static addLap(trackId: string, carClass: string): { laps: number; level: number } {
    const data = loadRubber();
    if (!data[trackId]) data[trackId] = {};
    const laps = Math.max(0, Math.floor(Number(data[trackId][carClass] ?? 0))) + 1;
    data[trackId][carClass] = laps;
    saveRubber(data);
    return { laps, level: this.levelForLaps(laps) };
  }

  /** Rubber level of the active circuit / car class, and the stored lap count. */
  get rubberState(): { level: number; laps: number; track: string; carClass: string } {
    return { level: this.rubberLevel, laps: this.rubberLaps, track: this.rubberKey, carClass: this.rubberClass };
  }

  setRubber(trackId: string, carClass: string): void {
    const info = RoadFx.rubberInfo(trackId, carClass);
    this.rubberKey = trackId;
    this.rubberClass = carClass;
    this.rubberLaps = info.laps;
    this.rubberLevel = info.level;
    this.applyRubber();
  }

  private applyRubber(): void {
    if (!this.rubberMat || !this.rubber) return;
    // Dark, matte band on the racing line; opacity follows the rubber level
    this.rubberMat.opacity = this.rubberLevel * 0.46;
    this.rubber.visible = this.rubberLevel > 0.01;
  }

  private buildRubber(track: Track, line: RacingLine): void {
    this.disposeRubber();
    const N = track.samples.length;
    const pos = new Float32Array(N * 2 * 3);
    const idx: number[] = [];
    for (let i = 0; i < N; i++) {
      const s = track.samples[i];
      const lim = Math.max(0.4, (line.limit?.[i] ?? track.halfWidth - 0.4) - 0.2);
      const off = Math.max(-lim, Math.min(lim, line.offsets[i]));
      const half = 1.15;
      const a = Math.max(-lim, off - half);
      const b = Math.min(lim, off + half);
      const y = s.y + 0.024 + off * s.bank;
      pos[i * 6] = s.x + s.rx * a;
      pos[i * 6 + 1] = y + a * s.bank;
      pos[i * 6 + 2] = s.z + s.rz * a;
      pos[i * 6 + 3] = s.x + s.rx * b;
      pos[i * 6 + 4] = y + b * s.bank;
      pos[i * 6 + 5] = s.z + s.rz * b;
      const j = (i + 1) % N;
      idx.push(i * 2, j * 2, i * 2 + 1, i * 2 + 1, j * 2, j * 2 + 1);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setIndex(idx);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x07080a,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      fog: true,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 2;
    mesh.frustumCulled = false;
    mesh.visible = false;
    this.group.add(mesh);
    this.rubber = mesh;
    this.rubberMat = mat;
    this.disposables.push(geo, mat);
    this.applyRubber();
  }

  private disposeRubber(): void {
    if (this.rubber) {
      this.group.remove(this.rubber);
      this.rubber.geometry.dispose();
      (this.rubber.material as THREE.Material).dispose();
      this.rubber = null;
      this.rubberMat = null;
    }
  }

  // ------------------------------------------------------------------------------------------
  // Track bound pieces: puddles, snow edges
  // ------------------------------------------------------------------------------------------

  setTrack(track: Track | null, line: RacingLine | null): void {
    // Drop the old track's meshes
    if (this.puddles) {
      this.group.remove(this.puddles);
      this.puddles.dispose();
      this.puddles = null;
      this.puddleMat?.dispose();
      this.puddleMat = null;
    }
    for (const m of this.snowMats) {
      // geometry is disposed with the snow meshes below
      m.dispose();
    }
    for (const c of [...this.group.children]) {
      if (c.userData.roadfxTrack) {
        this.group.remove(c);
        (c as THREE.Mesh).geometry?.dispose();
      }
    }
    this.snowMats = [];
    this.track = track;
    this.puddleLevel = 0;
    this.puddleShown = -1;
    if (!track) {
      this.disposeRubber();
      this.rubberKey = '';
      this.rubberLevel = 0;
      this.rubberLaps = 0;
      return;
    }
    // ---- Puddles ----
    const puddles: Puddle[] = [];
    let seed = (track.id.length * 7919 + track.sampleCount * 13) >>> 0;
    const rnd = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const N = track.samples.length;
    for (let k = 0; k < PUDDLE_MAX; k++) {
      // Spread the puddles over the whole lap, on the racing surface near the kerbs and middle
      const i = Math.floor(((k + rnd() * 0.8) / PUDDLE_MAX) * N) % N;
      const s = track.samples[i];
      const lat = (rnd() * 2 - 1) * Math.max(0.5, track.halfWidth - 1.6);
      const sx = 1.6 + rnd() * 2.6;
      const sz = 1.0 + rnd() * 1.8;
      puddles.push({ x: s.x + s.rx * lat, y: s.y + lat * s.bank + 0.028, z: s.z + s.rz * lat, yaw: Math.atan2(s.tx, s.tz), sx, sz });
    }
    this.puddleList = puddles;
    const pGeo = new THREE.CircleGeometry(1, 14);
    pGeo.rotateX(-Math.PI / 2);
    const pMat = new THREE.MeshStandardMaterial({
      color: 0x27303a,
      roughness: 0.04,
      metalness: 0.15,
      envMapIntensity: 1.9,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    const inst = new THREE.InstancedMesh(pGeo, pMat, PUDDLE_MAX);
    inst.frustumCulled = false;
    inst.renderOrder = 2;
    inst.count = 0;
    inst.visible = false;
    this.puddles = inst;
    this.puddleMat = pMat;
    this.group.add(inst);
    this.disposables.push(pGeo, pMat);

    // ---- Snow / slush edges: a pale strip on each kerb edge / start of the run-off ----
    for (const side of [-1, 1]) {
      const a = side > 0 ? track.halfWidth + track.kerbWidth - 0.15 : -(track.halfWidth + track.kerbWidth + 1.1);
      const b = side > 0 ? track.halfWidth + track.kerbWidth + 1.1 : -(track.halfWidth + track.kerbWidth - 0.15);
      const pos = new Float32Array(N * 2 * 3);
      const idx: number[] = [];
      for (let i = 0; i < N; i++) {
        const s = track.samples[i];
        const yA = s.y + 0.016 + a * s.bank;
        const yB = s.y + 0.016 + b * s.bank;
        pos[i * 6] = s.x + s.rx * a;
        pos[i * 6 + 1] = yA;
        pos[i * 6 + 2] = s.z + s.rz * a;
        pos[i * 6 + 3] = s.x + s.rx * b;
        pos[i * 6 + 4] = yB;
        pos[i * 6 + 5] = s.z + s.rz * b;
        const j = (i + 1) % N;
        idx.push(i * 2, j * 2, i * 2 + 1, i * 2 + 1, j * 2, j * 2 + 1);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setIndex(idx);
      const mat = new THREE.MeshStandardMaterial({
        color: 0xe8eef4,
        roughness: 0.82,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = 2;
      mesh.frustumCulled = false;
      mesh.visible = false;
      mesh.userData.roadfxTrack = true;
      this.group.add(mesh);
      this.snowMats.push(mat);
      this.disposables.push(geo, mat);
    }
    this.snowAmount = -1;
    this.rubberLevel = 0;
    this.rubberLaps = 0;
    this.disposeRubber();
    if (line) this.buildRubber(track, line);
  }

  /** Build the rubber ribbon once the racing line exists (it is built lazily for races). */
  ensureRubber(line: RacingLine | null): void {
    if (!this.track || !line || this.rubber) return;
    this.buildRubber(this.track, line);
  }

  setPreset(g: GraphicsDef): void {
    this.puddleCap = g.puddles;
    this.sprayQuality = g.particles;
    this.reflections = g.reflections;
    this.puddleShown = -1;
  }

  // ------------------------------------------------------------------------------------------
  // Per-frame update
  // ------------------------------------------------------------------------------------------

  update(
    dt: number,
    wx: WeatherState,
    carPos: THREE.Vector3,
    carQuat: THREE.Quaternion,
    speed: number,
    carWidth: number,
    onAsphalt: boolean,
  ): void {
    const step = Math.min(0.05, dt);
    // ---- Puddles: fill during rain, dry out slowly after ----
    const raining = wx.rain > 0.05 || wx.wetness > 0.35;
    if (raining) this.puddleLevel = Math.min(1, this.puddleLevel + step * (0.05 + wx.rain * 0.3));
    else this.puddleLevel = Math.max(0, this.puddleLevel - step * 0.014);
    if (this.puddles && this.puddleMat) {
      const fraction = Math.min(1, this.puddleCap * this.puddleLevel);
      const count = fraction <= 0.01 ? 0 : Math.max(1, Math.round(fraction * PUDDLE_MAX));
      if (count !== this.puddleShown) {
        this.puddleShown = count;
        for (let i = 0; i < count; i++) {
          const p = this.puddleList[i];
          _p.set(p.x, p.y, p.z);
          _q.setFromAxisAngle(_up, p.yaw);
          const grow = 0.45 + 0.55 * this.puddleLevel;
          _s.set(p.sx * grow, 1, p.sz * grow);
          _m.compose(_p, _q, _s);
          this.puddles.setMatrixAt(i, _m);
        }
        this.puddles.count = count;
        this.puddles.instanceMatrix.needsUpdate = true;
        this.puddles.visible = count > 0;
      }
      this.puddleMat.opacity = Math.min(0.72, 0.18 + 0.6 * this.puddleLevel);
      this.puddleMat.envMapIntensity = this.reflections ? 1.9 : 0.5;
      this.puddleMat.roughness = this.reflections ? 0.04 : 0.22;
    }
    // ---- Snow edges ----
    const snowAmt = Math.max(0, Math.min(1, wx.snow * 1.25));
    if (Math.abs(snowAmt - this.snowAmount) > 0.01) {
      this.snowAmount = snowAmt;
      for (const m of this.snowMats) {
        m.opacity = snowAmt * 0.88;
      }
      for (const c of this.group.children) {
        if (c.userData.roadfxTrack) c.visible = snowAmt > 0.02;
      }
    }
    // ---- Tyre spray in the wet ----
    if (!this.sprayMesh || !this.sprayGeo || !this.sprayMat) return;
    const maxN = Math.max(0, Math.floor(SPRAY_MAX * this.sprayQuality));
    const wet = Math.max(0, Math.min(1, (wx.wetness - 0.2) / 0.6));
    const emitting = onAsphalt && speed > 9 && wet > 0.02 && this.sprayQuality > 0.1;
    this.sprayAcc += step * (emitting ? (speed - 8) * wet * 26 : 0);
    let emit = Math.floor(this.sprayAcc);
    if (emit > 10) emit = 10;
    this.sprayAcc -= emit;
    if (emitting && maxN > 0 && emit > 0) {
      _f.set(0, 0, -1).applyQuaternion(carQuat);
      _r.set(1, 0, 0).applyQuaternion(carQuat);
      for (let k = 0; k < emit; k++) {
        const side = k % 2 === 0 ? 1 : -1;
        const i = this.sprayNext;
        this.sprayNext = (this.sprayNext + 1) % maxN;
        const o = i * 3;
        _p.copy(carPos).addScaledVector(_f, -1.45 - Math.random() * 0.4).addScaledVector(_r, side * (carWidth * 0.42 + Math.random() * 0.12));
        this.sprayPos[o] = _p.x;
        this.sprayPos[o + 1] = _p.y + 0.14 + Math.random() * 0.1;
        this.sprayPos[o + 2] = _p.z;
        const back = 1.5 + Math.random() * 2.5;
        this.sprayVel[o] = -_f.x * back + (Math.random() - 0.5) * 1.2;
        this.sprayVel[o + 1] = 0.7 + Math.random() * 1.4;
        this.sprayVel[o + 2] = -_f.z * back + (Math.random() - 0.5) * 1.2;
        this.sprayLife[i] = 0.45 + Math.random() * 0.35;
      }
    }
    let live = 0;
    for (let i = 0; i < maxN; i++) {
      if (this.sprayLife[i] <= 0) continue;
      this.sprayLife[i] -= step;
      if (this.sprayLife[i] <= 0) continue;
      const o = i * 3;
      this.sprayVel[o + 1] -= 3.4 * step;
      this.sprayPos[o] += this.sprayVel[o] * step;
      this.sprayPos[o + 1] += this.sprayVel[o + 1] * step;
      this.sprayPos[o + 2] += this.sprayVel[o + 2] * step;
      if (this.sprayPos[o + 1] < carPos.y - 2.2) this.sprayLife[i] = 0;
      else live++;
    }
    this.sprayCount = live;
    this.sprayMat.opacity = 0.42 * (0.5 + 0.5 * wet);
    this.sprayGeo.setDrawRange(0, maxN);
    this.sprayMesh.visible = live > 0;
    if (live > 0) (this.sprayGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }

  /** Spawn one burst of spray at a point (wheel on a wet track), for the tests. */
  stats() {
    return {
      rubber: { level: +this.rubberLevel.toFixed(3), laps: this.rubberLaps, track: this.rubberKey, carClass: this.rubberClass },
      puddles: { level: +this.puddleLevel.toFixed(3), shown: this.puddleShown, cap: this.puddleCap },
      snow: { amount: +Math.max(0, this.snowAmount).toFixed(2), edges: this.snowMats.length },
      spray: { live: this.sprayCount, max: Math.floor(SPRAY_MAX * this.sprayQuality) },
      wet: { reflections: this.reflections },
    };
  }

  dispose(): void {
    this.disposeRubber();
    for (const c of [...this.group.children]) {
      this.group.remove(c);
      (c as THREE.Mesh).geometry?.dispose();
    }
    for (const d of this.disposables) d.dispose();
    this.disposables = [];
    if (this.puddleMat) this.puddleMat.dispose();
  }
}
