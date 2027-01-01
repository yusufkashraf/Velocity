import { formatLapTime } from '../systems/LapTimer';
import { formatDistance, formatRunTime, formatScore } from '../tracks/endlessModes';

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
  conditions?: string;
}

/** Endless run data shown in place of the lap panel. */
export interface HudEndless {
  modeName: string;
  distanceM: number;
  timeS: number;
  topSpeedKmh: number;
  crashes: number;
  resets: number;
  score: number;
  bestScore: number;
  bestDistanceM: number;
  crashFlash: number;
  crashText: string;
  newRecord: boolean;
}

/** DOM overlay HUD: speed, RPM, gear, lap / sector timing or endless run data, assists, camera mode. */
export class Hud {
  private speedEl = document.getElementById('speed-value')!;
  private gearEl = document.getElementById('gear-value')!;
  private rpmFill = document.getElementById('rpm-fill')!;
  private lapPanel = document.getElementById('lap-panel')!;
  private endlessPanel = document.getElementById('endless-panel')!;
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
  private conditionsEl = document.getElementById('hud-conditions')!;
  private lastConditions = '';

  // Endless panel elements
  private endName = document.getElementById('endless-name')!;
  private endScore = document.getElementById('endless-score')!;
  private endBest = document.getElementById('endless-best')!;
  private endDistance = document.getElementById('endless-distance')!;
  private endTime = document.getElementById('endless-time')!;
  private endTop = document.getElementById('endless-top')!;
  private endCrashes = document.getElementById('endless-crashes')!;
  private endResets = document.getElementById('endless-resets')!;
  private endBadge = document.getElementById('endless-badge')!;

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
  private lastEndlessActive: boolean | null = null;
  private lastEnd = { name: '', score: '', best: '', distance: '', time: '', top: '', crashes: '', resets: '', badge: '' };

  update(t: HudTelemetry, timer: HudTimer, labels: HudLabels, endless?: HudEndless | null): void {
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

    const endActive = !!endless;
    if (endActive !== this.lastEndlessActive) {
      this.lapPanel.classList.toggle('hidden', endActive);
      this.endlessPanel.classList.toggle('hidden', !endActive);
      this.lastEndlessActive = endActive;
    }
    if (endless) this.updateEndless(endless);
    else this.updateLap(timer);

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
    const cond = labels.conditions ?? '';
    if (cond !== this.lastConditions) {
      this.conditionsEl.textContent = cond;
      this.lastConditions = cond;
    }
  }

  private updateLap(timer: HudTimer): void {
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
  }

  private updateEndless(e: HudEndless): void {
    const name = e.modeName.toUpperCase();
    const score = formatScore(e.score);
    const best = formatScore(Math.max(e.bestScore, e.score));
    const distance = formatDistance(e.distanceM);
    const time = formatRunTime(e.timeS);
    const top = `${Math.round(e.topSpeedKmh)} km/h`;
    const crashes = String(e.crashes);
    const resets = String(e.resets);
    const flashing = e.crashFlash > 0;
    const badge = flashing ? e.crashText : e.newRecord && e.score > 0 ? 'NEW BEST RUN' : '';
    if (name !== this.lastEnd.name) {
      this.endName.textContent = name;
      this.lastEnd.name = name;
    }
    if (score !== this.lastEnd.score) {
      this.endScore.textContent = score;
      this.lastEnd.score = score;
    }
    if (best !== this.lastEnd.best) {
      this.endBest.textContent = best;
      this.lastEnd.best = best;
    }
    if (distance !== this.lastEnd.distance) {
      this.endDistance.textContent = distance;
      this.lastEnd.distance = distance;
    }
    if (time !== this.lastEnd.time) {
      this.endTime.textContent = time;
      this.lastEnd.time = time;
    }
    if (top !== this.lastEnd.top) {
      this.endTop.textContent = top;
      this.lastEnd.top = top;
    }
    if (crashes !== this.lastEnd.crashes) {
      this.endCrashes.textContent = crashes;
      this.lastEnd.crashes = crashes;
    }
    if (resets !== this.lastEnd.resets) {
      this.endResets.textContent = resets;
      this.lastEnd.resets = resets;
    }
    if (badge !== this.lastEnd.badge) {
      this.endBadge.textContent = badge;
      this.endBadge.classList.toggle('show', badge !== '');
      this.endBadge.classList.toggle('good', !flashing && badge !== '');
      this.lastEnd.badge = badge;
    }
  }
}
