import RAPIER from '@dimforge/rapier3d';
import { Quaternion, Vector3 } from 'three';
import { carDerived, COMPOUND_GRIP, defaultSetup, SUSPENSION_SCALE, type CarConfig, type CarSetup } from './CarConfig';
import { Drivetrain } from './Drivetrain';
import { SURFACES, type SurfaceDef } from '../engine/Surface';

/**
 * Wheel-based vehicle physics.
 *
 * Units: metres, kilograms, seconds, newtons, newton-metres, radians.
 * The chassis is a Rapier rigid body. Everything else — suspension, tyres, drivetrain,
 * aero — is computed here and applied as impulses at the right points each fixed step.
 */

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const moveToward = (cur: number, target: number, maxDelta: number) => {
  const d = target - cur;
  if (d > maxDelta) return cur + maxDelta;
  if (d < -maxDelta) return cur - maxDelta;
  return target;
};

/**
 * Simplified Pacejka "magic formula".
 * slip: slip ratio (longitudinal) or tan(slip angle) (lateral); D: peak force (N).
 */
function magicFormula(slip: number, B: number, C: number, D: number, E: number): number {
  const x = B * slip;
  return D * Math.sin(C * Math.atan(x - E * (x - Math.atan(x))));
}

export interface CarInput {
  throttle: number;
  brake: number;
  /** -1 left .. +1 right */
  steer: number;
  handbrake: boolean;
  shiftUp: boolean;
  shiftDown: boolean;
  toggleAuto: boolean;
}

export interface WheelState {
  mount: Vector3;
  mountWorld: Vector3;
  isFront: boolean;
  isDriven: boolean;
  radius: number;
  /** Wheel angular velocity (rad/s), positive = rolling forward */
  omega: number;
  spinAngle: number;
  compression: number;
  contact: boolean;
  contactPoint: Vector3;
  center: Vector3;
  /** Normal load from suspension + anti-roll bar (N) */
  fz: number;
  /** Suspension force applied to the chassis, including ARB (N) */
  springForce: number;
  /** Tyre longitudinal force in the wheel frame (N, positive = forward) */
  fx: number;
  /** Tyre lateral force in the wheel frame (N, positive = right) */
  fy: number;
  slipRatio: number;
  slipAngle: number;
  brakeT: number;
  surface: SurfaceDef;

  // Per-step intermediates
  /** Contact patch velocity along the wheel forward axis (m/s) */
  vLong: number;
  /** Contact patch velocity along the wheel right axis (m/s) */
  vLat: number;
  /** Slip denominator: max(|vLong|, 2.0) keeps low-speed slip bounded */
  denom: number;
  /** Friction circle radius (N) */
  peak: number;
  /** Lateral force before the combined-slip clip (N) */
  fyRaw: number;
  /** Rolling resistance force opposing travel (N) */
  rollRes: number;
  wfX: number;
  wfY: number;
  wfZ: number;
  wrX: number;
  wrY: number;
  wrZ: number;
}

interface WheelSnapshot {
  center: Vector3;
  spinAngle: number;
  steer: number;
}

interface CarSnapshot {
  pos: Vector3;
  quat: Quaternion;
  wheels: WheelSnapshot[];
}

// ---- scratch objects (no per-step allocation) ----
const UP = new Vector3(0, 1, 0);
const X_AXIS = new Vector3(1, 0, 0);
const _rel = new Vector3();
const _v = new Vector3();
const _tmp = new Vector3();
const _imp = new Vector3();
const _qYaw = new Quaternion();
const _qSpin = new Quaternion();
const _qPose = new Quaternion();
const _ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
const _probeRay = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });

export class Car {
  readonly cfg: CarConfig;
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  wheels: WheelState[];
  drivetrain = new Drivetrain();
  /** Live setup: brake bias, suspension preset, tyre compound, assists and gearbox mode */
  setup: CarSetup;

  // Setup-derived factors, refreshed by applySetup()
  private springScale = 1;
  private damperScale = 1;
  private arbScale = 1;
  private gripMul = 1;

  /** Distance from strut top to ground when the wheel just touches (restLength + radius) */
  private readonly maxRay: number;
  private readonly staticFrontLoad: number;
  private readonly staticRearLoad: number;
  private readonly aeroPointFront = new Vector3();
  private readonly aeroPointRear = new Vector3();

