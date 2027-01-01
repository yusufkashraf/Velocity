/**
 * Lap timing for a closed circuit.
 *
 * The car position is projected on the nearest centreline sample each physics step.
 * The timer keeps a continuous "unwrapped" position along the loop, so:
 *  - a lap counts only when the start/finish line is crossed forwards, in order;
 *  - crossing the line backwards invalidates the lap;
 *  - leaving the track surface (off-track, cutting a corner) invalidates the lap;
 *  - a large jump (reset, teleport, shortcut across the infield) invalidates the lap;
 *  - sector times are recorded at the two sector splits.
 */
export function formatLapTime(t: number | null): string {
  if (t === null || !isFinite(t)) return '--:--.---';
  const minutes = Math.floor(t / 60);
  const seconds = t - minutes * 60;
  const whole = Math.floor(seconds);
  const ms = Math.floor((seconds - whole) * 1000);
  return `${minutes}:${whole.toString().padStart(2, '0')}.${ms.toString().padStart(3, '0')}`;
}

export interface LapTimerOptions {
  /** Circuit key used for the saved best lap (e.g. "coast") */
  trackId: string;
  sampleCount: number;
  /** Spacing between samples (m) */
  spacing: number;
  /** Half of the asphalt width (m) */
  halfWidth: number;
  /** Kerb width (m) */
  kerbWidth: number;
  /** Maximum speed used to size the teleport / cut detector (m/s) */
  maxSpeed?: number;
  /** Sector split fractions of the lap (default [0.33, 0.66]) */
  sectors?: [number, number];
  /** Save and load the best lap in localStorage (default true; tests turn it off) */
  persist?: boolean;
}

export class LapTimer {
  lap = 1;
  current = 0;
  last: number | null = null;
  best: number | null = null;
  /** Last completed sector splits of the current lap (sector 1, sector 2) */
  sector1: number | null = null;
  sector2: number | null = null;
  /** Last completed lap's three sector times */
  splitsLast: [number | null, number | null, number | null] = [null, null, null];
  /** Best sector times seen on this circuit (persisted; personal bests, not tied to a lap) */
  sectorBest: [number | null, number | null, number | null] = [null, null, null];
  /** Last valid lap minus the previous best (negative = faster) */
  lastDelta: number | null = null;
  /** True when the current lap has already been invalidated */
  invalid = false;
  invalidReason = '';
  /** Whether the most recently completed lap was valid */
  lastValid = true;
  lastInvalidReason = '';
  /** Count of completed laps that were valid / invalid this session */
  validLaps = 0;
  invalidLaps = 0;

  private elapsed = 0;
  private lapStart = 0;
  private prevIdx: number;
  private pos: number; // continuous position in samples
  private lapLine = 0;
  private s1Done = false;
  private s2Done = false;
  private offTrackTime = 0;
  private wrongWaySamples = 0;
  private readonly n: number;
  private readonly spacing: number;
  private readonly maxStep: number;
  private readonly offLimit: number;
  private readonly s1At: number;
  private readonly s2At: number;
  private readonly storageKey: string;
  private readonly sectorKey: string;
  private readonly persist: boolean;

  constructor(opts: LapTimerOptions) {
    this.storageKey = `velocity.best.${opts.trackId}`;
    this.sectorKey = `velocity.sectors.${opts.trackId}`;
    this.persist = opts.persist ?? true;
    this.n = opts.sampleCount;
    this.spacing = opts.spacing;
    this.maxStep = Math.max(8, ((opts.maxSpeed ?? 105) * 3.0) / 120 / Math.max(0.2, opts.spacing) + 4);
    this.offLimit = opts.halfWidth + opts.kerbWidth + 0.6;
    const frac = opts.sectors ?? [0.33, 0.66];
    this.s1At = frac[0] * this.n;
    this.s2At = frac[1] * this.n;
    this.prevIdx = 0;
    this.pos = 0;
    this.loadBest();
    this.loadSectors();
  }

  private loadSectors(): void {
    if (!this.persist) return;
    try {
      const raw = localStorage.getItem(this.sectorKey);
      if (!raw) return;
      const arr = JSON.parse(raw) as unknown;
      if (Array.isArray(arr) && arr.length === 3) {
        for (let i = 0; i < 3; i++) {
          const v = arr[i];
          this.sectorBest[i] = typeof v === 'number' && isFinite(v) && v > 0 ? v : null;
        }
      }
    } catch {
      // ignore bad data
    }
  }

  private saveSectors(): void {
    if (!this.persist) return;
    try {
      localStorage.setItem(this.sectorKey, JSON.stringify(this.sectorBest));
    } catch {
      // ignore
    }
  }

  private loadBest(): void {
    if (!this.persist) return;
    try {
      const raw = localStorage.getItem(this.storageKey);
      if (raw) {
        const v = Number(raw);
        if (isFinite(v) && v > 0) this.best = v;
      }
    } catch {
      // storage unavailable: keep best in memory only
    }
  }

  private saveBest(): void {
    if (!this.persist) return;
    try {
      if (this.best !== null) localStorage.setItem(this.storageKey, String(this.best));
    } catch {
      // ignore
    }
  }

