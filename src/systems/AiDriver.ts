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
  /** True for a slow or stopped car (spun, recovering, rejoining) that must be driven around */
  hazard: boolean;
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
  private blockedTime = 0;
  private wrongWayTime = 0;
  private recoverTime = 0;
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

  /** Grid lane (lateral offset) held for the first seconds after the start, avoiding grid collisions. */
  private launchLane: number | null = null;
  private launchTime = 0;
  /** Seconds to hold the grid lane. Grows toward the back of the grid so the field fans out in order. */
  private launchHold = 1.0;

  setLaunchLane(lateral: number): void {
    this.launchLane = lateral;
    // Start in the grid lane right away so the first steps do not see the car in the next column
    // as being "ahead in my lane"
    const lim = this.line.limit[this.idx];
    const off = this.line.offsets[this.idx];
    // The corridor limit is an absolute lateral bound: the shift is relative to the line
    this.shift = clamp(lateral - off, -lim - off + 0.15, lim - off - 0.15);
  }

  /**
   * Call when the lights go out: hold the grid lane while the field fans out.
   * @param delay extra hold time (s); pass the grid row so front rows merge first
   */
  beginLaunch(delay = 0): void {
    this.launchTime = 0;
    this.launchHold = 1.0 + Math.max(0, Math.min(4, delay));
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
    this.blockedTime = 0;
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
    this.launchTime += dt;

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

    // ---- Traffic: follow, pass on a straight when there is room, defend when chased ----
    const limNow = line.limit[idx];
    const latLimit = Math.max(0.2, limNow - 0.3);
    let shiftTarget = 0;
    let followSpeed: number | null = null;
    /** True when held up by a car ahead: waiting in a queue is not "stuck" */
    let blockedAhead = false;
    let hazardShift: number | null = null;
    const pace = this.paceNow * Math.sqrt(clamp(grip, 0.25, 1.15));
    const myLat = line.offsets[idx] + this.shift;
    let holdingLane = false;
    // 1. Cars alongside: keep a car's width of space; when two cars squeeze from both sides the
    //    strongest constraint wins (never flip-flop between them)
    let sideLo: number | null = null;
    let sideHi: number | null = null;
    for (const n of neighbors) {
      const dLat = n.lateral - myLat;
      if (Math.abs(n.along) < 5.2 && Math.abs(dLat) < 2.75) {
        const side = dLat >= 0 ? -1 : 1; // neighbour on my left (+dLat) -> keep to his right
        if (Math.abs(dLat) >= 2.35) {
          // Already alongside with a safe gap: hold this lane instead of being pushed further
          // out toward the edge of the track
          if (side > 0) sideHi = sideHi === null ? myLat : Math.max(sideHi, myLat);
          else sideLo = sideLo === null ? myLat : Math.min(sideLo, myLat);
        } else {
          const want = clamp(n.lateral + side * 2.75, -latLimit, latLimit);
          if (Math.abs(want - n.lateral) >= 2.0) {
            if (side > 0) sideHi = sideHi === null ? want : Math.max(sideHi, want);
            else sideLo = sideLo === null ? want : Math.min(sideLo, want);
          }
        }
      }
    }
    if (sideHi !== null || sideLo !== null) {
      const want = sideHi !== null && sideLo !== null ? (sideHi <= sideLo ? sideHi : (sideHi + sideLo) / 2) : (sideHi ?? sideLo)!;
      shiftTarget = want - line.offsets[idx];
      holdingLane = true;
    }
    // Overtaking is only attempted on a straight or a very gentle bend, and only when the
    // straight runs on long enough to complete the pass before the next braking zone
    const kNear = Math.abs(line.curvature[(idx + Math.round(12 / sp)) % N]);
    const kFar = Math.abs(line.curvature[(idx + Math.round(28 / sp)) % N]);
    let straightAhead = kNear < 0.05 && kFar < 0.04 && Math.abs(line.signedKappa[idx]) < 0.045;
    if (straightAhead) {
      const lookN = Math.round((spAbs * 2.4 + 30) / sp);
      for (let k = 0; k < lookN; k++) {
        if (line.speed[(idx + k) % N] * pace < spAbs * 0.9 - 2.0) {
          straightAhead = false;
          break;
        }
      }
    }
    // True when no other car sits in the target lane over the given window (pack awareness:
    // never steer into a lane another car already occupies)
    const laneClear = (targetLat: number, aheadM: number, behindM: number, ignore?: AiNeighbor): boolean => {
      for (const m of neighbors) {
        if (m === ignore) continue;
        if (m.along > -behindM && m.along < aheadM && Math.abs(m.lateral - targetLat) < 2.65) return false;
      }
      return true;
    };
    for (const n of neighbors) {
      const dLat = n.lateral - myLat;
      // Hard following limit: never arrive at a car in our lane faster than we can pull up behind it
      if (n.along > 0.5 && n.along < 45 && Math.abs(dLat) < 2.35) {
        const stat = Math.sqrt(Math.max(0, n.speed * n.speed + 2 * 5.5 * Math.max(0, n.along - 4.0)));
        followSpeed = followSpeed === null ? stat : Math.min(followSpeed, stat);
      }
      // Pack pace: do not close on a car that is ahead and in an adjacent or same lane faster than
      // 0.4 m/s per metre of gap, so there is always room to react if it brakes or turns in
      if (n.along > 0.5 && n.along < 30 && Math.abs(dLat) < 3.1) {
        const cap = n.speed + Math.max(0, n.along - 3.0) * 0.4;
        followSpeed = followSpeed === null ? cap : Math.min(followSpeed, cap);
      }
      if (n.hazard && n.along > 0.5 && n.along < 30 && Math.abs(dLat) < 3.6) {
        // A slow or stopped car ahead (spun, recovering, rejoining): brake down to a speed that
        // allows a pass and steer around it on whichever side is clear, even in a bend
        const gap = n.along;
        if (!offTrack) {
          const order = dLat >= 0 ? [-1, 1] : [1, -1];
          for (const side of order) {
            const c = clamp(n.lateral + side * 3.1, -latLimit, latLimit);
            if (Math.abs(c - n.lateral) >= 2.7 && laneClear(c, 12.0, 8.0, n)) {
              hazardShift = c - line.offsets[idx];
              break;
            }
          }
        }
        const desired = Math.max(0, n.speed + clamp((gap - 5.5) * 0.9, -6.0, 5.0));
        followSpeed = followSpeed === null ? desired : Math.min(followSpeed, desired);
        blockedAhead = true;
        continue;
      }
      if (n.along > 0.5 && n.along < 26) {
        if (Math.abs(dLat) < 2.6) {
          // 2. Car ahead in my lane: pass on whichever side has room (straights only), and only
          //    when the target lane is clear of other cars around us
          const gap = n.along;
          // A nearly stopped car (spun, off the road, exiting a recovery) may be driven around
          // in a bend too; a car that is merely slower is only passed on a straight
          const slowAhead = n.speed < spAbs * 0.45 - 0.5 && n.speed < 6;
          let passLat: number | null = null;
          if ((straightAhead || slowAhead) && !offTrack && this.launchLane === null) {
            const order = dLat >= 0 ? [-1, 1] : [1, -1];
            for (const side of order) {
              const c = clamp(n.lateral + side * 2.9, -latLimit, latLimit);
              if (Math.abs(c - n.lateral) >= 2.2 && laneClear(c, 9.0, 7.0, n)) {
                passLat = c;
                break;
              }
            }
          }
          let passing = false;
          if (passLat !== null && !holdingLane) {
            shiftTarget = passLat - line.offsets[idx];
            holdingLane = true;
            passing = true;
          }
          // 3. Follow at a safe gap: close gently, then match the speed of the car ahead.
          //    Safe gap scales with speed and closing rate. While pulling out to pass, keep only
          //    a short margin so the car keeps rolling beside the slower car instead of stopping.
          const safe =
            5.5 + 0.3 * spAbs + clamp((spAbs - n.speed) * 0.5, 0, 5.0) + (this.launchTime < 8.0 ? 2.5 : 0);
          // Keep rolling in a slow queue (do not stop dead unless the gap is really tight): a
          // stop-start in a corner queue costs far more time than a slow rolling follow
          const floor = gap > 4.0 ? Math.min(2.8, safe * 0.6) : 0;
          const desired = passing
            ? n.speed + clamp((gap - 3.8) * 1.0, -2.5, 7.0)
            : Math.max(floor, n.speed + clamp((gap - safe) * 0.9, -5.5, 4.5));
          followSpeed = followSpeed === null ? desired : Math.min(followSpeed, desired);
          if (!passing && gap < safe + 4.0) blockedAhead = true;
        }
      } else if (n.along > 0.5 && n.along < 13 && Math.abs(dLat) < 3.4) {
        // Two cars arriving together at a corner: the one slightly behind eases off so both do
        // not go for the same apex side by side
        const desired = n.speed + clamp((n.along - 4.5) * 0.6, -3.5, 2.5);
        followSpeed = followSpeed === null ? desired : Math.min(followSpeed, desired);
      } else if (n.along <= 0.5 && n.along > -12) {
        // 4. Defend: a car close behind, cover the inside of the next corner a little - but only
        //    when the inside lane is free of other cars and we are not steering into the chaser
        if (Math.abs(dLat) < 2.6 && this.difficulty.aggression > 0.25 && !holdingLane && straightAhead) {
          const turn = Math.sign(line.curvature[(idx + Math.round(16 / sp)) % N]);
          const inside = -turn * (0.9 + 0.6 * this.difficulty.aggression);
          const defLat = clamp(inside, -latLimit, latLimit);
          if (Math.abs(defLat - n.lateral) >= 1.7 && laneClear(defLat, 6.0, 5.0, n)) {
            shiftTarget = defLat - line.offsets[idx];
            holdingLane = true;
          }
        }
      }
    }
    if (hazardShift !== null) {
      shiftTarget = hazardShift;
      holdingLane = true;
      this.launchLane = null;
    }
    if (offTrack) shiftTarget = 0;
    // Launch phase: hold the grid lane until this driver's hold time runs out, so the field fans
    // out row by row instead of all diving for the line together. The side-by-side rule still
    // wins if a car is right alongside.
    // The lane is also held while another car is close ahead or behind in the neighbouring lane,
    // so nobody cuts across a car they are about to drive alongside
    const packClose =
      this.launchTime < 10.0 &&
      neighbors.some((m) => Math.abs(m.along) < 9.0 && Math.abs(m.lateral - latNow) < 3.0);
    if (this.launchLane !== null && (this.launchTime < this.launchHold || packClose)) {
      if (!holdingLane) {
        const hold = clamp(this.launchLane, -latLimit, latLimit);
        shiftTarget = hold - line.offsets[idx];
      }
    } else if (this.launchLane !== null) {
      this.launchLane = null;
    }
    // Lateral movement eases off at low speed and stays gentle at high speed so lane changes and
    // merges after the start are smooth; the launch merge is a little slower still
    const maxShiftRate = (1.2 + 0.1 * spAbs) * dt * (this.launchLane !== null ? 0.7 : 1); // m per step
    this.shift += clamp(shiftTarget - this.shift, -maxShiftRate, maxShiftRate);
    // Corridor limit is an absolute lateral bound -> the allowed shift is relative to the line
    this.shift = clamp(this.shift, -limNow - line.offsets[idx] + 0.15, limNow - line.offsets[idx] - 0.15);

    // ---- Desired lateral offset at the car's sample and at the look-ahead point ----
    const desiredNow = clamp(line.offsets[idx] + this.shift + (this.mistakeType === 'wide' ? this.mistakeOffset : 0), -limNow + 0.15, limNow - 0.15);

    // ---- Recovery checks ----
    const yawCar = Math.atan2(fwdX, -fwdZ);
    const yawTrack = Math.atan2(cur.tx, -cur.tz);
    const headingErr = wrap(yawCar - yawTrack);
    const wrongWay = Math.abs(headingErr) > 1.75 && spAbs > 1.5;
    if (wrongWay) this.wrongWayTime += dt;
    else this.wrongWayTime = 0;
    // Stuck: not moving in the race direction even though we want to go. Waiting in a queue
    // behind slower traffic is not stuck; a car blocked for several seconds does count.
    if (offTrack) blockedAhead = false;
    if (spAbs < 1.1 && this.mode === 'race' && this.mistakeTime >= -1) {
      if (blockedAhead) {
        this.blockedTime += dt;
        if (this.blockedTime > 4.0) this.stuckTime += dt;
      } else {
        this.stuckTime += dt;
        this.blockedTime = 0;
      }
    } else if (spAbs > 2.5) {
      this.stuckTime = 0;
      this.blockedTime = 0;
    }
    if (offTrack && spAbs < 2.0) this.stuckTime += dt * 0.3;

    if (this.mode === 'race') {
      if (this.stuckTime > 1.5 || this.wrongWayTime > 1.3) {
        this.mode = 'recover';
        this.recoverTime = 0;
        this.stuckTime = 0;
        this.recoveries++;
      }
    }

    if (this.mode === 'recover') {
      // Do not reverse or pull out into a car that is right behind us
      const carBehind = neighbors.some((m) => m.along < -1.0 && m.along > -14 && Math.abs(m.lateral - latNow) < 3.2 && m.speed > 2.5);
      if (!carBehind) this.recoverTime += dt;
      const H = this.recoverTime;
      const headOk = Math.abs(headingErr) < 0.45;
      const latOk = latAbs < track.halfWidth + track.kerbWidth * 0.5;
      const idle = { shiftUp: false, shiftDown: false, toggleAuto: false, handbrake: false };
      const lv0 = car.body.linvel();
      const alongVel0 = lv0.x * cur.tx + lv0.z * cur.tz;
      if (headOk && latOk && speed > 1.2 && alongVel0 > 2.2) {
        // Back on the road, pointing the right way and actually rolling forward: race again
        this.mode = 'race';
        this.stuckTime = 0;
        this.wrongWayTime = 0;
        this.recoverTime = 0;
      } else if (H >= 4.5) {
        // Still stuck after reversing and driving out: reset onto the line (counted)
        this.resets++;
        this.needsReset = true;
        return { throttle: 0, brake: 0, steer: 0, ...idle };
      } else if (speed > 0.6 && H < 1.0) {
        // Still rolling the wrong way: stop first
        return { throttle: 0, brake: 1, steer: clamp(-headingErr * 0.6, -1, 1), ...idle };
      } else if (!headOk && H < 3.2) {
        // Reverse with lock to swing the nose back toward the track
        return { throttle: 0, brake: 1, steer: clamp(headingErr * 1.15, -1, 1), ...idle };
      } else {
        // Drive forward gently, steering toward the track direction and back toward the centreline
        const towardCentre = clamp(latNow * 0.3, -0.5, 0.5);
        return { throttle: 0.62, brake: 0, steer: clamp(-headingErr * 0.9 + towardCentre, -1, 1), ...idle };
      }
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
    // Oversteer catch (driver skill): when the car slides sideways relative to its nose, steer
    // toward the direction of travel and ease the throttle. Car-independent, so tail-happy cars
    // (no stability aid) no longer spin into repeated recoveries.
    const lv = car.body.linvel();
    const vFwd = lv.x * fwdX + lv.z * fwdZ;
    const vLat = lv.x * rightX + lv.z * rightZ;
    const slipAng = clamp(Math.atan2(vLat, Math.max(3, Math.abs(vFwd))), -0.7, 0.7);
    if (Math.abs(slipAng) > 0.05) wheelAngle += 1.35 * slipAng;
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
    // Traffic: hold the gap to the car ahead
    if (followSpeed !== null) target = Math.min(target, followSpeed);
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
    // Launch ramp: feed the throttle in over the first two seconds so the driven wheels hook up
    // (no wheelspin bog-down on the front-drive car) and the field gets away evenly
    if (this.launchTime < 1.2) throttle = Math.min(throttle, 0.72 + 0.24 * this.launchTime);
    // Traction discipline: if the driven wheels are spinning (low grip, standing start), ease off
    let spin = 0;
    for (const w of car.wheels) {
      if (w.contact) spin = Math.max(spin, Math.abs(w.slipRatio));
    }
    if (spin > 0.3 && throttle > 0.4) throttle = Math.max(0.35, throttle - (spin - 0.3) * 0.6);
    // Off the road: just get back on the line at reduced pace
    if (offTrack || latAbs > track.halfWidth) {
      throttle = Math.min(throttle, 0.5);
      if (gap > 4) brake = 0;
    }
    if (runWide > 2.0) brake = Math.max(brake, 0.25);
    throttle = Math.min(throttle, throttleCap);
    if (this.mistakeType === 'lift') throttle *= 0.4;
    if (this.mistakeType === 'wide' && gap > 0) throttle = Math.min(throttle, 0.7);
    // Slide control: lift when the car is sideways, and brake a little in a big slide
    const slideAmt = Math.max(0, Math.abs(slipAng) - 0.14);
    if (slideAmt > 0) {
      throttle = Math.min(throttle, Math.max(0.05, 1 - slideAmt * 3.4));
      if (Math.abs(slipAng) > 0.42) brake = Math.max(brake, Math.min(0.45, (Math.abs(slipAng) - 0.42) * 1.3));
    }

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
