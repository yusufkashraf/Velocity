import * as THREE from 'three';

const UP = new THREE.Vector3(0, 1, 0);
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/**
 * Smooth chase camera. Follows the car's heading (not its roll), pulls back with speed
 * and widens the field of view.
 */
export class ChaseCamera {
  readonly camera: THREE.PerspectiveCamera;
  /** 0 = far chase, 1 = close chase */
  mode = 0;

  private readonly pos = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly desired = new THREE.Vector3();
  private readonly target = new THREE.Vector3();
  private readonly fwd = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private fov = 58;
  private shake = 0;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(58, aspect, 0.1, 4000);
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  /** Adopt an external field of view (used when returning from cockpit or hood view). */
  setFov(fov: number): void {
    this.fov = fov;
  }

  reset(carPos: THREE.Vector3, carQuat: THREE.Quaternion): void {
    this.computeDesired(carPos, carQuat, 0);
    this.pos.copy(this.desired);
    this.look.copy(this.target);
    this.camera.position.copy(this.pos);
    this.camera.lookAt(this.look);
    this.fov = 58;
    this.camera.fov = this.fov;
    this.camera.updateProjectionMatrix();
  }

  private computeDesired(carPos: THREE.Vector3, carQuat: THREE.Quaternion, speed: number): void {
    this.fwd.set(0, 0, -1).applyQuaternion(carQuat);
    this.fwd.y = 0;
    if (this.fwd.lengthSq() < 1e-6) this.fwd.set(0, 0, -1);
    this.fwd.normalize();
    this.right.crossVectors(this.fwd, UP).normalize();

    const close = this.mode === 1;
    const speedPull = clamp(speed / 80, 0, 1);
    const back = (close ? 4.3 : 6.6) + speedPull * 1.3;
    const height = (close ? 1.55 : 2.15) + speedPull * 0.25;

    this.desired.copy(carPos).addScaledVector(this.fwd, -back).addScaledVector(UP, height);
    if (this.desired.y < 0.5) this.desired.y = 0.5;

    this.target.copy(carPos).addScaledVector(this.fwd, close ? 6 : 7).addScaledVector(UP, close ? 0.95 : 1.05);
  }

  update(frameDt: number, carPos: THREE.Vector3, carQuat: THREE.Quaternion, speed: number, braking: boolean): void {
    this.computeDesired(carPos, carQuat, Math.abs(speed));

    const posLerp = 1 - Math.exp(-frameDt * 7.5);
    const lookLerp = 1 - Math.exp(-frameDt * 12);
    this.pos.lerp(this.desired, posLerp);
    this.look.lerp(this.target, lookLerp);

    // Subtle vibration at speed (kept small so the horizon stays readable)
    const t = performance.now() * 0.001;
    const amp = clamp(Math.abs(speed) / 80, 0, 1) * 0.012 + (braking ? 0.006 : 0);
    this.shake = Math.sin(t * 41) * amp;
    this.camera.position.copy(this.pos);
    this.camera.position.y += this.shake;

    this.camera.lookAt(this.look);

    // Speed-dependent field of view
    const targetFov = 58 + clamp(Math.abs(speed) / 82, 0, 1) * 16;
    this.fov += (targetFov - this.fov) * (1 - Math.exp(-frameDt * 4));
    if (Math.abs(this.camera.fov - this.fov) > 0.02) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
  }
}
