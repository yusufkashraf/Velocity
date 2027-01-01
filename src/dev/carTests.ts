/**
 * Headless vehicle physics tests on a flat asphalt plane.
 * Loaded on demand from the browser console / test harness: `await import('/src/dev/carTests.ts')`.
 * Not imported by the game bundle.
 */
import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import { Car, type CarInput } from '../vehicles/Car';
import { CARS, getCarConfig } from '../vehicles/cars';
import { defaultSetup, type CarConfig, type CarSetup } from '../vehicles/CarConfig';
import { SURFACES } from '../engine/Surface';

const DT = 1 / 120;

interface Rig {
  world: RAPIER.World;
  car: Car;
  input: CarInput;
}

const surface = () => SURFACES.asphalt;

type WeatherOverride = Partial<Car['weather']> & { wearGrip?: number };

function applyWeather(rig: Rig, weather?: WeatherOverride): void {
  if (!weather) return;
  const { wearGrip, ...rest } = weather;
  Object.assign(rig.car.weather, rest);
  if (typeof wearGrip === 'number') rig.car.wearGrip = wearGrip;
}

function createRig(cfg: CarConfig, setup: CarSetup, weather?: WeatherOverride): Rig {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  const ground = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0));
  world.createCollider(RAPIER.ColliderDesc.cuboid(3000, 0.5, 3000), ground);
  const car = new Car(cfg, world);
  car.setSetup(setup);
  car.resetPose(new Vector3(0, cfg.cogHeight, 0), new Quaternion());
  const rig: Rig = { world, car, input: { throttle: 0, brake: 0, steer: 0, handbrake: false, shiftUp: false, shiftDown: false, toggleAuto: false } };
  applyWeather(rig, weather);
  return rig;
}

function advance(rig: Rig, steps = 1): void {
  for (let i = 0; i < steps; i++) {
    rig.car.step(DT, rig.input, rig.world, surface);
    rig.world.step();
  }
}

function destroyRig(rig: Rig): void {
  rig.car.dispose(rig.world);
  rig.world.free();
}

const deg = (r: number) => (r * 180) / Math.PI;
const _q = new Quaternion();
const _v = new Vector3();

/** Body attitude relative to the ground, valid at any heading. */
function attitude(car: Car): { pitch: number; roll: number; yaw: number } {
  const r = car.body.rotation();
  _q.set(r.x, r.y, r.z, r.w);
  const right = new Vector3(1, 0, 0).applyQuaternion(_q);
  const upY = new Vector3(0, 1, 0).applyQuaternion(_q).y;
  const fwd = _v.set(0, 0, -1).applyQuaternion(_q);
  return { roll: deg(Math.atan2(right.y, Math.max(0.1, upY))), pitch: deg(Math.asin(Math.max(-1, Math.min(1, fwd.y)))), yaw: deg(2 * Math.atan2(r.y, r.w)) };
}

export interface AccelResult {
  id: string;
  name: string;
  layout: string;
  t60: number;
  t100: number;
  kmhAt12s: number;
  maxDrivenSlip: number;
  gearsUsed: number[];
  tcSteps: number;
  lateralDrift: number; // metres sideways at the end of the run
}

