/**
 * Race rules and the AI field for Phase 8.
 *
 * RaceDirector owns one race: the grid, the start lights, every entrant's lap counting,
 * track-limit penalties, live positions and gaps, the finish and the results table. It also
 * steps the AI cars (real Car physics + AiDriver, same world as the player) so the exact same
 * code runs in the game and in the headless tests.
 *
 * Racing rules implemented here:
 *  - 5 red start lights; all go out together after a short random hold -> GO.
 *  - Lap = forward crossing of the start line with continuous progress (no teleport gains).
 *  - Track limits: more than 0.35 s beyond the kerbs in one excursion = +1.0 s penalty, added
 *    to the finish time (shown as "TRACK LIMITS +1s").
 *  - Positions by total distance; gaps in seconds (distance / average pace) or by finish time.
 *  - Championship: 5 rounds, points 10-8-6-5-4-3, saved in localStorage.
 */
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d';
import type { SurfaceDef } from '../engine/Surface';
import { Car, type CarInput } from '../vehicles/Car';
import { CarModel } from '../vehicles/CarModel';
import type { CarConfig } from '../vehicles/CarConfig';
import { defaultSetup } from '../vehicles/CarConfig';
import type { Track } from '../tracks/Track';
import { CIRCUITS } from '../tracks/circuits';
import type { RacingLine } from './RacingLine';
import { AiDriver, difficultyDef, type AiNeighbor, type DifficultyId } from './AiDriver';
import { getCarConfig } from '../vehicles/cars';
import { panelForBodyLocal, VehicleCondition, type HitInfo, type HitResult } from './Damage';
export type { DifficultyId } from './AiDriver';

const _dv = new THREE.Vector3();
const _dq = new THREE.Quaternion();


export type RaceModeId = 'free' | 'single' | 'sprint' | 'championship';

export interface RaceModeDef {
  id: RaceModeId;
  label: string;
  /** Laps per race (0 = free practice, no race) */
  laps: number;
  /** Rounds in the championship (0 = not a championship) */
  rounds: number;
  blurb: string;
}

export const RACE_MODES: Record<RaceModeId, RaceModeDef> = {
  free: { id: 'free', label: 'Free practice', laps: 0, rounds: 0, blurb: 'Open circuit · no opponents' },
  single: { id: 'single', label: 'Single race', laps: 3, rounds: 0, blurb: '3 laps · grid start · 5 AI' },
  sprint: { id: 'sprint', label: 'Sprint', laps: 1, rounds: 0, blurb: '1 lap dash · grid start · 5 AI' },
  championship: { id: 'championship', label: 'Championship', laps: 2, rounds: 5, blurb: '5 rounds × 2 laps · points 10-8-6-5-4-3' },
};
export const RACE_MODE_ORDER: RaceModeId[] = ['free', 'single', 'sprint', 'championship'];
export const POINTS = [10, 8, 6, 5, 4, 3];

export function raceModeDef(id: string): RaceModeDef {
  return (RACE_MODES as Record<string, RaceModeDef>)[id] ?? RACE_MODES.free;
}

/** A physics step (120 Hz) of control for the AI; mirrors CarInput. */
export const ZERO_INPUT: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, shiftUp: false, shiftDown: false, toggleAuto: false };

/** Fixed driver roster for the AI grid (id, name). The player always takes the remaining car. */
export const AI_DRIVERS: Array<{ id: string; name: string }> = [
  { id: 'ai1', name: 'R. VEGA' },
  { id: 'ai2', name: 'M. SATO' },
  { id: 'ai3', name: 'L. DUVAL' },
  { id: 'ai4', name: 'A. NOVAK' },
  { id: 'ai5', name: 'K. MENSAH' },
];
/** Per-driver base pace offset around the difficulty pace (spread of the AI field) */
export const AI_SKILLS: Record<string, number> = { ai1: 0.995, ai2: 0.995, ai3: 0.99, ai4: 0.995, ai5: 0.993 };
export const PLAYER_ID = 'player';
export const PLAYER_NAME = 'YOU';

export const LIGHTS_TOTAL = 5;

