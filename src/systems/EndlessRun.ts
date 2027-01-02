import {
  loadEndlessBest,
  saveEndlessBest,
  type EndlessBest,
  type EndlessModeDef,
  type EndlessModeId,
} from '../tracks/endlessModes';

/**
 * Endless run tracking: distance, time, top speed, crashes and resets, a score and the best
 * run per mode (saved in localStorage as `velocity.endless.<mode>`).
 *
 * Score = (distance_m + time_s * 8 + top_speed_kmh * 4 - crashes * 200 - resets * 150) * mode multiplier,
 * clamped at 0. A crash or a reset costs points but the run continues: the car is put back on the
 * road and a short "recovering" banner shows.
 */
export class EndlessRun {
  readonly modeId: EndlessModeId;
  readonly modeName: string;
  readonly scoreMul: number;

  distanceM = 0;
  timeS = 0;
  topSpeedKmh = 0;
  crashes = 0;
  resets = 0;
  score = 0;
  best: EndlessBest;
  newRecord = false;
  /** Seconds left on the crash / reset banner */
  crashFlash = 0;
  crashText = '';

  private saveTimer = 0;
  private dirty = false;

  constructor(def: EndlessModeDef) {
    this.modeId = def.id;
    this.modeName = def.name;
    this.scoreMul = def.scoreMul;
    this.best = loadEndlessBest(def.id);
  }

  /** Start a new run (keeps the saved best). */
  reset(): void {
    this.flush();
    this.distanceM = 0;
    this.timeS = 0;
    this.topSpeedKmh = 0;
    this.crashes = 0;
    this.resets = 0;
    this.score = 0;
    this.newRecord = false;
    this.crashFlash = 0;
    this.crashText = '';
    this.best = loadEndlessBest(this.modeId);
    this.dirty = false;
    this.saveTimer = 0;
  }

  private calcScore(): number {
    const raw =
      this.distanceM + this.timeS * 8 + this.topSpeedKmh * 4 - this.crashes * 200 - this.resets * 150;
    return Math.max(0, Math.floor(raw * this.scoreMul));
  }

  update(dt: number, s: number, speedKmh: number): void {
    this.timeS += dt;
    if (s > this.distanceM) this.distanceM = s;
    if (speedKmh > this.topSpeedKmh) this.topSpeedKmh = speedKmh;
    this.score = this.calcScore();
    this.crashFlash = Math.max(0, this.crashFlash - dt);
    if (this.score > this.best.score) {
      this.newRecord = true;
      this.best = {
        score: this.score,
        distanceM: Math.max(this.distanceM, this.best.distanceM),
        topSpeedKmh: Math.max(this.topSpeedKmh, this.best.topSpeedKmh),
        timeS: this.timeS,
        crashes: this.crashes,
        resets: this.resets,
      };
      this.dirty = true;
    }
    this.saveTimer += dt;
    if (this.dirty && this.saveTimer >= 1.0) this.flush();
  }

  notifyCrash(): void {
    this.crashes++;
    this.crashFlash = 1.6;
    this.crashText = 'CRASH · RECOVERING';
    this.dirty = true;
  }

  notifyReset(): void {
    this.resets++;
    this.crashFlash = 1.6;
    this.crashText = 'RESET · RECOVERING';
    this.dirty = true;
  }

  /** Safety net: the car fell below the road and was put back on the centreline. */
  notifyFall(): void {
    this.resets++;
    this.crashFlash = 2.2;
    this.crashText = 'OFF THE ROAD · BACK ON TRACK';
    this.dirty = true;
  }

  flush(): void {
    if (!this.dirty) return;
    saveEndlessBest(this.modeId, this.best);
    this.dirty = false;
    this.saveTimer = 0;
  }
}