export function accelTest(carId: string, setupOverride?: Partial<CarSetup>): AccelResult {
  const cfg = getCarConfig(carId);
  const setup = { ...defaultSetup(cfg), ...setupOverride };
  const rig = createRig(cfg, setup);
  rig.input.throttle = 1;
  let t60 = NaN;
  let t100 = NaN;
  let maxSlip = 0;
  let tcSteps = 0;
  const gears = new Set<number>();
  for (let i = 0; i < 120 * 12; i++) {
    advance(rig);
    const kmh = rig.car.speedAbs * 3.6;
    if (isNaN(t60) && kmh >= 60) t60 = (i + 1) * DT;
    if (isNaN(t100) && kmh >= 100) t100 = (i + 1) * DT;
    for (const w of rig.car.wheels) if (w.isDriven) maxSlip = Math.max(maxSlip, Math.abs(w.slipRatio));
    if (rig.car.tcActive) tcSteps++;
    gears.add(rig.car.drivetrain.gear);
  }
  const p = rig.car.body.translation();
  const out: AccelResult = {
    id: cfg.id,
    name: cfg.name,
    layout: cfg.drivetrain.layout,
    t60: +t60.toFixed(2),
    t100: +t100.toFixed(2),
    kmhAt12s: +(rig.car.speedAbs * 3.6).toFixed(1),
    maxDrivenSlip: +maxSlip.toFixed(2),
    gearsUsed: [...gears],
    tcSteps,
    lateralDrift: +Math.abs(p.x).toFixed(2),
  };
  destroyRig(rig);
  return out;
}

export interface BrakeResult {
  fromKmh: number;
  distance: number;
  time: number;
  avgDecelG: number;
  absSteps: number;
  lockedWheelSteps: number;
  headingChangeDeg: number;
}

export function brakeTest(carId: string, setupOverride?: Partial<CarSetup>, weather?: WeatherOverride): BrakeResult {
  const cfg = getCarConfig(carId);
  const setup = { ...defaultSetup(cfg), ...setupOverride };
  const rig = createRig(cfg, setup, weather);
  rig.input.throttle = 1;
  let guard = 0;
  while (rig.car.speedAbs * 3.6 < 100 && guard < 120 * 20) {
    advance(rig);
    guard++;
  }
  const fromKmh = rig.car.speedAbs * 3.6;
  const v0 = rig.car.speedAbs;
  const start = rig.car.body.translation();
  const startZ = start.z;
  const startQ = rig.car.body.rotation();
  rig.input.throttle = 0;
  rig.input.brake = 1;
  let time = 0;
  let absSteps = 0;
  let lockedSteps = 0;
  for (let i = 0; i < 120 * 15; i++) {
    advance(rig);
    time += DT;
    if (rig.car.absActive) absSteps++;
    if (rig.car.speedAbs > 2 && rig.car.wheels.some((w) => Math.abs(w.omega) < 0.5)) lockedSteps++;
    if (rig.car.speedAbs < 0.5) break;
  }
  const end = rig.car.body.translation();
  const endQ = rig.car.body.rotation();
  // Heading deviation between start and end quaternions (yaw only)
  const yaw0 = 2 * Math.atan2(startQ.y, startQ.w);
  const yaw1 = 2 * Math.atan2(endQ.y, endQ.w);
  const out: BrakeResult = {
    fromKmh: +fromKmh.toFixed(1),
    distance: +Math.abs(startZ - end.z).toFixed(2),
    time: +time.toFixed(2),
    avgDecelG: +((v0 - 0.5 / 3.6) / time / 9.81).toFixed(2),
    absSteps,
    lockedWheelSteps: lockedSteps,
    headingChangeDeg: +Math.abs(deg(yaw1 - yaw0)).toFixed(2),
  };
  destroyRig(rig);
  return out;
}

export interface CornerResult {
  steerInput: number;
  targetKmh: number;
  entryKmh: number;
  exitKmh: number;
  avgLatG: number;
  maxLatG: number;
  avgYawRate: number;
  frontSlipDeg: number;
  rearSlipDeg: number;
  maxRollDeg: number;
  maxPitchDeg: number;
  spun: boolean;
}

/**
 * Hold a steering angle at a target speed and report the steady-state balance.
 * The steering input is chosen so the car is asked for `targetG` lateral acceleration
 * (using its own steering rack), so cars with different racks and grip are compared fairly.
 */
