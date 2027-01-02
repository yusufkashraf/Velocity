/**
 * Headless tests for the racing line and the AI driver (and later full races).
 * Not part of the production bundle; import from the browser console / tests.
 */
import RAPIER from '@dimforge/rapier3d';
import { CARS, getCarConfig } from '../vehicles/cars';
import { defaultSetup } from '../vehicles/CarConfig';
import { Car } from '../vehicles/Car';
import { Track } from '../tracks/Track';
import { getCircuitDef } from '../tracks/circuits';
import { buildRacingLine, lineSummary, type LineOptions, type RacingLine } from '../systems/RacingLine';
import { AiDriver, DIFFICULTY_ORDER, difficultyDef, type DifficultyId } from '../systems/AiDriver';
import { SURFACES } from '../engine/Surface';

const DT = 1 / 120;

export interface AiLapRecord {
  time: number;
  /** Seconds spent with the car beyond the kerbs during this lap */
  offTrack: number;
  resets: number;
  recoveries: number;
  mistakes: number;
  topKmh: number;
}

export interface AiRunResult {
  circuitId: string;
  carId: string;
  difficulty: DifficultyId;
  laps: AiLapRecord[];
  best: number | null;
  avg: number | null;
  topKmh: number;
  offTrackTotal: number;
  resets: number;
  recoveries: number;
  mistakes: number;
  simSeconds: number;
  wallMs: number;
  line: Record<string, number>;
}

export interface AiRunOptions {
  laps?: number;
  maxTime?: number;
  seed?: number;
  skill?: number;
  grip?: number;
  lineOpts?: LineOptions;
  line?: RacingLine;
}

/** Build (or reuse) the racing line for a circuit. */
export function lineForTrack(track: Track, opts: LineOptions = {}): RacingLine {
  return buildRacingLine(track, opts);
}

/**
 * Drive one AI car alone on a circuit for `laps` timed laps (the first timed lap starts when the
 * car first crosses the start line, like a flying lap).
 */
