import { formatLapTime } from '../systems/LapTimer';
import { formatDistance, formatRunTime, formatScore } from '../tracks/endlessModes';
import type { DamageTelemetry } from '../systems/Damage';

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
  /** Personal best sector times (S1, S2, S3) for colouring the split cells */
  sectorBest?: [number | null, number | null, number | null];
  /** Last valid lap minus the previous best (negative = faster) */
  lastDelta?: number | null;
  /** Live delta (s) against the reference lap (negative = ahead). Updated at 10 Hz. */
  liveDelta?: number | null;
  /** Reference for the live delta: saved best for circuit + car, or this session's best */
  deltaRef?: 'best' | 'session' | null;
  invalid?: boolean;
  invalidReason?: string;
}

export interface HudLabels {
  circuit: string;
  label: string;
  conditions?: string;
  /** Damage report: system losses and flat tyres shown in the HUD panel */
  damage?: DamageTelemetry;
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

/** Live race data shown in the race panel, start lights and banner. */
export interface HudRaceStanding {
  position: number;
  name: string;
  isPlayer: boolean;
  gap: string;
  finished: boolean;
  lap: number;
}

export interface HudRace {
  state: 'countdown' | 'racing' | 'finished';
  /** Label, e.g. "SINGLE RACE · NORMAL" or "QUALIFYING LAP" */
  name: string;
  laps: number;
  lap: number;
  position: number;
  total: number;
  /** Gap to the car ahead (seconds) and to the leader (seconds / laps) */
  gapAhead?: number;
  gapLeader?: number;
  lapsDown?: number;
  gapText?: string;
  raceTime: number;
  currentLap: number;
  lastLap: number | null;
  bestLap: number | null;
  penalties: number;
  penaltyFlash: string;
  penaltyFlashTime: number;
  lightsOn: number;
  goFlash: number;
  standings: HudRaceStanding[];
  qualifying: boolean;
  /** Live delta (s) against the reference lap (negative = ahead) */
  liveDelta?: number | null;
  deltaRef?: 'best' | 'session' | null;
}

/** DOM overlay HUD: speed, RPM, gear, lap / sector timing or endless run data, assists, camera mode. */
export class Hud {
  private speedEl = document.getElementById('speed-value')!;
  private gearEl = document.getElementById('gear-value')!;
  private rpmFill = document.getElementById('rpm-fill')!;
  private rpmBand = document.getElementById('rpm-band')!;
  private lastLaunchBand = false;
  private lapPanel = document.getElementById('lap-panel')!;
  private endlessPanel = document.getElementById('endless-panel')!;
  private lapCount = document.getElementById('lap-count')!;
  private timeCurrent = document.getElementById('time-current')!;
  private timeLast = document.getElementById('time-last')!;
  private timeBest = document.getElementById('time-best')!;
  private timeLastRow = document.getElementById('time-last-row')!;
  private lapDelta = document.getElementById('lap-delta')!;
  private lapDeltaLive = document.getElementById('lap-delta-live')!;
  private deltaRefEl = document.getElementById('delta-ref')!;
  private raceDeltaLive = document.getElementById('race-delta-live')!;
  private raceDeltaRefEl = document.getElementById('race-delta-ref')!;
  private lastLiveText = '';
  private lastLiveCls = '';
  private lastRaceLiveText = '';
  private lastRaceLiveCls = '';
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
  private dmgEl = document.getElementById('damage-report')!;
  private dmgOverall = document.getElementById('dmg-overall')!;
  private dmgRows = document.getElementById('dmg-rows')!;
  private lastDamageSig = '';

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
  private hudEl = document.getElementById('hud');
  private lastCockpit = false;
  private lastCar = '';
  private lastCircuit = '';
  private lastSectors = ['', '', ''];
  private lastInvalid = '';
  private lastLastValid = true;
  private lastEndlessActive: boolean | null = null;
  private lastEnd = { name: '', score: '', best: '', distance: '', time: '', top: '', crashes: '', resets: '', badge: '' };