export interface RacerState {
  index: number;
  id: string;
  name: string;
  carId: string;
  carName: string;
  isPlayer: boolean;
  /** Laps completed */
  lapsDone: number;
  /** Current lap number (1-based) */
  lap: number;
  s: number;
  progress: number;
  speed: number;
  position: number;
  lastLap: number | null;
  bestLap: number | null;
  lapTimes: number[];
  finished: boolean;
  finishTime: number | null;
  penalties: number;
  penaltyTime: number;
  gapLeader: number;
  gapAhead: number;
  lapsDown: number;
  /** "LEADER", "+1.234", "+1 LAP", "DNF" (filled for display each step) */
  gapText: string;
  prevIdx: number;
  samplePos: number;
  lapLine: number;
  lapStart: number;
  /** True once the car has crossed the start line for the first time (lap 1 begins there) */
  hasStarted: boolean;
  offTime: number;
  offCounted: boolean;
  idx: number;
  lateral: number;
  topSpeed: number;
  // internal (finished ordering)
  finishOrder: number;
}

export interface RaceResultRow {
  position: number;
  id: string;
  name: string;
  carId: string;
  carName: string;
  isPlayer: boolean;
  totalTime: number | null;
  bestLap: number | null;
  penalties: number;
  penaltyTime: number;
  laps: number;
  gap: string;
  points: number;
}

export interface Opponent {
  racer: RacerState;
  car: Car;
  cfg: CarConfig;
  model: CarModel;
  driver: AiDriver;
  /** Visual / panel damage state (Phase 13). AI performance is not changed by it. */
  condition: VehicleCondition;
  /** Pre-collision velocity of the last step (for impact direction) */
  prevVel: { x: number; y: number; z: number };
  /** Impact energy accumulator (speed loss over a few steps) */
  impactAcc: number;
  prevSpeed: number;
}

/** An AI impact that needs visual damage (drained by DriveSession every fixed step). */
export interface AiDamageEvent {
  opponent: Opponent;
  hit: HitInfo;
  result: HitResult;
}

export interface GridSlot {
  id: string;
  name: string;
  carId: string;
  isPlayer: boolean;
  paint?: number;
  wheelColor?: number;
}

export interface DirectorOptions {
  world: RAPIER.World;
  track: Track;
  scene: THREE.Object3D;
  line: RacingLine;
  playerCar: Car;
  playerCfg: CarConfig;
  /** Grid in order, pole first. Must contain exactly one player entry. */
  grid: GridSlot[];
  mode: RaceModeId;
  laps: number;
  difficulty: DifficultyId;
  surfaceOf: (handle: number) => SurfaceDef;
  /** Current asphalt grip (weather). 1 = dry. */
  gripNow: () => number;
  /** Create visible car models (true in the game, false or true in tests) */
  models?: boolean;
  /** Fixed seed for the start-light hold and AI mistakes */
  seed?: number;
}

function rng32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Put slots on a staggered 2-wide grid behind the start line. */
export function placeOnGrid(track: Track, cogHeight: number, slot: number, total = 6): { x: number; y: number; z: number; yaw: number; idx: number; lateral: number } {
  const N = track.sampleCount;
  const sp = track.spacing;
  const row = Math.floor(slot / 2);
  const col = slot % 2 === 0 ? 0 : 1; // even = left column
  const rows = Math.max(1, Math.ceil(total / 2));
  // The grid sits just past the start/finish line (the same convention as the solo track
  // timing, where lap 1 is a full lap from the standing start). Slot 0 is pole and starts
  // furthest ahead; the last row is 2 m past the line, rows are 13 m apart and the left column
  // is staggered 4.5 m further forward than the right (room for the field to fan out at the start).
  const stagger = rows > 1 ? 4.5 : 0;
  const ahead = 2 + (rows - 1 - row) * 13 + (col === 0 ? stagger : 0);
  const idx = Math.round(track.gridSample + ahead / sp) % N;
  const lateral = gridSlotLateral(slot);
  const pose = track.poseAt(idx, cogHeight, lateral);
  return { ...pose, idx, lateral };
}

/** Lateral offset of grid slot k (the column), for the launch lane logic */
export function gridSlotLateral(k: number): number {
  return k % 2 === 0 ? 1.55 : -1.55;
}

/** Default AI grid order (no qualifying): the AI drivers in roster order, player last (P6). */
export function defaultGrid(playerCarId: string): GridSlot[] {
  const others = CAR_IDS.filter((id) => id !== playerCarId);
  const slots: GridSlot[] = AI_DRIVERS.map((d, i) => ({ id: d.id, name: d.name, carId: others[i] ?? CAR_IDS[0], isPlayer: false }));
  slots.push({ id: PLAYER_ID, name: PLAYER_NAME, carId: playerCarId, isPlayer: true });
  return slots;
}

