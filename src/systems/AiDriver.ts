/**
 * AI driver: follows a RacingLine with the real car physics and the same CarInput interface as
 * the player (no grip cheats, no teleporting while racing).
 *
 *  - Steering: pure-pursuit toward a look-ahead point on the racing line, plus lateral-error
 *    damping and the car's own steering-rack limit.
 *  - Speed: brake-distance anticipation over the line's speed profile, scaled by the difficulty
 *    pace, the driver's skill, per-lap form and the weather grip.
 *  - Traffic: passes slower cars on the side that has room, lifts when blocked, and defends
 *    (moves toward the inside of the next corner) when a car is close behind.
 *  - Mistakes: difficulty-scaled chance per corner of running wide or lifting off.
 *  - Recovery: brakes, reverses out, and drives back to the line; only a car that is still stuck
 *    after several seconds is reset onto the line (counted as a reset).
 */
import type { Car, CarInput } from '../vehicles/Car';
import type { CarConfig } from '../vehicles/CarConfig';
import type { Track } from '../tracks/Track';
import type { RacingLine } from './RacingLine';

export type DifficultyId = 'easy' | 'normal' | 'hard' | 'expert';

export interface DifficultyDef {
  id: DifficultyId;
  label: string;
  /** Pace multiplier on the line's target speeds (lap time scales about 1 / pace) */
  pace: number;
  /** Lap-to-lap pace variation (fraction, 1 sigma) */
  consistency: number;
  /** Expected number of mistakes per lap per corner-heavy stretch (higher = more) */
  mistakeRate: number;
  /** 0..1: how hard the driver defends and how late it brakes when passing */
  aggression: number;
}

export const DIFFICULTIES: Record<DifficultyId, DifficultyDef> = {
  easy: { id: 'easy', label: 'Easy', pace: 0.85, consistency: 0.014, mistakeRate: 0.9, aggression: 0.1 },
  normal: { id: 'normal', label: 'Normal', pace: 0.91, consistency: 0.008, mistakeRate: 0.5, aggression: 0.45 },
  hard: { id: 'hard', label: 'Hard', pace: 0.96, consistency: 0.0045, mistakeRate: 0.24, aggression: 0.75 },
  expert: { id: 'expert', label: 'Expert', pace: 0.99, consistency: 0.002, mistakeRate: 0.08, aggression: 1.0 },
};
export const DIFFICULTY_ORDER: DifficultyId[] = ['easy', 'normal', 'hard', 'expert'];

export function difficultyDef(id: string): DifficultyDef {
  return (DIFFICULTIES as Record<string, DifficultyDef>)[id] ?? DIFFICULTIES.normal;
}

/** Another car as seen by this driver, in track coordinates relative to the driver's sample. */
export interface AiNeighbor {
  /** Lateral offset of the other car in the track frame (same as Track.lateralAt) */
  lateral: number;
  /** Metres ahead along the track (negative = behind) */
  along: number;
  /** Speed along the track (m/s) */
  speed: number;
}

export interface AiDriverOptions {
  difficulty: DifficultyDef;
  /** Per-driver base skill around 1.0 (e.g. 0.985..1.015) */
  skill?: number;
  /** Seed for the driver's random choices (form, mistakes) */
  seed?: number;
}

const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
const wrap = (a: number): number => {
  let d = a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
};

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

export interface AiDebug {
  mode: 'race' | 'recover';
  targetSpeed: number;
  pace: number;
  shift: number;
  mistakes: number;
  offTrackTime: number;
  resets: number;
  recoveries: number;
}

export class AiDriver {
  readonly difficulty: DifficultyDef;
  readonly skill: number;
  private readonly rng: () => number;
  private readonly track: Track;
  private readonly cfg: CarConfig;
  private readonly line: RacingLine;
  private readonly brakeDecel: number;

  idx = 0;
  mode: 'race' | 'recover' = 'race';
  targetSpeed = 0;
  // Telemetry / test counters
  mistakes = 0;
  offTrackTime = 0;
  resets = 0;
  recoveries = 0;
  /// Set to true when the driver has given up reversing and the race manager must reset the car
  needsReset = false;

