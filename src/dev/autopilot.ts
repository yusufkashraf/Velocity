import type { Car, CarInput } from '../vehicles/Car';
import type { CarConfig } from '../vehicles/CarConfig';
import type { Track } from '../tracks/Track';

export interface AutopilotOptions {
  /** Lateral acceleration the driver dares to use (m/s²). Default 6.8 */
  latAccel?: number;
  /** Braking deceleration the driver plans with (m/s²). Default 5.5 */
  brakeDecel?: number;
  /** Hard speed cap (m/s). Default 95 */
  vMax?: number;
  /** Lateral offset from the centreline for the racing line (m). Default 0 */
  lineOffset?: number;
}

/**
 * Simple pure-pursuit autopilot for track tests: steers at a look-ahead point on the
 * centreline and limits speed from the curvature ahead (braking-distance anticipation
 * over the whole braking distance of the current speed).
 */
export class Autopilot {
  private readonly latAccel: number;
  private readonly brakeDecel: number;
  private readonly vMax: number;
  private readonly lineOffset: number;
  /** Last computed speed target (m/s), for tests / telemetry */
  lastTarget = 0;
  /** Heading error gain and cross-track gain */
  private readonly headGain = 1.35;
  private readonly crossGain = 0.9;

  constructor(
    private readonly track: Track,
    private readonly cfg: CarConfig,
    opts: AutopilotOptions = {},
  ) {
    this.latAccel = opts.latAccel ?? 7.2;
    this.brakeDecel = opts.brakeDecel ?? 5.5;
    this.vMax = opts.vMax ?? 95;
    this.lineOffset = opts.lineOffset ?? 0;
  }

  /** Compute the control input for this physics step. */
  control(car: Car, idx: number): CarInput {
    const track = this.track;
    const N = track.sampleCount;
    const samples = track.samples;
    const spacing = track.spacing;
    const speed = Math.max(0, car.speed);
    const t = car.body.translation();
    const q = car.body.rotation();
    // Car forward (-Z) and right (+X) in world space
    const qx = q.x, qy = q.y, qz = q.z, qw = q.w;
    const fwdX = -(2 * (qx * qz + qw * qy));
    const fwdZ = -(1 - 2 * (qx * qx + qy * qy));
    const rightX = 1 - 2 * (qy * qy + qz * qz);
    const rightZ = 2 * (qx * qz - qw * qy);

    // ---- Speed target from the curvature ahead over the full braking distance ----
    const brakeDist = (speed * speed) / (2 * this.brakeDecel);
    const horizon = Math.round(Math.min(480, 20 + brakeDist * 1.15) / spacing);
    const step = Math.max(1, Math.round(2.0 / spacing));
    let target = this.vMax;
    for (let k = 0; k <= horizon; k += step) {
      const s = samples[(idx + k) % N];
      const kappa = Math.abs(s.curvature);
      if (kappa < 5e-4) continue;
      // Allow a little more lateral acceleration on banked corners
      const vCorner = Math.sqrt((this.latAccel * (1 + Math.abs(s.bank) * 4)) / kappa);
      const dist = k * spacing;
      const vAllowed = Math.sqrt(vCorner * vCorner + 2 * this.brakeDecel * dist);
      if (vAllowed < target) target = vAllowed;
    }
    this.lastTarget = target;

    let throttle = 0;
    let brake = 0;
    if (speed > target + 0.15) {
      brake = Math.min(1, 0.15 + (speed - target) * 0.85);
      throttle = 0;
    } else if (speed > target - 0.8) {
      throttle = 0.2;
    } else {
      throttle = Math.max(0.2, Math.min(1, 0.5 + (target - speed) * 0.6));
    }

    // ---- Stanley-style steering: curvature feed-forward + heading / lateral error feedback ----
    // All angles are positive to the RIGHT.
    const cur = samples[idx];
    const ahead = samples[(idx + Math.max(1, Math.round((2 + speed * 0.22) / spacing))) % N];
    const kappaAhead = (cur.curvature * 0.45 + ahead.curvature * 0.55) * (1 + 0.0);
    const wheelFF = Math.atan(this.cfg.wheelbase * kappaAhead);
    // Car heading (positive to the right) and track heading
    const yawCar = Math.atan2(fwdX, -fwdZ);
    const yawTrack = Math.atan2(cur.tx, -cur.tz);
    let headingErr = yawCar - yawTrack;
    while (headingErr > Math.PI) headingErr -= Math.PI * 2;
    while (headingErr < -Math.PI) headingErr += Math.PI * 2;
    // Lateral offset to the RIGHT of the centreline (s.rx/s.rz points to the LEFT)
    const eRight = -((t.x - cur.x) * cur.rx + (t.z - cur.z) * cur.rz) - this.lineOffset;
    const crossTrack = Math.atan((this.crossGain * eRight) / (speed + 2.5));
    let wheelAngle = wheelFF - headingErr * this.headGain - crossTrack;
    // Steering lock reduces with speed in the car, so scale by the actual rack limit
    const sc = this.cfg.steering;
    const limit = sc.maxAngle * (1 - sc.speedReduction * Math.min(1, car.speedAbs / sc.speedLimit));
    wheelAngle = Math.max(-limit, Math.min(limit, wheelAngle));
    const steer = Math.max(-1, Math.min(1, wheelAngle / Math.max(0.05, limit)));
    void rightX; void rightZ;

    return { throttle, brake, steer, handbrake: false, shiftUp: false, shiftDown: false, toggleAuto: false };
  }
}
