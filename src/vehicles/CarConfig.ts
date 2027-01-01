/**
 * Vehicle configuration. Units: SI (m, kg, s, N, N·m, rad, rpm).
 * All values are real physics inputs used by the simulation — the HUD reads them from here.
 */

export type DrivetrainLayout = 'FWD' | 'RWD' | 'AWD';

export interface TorquePoint {
  /** Engine speed (rpm) */
  rpm: number;
  /** Crank torque (N·m) */
  torque: number;
}

export interface CarConfig {
  id: string;
  name: string;
  /** Total mass including fluids and driver (kg) */
  mass: number;
  /** Fraction of static weight on the front axle (0..1) */
  frontWeight: number;
  /** Height of the centre of gravity above the ground (m) */
  cogHeight: number;
  /** Wheelbase (m) */
  wheelbase: number;
  /** Track width, centre of wheel to centre of wheel (m) */
  trackWidth: number;
  length: number;
  width: number;
  height: number;
  /** Wheel radius (m) */
  wheelRadius: number;
  /** Rotational inertia of one wheel + tyre (kg·m²) */
  wheelInertia: number;
  /** Height of the suspension strut top (raycast origin) relative to the centre of gravity (m) */
  strutTopY: number;

  suspension: {
    /** Strut length at full droop, strut top to wheel centre (m) */
    restLength: number;
    /** Usable compression travel before the bump stop (m) */
    travel: number;
    /** Bump-stop stiffness (N/m) */
    bumpStopRate: number;
    springFront: number; // N/m
    springRear: number; // N/m
    damperCompFront: number; // N·s/m
    damperCompRear: number; // N·s/m
    damperRebFront: number; // N·s/m
    damperRebRear: number; // N·s/m
    arbFront: number; // N/m of roll travel difference
    arbRear: number; // N/m
  };

  tires: {
    /** Base friction coefficient on dry asphalt (≈1.15 for a semi-slick road tyre) */
    baseGrip: number;
    /** How much grip drops per unit of normalised vertical load (load sensitivity) */
    loadSensitivity: number;
    /** Pacejka-lite lateral shape: B stiffness, C shape, E curvature */
    latB: number;
    latC: number;
    latE: number;
    /** Pacejka-lite longitudinal shape */
    longB: number;
    longC: number;
    longE: number;
  };

  engine: {
    torqueCurve: TorquePoint[];
    idleRpm: number;
    redlineRpm: number;
    /** rpm above which the automatic gearbox upshifts */
    upshiftRpm: number;
    /** rpm below which the automatic gearbox downshifts */
    downshiftRpm: number;
    /** Time the gearbox takes to engage the next gear (s); torque is cut while shifting */
    shiftDelay: number;
    /** Engine braking friction: constant + rpm-proportional terms (N·m) */
    frictionBase: number;
    frictionPerRpm: number;
  };

  drivetrain: {
    layout: DrivetrainLayout;
    /** Forward gear ratios, 1st to top gear */
    gears: number[];
    reverseRatio: number;
    finalDrive: number;
    /** Drivetrain efficiency (0..1) */
    efficiency: number;
    /** AWD centre split to the front axle (0..1), remainder to rear */
    awdFrontBias: number;
    diff: {
      type: 'open' | 'lsd';
      /** LSD locking torque per rad/s of wheel speed difference (N·m·s/rad) */
      lsdRate: number;
      /** Maximum LSD torque transfer (N·m) */
      lsdMax: number;
    };
  };

  aero: {
    /** Drag area Cd·A (m²) */
    cdA: number;
    /** Front downforce area Cl·A (m²) */
    clFrontA: number;
    /** Rear downforce area Cl·A (m²) */
    clRearA: number;
  };