export function runAiLaps(circuitId: string, carId: string, difficulty: DifficultyId, opts: AiRunOptions = {}): AiRunResult {
  const cfg = getCarConfig(carId);
  const def = getCircuitDef(circuitId);
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  return runAiLapsInWorld(world, def.id, cfg, difficulty, opts) as AiRunResult & { _world?: RAPIER.World };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function runAiLapsInWorld(world: RAPIER.World, circuitId: string, cfg: any, difficulty: DifficultyId, opts: AiRunOptions): any {
  world.gravity = { x: 0, y: -9.81, z: 0 };
  world.timestep = DT;
  const def = getCircuitDef(circuitId);
  const track = new Track(world, def.id);
  const line = opts.line ?? buildRacingLine(track, opts.lineOpts);
  const car = new Car(cfg, world);
  car.setSetup({ ...defaultSetup(cfg), transmission: 'auto' });
  const driver = new AiDriver(track, cfg, line, { difficulty: difficultyDef(difficulty), skill: opts.skill ?? 1, seed: opts.seed ?? 4242 });
  // Start on the line, some distance before the start/finish line, moving at line speed
  const N = track.sampleCount;
  const sp = track.spacing;
  const startIdx = (track.gridSample - Math.round(40 / sp) + N) % N;
  placeOnLine(car, track, line, startIdx, cfg.cogHeight, line.speed[startIdx] * 0.9);
  driver.afterReset(startIdx);
  let idx = startIdx;
  const grip = opts.grip ?? 1;
  const lapsWanted = opts.laps ?? 3;
  const maxTime = opts.maxTime ?? 600;
  const laps: AiLapRecord[] = [];
  let lapStart = 0;
  let lapOff = 0;
  let lapResets = 0;
  let lapRecs = 0;
  let lapMist = 0;
  let lapTop = 0;
  let top = 0;
  let prevIdx = startIdx;
  let crossedStart = false;
  let simT = 0;
  const lapSpikes: { t: number; kmh: number; vy: number; idx: number; lat: number }[] = [];
  const wallStart = performance.now();
  while (laps.length < lapsWanted && simT < maxTime) {
    const t = car.body.translation();
    idx = track.nearestSample(t.x, t.z, idx);
    // Progress across the line: moving from a high sample index near N back to 0
    if (prevIdx > N * 0.7 && idx < N * 0.3 && car.speed > 0) {
      // crossed the start line
      if (!crossedStart) {
        crossedStart = true;
        lapStart = simT;
        driver.newLap(0);
      } else {
        laps.push({
          time: simT - lapStart,
          offTrack: +lapOff.toFixed(2),
          resets: lapResets,
          recoveries: lapRecs,
          mistakes: lapMist,
          topKmh: Math.round(lapTop),
        });
        lapStart = simT;
        lapOff = 0;
        lapResets = 0;
        lapRecs = 0;
        lapMist = 0;
        lapTop = 0;
        driver.newLap(laps.length);
      }
    }
    prevIdx = idx;
    const input = driver.control(car, DT, [], grip);
    if (driver.needsReset) {
      const p = linePoint(track, line, idx);
      const pose = track.poseAt(idx, cfg.cogHeight, p.offset);
      car.resetPose({ x: pose.x, y: pose.y, z: pose.z } as never, { x: 0, y: Math.sin(pose.yaw / 2), z: 0, w: Math.cos(pose.yaw / 2) } as never);
      driver.afterReset(idx);
    }
    const recBefore = driver.recoveries;
    car.step(DT, input, world, (h: number) => track.surfaceOf(h));
    world.step();
    simT += DT;
    if (driver.recoveries > recBefore) lapRecs++;
    const t2 = car.body.translation();
    const idx2 = track.nearestSample(t2.x, t2.z, idx);
    const lat2 = track.lateralAt(t2.x, t2.z, idx2).lateral;
    if (Math.abs(lat2) > track.halfWidth + track.kerbWidth + 0.15) lapOff += DT;
    if (driver.resets > 0) {
      lapResets = driver.resets;
    }
    const kmh = car.speedAbs * 3.6;
    if (kmh > lapTop) lapTop = kmh;
    if (kmh > top) top = kmh;
    if (kmh > 260) {
      const lv = car.body.linvel();
      lapSpikes.push({ t: +simT.toFixed(2), kmh: Math.round(kmh), vy: +lv.y.toFixed(1), idx: idx2, lat: +lat2.toFixed(2) });
    }
    lapMist = driver.mistakes;
  }
  const wallMs = performance.now() - wallStart;
  const valid = laps.map((l) => l.time);
  const res: AiRunResult & { spikes?: typeof lapSpikes } = {
    circuitId: def.id,
    carId: cfg.id,
    difficulty,
    laps,
    best: valid.length ? +Math.min(...valid).toFixed(3) : null,
    avg: valid.length ? +(valid.reduce((a, b) => a + b, 0) / valid.length).toFixed(3) : null,
    topKmh: Math.round(top),
    offTrackTotal: +laps.reduce((a, l) => a + l.offTrack, 0).toFixed(2),
    resets: driver.resets,
    recoveries: driver.recoveries,
    mistakes: driver.mistakes,
    simSeconds: +simT.toFixed(1),
    wallMs: +wallMs.toFixed(0),
    line: lineSummary(line),
    spikes: lapSpikes.slice(0, 10),
  };
  track.dispose({ remove() {} } as never);
  car.dispose(world);
  world.free();
  return res;
}

/** Line point (world + offset) at a sample. */
function linePoint(track: Track, line: RacingLine, idx: number): { x: number; z: number; offset: number } {
  const s = track.samples[idx];
  const offset = line.offsets[idx];
  return { x: s.x + s.rx * offset, z: s.z + s.rz * offset, offset };
}

/** Put a car on the racing line at a sample with a given forward speed. */
export function placeOnLine(car: Car, track: Track, line: RacingLine, idx: number, cogHeight: number, speed = 0): void {
  const s = track.samples[idx];
  const offset = line.offsets[idx];
  const pose = track.poseAt(idx, cogHeight, offset);
  car.resetPose({ x: pose.x, y: pose.y, z: pose.z } as never, { x: 0, y: Math.sin(pose.yaw / 2), z: 0, w: Math.cos(pose.yaw / 2) } as never);
  if (speed > 0) {
    // heading of the sample (tangent) with a little slide (s.rx/s.rz = right in lateral frame)
    const s0 = s;
    const vel = { x: s0.tx * speed, y: 0, z: s0.tz * speed };
    car.body.setLinvel(vel, true);
  }
}

export interface DifficultySpread {
  circuitId: string;
  carId: string;
  byDifficulty: Record<string, { best: number | null; avg: number | null; resets: number; recoveries: number; offTrack: number; mistakes: number }>;
  /** Lap-time spread: easy best vs expert best (% slower) */
  spreadPct: number;
}

/** Run the same car / circuit at all four difficulties and report the pace spread. */
export function difficultySpread(circuitId: string, carId: string, laps = 3, seed = 777): DifficultySpread {
  const byDifficulty: DifficultySpread['byDifficulty'] = {};
  for (const d of DIFFICULTY_ORDER) {
    const r = runAiLaps(circuitId, carId, d, { laps, seed });
    byDifficulty[d] = { best: r.best, avg: r.avg, resets: r.resets, recoveries: r.recoveries, offTrack: r.offTrackTotal, mistakes: r.mistakes };
  }
  const easy = byDifficulty.easy.avg ?? 1;
  const expert = byDifficulty.expert.avg ?? 1;
  return { circuitId, carId, byDifficulty, spreadPct: +(((easy - expert) / expert) * 100).toFixed(1) };
}

export { CARS };

/** Step-by-step trace of one AI car (debugging the driver). */
export function traceAi(circuitId: string, carId: string, difficulty: DifficultyId, seconds = 12, opts: AiRunOptions = {}): Record<string, number | string | boolean>[] {
  const cfg = getCarConfig(carId);
  const def = getCircuitDef(circuitId);
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  const track = new Track(world, def.id);
  const line = opts.line ?? buildRacingLine(track, opts.lineOpts);
  const car = new Car(cfg, world);
  car.setSetup({ ...defaultSetup(cfg), transmission: 'auto' });
  const driver = new AiDriver(track, cfg, line, { difficulty: difficultyDef(difficulty), skill: opts.skill ?? 1, seed: opts.seed ?? 4242 });
  const N = track.sampleCount;
  const sp = track.spacing;
  const startIdx = (track.gridSample - Math.round(40 / sp) + N) % N;
  placeOnLine(car, track, line, startIdx, cfg.cogHeight, 0);
  driver.afterReset(startIdx);
  const out: Record<string, number | string | boolean>[] = [];
  let idx = startIdx;
  const steps = Math.round(seconds / DT);
  for (let n = 0; n < steps; n++) {
    const t = car.body.translation();
    idx = track.nearestSample(t.x, t.z, idx);
    const input = driver.control(car, DT, [], 1);
    if (driver.needsReset) {
      const p = linePoint(track, line, idx);
      const pose = track.poseAt(idx, cfg.cogHeight, p.offset);
      car.resetPose({ x: pose.x, y: pose.y, z: pose.z } as never, { x: 0, y: Math.sin(pose.yaw / 2), z: 0, w: Math.cos(pose.yaw / 2) } as never);
      driver.afterReset(idx);
    }
    car.step(DT, input, world, (h: number) => track.surfaceOf(h));
    world.step();
    if (car.speedAbs * 3.6 > 260) {
      const lv = car.body.linvel();
      const t2 = car.body.translation();
      const i2 = track.nearestSample(t2.x, t2.z, idx);
      out.push({ t: +(n * DT).toFixed(3), spike: 1, idx: i2, kmh: +(car.speedAbs * 3.6).toFixed(0), vy: +lv.y.toFixed(1), lat: +track.lateralAt(t2.x, t2.z, i2).lateral.toFixed(2), y: +t2.y.toFixed(2), steer: +input.steer.toFixed(2), thr: +input.throttle.toFixed(2) });
    }
    if (n % 30 === 0) {
      const t2 = car.body.translation();
      const idx2 = track.nearestSample(t2.x, t2.z, idx);
      const lat = track.lateralAt(t2.x, t2.z, idx2).lateral;
      const q = car.body.rotation();
      const fwdX = -(2 * (q.x * q.z + q.w * q.y));
      const fwdZ = -(1 - 2 * (q.x * q.x + q.y * q.y));
      const cur = track.samples[idx2];
      out.push({
        t: +(n * DT).toFixed(2), idx: idx2, mode: driver.mode, kmh: +(car.speedAbs * 3.6).toFixed(0), lat: +lat.toFixed(2),
        target: +driver.targetSpeed.toFixed(1), thr: +input.throttle.toFixed(2), brk: +input.brake.toFixed(2), steer: +input.steer.toFixed(2),
        gear: (car as any).drivetrain?.gear ?? 0, a: +(driver.dbg.alpha ?? 0).toFixed(3), j: driver.dbg.j ?? 0, offJ: +(driver.dbg.offJ ?? 0).toFixed(2), rack: +(driver.dbg.rackLimit ?? 0).toFixed(2), headErr: +(Math.atan2(fwdX, -fwdZ) - Math.atan2(cur.tx, -cur.tz)).toFixed(2), lineOff: +line.offsets[idx2].toFixed(2),
      });
    }
  }
  track.dispose({ remove() {} } as never);
  car.dispose(world);
  world.free();
  return out;
}

// ================================================================================================
// Full race tests (RaceDirector drives the player car with an AI so a whole race runs headless)
// ================================================================================================
import * as THREE from 'three';
import {
  RaceDirector,
  defaultGrid,
  gridFromQualifying,
  awardPoints,
  POINTS,
  type RaceModeId,
  type RaceResultRow,
  type GridSlot,
} from '../systems/RaceSession';

export interface RaceTestResult {
  circuitId: string;
  playerCarId: string;
  raceDifficulty: DifficultyId;
  playerDifficulty: DifficultyId;
  laps: number;
  grid: string[];
  lights: Array<{ t: number; on: number }>;
  goAt: number | null;
  results: RaceResultRow[];
  winner: string;
  playerPosition: number;
  spreadS: number;
  dnfs: number;
  aiResets: number;
  aiRecoveries: number;
  aiMistakes: number;
  aiOffTrackS: number;
  playerPenalties: number;
  aiPenalties: number;
  topKmh: number;
  wallMs: number;
  simSeconds: number;
  trackInfo: { n: number; sp: number; grid: number; len: number; offLimit: number };
  entrants: Array<{ name: string; carId: string; best: number | null; total: number | null; resets: number; recoveries: number; mistakes: number; offS: number; penalties: number }>;
  trace?: Array<{ t: number; pos: number[]; kmh: number[]; idx: number[]; sp: number[]; ll: number[]; lat: number[] }>;
  dump: Array<{ name: string; lapsDone: number; lap: number; progress: number; idx: number; kmh: number; finished: boolean; lastLap: number | null; lapTimes: number[] }>;
}

export interface RaceTestOptions {
  raceDifficulty?: DifficultyId;
  playerDifficulty?: DifficultyId;
  grid?: GridSlot[];
  grip?: number;
  seed?: number;
  maxTime?: number;
  fastPlayer?: boolean;
  trace?: boolean;
}

/** Run one complete race headless: player (driven by an AI of `playerDifficulty`) + 5 AI. */
export function runRace(circuitId: string, playerCarId: string, laps: number, opts: RaceTestOptions = {}): RaceTestResult {
  const raceDiff = opts.raceDifficulty ?? 'normal';
  const playerDiff = opts.playerDifficulty ?? raceDiff;
  const def = getCircuitDef(circuitId);
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  const track = new Track(world, def.id);
  const line = buildRacingLine(track);
  const cfg = getCarConfig(playerCarId);
  const playerCar = new Car(cfg, world);
  playerCar.setSetup({ ...defaultSetup(cfg), transmission: 'auto' });
  const scene = new THREE.Scene();
  const grid = opts.grid ?? defaultGrid(playerCarId);
  const grip = opts.grip ?? 1;
  const director = new RaceDirector({
    world, track, scene, line, playerCar, playerCfg: cfg, grid, mode: 'single', laps, difficulty: raceDiff,
    surfaceOf: (h: number) => track.surfaceOf(h), gripNow: () => grip, models: false, seed: opts.seed ?? 0x51a7,
  });
  const playerDriver = new AiDriver(track, cfg, line, { difficulty: difficultyDef(playerDiff), skill: 1, seed: 31337 });
  const pIdx = director.player.idx;
  playerDriver.afterReset(pIdx);
  playerDriver.setLaunchLane(director.player.lateral);
  playerDriver.beginLaunch(director.player.index * 0.3);
  const lights: Array<{ t: number; on: number }> = [];
  let lastOn = -1;
  let goAt: number | null = null;
  let simT = 0;
  const maxTime = opts.maxTime ?? 90 + laps * 150;
  const wall0 = performance.now();
  const trace: Array<{ t: number; pos: number[]; kmh: number[]; idx: number[]; sp: number[]; ll: number[]; lat: number[]; dbg?: any; dbgAi?: any }> = [];
  let nextTrace = 0;
  while (!director.finished && simT < maxTime) {
    // On the grid the player revs to the launch band (70 % of redline) on the throttle and holds it.
    const gridThrottle = playerCar.drivetrain.rpm < cfg.engine.redlineRpm * 0.70 ? 1 : 0;
    const pInput = director.state === 'countdown' ? { throttle: gridThrottle, brake: 0, steer: 0, handbrake: true, shiftUp: false, shiftDown: false, toggleAuto: false }
      : playerDriver.control(playerCar, DT, director.neighborsOf(director.player), grip);
    if (director.state === 'racing' && playerDriver.needsReset) {
      const idx = playerDriver.idx;
      const pose = track.poseAt(idx, cfg.cogHeight, line.offsets[idx]);
      playerCar.resetPose({ x: pose.x, y: pose.y, z: pose.z } as never, { x: 0, y: Math.sin(pose.yaw / 2), z: 0, w: Math.cos(pose.yaw / 2) } as never);
      playerDriver.afterReset(idx);
    }
    director.step(DT, pInput);
    simT += DT;
    if (opts.trace && simT >= nextTrace) {
      nextTrace += 1;
      trace.push({
        t: +simT.toFixed(1),
        pos: director.racers.map((r) => Math.round(r.progress)),
        kmh: director.racers.map((r) => Math.round(r.speed * 3.6)),
        idx: director.racers.map((r) => r.idx),
        sp: director.racers.map((r) => +r.samplePos.toFixed(0)),
        ll: director.racers.map((r) => r.lapLine),
        lat: director.racers.map((r) => +r.lateral.toFixed(2)),
      });
    }
    if (director.state === 'countdown' && director.lightsOn !== lastOn) {
      lights.push({ t: +simT.toFixed(2), on: director.lightsOn });
      lastOn = director.lightsOn;
    }
    if (director.state === 'racing' && goAt === null) {
      goAt = +simT.toFixed(2);
      lights.push({ t: goAt, on: 0 });
    }
  }
  const wallMs = performance.now() - wall0;
  const results = director.results();
  const fin = results.filter((r) => r.totalTime !== null);
  const spreadS = fin.length > 1 ? +((fin[fin.length - 1].totalTime ?? 0) - (fin[0].totalTime ?? 0)).toFixed(3) : 0;
  let aiResets = 0, aiRecoveries = 0, aiMistakes = 0, aiOff = 0, aiPen = 0, topKmh = 0;
  for (const o of director.opponents) {
    aiResets += o.driver.resets;
    aiRecoveries += o.driver.recoveries;
    aiMistakes += o.driver.mistakes;
    aiOff += o.driver.offTrackTime;
    aiPen += o.racer.penalties;
    topKmh = Math.max(topKmh, o.racer.topSpeed);
  }
  const dump = [...director.racers].map((r) => {
    const o = director.opponents.find((x) => x.racer === r);
    const car = o ? o.car : playerCar;
    return { name: r.name, lapsDone: r.lapsDone, lap: r.lap, progress: +r.progress.toFixed(0), idx: r.idx, kmh: Math.round(car.speedAbs * 3.6), finished: r.finished, lastLap: r.lastLap, lapTimes: r.lapTimes.map((t) => +t.toFixed(2)) };
  });
  const trackInfo = { n: track.sampleCount, sp: +track.spacing.toFixed(3), grid: track.gridSample, len: +track.length.toFixed(0), offLimit: +(track.halfWidth + track.kerbWidth + 0.6).toFixed(2) };
  const out: RaceTestResult = {
    circuitId: def.id, playerCarId: cfg.id, raceDifficulty: raceDiff, playerDifficulty: playerDiff, laps,
    grid: grid.map((g) => g.name),
    lights, goAt, results, winner: results[0]?.name ?? '',
    playerPosition: results.find((r) => r.isPlayer)?.position ?? 0,
    spreadS, dnfs: results.filter((r) => r.totalTime === null).length,
    aiResets, aiRecoveries, aiMistakes, aiOffTrackS: +aiOff.toFixed(2), aiPenalties: aiPen,
    playerPenalties: director.player.penalties, topKmh: Math.round(topKmh), wallMs: +wallMs.toFixed(0), simSeconds: +simT.toFixed(1),
    entrants: results.map((rr) => {
      const o = director.opponents.find((x) => x.racer.id === rr.id);
      if (!o) {
        return { name: rr.name, carId: rr.carId, best: rr.bestLap, total: rr.totalTime, resets: 0, recoveries: 0, mistakes: 0, offS: 0, penalties: rr.penalties };
      }
      return { name: rr.name, carId: rr.carId, best: rr.bestLap, total: rr.totalTime, resets: o.driver.resets, recoveries: o.driver.recoveries, mistakes: o.driver.mistakes, offS: +o.driver.offTrackTime.toFixed(2), penalties: rr.penalties };
    }),
    dump,
    trackInfo,
    ...(opts.trace ? { trace } : {}),
  };
  director.dispose();
  playerCar.dispose(world);
  track.dispose(scene as never);
  world.free();
  return out;
}

/** Track-limit penalty check: hold full throttle and don't steer; the car leaves the road. */
export function testPenalty(circuitId = 'forest'): Record<string, unknown> {
  const def = getCircuitDef(circuitId);
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  const track = new Track(world, def.id);
  const line = buildRacingLine(track);
  const cfg = getCarConfig('sovereign');
  const car = new Car(cfg, world);
  car.setSetup({ ...defaultSetup(cfg), transmission: 'auto' });
  const scene = new THREE.Scene();
  const director = new RaceDirector({
    world, track, scene, line, playerCar: car, playerCfg: cfg, grid: defaultGrid('sovereign'), mode: 'single', laps: 1, difficulty: 'normal',
    surfaceOf: (h: number) => track.surfaceOf(h), gripNow: () => 1, models: false, seed: 5,
  });
  let hitAt: number | null = null;
  let simT = 0;
  const inputs = { throttle: 1, brake: 0, steer: 0, handbrake: false, shiftUp: false, shiftDown: false, toggleAuto: false };
  let flash = '';
  let maxLat = 0;
  while (simT < 40 && director.player.penalties < 2) {
    director.step(DT, inputs);
    simT += DT;
    maxLat = Math.max(maxLat, Math.abs(director.player.lateral));
    if (hitAt === null && director.player.penalties > 0) hitAt = +simT.toFixed(2);
    if (director.penaltyFlash) flash = director.penaltyFlash;
  }
  const out = { penalties: director.player.penalties, penaltyTime: director.player.penaltyTime, flash, offLimitHitAt: hitAt, seconds: +simT.toFixed(2), maxLat: +maxLat.toFixed(2), finalKmh: Math.round(car.speedAbs * 3.6), offLimit: +(track.halfWidth + track.kerbWidth + 0.6).toFixed(2), barrier: track.barrierOffset };
  director.dispose();
  car.dispose(world);
  track.dispose(scene as never);
  world.free();
  return out;
}

/** Qualifying ordering and championship points sanity check. */
export function testQualifyingAndPoints(playerCarId = 'sovereign'): { order: string[]; playerSlot: number; pointsAfter: Record<string, number>; order2: string[] } {
  // Fast player (55.2 s) beats three AI, loses to two
  const aiTimes = { ai1: 54.1, ai2: 54.9, ai3: 56.4, ai4: 57.0, ai5: 58.8 };
  const grid = gridFromQualifying(playerCarId, 55.2, aiTimes);
  const order = grid.map((g) => g.id);
  const pointsAfter = awardPoints({}, order);
  const grid2 = gridFromQualifying(playerCarId, 59.5, aiTimes);
  return { order, playerSlot: order.indexOf('player') + 1, pointsAfter, order2: grid2.map((g) => g.id) };
}

export { POINTS, type RaceModeId };

// ================================================================================================
// Grid revving and launch tests (free-rev inertia, limiter bounce, launch at held revs)
// ================================================================================================

export interface RevTestResult {
  carId: string;
  redlineRpm: number;
  riseToRedlineMs: number;
  limiterToggles: number;
  limiterMinRpm: number;
  limiterMaxRpm: number;
  limiterShare: number;
  settleAfterLiftMs: number;
  maxRpm: number;
}

/** Hold full throttle at the redline with the clutch open, then lift: measures free-rev inertia and bounce. */
export function revTest(carId: string): RevTestResult {
  const cfg = getCarConfig(carId);
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  const gb = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0));
  world.createCollider(RAPIER.ColliderDesc.cuboid(3000, 0.5, 3000), gb);
  const car = new Car(cfg, world);
  car.setSetup({ ...defaultSetup(cfg), transmission: 'auto' });
  car.resetPose(new THREE.Vector3(0, cfg.cogHeight, 0), new THREE.Quaternion());
  car.drivetrain.prepareStart(cfg);
  const surf = () => SURFACES.asphalt;
  const inp = { throttle: 0, brake: 0, steer: 0, handbrake: false, shiftUp: false, shiftDown: false, toggleAuto: false };
  // settle suspension at idle on the handbrake
  inp.throttle = 0;
  for (let i = 0; i < 90; i++) {
    car.step(DT, inp, world, surf);
    world.step();
  }
  const redline = cfg.engine.redlineRpm;
  let t = 0;
  let riseToRedline = -1;
  let maxRpm = 0;
  inp.throttle = 1;
  // rev up to the limiter
  for (let i = 0; i < 480 && riseToRedline < 0; i++) {
    car.step(DT, inp, world, surf);
    world.step();
    t += DT;
    maxRpm = Math.max(maxRpm, car.drivetrain.rpm);
    if (car.drivetrain.rpm >= redline) riseToRedline = t;
  }
  // hold full throttle at the limiter and record the bounce
  let toggles = 0;
  let wasLim = car.drivetrain.limiter;
  let limSteps = 0;
  let limMin = Infinity;
  let limMax = 0;
  const holdSteps = 240; // 2 s
  for (let i = 0; i < holdSteps; i++) {
    car.step(DT, inp, world, surf);
    world.step();
    const rpm = car.drivetrain.rpm;
    if (car.drivetrain.limiter) limSteps++;
    if (car.drivetrain.limiter !== wasLim) {
      toggles++;
      wasLim = car.drivetrain.limiter;
    }
    limMin = Math.min(limMin, rpm);
    limMax = Math.max(limMax, rpm);
    maxRpm = Math.max(maxRpm, rpm);
  }
  // lift off and time the settle back near idle
  inp.throttle = 0;
  let settle = -1;
  for (let i = 0; i < 480; i++) {
    car.step(DT, inp, world, surf);
    world.step();
    t += DT;
    if (car.drivetrain.rpm <= cfg.engine.idleRpm + 150) {
      settle = (i + 1) * DT;
      break;
    }
  }
  const out: RevTestResult = {
    carId: cfg.id,
    redlineRpm: redline,
    riseToRedlineMs: +(riseToRedline < 0 ? -1 : riseToRedline * 1000).toFixed(0),
    limiterToggles: toggles,
    limiterMinRpm: Math.round(limMin === Infinity ? 0 : limMin),
    limiterMaxRpm: Math.round(limMax),
    limiterShare: +(limSteps / holdSteps).toFixed(2),
    settleAfterLiftMs: +(settle < 0 ? -1 : settle * 1000).toFixed(0),
    maxRpm: Math.round(maxRpm),
  };
  car.dispose(world);
  world.free();
  return out;
}

