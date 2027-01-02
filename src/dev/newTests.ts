/**
 * Fault-proof tests for the four driving faults (dev only, loaded from the test harness).
 */
import RAPIER from '@dimforge/rapier3d';
import * as THREE from 'three';
import { Quaternion, Vector3 } from 'three';
import { Car, type CarInput } from '../vehicles/Car';
import { CarModel } from '../vehicles/CarModel';
import { CARS, getCarConfig } from '../vehicles/cars';
import { defaultSetup, type CarConfig, type CarSetup } from '../vehicles/CarConfig';
import { SURFACES } from '../engine/Surface';

const DT = 1 / 120;
const surface = () => SURFACES.asphalt;

interface Rig {
  world: RAPIER.World;
  car: Car;
  input: CarInput;
}

function flatRig(cfg: CarConfig, setup: CarSetup): Rig {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  const ground = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0));
  world.createCollider(RAPIER.ColliderDesc.cuboid(3000, 0.5, 3000), ground);
  const car = new Car(cfg, world);
  car.setSetup(setup);
  car.resetPose(new Vector3(0, cfg.cogHeight, 0), new Quaternion());
  const rig: Rig = { world, car, input: { throttle: 0, brake: 0, steer: 0, handbrake: false, shiftUp: false, shiftDown: false, toggleAuto: false } };
  return rig;
}

function advance(rig: Rig): void {
  rig.car.step(DT, rig.input, rig.world, surface);
  rig.world.step();
}

function destroyRig(rig: Rig): void {
  rig.car.dispose(rig.world);
  rig.world.free();
}

const r2 = (v: number) => +v.toFixed(2);

// =================================================================================================
// Fault 1: rear wheels must never take a steering angle
// =================================================================================================

export interface WheelLockResult {
  id: string;
  bodyYawChangeDeg: number;
  rearMaxYawDeg: number;
  rearMaxTiltDeg: number;
  frontMaxYawErrorDeg: number;
  frontSteerRangeDeg: [number, number];
  rearSteerInPhysics: boolean;
  steps: number;
}

const _qi = new Quaternion();
const _ql = new Quaternion();
const _up = new Vector3();

export function wheelLockTest(carId: string, seconds = 10): WheelLockResult {
  const cfg = getCarConfig(carId);
  const setup = defaultSetup(cfg);
  const rig = flatRig(cfg, setup);
  const scene = new THREE.Scene();
  const model = new CarModel(cfg, scene, { paint: cfg.visuals.paint, wheelStyle: 'star', wheelColor: cfg.visuals.rim, caliperColor: cfg.visuals.caliper });
  rig.input.throttle = 0.35;
  rig.input.steer = -1; // full left lock
  const parts = (model as unknown as { wheelParts: Array<{ steer: THREE.Object3D; spinner: THREE.Object3D }> }).wheelParts;
  let rearMaxYaw = 0;
  let rearMaxTilt = 0;
  let frontMaxErr = 0;
  let fMin = Infinity;
  let fMax = -Infinity;
  let rearSteer = false;
  const startQ = rig.car.body.rotation();
  const yaw0 = 2 * Math.atan2(startQ.y, startQ.w);
  const steps = Math.round(seconds * 120);
  for (let i = 0; i < steps; i++) {
    advance(rig);
    rig.car.saveSnapshot();
    model.update(1, rig.car, false, rig.car.speedAbs * 3.6);
    // After the fix the wheel steer groups are in the scene (world space): compare with the body.
    const bq = rig.car.body.rotation();
    _qi.set(bq.x, bq.y, bq.z, bq.w).invert();
    for (let w = 0; w < 4; w++) {
      const wp = parts[w];
      _ql.copy(_qi).multiply(wp.steer.quaternion);
      const yawDeg = (Math.atan2(2 * (_ql.w * _ql.y + _ql.x * _ql.z), 1 - 2 * (_ql.y * _ql.y + _ql.x * _ql.x)) * 180) / Math.PI;
      _up.set(0, 1, 0).applyQuaternion(_ql);
      const tiltDeg = (Math.acos(Math.max(-1, Math.min(1, _up.y))) * 180) / Math.PI;
      if (w >= 2) {
        rearMaxYaw = Math.max(rearMaxYaw, Math.abs(yawDeg));
        rearMaxTilt = Math.max(rearMaxTilt, tiltDeg);
      } else {
        frontMaxErr = Math.max(frontMaxErr, Math.abs(yawDeg + (rig.car.steerAngle * 180) / Math.PI));
        fMin = Math.min(fMin, yawDeg);
        fMax = Math.max(fMax, yawDeg);
      }
    }
    for (let w = 0; w < 4; w++) if (!rig.car.wheels[w].isFront && rig.car.wheelSteerAngle(w) !== 0) rearSteer = true;
  }
  const endQ = rig.car.body.rotation();
  const yaw1 = 2 * Math.atan2(endQ.y, endQ.w);
  const out: WheelLockResult = {
    id: cfg.id,
    bodyYawChangeDeg: r2(Math.abs((yaw1 - yaw0) * 180 / Math.PI)),
    rearMaxYawDeg: r2(rearMaxYaw),
    rearMaxTiltDeg: r2(rearMaxTilt),
    frontMaxYawErrorDeg: r2(frontMaxErr),
    frontSteerRangeDeg: [r2(fMin), r2(fMax)],
    rearSteerInPhysics: rearSteer,
    steps,
  };
  model.dispose();
  destroyRig(rig);
  return out;
}