export function cornerTest(carId: string, targetG = 1.0, targetKmh = 90, setupOverride?: Partial<CarSetup>): CornerResult {
  const cfg = getCarConfig(carId);
  const setup = { ...defaultSetup(cfg), ...setupOverride };
  const rig = createRig(cfg, setup);
  rig.input.throttle = 1;
  let guard = 0;
  while (rig.car.speedAbs * 3.6 < targetKmh && guard < 120 * 20) {
    advance(rig);
    guard++;
  }
  const vT = targetKmh / 3.6;
  const sc = cfg.steering;
  const angleLimit = sc.maxAngle * (1 - sc.speedReduction * Math.min(1, vT / sc.speedLimit));
  const steerInput = Math.min(1, Math.atan((targetG * 9.81 * cfg.wheelbase) / (vT * vT)) / angleLimit);
  const entryKmh = rig.car.speedAbs * 3.6;
  let latSum = 0;
  let latMax = 0;
  let yawSum = 0;
  let fSum = 0;
  let rSum = 0;
  let n = 0;
  let rollMax = 0;
  let pitchMax = 0;
  let spun = false;
  const total = 120 * 4;
  let prevV = new Vector3();
  let prevT = 0;
  for (let i = 0; i < total; i++) {
    const kmh = rig.car.speedAbs * 3.6;
    rig.input.steer = steerInput;
    rig.input.throttle = Math.max(0, Math.min(0.55, (targetKmh - kmh) * 0.35));
    rig.input.brake = Math.max(0, Math.min(0.35, (kmh - targetKmh - 0.8) * 0.3));
    const lv0 = rig.car.body.linvel();
    prevV.set(lv0.x, lv0.y, lv0.z);
    prevT = i * DT;
    advance(rig);
    // True lateral acceleration in the body frame (what the driver feels)
    const lv = rig.car.body.linvel();
    const r = rig.car.body.rotation();
    const q = new Quaternion(r.x, r.y, r.z, r.w);
    const right = new Vector3(1, 0, 0).applyQuaternion(q);
    const dv = new Vector3(lv.x, lv.y, lv.z).sub(prevV).multiplyScalar(1 / DT);
    const lat = Math.abs(dv.dot(right)) / 9.81;
    if (lat > latMax) latMax = lat;
    const at = attitude(rig.car);
    rollMax = Math.max(rollMax, Math.abs(at.roll));
    pitchMax = Math.max(pitchMax, Math.abs(at.pitch));
    if (i > total * 0.55) {
      latSum += lat;
      yawSum += rig.car.body.angvel().y;
      fSum += Math.abs(deg(rig.car.wheels[0].slipAngle)) + Math.abs(deg(rig.car.wheels[1].slipAngle));
      rSum += Math.abs(deg(rig.car.wheels[2].slipAngle)) + Math.abs(deg(rig.car.wheels[3].slipAngle));
      n++;
      if (Math.abs(rig.car.body.angvel().y) > 3 || Math.abs(at.roll) > 20 || Math.abs(rig.car.wheels[2].slipAngle) > 0.6) spun = true;
    }
    void prevT;
  }
  const out: CornerResult = {
    steerInput: +steerInput.toFixed(3),
    targetKmh,
    entryKmh: +entryKmh.toFixed(1),
    exitKmh: +(rig.car.speedAbs * 3.6).toFixed(1),
    avgLatG: +(latSum / n).toFixed(2),
    maxLatG: +latMax.toFixed(2),
    avgYawRate: +(yawSum / n).toFixed(2),
    frontSlipDeg: +(fSum / n / 2).toFixed(1),
    rearSlipDeg: +(rSum / n / 2).toFixed(1),
    maxRollDeg: +rollMax.toFixed(1),
    maxPitchDeg: +pitchMax.toFixed(1),
    spun,
  };
  destroyRig(rig);
  return out;
}

export interface EscResult {
  maxYawError: number;
  maxRearSlipDeg: number;
  headingChangeDeg: number;
  escActiveSteps: number;
}

