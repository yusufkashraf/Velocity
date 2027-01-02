import type { CarConfig, TorquePoint } from './CarConfig';

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/** Crank + flywheel rotational inertia (kg·m²). Gives free revving real rise and fall time. */
const ENGINE_INERTIA = 0.22;
/** Launch clutch coupling while the pedal comes up: torque = K * slip (N·m, rad/s). */
const CLUTCH_GAIN = 0.67;
/** Time the driver takes to release the launch clutch pedal (s); after this the clutch locks. */
const CLUTCH_ENGAGE_TIME = 0.40;
/** Launch clutch torque capacity as a multiple of engine peak torque. */
const CLUTCH_CAPACITY = 1.25;
/** Rev limiter fuel-cut dwell (s): gives a visible and audible bounce at the redline. */
const LIMITER_CUT_TIME = 0.055;

/** Peak torque of the engine curve (N·m). */
function peakTorque(curve: TorquePoint[]): number {
  let m = 0;
  for (const p of curve) if (p.torque > m) m = p.torque;
  return Math.max(1, m);
}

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
  /** True before the start: gear engaged, clutch open, engine free to rev on the throttle. */
  clutchOpen = false;
  /** True while the launch clutch slips after the lights go out. */
  launchSlip = false;
  private launchTime = 0;
  /** Engine speed (rad/s) held when the lights went out, which sets the launch clutch torque. */
  private launchOmega = 0;
  private limiterTimer = 0;
  /** Short first-gear hold after the lights go out so wheelspin cannot trigger an early upshift. */
  private launchHold = 0;

  reset(cfg: CarConfig): void {
    this.gear = 1;
    this.rpm = cfg.engine.idleRpm;
    this.shiftTimer = 0;
    this.throttle = 0;
    this.limiter = false;
    this.engineTorque = 0;
    this.reverseTimer = 0;
    this.boost = 0;
    this.clutchOpen = false;
    this.launchSlip = false;
    this.launchTime = 0;
    this.launchHold = 0;
    this.limiterTimer = 0;
    this.wheelTorque[0] = this.wheelTorque[1] = this.wheelTorque[2] = this.wheelTorque[3] = 0;
  }

  /** Put the car in rolling-start formation: stationary in first gear with the clutch open. */
  prepareStart(cfg: CarConfig): void {
    this.reset(cfg);
    this.gear = 1;
    this.clutchOpen = true;
  }

  /** Lights out: close the clutch. It slips until engine and gearbox speeds match, then locks. */
  beginLaunch(): void {
    if (!this.clutchOpen && !this.launchSlip) return;
    this.clutchOpen = false;
    this.launchSlip = true;
    this.launchTime = 0;
    this.launchHold = 1.5;
    this.launchOmega = (this.rpm * 2 * Math.PI) / 60;
  }

  /** True for the short launch window after lights out (launch wheelspin traction falloff). */
  get launchWindow(): boolean {
    return this.launchHold > 0;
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

    // ---- Reverse gear selection (automatic mode only; off while the clutch is open / launching) ----
    if (this.clutchOpen || this.launchSlip) {
      this.reverseTimer = 0;
    } else if (this.auto && this.shiftTimer <= 0) {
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
    // With the clutch open (grid revving) or slipping (launch) the engine speed comes from its
    // own inertia below, not from the driven wheels. Once locked it follows the wheels as before.
    if (!this.clutchOpen && !this.launchSlip) {
      const rpmRaw = (drivenOmega * ratio * 60) / (2 * Math.PI);
      this.rpm = clamp(Math.max(rpmRaw, eng.idleRpm), eng.idleRpm, eng.redlineRpm + 250);
    }

    // ---- Shift logic (no shifts while the clutch is open or the launch clutch slips) ----
    if (this.launchHold > 0) this.launchHold -= dt;
    if (this.clutchOpen || this.launchSlip) {
      // held in first gear for the launch
    } else if (this.shiftTimer > 0) {
      this.shiftTimer -= dt;
    } else if (this.gear >= 1) {
      if (this.auto) {
        if (this.launchHold <= 0 && this.throttle > 0.1 && this.rpm > eng.upshiftRpm && this.gear < dt_.gears.length) {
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
    } else if (this.limiterTimer > 0 || this.rpm >= eng.redlineRpm) {
      // Fuel cut with a short dwell: rpm falls, then rises again when fuel returns, so the
      // limiter bounces visibly on the tacho and audibly in the engine note.
      if (this.limiterTimer <= 0) this.limiterTimer = LIMITER_CUT_TIME;
      this.limiterTimer -= dt;
      this.limiter = true;
      engineTorque = -friction;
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

    // ---- Clutch open (pre-start): free-revving engine on its own inertia ----
    if (this.clutchOpen) {
      const omegaE = (this.rpm * 2 * Math.PI) / 60;
      const omegaNext = omegaE + (engineTorque / ENGINE_INERTIA) * dt;
      this.rpm = clamp((omegaNext * 60) / (2 * Math.PI), eng.idleRpm, eng.redlineRpm + 250);
      this.wheelTorque[0] = this.wheelTorque[1] = this.wheelTorque[2] = this.wheelTorque[3] = 0;
      return;
    }

    // ---- Launch clutch (slipping): transfers torque between the engine inertia and the wheels ----
    let driveTorque = engineTorque;
    let clutchKick = 0;
    if (this.launchSlip) {
      this.launchTime += dt;
      const omegaE = (this.rpm * 2 * Math.PI) / 60;
      const omegaIn = drivenOmega * ratio;
      // Partially released launch clutch: the torque it feeds to the gearbox grows with the
      // speed difference between the held launch revs and the gearbox input, so low launch
      // revs bog, the torque band hooks up, and high revs break traction. Traction control
      // cuts engine torque, which limits the torque going through the slipping clutch.
      const slip = this.launchOmega - omegaIn;
      const peak = peakTorque(eng.torqueCurve);
      const tm = ctrl.torqueMul ?? 1;
      // A fuel cut at the limiter also drops the torque going through the slipping clutch, so
      // holding the limiter as the lights go out is punished rather than rewarded.
      const avail = this.limiter ? 0 : 1;
      const cap = peak * CLUTCH_CAPACITY * tm * avail;
      const raw = CLUTCH_GAIN * slip * tm * avail;
      const clutchT = slip >= 0 ? Math.max(0, Math.min(cap, raw)) : Math.min(0, Math.max(-cap, raw));
      // Re-solve engine speed with the clutch torque load
      const omegaNext = omegaE + ((engineTorque - clutchT) / ENGINE_INERTIA) * dt;
      this.rpm = clamp((omegaNext * 60) / (2 * Math.PI), eng.idleRpm, eng.redlineRpm + 250);
      driveTorque = clutchT;
      if (this.launchTime >= CLUTCH_ENGAGE_TIME) {
        this.launchSlip = false;
        const rpmRaw = (drivenOmega * ratio * 60) / (2 * Math.PI);
        this.rpm = clamp(Math.max(rpmRaw, eng.idleRpm), eng.idleRpm, eng.redlineRpm + 250);
      }
    }

    const totalWheelTorque = driveTorque * ratio * dt_.efficiency + clutchKick;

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