// =================================================================================================
// Fault 2: throttle held through a long steady corner must keep raising the speed
// =================================================================================================

export interface CornerThrottleResult {
  id: string;
  steer: number;
  entryKmh: number;
  exitKmh: number;
  minKmh: number;
  peakKmh: number;
  last3sRiseKmh: number;
  rising: boolean;
  avgEsc: number;
  avgTc: number;
  avgThrottle: number;
  spun: boolean;
  rows: Array<{ t: number; kmh: number; yaw: number; esc: number; tc: number; thr: number; gear: number; dSlip: number; dFz: number }>;
}

export function cornerThrottleTest(carId: string, steer = 0.32, entryKmh = 60, seconds = 6, setupOverride?: Partial<CarSetup>): CornerThrottleResult {
  const cfg = getCarConfig(carId);
  const setup = { ...defaultSetup(cfg), ...setupOverride };
  const rig = flatRig(cfg, setup);
  rig.input.throttle = 1;
  let guard = 0;
  while (rig.car.speedAbs * 3.6 < entryKmh && guard++ < 120 * 25) advance(rig);
  rig.input.steer = steer;
  rig.input.throttle = 1;
  rig.input.brake = 0;
  const startKmh = rig.car.speedAbs * 3.6;
  let minKmh = startKmh;
  let peakKmh = startKmh;
  let escSteps = 0;
  let tcSteps = 0;
  let thrSum = 0;
  let spun = false;
  let maxSlipSeen = 0;
  const rows: CornerThrottleResult['rows'] = [];
  const hist: number[] = [];
  const steps = Math.round(seconds * 120);
  for (let i = 0; i < steps; i++) {
    advance(rig);
    const kmh = rig.car.speedAbs * 3.6;
    minKmh = Math.min(minKmh, kmh);
    peakKmh = Math.max(peakKmh, kmh);
    if (rig.car.escActive) escSteps++;
    if (rig.car.tcActive) tcSteps++;
    thrSum += rig.car.drivetrain.throttle;
    let dSlip = 0;
    let dFz = 0;
    for (const w of rig.car.wheels) if (w.isDriven) { dSlip = Math.max(dSlip, Math.abs(w.slipRatio)); dFz += w.fz; }
    maxSlipSeen = Math.max(maxSlipSeen, dSlip);
    hist.push(kmh);
    const r = rig.car.body.rotation();
    const roll = Math.abs((new Vector3(1, 0, 0).applyQuaternion(new Quaternion(r.x, r.y, r.z, r.w)).y * 180) / Math.PI);
    if (Math.abs(rig.car.body.angvel().y) > 3.5 || roll > 25) spun = true;
    if (i % 120 === 0) {
      rows.push({
        t: Math.round((i * DT) * 10) / 10,
        kmh: r2(kmh),
        yaw: r2(rig.car.body.angvel().y),
        esc: rig.car.escActive ? 1 : 0,
        tc: rig.car.tcActive ? 1 : 0,
        thr: r2(rig.car.drivetrain.throttle),
        gear: rig.car.drivetrain.gear,
        dSlip: r2(dSlip),
        dFz: Math.round(dFz),
      });
    }
  }
  void maxSlipSeen;
  const exitKmh = rig.car.speedAbs * 3.6;
  const n3 = Math.min(hist.length, 360);
  const last3sRise = exitKmh - hist[hist.length - n3];
  const out: CornerThrottleResult = {
    id: cfg.id,
    steer,
    entryKmh: r2(exitKmh), // placeholder replaced below
    exitKmh: r2(exitKmh),
    minKmh: r2(minKmh),
    peakKmh: r2(peakKmh),
    last3sRiseKmh: r2(last3sRise),
    rising: exitKmh > startKmh && last3sRise > 0,
    avgEsc: r2(escSteps / steps),
    avgTc: r2(tcSteps / steps),
    avgThrottle: r2(thrSum / steps),
    spun,
    rows,
  };
  out.entryKmh = r2(startKmh);
  destroyRig(rig);
  return out;
}

