/**
 * Lap timing based on the car's nearest centreline sample.
 * A lap completes when the nearest sample jumps from the end of the loop to the start.
 */
const STORAGE_KEY = 'velocity.best.testcircuit';

export function formatLapTime(t: number | null): string {
  if (t === null || !isFinite(t)) return '--:--.---';
  const minutes = Math.floor(t / 60);
  const seconds = t - minutes * 60;
  const whole = Math.floor(seconds);
  const ms = Math.floor((seconds - whole) * 1000);
  return `${minutes}:${whole.toString().padStart(2, '0')}.${ms.toString().padStart(3, '0')}`;
}

export class LapTimer {
  lap = 1;
  current = 0;
  last: number | null = null;
  best: number | null = null;
  private elapsed = 0;
  private lapStart = 0;
  private prevIdx = 0;
  private totalSamples: number;

  constructor(totalSamples: number, startIdx: number) {
    this.totalSamples = totalSamples;
    this.prevIdx = startIdx;
    this.loadBest();
  }

  private loadBest(): void {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const v = Number(raw);
        if (isFinite(v) && v > 0) this.best = v;
      }
    } catch {
      // storage unavailable — keep best in memory only
    }
  }

  private saveBest(): void {
    try {
      if (this.best !== null) localStorage.setItem(STORAGE_KEY, String(this.best));
    } catch {
      // ignore
    }
  }

  /** Snap the sample tracker after a reset or teleport (does not reset lap timings). */
  setSampleIndex(idx: number): void {
    this.prevIdx = idx;
  }

  /** Restart the current lap timer from zero (used on reset to the pits). */
  resetCurrentLap(idx: number): void {
    this.prevIdx = idx;
    this.lapStart = this.elapsed;
  }

  /** Start a fresh session (new car from the garage): lap 1, no last lap, best time kept. */
  resetSession(idx: number): void {
    this.lap = 1;
    this.current = 0;
    this.last = null;
    this.elapsed = 0;
    this.lapStart = 0;
    this.prevIdx = idx;
  }

  /** Call once per physics step. Returns true when a lap was completed this step. */
  update(dt: number, sampleIdx: number): boolean {
    this.elapsed += dt;
    const n = this.totalSamples;
    const prev = this.prevIdx;
    this.prevIdx = sampleIdx;

    // Forward crossing of the start/finish line (index wraps from end to start)
    if (prev > n * 0.8 && sampleIdx < n * 0.2) {
      const lapTime = this.elapsed - this.lapStart;
      this.last = lapTime;
      if (this.best === null || lapTime < this.best) {
        this.best = lapTime;
        this.saveBest();
      }
      this.lap++;
      this.lapStart = this.elapsed;
      this.current = 0;
      return true;
    }
    // Driving backwards over the line cancels the current lap's time
    if (prev < n * 0.2 && sampleIdx > n * 0.8) {
      this.lapStart = this.elapsed;
    }
    this.current = this.elapsed - this.lapStart;
    return false;
  }
}
