/**
 * Game-level fault-proof tests (drive through the real DriveSession):
 * endless road continuity, fall safety net on all endless modes and on circuits.
 * Loaded from the browser test harness; uses the dev game instance on window.__velocity.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import { Quaternion, Vector3 } from 'three';

const DT = 1 / 120;

interface AnyGame {
  loop: { stop(): void; start?: () => void };
  drive: any;
  input: any;
  selectCar(id: string): void;
  startEndless(id: string): void;
  startPractice(): void;
  selectCircuit(id: string): void;
}

function game(): AnyGame {
  return (window as unknown as { __velocity: AnyGame }).__velocity;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function launchEndless(mode: string, carId: string): Promise<AnyGame> {
  const g = game();
  g.loop.stop();
  g.selectCar(carId);
  g.startEndless(mode);
  await sleep(600);
  g.loop.stop();
  // Start clean: zero inputs, car at rest on the road
  g.input.throttleValue = 0;
  g.input.brakeValue = 0;
  g.input.steerValue = 0;
  return g;
}

function r2(v: number): number {
  return +v.toFixed(2);
}

function steerTo(g: AnyGame, tgt: { x: number; z: number }, idx: number, road: any): number {
  const d = g.drive;
  const t = d.car.body.translation();
  const q = d.car.body.rotation();
  const fwdX = -(2 * (q.x * q.z + q.w * q.y));
  const fwdZ = -(1 - 2 * (q.x * q.x + q.y * q.y));
  const carYaw = Math.atan2(-fwdX, -fwdZ);
  const desired = Math.atan2(-(tgt.x - t.x), -(tgt.z - t.z));
  let err = desired - carYaw;
  while (err > Math.PI) err -= Math.PI * 2;
  while (err < -Math.PI) err += Math.PI * 2;
  void idx;
  void road;
  return Math.max(-1, Math.min(1, -err * 2.2));
}

/** Drive one step with the autopilot controller toward the road ahead. */
function driveStep(g: AnyGame): void {
  const d = g.drive;
  const input = g.input;
  const road = d.road;
  const t = d.car.body.translation();
  const idx = road.nearestSample(t.x, t.z, d.sampleIdx);
  const sp = road.spacing;
  const ahead = Math.max(3, Math.round(Math.min(30, 8 + d.car.speedAbs * 0.35) / sp));
  const tgt = road.samples[Math.min(road.samples.length - 1, idx + ahead)];
  input.steerValue = steerTo(g, tgt, idx, road);
  const far = road.samples[Math.min(road.samples.length - 1, idx + Math.round(25 / sp))];
  const curv = Math.max(Math.abs(far.curv), Math.abs(tgt.curv));
  const vTarget = Math.min(80, Math.sqrt(6.5 / Math.max(curv, 0.0002)));
  input.throttleValue = d.car.speedAbs < vTarget ? 1 : 0;
  input.brakeValue = d.car.speedAbs > vTarget + 2 ? 0.4 : 0;
  d.fixedUpdate(DT, input);
}

export interface EndlessDriveResult {
  mode: string;
  gameSeconds: number;
  distanceM: number;
  maxKmph: number;
  minClearanceM: number;
  belowRoadSteps: number;
  missingChunkSteps: number;
  missingAheadSteps: number;
  fallRescues: number;
  crashes: number;
  resets: number;
  samples: number;
  chunks: number;
  ok: boolean;
}

/** Fault 4: drive an endless mode for several minutes of game time; the car must stay on the road. */
export async function endlessDriveTest(mode: string, gameSeconds = 180, carId = 'aurelia'): Promise<EndlessDriveResult> {
  const g = await launchEndless(mode, carId);
  const d = g.drive;
  const road = d.road;
  const C = road.def.chunkSamples;
  const chunkLen = C * road.spacing;
  let minClearance = Infinity;
  let belowRoad = 0;
  let missing = 0;
  let missingAhead = 0;
  let maxKmph = 0;
  let maxS = 0;
  const steps = Math.round(gameSeconds * 120);
  for (let i = 0; i < steps; i++) {
    driveStep(g);
    const t = d.car.body.translation();
    const idx = road.nearestSample(t.x, t.z, d.sampleIdx);
    const absS = road.sAt(t.x, t.z, idx);
    const lat = road.lateralAt(t.x, t.z, idx).lateral;
    const clearance = t.y - road.yAt(idx, lat);
    if (clearance < minClearance) minClearance = clearance;
    if (clearance < -0.05) belowRoad++;
    const kNow = Math.floor(absS / chunkLen);
    if (!road.chunks.has(kNow)) missing++;
    if (!road.chunks.has(kNow + 1)) missingAhead++;
    if (absS > maxS) maxS = absS;
    maxKmph = Math.max(maxKmph, d.car.speedAbs * 3.6);
  }
  const stats = road.stats();
  const out: EndlessDriveResult = {
    mode,
    gameSeconds,
    distanceM: Math.round(maxS - road.startS),
    maxKmph: Math.round(maxKmph),
    minClearanceM: r2(minClearance),
    belowRoadSteps: belowRoad,
    missingChunkSteps: missing,
    missingAheadSteps: missingAhead,
    fallRescues: d.fallRescues,
    crashes: d.run.crashes,
    resets: d.run.resets,
    samples: road.samples.length,
    chunks: stats.chunks,
    ok: belowRoad === 0 && missing === 0 && missingAhead === 0 && d.fallRescues === 0,
  };
  return out;
}