/** Provoke oversteer with a quick steering reversal and measure the yaw error. */
export function oversteerTest(carId: string, setupOverride?: Partial<CarSetup>): EscResult {
  const cfg = getCarConfig(carId);
  const setup = { ...defaultSetup(cfg), ...setupOverride };
  const rig = createRig(cfg, setup);
  rig.input.throttle = 1;
  let guard = 0;
  while (rig.car.speedAbs * 3.6 < 85 && guard < 120 * 20) {
    advance(rig);
    guard++;
  }
  const startQ = { ...rig.car.body.rotation() };
  const yaw0 = 2 * Math.atan2(startQ.y, startQ.w);
  let maxErr = 0;
  let maxRear = 0;
  let escSteps = 0;
  // Flick right, then left while coasting: classic lift-off / flick oversteer input
  for (let i = 0; i < 120 * 3; i++) {
    rig.input.throttle = 0;
    rig.input.brake = 0;
    rig.input.steer = i < 28 ? 0.6 : -0.6;
    advance(rig);
    const speed = rig.car.speedAbs;
    const maxYaw = (9.81 * 0.95) / Math.max(speed, 5);
    const desired = Math.max(-maxYaw, Math.min(maxYaw, (-rig.car.speed * Math.tan(rig.car.steerAngle)) / cfg.wheelbase));
    const actual = rig.car.body.angvel().y;
    maxErr = Math.max(maxErr, Math.abs(actual - desired));
    maxRear = Math.max(maxRear, Math.abs(deg(rig.car.wheels[2].slipAngle)));
    if (rig.car.escActive) escSteps++;
  }
  const endQ = rig.car.body.rotation();
  const yaw1 = 2 * Math.atan2(endQ.y, endQ.w);
  const out: EscResult = {
    maxYawError: +maxErr.toFixed(2),
    maxRearSlipDeg: +maxRear.toFixed(1),
    headingChangeDeg: +Math.abs(deg(yaw1 - yaw0)).toFixed(1),
    escActiveSteps: escSteps,
  };
  destroyRig(rig);
  return out;
}

/** Report brake torque per wheel at full pedal (checks brake bias). */
export function brakeBiasTest(carId: string, setupOverride?: Partial<CarSetup>): { frontNm: number; rearNm: number; frontShare: number } {
  const cfg = getCarConfig(carId);
  const setup = { ...defaultSetup(cfg), ...setupOverride };
  const rig = createRig(cfg, setup);
  rig.input.throttle = 1;
  advance(rig, 60);
  rig.input.throttle = 0;
  rig.input.brake = 1;
  advance(rig, 1);
  const front = (rig.car.wheels[0].brakeT + rig.car.wheels[1].brakeT) / 2;
  const rear = (rig.car.wheels[2].brakeT + rig.car.wheels[3].brakeT) / 2;
  destroyRig(rig);
  return { frontNm: Math.round(front), rearNm: Math.round(rear), frontShare: +(front / (front + rear)).toFixed(3) };
}

export function runAllCars(): Record<string, { accel: AccelResult; brake: BrakeResult; corner: CornerResult }> {
  const out: Record<string, { accel: AccelResult; brake: BrakeResult; corner: CornerResult }> = {};
  for (const cfg of CARS) {
    out[cfg.id] = { accel: accelTest(cfg.id), brake: brakeTest(cfg.id), corner: cornerTest(cfg.id) };
  }
  return out;
}

/** Time series of a full-throttle launch for debugging. */
export function traceAccel(carId: string, every = 6, setupOverride?: Partial<CarSetup>): Record<string, number>[] {
  const cfg = getCarConfig(carId);
  const setup = { ...defaultSetup(cfg), ...setupOverride };
  const rig = createRig(cfg, setup);
  rig.input.throttle = 1;
  const rows: Record<string, number>[] = [];
  for (let i = 0; i < 120 * 4; i++) {
    advance(rig);
    if (i % every === 0) {
      const w = rig.car.wheels;
      rows.push({
        t: +(i * DT).toFixed(2),
        kmh: +(rig.car.speedAbs * 3.6).toFixed(1),
        rpm: +rig.car.drivetrain.rpm.toFixed(0),
        gear: rig.car.drivetrain.gear,
        thr: +rig.car.drivetrain.throttle.toFixed(2),
        tc: rig.car.tcActive ? 1 : 0,
        slipF: +(((w[0].slipRatio + w[1].slipRatio) / 2)).toFixed(2),
        omF0: +w[0].omega.toFixed(1),
        fzF: +(w[0].fz + w[1].fz).toFixed(0),
        fxD: +(w[0].fx + w[1].fx).toFixed(0),
      });
    }
  }
  destroyRig(rig);
  return rows;
}

