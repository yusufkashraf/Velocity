import { formatLapTime } from '../systems/LapTimer';

export interface HudTelemetry {
  speedKmh: number;
  rpm: number;
  redlineRpm: number;
  gear: string;
  shifting: boolean;
  auto: boolean;
  abs: boolean;
  tc: boolean;
  esc: boolean;
  limiter: boolean;
  camera: string;
}

export interface HudTimer {
  lap: number;
  current: number;
  last: number | null;
  best: number | null;
}

/** DOM overlay HUD: speed, RPM, gear, lap timing, assists, camera mode. */
export class Hud {
  private speedEl = document.getElementById('speed-value')!;
  private gearEl = document.getElementById('gear-value')!;
  private rpmFill = document.getElementById('rpm-fill')!;
  private lapCount = document.getElementById('lap-count')!;
  private timeCurrent = document.getElementById('time-current')!;
  private timeLast = document.getElementById('time-last')!;
  private timeBest = document.getElementById('time-best')!;
  private indAbs = document.getElementById('ind-abs')!;
  private indTc = document.getElementById('ind-tc')!;
  private indEsc = document.getElementById('ind-esc')!;
  private indTrans = document.getElementById('ind-trans')!;
  private indCam = document.getElementById('ind-cam')!;
  private carName = document.getElementById('hud-car-name')!;

  private lastSpeed = -1;
  private lastGear = '';
  private lastRpmPct = -1;
  private lastLap = -1;
  private lastCurrent = '';
  private lastLast = '';
  private lastBest = '';
  private lastCam = '';
  private lastCar = '';

  update(t: HudTelemetry, timer: HudTimer, carLabel = ''): void {
    const speed = Math.round(t.speedKmh);
    if (speed !== this.lastSpeed) {
      this.speedEl.textContent = String(speed);
      this.lastSpeed = speed;
    }

    if (t.gear !== this.lastGear) {
      this.gearEl.textContent = t.gear;
      this.lastGear = t.gear;
    }
    this.gearEl.classList.toggle('shift', t.shifting);

    const pct = Math.max(0, Math.min(1, t.rpm / (t.redlineRpm * 1.02)));
    const rounded = Math.round(pct * 400) / 400;
    if (rounded !== this.lastRpmPct) {
      this.rpmFill.style.width = `${(pct * 100).toFixed(1)}%`;
      this.lastRpmPct = rounded;
    }
    this.rpmFill.style.filter = t.limiter ? 'brightness(1.35)' : 'none';

    if (timer.lap !== this.lastLap) {
      this.lapCount.textContent = String(timer.lap);
      this.lastLap = timer.lap;
    }
    const cur = formatLapTime(timer.current);
    if (cur !== this.lastCurrent) {
      this.timeCurrent.textContent = cur;
      this.lastCurrent = cur;
    }
    const last = formatLapTime(timer.last);
    if (last !== this.lastLast) {
      this.timeLast.textContent = last;
      this.lastLast = last;
    }
    const best = formatLapTime(timer.best);
    if (best !== this.lastBest) {
      this.timeBest.textContent = best;
      this.lastBest = best;
    }

    this.indAbs.classList.toggle('active', t.abs);
    this.indTc.classList.toggle('active', t.tc);
    this.indEsc.classList.toggle('active', t.esc);
    this.indTrans.textContent = t.auto ? 'AUTO' : 'MANUAL';
    this.indTrans.classList.toggle('manual', !t.auto);

    if (t.camera !== this.lastCam) {
      this.indCam.textContent = t.camera.toUpperCase();
      this.lastCam = t.camera;
    }
    if (carLabel !== this.lastCar) {
      this.carName.textContent = carLabel;
      this.lastCar = carLabel;
    }
  }
}