export function allCornerThrottle(steer = 0.32, entryKmh = 60, seconds = 6): Record<string, CornerThrottleResult> {
  const out: Record<string, CornerThrottleResult> = {};
  for (const cfg of CARS) out[cfg.id] = cornerThrottleTest(cfg.id, steer, entryKmh, seconds);
  return out;
}

// =================================================================================================
// Fault 3: pulling away from standstill on a slope and from rolling back
// =================================================================================================

export interface SlopePullResult {
  id: string;
  slopePct: number;
  startKmh: number;
  finalKmh: number;
  minKmh: number;
  finalFwdM: number;
  tcSteps: number;
  maxDrivenSlip: number;
  stalledSteps: number;
  rising: boolean;
  gn?: [number, number, number];
  y0?: number;
  y1?: number;
  rows: Array<{ t: number; kmh: number; thr: number; tc: number; rpm: number; eng: number; gear: number }>;
}

function slopeRig(cfg: CarConfig, setup: CarSetup, slopeDeg: number): { rig: Rig; fwd: Vector3 } {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  const a = (slopeDeg * Math.PI) / 180;
  const q = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), a);
  const n = new Vector3(0, Math.cos(a), Math.sin(a));
  // Ground top surface passes through the origin, rising toward +z
  const gb = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(-n.x * 0.5, -n.y * 0.5, -n.z * 0.5).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }));
  world.createCollider(RAPIER.ColliderDesc.cuboid(3000, 0.5, 3000), gb);
  const car = new Car(cfg, world);
  car.setSetup(setup);
  // Ground plane y = -tan(a) z rises toward -z, which is the car's forward at identity
  const carQ = q.clone();
  const pos = n.clone().multiplyScalar(cfg.cogHeight + 0.03);
  car.resetPose(pos, carQ);
  const fwd = new Vector3(0, 0, -1).applyQuaternion(carQ);
  const rig: Rig = { world, car, input: { throttle: 0, brake: 0, steer: 0, handbrake: false, shiftUp: false, shiftDown: false, toggleAuto: false } };
  return { rig, fwd };
}

