import * as THREE from 'three';
import { CarModel } from '../vehicles/CarModel';
import { getCarConfig } from '../vehicles/cars';
import type { GhostRecording } from '../systems/GhostStore';

/**
 * Translucent ghost car: replays the circuit's best lap recording (position, rotation and front
 * wheel steer at 30 Hz, interpolated). Visual only: no physics body, no collider, and the drive
 * session hides it during the mirror pass. One CarModel of the recorded car, tinted cyan.
 */
export class GhostCar {
  private model: CarModel | null = null;
  private carId = '';
  private rec: GhostRecording | null = null;
  private shown = false;
  private readonly pos = new THREE.Vector3();
  private readonly quat = new THREE.Quaternion();
  private readonly q1 = new THREE.Quaternion();
  private maxTime = 0;
  private lastTime = -1;
  private readonly prevPos = new THREE.Vector3();
  private lastSpeed = 0;

  constructor(private readonly scene: THREE.Object3D) {}

  get hasRecording(): boolean {
    return this.rec !== null && this.model !== null;
  }
  get recordingCarId(): string {
    return this.rec?.carId ?? '';
  }
  get lapTime(): number {
    return this.rec?.lap ?? 0;
  }
  get visible(): boolean {
    return this.shown;
  }
  get currentTime(): number {
    return this.lastTime;
  }
  /** Current ghost position (for the engine audio of the ghost car). */
  get position(): THREE.Vector3 {
    return this.pos;
  }
  /** Approximate ghost road speed in m/s (from consecutive replay frames). */
  get speed(): number {
    return this.lastSpeed;
  }

  /** Set (or clear) the recording to replay. Rebuilds the model only when the car changes. */
  setRecording(rec: GhostRecording | null): void {
    this.rec = rec;
    if (!rec) {
      if (this.model) {
        this.model.dispose();
        this.model = null;
      }
      this.carId = '';
      this.shown = false;
      return;
    }
    this.maxTime = Math.max(0, (rec.count - 1) / Math.max(1, rec.rate));
    if (this.carId !== rec.carId || !this.model) {
      if (this.model) this.model.dispose();
      this.model = new CarModel(getCarConfig(rec.carId), this.scene, {
        paint: 0x8fe6ff,
        wheelStyle: 'dish',
        wheelColor: 0xbfefff,
        caliperColor: 0x8fe6ff,
      });
      this.model.setGhostLook();
      this.model.setVisible(false);
      this.carId = rec.carId;
    }
  }

  /** Show or hide the ghost (mirror pass / menus / results). */
  setVisible(on: boolean): void {
    const v = on && this.rec !== null && this.model !== null;
    if (v === this.shown) return;
    this.shown = v;
    this.model?.setVisible(v);
  }

  /**
   * Replay at lap time `t` (seconds since the lap started). Returns true when the ghost is shown.
   * Hides itself before the start and after the recording ends.
   */
  update(t: number, allowed: boolean): boolean {
    this.lastTime = t;
    const rec = this.rec;
    if (!rec || !this.model || !allowed || t < 0 || t > this.maxTime) {
      this.setVisible(false);
      return false;
    }
    const f = t * rec.rate;
    const i = Math.min(rec.count - 2, Math.max(0, Math.floor(f)));
    const a = Math.min(1, Math.max(0, f - i));
    const o = i * 8;
    const n = o + 8;
    const fr = rec.frames;
    this.pos.set(fr[o] + (fr[n] - fr[o]) * a, fr[o + 1] + (fr[n + 1] - fr[o + 1]) * a, fr[o + 2] + (fr[n + 2] - fr[o + 2]) * a);
    this.q1.set(fr[o + 3], fr[o + 4], fr[o + 5], fr[o + 6]);
    this.quat.set(fr[n + 3], fr[n + 4], fr[n + 5], fr[n + 6]);
    this.q1.slerp(this.quat, a);
    if (this.q1.lengthSq() < 1e-6) this.q1.set(0, 0, 0, 1);
    this.q1.normalize();
    const steer = fr[o + 7] + (fr[n + 7] - fr[o + 7]) * a;
    if (this.lastTime >= 0 && t > this.lastTime && t - this.lastTime < 0.5) {
      const sp = this.pos.distanceTo(this.prevPos) / (t - this.lastTime);
      this.lastSpeed += (sp - this.lastSpeed) * 0.3;
    } else if (t < this.lastTime) {
      this.lastSpeed = 0;
    }
    this.prevPos.copy(this.pos);
    this.model.placeGhost(this.pos, this.q1, steer);
    this.setVisible(true);
    return true;
  }

  stats() {
    return {
      recording: this.rec !== null,
      carId: this.rec?.carId ?? '',
      lap: this.rec?.lap ?? null,
      frames: this.rec?.count ?? 0,
      rate: this.rec?.rate ?? 0,
      shown: this.shown,
      time: +this.lastTime.toFixed(2),
    };
  }

  dispose(): void {
    this.model?.dispose();
    this.model = null;
    this.rec = null;
    this.carId = '';
    this.shown = false;
  }
}