/** Reorder a grid by qualifying times (fastest first). */
export function gridFromQualifying(playerCarId: string, playerTime: number, aiTimes: Record<string, number>): GridSlot[] {
  const base = defaultGrid(playerCarId);
  const times: Record<string, number> = { [PLAYER_ID]: playerTime, ...aiTimes };
  return [...base].sort((a, b) => (times[a.id] ?? 99) - (times[b.id] ?? 99));
}

/** All six car ids in a stable order (matches CARS in vehicles/cars.ts) */
export const CAR_IDS = ['aurelia', 'kestrel', 'hikari', 'vanguard', 'zephyr', 'sovereign', 'amg', 'mclaren'];

/** Points table after the round is done: id -> total points. */
export function awardPoints(points: Record<string, number>, order: string[]): Record<string, number> {
  const next = { ...points };
  order.forEach((id, i) => {
    next[id] = (next[id] ?? 0) + (POINTS[i] ?? 0);
  });
  return next;
}

// ---- Championship save ----

export interface ChampionshipState {
  /** Current round index 0..4 */
  round: number;
  /** Points per driver id */
  points: Record<string, number>;
  /** Winner driver id per completed round, and the finishing order */
  history: Array<{ circuitId: string; order: string[] }>;
  done: boolean;
}

const CHAMP_KEY = 'velocity.champ.v1';

export function newChampionship(): ChampionshipState {
  const points: Record<string, number> = { [PLAYER_ID]: 0 };
  for (const d of AI_DRIVERS) points[d.id] = 0;
  return { round: 0, points, history: [], done: false };
}

export function loadChampionship(): ChampionshipState {
  try {
    const raw = localStorage.getItem(CHAMP_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<ChampionshipState>;
      if (typeof p.round === 'number' && p.round >= 0 && p.round < CIRCUITS.length && p.points && typeof p.points === 'object') {
        const base = newChampionship();
        for (const k of Object.keys(base.points)) {
          const v = (p.points as Record<string, unknown>)[k];
          if (typeof v === 'number' && isFinite(v)) base.points[k] = v;
        }
        base.round = Math.floor(p.round);
        base.history = Array.isArray(p.history) ? p.history : [];
        base.done = p.done === true;
        return base;
      }
    }
  } catch {
    // storage unavailable: fresh championship
  }
  return newChampionship();
}

export function saveChampionship(s: ChampionshipState): void {
  try {
    localStorage.setItem(CHAMP_KEY, JSON.stringify(s));
  } catch {
    // ignore
  }
}

// ================================================================================================
// RaceDirector
// ================================================================================================

export class RaceDirector {
  readonly track: Track;
  readonly world: RAPIER.World;
  readonly line: RacingLine;
  readonly mode: RaceModeId;
  readonly laps: number;
  readonly difficulty: DifficultyId;
  readonly playerCar: Car;
  readonly playerCfg: CarConfig;
  readonly racers: RacerState[] = [];
  readonly opponents: Opponent[] = [];
  /** 0..LIGHTS_TOTAL red lights currently on */
  lightsOn = 0;
  state: 'countdown' | 'racing' | 'finished' = 'countdown';
  /** Race clock (s), 0 until the lights go out */
  raceTime = 0;
  /** Seconds since the lights went out (for the GO! flash), 0 after 1.6 s */
  goFlash = 0;
  /** Seconds elapsed since the player finished (for the results delay) */
  sincePlayerFinished = 0;
  /** Last penalty banner (text + remaining display time) */
  penaltyFlash = '';
  penaltyFlashTime = 0;
  /** Seconds of countdown elapsed */
  countdown = 0;
  /** Engine speed the player held when the lights went out (rpm) */
  launchRpm: number | null = null;
  /** Target grid revving speed for each AI car (rpm) */
  private readonly aiRevTargets: number[] = [];
  private goAt: number;
  private readonly rng: () => number;
  private readonly scene: THREE.Object3D;
  private readonly surfaceOf: (h: number) => SurfaceDef;
  private readonly gripNow: () => number;
  private readonly models: boolean;
  private finishCounter = 0;
  private readonly offLimit: number;
  private readonly maxStep: number;
  private readonly N: number;
  private readonly L: number;
  private readonly sp: number;
  /** Optional profiler hook (Phase 14 profiling mode); null = no timing overhead. */
  prof: { add(name: string, ms: number): void } | null = null;

