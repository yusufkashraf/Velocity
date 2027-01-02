import type { CarConfig, TorquePoint } from './CarConfig';

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/** Linearly interpolate the engine torque curve (N·m at crank) for an engine speed in rpm. */
function sampleTorque(curve: TorquePoint[], rpm: number): number {
  if (rpm <= curve[0].rpm) return curve[0].torque;
  for (let i = 1; i < curve.length; i++) {
    if (rpm <= curve[i].rpm) {
      const a = curve[i - 1];
      const b = curve[i];
      const t = (rpm - a.rpm) / (b.rpm - a.rpm);
      return a.torque + (b.torque - a.torque) * t;
    }
  }
  return curve[curve.length - 1].torque;
}

export interface DrivetrainControl {
  /** Pedal in the current driving direction (0..1) */
  throttle: number;
  /** Traction-control torque multiplier on positive engine torque (0..1) */
  torqueMul?: number;
  /** Brake pedal in the current driving direction (0..1) */
  brake: number;
  /** Raw forward request (W key) */
  rawThrottle: number;
  /** Raw reverse request (S key) */
  rawBrake: number;
  /** Forward speed of the car (m/s) */
  speed: number;
  shiftUp: boolean;
  shiftDown: boolean;
  toggleAuto: boolean;
}

/**
 * Engine + gearbox + differential.
 * Wheel order matches the car: FL, FR, RL, RR.
 */
export class Drivetrain {
  rpm = 900;
  /** -1 = reverse, 1..gears.length = forward gears */
  gear = 1;
  auto = true;
  shiftTimer = 0;
  /** Engine output multiplier (damage trims this slightly; 1 = healthy). */
  powerMul = 1;
  /** Smoothed throttle actually delivered to the engine (0..1) */
  throttle = 0;
  /** True while the rev limiter cuts fuel */
  limiter = false;
  /** Engine torque after throttle/friction (N·m at crank) */
  engineTorque = 0;
  /** Torque delivered to each wheel (N·m), FL FR RL RR */
  wheelTorque: [number, number, number, number] = [0, 0, 0, 0];
  private reverseTimer = 0;
  /** Turbo boost pressure state (0..1, smoothed; 1 = full boost for the current rpm/throttle) */
  private boost = 0;

  reset(cfg: CarConfig): void {
    this.gear = 1;
    this.rpm = cfg.engine.idleRpm;
    this.shiftTimer = 0;
    this.throttle = 0;
    this.limiter = false;
    this.engineTorque = 0;
    this.reverseTimer = 0;
    this.boost = 0;
    this.wheelTorque[0] = this.wheelTorque[1] = this.wheelTorque[2] = this.wheelTorque[3] = 0;
  }

  gearRatio(cfg: CarConfig): number {
    return this.gear === -1 ? -cfg.drivetrain.reverseRatio : cfg.drivetrain.gears[this.gear - 1];
  }

  get displayGear(): string {
    return this.gear === -1 ? 'R' : String(this.gear);
  }