export interface LaunchResult {
  carId: string;
  tc: boolean;
  targetFrac: number;
  targetRpm: number;
  launchRpm: number;
  limiterAtLaunch: boolean;
  t100: number | null;
  t100m: number | null;
  t60: number | null;
  maxDrivenSlip: number;
  spinTimeS: number;
  tcTimeS: number;
  launchSlipS: number;
  topKmhAt3s: number;
  gearAt035: number;
  rpmAt035: number;
  gearAt06: number;
  kmhAt06: number;
  shiftTo2: number | null;
}

/**
 * Flat-ground launch test: hold the clutch open and rev to `revFrac * redline`, close the clutch at
 * t = 0 and hold full throttle straight ahead. Measures 0-100 km/h, 0-100 m and driven-wheel spin.
 */
export function launchTest(carId: string, revFrac: number, tc: boolean, opts: { holdLimiter?: boolean } = {}): LaunchResult {
  const cfg = getCarConfig(carId);
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  const gb = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0));
  world.createCollider(RAPIER.ColliderDesc.cuboid(3000, 0.5, 3000), gb);
  const car = new Car(cfg, world);
  car.setSetup({ ...defaultSetup(cfg), tc, transmission: 'auto' });
  car.resetPose(new THREE.Vector3(0, cfg.cogHeight, 0), new THREE.Quaternion());
  car.drivetrain.prepareStart(cfg);
  const surf = () => SURFACES.asphalt;
  const inp = { throttle: 0, brake: 0, steer: 0, handbrake: false, shiftUp: false, shiftDown: false, toggleAuto: false };
  inp.throttle = 0;
  for (let i = 0; i < 90; i++) {
    car.step(DT, inp, world, surf);
    world.step();
  }
  const redline = cfg.engine.redlineRpm;
  const targetRpm = revFrac * redline;
  // Rev on the grid with the clutch open and the handbrake on
  inp.throttle = 1;
  inp.handbrake = true;
  let guard = 0;
  while (car.drivetrain.rpm < targetRpm && guard++ < 720) {
    car.step(DT, inp, world, surf);
    world.step();
  }
  if (opts.holdLimiter) {
    for (let i = 0; i < 36; i++) {
      car.step(DT, inp, world, surf);
      world.step();
    }
  }
  const launchRpm = car.drivetrain.rpm;
  const limiterAtLaunch = car.drivetrain.limiter;
  const start = car.body.translation();
  const startX = start.x;
  const startZ = start.z;
  inp.handbrake = false;
  inp.throttle = 1;
  car.drivetrain.beginLaunch();
  let t = 0;
  let t100: number | null = null;
  let t60: number | null = null;
  let t100m: number | null = null;
  let maxSlip = 0;
  let spinSteps = 0;
  let tcSteps = 0;
  let launchSlipSteps = 0;
  let topAt3 = 0;
  let gearAt035 = 1;
  let rpmAt035 = 0;
  let gearAt06 = 1;
  let kmhAt06 = 0;
  let shiftTo2: number | null = null;
  for (let i = 0; i < 1080; i++) {
    car.step(DT, inp, world, surf);
    world.step();
    t += DT;
    if (t >= 0.35 && rpmAt035 === 0) {
      gearAt035 = car.drivetrain.gear;
      rpmAt035 = Math.round(car.drivetrain.rpm);
    }
    if (t >= 0.6 && kmhAt06 === 0) {
      gearAt06 = car.drivetrain.gear;
      kmhAt06 = +(car.speedAbs * 3.6).toFixed(1);
    }
    if (shiftTo2 === null && car.drivetrain.gear >= 2) shiftTo2 = +t.toFixed(2);
    const kmh = car.speedAbs * 3.6;
    if (t60 === null && kmh >= 60) t60 = t;
    if (t100 === null && kmh >= 100) t100 = t;
    const p = car.body.translation();
    const dist = Math.hypot(p.x - startX, p.z - startZ);
    if (t100m === null && dist >= 100) t100m = t;
    if (car.drivetrain.launchSlip) launchSlipSteps++;
    if (car.tcActive) tcSteps++;
    let spin = 0;
    for (const w of car.wheels) if (w.isDriven && w.contact) spin = Math.max(spin, Math.abs(w.slipRatio));
    maxSlip = Math.max(maxSlip, spin);
    if (spin > 0.2) spinSteps++;
    if (Math.abs(t - 3) < DT * 0.5) topAt3 = kmh;
    if (t100 !== null && t100m !== null && t > 3.2) break;
  }
  const out: LaunchResult = {
    carId: cfg.id,
    tc,
    targetFrac: revFrac,
    targetRpm: Math.round(targetRpm),
    launchRpm: Math.round(launchRpm),
    limiterAtLaunch,
    t100: t100 === null ? null : +t100.toFixed(3),
    t100m: t100m === null ? null : +t100m.toFixed(3),
    t60: t60 === null ? null : +t60.toFixed(3),
    maxDrivenSlip: +maxSlip.toFixed(2),
    spinTimeS: +(spinSteps * DT).toFixed(2),
    tcTimeS: +(tcSteps * DT).toFixed(2),
    launchSlipS: +(launchSlipSteps * DT).toFixed(2),
    topKmhAt3s: +topAt3.toFixed(1),
    gearAt035,
    rpmAt035,
    gearAt06,
    kmhAt06,
    shiftTo2,
  };
  car.dispose(world);
  world.free();
  return out;
}