  /** Initial placement (grid slot): lap 1 starts now, no previous laps. */
  resetSession(idx: number): void {
    this.lap = 1;
    this.current = 0;
    this.last = null;
    this.elapsed = 0;
    this.lapStart = 0;
    this.prevIdx = idx;
    this.pos = idx;
    this.lapLine = 0;
    this.invalid = false;
    this.invalidReason = '';
    this.lastValid = true;
    this.lastInvalidReason = '';
    this.validLaps = 0;
    this.invalidLaps = 0;
    this.sector1 = null;
    this.sector2 = null;
    this.splitsLast = [null, null, null];
    this.lastDelta = null;
    this.s1Done = false;
    this.s2Done = false;
    this.offTrackTime = 0;
    this.wrongWaySamples = 0;
  }

  /** Distance along the current lap in centreline samples (0 .. n). */
  get lapProgress(): number {
    return this.pos - this.lapLine * this.n;
  }

  /** Time on the current lap clock (s). */
  get lapElapsed(): number {
    return this.current;
  }

  /** Snap the sample tracker after a reset or teleport without restarting the clock. */
  setSampleIndex(idx: number): void {
    this.prevIdx = idx;
    this.pos = this.lapLine * this.n + idx;
  }

  /** Reset to the pits mid-lap: the lap continues but is marked invalid. */
  resetCurrentLap(idx: number): void {
    this.pos = this.lapLine * this.n + idx;
    this.prevIdx = idx;
    this.invalidate('reset to track');
  }

  private invalidate(reason: string): void {
    if (!this.invalid) {
      this.invalid = true;
      this.invalidReason = reason;
    }
  }

  /**
   * Call once per physics step.
   * @param lateral lateral offset from the centreline (m)
   * @param onSurface false when the car is not over road, kerb or run-off (should not happen with barriers)
   * @returns true when a lap was completed on this step
   */
  update(dt: number, sampleIdx: number, lateral = 0, onSurface = true): boolean {
    this.elapsed += dt;
    const n = this.n;
    const prev = this.prevIdx;
    this.prevIdx = sampleIdx;

    // Shortest signed step in sample units
    let d = sampleIdx - prev;
    if (d > n / 2) d -= n;
    if (d < -n / 2) d += n;

    // A big jump means the car skipped part of the track (reset, teleport, cut through the infield)
    if (Math.abs(d) > this.maxStep) {
      this.invalidate('track cut');
      // Snap without advancing the lap counter
      const rel = ((sampleIdx % n) + n) % n;
      this.pos = this.lapLine * n + rel;
      this.current = this.elapsed - this.lapStart;
      return false;
    }

    const prevPos = this.pos;
    this.pos += d;
    const newLine = Math.floor(this.pos / n);
    const relPrev = prevPos - this.lapLine * n;

    // Wrong-way travel detection: reversing over 25 m within the lap invalidates it
    if (d < 0) this.wrongWaySamples += -d;
    else this.wrongWaySamples = Math.max(0, this.wrongWaySamples - d * 0.5);
    if (this.wrongWaySamples * this.spacing > 25) this.invalidate('wrong way');

    // Going backwards over the start/finish line
    if (newLine < this.lapLine) {
      this.invalidate('reversed over line');
      // The lap clock restarts once the car comes back over the line the right way
      this.lapLine = newLine;
      this.lapStart = this.elapsed;
      this.current = 0;
      return false;
    }

    // Off-track detection (four wheels beyond the kerb edge)
    if (Math.abs(lateral) > this.offLimit || !onSurface) {
      this.offTrackTime += dt;
      if (this.offTrackTime > 0.05) this.invalidate('off track');
    } else {
      this.offTrackTime = 0;
    }

    // Sector splits
    const rel = this.pos - this.lapLine * n;
    if (!this.s1Done && relPrev < this.s1At && rel >= this.s1At) {
      this.sector1 = this.elapsed - this.lapStart;
      this.s1Done = true;
    }
    if (!this.s2Done && relPrev < this.s2At && rel >= this.s2At) {
      this.sector2 = this.elapsed - this.lapStart;
      this.s2Done = true;
    }

    // Forward crossing of the start/finish line with continuous progress
    if (newLine > this.lapLine) {
      const lapTime = this.elapsed - this.lapStart;
      this.last = lapTime;
      this.lastValid = !this.invalid;
      this.lastInvalidReason = this.invalid ? this.invalidReason : '';
      this.splitsLast = [
        this.sector1 ?? lapTime,
        this.sector2 !== null && this.sector1 !== null ? this.sector2 - this.sector1 : lapTime,
        this.sector2 !== null ? lapTime - this.sector2 : 0,
      ];
      if (this.lastValid) {
        this.validLaps++;
        this.lastDelta = this.best !== null ? lapTime - this.best : null;
        if (this.best === null || lapTime < this.best) {
          this.best = lapTime;
          this.saveBest();
        }
        // Sector personal bests (only from valid laps with all three splits)
        let changed = false;
        for (let i = 0; i < 3; i++) {
          const st = this.splitsLast[i];
          if (st === null || st <= 0) continue;
          const b = this.sectorBest[i];
          if (b === null || st < b) {
            this.sectorBest[i] = st;
            changed = true;
          }
        }
        if (changed) this.saveSectors();
      } else {
        this.invalidLaps++;
      }
      this.lap++;
      this.lapLine = newLine;
      this.lapStart = this.elapsed;
      this.current = 0;
      this.invalid = false;
      this.invalidReason = '';
      this.sector1 = null;
      this.sector2 = null;
      this.s1Done = false;
      this.s2Done = false;
      this.wrongWaySamples = 0;
      return true;
    }

    this.current = this.elapsed - this.lapStart;
    return false;
  }
}