  update(dt: number, cfg: CarConfig, ctrl: DrivetrainControl, omegas: [number, number, number, number]): void {
    const eng = cfg.engine;
    const dt_ = cfg.drivetrain;

    if (ctrl.toggleAuto) {
      this.auto = !this.auto;
      this.reverseTimer = 0;
    }

    // ---- Reverse gear selection (automatic mode only) ----
    if (this.auto && this.shiftTimer <= 0) {
      if (this.gear === 1 && ctrl.rawBrake > 0.5 && ctrl.speed <= 0.4) {
        this.reverseTimer += dt;
        if (this.reverseTimer > 0.4) {
          this.gear = -1;
          this.shiftTimer = eng.shiftDelay;
          this.reverseTimer = 0;
        }
      } else if (this.gear === -1 && ctrl.rawThrottle > 0.3 && ctrl.speed >= -2.0) {
        // Pressing forward while still rolling back slowly (up to ~7 km/h) hands over to
        // first gear straight away instead of waiting for the car to stop.
        this.gear = 1;
        this.shiftTimer = eng.shiftDelay;
        this.reverseTimer = 0;
      } else {
        this.reverseTimer = 0;
      }
    } else {
      this.reverseTimer = 0;
    }

    // ---- Smoothed pedal ----
    const targetThrottle = clamp(ctrl.throttle, 0, 1);
    const rate = targetThrottle > this.throttle ? 8 : 14;
    this.throttle += clamp(targetThrottle - this.throttle, -rate * dt, rate * dt);

    // ---- Engine speed from the driven wheels (clutch locked) ----
    let drivenOmega: number;
    if (dt_.layout === 'RWD') drivenOmega = (omegas[2] + omegas[3]) * 0.5;
    else if (dt_.layout === 'FWD') drivenOmega = (omegas[0] + omegas[1]) * 0.5;
    else drivenOmega = ((omegas[0] + omegas[1]) * 0.5 * dt_.awdFrontBias + (omegas[2] + omegas[3]) * 0.5 * (1 - dt_.awdFrontBias));

    const ratio = this.gearRatio(cfg) * dt_.finalDrive;
    const rpmRaw = (drivenOmega * ratio * 60) / (2 * Math.PI);
    this.rpm = clamp(Math.max(rpmRaw, eng.idleRpm), eng.idleRpm, eng.redlineRpm + 250);

    // ---- Shift logic ----
    if (this.shiftTimer > 0) {
      this.shiftTimer -= dt;
    } else if (this.gear >= 1) {
      if (this.auto) {
        if (this.throttle > 0.1 && this.rpm > eng.upshiftRpm && this.gear < dt_.gears.length) {
          this.gear++;
          this.shiftTimer = eng.shiftDelay;
        } else if (this.gear > 1 && this.rpm < eng.downshiftRpm) {
          this.gear--;
          this.shiftTimer = eng.shiftDelay;
        }
      } else {
        if (ctrl.shiftUp) {
          if (this.gear < dt_.gears.length) {
            this.gear++;
            this.shiftTimer = eng.shiftDelay;
          }
        } else if (ctrl.shiftDown) {
          if (this.gear > 1) {
            this.gear--;
            this.shiftTimer = eng.shiftDelay;
          }
        }
      }
    }

    // ---- Engine torque ----
    const curveTorque = sampleTorque(eng.torqueCurve, this.rpm);
    const friction = eng.frictionBase + eng.frictionPerRpm * this.rpm;
    let engineTorque: number;
    this.limiter = false;
    if (this.shiftTimer > 0) {
      engineTorque = 0;
    } else if (this.rpm >= eng.redlineRpm) {
      engineTorque = -friction;
      this.limiter = true;
    } else {
      // Turbo boost build: the curve is the full-boost steady-state torque. Boost rises toward
      // the throttle/rpm target with a time constant (no anti-lag: it must build after a lift or
      // a gearshift) and decays when the throttle closes.
      let turboMul = 1;
      const turbo = eng.turbo;
      if (turbo) {
        const spool = clamp((this.rpm - turbo.thresholdRpm) / Math.max(1, turbo.spoolRpm - turbo.thresholdRpm), 0.3, 1);
        const target = this.throttle * spool;
        const k = 1 - Math.exp(-dt / Math.max(0.02, turbo.lag));
        this.boost += (target - this.boost) * k;
        if (target > 0.02) turboMul = 0.55 + 0.45 * clamp(this.boost / target, 0, 1);
        else turboMul = 0.55;
      }
      engineTorque = this.throttle * curveTorque * turboMul - (1 - this.throttle) * friction;
      // Traction control scales the positive engine torque only: it limits drive without ever
      // turning throttle into engine braking (which would stop the car pulling away).
      const tm = ctrl.torqueMul ?? 1;
      // Idle governor keeps the engine running at idle speed.
      if (this.rpm <= eng.idleRpm + 60 && engineTorque < 0) engineTorque = 0;
      if (engineTorque > 0) engineTorque *= this.powerMul * tm;
      else if (tm < 1 && this.throttle > 0.05) engineTorque = 0;
    }
    this.engineTorque = engineTorque;

    const totalWheelTorque = engineTorque * ratio * dt_.efficiency;

    // ---- Differential split ----
    this.wheelTorque[0] = this.wheelTorque[1] = this.wheelTorque[2] = this.wheelTorque[3] = 0;
    const split = (torque: number, wl: number, wr: number): [number, number] => {
      if (cfg.drivetrain.diff.type === 'open') return [torque * 0.5, torque * 0.5];
      const diff = wl - wr;
      let bias = clamp(cfg.drivetrain.diff.lsdRate * diff, -cfg.drivetrain.diff.lsdMax, cfg.drivetrain.diff.lsdMax);
      // An LSD cannot push more than the axle torque itself without reversing a wheel.
      const cap = Math.abs(torque) * 0.5 + 60;
      bias = clamp(bias, -cap, cap);
      // Torque moves away from the faster wheel toward the slower one.
      return [torque * 0.5 - bias, torque * 0.5 + bias];
    };

    if (dt_.layout === 'RWD') {
      const [l, r] = split(totalWheelTorque, omegas[2], omegas[3]);
      this.wheelTorque[2] = l;
      this.wheelTorque[3] = r;
    } else if (dt_.layout === 'FWD') {
      const [l, r] = split(totalWheelTorque, omegas[0], omegas[1]);
      this.wheelTorque[0] = l;
      this.wheelTorque[1] = r;
    } else {
      const front = totalWheelTorque * dt_.awdFrontBias;
      const rear = totalWheelTorque * (1 - dt_.awdFrontBias);
      const [fl, fr] = split(front, omegas[0], omegas[1]);
      const [rl, rr] = split(rear, omegas[2], omegas[3]);
      this.wheelTorque[0] = fl;
      this.wheelTorque[1] = fr;
      this.wheelTorque[2] = rl;
      this.wheelTorque[3] = rr;
    }
  }
}