/** Time series of a cornering run for debugging. */
export function traceCorner(carId: string, steerInput: number, targetKmh: number, every = 12): Record<string, number>[] {
  const cfg = getCarConfig(carId);
  const setup = defaultSetup(cfg);
  const rig = createRig(cfg, setup);
  rig.input.throttle = 1;
  let guard = 0;
  while (rig.car.speedAbs * 3.6 < targetKmh && guard < 120 * 20) {
    advance(rig);
    guard++;
  }
  const rows: Record<string, number>[] = [];
  for (let i = 0; i < 120 * 4; i++) {
    const kmh = rig.car.speedAbs * 3.6;
    rig.input.steer = steerInput;
    rig.input.throttle = kmh < targetKmh - 1 ? 0.6 : 0;
    rig.input.brake = kmh > targetKmh + 2 ? 0.2 : 0;
    advance(rig);
    if (i % every === 0) {
      const pr = attitude(rig.car);
      const w = rig.car.wheels;
      rows.push({
        t: +(i * DT).toFixed(2),
        kmh: +(rig.car.speedAbs * 3.6).toFixed(1),
        yaw: +rig.car.body.angvel().y.toFixed(2),
        roll: +pr.roll.toFixed(1),
        pitch: +pr.pitch.toFixed(1),
        fzF: +(w[0].fz + w[1].fz).toFixed(0),
        fzR: +(w[2].fz + w[3].fz).toFixed(0),
        compF: +w[0].compression.toFixed(3),
        compR: +w[2].compression.toFixed(3),
        omF0: +w[0].omega.toFixed(1),
        omR2: +w[2].omega.toFixed(1),
        fx0: +w[0].fx.toFixed(0),
        fy0: +w[0].fy.toFixed(0),
        fy2: +w[2].fy.toFixed(0),
        aY: +rig.car.body.translation().y.toFixed(2),
      });
    }
  }
  destroyRig(rig);
  return rows;
}

export interface GripResult {
  maxLatG: number;
  yawRatePeak: number;
}

/**
 * Full steering lock at 90 km/h on flat asphalt with a light throttle: measures the lateral grip
 * the tyres can hold (|yaw rate · speed| / g) before they let go. Used to compare weather and wear.
 */
export function gripProbe(carId: string, setupOverride?: Partial<CarSetup>, weather?: WeatherOverride): GripResult {
  const cfg = getCarConfig(carId);
  const setup = { ...defaultSetup(cfg), ...setupOverride };
  const rig = createRig(cfg, setup, weather);
  rig.input.throttle = 1;
  let guard = 0;
  while (rig.car.speedAbs * 3.6 < 90 && guard++ < 120 * 15) advance(rig);
  rig.input.throttle = 0.15;
  rig.input.steer = 0.45;
  let maxLatG = 0;
  let peakYaw = 0;
  for (let i = 0; i < 120 * 2.5; i++) {
    advance(rig);
    const av = rig.car.body.angvel();
    const latG = (Math.abs(av.y) * Math.abs(rig.car.speed)) / 9.81;
    if (latG > maxLatG) maxLatG = latG;
    if (Math.abs(av.y) > peakYaw) peakYaw = Math.abs(av.y);
  }
  destroyRig(rig);
  return { maxLatG: +maxLatG.toFixed(2), yawRatePeak: +peakYaw.toFixed(2) };
}

export { CARS };