  // Live state (telemetry)
  speed = 0;
  speedAbs = 0;
  steerAngle = 0;
  absActive = false;
  tcActive = false;
  escActive = false;
  /** Pedal brake input applied in the last step (0..1) — drives the brake lights */
  brakePedal = 0;
  handbrakeOn = false;
  /** Extra brake torque fraction per wheel from stability control (0..1) */
  escBrake: [number, number, number, number] = [0, 0, 0, 0];
  /** Traction-control drive torque cap per wheel (N·m), limited by the friction-circle headroom. */
  private tcCap: [number, number, number, number] = [Infinity, Infinity, Infinity, Infinity];
  /** Surface conditions from the weather (neutral = dry, full grip). Set by DriveSession. */
  weather = { asphaltGrip: 1, offGrip: 1, snowGrip: 1, rollingAdd: 0 };
  /** Tyre wear grip multiplier (1 = new tyre, lower = worn). Set by DriveSession. */
  wearGrip = 1;
  /** Extra aero drag multiplier from body damage (1 = as new, up to 1.5). Set by DriveSession. */
  dragMul = 1;
  /** Steering pull from damage in radians at the road wheels (+ = right). Set by DriveSession. */
  steerPull = 0;
  /** Flat tyres FL FR RL RR: lower grip and extra rolling drag. Set by DriveSession. */
  flatTyres: [boolean, boolean, boolean, boolean] = [false, false, false, false];

  private readonly _pos = new Vector3();
  private readonly _quat = new Quaternion();
  private readonly _linvel = new Vector3();
  private readonly _angvel = new Vector3();
  private readonly _fwd = new Vector3();
  private readonly _right = new Vector3();
  private readonly _groundN = new Vector3(0, 1, 0);

  private prevSnap: CarSnapshot;
  private curSnap: CarSnapshot;

  constructor(cfg: CarConfig, world: RAPIER.World) {
    this.cfg = cfg;
    const s = cfg.suspension;
    this.maxRay = s.restLength + cfg.wheelRadius;
    const derived = carDerived(cfg);
    this.staticFrontLoad = derived.staticFrontCorner;
    this.staticRearLoad = derived.staticRearCorner;

    // Distance from CoG to each axle
    const toFront = cfg.wheelbase * (1 - cfg.frontWeight);
    const toRear = cfg.wheelbase * cfg.frontWeight;
    const halfTrack = cfg.trackWidth * 0.5;

    const layout = cfg.drivetrain.layout;
    const makeWheel = (x: number, z: number, isFront: boolean): WheelState => ({
      mount: new Vector3(x, cfg.strutTopY, z),
      mountWorld: new Vector3(),
      isFront,
      isDriven: isFront ? layout === 'FWD' || layout === 'AWD' : layout === 'RWD' || layout === 'AWD',
      radius: cfg.wheelRadius,
      omega: 0,
      spinAngle: 0,
      compression: 0,
      contact: false,
      contactPoint: new Vector3(),
      center: new Vector3(x, cfg.cogHeight - s.restLength, z),
      fz: 0,
      springForce: 0,
      fx: 0,
      fy: 0,
      slipRatio: 0,
      slipAngle: 0,
      brakeT: 0,
      surface: SURFACES.asphalt,
      vLong: 0,
      vLat: 0,
      denom: 1,
      peak: 0,
      fyRaw: 0,
      rollRes: 0,
      wfX: 0,
      wfY: 0,
      wfZ: 0,
      wrX: 0,
      wrY: 0,
      wrZ: 0,
    });

    // FL, FR, RL, RR
    this.wheels = [
      makeWheel(-halfTrack, -toFront, true),
      makeWheel(halfTrack, -toFront, true),
      makeWheel(-halfTrack, toRear, false),
      makeWheel(halfTrack, toRear, false),
    ];

    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(0, cfg.cogHeight, 0)
      .setCanSleep(false)
      .setCcdEnabled(true)
      .setLinearDamping(0)
      .setAngularDamping(0.02);
    this.body = world.createRigidBody(bodyDesc);

    // Collision box sits inside the outer body with ground clearance, so normal suspension
    // pitch and roll never scrape the road; it only touches when the car really tips over
    // or lands on another object.
    const colliderDesc = RAPIER.ColliderDesc.cuboid(cfg.width * 0.5 - 0.02, 0.2, cfg.length * 0.5 - 0.35)
      .setTranslation(0, -0.03, 0)
      .setMass(cfg.mass)
      .setFriction(0.25)
      .setRestitution(0.05);
    this.collider = world.createCollider(colliderDesc, this.body);

    const emptyWheel = (): WheelSnapshot => ({ center: new Vector3(), spinAngle: 0, steer: 0 });
    const emptySnap = (): CarSnapshot => ({
      pos: new Vector3(),
      quat: new Quaternion(),
      wheels: [emptyWheel(), emptyWheel(), emptyWheel(), emptyWheel()],
    });
    this.prevSnap = emptySnap();
    this.curSnap = emptySnap();
    this.saveSnapshot();
    this.syncPrevToCur();

    // Aero force application points in body space (at axle height)
    this.aeroPointFront.set(0, 0, -toFront);
    this.aeroPointRear.set(0, 0, toRear);

    this.setup = defaultSetup(cfg);
    this.applySetup();
  }

