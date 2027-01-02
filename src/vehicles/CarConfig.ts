/**
 * Vehicle configuration. Units: SI (m, kg, s, N, N·m, rad, rpm).
 * All values are real physics inputs used by the simulation — the garage, the HUD and the
 * performance estimates read the same numbers.
 */

export type DrivetrainLayout = 'FWD' | 'RWD' | 'AWD';
export type Compound = 'soft' | 'medium' | 'hard';
export type RimStyle = 'star' | 'mesh' | 'dish';
export type WheelDesign = 'five' | 'multi' | 'mesh' | 'dish' | 'centreLock' | 'turbine' | 'split' | 'aero';

export interface TorquePoint {
  /** Engine speed (rpm) */
  rpm: number;
  /** Crank torque (N·m) */
  torque: number;
}

/** GT3 racing livery colours and race number (all colours 0xRRGGBB). */
export interface LiverySpec {
  /** Number panel background */
  panel: number;
  /** Secondary stripe / panel trim colour */
  secondary: number;
  /** Accent stripe colour (roof and nose stripes) */
  accent: number;
  /** Race number text colour */
  numberColor: number;
  /** Mirrors and wing endplates */
  trim: number;
  /** Race number shown on the doors, bonnet and roof */
  number: string;
}

/** GT3 aero and livery options. Present only on the GT3 cars. */
export interface Gt3Spec {
  livery: LiverySpec;
  /** Roof air scoop (mid-engine cars and the 911) */
  roofScoop: boolean;
  /** Bonnet louvre vents */
  louvres: number;
  /** Centre z of the door number panel (m, body frame) */
  doorNumberZ: number;
  /** Centre z of the bonnet number panel (m, body frame) */
  bonnetNumberZ: number;
  /** Extra arch flare radius (m), default 0.10 */
  archFlare?: number;
  /** Front grille style */
  grille: 'wide' | 'star' | 'split';
}

/** Visual body description used by the parametric 3D car builder (all in metres). */
export interface CarBodySpec {
  /** Side silhouette points (z, height above ground), relative to the car origin (CoG). */
  profile: Array<[number, number]>;
  /** Cabin reference points for the glass and interior. */
  cabin: {
    windshieldBase: [number, number];
    roofFront: [number, number];
    roofRear: [number, number];
    rearGlassBase: [number, number];
    side: { z: number; y: number; len: number; h: number };
    /** Split the side glass with a B-pillar (four-seat cars). Default off (coupe). */
    bPillar?: boolean;
  };
  /** Height above which the body narrows toward the roof, the height where it is fully narrowed, and how much. */
  taperStart: number;
  taperTop: number;
  taperAmount: number;
  /** Extra radius around the tyre for the arch opening (m). Default 0.05 */
  archPad?: number;
  /** Extra outward flare of the wheel arches (m). Default 0.034 */
  archFlare?: number;
  /** Visual body width used by the model only; the physics collider keeps `CarConfig.width`. */
  visualWidth?: number;
  /** Visual track widths used by the model only; physics keeps `CarConfig.trackWidth`. */
  visualTrackFront?: number;
  visualTrackRear?: number;
  /** GT3 aero package + livery (absent on road cars and civilians) */
  gt3?: Gt3Spec;
  wing: 'none' | 'lip' | 'wing' | 'bigWing';
  headlights: 'slim' | 'round' | 'bar' | 'quad';
  taillights: 'strip' | 'round' | 'bar' | 'triple';
  exhaust: { pipes: number; side: boolean };
  scoop: boolean;
  /** Driver eye position in body-local space (x, height above ground, z) and cockpit trim. */
  cockpit: CockpitSpec;
}