  // Race panel elements
  private racePanel = document.getElementById('race-panel')!;
  private raceName = document.getElementById('race-name')!;
  private raceLapEl = document.getElementById('race-lap')!;
  private racePosEl = document.getElementById('race-pos')!;
  private raceTotalEl = document.getElementById('race-total')!;
  private raceTimeEl = document.getElementById('race-time')!;
  private raceGapEl = document.getElementById('race-gap')!;
  private raceCurEl = document.getElementById('race-cur')!;
  private raceLastEl = document.getElementById('race-last')!;
  private raceBestEl = document.getElementById('race-best')!;
  private racePenaltyEl = document.getElementById('race-penalty')!;
  private raceStandingsEl = document.getElementById('race-standings')!;
  private startLightsEl = document.getElementById('start-lights')!;
  private lightDots = Array.from(document.querySelectorAll<HTMLElement>('#start-lights .lights-pod i'));
  private bannerEl = document.getElementById('race-banner')!;
  private lastRaceActive: boolean | null = null;
  private lastRace = { name: '', lap: '', pos: '', total: '', time: '', gap: '', cur: '', last: '', best: '', pen: '', standings: '', lights: '', on: 0, banner: '', bannerCls: '' };
  private lastSectorCls = ['', '', ''];
  private lastDeltaText = '';
  private lastDeltaCls = '';

