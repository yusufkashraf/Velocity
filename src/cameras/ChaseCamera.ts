import * as THREE from 'three';

const UP = new THREE.Vector3(0, 1, 0);
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/** Feel settings for the chase camera (all optional; defaults keep the original feel). */
export interface CameraFeel {
  /** How fast the camera follows the car (0.5 = soft / floaty, 1.6 = tight) */
  stiffness: number;
  /** Distance multiplier (0.8 = close, 1.3 = far) */
  distance: number;
  /** Shake multiplier (0 = off) */
  shake: number;
  /** Speed-based field of view change */
  dynamicFov: boolean;
  /** Pull forward on braking and lag back on acceleration */
  pull: boolean;
}

export const DEFAULT_CAMERA_FEEL: CameraFeel = {
  stiffness: 1,
  distance: 1,
  shake: 1,
  dynamicFov: true,
  pull: true,
};

/**
 * Smooth chase camera. Follows the car's heading (not its roll), pulls back with speed
 * and widens the field of view. Optional feel: speed-based FOV, a small pull on hard braking /
 * acceleration, shake from kerbs / impacts, and adjustable stiffness and distance.
 */
export class ChaseCamera {
  readonly camera: THREE.PerspectiveCamera;
  /** 0 = far chase, 1 = close chase */
  mode = 0;
  feel: CameraFeel = { ...DEFAULT_CAMERA_FEEL };

  private readonly pos = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly desired = new THREE.Vector3();
  private readonly target = new THREE.Vector3();
  private readonly fwd = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private fov = 58;
  private prevSpeed = 0;
  private accelSm = 0;
  private impact = 0;
  private kerbSm = 0;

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

  /** Apply camera feel settings (stiffness, distance, shake, dynamic FOV, pull). */
  setFeel(partial: Partial<CameraFeel>): void {
    const f = this.feel;
    if (typeof partial.stiffness === 'number' && isFinite(partial.stiffness)) f.stiffness = clamp(partial.stiffness, 0.5, 1.6);
    if (typeof partial.distance === 'number' && isFinite(partial.distance)) f.distance = clamp(partial.distance, 0.8, 1.3);
    if (typeof partial.shake === 'number' && isFinite(partial.shake)) f.shake = clamp(partial.shake, 0, 1.5);
    if (typeof partial.dynamicFov === 'boolean') f.dynamicFov = partial.dynamicFov;
    if (typeof partial.pull === 'boolean') f.pull = partial.pull;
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
    this.prevSpeed = 0;
    this.accelSm = 0;
    this.kerbSm = 0;
  }

  /** Add a shake impulse (impact), scaled by the shake setting and decayed in update(). */
  addShake(amount: number): void {
    this.impact = Math.min(1.5, this.impact + amount);
  }

  private baseFov(): number {
    // Fixed field of view when the dynamic FOV option is off (or reduce motion is on)
    return this.feel.dynamicFov ? 58 : 58;
  }

  private computeDesired(carPos: THREE.Vector3, carQuat: THREE.Quaternion, speed: number, pullOffset = 0): void {
    this.fwd.set(0, 0, -1).applyQuaternion(carQuat);
    this.fwd.y = 0;
    if (this.fwd.lengthSq() < 1e-6) this.fwd.set(0, 0, -1);
    this.fwd.normalize();
    this.right.crossVectors(this.fwd, UP).normalize();

    const close = this.mode === 1;
    const speedPull = clamp(speed / 80, 0, 1);
    const dist = this.feel.distance;
    const back = ((close ? 4.3 : 6.6) + speedPull * 1.3) * dist + pullOffset;
    const height = ((close ? 1.55 : 2.15) + speedPull * 0.25) * (0.85 + 0.15 * dist);

    this.desired.copy(carPos).addScaledVector(this.fwd, -back).addScaledVector(UP, height);
    if (this.desired.y < 0.5) this.desired.y = 0.5;

    this.target
      .copy(carPos)
      .addScaledVector(this.fwd, (close ? 6 : 7) * dist)
      .addScaledVector(UP, close ? 0.95 : 1.05);
  }

  /**
   * @param speed signed forward speed (m/s)
   * @param braking brake pedal / handbrake held
   * @param kerb 0..1 kerb / rough surface vibration level
   */
  update(frameDt: number, carPos: THREE.Vector3, carQuat: THREE.Quaternion, speed: number, braking: boolean, kerb = 0): void {
    const dt = Math.max(1e-4, frameDt);
    const absSpeed = Math.abs(speed);
    const feel = this.feel;

    // Longitudinal acceleration from the speed change, smoothed and clamped
    const rawAccel = clamp((speed - this.prevSpeed) / dt, -14, 10);
    this.prevSpeed = speed;
    this.accelSm += (rawAccel - this.accelSm) * (1 - Math.exp(-dt * 6));
    // Braking: camera eases forward toward the car; hard acceleration: it hangs back a little
    const pull = feel.pull ? clamp(this.accelSm, -9, 5) * 0.075 : 0;

    this.computeDesired(carPos, carQuat, absSpeed, pull);

    const stiff = feel.stiffness;
    const posLerp = 1 - Math.exp(-dt * 7.5 * stiff);
    const lookLerp = 1 - Math.exp(-dt * 12 * Math.min(1.4, stiff + 0.15));
    this.pos.lerp(this.desired, posLerp);
    this.look.lerp(this.target, lookLerp);

    // ---- Shake: gentle speed vibration, kerbs, braking and impact impulses ----
    this.kerbSm += (clamp(kerb, 0, 1.5) - this.kerbSm) * (1 - Math.exp(-dt * 18));
    this.impact *= Math.exp(-dt * 5.5);
    if (this.impact < 0.001) this.impact = 0;
    const shakeAmt = feel.shake;
    const t = performance.now() * 0.001;
    let sx = 0;
    let sy = 0;
    let roll = 0;
    if (shakeAmt > 0.001) {
      const speedAmp = clamp(absSpeed / 80, 0, 1) * 0.012 + (braking ? 0.006 : 0);
      const kerbAmp = this.kerbSm * 0.05;
      sy = (Math.sin(t * 41) * speedAmp + Math.sin(t * 73 + 1.3) * kerbAmp) * shakeAmt;
      sx = Math.sin(t * 59 + 0.7) * (kerbAmp * 0.7 + this.impact * 0.09) * shakeAmt;
      roll = Math.sin(t * 47) * (kerbAmp * 0.35 + this.impact * 0.03) * shakeAmt;
    }
    this.camera.position.copy(this.pos);
    this.camera.position.y += sy;
    this.camera.position.x += sx * 0.5;
    // The shake must not change where the camera looks at
    this.camera.lookAt(this.look);
    if (roll !== 0) this.camera.rotateZ(roll);

    // ---- Field of view: widens with speed (optional), plus a small kick on braking / accel ----
    const base = this.baseFov();
    let targetFov = base;
    if (feel.dynamicFov) {
      targetFov = base + clamp(absSpeed / 82, 0, 1) * 16;
    }
    if (feel.pull) targetFov += clamp(-this.accelSm, 0, 9) * 0.35;
    this.fov += (targetFov - this.fov) * (1 - Math.exp(-dt * 5));
    if (Math.abs(this.camera.fov - this.fov) > 0.02) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
  }
}
