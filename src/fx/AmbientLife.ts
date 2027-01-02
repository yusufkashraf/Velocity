import * as THREE from 'three';
import type { CenterSample } from '../tracks/centerline';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { civilianGeometry, civilianWheelGeometry, CIVILIAN_COLOURS, type CivilianKind } from '../vehicles/carBody';

/**
 * Ambient life: cheap, pooled and switchable (user setting + graphics preset).
 *  - birds: a small flock that circles above the track ahead of the car (all circuits)
 *  - boats: four sailing boats drifting on the sea (Coast only)
 *  - waves / foam: soft white rings that breathe at the water's edge (Coast only)
 *  - distant traffic: six cars moving along the highway beside the circuit (Coast only)
 */

export interface AmbientTrack {
  id: string;
  theme: string;
  sampleCount: number;
  spacing: number;
  halfWidth: number;
  barrierOffset: number;
  waterY: number;
  samples: CenterSample[];
  yAt(idx: number, lateral: number): number;
  /** Ground height at a world position (terrain height field). */
  groundYAt?(x: number, z: number): number;
}

const BIRD_N = 16;
const BOAT_N = 4;
const FOAM_N = 22;
const TRAFFIC_N = 6;
const PED_N = 24;

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3(1, 1, 1);
const _up = new THREE.Vector3(0, 1, 0);
const _qe = new THREE.Quaternion();

interface Bird {
  cx: number;
  cy: number;
  cz: number;
  r: number;
  speed: number;
  phase: number;
  height: number;
  yaw: number;
}

interface Foam {
  x: number;
  y: number;
  z: number;
  sx: number;
  sz: number;
  phase: number;
  yaw: number;
}

interface Traffic {
  s: number;
  speed: number;
  lat: number;
  dir: number;
  yaw: number;
}

export class AmbientLife {
  readonly group = new THREE.Group();
  private track: AmbientTrack | null = null;
  private enabled = true;
  private presetOn = true;
  private coast = false;
  private disposables: Array<{ dispose(): void }> = [];

  private birds: Bird[] = [];
  private birdMesh: THREE.InstancedMesh | null = null;
  private flockCentre = new THREE.Vector3();
  private flockT = 0;
  /** Urban pedestrians walking the pavements (outside the barrier, away from the racing line). */
  private peds: Array<{ idx: number; side: number; lat: number; speed: number; dir: number; phase: number }> = [];
  private pedMesh: THREE.InstancedMesh | null = null;
  private urban = false;

  private boats: Array<{ x: number; z: number; yaw: number; speed: number; phase: number; baseYaw: number }> = [];
  private hullMesh: THREE.InstancedMesh | null = null;
  private sailMesh: THREE.InstancedMesh | null = null;

  private foams: Foam[] = [];
  private foamMesh: THREE.InstancedMesh | null = null;
  private foamMat: THREE.MeshBasicMaterial | null = null;

  private traffic: Traffic[] = [];
  private trafficMesh: THREE.InstancedMesh | null = null;
  /** Traffic wheels drawn with their own un-tinted vertex-colour material (never body paint). */
  private trafficWheels: THREE.InstancedMesh | null = null;
  /** Parked civilian vehicles: merged meshes split into track sectors so culling drops off-screen cars. */
  private civMeshes: THREE.Mesh[] = [];
  private civLowMeshes: THREE.Mesh[] = [];
  private civFullN = 0;
  private civLowN = 0;
  private civSlots: Array<{ kind: CivilianKind; x: number; y: number; z: number; yaw: number; col: number }> = [];

  constructor() {
    this.group.name = 'ambient';
    this.buildBirds();
  }

  // ------------------------------------------------------------------------------------------