  constructor(opts: DirectorOptions) {
    this.track = opts.track;
    this.world = opts.world;
    this.line = opts.line;
    this.mode = opts.mode;
    this.laps = Math.max(1, opts.laps);
    this.difficulty = opts.difficulty;
    this.playerCar = opts.playerCar;
    this.playerCfg = opts.playerCfg;
    this.scene = opts.scene;
    this.surfaceOf = opts.surfaceOf;
    this.gripNow = opts.gripNow;
    this.models = opts.models !== false;
    this.N = opts.track.sampleCount;
    this.L = opts.track.length;
    this.sp = opts.track.spacing;
    this.rng = rng32(opts.seed ?? 0x7ace8);
    this.goAt = 0.9 + LIGHTS_TOTAL * 0.75 + 0.75 + this.rng() * 0.85;
    this.offLimit = opts.track.halfWidth + opts.track.kerbWidth + 0.6;
    this.maxStep = Math.max(8, (105 * 3.0) / 120 / Math.max(0.2, this.sp) + 4);
    const diff = difficultyDef(opts.difficulty);

    opts.grid.forEach((slot, i) => {
      const racer: RacerState = {
        index: i, id: slot.id, name: slot.name, carId: slot.carId, carName: '', isPlayer: slot.isPlayer,
        lapsDone: 0, lap: 1, s: 0, progress: 0, speed: 0, position: i + 1, lastLap: null, bestLap: null, lapTimes: [],
        finished: false, finishTime: null, penalties: 0, penaltyTime: 0, gapLeader: 0, gapAhead: 0, lapsDown: 0, gapText: '',
        prevIdx: 0, samplePos: 0, lapLine: 0, lapStart: 0, hasStarted: false, offTime: 0, offCounted: false, idx: 0, lateral: 0, topSpeed: 0, finishOrder: 0,
      };
      this.racers.push(racer);
      if (slot.isPlayer) {
        racer.carName = opts.playerCfg.name;
        const pose = placeOnGrid(opts.track, opts.playerCfg.cogHeight, i, opts.grid.length);
        this.playerCar.resetPose({ x: pose.x, y: pose.y, z: pose.z } as never, { x: 0, y: Math.sin(pose.yaw / 2), z: 0, w: Math.cos(pose.yaw / 2) } as never);
        // Grid formation: in first gear with the clutch open so the player can rev the engine
        this.playerCar.drivetrain.prepareStart(opts.playerCfg);
        racer.idx = pose.idx;
        racer.lateral = pose.lateral;
        racer.prevIdx = pose.idx;
        racer.samplePos = pose.idx;
      } else {
        const cfg = carCfgFor(slot.carId);
        racer.carName = cfg.name;
        const car = new Car(cfg, opts.world);
        car.setSetup({ ...defaultSetup(cfg), transmission: 'auto' });
        const model = new CarModel(cfg, this.scene, { paint: slot.paint ?? cfg.visuals.paint, wheelStyle: 'star', wheelColor: slot.wheelColor ?? cfg.visuals.rim, caliperColor: cfg.visuals.caliper });
        if (!this.models) model.bodyGroup.visible = false;
        const pose = placeOnGrid(opts.track, cfg.cogHeight, i, opts.grid.length);
        car.resetPose({ x: pose.x, y: pose.y, z: pose.z } as never, { x: 0, y: Math.sin(pose.yaw / 2), z: 0, w: Math.cos(pose.yaw / 2) } as never);
        car.drivetrain.prepareStart(cfg);
        // AI grid revs: 64-74 % of redline (spread across the grid, no RNG draw so the
        // existing AI seeds and race randomness stay exactly the same)
        this.aiRevTargets.push(cfg.engine.redlineRpm * (0.64 + ((i * 37) % 11) / 100));
        const driver = new AiDriver(opts.track, cfg, this.line, {
          difficulty: diff,
          skill: AI_SKILLS[slot.id] ?? 1,
          seed: 9000 + i * 7919 + Math.round(this.rng() * 1000),
        });
        driver.afterReset(pose.idx);
        driver.setLaunchLane(pose.lateral);
        racer.idx = pose.idx;
        racer.lateral = pose.lateral;
        racer.prevIdx = pose.idx;
        racer.samplePos = pose.idx;
        this.opponents.push({
          racer,
          car,
          cfg,
          model,
          driver,
          condition: new VehicleCondition(),
          prevVel: { x: 0, y: 0, z: 0 },
          impactAcc: 0,
          prevSpeed: 0,
        });
      }
    });
  }