  // Internal state
  private shift = 0;
  private lapForm = 1;
  private lapNo = -1;
  private mistakeType: 'none' | 'wide' | 'lift' = 'none';
  private mistakeTime = 0;
  private mistakeOffset = 0;
  private mistakeSpeed = 1;
  private cornerArmed = true;
  private armCooldown = 0;
  private stuckTime = 0;
  private wrongWayTime = 0;
  private recoverTime = 0;
  private recoverStart = 0;
  private offTime = 0;
  dbg: Record<string, number> = {};

  constructor(track: Track, cfg: CarConfig, line: RacingLine, opts: AiDriverOptions) {
    this.track = track;
    this.cfg = cfg;
    this.line = line;
    this.difficulty = opts.difficulty;
    this.skill = opts.skill ?? 1;
    this.rng = rng32(opts.seed ?? 1234567);
    const v = cfg.steering;
    void v;
    this.brakeDecel = 6.2;
  }

  /** Call when the driver crosses the start line: new lap form and fresh mistake budget. */
  newLap(lapNumber: number): void {
    if (this.lapNo === lapNumber) return;
    this.lapNo = lapNumber;
    // Approximate a standard normal from three uniforms (mean 0, sd ~1), clamped
    const g = clamp((this.rng() + this.rng() + this.rng() - 1.5) * 2, -2.2, 1.2);
    // Drivers are more often a little slower than their best (form is mostly negative)
    this.lapForm = 1 - this.difficulty.consistency * Math.abs(g) - this.difficulty.consistency * 0.15 * g;
  }

  /** Current pace multiplier (for tests). */
  get paceNow(): number {
    return this.difficulty.pace * this.skill * this.lapForm;
  }

  debug(): AiDebug {
    return {
      mode: this.mode, targetSpeed: +this.targetSpeed.toFixed(1), pace: +this.paceNow.toFixed(3), shift: +this.shift.toFixed(2),
      mistakes: this.mistakes, offTrackTime: +this.offTrackTime.toFixed(2), resets: this.resets, recoveries: this.recoveries,
    };
  }

  /** Reset transient recovery state after the race manager has placed the car on the line. */
  afterReset(idx: number): void {
    this.idx = idx;
    this.mode = 'race';
    this.stuckTime = 0;
    this.wrongWayTime = 0;
    this.recoverTime = 0;
    this.shift = 0;
    this.needsReset = false;
  }

