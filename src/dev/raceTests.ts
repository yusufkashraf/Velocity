/**
 * Headless tests for the racing line and the AI driver (and later full races).
 * Not part of the production bundle; import from the browser console / tests.
 */
import RAPIER from '@dimforge/rapier3d-compat';
import { CARS, getCarConfig } from '../vehicles/cars';
import { defaultSetup } from '../vehicles/CarConfig';
import { Car } from '../vehicles/Car';
import { Track } from '../tracks/Track';
import { getCircuitDef } from '../tracks/circuits';
import { buildRacingLine, lineSummary, type LineOptions, type RacingLine } from '../systems/RacingLine';
import { AiDriver, DIFFICULTY_ORDER, difficultyDef, type DifficultyId } from '../systems/AiDriver';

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
