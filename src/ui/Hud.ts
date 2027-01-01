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
  sector1?: number | null;
  sector2?: number | null;
  invalid?: boolean;
  invalidReason?: string;
}

export interface HudLabels {
  circuit: string;
  label: string;
}

/** DOM overlay HUD: speed, RPM, gear, lap / sector timing, assists, camera mode. */
export class Hud {
  private speedEl = document.getElementById('speed-value')!;
  private gearEl = document.getElementById('gear-value')!;
  private rpmFill = document.getElementById('rpm-fill')!;
  private lapCount = document.getElementById('lap-count')!;
  private timeCurrent = document.getElementById('time-current')!;
  private timeLast = document.getElementById('time-last')!;
  private timeBest = document.getElementById('time-best')!;
  private sectorEls = [
    document.getElementById('sector-1')!,
    document.getElementById('sector-2')!,
    document.getElementById('sector-3')!,
  ];
  private invalidEl = document.getElementById('lap-invalid')!;
  private circuitName = document.getElementById('circuit-name')!;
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
  private lastCircuit = '';
  private lastSectors = ['', '', ''];
  private lastInvalid = '';
  private lastLastValid = true;

  update(t: HudTelemetry, timer: HudTimer, labels: HudLabels): void {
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
    if (last !== this.lastLast || this.lastLastValid !== true) {
      this.timeLast.textContent = last;
      this.lastLast = last;
      this.lastLastValid = true;
    }
    const best = formatLapTime(timer.best);
    if (best !== this.lastBest) {
      this.timeBest.textContent = best;
      this.lastBest = best;
    }

    // Sector splits for the current lap
    const s1 = timer.sector1 ?? null;
    const s2 = timer.sector2 ?? null;
    const splits = [
      s1 !== null ? formatLapTime(s1) : '--:--.---',
      s1 !== null && s2 !== null ? formatLapTime(s2 - s1) : '--:--.---',
      s2 !== null ? formatLapTime(Math.max(0, timer.current - s2)) : '--:--.---',
    ];
    for (let i = 0; i < 3; i++) {
      if (splits[i] !== this.lastSectors[i]) {
        this.sectorEls[i].textContent = splits[i];
        this.lastSectors[i] = splits[i];
        this.sectorEls[i].classList.toggle('done', splits[i] !== '--:--.---');
      }
    }

    // Invalid lap flag
    const invText = timer.invalid ? `INVALID LAP · ${(timer.invalidReason ?? '').toUpperCase()}` : '';
    if (invText !== this.lastInvalid) {
      this.invalidEl.textContent = invText;
      this.invalidEl.classList.toggle('show', timer.invalid === true);
      this.lastInvalid = invText;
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
    if (labels.circuit !== this.lastCircuit) {
      this.circuitName.textContent = labels.circuit.toUpperCase();
      this.lastCircuit = labels.circuit;
    }
    if (labels.label !== this.lastCar) {
      this.carName.textContent = labels.label;
      this.lastCar = labels.label;
    }
  }
}