  get finished(): boolean {
    return this.state === 'finished';
  }

  get player(): RacerState {
    const p = this.racers.find((r) => r.isPlayer);
    return p!;
  }

  /**
   * Advance the whole field by one physics step: the player car with `playerInput`, each AI car
   * with its driver's input, then one world.step(). Returns the input actually applied to the
   * player (zero throttle/brake during the countdown). Call once per fixed step.
   */
  step(dt: number, playerInput: CarInput): CarInput {
    const others: CarInput[] = [];
    if (this.state === 'countdown') {
      this.countdown += dt;
      this.lightsOn = Math.min(LIGHTS_TOTAL, Math.max(0, Math.floor((this.countdown - 0.9) / 0.75) + 1));
      if (this.countdown >= this.goAt) {
        this.state = 'racing';
        this.lightsOn = 0;
        this.goFlash = 1.6;
        this.raceTime = 0;
        // Remember the revs the player held at the drop; the launch clutch uses them
        this.launchRpm = this.playerCar.drivetrain.rpm;
        this.playerCar.drivetrain.beginLaunch();
        for (const r of this.racers) {
          r.lapStart = 0;
          r.samplePos = r.idx;
          r.prevIdx = r.idx;
          r.lapLine = 0;
          r.hasStarted = true;
        }
        for (const o of this.opponents) {
          o.car.drivetrain.beginLaunch();
          o.driver.beginLaunch(o.racer.index * 0.3);
        }
      }
    }

    // Effective player input
    let eff: CarInput;
    if (this.state === 'countdown') {
      // Held on the handbrake; the player may rev the engine.
      eff = { throttle: playerInput.throttle, brake: 0, steer: 0, handbrake: true, shiftUp: false, shiftDown: false, toggleAuto: false };
    } else if (this.state === 'finished' && this.player.finished) {
      // Cool-down: no throttle input after the flag
      eff = { throttle: 0, brake: 0.35, steer: playerInput.steer, handbrake: false, shiftUp: false, shiftDown: false, toggleAuto: false };
    } else {
      eff = playerInput;
    }

    const P = this.prof;
    let tP = P ? performance.now() : 0;
    this.playerCar.step(dt, eff, this.world, this.surfaceOf);
    if (P) {
      const n = performance.now();
      P.add('physics.playerStep', n - tP);
      tP = n;
    }

    // AI cars
    const grip = this.gripNow();
    let aiControlMs = 0;
    let aiStepMs = 0;
    for (let k = 0; k < this.opponents.length; k++) {
      const o = this.opponents[k];
      let input: CarInput;
      let tc = P ? performance.now() : 0;
      if (this.state === 'finished') {
        input = { throttle: 0, brake: 0.4, steer: 0, handbrake: false, shiftUp: false, shiftDown: false, toggleAuto: false };
      } else if (this.state === 'countdown') {
        // AI rev on the grid: hold a target near the best launch band with small blips
        const target = this.aiRevTargets[k] * (1 + 0.025 * Math.sin(this.countdown * 3.1 + k * 1.7));
        const rpm = o.car.drivetrain.rpm;
        const revThrottle = clamp01((target - rpm) / 450);
        input = { throttle: revThrottle, brake: 0, steer: 0, handbrake: true, shiftUp: false, shiftDown: false, toggleAuto: false };
      } else if (o.racer.finished) {
        // Cool-down: keep circulating at a good pace with no traffic logic so the car does not
        // stop on the racing line and block the cars still finishing
        input = o.driver.control(o.car, dt, [], grip);
      } else {
        const neighbors = this.neighborsOf(o.racer);
        input = o.driver.control(o.car, dt, neighbors, grip);
      }
      // Weather applies to the AI cars too
      const pw = this.playerCar.weather;
      o.car.weather.asphaltGrip = pw.asphaltGrip;
      o.car.weather.offGrip = pw.offGrip;
      o.car.weather.snowGrip = pw.snowGrip;
      o.car.weather.rollingAdd = pw.rollingAdd;
      if (P) {
        const n = performance.now();
        aiControlMs += n - tc;
        tc = n;
      }
      o.car.step(dt, input, this.world, this.surfaceOf);
      if (P) aiStepMs += performance.now() - tc;
      others.push(input);
    }
    this.lastAiInputs = others;
    if (P) {
      P.add('ai.control', aiControlMs);
      P.add('physics.aiStep', aiStepMs);
      tP = performance.now();
    }

    // Remember the pre-collision velocity of every AI car for impact detection
    let aiDamageOn = false;
    if (this.models) {
      aiDamageOn = true;
      for (const o of this.opponents) {
        const lv = o.car.body.linvel();
        o.prevVel.x = lv.x;
        o.prevVel.y = lv.y;
        o.prevVel.z = lv.z;
        o.prevSpeed = Math.hypot(lv.x, lv.y, lv.z);
      }
    }
    if (P) {
      const n = performance.now();
      P.add('ai.other', n - tP);
      tP = n;
    }

    this.world.step();
    // Save the render snapshot of every AI car (the player car is saved by DriveSession).
    // Without this the AI models stay frozen on the grid even though physics moves them.
    for (const o of this.opponents) o.car.saveSnapshot();
    if (P) {
      const n = performance.now();
      P.add('physics.worldStep', n - tP);
      tP = n;
    }

    // AI visual damage: a sudden speed loss (wall / car contact) is an impact on the body box
    if (aiDamageOn) {
      for (const o of this.opponents) {
        const lv = o.car.body.linvel();
        const drop = o.prevSpeed - Math.hypot(lv.x, lv.y, lv.z);
        if (drop > 0.15) o.impactAcc += drop;
        o.impactAcc *= 0.9;
        if (o.impactAcc > 2.5) {
          this.recordAiHit(o, Math.min(1, o.impactAcc / 22), lv.x, lv.y, lv.z);
          o.impactAcc = 0;
        }
      }
    }

    // AI recovery reset (only after the driver has tried to reverse out and is still stuck)
    for (const o of this.opponents) {
      if (o.driver.needsReset) {
        const idx = o.driver.idx;
        const pose = this.track.poseAt(idx, o.cfg.cogHeight, this.line.offsets[idx]);
        o.car.resetPose({ x: pose.x, y: pose.y, z: pose.z } as never, { x: 0, y: Math.sin(pose.yaw / 2), z: 0, w: Math.cos(pose.yaw / 2) } as never);
        o.driver.afterReset(idx);
      }
    }
    if (P) {
      const n = performance.now();
      P.add('ai.damage', n - tP);
      tP = n;
    }

    this.postStep(dt);
    if (P) P.add('race.postStep', performance.now() - tP);
    return eff;
  }