  update(t: HudTelemetry, timer: HudTimer, labels: HudLabels, endless?: HudEndless | null, race?: HudRace | null): void {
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
    // Launch rev band: highlighted while the race waits for the lights to go out
    const launchBand = !!race && race.state === 'countdown';
    if (launchBand !== this.lastLaunchBand) {
      this.rpmBand.classList.toggle('launch', launchBand);
      this.lastLaunchBand = launchBand;
    }

    const endActive = !!endless;
    const raceActive = !!race;
    if (endActive !== this.lastEndlessActive || raceActive !== this.lastRaceActive) {
      this.lapPanel.classList.toggle('hidden', endActive || raceActive);
      this.endlessPanel.classList.toggle('hidden', !endActive);
      this.racePanel.classList.toggle('hidden', !raceActive);
      this.lastEndlessActive = endActive;
      this.lastRaceActive = raceActive;
    }
    if (endless) this.updateEndless(endless);
    else if (!race) this.updateLap(timer);
    if (race) this.updateRace(race);
    else this.hideRace();

    this.indAbs.classList.toggle('active', t.abs);
    this.indTc.classList.toggle('active', t.tc);
    this.indEsc.classList.toggle('active', t.esc);
    this.indTrans.textContent = t.auto ? 'AUTO' : 'MANUAL';
    this.indTrans.classList.toggle('manual', !t.auto);

    if (t.camera !== this.lastCam) {
      this.indCam.textContent = t.camera.toUpperCase();
      this.lastCam = t.camera;
    }
    // Cockpit camera: shrink the lap panel and the speed cluster and pin them to the screen
    // edges so the dash, switch panel, telltales and centre data screen stay visible.
    const cockpitCam = t.camera === 'Cockpit';
    if (cockpitCam !== this.lastCockpit) {
      this.hudEl?.classList.toggle('hud-cockpit', cockpitCam);
      this.lastCockpit = cockpitCam;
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
    if (labels.damage) this.updateDamageReport(labels.damage);
    else this.hideDamageReport();
  }

  /** Damage report panel: engine power loss, steering pull, drag, flat tyres, glass and parts. */
  private updateDamageReport(d: DamageTelemetry): void {
    const flatNames = ['FL', 'FR', 'RL', 'RR'].filter((_, i) => d.flat[i]);
    const brokenGlass: string[] = [];
    if (d.glassBroken.windscreen) brokenGlass.push('windscreen');
    if (d.glassBroken.sideL || d.glassBroken.sideR) brokenGlass.push('side glass');
    const rows: Array<[string, string, string]> = [];
    if (d.powerLossPct > 0) rows.push(['ENGINE', `-${d.powerLossPct}% power`, d.powerLossPct >= 25 ? 'bad' : 'warn']);
    if (d.steerPct > 0) rows.push(['STEERING', `pull ${Math.abs(d.steerPullDeg).toFixed(1)}° ${d.steerPullDeg < 0 ? 'L' : 'R'}`, d.steerPct >= 50 ? 'bad' : 'warn']);
    if (d.dragPct > 0) rows.push(['BODY', `+${d.dragPct}% drag`, d.dragPct >= 25 ? 'bad' : 'warn']);
    if (flatNames.length) rows.push(['TYRES', `flat ${flatNames.join(' ')}`, 'bad']);
    if (brokenGlass.length) rows.push(['GLASS', brokenGlass.join(' · '), 'warn']);
    if (d.detached.length) rows.push(['PARTS', d.detached.join(' '), 'warn']);
    const sig = `${d.damagePct}#${rows.map((r) => r.join('|')).join(';')}`;
    if (sig === this.lastDamageSig) return;
    this.lastDamageSig = sig;
    if (rows.length === 0) {
      this.dmgEl.classList.add('hidden');
      this.dmgRows.innerHTML = '';
      this.dmgOverall.textContent = '0%';
      return;
    }
    this.dmgEl.classList.remove('hidden');
    this.dmgOverall.textContent = `${d.damagePct}%`;
    this.dmgRows.innerHTML = rows.map(([k, v, c]) => `<div class="dmg-row ${c}"><span>${k}</span><b>${v}</b></div>`).join('');
  }

  private hideDamageReport(): void {
    if (this.lastDamageSig === 'hidden') return;
    this.lastDamageSig = 'hidden';
    this.dmgEl.classList.add('hidden');
    this.dmgRows.innerHTML = '';
    this.dmgOverall.textContent = '0%';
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
    const secBest = timer.sectorBest ?? [null, null, null];
    const splitVals: Array<number | null> = [
      s1,
      s1 !== null && s2 !== null ? s2 - s1 : null,
      s2 !== null ? Math.max(0, timer.current - s2) : null,
    ];
    for (let i = 0; i < 3; i++) {
      const done = splits[i] !== '--:--.---';
      // Colour finished sectors against the personal best for that sector; S3 only once the lap ends
      const ref = secBest[i];
      const isCompleteSector = i < 2 ? done : false;
      let cls = done ? 'done' : '';
      if (isCompleteSector && splitVals[i] !== null && ref !== null) {
        cls += splitVals[i]! <= ref + 0.0005 ? ' better' : ' slower';
      }
      if (splits[i] !== this.lastSectors[i] || cls !== this.lastSectorCls[i]) {
        this.sectorEls[i].textContent = splits[i];
        this.lastSectors[i] = splits[i];
        this.sectorEls[i].className = cls;
        this.lastSectorCls[i] = cls;
      }
    }

    // Last-lap delta against the previous best (green when faster, amber when slower)
    const d = timer.lastDelta ?? null;
    const deltaText = d === null ? '' : `${d <= 0 ? '−' : '+'}${Math.abs(d).toFixed(3)}`;
    const deltaCls = d === null ? '' : d <= 0 ? 'better' : 'slower';
    if (deltaText !== this.lastDeltaText || deltaCls !== this.lastDeltaCls) {
      this.lapDelta.textContent = deltaText;
      this.lapDelta.className = 'lap-delta mono ' + deltaCls;
      this.timeLastRow.classList.toggle('faster', deltaCls === 'better');
      this.timeLastRow.classList.toggle('slower', deltaCls === 'slower');
      this.lastDeltaText = deltaText;
      this.lastDeltaCls = deltaCls;
    }

    // Live delta against best lap (green = ahead, red = behind), 10 Hz
    this.updateLiveDelta(this.lapDeltaLive, this.deltaRefEl, timer.liveDelta ?? null, timer.deltaRef ?? null, false);

    // Invalid lap flag
    const invText = timer.invalid ? `INVALID LAP · ${(timer.invalidReason ?? '').toUpperCase()}` : '';
    if (invText !== this.lastInvalid) {
      this.invalidEl.textContent = invText;
      this.invalidEl.classList.toggle('show', timer.invalid === true);
      this.lastInvalid = invText;
    }
  }

  /** Signed live delta text: "+1.23" behind (red) / "−0.45" ahead (green), or a dash when there is no reference. */
  private updateLiveDelta(el: HTMLElement, refEl: HTMLElement, delta: number | null, ref: 'best' | 'session' | null, race: boolean): void {
    const active = delta !== null && ref !== null;
    const text = active ? `${delta <= 0 ? '−' : '+'}${Math.abs(delta).toFixed(2)}` : '—';
    const cls = active ? (delta <= 0 ? 'ahead' : 'behind') : '';
    const lastText = race ? this.lastRaceLiveText : this.lastLiveText;
    const lastCls = race ? this.lastRaceLiveCls : this.lastLiveCls;
    if (text !== lastText || cls !== lastCls) {
      el.textContent = text;
      el.className = 't-value mono delta-live ' + cls;
      el.style.color = active ? (delta <= 0 ? '#3dff7a' : '#ff5a5a') : '';
      refEl.textContent = ref === 'best' ? 'BEST' : ref === 'session' ? 'SESSION' : '';
      if (race) {
        this.lastRaceLiveText = text;
        this.lastRaceLiveCls = cls;
      } else {
        this.lastLiveText = text;
        this.lastLiveCls = cls;
      }
    }
  }

  /** Race panel, standings, start lights and banner. */
  private updateRace(r: HudRace): void {
    const L = this.lastRace;
    if (r.name !== L.name) {
      this.raceName.textContent = r.name;
      L.name = r.name;
    }
    const lap = `${r.lap}/${r.laps}`;
    if (lap !== L.lap) {
      this.raceLapEl.textContent = lap;
      L.lap = lap;
    }
    const pos = String(r.position);
    if (pos !== L.pos) {
      this.racePosEl.textContent = pos;
      L.pos = pos;
    }
    const total = String(r.total);
    if (total !== L.total) {
      this.raceTotalEl.textContent = total;
      L.total = total;
    }
    const time = formatLapTime(r.raceTime);
    if (time !== L.time) {
      this.raceTimeEl.textContent = time;
      L.time = time;
    }
    const gap = r.gapText ? `${r.position === 1 ? 'LEADER' : r.gapText}${r.position === 1 && typeof r.gapLeader === 'number' && r.gapLeader > 0 ? '' : ''}` : '—';
    if (gap !== L.gap) {
      this.raceGapEl.textContent = gap;
      L.gap = gap;
    }
    const cur = formatLapTime(r.currentLap);
    if (cur !== L.cur) {
      this.raceCurEl.textContent = cur;
      L.cur = cur;
    }
    const last = formatLapTime(r.lastLap);
    if (last !== L.last) {
      this.raceLastEl.textContent = last;
      L.last = last;
    }
    const best = formatLapTime(r.bestLap);
    if (best !== L.best) {
      this.raceBestEl.textContent = best;
      L.best = best;
    }
    this.updateLiveDelta(this.raceDeltaLive, this.raceDeltaRefEl, r.liveDelta ?? null, r.deltaRef ?? null, true);
    const pen = r.penalties > 0 ? `TRACK LIMITS · ${r.penalties} × +1 s` : '';
    if (pen !== L.pen) {
      this.racePenaltyEl.textContent = pen;
      this.racePenaltyEl.classList.toggle('show', r.penalties > 0);
      L.pen = pen;
    }
    // Standings: rebuild the HTML only when a row actually changed
    let sig = '';
    for (const s of r.standings) sig += `${s.position}|${s.name}|${s.gap}|${s.finished ? 1 : 0}|${s.isPlayer ? 1 : 0};`;
    if (sig !== L.standings) {
      let html = '';
      for (const s of r.standings) {
        html += `<div class="standing-row${s.isPlayer ? ' me' : ''}${s.finished ? ' done' : ''}"><b>${s.position}</b><span>${s.name}</span><span class="gap">${s.gap}</span></div>`;
      }
      this.raceStandingsEl.innerHTML = html;
      L.standings = sig;
    }
    // Start lights: shown during the countdown and while the GO flash is up
    const lightsVisible = r.state === 'countdown' || r.goFlash > 0;
    const lightsKey = lightsVisible ? String(r.lightsOn) : 'off';
    if (lightsKey !== L.lights) {
      this.startLightsEl.classList.toggle('hidden', !lightsVisible);
      this.lightDots.forEach((d, i) => d.classList.toggle('on', lightsVisible && i < r.lightsOn));
      L.lights = lightsKey;
    }
    // Banner: GO! > penalty > final lap > qualifying prompt
    let banner = '';
    let cls = '';
    if (r.goFlash > 0) {
      banner = 'GO!';
      cls = 'go';
    } else if (r.penaltyFlashTime > 0 && r.penaltyFlash) {
      banner = r.penaltyFlash;
      cls = 'warn';
    } else if (r.state === 'countdown') {
      banner = r.qualifying ? 'QUALIFYING LAP · GET READY' : 'GET READY';
      cls = '';
    } else if (r.state === 'racing' && !r.qualifying && r.laps > 1 && r.lap === r.laps - 1) {
      banner = 'FINAL LAP';
      cls = '';
    }
    const bKey = banner + '|' + cls;
    if (bKey !== L.banner) {
      this.bannerEl.textContent = banner;
      this.bannerEl.className = 'race-banner' + (banner ? ' show' : '') + (cls ? ' ' + cls : '');
      L.banner = bKey;
    }
  }

  private hideRace(): void {
    const L = this.lastRace;
    if (L.lights !== 'off') {
      this.startLightsEl.classList.add('hidden');
      this.lightDots.forEach((d) => d.classList.remove('on'));
      L.lights = 'off';
    }
    if (L.banner !== '') {
      this.bannerEl.className = 'race-banner';
      this.bannerEl.textContent = '';
      L.banner = '';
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
