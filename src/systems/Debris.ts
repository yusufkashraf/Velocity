import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';

/**
 * Detached car parts as rigid bodies (Phase 13).
 *
 * A part that comes off the car becomes a dynamic Rapier body with a cuboid collider (gravity,
 * drag, tumbling on the road, collisions with the ground and walls). It stays in the world
 * until the live-part cap is reached (12 on High / Ultra, fewer on lower presets); then the
 * oldest part is removed. Parts that have slowed down are put to sleep after a few seconds.
 */

export interface DetachedPartSpec {
  id: string;
  /** Geometry already in the car body frame (metres, origin at the car's CoG). */
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
}

interface LivePart {
  id: string;
  body: RAPIER.RigidBody;
  mesh: THREE.Mesh;
  geo: THREE.BufferGeometry;
  mat: THREE.Material;
  age: number;
  asleep: boolean;
  spin: number;
}

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();

export class DebrisSystem {
  readonly group = new THREE.Group();
  private live: LivePart[] = [];
  private maxParts = 12;
  disabled = false;

  constructor(private readonly world: RAPIER.World) {}

  setMaxParts(n: number): void {
    this.maxParts = Math.max(1, Math.min(24, Math.floor(n)));
    this.trim();
  }

  get limit(): number {
    return this.maxParts;
  }

  /**
   * Spawn a detached part at `pos` / `quat` (car body frame in world space) with the car's
   * velocity. `push` is an extra outward + up kick along the impact direction (world space).
   */
  spawn(spec: DetachedPartSpec, pos: THREE.Vector3, quat: THREE.Quaternion, linvel: THREE.Vector3, angvel: THREE.Vector3, push?: THREE.Vector3): void {
    if (this.disabled) return;
    const geo = spec.geometry.clone();
    const mat = spec.material.clone();
    geo.computeBoundingBox();
    const bb = geo.boundingBox!;
    const cx = (bb.min.x + bb.max.x) * 0.5;
    const cy = (bb.min.y + bb.max.y) * 0.5;
    const cz = (bb.min.z + bb.max.z) * 0.5;
    geo.translate(-cx, -cy, -cz);
    geo.computeBoundingSphere();
    const hx = Math.max(0.04, (bb.max.x - bb.min.x) * 0.5);
    const hy = Math.max(0.025, (bb.max.y - bb.min.y) * 0.5);
    const hz = Math.max(0.05, (bb.max.z - bb.min.z) * 0.5);

    // World position of the part centre (car frame offset -> world)
    _v.set(cx, cy, cz).applyQuaternion(quat).add(pos);
    const px = _v.x;
    const py = _v.y;
    const pz = _v.z;

    let body: RAPIER.RigidBody;
    try {
      body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(px, py, pz)
          .setRotation({ x: quat.x, y: quat.y, z: quat.z, w: quat.w })
          .setLinvel(linvel.x + (push?.x ?? 0), linvel.y + (push?.y ?? 0) + 1.2, linvel.z + (push?.z ?? 0))
          .setAngvel({ x: angvel.x + (Math.random() - 0.5) * 4, y: angvel.y + (Math.random() - 0.5) * 4, z: angvel.z + (Math.random() - 0.5) * 4 })
          .setLinearDamping(0.18)
          .setAngularDamping(0.55)
          .setCcdEnabled(false)
          .setCanSleep(true),
      );
      // Light sheet-metal / plastic part: small density so it cannot upset a car in a crash
      const collider = RAPIER.ColliderDesc.cuboid(hx, hy, hz).setDensity(45).setRestitution(0.22).setFriction(0.85);
      this.world.createCollider(collider, body);
    } catch {
      geo.dispose();
      mat.dispose();
      return;
    }

    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(px, py, pz);
    mesh.quaternion.copy(quat);
    mesh.castShadow = true;
    mesh.receiveShadow = false;
    this.group.add(mesh);

    this.live.push({ id: spec.id, body, mesh, geo, mat, age: 0, asleep: false, spin: 0 });
    this.trim();
  }

  /** Keep only the newest `maxParts` live parts; the oldest is removed from the world. */
  private trim(): void {
    while (this.live.length > this.maxParts) {
      const old = this.live.shift()!;
      this.remove(old);
    }
  }

  private remove(p: LivePart): void {
    try {
      this.world.removeRigidBody(p.body);
    } catch {
      // World already disposed / body already gone
    }
    this.group.remove(p.mesh);
    p.geo.dispose();
    p.mat.dispose();
  }

  /** Sync the live meshes with their rigid bodies; put slow old parts to sleep. */
  update(dt: number): void {
    if (this.live.length === 0) return;
    for (let i = this.live.length - 1; i >= 0; i--) {
      const p = this.live[i];
      p.age += dt;
      const t = p.body.translation();
      // Parts that fell through the world (very rare) are dropped
      if (t.y < -40 || t.y > 400) {
        this.live.splice(i, 1);
        this.remove(p);
        continue;
      }
      const r = p.body.rotation();
      p.mesh.position.set(t.x, t.y, t.z);
      _q.set(r.x, r.y, r.z, r.w);
      p.mesh.quaternion.copy(_q);
      if (!p.asleep) {
        const lv = p.body.linvel();
        const sp = Math.hypot(lv.x, lv.y, lv.z);
        p.spin = p.spin * 0.9 + sp * 0.1;
        // Sleep after settling (or after 10 s regardless, so old parts stop costing physics)
        if ((p.age > 4 && p.spin < 0.3) || p.age > 10) {
          p.body.sleep();
          p.asleep = true;
        }
      }
    }
  }

  /** Live counters for telemetry / tests. */
  stats(): { live: number; asleep: number; max: number; tris: number } {
    let asleep = 0;
    let tris = 0;
    for (const p of this.live) {
      if (p.asleep) asleep++;
      const g = p.mesh.geometry;
      const pos = g.attributes.position;
      if (pos) tris += Math.floor((g.index ? g.index.count : pos.count) / 3);
    }
    return { live: this.live.length, asleep, max: this.maxParts, tris };
  }

  /** Remove every live part (mode / circuit / car change). */
  clear(): void {
    for (const p of this.live) this.remove(p);
    this.live.length = 0;
  }

  dispose(): void {
    this.clear();
  }
}