  /** Inputs applied to the AI cars on the last step (for audio / tests). */
  lastAiInputs: CarInput[] = [];

  /** AI damage events waiting for DriveSession to turn them into dents, debris and particles */
  readonly damageEvents: AiDamageEvent[] = [];

  /** Turn one AI impact into a panel hit (visual only: AI cars keep their pace). */
  private recordAiHit(o: Opponent, strength: number, vx: number, vy: number, vz: number): void {
    const dvx = o.prevVel.x - vx;
    const dvy = o.prevVel.y - vy;
    const dvz = o.prevVel.z - vz;
    const len = Math.hypot(dvx, dvy, dvz);
    if (len < 1e-4) return;
    // Velocity change direction in the car frame (impact pushes the car along it)
    const r = o.car.body.rotation();
    _dq.set(r.x, r.y, r.z, r.w).invert();
    _dv.set(dvx / len, dvy / len, dvz / len).applyQuaternion(_dq);
    const dx = _dv.x;
    const dy = _dv.y;
    const dz = _dv.z;
    const cfg = o.cfg;
    const x = dx * cfg.width * 0.45;
    const y = dy * cfg.height * 0.45;
    const z = dz * cfg.length * 0.45;
    const panel = panelForBodyLocal(cfg, x, y, z);
    let wheel = -1;
    if (panel === 'frontWingL') wheel = 0;
    else if (panel === 'frontWingR') wheel = 1;
    else if (panel === 'rearQuarterL') wheel = 2;
    else if (panel === 'rearQuarterR') wheel = 3;
    const hit: HitInfo = { strength, panel, local: [x, y, z], dir: [dx, dy, dz], wheel };
    const result = o.condition.addHit(hit);
    this.damageEvents.push({ opponent: o, hit, result });
    if (this.damageEvents.length > 32) this.damageEvents.shift();
  }