  private buildBirds(): void {
    // Simple V-wing silhouette: two triangles
    const g = new THREE.BufferGeometry();
    const v = new Float32Array([
      -0.55, 0.12, 0, 0, 0, 0.22, 0.55, 0.12, 0,
      -0.55, 0.12, 0, 0, 0, -0.22, 0.55, 0.12, 0,
    ]);
    g.setAttribute('position', new THREE.BufferAttribute(v, 3));
    g.computeVertexNormals();
    const mat = new THREE.MeshBasicMaterial({ color: 0x22262b, side: THREE.DoubleSide, fog: true });
    this.birdMesh = new THREE.InstancedMesh(g, mat, BIRD_N);
    this.birdMesh.frustumCulled = false;
    this.birdMesh.name = 'birds';
    this.group.add(this.birdMesh);
    this.disposables.push(g, mat, this.birdMesh);
    for (let i = 0; i < BIRD_N; i++) {
      this.birds.push({ cx: 0, cy: 0, cz: 0, r: 12 + (i % 5) * 4.5, speed: 0.22 + (i % 3) * 0.05, phase: (i / BIRD_N) * Math.PI * 2, height: 20 + (i % 4) * 5, yaw: 0 });
    }
  }

  private buildCoast(t: AmbientTrack): void {
    const N = t.sampleCount;
    const sp = t.spacing;
    // ---- Boats on the sea (negative lateral side) ----
    const waterY = t.waterY;
    // Distance from the road out to the water line on the sea side (negative lateral), capped at 1.6 km
    const shoreAt = (idx: number): number | null => {
      let prev = t.yAt(idx, -t.barrierOffset);
      for (let lat = t.barrierOffset + 10; lat <= 1600; lat += 14) {
        const y = t.yAt(idx, -lat);
        if (y <= waterY + 0.6 && prev > waterY - 1.5) return lat;
        prev = y;
      }
      return null;
    };
    for (let k = 0; k < BOAT_N; k++) {
      const i = Math.round(((k + 0.5) / BOAT_N) * N);
      const s = t.samples[i % N];
      const shore = shoreAt(i % N) ?? 700;
      const lat = -(shore + 60 + k * 40);
      const x = s.x + s.rx * lat;
      const z = s.z + s.rz * lat;
      const yaw = Math.atan2(s.tx, s.tz) + (k % 2 === 0 ? 0.4 : -0.5);
      this.boats.push({ x, z, yaw, speed: 1.2 + (k % 3) * 0.5, phase: k * 1.7, baseYaw: yaw });
    }
    // Hull: long box; sail: triangle (two sided)
    const hull = new THREE.BoxGeometry(1.8, 0.7, 5.2);
    const hullMat = new THREE.MeshStandardMaterial({ color: 0xe9e7e1, roughness: 0.6 });
    const hm = new THREE.InstancedMesh(hull, hullMat, BOAT_N);
    hm.frustumCulled = false;
    hm.name = 'boats';
    hm.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(hm);
    this.hullMesh = hm;
    this.disposables.push(hull, hullMat, hm);
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.35, -1.8, 0, 7.5, 0.2, 0, 0.35, 1.9], 3));
    sg.computeVertexNormals();
    const sailMat = new THREE.MeshStandardMaterial({ color: 0xf4f1e8, roughness: 0.8, side: THREE.DoubleSide });
    const sm = new THREE.InstancedMesh(sg, sailMat, BOAT_N);
    sm.frustumCulled = false;
    sm.name = 'sails';
    sm.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(sm);
    this.sailMesh = sm;
    this.disposables.push(sg, sailMat, sm);

    // ---- Foam rings at the shoreline ----
    let seed = (t.id.length * 7919 + N * 13) >>> 0;
    const rnd = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < N; i += Math.max(2, Math.floor(N / (FOAM_N * 3)))) {
      const s = t.samples[i];
      // Walk out on the sea side until the ground drops to the water line
      const found = shoreAt(i);
      if (found === null) continue;
      const edge = -(found + 1.5);
      const x = s.x + s.rx * edge;
      const z = s.z + s.rz * edge;
      this.foams.push({ x, y: waterY + 0.07, z, sx: 4 + rnd() * 5, sz: 2.2 + rnd() * 3, phase: rnd() * 6.28, yaw: Math.atan2(s.tx, s.tz) });
      if (this.foams.length >= FOAM_N) break;
    }
    if (this.foams.length > 0) {
      const fg = new THREE.RingGeometry(0.55, 1.0, 14);
      fg.rotateX(-Math.PI / 2);
      const fm = new THREE.MeshBasicMaterial({ color: 0xf2f7fa, transparent: true, opacity: 0.55, depthWrite: false, fog: true });
      const fmesh = new THREE.InstancedMesh(fg, fm, this.foams.length);
      fmesh.frustumCulled = false;
      fmesh.name = 'foam';
      fmesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(fmesh);
      this.foamMesh = fmesh;
      this.foamMat = fm;
      this.disposables.push(fg, fm, fmesh);
    }

    // ---- Traffic on the coastal highway beside the circuit (land side = negative lateral) ----
    // The highway strip is built in Track.buildCoastHighway() from barrierOffset + 1.4 to
    // barrierOffset + 9.8. Two lanes: near lane runs with the circuit, far lane against it.
    const laneNear = -(t.barrierOffset + 3.2);
    const laneFar = -(t.barrierOffset + 6.6);
    for (let k = 0; k < TRAFFIC_N; k++) {
      const dir = k % 2 === 0 ? 1 : -1;
      this.traffic.push({
        s: (k / TRAFFIC_N) * N * sp + rnd() * 30,
        speed: 24 + rnd() * 10,
        lat: dir > 0 ? laneNear : laneFar,
        dir,
        yaw: 0,
      });
    }
    const merged = civilianGeometry('hatch');
    const tm = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.25 });
    const tmesh = new THREE.InstancedMesh(merged, tm, TRAFFIC_N);
    tmesh.frustumCulled = false;
    tmesh.name = 'distantTraffic';
    tmesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const cols = [0xc0392b, 0x2c3e50, 0xd9d9d9, 0x2980b9, 0x7f8c8d, 0xe0b53d];
    for (let k = 0; k < TRAFFIC_N; k++) tmesh.setColorAt(k, new THREE.Color(cols[k % cols.length]));
    if (tmesh.instanceColor) tmesh.instanceColor.needsUpdate = true;
    this.group.add(tmesh);
    this.trafficMesh = tmesh;
    this.disposables.push(merged, tm, tmesh);
    // Wheels: same instances, own material without the per-instance body colour
    const wheelGeo = civilianWheelGeometry('hatch');
    const wheelMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0.2 });
    const wheels = new THREE.InstancedMesh(wheelGeo, wheelMat, TRAFFIC_N);
    wheels.frustumCulled = false;
    wheels.name = 'distantTrafficWheels';
    wheels.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(wheels);
    this.trafficWheels = wheels;
    this.disposables.push(wheelGeo, wheelMat, wheels);
  }

  /** Urban pedestrians on the pavements: one small instanced draw, animated along the sidewalk. */
  private buildUrbanPeds(t: AmbientTrack): void {
    const N = t.sampleCount;
    // Simple person: torso, head and two legs merged into one geometry; clothing colour per instance
    const parts: THREE.BufferGeometry[] = [];
    const push = (g: THREE.BufferGeometry, x: number, y: number, z: number) => {
      g.translate(x, y, z);
      parts.push(g);
    };
    push(new THREE.BoxGeometry(0.42, 0.62, 0.24), 0, 1.16, 0);
    push(new THREE.SphereGeometry(0.13, 8, 6), 0, 1.62, 0);
    push(new THREE.BoxGeometry(0.15, 0.8, 0.17), -0.11, 0.42, 0);
    push(new THREE.BoxGeometry(0.15, 0.8, 0.17), 0.11, 0.42, 0);
    push(new THREE.BoxGeometry(0.12, 0.58, 0.14), -0.3, 1.14, 0);
    push(new THREE.BoxGeometry(0.12, 0.58, 0.14), 0.3, 1.14, 0);
    const geo = mergeGeometries(parts, false)!;
    for (const p of parts) p.dispose();
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88, metalness: 0.0 });
    const mesh = new THREE.InstancedMesh(geo, mat, PED_N);
    mesh.frustumCulled = false;
    mesh.name = 'pedestrians';
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const cols = [0x3b4a63, 0x7a3b3b, 0x2f5a45, 0x8a7a5a, 0x4a4f58, 0x9a5a3c, 0x5a4a7a, 0xb0a898];
    for (let i = 0; i < PED_N; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      this.peds.push({
        idx: ((i * 0.618 + 0.11) % 1) * N,
        side,
        lat: side * (t.barrierOffset + 2.0 + ((i * 0.37) % 1) * 3.4),
        speed: 1.05 + ((i * 0.29) % 1) * 0.65,
        dir: i % 3 === 0 ? -1 : 1,
        phase: i * 1.7,
      });
      mesh.setColorAt(i, new THREE.Color(cols[i % cols.length]));
    }
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.group.add(mesh);
    this.pedMesh = mesh;
    this.disposables.push(geo, mat, mesh);
  }

  /** Parked civilian vehicles: one merged, vertex-coloured mesh for the whole scene. */
  private buildCivilians(t: AmbientTrack): void {
    const N = t.sampleCount;
    const plan: Array<[CivilianKind, number]> = [['hatch', 5], ['saloon', 3], ['van', 2], ['truck', 1], ['bus', 1]];
    const lowPlan: Record<string, number> = { hatch: 4, saloon: 1, van: 1 };
    type Slot = { kind: CivilianKind; x: number; y: number; z: number; yaw: number; col: number; low: boolean; sector: number };
    const slots: Slot[] = [];
    const SEC = 8;
    const sectorOf = (i: number): number => Math.min(SEC - 1, Math.floor((i / N) * SEC));
    let k = 0;
    const coast = t.theme === 'coast';
    const urban = t.theme === 'urban';
    for (const [kind, want] of plan) {
      let kept = 0;
      for (let i = 0; i < want; i++, k++) {
        const idx = Math.floor(((k * 0.618 + 0.07) % 1) * N) % N;
        const s = t.samples[idx];
        const s2 = t.samples[(idx + 3) % N];
        // Pacific Coastal Highway: sea is on positive lateral, land is negative lateral.
        // Park in a single row on the shelf outside the highway, never on the road or water.
        // Urban: kerb-side parking bays beyond the pavement, clear of the roadworks bays.
        // Other circuits: two rows behind the barrier, alternating sides.
        if (urban) {
          let ui = Math.floor(((k * 0.618 + 0.07) % 1) * N) % N;
          // avoid the crosswalk / roadworks samples so cars never sit in a work zone
          for (let tries = 0; tries < 6; tries++) {
            const fr = ui / N;
            if (![0.06, 0.14, 0.22, 0.3, 0.41, 0.48, 0.56, 0.61, 0.79, 0.83, 0.9, 0.93].some((f) => Math.abs(fr - f) < 0.015)) break;
            ui = (ui + Math.round(9 / t.spacing)) % N;
          }
          const us = t.samples[ui];
          const us2 = t.samples[(ui + 3) % N];
          const uside = k % 2 === 0 ? 1 : -1;
          const ulat = uside * (t.barrierOffset + 8.15);
          const ux = us.x + us.rx * ulat;
          const uz = us.z + us.rz * ulat;
          const uy = t.groundYAt ? t.groundYAt(ux, uz) : us.y;
          if (!isFinite(uy) || Math.abs(uy - us.y) > 2.5) continue;
          const uyaw = Math.atan2(us2.x - us.x, us2.z - us.z) + (uside > 0 ? 0 : Math.PI);
          const ulow = kept < (lowPlan[kind] ?? 0);
          kept++;
          k++;
          slots.push({ kind, x: ux, y: uy + 0.02, z: uz, yaw: uyaw, col: CIVILIAN_COLOURS[k % CIVILIAN_COLOURS.length], low: ulow, sector: sectorOf(ui) });
          continue;
        }
        const side = coast ? -1 : k % 2 === 0 ? 1 : -1;
        const lat = coast
          ? -(t.barrierOffset + 10.2)
          : side * (t.barrierOffset + 2.9 + (k % 2) * 2.9);
        const x = s.x + s.rx * lat;
        const z = s.z + s.rz * lat;
        const y0 = t.groundYAt ? t.groundYAt(x, z) : t.yAt(idx, lat);
        // Reject anything on water, floating above the shelf or far from the road level
        if (!isFinite(y0) || Math.abs(y0 - s.y) > 5.5) continue;
        if (y0 <= t.waterY + 0.6) continue;
        if (Math.abs(lat) < t.barrierOffset + 1.7) continue;
        const yaw = Math.atan2(s2.x - s.x, s2.z - s.z) + (coast ? 0 : (side > 0 ? 0 : Math.PI));
        const low = kept < (lowPlan[kind] ?? 0);
        kept++;
        slots.push({ kind, x, y: y0 + 0.005, z, yaw, col: CIVILIAN_COLOURS[k % CIVILIAN_COLOURS.length], low, sector: sectorOf(idx) });
      }
    }
    this.civSlots = slots;
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.58, metalness: 0.25, side: THREE.DoubleSide });
    this.disposables.push(mat);
    for (let sec = 0; sec < SEC; sec++) {
      const part = slots.filter((s) => s.sector === sec);
      if (!part.length) continue;
      const m = this.buildCivMesh(part, mat);
      if (!m) continue;
      m.name = 'parkedCivilians' + sec;
      this.group.add(m);
      this.civMeshes.push(m);
    }
    this.civFullN = slots.length;
    const lowSlots = slots.filter((s) => s.low);
    if (lowSlots.length && lowSlots.length < slots.length) {
      for (let sec = 0; sec < SEC; sec++) {
        const part = lowSlots.filter((s) => s.sector === sec);
        if (!part.length) continue;
        const m = this.buildCivMesh(part, mat);
        if (!m) continue;
        m.name = 'parkedCiviliansLow' + sec;
        m.visible = false;
        this.group.add(m);
        this.civLowMeshes.push(m);
      }
      this.civLowN = lowSlots.length;
    } else {
      this.civLowN = slots.length;
    }
  }

  private buildCivMesh(slots: Array<{ kind: CivilianKind; x: number; y: number; z: number; yaw: number; col: number }>, mat: THREE.Material): THREE.Mesh | null {
    if (!slots.length) return null;
    const parts: THREE.BufferGeometry[] = [];
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const pos = new THREE.Vector3();
    const one = new THREE.Vector3(1, 1, 1);
    for (const c of slots) {
      const g = civilianGeometry(c.kind, c.col);
      q.setFromAxisAngle(_up, c.yaw);
      pos.set(c.x, c.y, c.z);
      m.compose(pos, q, one);
      g.applyMatrix4(m);
      parts.push(g);
    }
    const merged = mergeGeometries(parts, false);
    for (const g of parts) g.dispose();
    if (!merged) return null;
    merged.computeBoundingSphere();
    merged.computeBoundingBox();
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = true;
    this.disposables.push(merged);
    return mesh;
  }

  private clearCivilians(): void {
    for (const mesh of [...this.civMeshes, ...this.civLowMeshes]) {
      this.group.remove(mesh);
      if (mesh.geometry) {
        this.disposables = this.disposables.filter((d) => d !== mesh.geometry);
        mesh.geometry.dispose();
      }
      this.disposables = this.disposables.filter((d) => d !== mesh);
    }
    this.civMeshes = [];
    this.civLowMeshes = [];
    this.civFullN = 0;
    this.civLowN = 0;
  }

  private clearCoast(): void {
    for (const m of [this.hullMesh, this.sailMesh, this.foamMesh, this.trafficMesh, this.trafficWheels]) {
      if (m) this.group.remove(m);
    }
    // Dispose the coast-only resources but keep the shared bird mesh / material / geometry
    const bird = this.birdMesh;
    const birdGeo = bird?.geometry;
    const birdMat = bird?.material;
    for (const d of this.disposables) {
      if (d === bird || d === birdGeo || d === birdMat) continue;
      d.dispose();
    }
    this.disposables = this.disposables.filter((d) => d === bird || d === birdGeo || d === birdMat);
    this.hullMesh = null;
    this.sailMesh = null;
    this.foamMesh = null;
    this.foamMat = null;
    this.trafficMesh = null;
    this.trafficWheels = null;
    this.pedMesh = null;
    this.boats = [];
    this.foams = [];
    this.traffic = [];
    this.peds = [];
  }

  setTrack(track: AmbientTrack | null): void {
    this.clearCoast();
    this.track = track;
    this.coast = !!track && track.theme === 'coast';
    this.urban = !!track && track.theme === 'urban';
    this.clearCivilians();
    if (track && this.coast) this.buildCoast(track);
    if (track && this.urban) this.buildUrbanPeds(track);
    if (track) this.buildCivilians(track);
    this.applyVisibility();
    if (track && this.birdMesh) {
      // Fresh flock centre near the car's start position
      const s = track.samples[0];
      this.flockCentre.set(s.x, s.y + 28, s.z);
    }
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    this.applyVisibility();
  }

  setPreset(on: boolean): void {
    this.presetOn = on;
    this.applyVisibility();
  }

  /**
   * Visibility rule: the full ambient life (birds, boats, foam, highway traffic) only runs when
   * the preset and the user setting allow it. Parked civilian vehicles are cheap instanced
   * meshes and stay visible even on Low with a reduced count so the world still feels alive.
   */
  private applyVisibility(): void {
    const on = this.enabled && !!this.track;
    this.group.visible = on;
    const full = on && this.presetOn;
    for (const m of [this.birdMesh, this.hullMesh, this.sailMesh, this.foamMesh, this.trafficMesh, this.trafficWheels, this.pedMesh]) {
      if (m) m.visible = full;
    }
    // Parked civilians: sector-split merged draws; Low uses the smaller subset
    const useLow = !this.presetOn && this.civLowMeshes.length > 0;
    for (const m of this.civMeshes) m.visible = on && !useLow;
    for (const m of this.civLowMeshes) m.visible = on && useLow;
  }

  /** Visible while the ambient group is on (mirror pass hides / restores it). */
  get groupVisible(): boolean {
    return this.enabled && !!this.track;
  }

  get active(): boolean {
    return this.enabled && this.presetOn && !!this.track;
  }

  update(dt: number, time: number, carPos: THREE.Vector3): void {
    if (!this.active) return;
    const step = Math.min(0.05, dt);
    // ---- Birds: flock circles above the road a little ahead of the car ----
    const fc = this.flockCentre;
    const far = fc.distanceToSquared(carPos) > 150 * 150;
    this.flockT += step;
    if (far || this.flockT > 9) {
      this.flockT = 0;
      // Move the flock to a new spot around the car
      fc.set(carPos.x + (Math.random() - 0.5) * 90, carPos.y + 26 + Math.random() * 10, carPos.z + (Math.random() - 0.5) * 90);
    }
    if (this.birdMesh) {
      for (let i = 0; i < BIRD_N; i++) {
        const b = this.birds[i];
        const a = b.phase + time * b.speed;
        _p.set(fc.x + Math.cos(a) * b.r, fc.y + b.height * 0.35 + Math.sin(a * 2.3 + i) * 1.8, fc.z + Math.sin(a) * b.r);
        _e.set(0, -a + Math.PI, Math.sin(a * 3 + i) * 0.25, 'YXZ');
        _q.setFromEuler(_e);
        const flap = 0.7 + 0.3 * Math.sin(time * 7 + i * 1.3);
        _s.set(flap, 1, 1);
        _m.compose(_p, _q, _s);
        this.birdMesh.setMatrixAt(i, _m);
      }
      this.birdMesh.instanceMatrix.needsUpdate = true;
    }
    if (this.urban) {
      // ---- Pedestrians: walk along the pavement on both sides, outside the barrier ----
      if (this.pedMesh && this.peds.length) {
        const t = this.track!;
        const N = t.sampleCount;
        const sp = Math.max(0.5, t.spacing);
        for (let i = 0; i < this.peds.length; i++) {
          const p = this.peds[i];
          p.idx += (p.dir * p.speed * step) / sp;
          if (p.idx >= N) p.idx -= N;
          if (p.idx < 0) p.idx += N;
          const i0 = Math.floor(p.idx) % N;
          const i1 = (i0 + 1) % N;
          const f = p.idx - Math.floor(p.idx);
          const a = t.samples[i0];
          const b = t.samples[i1];
          const ax = a.x + a.rx * p.lat;
          const az = a.z + a.rz * p.lat;
          const bx = b.x + b.rx * p.lat;
          const bz = b.z + b.rz * p.lat;
          const x = ax + (bx - ax) * f;
          const z = az + (bz - az) * f;
          const y = a.y + (b.y - a.y) * f + 0.16 + Math.abs(Math.sin(time * 5.2 * p.speed + p.phase)) * 0.035;
          const yaw = Math.atan2((bx - ax) * p.dir, (bz - az) * p.dir);
          _p.set(x, y, z);
          _q.setFromAxisAngle(_up, yaw);
          _s.set(1, 1, 1);
          _m.compose(_p, _q, _s);
          this.pedMesh.setMatrixAt(i, _m);
        }
        this.pedMesh.instanceMatrix.needsUpdate = true;
      }
      return;
    }
    if (!this.coast) return;
    const waterY = this.track!.waterY;
    // ---- Boats ----
    if (this.hullMesh && this.sailMesh) {
      for (let i = 0; i < this.boats.length; i++) {
        const b = this.boats[i];
        b.x += Math.sin(b.yaw) * b.speed * step;
        b.z += Math.cos(b.yaw) * b.speed * step;
        b.yaw = b.baseYaw + Math.sin(time * 0.12 + b.phase) * 0.35;
        const bob = Math.sin(time * 1.3 + b.phase) * 0.18;
        _p.set(b.x, waterY + 0.25 + bob, b.z);
        _q.setFromAxisAngle(_up, b.yaw);
        _e.set(Math.sin(time * 1.1 + b.phase) * 0.05, 0, Math.sin(time * 1.5 + b.phase) * 0.08, 'YXZ');
        _qe.setFromEuler(_e);
        _q.multiply(_qe);
        _s.set(1, 1, 1);
        _m.compose(_p, _q, _s);
        this.hullMesh.setMatrixAt(i, _m);
        this.sailMesh.setMatrixAt(i, _m);
      }
      this.hullMesh.instanceMatrix.needsUpdate = true;
      this.sailMesh.instanceMatrix.needsUpdate = true;
    }
    // ---- Foam: rings breathe and slide gently toward the shore ----
    if (this.foamMesh && this.foamMat) {
      const ring = 0.5 + 0.5 * Math.sin(time * 1.6);
      for (let i = 0; i < this.foams.length; i++) {
        const f = this.foams[i];
        const k = 0.72 + 0.28 * Math.sin(time * 0.9 + f.phase);
        _p.set(f.x, f.y, f.z);
        _q.setFromAxisAngle(_up, f.yaw);
        _s.set(f.sx * k, 1, f.sz * k);
        _m.compose(_p, _q, _s);
        this.foamMesh.setMatrixAt(i, _m);
      }
      this.foamMesh.instanceMatrix.needsUpdate = true;
      this.foamMat.opacity = 0.32 + 0.3 * ring;
    }
    // ---- Distant traffic: loop along the parallel lane ----
    if (this.trafficMesh) {
      const t = this.track!;
      const N = t.sampleCount;
      const len = N * t.spacing;
      for (let k = 0; k < this.traffic.length; k++) {
        const c = this.traffic[k];
        c.s += c.dir * c.speed * step;
        if (c.s > len) c.s -= len;
        if (c.s < 0) c.s += len;
        const fi = (c.s / len) * N;
        const i0 = Math.floor(fi) % N;
        const i1 = (i0 + 1) % N;
        const f = fi - Math.floor(fi);
        const a = t.samples[i0];
        const b = t.samples[i1];
        const ax = a.x + a.rx * c.lat;
        const az = a.z + a.rz * c.lat;
        const bx = b.x + b.rx * c.lat;
        const bz = b.z + b.rz * c.lat;
        const x = ax + (bx - ax) * f;
        const z = az + (bz - az) * f;
        // Highway sits on the flat shelf (terrain height = sample y - 0.35); wheels on tarmac
        const y = a.y + (b.y - a.y) * f - 0.325;
        // car models face local -z, so forward = -tangent for dir +1
        c.yaw = Math.atan2(ax - bx, az - bz) + (c.dir < 0 ? Math.PI : 0);
        _p.set(x, y, z);
        _q.setFromAxisAngle(_up, c.yaw);
        _s.set(1, 1, 1);
        _m.compose(_p, _q, _s);
        this.trafficMesh.setMatrixAt(k, _m);
        this.trafficWheels?.setMatrixAt(k, _m);
      }
      this.trafficMesh.instanceMatrix.needsUpdate = true;
      if (this.trafficWheels) this.trafficWheels.instanceMatrix.needsUpdate = true;
    }
  }

  /** Debug helper for the screenshot harness: pose of the first parked civilian of a kind. */
  civPose(kind?: CivilianKind): { x: number; y: number; z: number; yaw: number } | null {
    const s = (kind && this.civSlots.find((c) => c.kind === kind)) || this.civSlots[0];
    return s ? { x: s.x, y: s.y, z: s.z, yaw: s.yaw } : null;
  }

  /** Debug helper for the screenshot harness: pose of the first highway traffic car and a camera spot on the verge. */
  trafficPose(): { x: number; y: number; z: number; yaw: number; camX: number; camY: number; camZ: number } | null {
    const t = this.track;
    if (!t || !this.traffic.length) return null;
    const N = t.sampleCount;
    const len = N * t.spacing;
    const c = this.traffic[0];
    const fi = (((c.s % len) + len) % len / len) * N;
    const i0 = Math.floor(fi) % N;
    const i1 = (i0 + 1) % N;
    const f = fi - Math.floor(fi);
    const a = t.samples[i0];
    const b = t.samples[i1];
    const ax = a.x + a.rx * c.lat;
    const az = a.z + a.rz * c.lat;
    const bx = b.x + b.rx * c.lat;
    const bz = b.z + b.rz * c.lat;
    const idxC = (i0 + Math.round(5 / t.spacing)) % N;
    const sc = t.samples[idxC];
    const camLat = -(t.barrierOffset + 10.0);
    return {
      x: ax + (bx - ax) * f,
      y: a.y + (b.y - a.y) * f - 0.325,
      z: az + (bz - az) * f,
      yaw: Math.atan2(ax - bx, az - bz) + (c.dir < 0 ? Math.PI : 0),
      camX: sc.x + sc.rx * camLat,
      camY: sc.y - 0.35 + 2.1,
      camZ: sc.z + sc.rz * camLat,
    };
  }

  stats() {
    return {
      active: this.active,
      birds: this.birdMesh ? BIRD_N : 0,
      coast: this.coast,
      boats: this.boats.length,
      foam: this.foams.length,
      traffic: this.traffic.length,
      urban: this.urban,
      pedestrians: this.pedMesh ? PED_N : 0,
      civilians: this.presetOn ? this.civFullN : this.civLowN,
    };
  }

  dispose(): void {
    const bird = this.birdMesh;
    const birdGeo = bird?.geometry;
    const birdMat = bird?.material;
    for (const d of this.disposables) {
      if (d === bird || d === birdGeo || d === birdMat) continue;
      d.dispose();
    }
    this.disposables = [];
    if (bird) this.group.remove(bird);
    this.birdMesh = null;
    this.hullMesh = null;
    this.sailMesh = null;
    this.foamMesh = null;
    this.trafficMesh = null;
    this.trafficWheels = null;
    this.pedMesh = null;
    this.civMeshes = [];
    this.civLowMeshes = [];
  }
}