export interface FallRespawnResult {
  mode: string;
  rescued: boolean;
  fallRescues: number;
  lateralM: number;
  heightAboveRoadM: number;
  speedKmh: number;
  headingDot: number;
  noteText: string;
  noteVisible: boolean;
  chunkUnderCar: boolean;
}

/** Fault 4: force the car off the edge, check the safety net puts it back on the road. */
export async function endlessFallTest(mode: string, carId = 'aurelia'): Promise<FallRespawnResult> {
  const g = await launchEndless(mode, carId);
  const d = g.drive;
  const road = d.road;
  const input = g.input;
  // Drive 8 s into the road first
  for (let i = 0; i < 120 * 8; i++) driveStep(g);
  input.throttleValue = 0;
  input.brakeValue = 0;
  input.steerValue = 0;
  const t = d.car.body.translation();
  const idx = road.nearestSample(t.x, t.z, d.sampleIdx);
  const s = road.samples[idx];
  // Throw the car far off the edge and well below the road surface
  const side = road.barrierOffset + 22;
  const x = s.x + s.rx * side;
  const z = s.z + s.rz * side;
  const y = s.y - 14;
  d.car.body.setTranslation({ x, y, z }, true);
  d.car.body.setLinvel({ x: s.tx * 12, y: -8, z: s.tz * 12 }, true);
  d.car.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  const before = d.fallRescues;
  let rescued = false;
  for (let i = 0; i < 240; i++) {
    d.fixedUpdate(DT, input);
    if (d.fallRescues > before) {
      rescued = true;
      break;
    }
  }
  // Let it settle for 0.5 s and verify the pose
  for (let i = 0; i < 60; i++) d.fixedUpdate(DT, input);
  const p = d.car.body.translation();
  const q = d.car.body.rotation();
  const idx2 = road.nearestSample(p.x, p.z, d.sampleIdx);
  const sm = road.samples[idx2];
  const lat = road.lateralAt(p.x, p.z, idx2).lateral;
  const fwdX = -(2 * (q.x * q.z + q.w * q.y));
  const fwdZ = -(1 - 2 * (q.x * q.x + q.y * q.y));
  // Car forward vs road forward (the sample tangent, direction of increasing s)
  const headingDot = fwdX * sm.tx + fwdZ * sm.tz;
  const chunkLen = road.def.chunkSamples * road.spacing;
  const kNow = Math.floor(road.sAt(p.x, p.z, idx2) / chunkLen);
  const out: FallRespawnResult = {
    mode,
    rescued,
    fallRescues: d.fallRescues - before,
    lateralM: r2(Math.abs(lat)),
    heightAboveRoadM: r2(p.y - road.yAt(idx2, lat)),
    speedKmh: r2(Math.hypot(d.car.body.linvel().x, d.car.body.linvel().y, d.car.body.linvel().z) * 3.6),
    headingDot: r2(headingDot),
    noteText: d.run.crashText,
    noteVisible: d.run.crashFlash > 0 && d.getTelemetry().endless?.crashFlash > 0,
    chunkUnderCar: road.chunks.has(kNow),
  };
  return out;
}

export interface JumpResult {
  mode: string;
  s: number;
  chunkUnderCarAfter1Step: boolean;
  chunksAheadAfter1Step: number;
  missingSteps: number;
  minClearanceM: number;
}