  /** One physics step of control. `grip` is the weather asphalt grip (1 = dry). */
  control(car: Car, dt: number, neighbors: AiNeighbor[], grip = 1): CarInput {
    const track = this.track;
    const line = this.line;
    const N = line.count;
    const sp = line.spacing;
    const samples = track.samples;
    const speed = car.speed; // signed forward speed (m/s)
    const spAbs = Math.abs(speed);
    const t = car.body.translation();
    const q = car.body.rotation();
    const qx = q.x, qy = q.y, qz = q.z, qw = q.w;
    const fwdX = -(2 * (qx * qz + qw * qy));
    const fwdZ = -(1 - 2 * (qx * qx + qy * qy));
    const rightX = 1 - 2 * (qy * qy + qz * qz);
    const rightZ = 2 * (qx * qz - qw * qy);
    const idx = track.nearestSample(t.x, t.z, this.idx);
    this.idx = idx;
    const cur = samples[idx];

    // Lateral offset of the car in the track frame (positive along r)
    const latNow = (t.x - cur.x) * cur.rx + (t.z - cur.z) * cur.rz;
    const latAbs = Math.abs(latNow);

    if (this.lapNo < 0) this.newLap(0);

    // ---- Off-track bookkeeping (beyond the kerbs) ----
    const offTrack = latAbs > track.halfWidth + track.kerbWidth + 0.15;
    if (offTrack) {
      this.offTime += dt;
      this.offTrackTime += dt;
    } else if (this.offTime > 0 && this.offTime < 0.6) {
      // short trip over the kerb: not counted as an off-track excursion
      this.offTrackTime = Math.max(0, this.offTrackTime - this.offTime);
      this.offTime = 0;
    } else {
      this.offTime = 0;
    }

    // ---- Mistake timers ----
    if (this.mistakeTime > 0) {
      this.mistakeTime -= dt;
      if (this.mistakeTime <= 0) {
        this.mistakeType = 'none';
        this.mistakeOffset = 0;
        this.mistakeSpeed = 1;
      }
    }
    if (this.armCooldown > 0) this.armCooldown -= dt;
    // Arm the next mistake once the car is back on a straight
    if (this.cornerArmed && this.mistakeTime <= 0 && this.armCooldown <= 0) {
      const aheadK = Math.abs(line.curvature[(idx + Math.round(18 / sp)) % N]);
      if (aheadK > 0.022) {
        this.cornerArmed = false;
        this.armCooldown = 6;
        const p = this.difficulty.mistakeRate * 0.5;
        if (this.rng() < p) {
          this.mistakes++;
          if (this.rng() < 0.55) {
            // Run wide on the exit: drifts toward the outside of the corner and lifts a little
            this.mistakeType = 'wide';
            this.mistakeTime = 1.3 + this.rng() * 1.3;
            const turn = Math.sign(line.curvature[(idx + Math.round(14 / sp)) % N]) || 1;
            // Outside = opposite the turn direction (positive curvature = right turn -> outside left = +)
            this.mistakeOffset = 1.1 + this.rng() * 1.6;
            this.mistakeOffset *= turn >= 0 ? 1 : -1;
            this.mistakeSpeed = 0.93;
          } else {
            this.mistakeType = 'lift';
            this.mistakeTime = 0.7 + this.rng() * 0.9;
            this.mistakeSpeed = 0.8 + this.rng() * 0.07;
          }
        }
      }
    } else {
      const farK = Math.abs(line.curvature[(idx + Math.round(14 / sp)) % N]);
      if (farK < 0.012 && this.mistakeTime <= 0) this.cornerArmed = true;
    }

    // ---- Traffic: pass on the side with room, lift when blocked, defend when chased ----
    const limNow = line.limit[idx];
    let shiftTarget = 0;
    let liftTo = 1;
    const pace = this.paceNow * Math.sqrt(clamp(grip, 0.25, 1.15));
    let blocked = false;
    for (const n of neighbors) {
      if (n.along > 0 && n.along < 26) {
        const dLat = n.lateral - (line.offsets[idx] + this.shift);
        if (Math.abs(dLat) < 2.5) {
          const closing = spAbs - n.speed;
          if (closing > -1.0 && n.along < 22) {
            // Pick the side away from the other car, if there is road there
            let side = dLat >= 0 ? -1 : 1; // -1 = toward smaller lateral
            const wantLat = n.lateral + side * 2.75;
            if (Math.abs(wantLat) > limNow - 0.25) {
              side = -side;
            }
            const passLat = clamp(n.lateral + side * 2.75, -limNow + 0.25, limNow - 0.25);
            if (Math.abs(passLat - n.lateral) >= 2.1) shiftTarget = passLat - line.offsets[idx];
            // Do not drive through the car in front: lift if very close and still behind it
            if (n.along < 7.5 && Math.abs(dLat) < 1.9) {
              blocked = true;
              const closeK = clamp(n.along / 7.5, 0, 1);
              liftTo = Math.min(liftTo, 0.45 + 0.55 * closeK);
              // Faster closing on a slower car: brake a little too
              if (closing > 2.5 && n.along < 4.5) liftTo = 0.15;
            }
          }
        }
      } else if (n.along <= 0 && n.along > -13) {
        // Defend: a car close behind, cover the inside of the next corner
        const dLat = n.lateral - (line.offsets[idx] + this.shift);
        if (Math.abs(dLat) < 2.2 && this.difficulty.aggression > 0.25) {
          const turn = Math.sign(line.curvature[(idx + Math.round(16 / sp)) % N]);
          const inside = -turn * (1.1 + 0.5 * this.difficulty.aggression);
          const defLat = clamp(inside, -limNow + 0.25, limNow - 0.25);
          if (shiftTarget === 0) shiftTarget = defLat - line.offsets[idx];
        }
      }
    }
    if (offTrack) shiftTarget = 0;
    const maxShiftRate = (1.4 + 0.22 * spAbs) * dt; // m per step
    this.shift += clamp(shiftTarget - this.shift, -maxShiftRate, maxShiftRate);
    this.shift = clamp(this.shift, -limNow, limNow);

    // ---- Desired lateral offset at the car's sample and at the look-ahead point ----
    const desiredNow = clamp(line.offsets[idx] + this.shift + (this.mistakeType === 'wide' ? this.mistakeOffset : 0), -limNow + 0.15, limNow - 0.15);

    // ---- Recovery checks ----
    const yawCar = Math.atan2(fwdX, -fwdZ);
    const yawTrack = Math.atan2(cur.tx, -cur.tz);
    const headingErr = wrap(yawCar - yawTrack);
    const wrongWay = Math.abs(headingErr) > 1.75 && spAbs > 1.5;
    if (wrongWay) this.wrongWayTime += dt;
    else this.wrongWayTime = 0;
    // Stuck: not moving in the race direction even though we want to go
    if (spAbs < 1.1 && this.mode === 'race' && this.mistakeTime >= -1) this.stuckTime += dt;
    else if (spAbs > 2.5) this.stuckTime = 0;
    if (offTrack && spAbs < 2.0) this.stuckTime += dt * 0.3;

    if (this.mode === 'race') {
      if (this.stuckTime > 1.15 || this.wrongWayTime > 1.3) {
        this.mode = 'recover';
        this.recoverTime = 0;
        this.recoverStart = 0;
        this.stuckTime = 0;
        this.recoveries++;
      }
    }

    if (this.mode === 'recover') {
      this.recoverTime += dt;
      // Phase 1: stop the car. Phase 2: reverse with opposite lock to swing the nose to the track.
      // Phase 3: drive forward again. Give up and ask for a reset after 5 s.
      let throttle = 0;
      let brake = 1;
      let steer = 0;
      const needReverse = Math.abs(headingErr) > 0.5 || latAbs > track.halfWidth + track.kerbWidth * 0.5;
      if (this.recoverTime < 1.0 && speed > 0.4) {
        brake = 1;
        steer = clamp(-headingErr * 0.6, -1, 1);
      } else if (needReverse && this.recoverTime < 3.6) {
        // Hold brake at a standstill: the automatic gearbox selects reverse
        brake = 1;
        throttle = 0;
        steer = clamp(headingErr * 1.1, -1, 1);
      } else if (this.recoverTime < 4.8 && Math.abs(headingErr) < 0.55 && latAbs < track.halfWidth + track.kerbWidth) {
        throttle = 0.35;
        brake = 0;
        steer = clamp(-headingErr * 0.8, -1, 1);
      } else if (this.recoverTime >= 4.8) {
        // Still stuck: reset to the line at the nearest sample
        this.resets++;
        this.needsReset = true;
        return { throttle: 0, brake: 0, steer: 0, handbrake: false, shiftUp: false, shiftDown: false, toggleAuto: false };
      } else {
        // Not reversed enough yet: keep reversing, gentle lock
        brake = 1;
        throttle = 0;
        steer = clamp(headingErr * 0.7, -1, 1);
      }
      this.targetSpeed = 0;
      void this.recoverStart;
      return { throttle, brake, steer, handbrake: false, shiftUp: false, shiftDown: false, toggleAuto: false };
    }

    // ---- Racing: pure-pursuit steering toward the look-ahead point on the desired line ----
    // Positive steer turns right. The desired point is the racing line offset at the look-ahead
    // sample plus this driver's pass / defend / mistake shift, clamped to the corridor.
    const look = clamp(5.5 + 0.4 * spAbs, 5.5, 26);
    const j = (idx + Math.max(1, Math.round(look / sp))) % N;
    const sj = samples[j];
    const offJ = clamp(line.offsets[j] + this.shift + (this.mistakeType === 'wide' ? this.mistakeOffset : 0), -line.limit[j] + 0.1, line.limit[j] - 0.1);
    const tx = sj.x + sj.rx * offJ;
    const tz = sj.z + sj.rz * offJ;
    const dx = tx - t.x;
    const dz = tz - t.z;
    const localX = dx * rightX + dz * rightZ;
    const localZ = dx * fwdX + dz * fwdZ;
    const alpha = Math.atan2(localX, Math.max(0.1, localZ));
    let wheelAngle = Math.atan((2 * this.cfg.wheelbase * Math.sin(alpha)) / Math.max(2, Math.hypot(dx, dz)));
    // Lateral error damping relative to the desired offset at the current sample
    const eRight = -(latNow - desiredNow);
    wheelAngle += -0.22 * Math.atan(eRight / (spAbs + 4.5));
    const sc = this.cfg.steering;
    const rackLimit = sc.maxAngle * (1 - sc.speedReduction * Math.min(1, car.speedAbs / sc.speedLimit));
    const steer = clamp(wheelAngle / Math.max(0.05, rackLimit), -1, 1);
    this.dbg = { alpha, j, offJ, look, eRight, wheelAngle, rackLimit, latNow, desiredNow, targetYaw: yawTrack, kAhead: 0 };

    // ---- Speed target with braking-distance anticipation ----
    const brakeDec = this.brakeDecel * Math.sqrt(clamp(grip, 0.25, 1.15)) * (0.92 + 0.08 * this.skill);
    let target = this.planSpeed(idx, spAbs, pace * this.mistakeSpeed, brakeDec, sp);
    // Understeer safety: if the car is running wide of the line through a corner, ease off.
    // Outside of the line = the car is beyond it on the side away from the turn: in the lateral
    // frame (positive = left) a right-hander (kappa > 0) runs wide to the left, so eRight < 0.
    const turnSign = Math.sign(line.curvature[idx]);
    let runWide = 0;
    if (Math.abs(line.curvature[idx]) > 0.003) runWide = -(eRight * turnSign) - 0.8;
    let throttleCap = 1;
    if (runWide > 0) {
      target *= 1 - clamp(runWide * 0.11, 0, 0.22);
      throttleCap = 0.7;
    }
    this.targetSpeed = target;
    const gap = target - speed;
    let throttle = 0;
    let brake = 0;
    if (gap < -0.55) {
      brake = clamp(0.22 + (-gap - 0.55) * 0.26, 0.08, 1);
    } else if (gap < 0.35) {
      throttle = clamp(0.28 + gap * 0.5, 0.06, 0.6);
    } else {
      throttle = clamp(0.5 + gap * 0.22, 0, 1);
    }
    if (spAbs < 0.6 && target > 2) throttle = 1;
    // Traction discipline: if the driven wheels are spinning (low grip, standing start), ease off
    let spin = 0;
    for (const w of car.wheels) {
      if (w.contact) spin = Math.max(spin, Math.abs(w.slipRatio));
    }
    if (spin > 0.3 && throttle > 0.4) throttle = Math.max(0.3, throttle - (spin - 0.3) * 0.8);
    // Off the road: just get back on the line at reduced pace
    if (offTrack || latAbs > track.halfWidth) {
      throttle = Math.min(throttle, 0.5);
      if (gap > 4) brake = 0;
    }
    if (runWide > 2.0) brake = Math.max(brake, 0.25);
    throttle = Math.min(throttle * liftTo, throttleCap * liftTo);
    if (blocked) brake = Math.max(brake, spAbs > target ? brake : 0);
    if (this.mistakeType === 'lift') throttle *= 0.4;
    if (this.mistakeType === 'wide' && gap > 0) throttle = Math.min(throttle, 0.7);

    return { throttle: clamp(throttle, 0, 1), brake: clamp(brake, 0, 1), steer, handbrake: false, shiftUp: false, shiftDown: false, toggleAuto: false };
  }

  /** Minimum of speedAllowed over the braking horizon, from the line speed profile. */
  private planSpeed(idx: number, speed: number, pace: number, brakeDec: number, sp: number): number {
    const line = this.line;
    const N = line.count;
    const horizon = Math.min(520, 16 + (speed * speed) / (2 * brakeDec) * 1.12);
    const stepM = Math.max(2, sp);
    const stepN = Math.max(1, Math.round(stepM / sp));
    let target = 92 * pace;
    for (let k = 0, d = 0; d <= horizon; k += stepN, d = k * sp) {
      const vk = line.speed[(idx + k) % N] * pace;
      // covered distance for k steps is k*sp, but k may be 0
      const allowed = Math.sqrt(vk * vk + 2 * brakeDec * Math.max(0, d - 1));
      if (allowed < target) target = allowed;
    }
    // Corner-speed cap right here (also covers the first few samples)
    const nowCap = line.speed[idx] * pace;
    return Math.min(target, nowCap + 2.5);
  }
}