  brakes: {
    /** Total brake torque available across all four wheels at full pedal (N·m) */
    maxTorqueTotal: number;
    /** Front axle share of brake torque (0..1) */
    frontBias: number;
    /** Rear wheel lock torque from the handbrake (N·m per wheel) */
    handbrakeTorque: number;
    absEnabled: boolean;
    /** Slip ratio below which ABS starts releasing brake torque */
    absSlipThreshold: number;
  };

  steering: {
    /** Maximum steering angle at the road wheels at low speed (rad) */
    maxAngle: number;
    /** Fraction of steering angle removed at the speed where the rack is fully limited */
    speedReduction: number;
    /** Speed (m/s) at which speedReduction is fully applied */
    speedLimit: number;
  };

  assists: {
    tcEnabled: boolean;
    /** Driven-wheel slip ratio above which traction control cuts engine torque */
    tcSlipThreshold: number;
  };

  /** Paint and lighting colours for the 3D model */
  visuals: {
    paint: number;
    accent: number;
  };
}

export const DEFAULT_CAR: CarConfig = {
  id: 'stratos-r',
  name: 'Stratos R',
  mass: 1350,
  frontWeight: 0.53,
  cogHeight: 0.55,
  wheelbase: 2.65,
  trackWidth: 1.62,
  length: 4.4,
  width: 1.88,
  height: 1.16,
  wheelRadius: 0.34,
  wheelInertia: 1.0,
  strutTopY: 0.08,

  suspension: {
    restLength: 0.38,
    travel: 0.15,
    bumpStopRate: 300000,
    springFront: 42000,
    springRear: 36000,
    damperCompFront: 2800,
    damperCompRear: 2500,
    damperRebFront: 4200,
    damperRebRear: 3600,
    arbFront: 16000,
    arbRear: 10000,
  },

  tires: {
    baseGrip: 1.15,
    loadSensitivity: 0.12,
    latB: 9.0,
    latC: 1.5,
    latE: 0.97,
    longB: 12.0,
    longC: 1.5,
    longE: 0.97,
  },

  engine: {
    torqueCurve: [
      { rpm: 900, torque: 250 },
      { rpm: 2000, torque: 340 },
      { rpm: 3000, torque: 420 },
      { rpm: 4500, torque: 470 },
      { rpm: 5500, torque: 480 },
      { rpm: 6500, torque: 445 },
      { rpm: 7000, torque: 410 },
      { rpm: 7500, torque: 330 },
    ],
    idleRpm: 900,
    redlineRpm: 7200,
    upshiftRpm: 7000,
    downshiftRpm: 3100,
    shiftDelay: 0.22,
    frictionBase: 18,
    frictionPerRpm: 0.011,
  },

  drivetrain: {
    layout: 'RWD',
    gears: [3.6, 2.2, 1.55, 1.18, 0.95, 0.78],
    reverseRatio: 3.3,
    finalDrive: 3.7,
    efficiency: 0.9,
    awdFrontBias: 0.4,
    diff: { type: 'lsd', lsdRate: 60, lsdMax: 450 },
  },

  aero: {
    cdA: 0.67,
    clFrontA: 0.55,
    clRearA: 0.85,
  },

  brakes: {
    maxTorqueTotal: 9000,
    frontBias: 0.62,
    handbrakeTorque: 6000,
    absEnabled: true,
    absSlipThreshold: 0.14,
  },

  steering: {
    maxAngle: 0.56, // ~32 degrees
    speedReduction: 0.55,
    speedLimit: 65,
  },

  assists: {
    tcEnabled: true,
    tcSlipThreshold: 0.12,
  },

  visuals: {
    paint: 0xb5121b,
    accent: 0x15181d,
  },
};

/** Typed helper: derived quantities used by the HUD and the physics. */
export function carDerived(cfg: CarConfig) {
  const g = 9.81;
  const staticFrontCorner = (cfg.mass * g * cfg.frontWeight) / 2;
  const staticRearCorner = (cfg.mass * g * (1 - cfg.frontWeight)) / 2;
  return { staticFrontCorner, staticRearCorner };
}