  /** Events collected since the last call (DriveSession drains this every fixed step). */
  takeDamageEvents(): AiDamageEvent[] {
    if (this.damageEvents.length === 0) return [];
    return this.damageEvents.splice(0, this.damageEvents.length);
  }

  /** Neighbours of a racer in track coordinates (for its AI driver). */
  neighborsOf(r: RacerState): AiNeighbor[] {
    const out: AiNeighbor[] = [];
    for (const other of this.racers) {
      if (other === r || other.finished) continue;
      let d = other.idx - r.idx;
      if (d > this.N / 2) d -= this.N;
      if (d < -this.N / 2) d += this.N;
      // A slow car is a hazard to drive around, except during the launch phase after the lights
      // go out, when the whole grid is still moving off together.
      const hazard = other.speed < 1.5 && this.goFlash <= 0;
      out.push({ lateral: other.lateral, along: d * this.sp, speed: other.speed, hazard });
    }
    return out;
  }

  private postStep(dt: number): void {
    if (this.goFlash > 0) this.goFlash = Math.max(0, this.goFlash - dt);
    if (this.penaltyFlashTime > 0) {
      this.penaltyFlashTime -= dt;
      if (this.penaltyFlashTime <= 0) this.penaltyFlash = '';
    }
    if (this.state === 'countdown') return;
    if (this.state === 'racing') this.raceTime += dt;

    // Per-racer sample position, lap counting, penalties
    for (const r of this.racers) {
      const car = r.isPlayer ? this.playerCar : this.opponents.find((o) => o.racer === r)!.car;
      const t = car.body.translation();
      const idx = this.track.nearestSample(t.x, t.z, r.prevIdx);
      const lat = this.track.lateralAt(t.x, t.z, idx).lateral;
      r.idx = idx;
      r.lateral = lat;
      r.speed = car.speedAbs;
      r.topSpeed = Math.max(r.topSpeed, car.speedAbs * 3.6);
      r.s = idx * this.sp;

      // Continuous progress and lap counting
      let d = idx - r.prevIdx;
      if (d > this.N / 2) d -= this.N;
      if (d < -this.N / 2) d += this.N;
      r.prevIdx = idx;
      if (Math.abs(d) > this.maxStep) {
        // Teleport / reset: snap without advancing the lap counter
        r.samplePos = r.lapLine * this.N + idx;
      } else {
        r.samplePos += d;
        const newLine = Math.floor(r.samplePos / this.N);
        if (newLine > r.lapLine && !r.finished) {
          r.lapLine = newLine;
          if (!r.hasStarted) {
            // First crossing from the grid: the clock for lap 1 starts here
            r.hasStarted = true;
            r.lapStart = this.raceTime;
          } else {
            const lapTime = this.raceTime - r.lapStart;
            r.lapStart = this.raceTime;
            r.lastLap = lapTime;
            r.lapTimes.push(lapTime);
            if (r.bestLap === null || lapTime < r.bestLap) r.bestLap = lapTime;
            r.lapsDone++;
            r.lap = r.lapsDone + 1;
            if (r.lapsDone >= this.laps) {
              r.finished = true;
              r.finishOrder = ++this.finishCounter;
              r.finishTime = this.raceTime + r.penaltyTime;
              if (r.isPlayer) this.sincePlayerFinished = 0;
            }
          }
        }
      }
      r.progress = r.samplePos * this.sp;

      // Track limits: beyond the kerbs for more than 0.35 s in one excursion -> +1 s
      if (!r.finished && this.state === 'racing') {
        if (Math.abs(lat) > this.offLimit) {
          r.offTime += dt;
          if (r.offTime > 0.35 && !r.offCounted) {
            r.offCounted = true;
            r.penalties++;
            r.penaltyTime += 1.0;
            if (r.isPlayer) {
              this.penaltyFlash = 'TRACK LIMITS · +1 s PENALTY';
              this.penaltyFlashTime = 3.0;
            }
          }
        } else {
          r.offTime = 0;
          r.offCounted = false;
        }
      }
    }

    // Order: finished cars by (penalised) finish time, then the rest by distance
    const order = [...this.racers].sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime! - b.finishTime!;
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      return b.progress - a.progress;
    });
    const leader = order[0];
    let prev: RacerState | null = null;
    order.forEach((r, i) => {
      r.position = i + 1;
      if (r === leader) {
        r.gapLeader = 0;
        r.gapAhead = 0;
        r.lapsDown = 0;
        r.gapText = r.finished ? 'WINNER' : 'LEADER';
      } else {
        const ref = prev ?? leader;
        // Gap to the leader
        if (r.finished && leader.finished) {
          r.gapLeader = (r.finishTime ?? 0) - (leader.finishTime ?? 0);
        } else {
          const dist = leader.progress - r.progress;
          r.lapsDown = Math.max(0, Math.floor(dist / this.L));
          // Average pace of the car itself over the race = seconds per metre
          const avgPace = Math.max(12, r.progress / Math.max(1, this.raceTime));
          r.gapLeader = dist / avgPace;
        }
        // Gap to the car ahead
        if (r.lapsDown > 0 && !(r.finished && leader.finished)) {
          r.gapAhead = 0;
          r.gapText = `+${r.lapsDown} LAP`;
        } else if (r.finished && ref.finished) {
          r.gapAhead = (r.finishTime ?? 0) - (ref.finishTime ?? 0);
          r.gapText = `+${r.gapAhead.toFixed(3)}`;
        } else {
          const dist = ref.progress - r.progress;
          const avgPace = Math.max(12, r.progress / Math.max(1, this.raceTime));
          r.gapAhead = Math.max(0, dist / avgPace);
          r.gapText = `+${r.gapAhead.toFixed(3)}`;
        }
      }
      prev = r;
    });

    // Finish conditions: everyone home, or the player is home and the rest get 25 s to finish
    if (this.state === 'racing') {
      const allDone = this.racers.every((r) => r.finished);
      if (this.player.finished) this.sincePlayerFinished += dt;
      const timeout = this.player.finished && this.sincePlayerFinished > 25;
      if (allDone || timeout) {
        this.state = 'finished';
      }
    }
  }

  /** Live standings rows for the HUD (sorted by position). */
  standings(): Array<{ position: number; name: string; isPlayer: boolean; gap: string; finished: boolean; lap: number }> {
    return [...this.racers]
      .sort((a, b) => a.position - b.position)
      .map((r) => ({ position: r.position, name: r.name, isPlayer: r.isPlayer, gap: r.gapText, finished: r.finished, lap: Math.min(this.laps, r.lap) }));
  }

  /** Live world positions of every car (player + AI) for the minimap. */
  carPositions(): Array<{ x: number; z: number; isPlayer: boolean; position: number }> {
    const out: Array<{ x: number; z: number; isPlayer: boolean; position: number }> = [];
    for (const o of this.opponents) {
      const t = o.car.body.translation();
      out.push({ x: t.x, z: t.z, isPlayer: false, position: o.racer.position });
    }
    const p = this.playerCar.body.translation();
    out.push({ x: p.x, z: p.z, isPlayer: true, position: this.player.position });
    return out;
  }

  /** Final results table (valid once state === 'finished'; before that, the live order projected). */
  results(): RaceResultRow[] {
    const order = [...this.racers].sort((a, b) => a.position - b.position);
    const winner = order[0];
    return order.map((r) => {
      let gap: string;
      if (r.finished && winner.finished) {
        gap = r === winner ? 'WINNER' : `+${Math.max(0, r.finishTime! - winner.finishTime!).toFixed(3)}`;
      } else if (r.finished) {
        gap = 'FINISHED';
      } else {
        gap = 'DNF';
      }
      return {
        position: r.position,
        id: r.id,
        name: r.name,
        carId: r.carId,
        carName: r.carName,
        isPlayer: r.isPlayer,
        totalTime: r.finished ? r.finishTime : null,
        bestLap: r.bestLap,
        penalties: r.penalties,
        penaltyTime: r.penaltyTime,
        laps: r.lapsDone,
        gap,
        points: r.finished ? POINTS[r.position - 1] ?? 0 : 0,
      };
    });
  }

  /** Player's current lap time (race clock based includes penalties only at the finish). */
  playerClock(): number {
    return this.raceTime;
  }

  dispose(): void {
    for (const o of this.opponents) {
      o.car.dispose(this.world);
      o.model.dispose();
    }
    this.opponents.length = 0;
  }
}

function carCfgFor(id: string): CarConfig {
  return getCarConfig(id);
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