/** GT3 cockpit trim and layout. All colours are hex; omitted fields fall back to defaults. */
export interface CockpitSpec {
  /** Driver eye position in body-local space (x, height above ground, z). */
  eye: [number, number, number];
  /** Dashboard colour */
  dash?: number;
  /** Roll cage colour */
  cage?: number;
  /** Seat shell colour */
  seat?: number;
  /** Trim accent (belts, wheel marker, door pull); defaults to the livery accent */
  accent?: number;
  /** Main instrument: digital race display or twin analogue dials */
  display?: 'digital' | 'analogue';
  /** Steering wheel rim: flat-bottom or round */
  wheel?: 'flat' | 'round';
  /** Low dash with a raised tunnel (mid-engine cars) instead of a full-width dash */
  lowDash?: boolean;
}

export interface CarConfig {
  id: string;
  name: string;
  /** Short class label shown in the garage, e.g. "Mid-engine supercar". */
  carClass: string;
  description: string;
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
  /** Visual tyre widths (m) */
  wheelWidthFront: number;
  wheelWidthRear: number;
  /** Rotational inertia of one wheel + tyre (kg·m²) */
  wheelInertia: number;
  /** Height of the suspension strut top (raycast origin) relative to the centre of gravity (m) */
  strutTopY: number;
  /** Human-readable gearbox label and number of gears (derived from drivetrain.gears) */
  gearboxName: string;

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
    /** Base friction coefficient on dry asphalt with the default compound */
    baseGrip: number;
    /** Default tyre compound fitted to this car */
    compound: Compound;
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
    /** Turbocharger boost response (absent on naturally aspirated engines) */
    turbo?: {
      /** rpm where the turbo is at full boost */
      spoolRpm: number;
      /** rpm below which boost is minimal */
      thresholdRpm: number;
      /** Boost build time constant on throttle (s) */
      lag: number;
    };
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
    /** Default front axle share of brake torque (0..1) */
    frontBias: number;
    /** Rear wheel lock torque from the handbrake (N·m per wheel) */
    handbrakeTorque: number;
    /** Default ABS setting */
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
    /** Default traction control setting */
    tcEnabled: boolean;
    /** Driven-wheel slip ratio above which traction control cuts engine torque */
    tcSlipThreshold: number;
    /** Default electronic stability control setting */
    escEnabled: boolean;
  };

  /** Paint and lighting colours for the 3D model */
  visuals: {
    paint: number;
    accent: number;
    caliper: number;
    rim: number;
    /** Selectable paint colours in the garage */
    paintOptions: number[];
    /** Default wheel design for this car (the garage 5-spoke / mesh / dish buttons override it) */
    wheelDesign: WheelDesign;
  };

  body: CarBodySpec;
}

export interface CarSetup {
  /** Front brake share (0.45..0.82) */
  brakeBias: number;
  suspension: 'soft' | 'standard' | 'stiff';
  compound: Compound;
  abs: boolean;
  tc: boolean;
  esc: boolean;
  transmission: 'auto' | 'manual';
}

/** Grip multiplier per tyre compound (dry asphalt). */
export const COMPOUND_GRIP: Record<Compound, number> = {
  soft: 1.08,
  medium: 1.0,
  hard: 0.92,
};

/** Suspension preset multipliers: [spring, damper, anti-roll bar] */
export const SUSPENSION_SCALE: Record<CarSetup['suspension'], [number, number, number]> = {
  soft: [0.8, 0.8, 0.62],
  standard: [1, 1, 1],
  stiff: [1.35, 1.35, 1.55],
};

/** Default setup derived from a car config. */
export function defaultSetup(cfg: CarConfig): CarSetup {
  return {
    brakeBias: cfg.brakes.frontBias,
    suspension: 'standard',
    compound: cfg.tires.compound,
    abs: cfg.brakes.absEnabled,
    tc: cfg.assists.tcEnabled,
    esc: cfg.assists.escEnabled,
    transmission: 'auto',
  };
}

/** Typed helper: derived quantities used by the HUD and the physics. */
export function carDerived(cfg: CarConfig) {
  const g = 9.81;
  const staticFrontCorner = (cfg.mass * g * cfg.frontWeight) / 2;
  const staticRearCorner = (cfg.mass * g * (1 - cfg.frontWeight)) / 2;
  return { staticFrontCorner, staticRearCorner };
}