export function slopePullTest(
  carId: string,
  slopePct = 8,
  rollbackKmh = 5,
  seconds = 5,
  setupOverride?: Partial<CarSetup>,
  omegaMode: 'rolling' | 'zero' = 'rolling',
  startGear: 1 | -1 = 1,
  throttle = 1,
): SlopePullResult {
  const cfg = getCarConfig(carId);
  const setup = { ...defaultSetup(cfg), ...setupOverride };
  const slopeDeg = (Math.atan(slopePct / 100) * 180) / Math.PI;
  const { rig, fwd } = slopeRig(cfg, setup, slopeDeg);
  const rollback = rollbackKmh / 3.6;
  if (startGear === -1) rig.car.drivetrain.gear = -1;
  if (rollback > 0) {
    rig.car.body.setLinvel({ x: -fwd.x * rollback, y: -fwd.y * rollback, z: -fwd.z * rollback }, true);
    if (omegaMode === 'rolling') for (const w of rig.car.wheels) w.omega = -rollback / w.radius;
  }
  rig.input.throttle = throttle;
  const startP = rig.car.body.translation();
  const y0 = startP.y;
  const startFwdM = (startP.x * fwd.x + startP.y * fwd.y + startP.z * fwd.z);
  const startKmh = rig.car.speed * 3.6;
  let minKmh = startKmh;
  let tcSteps = 0;
  let maxSlip = 0;
  let stalled = 0;
  const rows: SlopePullResult['rows'] = [];
  const steps = Math.round(seconds * 120);
  for (let i = 0; i < steps; i++) {
    advance(rig);
    const kmh = rig.car.speed * 3.6;
    minKmh = Math.min(minKmh, kmh);
    if (rig.car.tcActive) tcSteps++;
    for (const w of rig.car.wheels) if (w.isDriven && w.contact) maxSlip = Math.max(maxSlip, Math.abs(w.slipRatio));
    if (kmh < startKmh - 0.2 && i > 60) stalled++;
    if (i % 60 === 0) {
      rows.push({
        t: Math.round(i * DT * 10) / 10,
        kmh: r2(kmh),
        thr: r2(rig.car.drivetrain.throttle),
        tc: rig.car.tcActive ? 1 : 0,
        rpm: Math.round(rig.car.drivetrain.rpm),
        eng: r2(rig.car.drivetrain.engineTorque),
        gear: rig.car.drivetrain.gear,
      });
    }
  }
  const endP = rig.car.body.translation();
  const finalFwd = endP.x * fwd.x + endP.y * fwd.y + endP.z * fwd.z - startFwdM;
  const finalKmh = rig.car.speed * 3.6;
  const out: SlopePullResult = {
    id: cfg.id,
    slopePct,
    startKmh: r2(startKmh),
    finalKmh: r2(finalKmh),
    minKmh: r2(minKmh),
    finalFwdM: r2(finalFwd),
    tcSteps,
    maxDrivenSlip: r2(maxSlip),
    stalledSteps: stalled,
    rising: finalKmh > 2 && finalFwd > 0.5,
    gn: [r2((rig.car as unknown as { _groundN: Vector3 })._groundN.x), r2((rig.car as unknown as { _groundN: Vector3 })._groundN.y), r2((rig.car as unknown as { _groundN: Vector3 })._groundN.z)],
    y0: r2(y0),
    y1: r2(endP.y),
    rows,
  };
  destroyRig(rig);
  return out;
}

export function allSlopePull(slopePct = 8, rollbackKmh = 5, seconds = 5): Record<string, SlopePullResult> {
  const out: Record<string, SlopePullResult> = {};
  for (const cfg of CARS) out[cfg.id] = slopePullTest(cfg.id, slopePct, rollbackKmh, seconds);
  return out;
}

export function cornerTrace(carId: string, steer = 0.13, entryKmh = 60, seconds = 6): Record<string, number>[] {
  const cfg = getCarConfig(carId);
  const setup = defaultSetup(cfg);
  const rig = flatRig(cfg, setup);
  rig.input.throttle = 1;
  let guard = 0;
  while (rig.car.speedAbs * 3.6 < entryKmh && guard++ < 120 * 25) advance(rig);
  rig.input.steer = steer;
  const rows: Record<string, number>[] = [];
  const steps = Math.round(seconds * 120);
  for (let i = 0; i < steps; i++) {
    advance(rig);
    if (i % 30 === 0) {
      const w = rig.car.wheels;
      const q = rig.car.body.rotation();
      const f = new Vector3(0, 0, -1).applyQuaternion(new Quaternion(q.x, q.y, q.z, q.w));
      const lv = rig.car.body.linvel();
      rows.push({
        t: Math.round((i * DT) * 100) / 100,
        kmh: r2(rig.car.speedAbs * 3.6),
        aFwd: r2(lv.x * f.x + lv.z * f.z),
        gear: rig.car.drivetrain.gear,
        rpm: Math.round(rig.car.drivetrain.rpm),
        eng: r2(rig.car.drivetrain.engineTorque),
        fl: r2(w[0].slipRatio),
        fr: r2(w[1].slipRatio),
        al: r2((w[0].slipAngle * 180) / Math.PI),
        fx: Math.round(w[0].fx + w[1].fx),
        fy: Math.round(w[0].fy + w[1].fy),
        fzF: Math.round(w[0].fz + w[1].fz),
        fzR: Math.round(w[2].fz + w[3].fz),
        yaw: r2(rig.car.body.angvel().y),
        st: r2((rig.car.steerAngle * 180) / Math.PI),
        thr: r2(rig.car.drivetrain.throttle),
        tc: rig.car.tcActive ? 1 : 0,
      });
    }
  }
  destroyRig(rig);
  return rows;
}

export { CARS };
