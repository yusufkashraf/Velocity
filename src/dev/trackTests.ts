/**
 * Headless circuit tests: the autopilot drives each car for a standing-start lap and a
 * flying lap on a circuit in a fresh Rapier world. Used during tuning and for the
 * lap-time matrix in docs/CHECKLIST.md. Not part of the production bundle.
 */
import RAPIER from '@dimforge/rapier3d-compat';
import { CARS, getCarConfig } from '../vehicles/cars';
import { defaultSetup } from '../vehicles/CarConfig';
import { Car } from '../vehicles/Car';
import { Track } from '../tracks/Track';
import { CIRCUITS, getCircuitDef } from '../tracks/circuits';
import { LapTimer, formatLapTime } from '../systems/LapTimer';
import { Autopilot, type AutopilotOptions } from './autopilot';

const DT = 1 / 120;

export interface LapRecord {
  time: number;
  valid: boolean;
  reason: string;
  sectors: [number | null, number | null, number | null];
  topKmh: number;
  /** Reset to track happened during the lap (autopilot recovery) */
  resets: number;
}

export interface RunResult {
  carId: string;
  carName: string;
  circuitId: string;
  circuitName: string;
  laps: LapRecord[];
  bestValid: number | null;
  topKmh: number;
  maxLateral: number;
  offTrackSamples: number;
  resets: number;
  simSeconds: number;
  wallMs: number;
}

export interface RunOptions {
  /** Number of completed laps to record (default 2) */
  laps?: number;
  /** Give up after this much simulated time (s) */
  maxTime?: number;
  pilot?: AutopilotOptions;
  /** Extra low-speed lateral acceleration for the autopilot (m/s²), default 8.5 */
  latAccel?: number;
}

/**
 * Run the autopilot on one circuit with one car. The car starts on the grid (standing start)
 * and the first timed lap is the out-lap from the grid to the line plus one full lap.
 */
export function runLapRun(carId: string, circuitId: string, opts: RunOptions = {}): RunResult {
  const cfg = getCarConfig(carId);
  const def = getCircuitDef(circuitId);
  const lapsWanted = opts.laps ?? 2;
  const maxTime = opts.maxTime ?? 420;
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  const track = new Track(world, def.id);
  const car = new Car(cfg, world);
  const setup = { ...defaultSetup(cfg), transmission: 'auto' as const };
  car.setSetup(setup);
  const timer = new LapTimer({
    trackId: track.id,
    sampleCount: track.sampleCount,
    spacing: track.spacing,
    halfWidth: track.halfWidth,
    kerbWidth: track.kerbWidth,
    sectors: def.sectors,
    persist: false,
  });
  const grid = track.gridSample;
  const pose = track.poseAt(grid, cfg.cogHeight);
  car.resetPose({ x: pose.x, y: pose.y, z: pose.z } as never, { x: 0, y: Math.sin(pose.yaw / 2), z: 0, w: Math.cos(pose.yaw / 2) } as never);
  timer.resetSession(grid);
  timer.setSampleIndex(grid);

  const pilot = new Autopilot(track, cfg, { ...opts.pilot });
  const surfaceOf = (h: number) => track.surfaceOf(h);
  const laps: LapRecord[] = [];
  let idx = grid;
  let maxLateral = 0;
  let offTrackSamples = 0;
  let resets = 0;
  let topKmh = 0;
  let lapTop = 0;
  let lapResets = 0;
  let simTime = 0;
  let stuckTime = 0;
  const wallStart = performance.now();

  while (laps.length < lapsWanted && simTime < maxTime) {
    const t = car.body.translation();
    idx = track.nearestSample(t.x, t.z, idx);
    const input = pilot.control(car, idx);
    car.step(DT, input, world, surfaceOf);
    world.step();
    simTime += DT;
    const kmh = car.speedAbs * 3.6;
    if (kmh > topKmh) topKmh = kmh;
    if (kmh > lapTop) lapTop = kmh;
    const t2 = car.body.translation();
    const idx2 = track.nearestSample(t2.x, t2.z, idx);
    const lat2 = track.lateralAt(t2.x, t2.z, idx2).lateral;
    const absLat = Math.abs(lat2);
    if (absLat > maxLateral) maxLateral = absLat;
    if (absLat > track.halfWidth + track.kerbWidth + 0.6) offTrackSamples++;

    // Recovery: if the car is stuck or spun far off line, put it back on the centreline
    const speedKmh = car.speedAbs * 3.6;
    if (speedKmh < 5 || absLat > track.barrierOffset - 0.4) stuckTime += DT;
    else stuckTime = 0;
    if (stuckTime > 2.5) {
      const p = track.poseAt(idx2, cfg.cogHeight);
      car.resetPose({ x: p.x, y: p.y, z: p.z } as never, { x: 0, y: Math.sin(p.yaw / 2), z: 0, w: Math.cos(p.yaw / 2) } as never);
      timer.resetCurrentLap(idx2);
      resets++;
      lapResets++;
      stuckTime = 0;
    }

    const done = timer.update(DT, idx2, lat2);
    if (done) {
      laps.push({
        time: timer.last ?? 0,
        valid: timer.lastValid,
        reason: timer.lastInvalidReason,
        sectors: [...timer.splitsLast] as [number | null, number | null, number | null],
        topKmh: lapTop,
        resets: lapResets,
      });
      lapTop = 0;
      lapResets = 0;
    }
  }

  const wallMs = performance.now() - wallStart;
  const validLaps = laps.filter((l) => l.valid).map((l) => l.time);
  track.dispose({ remove() {} } as never);
  car.dispose(world);
  world.free();
  return {
    carId: cfg.id,
    carName: cfg.name,
    circuitId: track.id,
    circuitName: track.name,
    laps,
    bestValid: validLaps.length ? Math.min(...validLaps) : null,
    topKmh,
    maxLateral,
    offTrackSamples,
    resets,
    simSeconds: simTime,
    wallMs,
  };
}

/** Run all cars on one circuit. */
export function runCircuit(circuitId: string, opts: RunOptions = {}): RunResult[] {
  return CARS.map((c) => runLapRun(c.id, circuitId, opts));
}

/** Run one car on all circuits. */
export function runCar(carId: string, opts: RunOptions = {}): RunResult[] {
  return CIRCUITS.map((c) => runLapRun(carId, c.id, opts));
}

export { RAPIER };

/** Compact summary line for the console. */
export function formatResult(r: RunResult): string {
  const laps = r.laps.map((l) => `${formatLapTime(l.time)}${l.valid ? '' : '*'}`).join(' / ');
  return `${r.circuitId.padEnd(7)} ${r.carId.padEnd(10)} laps ${laps} top ${r.topKmh.toFixed(0)} km/h resets ${r.resets} (${r.wallMs.toFixed(0)} ms)`;
}
