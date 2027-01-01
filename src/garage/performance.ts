import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import { COMPOUND_GRIP, type CarConfig, type Compound } from '../vehicles/CarConfig';
import { Car } from '../vehicles/Car';
import { SURFACES } from '../engine/Surface';

/**
 * Performance figures derived from the actual car config.
 * - Power / torque: read from the engine torque curve.
 * - Top speed: solved from gear ratios, the torque curve, drag and rolling resistance.
 * - 0–100 km/h: measured by running the real vehicle physics on a flat asphalt plane.
 */

export interface CarSpecs {
  powerHp: number;
  powerKw: number;
  powerRpm: number;
  torqueNm: number;
  torqueRpm: number;
  massKg: number;
  distribution: string;
  layout: string;
  gearbox: string;
  gears: number;
  reverse: boolean;
  diff: string;
  topSpeedKmh: number;
  accel0to100: number;
  compound: string;
  redlineRpm: number;
}

const G = 9.81;
const RHO = 1.225;
const CREEP_CRR = 0.012;

function torqueAt(cfg: CarConfig, rpm: number): number {
  const curve = cfg.engine.torqueCurve;
  if (rpm <= curve[0].rpm) return curve[0].torque;
  for (let i = 1; i < curve.length; i++) {
    if (rpm <= curve[i].rpm) {
      const a = curve[i - 1];
      const b = curve[i];
      return a.torque + ((b.torque - a.torque) * (rpm - a.rpm)) / (b.rpm - a.rpm);
    }
  }
  return curve[curve.length - 1].torque;
}

export function peakPowerTorque(cfg: CarConfig): { powerKw: number; powerRpm: number; torqueNm: number; torqueRpm: number } {
  let bestP = 0;
  let bestPRpm = cfg.engine.redlineRpm;
  let bestT = 0;
  let bestTRpm = cfg.engine.idleRpm;
  for (let rpm = cfg.engine.idleRpm; rpm <= cfg.engine.redlineRpm; rpm += 25) {
    const t = torqueAt(cfg, rpm);
    const p = (t * rpm * 2 * Math.PI) / 60;
    if (p > bestP) {
      bestP = p;
      bestPRpm = rpm;
    }
    if (t > bestT) {
      bestT = t;
      bestTRpm = rpm;
    }
  }
  return { powerKw: bestP / 1000, powerRpm: bestPRpm, torqueNm: bestT, torqueRpm: bestTRpm };
}

/** Solve the highest speed each gear can hold against drag, rolling resistance and traction. */
export function topSpeedKmh(cfg: CarConfig, compound: Compound): number {
  const p = peakPowerTorque(cfg);
  void p;
  const r = cfg.wheelRadius;
  const mu = cfg.tires.baseGrip * COMPOUND_GRIP[compound];
  const drivenShare = cfg.drivetrain.layout === 'RWD' ? 1 - cfg.frontWeight : cfg.drivetrain.layout === 'FWD' ? cfg.frontWeight : 1;
  const tractionLimit = mu * cfg.mass * G * drivenShare;
  let best = 0;
  for (const gearRatio of cfg.drivetrain.gears) {
    const ratio = gearRatio * cfg.drivetrain.finalDrive;
    for (let rpm = cfg.engine.idleRpm; rpm <= cfg.engine.redlineRpm; rpm += 25) {
      const v = ((rpm * 2 * Math.PI) / 60 / ratio) * r;
      if (v <= 1) continue;
      const fDrive = Math.min((torqueAt(cfg, rpm) * ratio * cfg.drivetrain.efficiency) / r, tractionLimit);
      const fRes = 0.5 * RHO * cfg.aero.cdA * v * v + CREEP_CRR * cfg.mass * G;
      if (fDrive >= fRes && v > best) best = v;
    }
  }
  return best * 3.6;
}

/** Run the real vehicle physics on flat asphalt and measure the 0–100 km/h time. */
export function simulate0to100(cfg: CarConfig, compound: Compound): number {
  const world = new RAPIER.World({ x: 0, y: -G, z: 0 });
  world.timestep = 1 / 120;
  const ground = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0));
  world.createCollider(RAPIER.ColliderDesc.cuboid(60, 0.5, 60), ground);

  const car = new Car(cfg, world);
  car.setSetup({
    compound,
    transmission: 'auto',
    abs: true,
    tc: cfg.assists.tcEnabled,
    esc: cfg.assists.escEnabled,
    suspension: 'standard',
    brakeBias: cfg.brakes.frontBias,
  });
  car.resetPose(new Vector3(0, cfg.cogHeight, 0), new Quaternion());
  const input = { throttle: 1, brake: 0, steer: 0, handbrake: false, shiftUp: false, shiftDown: false, toggleAuto: false };
  const surface = () => SURFACES.asphalt;
  const dt = 1 / 120;
  let t = NaN;
  for (let i = 0; i < 120 * 25; i++) {
    car.step(dt, input, world, surface);
    world.step();
    if (car.speedAbs * 3.6 >= 100) {
      t = (i + 1) * dt;
      break;
    }
  }
  car.dispose(world);
  world.free();
  return t;
}

const accelCache = new Map<string, number>();

export function accel0to100(cfg: CarConfig, compound: Compound): number {
  const key = `${cfg.id}:${compound}`;
  let v = accelCache.get(key);
  if (v === undefined) {
    v = simulate0to100(cfg, compound);
    accelCache.set(key, v);
  }
  return v;
}

const COMPOUND_LABEL: Record<Compound, string> = {
  soft: 'Soft (track)',
  medium: 'Medium (road)',
  hard: 'Hard (endurance)',
};

export function compoundLabel(c: Compound): string {
  return COMPOUND_LABEL[c];
}

/** All spec-panel values for a car with the given tyre compound. */
export function getCarSpecs(cfg: CarConfig, compound: Compound = cfg.tires.compound): CarSpecs {
  const pt = peakPowerTorque(cfg);
  const t100 = accel0to100(cfg, compound);
  return {
    powerHp: Math.round((pt.powerKw * 1.34102) / 5) * 5,
    powerKw: Math.round(pt.powerKw),
    powerRpm: pt.powerRpm,
    torqueNm: Math.round(pt.torqueNm / 5) * 5,
    torqueRpm: pt.torqueRpm,
    massKg: cfg.mass,
    distribution: `${Math.round(cfg.frontWeight * 100)} / ${Math.round((1 - cfg.frontWeight) * 100)}`,
    layout: cfg.drivetrain.layout,
    gearbox: cfg.gearboxName,
    gears: cfg.drivetrain.gears.length,
    reverse: true,
    diff: cfg.drivetrain.diff.type === 'lsd' ? 'Limited-slip' : 'Open',
    topSpeedKmh: Math.round(topSpeedKmh(cfg, compound)),
    accel0to100: isFinite(t100) ? Math.round(t100 * 100) / 100 : NaN,
    compound: compoundLabel(compound),
    redlineRpm: cfg.engine.redlineRpm,
  };
}