  /** Change one or more setup values; they take effect on the next physics step. */
  setSetup(partial: Partial<CarSetup>): void {
    this.setup = { ...this.setup, ...partial };
    this.applySetup();
  }

  private applySetup(): void {
    const [s, d, a] = SUSPENSION_SCALE[this.setup.suspension];
    this.springScale = s;
    this.damperScale = d;
    this.arbScale = a;
    this.gripMul = COMPOUND_GRIP[this.setup.compound];
    this.setup.brakeBias = clamp(this.setup.brakeBias, 0.45, 0.82);
    // The gearbox mode lives in the drivetrain; keep setup.transmission in sync here.
    this.drivetrain.auto = this.setup.transmission === 'auto';
  }

  /** Teleport the car to a pose and clear all motion. */
  resetPose(pos: Vector3, quat: Quaternion): void {
    this.body.setTranslation({ x: pos.x, y: pos.y, z: pos.z }, true);
    this.body.setRotation({ x: quat.x, y: quat.y, z: quat.z, w: quat.w }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.steerAngle = 0;
    this.speed = 0;
    this.speedAbs = 0;
    this._groundN.set(0, 1, 0);
    this.absActive = false;
    this.tcActive = false;
    this.drivetrain.reset(this.cfg);
    for (const w of this.wheels) {
      w.omega = 0;
      w.spinAngle = 0;
      w.compression = 0;
      w.fx = 0;
      w.fy = 0;
      w.fz = 0;
      w.contact = false;
    }
    this.saveSnapshot();
    this.syncPrevToCur();
  }

  /**
   * Longitudinal tyre force for a candidate wheel speed, clipped to the friction circle
   * together with the current lateral force, plus rolling resistance.
   */
  private tyreFx(w: WheelState, omega: number): number {
    const t = this.cfg.tires;
    const slip = (omega * w.radius - w.vLong) / w.denom;
    let fx = magicFormula(slip, t.longB, t.longC, w.peak, t.longE);
    const fyMag = Math.abs(w.fyRaw);
    const fxMax = fyMag >= w.peak ? 0 : Math.sqrt(w.peak * w.peak - fyMag * fyMag);
    if (fx > fxMax) fx = fxMax;
    else if (fx < -fxMax) fx = -fxMax;
    return fx - w.rollRes;
  }

  /** dFx/d(slip ratio) at a candidate wheel speed (N per unit slip). */
  private tyreSlipStiffness(w: WheelState, omega: number): number {
    const t = this.cfg.tires;
    const h = 1e-3;
    const s = (omega * w.radius - w.vLong) / w.denom;
    const d =
      (magicFormula(s + h, t.longB, t.longC, w.peak, t.longE) - magicFormula(s - h, t.longB, t.longC, w.peak, t.longE)) /
      (2 * h);
    return Math.max(0, d);
  }

  /**
   * Solve the wheel spin equation for the new wheel speed:
   *   Iw (ω - ω0) / dt = driveTorque - r · Fx(ω)
   * Newton iterations on the scalar equation; Fx has a steep low-speed slope,
   * so an explicit update would chatter between locking and spinning.
   */
  private solveWheelSpin(w: WheelState, w0: number, drive: number, dt: number): number {
    const Iw = this.cfg.wheelInertia;
    const r = w.radius;
    const inv = Iw / dt;
    let omega = w0;
    const rolling = w.vLong / r;
    // If the previous step left the wheel deep past the peak of the force curve (locked or
    // spinning far beyond the road speed), restart the Newton solve from the rolling speed so
    // it cannot stay trapped in the oscillating tail of the magic formula.
    if (Math.abs(w0 - rolling) > 0.6 * Math.max(1, w.denom / r)) omega = rolling;
    const limit = Math.abs(w.vLong) / r + 60;
    for (let it = 0; it < 6; it++) {
      const fx = this.tyreFx(w, omega);
      const dFdSlip = this.tyreSlipStiffness(w, omega);
      const g = inv * (omega - w0) - drive + r * fx;
      const gp = inv + (r * r * dFdSlip) / w.denom;
      omega -= g / Math.max(gp, inv * 0.5);
      if (omega > limit) omega = limit;
      else if (omega < -limit) omega = -limit;
    }
    // A wheel on a car moving forward never rotates backwards: a negative speed here is a
    // locked wheel, and its drag must not stop the car after the brakes are released.
    if (w.vLong >= 0 && omega < 0) omega = 0;
    return omega;
  }

  /** Advance the vehicle physics by one fixed step. */
  step(dt: number, input: CarInput, world: RAPIER.World, surfaceOf: (handle: number) => SurfaceDef): void {
    const cfg = this.cfg;
    const susp = cfg.suspension;
    const tires = cfg.tires;
    const body = this.body;
    const wheels = this.wheels;

    // ---- 0. Read chassis state ----
    const t = body.translation();
    const r = body.rotation();
    this._pos.set(t.x, t.y, t.z);
    this._quat.set(r.x, r.y, r.z, r.w);
    const lv = body.linvel();
    const av = body.angvel();
    this._linvel.set(lv.x, lv.y, lv.z);
    this._angvel.set(av.x, av.y, av.z);

    // Ground plane under the car: probe the ground normal so slopes and banking work.
    const groundN = this._groundN;
    _probeRay.origin.x = t.x;
    _probeRay.origin.y = t.y;
    _probeRay.origin.z = t.z;
    const probe = world.castRayAndGetNormal(_probeRay, 6, true, undefined, undefined, undefined, body);
    if (probe) {
      const n = probe.normal;
      const ny = n.y >= 0 ? n.y : -n.y;
      const targetX = n.y >= 0 ? n.x : -n.x;
      const targetZ = n.y >= 0 ? n.z : -n.z;
      groundN.x += (targetX - groundN.x) * 0.35;
      groundN.y += (ny - groundN.y) * 0.35;
      groundN.z += (targetZ - groundN.z) * 0.35;
      groundN.normalize();
    }

    // Body axes projected onto the ground plane (tangent plane of the ground normal).
    const fwd = this._fwd.set(0, 0, -1).applyQuaternion(this._quat);
    fwd.addScaledVector(groundN, -fwd.dot(groundN));
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1);
    fwd.normalize();
    const right = this._right.crossVectors(fwd, groundN);
    right.normalize();

    const speedFwd = this._linvel.dot(fwd);
    this.speed = speedFwd;
    this.speedAbs = this._linvel.length();

    // ---- 1. Steering rack with a speed-sensitive lock limit ----
    const sc = cfg.steering;
    const angleLimit = sc.maxAngle * (1 - sc.speedReduction * clamp(this.speedAbs / sc.speedLimit, 0, 1));
    // Damage can pull the steering to one side; the pull stays small enough to steer against
    const targetSteer = input.steer * angleLimit + this.steerPull;
    this.steerAngle = moveToward(this.steerAngle, targetSteer, 3.4 * dt); // rad/s at the road wheels

    // ---- 2. Per-wheel raycast suspension ----
    for (let i = 0; i < 4; i++) {
      const w = wheels[i];
      w.mountWorld.copy(w.mount).applyQuaternion(this._quat).add(this._pos);
      _ray.origin.x = w.mountWorld.x;
      _ray.origin.y = w.mountWorld.y;
      _ray.origin.z = w.mountWorld.z;
      _ray.dir.x = 0;
      _ray.dir.y = -1;
      _ray.dir.z = 0;

      const hit = world.castRay(_ray, this.maxRay, true, undefined, undefined, undefined, body);
      w.contact = false;
      w.fz = 0;
      w.compression = 0;
      w.springForce = 0;

      if (hit) {
        const d = hit.timeOfImpact; // distance strut top -> ground along the ray (m)
        w.contact = true;

        // Compression: how far the spring is squashed from full droop (m)
        let comp = this.maxRay - d;
        let bump = 0;
        if (comp > susp.travel) {
          bump = (comp - susp.travel) * susp.bumpStopRate;
          comp = susp.travel;
        }
        if (comp < 0) comp = 0;
        w.compression = comp;

        w.contactPoint.set(w.mountWorld.x, w.mountWorld.y - d, w.mountWorld.z);
        w.center.set(w.mountWorld.x, w.mountWorld.y - (d - w.radius), w.mountWorld.z);
        w.surface = surfaceOf(hit.collider.handle);

        // Strut-top velocity along the strut axis
        _rel.subVectors(w.mountWorld, this._pos);
        _v.crossVectors(this._angvel, _rel).add(this._linvel);
        const vn = _v.y; // + = moving up (rebound), - = moving down (compression)

        const springK = (w.isFront ? susp.springFront : susp.springRear) * this.springScale;
        const damper =
          (vn < 0 ? (w.isFront ? susp.damperCompFront : susp.damperCompRear) : w.isFront ? susp.damperRebFront : susp.damperRebRear) *
          this.damperScale;
        let force = springK * comp + bump - damper * vn;
        if (force < 0) force = 0; // a strut cannot pull the wheel off the ground
        w.springForce = force;
        w.fz = force;
      } else {
        w.center.copy(w.mountWorld);
        w.center.y -= susp.restLength;
        w.surface = SURFACES.asphalt;
      }
    }

    // ---- 3. Anti-roll bars (left/right pairs) ----
    for (let axle = 0; axle < 2; axle++) {
      const left = wheels[axle * 2];
      const rightW = wheels[axle * 2 + 1];
      const kArb = (left.isFront ? susp.arbFront : susp.arbRear) * this.arbScale;
      const arbForce = kArb * (left.compression - rightW.compression);
      left.springForce += arbForce;
      rightW.springForce -= arbForce;
    }
    for (let i = 0; i < 4; i++) {
      const w = wheels[i];
      w.fz = Math.max(0, w.springForce);
    }

    // ---- 4. Apply suspension forces at the strut tops ----
    for (let i = 0; i < 4; i++) {
      const w = wheels[i];
      if (w.springForce === 0) continue;
      _imp.set(0, w.springForce * dt, 0);
      body.applyImpulseAtPoint(_imp, w.mountWorld, true);
    }

    // ---- 5. Tyre state: slip, friction circle, lateral force ----
    for (let i = 0; i < 4; i++) {
      const w = wheels[i];
      w.fx = 0;
      w.fy = 0;
      w.fyRaw = 0;
      w.slipRatio = 0;
      w.slipAngle = 0;
      w.peak = 0;
      w.rollRes = 0;
      if (!w.contact || w.fz <= 0) {
        w.vLong = 0;
        w.vLat = 0;
        w.denom = 1;
        continue;
      }

      const delta = w.isFront ? this.steerAngle : 0;
      const cd = Math.cos(delta);
      const sd = Math.sin(delta);
      // Wheel frame on the ground plane
      w.wfX = fwd.x * cd + right.x * sd;
      w.wfY = fwd.y * cd + right.y * sd;
      w.wfZ = fwd.z * cd + right.z * sd;
      w.wrX = right.x * cd - fwd.x * sd;
      w.wrY = right.y * cd - fwd.y * sd;
      w.wrZ = right.z * cd - fwd.z * sd;

      // Contact patch velocity: v + ω × r
      _rel.subVectors(w.contactPoint, this._pos);
      _v.crossVectors(this._angvel, _rel).add(this._linvel);
      w.vLong = _v.x * w.wfX + _v.y * w.wfY + _v.z * w.wfZ;
      w.vLat = _v.x * w.wrX + _v.y * w.wrY + _v.z * w.wrZ;
      w.denom = Math.max(Math.abs(w.vLong), 2.0);

      // Slip ratio κ = (ω·r - v) / |v| ; slip angle α = atan2(v_lat, |v_long|)
      w.slipRatio = (w.omega * w.radius - w.vLong) / w.denom;
      w.slipAngle = Math.atan2(w.vLat, w.denom);

      // Load-sensitive friction coefficient
      const surface = w.surface;
      const staticLoad = w.isFront ? this.staticFrontLoad : this.staticRearLoad;
      const loadNorm = w.fz / staticLoad;
      const cond = this.weather;
      const weatherGrip =
        surface.id === 'asphalt' ? cond.asphaltGrip : surface.id === 'snow' ? cond.snowGrip : surface.id === 'grass' || surface.id === 'sand' ? cond.offGrip : 1;
      let mu = tires.baseGrip * this.gripMul * surface.grip * weatherGrip * this.wearGrip * (1 - tires.loadSensitivity * (loadNorm - 1));
      const flat = this.flatTyres[i];
      if (flat) mu *= 0.55;
      mu = clamp(mu, 0.15, 2.4);
      w.peak = mu * w.fz;

      // Rolling resistance opposes wheel travel (standing water and slush add to it); a flat
      // tyre drags hard and scrubs off speed
      const rollRes = surface.rollingResistance + (surface.id === 'asphalt' ? cond.rollingAdd : 0);
      w.rollRes = rollRes * (flat ? 3.4 : 1) * w.fz * clamp(w.vLong / 0.5, -1, 1);

      // Lateral force (the longitudinal part is resolved with the wheel speed below)
      w.fyRaw = -magicFormula(Math.tan(w.slipAngle), tires.latB, tires.latC, w.peak, tires.latE);
      w.fy = w.fyRaw;
      w.fx = this.tyreFx(w, w.omega);
    }

    // In reverse the pedals swap: S drives backwards, W brakes.
    const inReverse = this.drivetrain.auto && this.drivetrain.gear === -1;
    const pedalThrottle = inReverse ? input.brake : input.throttle;
    const pedalBrake = inReverse ? input.throttle : input.brake;
    this.brakePedal = pedalBrake;
    this.handbrakeOn = input.handbrake;

    // ---- 6. Traction control (based on driven wheel slip, forward or reverse) ----
    let tcTorqueMul = 1;
    let tcActive = false;
    const tcCap = this.tcCap;
    tcCap[0] = tcCap[1] = tcCap[2] = tcCap[3] = Infinity;
    if (this.setup.tc && pedalThrottle > 0.05) {
      // Engage above the normal full-throttle drive slip (about 1.5 x the configured threshold):
      // a tyre near its peak already slips a little, and cutting torque for that made the car
      // slow down whenever it was cornering on the throttle (worst on the FWD Zephyr).
      const tcEngage = cfg.assists.tcSlipThreshold * 1.5;
      for (let i = 0; i < 4; i++) {
        const w = wheels[i];
        if (!w.isDriven || !w.contact) continue;
        const slip = Math.abs(w.slipRatio);
        if (slip > tcEngage) {
          // Limit the excess slip with a proportional torque cut. The floor keeps a useful
          // share of drive (never zero, never engine braking) so the car keeps pulling away
          // even when it is rolling backwards on a slope.
          tcTorqueMul = Math.min(tcTorqueMul, clamp(1 - (slip - tcEngage) * 8, 0.15, 1));
          tcActive = true;
        }
        // Friction-circle cap: a driven wheel that is already working hard sideways (front
        // wheels of a FWD car in a corner) has only (peak² - Fy²)^0.5 of grip left for drive.
        // Capping the wheel torque to that keeps the slip (and the lateral grip) instead of
        // letting wheelspin wash the tyre out and scrub the car's speed.
        const fy = Math.abs(w.fyRaw);
        const head = fy >= w.peak ? 0 : Math.sqrt(w.peak * w.peak - fy * fy);
        tcCap[i] = head * 0.96 * w.radius;
      }
    }
    this.tcActive = tcActive;

    // ---- 6b. Electronic stability control (yaw-rate based) ----
    // Desired yaw rate from the bicycle model: r_des = v · tan(δ) / wheelbase.
    // Turning right (δ > 0) means negative yaw about the up axis. Actual yaw is angvel.y.
    // ESC corrects real oversteer with a wheel brake only. It never cuts engine power and it
    // never brakes the inner wheels for understeer: the bicycle-model target yaw is higher than
    // any real corner delivers, so that branch was firing on every corner and scrubbing speed.
    const escBrake = this.escBrake;
    escBrake[0] = escBrake[1] = escBrake[2] = escBrake[3] = 0;
    let escActive = false;
    if (this.setup.esc && this.speedAbs > 4) {
      // Yaw rate the car can really hold: tyre grip on the current surface plus the downforce it
      // makes at this speed. The old fixed 0.95 g cap was below a slick-tyre GT3 car's cornering
      // grip, so the ESC braked the front wheels on every hard corner and made the car understeer.
      const qEsc = 0.5 * 1.225 * this._linvel.lengthSq();
      const surfGrip = wheels[0].surface.grip;
      const aLatMax = cfg.tires.baseGrip * this.gripMul * surfGrip * (9.81 + (qEsc * (cfg.aero.clFrontA + cfg.aero.clRearA)) / cfg.mass) * 0.98;
      const maxYaw = aLatMax / Math.max(this.speedAbs, 5);
      const desiredYaw = clamp((-speedFwd * Math.tan(this.steerAngle)) / cfg.wheelbase, -maxYaw, maxYaw);
      const actualYaw = this._angvel.y;
      const err = actualYaw - desiredYaw;
      const thr = 0.09;
      // Only counter real oversteer: yaw in the turn direction beyond what was asked for.
      // Yaw below the bicycle-model target is ordinary understeer (every corner at the grip
      // limit) and must not trigger the wheel brakes, which used to scrub speed in corners.
      if (desiredYaw < -0.02 && err < -thr) {
        // Right turn, yawing right more than asked: brake the front-left wheel
        const amt = clamp((-err - thr) * 5, 0, 1);
        escBrake[0] = amt;
        escBrake[2] = amt * 0.45;
        escActive = true;
      } else if (desiredYaw > 0.02 && err > thr) {
        // Left turn, yawing left more than asked: brake the front-right wheel
        const amt = clamp((err - thr) * 5, 0, 1);
        escBrake[1] = amt;
        escBrake[3] = amt * 0.45;
        escActive = true;
      }
    }
    this.escActive = escActive;

    this.drivetrain.update(
      dt,
      cfg,
      {
        throttle: pedalThrottle,
        torqueMul: tcTorqueMul,
        brake: pedalBrake,
        rawThrottle: input.throttle,
        rawBrake: input.brake,
        speed: speedFwd,
        shiftUp: input.shiftUp,
        shiftDown: input.shiftDown,
        toggleAuto: input.toggleAuto,
      },
      [wheels[0].omega, wheels[1].omega, wheels[2].omega, wheels[3].omega],
    );
    // Keep the setup in sync when the driver toggles the gearbox mode with the M key
    this.setup.transmission = this.drivetrain.auto ? 'auto' : 'manual';

    // ---- 7. Wheel spin solve, brakes, ABS, and tyre force application ----
    const brakes = cfg.brakes;
    const Iw = cfg.wheelInertia;
    let absActive = false;
    let tcCapped = false;
    for (let i = 0; i < 4; i++) {
      const w = wheels[i];
      let drive = this.drivetrain.wheelTorque[i];
      // During launch clutch slip, traction control acts through the engine torque cut inside the
      // drivetrain: a slipping clutch does not let the wheel cap remove flywheel torque directly.
      if (w.isDriven && this.setup.tc && pedalThrottle > 0.05 && !this.drivetrain.launchSlip) {
        const cap = tcCap[i];
        if (drive > cap) {
          drive = cap;
          tcCapped = true;
        } else if (drive < -cap) {
          drive = -cap;
          tcCapped = true;
        }
      }
      const bias = this.setup.brakeBias;
      const axleBrake = i < 2 ? brakes.maxTorqueTotal * bias * 0.5 : brakes.maxTorqueTotal * (1 - bias) * 0.5;
      // Service brake plus any ESC wheel brake, both reduced by ABS when the wheel starts to lock
      let brakeT = axleBrake * (pedalBrake + escBrake[i]);

      let omega: number;
      if (w.contact && w.fz > 0) {
        // ABS: release brake torque when the wheel is sliding under braking
        if (this.setup.abs && brakeT > 0 && w.slipRatio < -brakes.absSlipThreshold) {
          // Release strongly once the wheel slips past the ABS threshold so it can spin back
          // up to road speed instead of staying locked and dragging the car to a stop.
          const factor = clamp(1 - (-w.slipRatio - brakes.absSlipThreshold) * 30, 0.02, 1);
          brakeT *= factor;
          absActive = true;
        }
        // Handbrake locks the rear wheels
        if (input.handbrake && i >= 2) brakeT = Math.max(brakeT, brakes.handbrakeTorque);

        omega = this.solveWheelSpin(w, w.omega, drive, dt);
      } else {
        omega = w.omega + (drive * dt) / Iw;
        if (input.handbrake && i >= 2) brakeT = Math.max(brakeT, brakes.handbrakeTorque);
      }

      // Brakes apply a limited torque that can stop the wheel but never reverse it
      const dw = (brakeT * dt) / Iw;
      if (Math.abs(omega) <= dw) omega = 0;
      else omega -= Math.sign(omega) * dw;

      w.omega = omega;
      w.spinAngle += omega * dt;
      w.brakeT = brakeT;

      if (w.contact && w.fz > 0) {
        // Final tyre force at the solved wheel speed
        w.fx = this.tyreFx(w, omega);
        // Launch wheelspin scrub: a driven tyre spinning far past its peak during the launch window
        // (excess revs dumped through the clutch) loses longitudinal grip, so wheelspin costs time.
        if (this.drivetrain.launchWindow && w.isDriven) {
          const spin = (omega * w.radius - w.vLong) / w.denom;
          if (spin > 2.0) w.fx *= Math.max(0.72, 1 - 0.18 * (spin - 2.0));
        }
        _imp.set(w.wfX * w.fx + w.wrX * w.fy, w.wfY * w.fx + w.wrY * w.fy, w.wfZ * w.fx + w.wrZ * w.fy).multiplyScalar(dt);
        body.applyImpulseAtPoint(_imp, w.contactPoint, true);
      } else {
        w.fx = 0;
        w.fy = 0;
      }
    }
    this.absActive = absActive;
    if (tcCapped) this.tcActive = true;

    // ---- 8. Aerodynamics: drag + speed-dependent downforce ----
    const rho = 1.225;
    const aero = cfg.aero;
    const v2 = this._linvel.lengthSq();
    const sp = Math.sqrt(v2);
    if (sp > 0.01) {
      // F = -0.5 ρ CdA |v| v
      _imp.copy(this._linvel).multiplyScalar(-0.5 * rho * aero.cdA * this.dragMul * sp * dt);
      body.applyImpulseAtPoint(_imp, this._pos, true);
    }
    const q = 0.5 * rho * v2;
    _tmp.copy(this.aeroPointFront).applyQuaternion(this._quat).add(this._pos);
    _imp.set(0, -q * aero.clFrontA * dt, 0);
    body.applyImpulseAtPoint(_imp, _tmp, true);
    _tmp.copy(this.aeroPointRear).applyQuaternion(this._quat).add(this._pos);
    _imp.set(0, -q * aero.clRearA * dt, 0);
    body.applyImpulseAtPoint(_imp, _tmp, true);
  }