/** Fault 4: a big jump in s (teleport / respawn far along) must not drop the road under the car. */
export async function endlessJumpTest(mode: string, jumpM = 300): Promise<JumpResult> {
  const g = await launchEndless(mode, 'aurelia');
  const d = g.drive;
  const road = d.road;
  const input = g.input;
  for (let i = 0; i < 120 * 5; i++) driveStep(g);
  input.throttleValue = 0;
  input.brakeValue = 0;
  input.steerValue = 0;
  const t = d.car.body.translation();
  const idx = road.nearestSample(t.x, t.z, d.sampleIdx);
  const absS = road.sAt(t.x, t.z, idx);
  const sp = road.spacing;
  const jumpIdx = Math.min(road.samples.length - 1, idx + Math.round(jumpM / sp));
  const pose = road.poseAt(jumpIdx, d.cfg.cogHeight, 0);
  d.car.resetPose(new Vector3(pose.x, pose.y, pose.z), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), pose.yaw));
  void absS;
  const C = road.def.chunkSamples;
  const chunkLen = C * sp;
  const s = road.samples[jumpIdx].s;
  const kNow = Math.floor(s / chunkLen);
  // one fixed step; road streaming must build the chunk under the car before unloading
  d.fixedUpdate(DT, input);
  const chunkUnder = road.chunks.has(Math.floor(road.sAt(pose.x, pose.z, jumpIdx) / chunkLen));
  let ahead = 0;
  for (let k = Math.floor(road.sAt(pose.x, pose.z, jumpIdx) / chunkLen) + 1; k <= kNow + 2; k++) if (road.chunks.has(k)) ahead++;
  let missing = 0;
  let minClear = Infinity;
  for (let i = 0; i < 120; i++) {
    d.fixedUpdate(DT, input);
    const p = d.car.body.translation();
    const id = road.nearestSample(p.x, p.z, d.sampleIdx);
    const cl = p.y - road.yAt(id, road.lateralAt(p.x, p.z, id).lateral);
    if (cl < minClear) minClear = cl;
    const abs = road.sAt(p.x, p.z, id);
    if (!road.chunks.has(Math.floor(abs / chunkLen))) missing++;
  }
  return { mode, s: Math.round(s), chunkUnderCarAfter1Step: chunkUnder, chunksAheadAfter1Step: ahead, missingSteps: missing, minClearanceM: r2(minClear) };
}

export interface CircuitFallResult {
  circuit: string;
  rescued: boolean;
  fallRescues: number;
  lateralM: number;
  heightAboveTrackM: number;
  speedKmh: number;
  headingDot: number;
}

/** Fault 4: a circuit car that leaves the track is put back on the nearest centreline. */
export async function circuitFallTest(circuit = 'coast', carId = 'aurelia'): Promise<CircuitFallResult> {
  const g = game();
  g.loop.stop();
  g.selectCar(carId);
  g.selectCircuit(circuit);
  g.startPractice();
  await sleep(900);
  g.loop.stop();
  const d = g.drive;
  const input = g.input;
  input.throttleValue = 0;
  input.brakeValue = 0;
  input.steerValue = 0;
  // Drive a little way from the grid, then throw the car off the track and far below it
  for (let i = 0; i < 120 * 4; i++) {
    input.throttleValue = 0.7;
    d.fixedUpdate(DT, input);
  }
  input.throttleValue = 0;
  const t = d.car.body.translation();
  const idx = d.track.nearestSample(t.x, t.z, d.sampleIdx);
  const s = d.track.samples[idx];
  d.car.body.setTranslation({ x: s.x + s.rx * 40, y: s.y - 20, z: s.z + s.rz * 40 }, true);
  d.car.body.setLinvel({ x: 0, y: -12, z: 0 }, true);
  d.car.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  const before = d.fallRescues;
  let rescued = false;
  for (let i = 0; i < 240; i++) {
    d.fixedUpdate(DT, input);
    if (d.fallRescues > before) {
      rescued = true;
      break;
    }
  }
  for (let i = 0; i < 60; i++) d.fixedUpdate(DT, input);
  const p = d.car.body.translation();
  const q = d.car.body.rotation();
  const idx2 = d.track.nearestSample(p.x, p.z, d.sampleIdx);
  const sm = d.track.samples[idx2];
  const lat = d.track.lateralAt(p.x, p.z, idx2).lateral;
  const fwdX = -(2 * (q.x * q.z + q.w * q.y));
  const fwdZ = -(1 - 2 * (q.x * q.x + q.y * q.y));
  return {
    circuit,
    rescued,
    fallRescues: d.fallRescues - before,
    lateralM: r2(Math.abs(lat)),
    heightAboveTrackM: r2(p.y - d.track.yAt(idx2, lat)),
    speedKmh: r2(Math.hypot(d.car.body.linvel().x, d.car.body.linvel().y, d.car.body.linvel().z) * 3.6),
    headingDot: r2(fwdX * sm.tx + fwdZ * sm.tz),
  };
}