  // ---- Interpolated rendering snapshots ----

  /** Shift cur -> prev and record the state at the end of a fixed step. */
  saveSnapshot(): void {
    const swap = this.prevSnap;
    this.prevSnap = this.curSnap;
    this.curSnap = swap;

    const t = this.body.translation();
    const r = this.body.rotation();
    this.curSnap.pos.set(t.x, t.y, t.z);
    this.curSnap.quat.set(r.x, r.y, r.z, r.w);
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      const s = this.curSnap.wheels[i];
      s.center.copy(w.center);
      s.spinAngle = w.spinAngle;
      s.steer = w.isFront ? this.steerAngle : 0;
    }
  }

  syncPrevToCur(): void {
    this.prevSnap.pos.copy(this.curSnap.pos);
    this.prevSnap.quat.copy(this.curSnap.quat);
    for (let i = 0; i < 4; i++) {
      this.prevSnap.wheels[i].center.copy(this.curSnap.wheels[i].center);
      this.prevSnap.wheels[i].spinAngle = this.curSnap.wheels[i].spinAngle;
      this.prevSnap.wheels[i].steer = this.curSnap.wheels[i].steer;
    }
  }

  interpolatePose(alpha: number, outPos: Vector3, outQuat: Quaternion): void {
    outPos.lerpVectors(this.prevSnap.pos, this.curSnap.pos, alpha);
    outQuat.slerpQuaternions(this.prevSnap.quat, this.curSnap.quat, alpha);
  }

  /** Interpolated wheel contact centre (world space). */
  interpolateWheelCenter(i: number, alpha: number, outCenter: Vector3): void {
    outCenter.lerpVectors(this.prevSnap.wheels[i].center, this.curSnap.wheels[i].center, alpha);
  }

  /** Interpolated steering angle and spin angle (rad) of one wheel. */
  interpolateWheelAngles(i: number, alpha: number, out: { steer: number; spin: number }): void {
    const p = this.prevSnap.wheels[i];
    const c = this.curSnap.wheels[i];
    out.steer = p.steer + (c.steer - p.steer) * alpha;
    out.spin = p.spinAngle + (c.spinAngle - p.spinAngle) * alpha;
  }

  /** Steering angle of one wheel in the physics (front axle only; rear wheels never steer). */
  wheelSteerAngle(i: number): number {
    return this.wheels[i].isFront ? this.steerAngle : 0;
  }

  interpolateWheel(i: number, alpha: number, outCenter: Vector3, outQuat: Quaternion): void {
    const p = this.prevSnap.wheels[i];
    const c = this.curSnap.wheels[i];
    outCenter.lerpVectors(p.center, c.center, alpha);
    const steer = i < 2 ? p.steer + (c.steer - p.steer) * alpha : 0;
    const spin = p.spinAngle + (c.spinAngle - p.spinAngle) * alpha;
    _qPose.slerpQuaternions(this.prevSnap.quat, this.curSnap.quat, alpha);
    _qYaw.setFromAxisAngle(UP, -steer);
    _qSpin.setFromAxisAngle(X_AXIS, -spin);
    outQuat.copy(_qPose).multiply(_qYaw).multiply(_qSpin);
  }

  dispose(world: RAPIER.World): void {
    world.removeRigidBody(this.body);
  }
}
