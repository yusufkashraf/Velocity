import * as THREE from 'three';
import { Input } from '../engine/Input';
import { FixedLoop } from '../engine/FixedLoop';
import { DriveSession, FIXED_DT, CAMERA_NAMES } from './DriveSession';
import { GarageScene, GARAGE_CAMERAS } from '../garage/GarageScene';
import {
  GarageStore,
  type CarCustomization,
  type ControlsSettings,
  type CameraSettings,
  type AccessibilitySettings,
  type BenchmarkResult,
  type GraphicsPreset,
} from '../garage/GarageStore';
import { getCarSpecs } from '../garage/performance';
import { GarageUI, type GarageUIHandlers } from '../ui/GarageUI';
import { GRAPHICS_DEFS, graphicsDef, isGraphicsPreset } from '../systems/Graphics';
import { Hud } from '../ui/Hud';
import { MenuUI, type MenuScreen, type MenuValues } from '../ui/MenuUI';
import { Minimap } from '../ui/Minimap';
import { TelemetryOverlay } from '../ui/TelemetryOverlay';
import {
  DEFAULT_CONTROLS,
  DEFAULT_CAMERA,
  DEFAULT_ACCESSIBILITY,
} from '../garage/GarageStore';
import { getCarConfig } from '../vehicles/cars';
import type { CarModelOptions } from '../vehicles/CarModel';
import type { CarSetup, RimStyle } from '../vehicles/CarConfig';
import { CIRCUITS, getCircuitDef } from '../tracks/circuits';
import { ENDLESS_MODES, getEndlessDef, isEndlessId } from '../tracks/endlessModes';
import { isWeatherId, type WeatherId } from '../systems/Weather';
import { formatClock } from '../systems/TimeOfDay';
import { formatLapTime } from '../systems/LapTimer';
import { Autopilot } from '../dev/autopilot';
import {
  raceModeDef,
  loadChampionship,
  saveChampionship,
  newChampionship,
  awardPoints,
  defaultGrid,
  AI_DRIVERS,
  PLAYER_ID,
  PLAYER_NAME,
  RACE_MODE_ORDER,
  type ChampionshipState,
  type RaceModeId,
} from '../systems/RaceSession';
import { DIFFICULTY_ORDER, type DifficultyId } from '../systems/AiDriver';

export { isEndlessId };

/** Options for the built-in profiling scene (Phase 14). */
export interface ProfileOptions {
  circuit?: string;
  preset?: GraphicsPreset;
  /** 1 = solo, 2 = two-car race (player + 1 AI), 6 = six-car race */
  cars?: number;
  frames?: number;
  warmup?: number;
  weather?: WeatherId;
  time?: number;
  camera?: number;
  seed?: number;
}

/**
 * Application orchestrator: owns the renderer, input, loop, HUD and the two scenes
 * (the drive session: circuits or endless modes, and the garage), and switches between them.
 */
export class Game {
  private renderer!: THREE.WebGLRenderer;
  private input!: Input;
  private drive!: DriveSession;
  private garage!: GarageScene;
  private store!: GarageStore;
  private garageUI!: GarageUI;
  private hud!: Hud;
  private minimap: Minimap | null = null;
  private telemetryOverlay: TelemetryOverlay | null = null;
  private telemetryMs = 0;
  private benchRunning = false;
  private benchFrame = 0;
  private mapPanel: HTMLElement | null = null;
  private mapMs = 0;
  private hudMs = 0;
  private resultsIdx = 0;
  private loop!: FixedLoop;
  private garageRoot!: HTMLElement;
  private hudRoot!: HTMLElement;
  private resultsEl!: HTMLElement;
  mode: 'menu' | 'drive' | 'garage' | 'paused' = 'menu';
  private menuUI!: MenuUI;
  private menuRoot!: HTMLElement;
  private pauseRoot!: HTMLElement;
  private loadingEl!: HTMLElement;
  private loadingText!: HTMLElement;
  /** True while a loading screen is up between the menu and the track */
  private busy = false;
  /** Loading screen hold time (ms); 0 in automated tests */
  loadDelayMs = 420;
  // ---- Race state (results screen, championship) ----
  private resultsShown = false;
  private champ: ChampionshipState = newChampionship();
  private champAwarded = false;
  private qualifyingDone = false;

  private dragging = false;
  private lastPointerX = 0;
  private lastDevice = '';
  private readonly onResize = () => this.resize();
  // ---- Phase 14: profiling mode and boot / load metrics ----
  private readonly bootT0 = performance.now();
  private bootMarks: Array<{ name: string; t: number }> = [];
  private profFrameT0 = 0;
  private profOverlayTimer = 0;
  private lastDriveLoadMs = 0;
  private lastSceneBuildMs = 0;
  private launchT0 = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {}

  private bootMark(name: string): void {
    this.bootMarks.push({ name, t: +(performance.now() - this.bootT0).toFixed(1) });
  }

  async init(): Promise<void> {
    this.bootMark('init start');
    this.bootMark('rapier');

    // ---- Renderer ----
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.input = new Input(window);
    this.hud = new Hud();
    const mapCanvas = document.getElementById('minimap') as HTMLCanvasElement | null;
    const teleCanvas = document.getElementById('telemetry-canvas') as HTMLCanvasElement | null;
    if (teleCanvas) this.telemetryOverlay = new TelemetryOverlay(teleCanvas);
    if (mapCanvas) this.minimap = new Minimap(mapCanvas);
    this.mapPanel = document.getElementById('map-panel');
    this.bootMark('renderer + input');
    this.store = new GarageStore();
    this.garageRoot = document.getElementById('garage')!;
    this.hudRoot = document.getElementById('hud')!;
    this.resultsEl = document.getElementById('race-results')!;
    this.resultsEl.addEventListener('click', this.onResultsClick);

    // ---- Drive session with the saved car, paint and setup ----
    const cfg = getCarConfig(this.store.state.selectedCarId);
    const custom = this.store.get(cfg.id);
    this.drive = new DriveSession(this.renderer);
    this.drive.init(cfg, this.modelOptions(custom), custom.setup, this.store.state.circuitId);
    this.drive.setWeather(this.store.state.weather, true);
    this.drive.setTime(this.store.state.timeOfDay, this.store.state.timeCycle);
    this.drive.setAudioSettings(this.store.state.audioVolume, this.store.state.audioMuted);
    this.applyGraphics();
    this.applyFeelSettings();
    this.bootMark('drive scene');
    // Restore the saved endless mode (the init above always starts on the saved circuit)
    if (this.store.state.playMode === 'endless') {
      this.drive.setEndless(this.store.state.endlessModeId);
    }

    this.menuRoot = document.getElementById('menu-root')!;
    this.pauseRoot = document.getElementById('pause-root')!;
    this.loadingEl = document.getElementById('loading')!;
    this.loadingText = document.getElementById('loading-text')!;
    this.menuUI = new MenuUI(this.menuRoot, this.pauseRoot, {
      action: (a, v) => this.onMenuAction(a, v),
      set: (k, v) => this.onMenuSet(k, v),
    });
    document.body.dataset.device = 'keyboard';

    // Pointer drag rotates the turntable
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);

    window.addEventListener('resize', this.onResize);
    window.addEventListener('keydown', this.onAudioGesture);
    window.addEventListener('pointerdown', this.onAudioGesture);
    this.resize();

    this.loop = new FixedLoop(
      FIXED_DT,
      (dt) => this.fixedUpdate(dt),
      (alpha, frameDt) => this.render(alpha, frameDt),
      10,
      () => {
        const p = this.drive?.prof;
        if (p?.enabled) {
          p.beginFrame();
          this.profFrameT0 = performance.now();
        }
      },
      (frameDt) => {
        const p = this.drive?.prof;
        if (p?.enabled) {
          p.add('frame.total', performance.now() - this.profFrameT0);
          p.endFrame();
          this.updateProfileOverlay(frameDt);
        }
      },
    );
    this.toMenu();
    this.bootMark('menu ready');
  }

  start(): void {
    this.loop.start();
  }

  dispose(): void {
    this.loop?.stop();
    window.removeEventListener('resize', this.onResize);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('keydown', this.onAudioGesture);
    window.removeEventListener('pointerdown', this.onAudioGesture);
    this.resultsEl?.removeEventListener('click', this.onResultsClick);
    window.clearTimeout(this.loadTimer);
    this.menuUI?.dispose?.();
    this.input?.dispose();
    this.garageUI?.dispose?.();
    this.drive?.dispose();
    this.garage?.dispose();
    this.renderer?.dispose();
  }

  // ---------------------------------------------------------------------------------------------
  // Mode switching
  // ---------------------------------------------------------------------------------------------


  /** Build the garage scene and panel on first use (not needed for the menu or a race). */
  private ensureGarage(): void {
    if (this.garage) return;
    this.garage = new GarageScene(this.renderer);
    const handlers: GarageUIHandlers = {
      selectCar: (id) => this.selectCar(id),
      setPaint: (c) => this.setPaint(c),
      setWheelStyle: (s) => this.setWheelStyle(s),
      setWheelColor: (c) => this.setWheelColor(c),
      setSetup: (p) => this.setSetup(p),
      resetSetup: () => this.resetSetup(),
      setCamera: (i) => this.setGarageCamera(i),
      setAutoRotate: (on) => this.setGarageAutoRotate(on),
      selectCircuit: (id) => this.selectCircuit(id),
      selectEndless: (id) => this.selectEndless(id),
      setWeather: (id) => this.setWeather(id),
      setTimeOfDay: (h) => this.setTimeOfDay(h),
      setTimeCycle: (on) => this.setTimeCycle(on),
      setGraphics: (id) => this.setGraphics(id),
      setAudioVolume: (v) => this.setAudioVolume(v),
      setAudioMuted: (m) => this.setAudioMuted(m),
      setRaceMode: (id) => this.setRaceMode(id),
      setDifficulty: (id) => this.setDifficulty(id),
      setQualifying: (on) => this.setQualifying(on),
      resetChampionship: () => this.resetChampionship(),
      drive: () => this.closeGarage(),
      toMenu: () => this.garageToMenu(),
    };
    this.garageUI = new GarageUI(this.garageRoot, this.store, handlers);
    this.garage.resize(this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight));
    this.garage.setCar(getCarConfig(this.store.state.selectedCarId), this.modelOptions(this.store.get(this.store.state.selectedCarId)));
    this.garage.setCameraPreset(this.store.state.cameraAngle);
    this.garage.setAutoRotate(this.store.state.autoRotate);
    this.garageUI?.refresh();
  }

  /** Open the garage from the menu or from the drive view. */
  openGarage(): void {
    if (this.mode === 'garage' || this.busy) return;
    this.ensureGarage();
    this.drive.setAudioActive(false);
    // Sync the live car setup (e.g. gearbox mode toggled with M while driving) into the saved state
    if (this.mode === 'drive' || this.mode === 'paused') {
      const tel = this.drive.getTelemetry();
      const live = this.store.get(tel.carId);
      live.setup = { ...tel.setup };
      this.store.save();
    }

    this.mode = 'garage';
    this.menuUI.hideMenu();
    this.menuUI.hidePause();
    this.hideResults();
    this.garageRoot.classList.remove('hidden');
    this.hudRoot.classList.add('hud-hidden');
    document.body.classList.remove('in-menu');
    const cfg = getCarConfig(this.store.state.selectedCarId);
    const custom = this.store.get(cfg.id);
    this.garage.setCar(cfg, this.modelOptions(custom));
    this.garage.setCameraPreset(this.store.state.cameraAngle);
    this.garage.setAutoRotate(this.store.state.autoRotate);
    this.garageUI?.refresh();
    this.input.clearPresses();
  }

  /** Leave the garage and start driving what the saved settings ask for. */
  closeGarage(): void {
    if (this.mode !== 'garage' && this.mode !== 'menu' && this.mode !== 'paused') return;
    this.mode = 'drive';
    this.drive.setAudioActive(true);
    this.garageRoot.classList.add('hidden');
    this.menuUI.hideMenu();
    this.menuUI.hidePause();
    document.body.classList.remove('in-menu');
    this.hudRoot.classList.remove('hud-hidden');
    this.input.clearPresses();
    this.loadDriveScene();
  }

  /** Sync the live scene with the saved car, circuit / endless mode, weather and time, then start. */
  private loadDriveScene(): void {
    const s = this.store.state;
    const cfg = getCarConfig(s.selectedCarId);
    const custom = this.store.get(cfg.id);
    if (s.playMode === 'endless') {
      this.drive.clearRace();
      this.drive.setEndless(s.endlessModeId);
      this.drive.setWeather(s.weather, true);
      this.drive.setTime(s.timeOfDay, s.timeCycle);
      this.drive.setCar(cfg, this.modelOptions(custom), custom.setup, true);
      this.drive.cameraMode = 0;
    } else {
      const tLoad = performance.now();
      this.drive.setCircuit(s.circuitId);
      this.drive.setWeather(s.weather, true);
      this.drive.setTime(s.timeOfDay, s.timeCycle);
      this.drive.setCar(cfg, this.modelOptions(custom), custom.setup, true);
      this.drive.cameraMode = 0;
      this.lastSceneBuildMs = +(performance.now() - tLoad).toFixed(1);
      this.startDrive();
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Menu, pause and loading flow
  // ---------------------------------------------------------------------------------------------

  /** Back to the main menu (from pause, garage or results). */
  toMenu(): void {
    this.hideResults();
    this.hideLoading();
    this.busy = false;
    this.mode = 'menu';
    this.drive.setAudioActive(false);
    this.enterMenuUi();
    this.input?.clearPresses();
    this.menuUI?.showMain();
    if (this.menuUI) this.refreshMenu(true);
  }

  private enterMenuUi(): void {
    this.hudRoot?.classList.add('hud-hidden');
    this.garageRoot?.classList.add('hidden');
    document.body.classList.add('in-menu');
  }

  /** Freeze the drive session and show the pause menu. */
  pause(): void {
    if (this.mode !== 'drive' || this.resultsShown || this.busy) return;
    this.mode = 'paused';
    this.drive.setAudioActive(false);
    this.input.clearPresses();
    this.menuUI.setValues(this.menuValues());
    this.menuUI.showPause();
  }

  /** Resume from the pause menu. */
  resume(): void {
    if (this.mode !== 'paused') return;
    this.mode = 'drive';
    this.menuUI.hidePause();
    this.drive.setAudioActive(true);
    this.input.clearPresses();
  }

  /** Restart the current session from the grid (pause menu). */
  private restartSession(): void {
    if (this.mode !== 'paused') return;
    this.mode = 'drive';
    this.menuUI.hidePause();
    this.hideResults();
    this.drive.setAudioActive(true);
    this.input.clearPresses();
    this.loadDriveScene();
  }

  private showLoading(text: string): void {
    if (!this.loadingEl) return;
    if (this.loadingText) this.loadingText.textContent = text;
    this.loadingEl.classList.remove('hidden');
    this.loadingEl.classList.remove('done');
  }

  private hideLoading(): void {
    this.loadingEl?.classList.add('hidden');
    this.loadingEl?.classList.add('done');
  }

  private loadTimer = 0;

  /** Start the saved session with a short loading screen (from the main menu). */
  private launchDrive(): void {
    if (this.busy) return;
    this.busy = true;
    this.launchT0 = performance.now();
    const s = this.store.state;
    const what =
      s.playMode === 'endless'
        ? getEndlessDef(s.endlessModeId).name
        : `${getCircuitDef(s.circuitId).name} · ${raceModeDef(s.raceMode).label}`;
    this.showLoading(`Loading ${what}…`);
    this.input.clearPresses();
    const go = () => {
      this.loadTimer = 0;
      if (!this.busy) return;
      this.busy = false;
      this.hideLoading();
      this.mode = 'drive';
      this.menuUI.hideMenu();
      this.menuUI.hidePause();
      this.hideResults();
      document.body.classList.remove('in-menu');
      this.garageRoot.classList.add('hidden');
      this.hudRoot.classList.remove('hud-hidden');
      this.drive.setAudioActive(true);
      this.input.clearPresses();
      this.loadDriveScene();
      this.lastDriveLoadMs = +(performance.now() - this.launchT0).toFixed(1);
    };
    if (this.loadDelayMs <= 0) go();
    else this.loadTimer = window.setTimeout(go, this.loadDelayMs);
  }

  /** Main-menu "QUICK RACE": single race on the selected circuit. */
  startQuickRace(): void {
    const s = this.store.state;
    s.playMode = 'circuit';
    s.raceMode = 'single';
    this.store.save();
    if (this.mode === 'drive' || this.mode === 'paused') {
      this.mode = 'drive';
      this.menuUI.hidePause();
      this.hudRoot.classList.remove('hud-hidden');
      this.loadDriveScene();
      return;
    }
    this.launchDrive();
  }

  /** Main-menu "CHAMPIONSHIP": resume or start the saved season. */
  startChampionship(): void {
    const s = this.store.state;
    s.playMode = 'circuit';
    s.raceMode = 'championship';
    const c = loadChampionship();
    if (c.done) saveChampionship(newChampionship());
    this.store.save();
    if (this.mode === 'drive' || this.mode === 'paused') {
      this.mode = 'drive';
      this.menuUI.hidePause();
      this.hudRoot.classList.remove('hud-hidden');
      this.loadDriveScene();
      return;
    }
    this.launchDrive();
  }

  /** Main-menu "FREE PRACTICE" on the selected circuit. */
  startPractice(): void {
    const s = this.store.state;
    s.playMode = 'circuit';
    s.raceMode = 'free';
    this.store.save();
    this.launchDrive();
  }

  /** Start an endless mode from the menu. */
  startEndless(id: string): void {
    if (!isEndlessId(id)) return;
    const s = this.store.state;
    s.playMode = 'endless';
    s.endlessModeId = getEndlessDef(id).id;
    this.store.save();
    this.drive.setEndless(s.endlessModeId);
    this.launchDrive();
  }

  /** Values shown in the menu, pause menu, settings and about screens. */
  private menuValues(): MenuValues {
    const s = this.store.state;
    const cfg = getCarConfig(s.selectedCarId);
    const champ = loadChampionship();
    const champMode = raceModeDef('championship');
    let bestLap: number | null = null;
    try {
      const raw = localStorage.getItem(`velocity.best.${s.circuitId}`);
      if (raw) {
        const v = Number(raw);
        if (isFinite(v) && v > 0) bestLap = v;
      }
    } catch {
      bestLap = null;
    }
    let sessionLine = `${cfg.name} · ${getCircuitDef(s.circuitId).name}`;
    if (this.drive) {
      const t = this.drive.getTelemetry();
      if (t.race) {
        sessionLine = `${raceModeDef(t.race.mode).label} · ${t.circuitName} · lap ${t.race.lap}/${t.race.laps} · P${t.race.position}`;
      } else if (t.endless) {
        sessionLine = `${t.endless.modeName} · score ${t.endless.score} · ${Math.round(t.endless.distanceM)} m`;
      } else {
        sessionLine = `Free practice · ${t.carName} · ${t.circuitName}`;
      }
      // Damage report summary in the pause / menu line (readable loss: engine, steering, drag, tyres)
      const d = t.damage;
      if (d.damagePct > 0 || d.flatCount > 0 || d.detached.length > 0) {
        const bits: string[] = [];
        if (d.damagePct > 0) bits.push(`DMG ${d.damagePct}%`);
        if (d.powerLossPct > 0) bits.push(`ENGINE -${d.powerLossPct}% power`);
        if (d.steerPct > 0) bits.push(`STEER pull ${Math.abs(d.steerPullDeg).toFixed(1)}° ${d.steerPullDeg < 0 ? 'L' : 'R'}`);
        if (d.dragPct > 0) bits.push(`DRAG +${d.dragPct}%`);
        const flats = ['FL', 'FR', 'RL', 'RR'].filter((_, i) => d.flat[i]);
        if (flats.length) bits.push(`FLAT ${flats.join(' ')}`);
        if (d.detached.length) bits.push(`LOST ${d.detached.join(' ').toUpperCase()}`);
        sessionLine += ` · ${bits.join(' · ')}`;
      }
    }
    return {
      carId: cfg.id,
      carName: cfg.name,
      circuitId: s.circuitId,
      circuitName: getCircuitDef(s.circuitId).name,
      bestLap,
      difficulty: s.difficulty,
      qualifying: s.qualifying,
      graphics: s.graphics,
      weather: s.weather,
      timeOfDay: s.timeOfDay,
      timeCycle: s.timeCycle,
      audioVolume: s.audioVolume,
      audioMuted: s.audioMuted,
      steerProfile: s.controls.steerProfile,
      steerDeadZone: s.controls.steerDeadZone,
      steerSensitivity: s.controls.steerSensitivity,
      keyboardSensitivity: s.controls.keyboardSensitivity,
      keyboardSmoothing: s.controls.keyboardSmoothing,
      vibration: s.controls.vibration,
      cameraStiffness: s.camera.stiffness,
      cameraDistance: s.camera.distance,
      cameraShake: s.camera.shake,
      dynamicFov: s.accessibility.dynamicFov,
      cameraPull: s.accessibility.cameraPull,
      minimap: s.accessibility.minimap,
      hints: s.accessibility.hints,
      hudScale: s.accessibility.hudScale,
      highContrast: s.accessibility.highContrast,
      reduceMotion: s.accessibility.reduceMotion,
      mirrors: s.accessibility.mirrorQuality,
      ambientLife: s.accessibility.ambientLife,
      colourLook: s.colourLook,
      motionBlur: s.motionBlur,
      ghost: s.accessibility.ghost,
      telemetry: s.accessibility.telemetry,
      resolutionScale: s.resolutionScale,
      autoQuality: s.benchmark
        ? `Average ${s.benchmark.avgMs.toFixed(1)} ms (${Math.round(s.benchmark.fps)} fps) · 1% low ${s.benchmark.low1Ms.toFixed(1)} ms → ${graphicsDef(s.benchmark.preset).label} preset, ${Math.round(s.benchmark.scale * 100)}% resolution`
        : 'Not run yet',
      champRound: champ.round,
      champRounds: champMode.rounds,
      champPoints: champ.points[PLAYER_ID] ?? 0,
      champDone: champ.done,
      device: this.input.device,
      padConnected: this.input.padConnected,
      padId: this.input.padId,
      sessionLine,
    };
  }

  /** Refresh the open menu / pause screen with fresh values (no re-render unless asked). */
  private refreshMenu(rerender = false): void {
    if (!this.menuUI) return;
    if (!this.menuUI.menuOpen && !this.menuUI.pauseOpen) return;
    this.menuUI.setValues(this.menuValues());
    if (rerender) this.menuUI.rerender();
    else this.menuUI.sync();
  }

  private onMenuAction(action: string, val?: string): void {
    if (action.startsWith('screen:')) {
      this.menuUI.showScreen(action.slice(7) as MenuScreen);
      return;
    }
    switch (action) {
      case 'quick':
        this.startQuickRace();
        break;
      case 'championship':
        this.startChampionship();
        break;
      case 'practice':
        this.startPractice();
        break;
      case 'endless':
        if (val) this.startEndless(val);
        break;
      case 'garage':
        this.openGarage();
        break;
      case 'back':
        this.menuBack();
        break;
      case 'pick-circuit':
        if (val) {
          this.selectCircuit(val);
          this.menuUI.setValues(this.menuValues());
          this.menuUI.showScreen('circuit');
          this.menuUI.focusNav(`circ-${val}`);
        }
        break;
      case 'pick-car':
        if (val) {
          this.selectCar(val);
          this.menuUI.setValues(this.menuValues());
          this.menuUI.showScreen('car');
          this.menuUI.focusNav(`car-${val}`);
        }
        break;
      case 'resume':
        this.resume();
        break;
      case 'restart':
        this.restartSession();
        break;
      case 'options':
        this.menuUI.openPauseSettings();
        break;
      case 'quit':
        this.toMenu();
        break;
      case 'reset-settings':
        this.resetFeelSettings();
        break;
      case 'auto-quality':
        void this.runAutoQuality();
        break;
      default:
        break;
    }
  }

  /** BACK on menu / pause / settings screens. */
  private menuBack(): void {
    if (this.mode === 'paused') {
      if (this.menuUI.showingSettings) this.menuUI.closePauseSettings();
      else this.resume();
      return;
    }
    if (this.mode === 'garage') {
      this.garageToMenu();
      return;
    }
    if (this.mode === 'menu' && this.menuUI.screen !== 'main') {
      this.menuUI.showScreen('main');
    }
  }

  /** Leave the garage without driving (BACK). */
  private garageToMenu(): void {
    if (this.mode !== 'garage') return;
    this.mode = 'menu';
    this.drive.setAudioActive(false);
    this.garageRoot.classList.add('hidden');
    this.enterMenuUi();
    this.input.clearPresses();
    this.menuUI.setValues(this.menuValues());
    this.menuUI.showMain();
  }

  private onMenuSet(key: string, value: number | string | boolean): void {
    switch (key) {
      case 'graphics':
        this.setGraphics(String(value));
        break;
      case 'weather':
        this.setWeather(String(value));
        break;
      case 'timeOfDay':
        this.setTimeOfDay(Number(value));
        break;
      case 'timeCycle':
        this.setTimeCycle(Boolean(value));
        break;
      case 'audioVolume':
        this.setAudioVolume(Number(value));
        break;
      case 'audioMuted':
        this.setAudioMuted(Boolean(value));
        break;
      case 'steerProfile':
        this.setControlSettings({ steerProfile: String(value) as ControlsSettings['steerProfile'] });
        break;
      case 'steerDeadZone':
        this.setControlSettings({ steerDeadZone: Number(value) });
        break;
      case 'steerSensitivity':
        this.setControlSettings({ steerSensitivity: Number(value) });
        break;
      case 'keyboardSensitivity':
        this.setControlSettings({ keyboardSensitivity: Number(value) });
        break;
      case 'keyboardSmoothing':
        this.setControlSettings({ keyboardSmoothing: Boolean(value) });
        break;
      case 'vibration':
        this.setControlSettings({ vibration: Number(value) });
        break;
      case 'cameraStiffness':
        this.setCameraSettings({ stiffness: Number(value) });
        break;
      case 'cameraDistance':
        this.setCameraSettings({ distance: Number(value) });
        break;
      case 'cameraShake':
        this.setCameraSettings({ shake: Number(value) });
        break;
      case 'dynamicFov':
        this.setAccessibilitySettings({ dynamicFov: Boolean(value) });
        break;
      case 'cameraPull':
        this.setAccessibilitySettings({ cameraPull: Boolean(value) });
        break;
      case 'minimap':
        this.setAccessibilitySettings({ minimap: Boolean(value) });
        break;
      case 'hints':
        this.setAccessibilitySettings({ hints: Boolean(value) });
        break;
      case 'hudScale':
        this.setAccessibilitySettings({ hudScale: Number(value) });
        break;
      case 'highContrast':
        this.setAccessibilitySettings({ highContrast: Boolean(value) });
        break;
      case 'reduceMotion':
        this.setAccessibilitySettings({ reduceMotion: Boolean(value) });
        break;
      case 'mirrors':
        this.setAccessibilitySettings({ mirrorQuality: String(value) === 'low' ? 'low' : String(value) === 'off' ? 'off' : 'real' });
        break;
      case 'ambientLife':
        this.setAccessibilitySettings({ ambientLife: Boolean(value) });
        break;
      case 'colourLook':
        this.setColourLook(String(value));
        break;
      case 'motionBlur':
        this.setMotionBlur(Boolean(value));
        break;
      case 'ghost':
        this.setAccessibilitySettings({ ghost: String(value) === 'off' ? 'off' : 'best' });
        break;
      case 'telemetry':
        this.setAccessibilitySettings({ telemetry: Boolean(value) });
        break;
      case 'resolutionScale': {
        const v = Number(value);
        if (isFinite(v)) {
          this.store.state.resolutionScale = Math.max(0.5, Math.min(1.5, v));
          this.store.save();
          this.applyGraphics();
        }
        break;
      }
      default:
        break;
    }
    this.refreshMenu(false);
  }

  /** Put controls, camera and accessibility back to their defaults (saved). */
  // ---------------------------------------------------------------------------------------------
  // Benchmark mode + one-click auto quality
  // ---------------------------------------------------------------------------------------------

  /**
   * Built-in benchmark: a fixed scene (Coast, clear weather, 11:00, chase camera, solo car on
   * the grid driven by a pure-pursuit path for 2 physics steps per rendered frame), a fixed
   * number of frames (150 measured + 12 warm-up). Reports average and 1% low frame time and
   * picks a graphics preset and resolution scale for this machine. The result is saved in
   * settings. Returns the result so tests can call it directly with a smaller frame count.
   */
  async runAutoQuality(framesArg?: number): Promise<BenchmarkResult | null> {
    if (this.benchRunning) return null;
    if (this.mode !== 'menu') this.toMenu();
    this.benchRunning = true;
    const store = this.store;
    // Fixed benchmark settings (the user's saved scene / settings are restored afterwards)
    const prevGhost = store.state.accessibility.ghost;
    const prevTelemetry = store.state.accessibility.telemetry;
    const overlay = document.getElementById('bench-overlay');
    const titleEl = document.getElementById('bench-title');
    const barEl = document.getElementById('bench-bar-fill');
    const statusEl = document.getElementById('bench-status');
    const resultEl = document.getElementById('bench-result');
    const frames = Math.max(4, Math.round(framesArg ?? 150));
    const warm = 12;
    const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));
    let result: BenchmarkResult | null = null;
    try {
      this.loop.stop();
      overlay?.classList.remove('hidden');
      if (titleEl) titleEl.textContent = 'BENCHMARK RUNNING';
      if (barEl) barEl.style.width = '0%';
      if (resultEl) resultEl.textContent = '';
      if (statusEl) statusEl.textContent = 'Preparing fixed benchmark scene…';
      this.drive.clearRace();
      this.drive.setCircuit('coast');
      this.drive.setWeather('clear', true);
      this.drive.setTime(11, false);
      const cfg = getCarConfig(store.state.selectedCarId);
      const custom = store.get(cfg.id);
      this.drive.setCar(cfg, this.modelOptions(custom), custom.setup, true);
      this.drive.cameraMode = 0;
      this.drive.setGhostMode('off');
      this.drive.setTelemetryEnabled(false);
      this.telemetryOverlay?.setVisible(false);
      // Reference preset: Medium at scale 1.0 (measured once, then scaled by the rule below)
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, graphicsDef('medium').pixelRatio));
      this.renderer.setSize(window.innerWidth, window.innerHeight, false);
      this.drive.setGraphics('medium');
      const pilot = new Autopilot(this.drive.benchTrack, cfg, { latAccel: 8.6, brakeDecel: 7.5 });
      const times: number[] = [];
      this.benchFrame = 0;
      const total = warm + frames;
      let last = performance.now();
      await new Promise<void>((resolve) => {
        const stepFrame = () => {
          // Two fixed physics steps (1/120 s each) per rendered frame: frame-rate independent path
          for (let k = 0; k < 2; k++) this.drive.benchAutoStep(pilot);
          this.drive.render(0.5, 1 / 60);
          const now = performance.now();
          if (this.benchFrame >= warm) times.push(now - last);
          last = now;
          this.benchFrame++;
          if (barEl) barEl.style.width = `${Math.min(100, (this.benchFrame / total) * 100).toFixed(0)}%`;
          if (statusEl) statusEl.textContent = `Frame ${Math.min(frames, this.benchFrame)} / ${frames}`;
          if (this.benchFrame >= total) {
            resolve();
            return;
          }
          requestAnimationFrame(stepFrame);
        };
        requestAnimationFrame(stepFrame);
      });
      // Statistics: average frame time and 1% low (mean of the slowest 1% of frames)
      const sorted = [...times].sort((a, b) => a - b);
      const avgMs = times.reduce((a, b) => a + b, 0) / Math.max(1, times.length);
      const worstCount = Math.max(1, Math.ceil(times.length * 0.01));
      let worstSum = 0;
      for (let i = 0; i < worstCount; i++) worstSum += sorted[sorted.length - 1 - i];
      const low1Ms = worstSum / worstCount;
      const fps = 1000 / avgMs;
      // Pick a preset and resolution scale: target = 16.7 ms (60 fps)
      let preset: GraphicsPreset;
      let scale = 1;
      if (avgMs <= 8.5) preset = 'ultra';
      else if (avgMs <= 17.5) preset = 'high';
      else if (avgMs <= 62) {
        preset = 'medium';
        scale = Math.max(0.5, Math.min(1, 16.7 / avgMs));
      } else {
        preset = 'low';
        scale = Math.max(0.5, Math.min(1, Math.sqrt(16.7 / avgMs)));
      }
      scale = Math.round(scale * 20) / 20;
      result = {
        avgMs: +avgMs.toFixed(2),
        low1Ms: +low1Ms.toFixed(2),
        fps: +fps.toFixed(1),
        frames,
        preset,
        scale,
      };
      store.state.graphics = preset;
      store.state.resolutionScale = scale;
      store.state.benchmark = result;
      store.save();
      if (titleEl) titleEl.textContent = 'BENCHMARK COMPLETE';
      if (barEl) barEl.style.width = '100%';
      if (statusEl) statusEl.textContent = 'Applied to your settings.';
      if (resultEl) {
        resultEl.textContent = `Average ${result.avgMs.toFixed(1)} ms (${Math.round(result.fps)} fps) · 1% low ${result.low1Ms.toFixed(1)} ms\nPicked: ${graphicsDef(preset).label} preset, ${Math.round(scale * 100)}% resolution`;
      }
      await sleep(900);
    } catch (err) {
      if (statusEl) statusEl.textContent = `Benchmark failed: ${String(err)}`;
    } finally {
      overlay?.classList.add('hidden');
      // Restore the saved scene and the option switches the benchmark changed
      this.drive.setGhostMode(prevGhost);
      this.drive.setTelemetryEnabled(prevTelemetry);
      const s = store.state;
      this.drive.clearRace();
      if (s.playMode === 'endless') {
        this.drive.setEndless(s.endlessModeId);
      } else {
        this.drive.setCircuit(s.circuitId);
      }
      this.drive.setWeather(s.weather, true);
      this.drive.setTime(s.timeOfDay, s.timeCycle);
      const cfg = getCarConfig(s.selectedCarId);
      const custom = store.get(cfg.id);
      this.drive.setCar(cfg, this.modelOptions(custom), custom.setup, true);
      this.drive.cameraMode = 0;
      this.applyGraphics();
      this.benchRunning = false;
      this.menuUI.setValues(this.menuValues());
      this.menuUI.showScreen('settings');
      this.refreshMenu(false);
      this.loop.start();
    }
    return result;
  }

  resetFeelSettings(): void {
    this.store.state.controls = { ...DEFAULT_CONTROLS };
    this.store.state.camera = { ...DEFAULT_CAMERA };
    this.store.state.accessibility = { ...DEFAULT_ACCESSIBILITY };
    this.store.save();
    this.applyFeelSettings();
    this.garageUI?.refresh();
    this.refreshMenu(false);
    this.menuUI.flash('Settings reset to defaults');
  }

  /** Keyboard / gamepad navigation for the menu and pause screens. */
  private menuKeys(): void {
    const i = this.input;
    const up = i.consumePress('ArrowUp') || i.consumePress('KeyW') || i.consumePress('PadUp');
    const down = i.consumePress('ArrowDown') || i.consumePress('KeyS') || i.consumePress('PadDown');
    const left = i.consumePress('ArrowLeft') || i.consumePress('KeyA') || i.consumePress('PadLeft');
    const right = i.consumePress('ArrowRight') || i.consumePress('KeyD') || i.consumePress('PadRight');
    const ok =
      i.consumePress('Enter') ||
      i.consumePress('NumpadEnter') ||
      i.consumePress('Space') ||
      i.consumePress('PadA');
    const back = i.consumePress('Escape') || i.consumePress('Backspace') || i.consumePress('PadB');
    const start = i.consumePress('KeyP') || i.consumePress('PadStart');
    if (this.mode === 'garage') {
      if (back || start) this.garageToMenu();
      return;
    }
    if (this.mode === 'paused') {
      if (back || start) {
        if (this.menuUI.showingSettings) this.menuUI.closePauseSettings();
        else this.resume();
        return;
      }
    } else if (this.mode === 'menu') {
      if (back || start) {
        this.menuBack();
        return;
      }
    }
    if (up) this.menuUI.navDir(-1);
    else if (down) this.menuUI.navDir(1);
    else if (left) this.menuUI.navLateral(-1);
    else if (right) this.menuUI.navLateral(1);
    else if (ok) this.menuUI.activate();
  }

  // ---------------------------------------------------------------------------------------------
  // Race flow: free practice / single / sprint / championship, qualifying, results
  // ---------------------------------------------------------------------------------------------

  /** Start what the garage settings ask for: free practice, a race (grid + lights) or qualifying. */
  private startDrive(): void {
    this.hideResults();
    const s = this.store.state;
    if (s.playMode !== 'circuit' || s.raceMode === 'free') {
      this.drive.clearRace();
      if (s.playMode === 'endless') this.drive.setEndless(s.endlessModeId);
      else this.drive.setCircuit(s.circuitId);
      return;
    }
    const mode = raceModeDef(s.raceMode);
    const diff = s.difficulty as DifficultyId;
    let circuitId = s.circuitId;
    if (s.raceMode === 'championship') {
      this.champ = loadChampionship();
      if (this.champ.done) {
        saveChampionship(newChampionship());
        this.champ = loadChampionship();
      }
      circuitId = CIRCUITS[Math.min(CIRCUITS.length - 1, this.champ.round)].id;
      if (s.circuitId !== circuitId) {
        s.circuitId = circuitId;
        this.store.save();
      }
    }
    this.drive.setCircuit(circuitId);
    this.drive.setWeather(s.weather, true);
    this.drive.setTime(s.timeOfDay, s.timeCycle);
    this.champAwarded = false;
    this.qualifyingDone = false;
    if (s.qualifying && s.raceMode !== 'championship') {
      // One qualifying lap first; the race grid comes from the lap times
      this.drive.startQualifying(diff);
    } else if (s.qualifying && s.raceMode === 'championship') {
      this.drive.startQualifying(diff);
    } else {
      this.drive.startRace({ mode: s.raceMode, laps: mode.laps, difficulty: diff });
    }
  }

  /** Qualifying lap done: build the grid from the lap time and start the race. */
  private finishQualifying(lapTime: number): void {
    const s = this.store.state;
    const grid = this.drive.qualifyingGrid(lapTime);
    const mode = raceModeDef(s.raceMode);
    this.qualifyingDone = true;
    this.drive.startRace({ mode: s.raceMode, laps: mode.laps, difficulty: s.difficulty as DifficultyId, grid });
  }

  private driverName(id: string): string {
    if (id === PLAYER_ID) return PLAYER_NAME;
    return AI_DRIVERS.find((d) => d.id === id)?.name ?? id;
  }

  private showResults(rt: NonNullable<ReturnType<DriveSession['raceTelemetry']>>): void {
    this.resultsShown = true;
    const rows = rt.results ?? [];
    const mode = raceModeDef(rt.mode);
    const isChamp = rt.mode === 'championship';
    const playerRow = rows.find((r) => r.isPlayer);
    const kickerEl = document.getElementById('results-kicker')!;
    const titleEl = document.getElementById('results-title')!;
    const subEl = document.getElementById('results-sub')!;
    const bodyEl = document.getElementById('results-body')!;
    const champEl = document.getElementById('champ-table')!;
    const actionsEl = document.getElementById('results-actions')!;
    const circuitName = getCircuitDef(this.store.state.circuitId).name;
    const diffLabel = (DIFFICULTY_ORDER.includes(rt.difficulty as DifficultyId) ? rt.difficulty : 'normal').toUpperCase();
    let actions = '';
    let champHtml = '';
    let kicker = `${mode.label.toUpperCase()} · ${circuitName.toUpperCase()} · ${diffLabel}`;
    let title = playerRow && playerRow.position === 1 ? 'RACE WIN' : `P${playerRow?.position ?? '-'} FINISH`;
    let sub = `${rt.laps} ${rt.laps === 1 ? 'lap' : 'laps'} · ${rows.filter((r) => r.totalTime !== null).length}/${rows.length} classified`;
    if (isChamp) {
      if (!this.champAwarded) {
        this.champ = loadChampionship();
        if (!this.champ.done) {
          const roundCircuit = CIRCUITS[Math.min(CIRCUITS.length - 1, this.champ.round)].id;
          this.champ.points = awardPoints(this.champ.points, rows.map((r) => r.id));
          this.champ.history.push({ circuitId: roundCircuit, order: rows.map((r) => r.id) });
          this.champ.round++;
          if (this.champ.round >= mode.rounds) {
            this.champ.round = mode.rounds - 1;
            this.champ.done = true;
          }
          saveChampionship(this.champ);
        }
        this.champAwarded = true;
      }
      const roundNo = this.champ.done ? CIRCUITS.length : this.champ.round;
      const sorted = Object.entries(this.champ.points).sort((a, b) => b[1] - a[1]);
      const leaderPts = sorted[0]?.[1] ?? 0;
      const history = this.champ.history
        .map((h, i) => {
          const circ = getCircuitDef(h.circuitId);
          const winner = this.driverName(h.order[0] ?? '');
          const myPos = h.order.indexOf(PLAYER_ID) + 1;
          return `<div class="champ-round${myPos === 1 ? ' won' : ''}"><span class="cr-no">R${i + 1}</span><span class="cr-name">${circ.name}</span><span class="cr-win">${winner}</span><span class="cr-me">${myPos > 0 ? `P${myPos}` : '—'}</span></div>`;
        })
        .join('');
      champHtml =
        `<div class="champ-row head"><span>CHAMPIONSHIP AFTER ROUND ${Math.min(CIRCUITS.length, roundNo)}/${CIRCUITS.length}</span><span></span></div>` +
        sorted
          .map(([id, pts], i) => {
            const gap = i === 0 ? 'LEADER' : `−${leaderPts - pts}`;
            return `<div class="champ-row${id === PLAYER_ID ? ' me' : ''}"><span><b class="cr-pos">${i + 1}</b>${this.driverName(id)}</span><span class="champ-pts"><i class="champ-gap">${gap}</i><b>${pts} pts</b></span></div>`;
          })
          .join('') +
        (history ? `<div class="champ-history"><div class="champ-row head"><span>ROUND BY ROUND</span><span>WINNER · YOU</span></div>${history}</div>` : '');
      kicker = `ROUND ${Math.min(CIRCUITS.length, roundNo)}/${CIRCUITS.length} · ${circuitName.toUpperCase()} · ${diffLabel}`;
      if (this.champ.done) {
        const champion = sorted[0]?.[0];
        title = champion === PLAYER_ID ? 'YOU ARE THE CHAMPION' : `${this.driverName(champion ?? '')} IS CHAMPION`;
        sub = `Season complete · ${sorted[0]?.[1] ?? 0} points`;
        actions = `<button type="button" class="primary" data-action="newseason">NEW SEASON</button><button type="button" data-action="garage">GARAGE</button>`;
      } else {
        const next = CIRCUITS[Math.min(CIRCUITS.length - 1, this.champ.round)];
        actions = `<button type="button" class="primary" data-action="next">NEXT ROUND · ${next.name.toUpperCase()} →</button><button type="button" data-action="garage">GARAGE</button>`;
      }
    } else {
      actions = `<button type="button" class="primary" data-action="again">RACE AGAIN</button><button type="button" data-action="garage">GARAGE</button>`;
    }
    let fastest: number | null = null;
    for (const r of rows) if (r.bestLap !== null && (fastest === null || r.bestLap < fastest)) fastest = r.bestLap;
    kickerEl.textContent = kicker;
    titleEl.textContent = title;
    subEl.textContent = sub;
    bodyEl.innerHTML = rows
      .map((r) => {
        const pen = r.penalties > 0 ? `+${r.penaltyTime.toFixed(0)} s (${r.penalties})` : '—';
        const fl = fastest !== null && r.bestLap !== null && r.bestLap <= fastest + 0.0005 ? ' <i class="fl" title="Fastest lap">● FL</i>' : '';
        return `<tr class="${r.isPlayer ? 'me' : ''}${r.position === 1 ? ' winner' : ''}${r.position <= 3 ? ' podium' : ''}"><td><span class="pos-badge p${r.position}">${r.position}</span></td><td>${r.name}</td><td>${r.carName}</td><td>${r.totalTime === null ? 'DNF' : r.position === 1 ? formatLapTime(r.totalTime) : r.gap}</td><td>${formatLapTime(r.bestLap)}${fl}</td><td>${pen}</td><td>${isChamp ? `<b>${r.points}</b>` : '—'}</td></tr>`;
      })
      .join('');
    this.resultsIdx = 0;
    champEl.classList.toggle('hidden', !isChamp);
    champEl.innerHTML = champHtml;
    actionsEl.innerHTML = actions;
    this.markResultsFocus();
    this.resultsEl.classList.remove('hidden');
  }

  private hideResults(): void {
    this.resultsShown = false;
    this.resultsEl?.classList.add('hidden');
  }

  private onResultsClick = (e: MouseEvent): void => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('button[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    if (action === 'garage') {
      this.hideResults();
      this.openGarage();
    } else if (action === 'again' || action === 'next') {
      this.startDrive();
    } else if (action === 'newseason') {
      saveChampionship(newChampionship());
      this.startDrive();
    }
  };

  /** Race mode chosen in the garage (saved). */
  setRaceMode(id: string): void {
    if (!RACE_MODE_ORDER.includes(id as RaceModeId)) return;
    const prev = this.store.state.raceMode;
    this.store.state.raceMode = id as RaceModeId;
    if (id === 'championship' && prev !== 'championship') {
      const c = loadChampionship();
      if (c.done) saveChampionship(newChampionship());
    }
    this.store.save();
    this.garageUI?.refresh();
  }

  /** AI difficulty chosen in the garage (saved). */
  setDifficulty(id: string): void {
    if (!DIFFICULTY_ORDER.includes(id as DifficultyId)) return;
    this.store.state.difficulty = id as DifficultyId;
    this.store.save();
    this.garageUI?.refresh();
  }

  /** Qualifying lap before the race (saved). */
  setQualifying(on: boolean): void {
    this.store.state.qualifying = on;
    this.store.save();
    this.garageUI?.refresh();
  }

  /** Throw the saved championship away and start a fresh season. */
  resetChampionship(): void {
    saveChampionship(newChampionship());
    this.garageUI?.refresh();
  }

  /** Select the circuit race driven from now on (saved in the garage state). */
  selectCircuit(id: string): void {
    const def = getCircuitDef(id);
    this.store.state.playMode = 'circuit';
    this.store.state.circuitId = def.id;
    this.store.save();
    this.drive.setCircuit(def.id);
    this.garageUI?.refresh();
  }

  /** Select the endless mode driven from now on (saved in the garage state). */
  selectEndless(id: string): void {
    const def = getEndlessDef(id);
    this.store.state.playMode = 'endless';
    this.store.state.endlessModeId = def.id;
    this.store.save();
    this.drive.setEndless(def.id);
    this.garageUI?.refresh();
  }

  /** Select the weather (saved; endless modes change it on their own while driving). */
  setWeather(id: string): void {
    if (!isWeatherId(id)) return;
    this.store.state.weather = id as WeatherId;
    this.store.save();
    this.drive.setWeather(id, true);
    this.garageUI?.refresh();
  }

  /** Fixed time of day (hours 0..24), saved; the clock freezes at this time unless the cycle is on. */
  setTimeOfDay(hours: number): void {
    if (!isFinite(hours)) return;
    const h = ((hours % 24) + 24) % 24;
    this.store.state.timeOfDay = h;
    this.store.save();
    this.drive.setTime(h, this.store.state.timeCycle);
    this.garageUI?.refresh();
  }

  /** Turn the slow day/night cycle on or off (saved). */
  setTimeCycle(on: boolean): void {
    this.store.state.timeCycle = on;
    this.store.save();
    this.drive.setTime(this.store.state.timeOfDay, on);
    this.garageUI?.refresh();
  }

  /** Graphics preset (Low / Medium / High / Ultra), saved; changes renderer state immediately. */
  setGraphics(id: string): void {
    if (!isGraphicsPreset(id)) return;
    this.store.state.graphics = id;
    this.store.save();
    this.applyGraphics();
    this.garageUI?.refresh();
  }

  /** Colour grading look: auto or a fixed look, saved; applied to the next frame. */
  setColourLook(v: string): void {
    const look = v === 'neutral' || v === 'warm' || v === 'cool' || v === 'cinematic' ? v : 'auto';
    this.store.state.colourLook = look;
    this.store.save();
    this.drive.setEnvSettings({ colourLook: look });
    this.garageUI?.refresh();
  }

  /** Camera motion blur switch, saved; only active on High / Ultra. */
  setMotionBlur(on: boolean): void {
    this.store.state.motionBlur = !!on;
    this.store.save();
    this.drive.setEnvSettings({ motionBlur: !!on });
    this.garageUI?.refresh();
  }

  /** Master audio volume 0..1, saved. */
  setAudioVolume(v: number): void {
    if (!isFinite(v)) return;
    this.store.state.audioVolume = Math.max(0, Math.min(1, v));
    this.store.save();
    this.drive.setAudioSettings(this.store.state.audioVolume, this.store.state.audioMuted);
    this.garageUI?.refresh();
  }

  /** Mute switch, saved. */
  setAudioMuted(m: boolean): void {
    this.store.state.audioMuted = m;
    this.store.save();
    this.drive.setAudioSettings(this.store.state.audioVolume, this.store.state.audioMuted);
    this.garageUI?.refresh();
  }

  // ---------------------------------------------------------------------------------------------
  // Feel settings: controls, camera, accessibility
  // ---------------------------------------------------------------------------------------------

  /** Push the saved control, camera and accessibility settings into input, camera and DOM. */
  private applyFeelSettings(): void {
    const s = this.store.state;
    const c = s.controls;
    const cam = s.camera;
    const a = s.accessibility;
    this.input.setConfig({
      steerProfile: c.steerProfile,
      steerDeadZone: c.steerDeadZone,
      steerSensitivity: c.steerSensitivity,
      keyboardSensitivity: c.keyboardSensitivity,
      keyboardSmoothing: c.keyboardSmoothing,
      vibration: c.vibration,
    });
    const reduce = a.reduceMotion;
    this.drive.setCameraFeel({
      stiffness: cam.stiffness,
      distance: cam.distance,
      shake: reduce ? 0 : cam.shake,
      dynamicFov: a.dynamicFov && !reduce,
      pull: a.cameraPull && !reduce,
    });
    this.drive.setEnvSettings({ mirrorQuality: a.mirrorQuality, ambientLife: a.ambientLife });
    this.drive.setGhostMode(a.ghost);
    this.drive.setTelemetryEnabled(a.telemetry);
    this.telemetryOverlay?.setVisible(a.telemetry && this.mode === 'drive' && !this.resultsShown);
    this.applyUiSettings();
  }

  /** HUD scale, high contrast, minimap / hint visibility (DOM classes and CSS variables). */
  private applyUiSettings(): void {
    const a = this.store.state.accessibility;
    const body = document.body;
    body.classList.toggle('high-contrast', a.highContrast);
    body.classList.toggle('hints-off', !a.hints);
    body.classList.toggle('minimap-off', !a.minimap);
    if (this.hudRoot) this.hudRoot.style.setProperty('--hud-scale', String(a.hudScale));
  }

  /** Gamepad dead zone, sensitivity, keyboard smoothing and vibration strength (saved). */
  setControlSettings(partial: Partial<ControlsSettings>): void {
    const c = this.store.state.controls;
    if (partial.steerProfile === 'auto' || partial.steerProfile === 'keyboard' || partial.steerProfile === 'gamepad') c.steerProfile = partial.steerProfile;
    if (typeof partial.steerDeadZone === 'number' && isFinite(partial.steerDeadZone)) c.steerDeadZone = Math.max(0, Math.min(0.4, partial.steerDeadZone));
    if (typeof partial.steerSensitivity === 'number' && isFinite(partial.steerSensitivity)) c.steerSensitivity = Math.max(0.5, Math.min(1.5, partial.steerSensitivity));
    if (typeof partial.keyboardSensitivity === 'number' && isFinite(partial.keyboardSensitivity)) c.keyboardSensitivity = Math.max(0.5, Math.min(1.5, partial.keyboardSensitivity));
    if (typeof partial.keyboardSmoothing === 'boolean') c.keyboardSmoothing = partial.keyboardSmoothing;
    if (typeof partial.vibration === 'number' && isFinite(partial.vibration)) c.vibration = Math.max(0, Math.min(1, partial.vibration));
    this.store.save();
    this.applyFeelSettings();
    this.garageUI?.refresh();
  }

  /** Camera stiffness, distance and shake (saved). */
  setCameraSettings(partial: Partial<CameraSettings>): void {
    const c = this.store.state.camera;
    if (typeof partial.stiffness === 'number' && isFinite(partial.stiffness)) c.stiffness = Math.max(0.5, Math.min(1.6, partial.stiffness));
    if (typeof partial.distance === 'number' && isFinite(partial.distance)) c.distance = Math.max(0.8, Math.min(1.3, partial.distance));
    if (typeof partial.shake === 'number' && isFinite(partial.shake)) c.shake = Math.max(0, Math.min(1.5, partial.shake));
    this.store.save();
    this.applyFeelSettings();
    this.garageUI?.refresh();
  }

  /** Accessibility options: dynamic FOV, camera pull, minimap, hints, HUD scale, contrast, reduce motion. */
  setAccessibilitySettings(partial: Partial<AccessibilitySettings>): void {
    const a = this.store.state.accessibility;
    if (typeof partial.dynamicFov === 'boolean') a.dynamicFov = partial.dynamicFov;
    if (typeof partial.cameraPull === 'boolean') a.cameraPull = partial.cameraPull;
    if (typeof partial.minimap === 'boolean') a.minimap = partial.minimap;
    if (typeof partial.hints === 'boolean') a.hints = partial.hints;
    if (typeof partial.hudScale === 'number' && isFinite(partial.hudScale)) a.hudScale = Math.max(0.85, Math.min(1.25, partial.hudScale));
    if (typeof partial.highContrast === 'boolean') a.highContrast = partial.highContrast;
    if (typeof partial.reduceMotion === 'boolean') a.reduceMotion = partial.reduceMotion;
    if (partial.mirrorQuality === 'off' || partial.mirrorQuality === 'low' || partial.mirrorQuality === 'real') a.mirrorQuality = partial.mirrorQuality;
    if (typeof partial.ambientLife === 'boolean') a.ambientLife = partial.ambientLife;
    if (partial.ghost === 'off' || partial.ghost === 'best') a.ghost = partial.ghost;
    if (typeof partial.telemetry === 'boolean') a.telemetry = partial.telemetry;
    this.store.save();
    this.applyFeelSettings();
    this.garageUI?.refresh();
  }

  /** Push the saved graphics preset into the renderer, HUD vignette and the drive session. */
  private applyGraphics(): void {
    const def = graphicsDef(this.store.state.graphics);
    const scale = this.store.state.resolutionScale;
    this.renderer.setPixelRatio(Math.min(3, Math.min(window.devicePixelRatio || 1, def.pixelRatio) * scale));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.drive.setGraphics(def.id);
    this.drive.setEnvSettings({
      colourLook: this.store.state.colourLook,
      motionBlur: this.store.state.motionBlur,
    });
    const v = document.querySelector<HTMLElement>('.vignette');
    if (v) v.style.opacity = String(def.vignette);
  }

  private cycleCircuit(): void {
    if (this.store.state.playMode === 'endless') {
      const i = ENDLESS_MODES.findIndex((m) => m.id === this.store.state.endlessModeId);
      const next = ENDLESS_MODES[(i + 1 + ENDLESS_MODES.length) % ENDLESS_MODES.length];
      this.selectEndless(next.id);
      return;
    }
    const i = CIRCUITS.findIndex((c) => c.id === this.store.state.circuitId);
    const next = CIRCUITS[(i + 1 + CIRCUITS.length) % CIRCUITS.length];
    this.selectCircuit(next.id);
  }

  private toggleGarage(): void {
    if (this.mode === 'drive') this.openGarage();
    else this.closeGarage();
  }

  // ---------------------------------------------------------------------------------------------
  // Garage callbacks
  // ---------------------------------------------------------------------------------------------

  private modelOptions(c: CarCustomization): CarModelOptions {
    return { paint: c.paint, wheelStyle: c.wheelStyle, wheelColor: c.wheelColor, caliperColor: c.caliperColor };
  }

  selectCar(id: string): void {
    this.store.state.selectedCarId = id;
    this.store.save();
    const cfg = getCarConfig(id);
    const custom = this.store.get(id);
    this.garage?.setCar(cfg, this.modelOptions(custom));
    this.garageUI?.refresh();
  }

  setPaint(color: number): void {
    const id = this.store.state.selectedCarId;
    const cfg = getCarConfig(id);
    const c = this.store.get(id);
    c.paint = color;
    // Remember the paint for future cars selected in this session only via the palette list
    void cfg;
    this.store.save();
    this.garage?.setOptions(this.modelOptions(c));
    this.garageUI?.refresh();
  }

  setWheelStyle(style: RimStyle): void {
    const c = this.store.get(this.store.state.selectedCarId);
    c.wheelStyle = style;
    this.store.save();
    this.garage?.setOptions(this.modelOptions(c));
    this.garageUI?.refresh();
  }

  setWheelColor(color: number): void {
    const c = this.store.get(this.store.state.selectedCarId);
    c.wheelColor = color;
    this.store.save();
    this.garage?.setOptions(this.modelOptions(c));
    this.garageUI?.refresh();
  }

  setSetup(partial: Partial<CarSetup>): void {
    const c = this.store.get(this.store.state.selectedCarId);
    c.setup = { ...c.setup, ...partial };
    // Keep brake bias inside the valid range (the physics clamps as well)
    c.setup.brakeBias = Math.max(0.45, Math.min(0.82, c.setup.brakeBias));
    this.store.save();
    this.garageUI?.refresh();
  }

  resetSetup(): void {
    this.store.resetSetup(this.store.state.selectedCarId);
    this.garageUI?.refresh();
  }

  setGarageCamera(index: number): void {
    const i = Math.max(0, Math.min(GARAGE_CAMERAS.length - 1, index));
    this.store.state.cameraAngle = i;
    this.store.save();
    this.garage?.setCameraPreset(i);
    this.garageUI?.refresh();
  }

  setGarageAutoRotate(on: boolean): void {
    this.store.state.autoRotate = on;
    this.store.save();
    this.garage?.setAutoRotate(on);
    this.garageUI?.refresh();
  }

  // ---------------------------------------------------------------------------------------------
  // Frame
  // ---------------------------------------------------------------------------------------------

  private onPointerDown = (e: PointerEvent): void => {
    if (this.mode !== 'garage') return;
    this.dragging = true;
    this.lastPointerX = e.clientX;
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.dragging || this.mode !== 'garage') return;
    const dx = e.clientX - this.lastPointerX;
    this.lastPointerX = e.clientX;
    this.garage.rotateBy(dx);
  };

  private onPointerUp = (): void => {
    this.dragging = false;
  };

  /** First key press / click unlocks Web Audio (browser autoplay policy). */
  private onAudioGesture = (): void => {
    if (this.mode === 'drive') void this.drive.resumeAudio();
  };

  private resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.drive.resize();
    this.garage?.resize(w / Math.max(1, h));
  }

  private fixedUpdate(dt: number): void {
    this.input.poll(dt);
    if (this.input.consumePress('F3')) this.toggleProfiler();
    if (this.input.device !== this.lastDevice) {
      this.lastDevice = this.input.device;
      document.body.dataset.device = this.lastDevice;
      // Controller detected or swapped: refresh the menu hints and controller status
      if (this.mode === 'menu' || this.mode === 'paused') this.refreshMenu(false);
    }
    if (this.busy) {
      this.input.clearPresses();
      return;
    }
    if (this.mode === 'drive') {
      if (this.resultsShown) {
        this.resultsKeys();
        this.drive.fixedUpdate(dt, this.input);
        return;
      }
      // Start / P / Esc pauses (the results screen handles its own buttons)
      if (this.input.consumePress('Escape') || this.input.consumePress('KeyP') || this.input.consumePress('PadStart')) {
        this.pause();
        return;
      }
      if (this.input.consumePress('KeyG')) {
        this.toggleGarage();
        return;
      }
      if (this.input.consumePress('KeyT') && !this.drive.isRace && !this.drive.isQualifying) {
        this.cycleCircuit();
        return;
      }
      if (this.input.consumePress('KeyV') && this.mode === 'drive' && !this.resultsShown) {
        // Toggle the telemetry overlay (saved in accessibility settings)
        this.setAccessibilitySettings({ telemetry: !this.store.state.accessibility.telemetry });
        return;
      }
      this.drive.fixedUpdate(dt, this.input);
      return;
    }
    this.menuKeys();
  }

  private render(alpha: number, frameDt: number): void {
    if (this.mode === 'menu' || this.mode === 'paused') {
      // The track stays as a backdrop behind the menu / pause overlay
      this.drive.render(alpha, frameDt);
    } else if (this.mode === 'drive') {
      this.renderDrive(alpha, frameDt);
    } else {
      this.garage.render(frameDt);
    }
    this.feedRumble();
    this.input.endFrame();
  }

  private renderDrive(alpha: number, frameDt: number): void {
    {
      this.drive.render(alpha, frameDt);
      const prof = this.drive.prof;
      let tProf = prof.enabled ? performance.now() : 0;
      const t = this.drive.getTelemetry();
      if (prof.enabled) {
        const n = performance.now();
        prof.add('ui.telemetrySnapshot', n - tProf);
        tProf = n;
      }
      const rt = t.race;
      if (rt) {
        if (rt.qualifying && rt.state === 'finished' && !this.qualifyingDone) {
          // Qualifying lap done: the lap time is the player's best (only) lap
          const p = rt.results?.find((r) => r.isPlayer);
          this.finishQualifying(p?.bestLap ?? p?.totalTime ?? 75);
        } else if (!rt.qualifying && rt.results && !this.resultsShown) {
          this.showResults(rt);
        }
      }
      const raceHud = rt
        ? {
            state: rt.state,
            name: rt.qualifying
              ? `QUALIFYING LAP · ${rt.difficulty.toUpperCase()}`
              : `${raceModeDef(rt.mode).label.toUpperCase()} · ${rt.difficulty.toUpperCase()}`,
            laps: rt.laps,
            lap: rt.lap,
            position: rt.position,
            total: rt.total,
            gapAhead: rt.gapAhead,
            gapLeader: rt.gapLeader,
            gapText: rt.gapText,
            raceTime: rt.raceTime,
            currentLap: rt.currentLap,
            lastLap: rt.lastLap,
            bestLap: rt.bestLap,
            penalties: rt.penalties,
            penaltyFlash: rt.penaltyFlash,
            penaltyFlashTime: rt.penaltyFlashTime,
            lightsOn: rt.lightsOn,
            goFlash: rt.goFlash,
            standings: rt.standings,
            qualifying: rt.qualifying,
            liveDelta: t.delta,
            deltaRef: t.deltaRef,
          }
        : null;
      const hudT0 = performance.now();
      this.hud.update(
        {
          speedKmh: t.speedKmh,
          rpm: t.rpm,
          redlineRpm: getCarConfig(t.carId).engine.redlineRpm,
          gear: t.gear === -1 ? 'R' : String(t.gear),
          shifting: this.drive.isShifting(),
          auto: t.auto,
          abs: t.abs,
          tc: t.tc,
          esc: t.esc,
          limiter: this.drive.isLimiting(),
          camera: CAMERA_NAMES[this.drive.cameraMode],
        },
        {
          lap: t.lap,
          current: t.currentLap,
          last: t.lastLap,
          best: t.bestLap,
          sector1: t.sector1,
          sector2: t.sector2,
          sectorBest: t.sectorBest,
          lastDelta: t.lastDelta,
          liveDelta: t.delta,
          deltaRef: t.deltaRef,
          invalid: t.invalid,
          invalidReason: t.invalidReason,
        },
        {
          circuit: t.circuitName,
          label: `${t.carName} · ${t.circuitName} · ${CAMERA_NAMES[this.drive.cameraMode]} camera`.toUpperCase(),
          conditions: `${formatClock(t.time.hours)}${t.time.cycle ? ' ↻' : ''} · ${t.weather.label.toUpperCase()}${t.time.headlights > 0.05 ? ' · LIGHTS' : ''}${t.damage.damagePct > 0 ? ` · DMG ${t.damage.damagePct}%` : ''}${t.damage.tyrePct > 0 ? ` · TYRE ${t.damage.tyrePct}%` : ''}`,
          damage: t.damage,
        },
        t.endless,
        raceHud,
      );
      this.hudMs = this.hudMs * 0.95 + (performance.now() - hudT0) * 0.05;
      if (prof.enabled) {
        const n = performance.now();
        prof.add('ui.hud', n - tProf);
        tProf = n;
      }
      // Telemetry overlay (canvas 2D): only drawn while its switch is on and the run is visible
      if (this.telemetryOverlay) {
        const on = this.store.state.accessibility.telemetry && !this.resultsShown;
        this.telemetryOverlay.setVisible(on);
        if (on) {
          const tT0 = performance.now();
          this.telemetryOverlay.update(frameDt, {
            throttle: t.throttle,
            brake: t.brake,
            gLat: t.gforce.lat,
            gLong: t.gforce.long,
            speedKmh: t.speedKmh,
            wheels: t.wheels,
          });
          this.telemetryMs = this.telemetryMs * 0.9 + (performance.now() - tT0) * 0.1;
        } else {
          this.telemetryMs = 0;
        }
      }
      if (prof.enabled) {
        const n = performance.now();
        prof.add('ui.telemetryOverlay', n - tProf);
        tProf = n;
      }
      if (this.minimap) {
        const mapData = t.playMode === 'circuit' ? this.drive.minimapData() : null;
        const mapT0 = performance.now();
        this.minimap.update(mapData);
        this.mapMs = this.mapMs * 0.95 + (performance.now() - mapT0) * 0.05;
        this.mapPanel?.classList.toggle('hidden', !mapData);
      }
      if (prof.enabled) prof.add('ui.minimap', performance.now() - tProf);
    }
  }

  /** Keyboard / gamepad navigation of the results screen buttons. */
  private resultsKeys(): void {
    const btns = Array.from(document.querySelectorAll<HTMLButtonElement>('#results-actions button[data-action]'));
    if (btns.length === 0) return;
    const i = this.input;
    const left = i.consumePress('ArrowLeft') || i.consumePress('KeyA') || i.consumePress('PadLeft');
    const right = i.consumePress('ArrowRight') || i.consumePress('KeyD') || i.consumePress('PadRight');
    const ok = i.consumePress('Enter') || i.consumePress('NumpadEnter') || i.consumePress('Space') || i.consumePress('PadA');
    const back = i.consumePress('Escape') || i.consumePress('PadB');
    if (this.resultsIdx >= btns.length) this.resultsIdx = 0;
    if (left || right) {
      const dir = right ? 1 : -1;
      this.resultsIdx = (this.resultsIdx + dir + btns.length) % btns.length;
      this.markResultsFocus();
    } else if (ok) {
      btns[this.resultsIdx].click();
    } else if (back) {
      this.toMenu();
    }
  }

  private markResultsFocus(): void {
    const btns = Array.from(document.querySelectorAll<HTMLButtonElement>('#results-actions button[data-action]'));
    btns.forEach((b, idx) => b.classList.toggle('focused', idx === this.resultsIdx));
  }

  /** Feed continuous rumble and impact pulses from the drive session to the gamepad. */
  private feedRumble(): void {
    if (this.mode === 'drive' && !this.resultsShown) {
      const r = this.drive.getRumble();
      this.input.setRumble(r.strong, r.weak);
      const p = this.drive.consumeRumblePulse();
      if (p) this.input.pulseRumble(p.strong, p.weak, p.ms);
    } else {
      this.input.setRumble(0, 0);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Test / debug API
  // ---------------------------------------------------------------------------------------------

  // ---------------------------------------------------------------------------------------------
  // Phase 14: profiling mode (F3 overlay + profileScene) and load metrics
  // ---------------------------------------------------------------------------------------------

  /** Toggle the live profiler overlay (also bound to F3). */
  toggleProfiler(): void {
    const p = this.drive?.prof;
    if (!p) return;
    const el = document.getElementById('profile-overlay');
    if (p.enabled) {
      p.stop();
      el?.classList.add('hidden');
    } else {
      p.start(this.renderer);
      this.profOverlayTimer = 1;
      el?.classList.remove('hidden');
    }
  }

  /** Refresh the live profiler overlay every 0.3 s (fresh rolling window). */
  private updateProfileOverlay(frameDt: number): void {
    const el = document.getElementById('profile-overlay');
    if (!el) return;
    this.profOverlayTimer += frameDt;
    if (this.profOverlayTimer < 0.3) return;
    this.profOverlayTimer = 0;
    const p = this.drive.prof;
    const snap = p.snapshot();
    const lines: string[] = [];
    const total = snap.phases['frame.total']?.avgMs ?? 0;
    lines.push(`PROFILER ${snap.frames} frames · frame ${total.toFixed(2)} ms · draws ${Math.round(snap.counters.drawCalls)} · tris ${snap.counters.triangles}`);
    lines.push(`material switches ${snap.counters.materialSwitches} · shader binds ${snap.counters.programSwitches} · texture binds ${snap.counters.textureBinds} · shadow ${snap.counters.shadowDraws} draws / ${snap.counters.shadowMs} ms`);
    const cats = Object.entries(snap.categories)
      .sort((a, b) => b[1].draws - a[1].draws)
      .map(([k, v]) => `${k} ${v.draws}/${Math.round(v.tris / 1000)}k/${v.materialSwitches}`)
      .join('  ');
    lines.push(`category draws/tris/mat: ${cats}`);
    const phases = Object.entries(snap.phases).sort((a, b) => b[1].avgMs - a[1].avgMs);
    for (const [k, v] of phases) lines.push(`${k.padEnd(24)} ${v.avgMs.toFixed(2)} ms`);
    el.textContent = lines.join('\n');
    p.reset();
  }

  /**
   * Built-in profiling run: builds a fixed scene (Coast or Forest, a graphics preset, a solo car,
   * a two-car race or the six-car race) and runs frames synchronously (2 physics steps per rendered
   * frame at 60 fps, like the benchmark), returning the averaged per-system breakdown. Leaves the
   * scene built and the loop stopped; call toMenu() or startPractice() afterwards.
   */
  profileScene(opts: ProfileOptions = {}) {
    const frames = Math.max(5, Math.round(opts.frames ?? 36));
    const warmup = Math.max(1, Math.round(opts.warmup ?? 10));
    const preset = opts.preset && isGraphicsPreset(opts.preset) ? opts.preset : 'high';
    const circuit = opts.circuit ?? 'coast';
    const cars = Math.max(1, Math.min(6, Math.round(opts.cars ?? 1)));
    this.loop.stop();
    this.busy = false;
    this.mode = 'drive';
    this.resultsShown = false;
    this.hideLoading();
    this.hideResults();
    this.menuUI.hideMenu();
    this.menuUI.hidePause();
    document.body.classList.remove('in-menu');
    this.garageRoot.classList.add('hidden');
    this.hudRoot.classList.remove('hud-hidden');
    // Renderer state exactly as applyGraphics() sets it for this preset (saved settings untouched)
    const def = graphicsDef(preset);
    this.renderer.setPixelRatio(Math.min(3, Math.min(window.devicePixelRatio || 1, def.pixelRatio)));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.drive.setGraphics(preset);
    const v = document.querySelector<HTMLElement>('.vignette');
    if (v) v.style.opacity = String(def.vignette);
    // Fixed scene
    this.drive.clearRace();
    this.drive.setCircuit(circuit);
    this.drive.setWeather(opts.weather ?? 'clear', true);
    this.drive.setTime(opts.time ?? 11, false);
    const cfg = getCarConfig(this.store.state.selectedCarId);
    const custom = this.store.get(cfg.id);
    this.drive.setCar(cfg, this.modelOptions(custom), custom.setup, true);
    this.drive.cameraMode = (opts.camera ?? 0) as typeof this.drive.cameraMode;
    this.drive.setGhostMode('off');
    this.drive.setTelemetryEnabled(false);
    this.telemetryOverlay?.setVisible(false);
    if (cars > 1) {
      const full = defaultGrid(cfg.id);
      const grid = [...full.slice(0, cars - 1), full[full.length - 1]];
      this.drive.startRace({ mode: 'single', laps: 5, difficulty: 'normal', grid, seed: opts.seed ?? 4242 });
    }
    this.drive.setProfilerRoots();
    const pilot = new Autopilot(this.drive.benchTrack, cfg, { latAccel: 8.6, brakeDecel: 7.5 });
    const settle = cars > 1 ? 820 : 120;
    for (let i = 0; i < settle; i++) this.drive.benchAutoStep(pilot);
    this.drive.setProfilerRoots();
    const prof = this.drive.prof;
    const frameOnce = () => {
      this.drive.benchAutoStep(pilot);
      this.drive.benchAutoStep(pilot);
      this.render(0.5, 1 / 60);
    };
    for (let i = 0; i < warmup; i++) frameOnce();
    prof.start(this.renderer);
    for (let i = 0; i < frames; i++) {
      prof.beginFrame();
      const t0 = performance.now();
      frameOnce();
      prof.add('frame.total', performance.now() - t0);
      prof.endFrame();
    }
    prof.stop();
    const snapshot = prof.snapshot();
    return {
      scene: { circuit, preset, cars, frames, warmup, weather: opts.weather ?? 'clear', time: opts.time ?? 11, camera: opts.camera ?? 0 },
      ...snapshot,
    };
  }

  /** Per-system profile snapshot (empty until the profiler has run) plus boot / load numbers. */
  getProfile() {
    const p = this.drive?.prof;
    return {
      profile: p && p.frameCount > 0 ? p.snapshot() : null,
      load: this.getLoadProfile(),
    };
  }

  /** Boot phases, last drive load time, renderer memory, scene size and JS heap. */
  getLoadProfile() {
    const info = this.renderer?.info;
    const perf = (performance as unknown as { memory?: { usedJSHeapSize: number; totalJSHeapSize: number } }).memory;
    let meshes = 0;
    let instanced = 0;
    let casters = 0;
    this.drive?.scene.traverse((o) => {
      const m = o as THREE.Mesh & { isInstancedMesh?: boolean };
      if (m.isMesh) {
        meshes++;
        if (m.isInstancedMesh) instanced++;
        if (m.castShadow) casters++;
      }
    });
    const ready = this.bootMarks.length ? this.bootMarks[this.bootMarks.length - 1].t : 0;
    return {
      bootMs: ready,
      bootMarks: this.bootMarks.map((m) => ({ name: m.name, t: m.t })),
      lastDriveLoadMs: this.lastDriveLoadMs,
      sceneBuildMs: this.lastSceneBuildMs,
      heapMb: perf ? +(perf.usedJSHeapSize / (1024 * 1024)).toFixed(2) : 0,
      heapTotalMb: perf ? +(perf.totalJSHeapSize / (1024 * 1024)).toFixed(2) : 0,
      renderer: { programs: info?.programs?.length ?? 0, geometries: info?.memory.geometries ?? 0, textures: info?.memory.textures ?? 0 },
      scene: { meshes, instanced, casters },
      profiler: this.drive?.prof.enabled ?? false,
    };
  }

  /** Telemetry snapshot for the HUD, debugging and automated tests. */
  getTelemetry() {
    return {
      ...this.drive.getTelemetry(),
      audio: this.drive.getAudioState(),
      graphics: { ...this.drive.getGraphicsState(), presets: Object.keys(GRAPHICS_DEFS) },
      input: { ...this.input.getState(), rumbleState: this.input.getRumbleState() },
      perf: {
        hudMs: +this.hudMs.toFixed(3),
        mapMs: +this.mapMs.toFixed(3),
        minimap: this.minimap?.stats ?? null,
        telemetryMs: +this.telemetryMs.toFixed(3),
        telemetry: this.telemetryOverlay?.stats ?? null,
      },
      mode: this.mode,
      garage: this.getGarageState(),
    };
  }

  getGarageState() {
    const s = this.store.state;
    const cfg = getCarConfig(s.selectedCarId);
    const custom = this.store.get(cfg.id);
    return {
      selectedCarId: s.selectedCarId,
      playMode: s.playMode,
      circuitId: s.circuitId,
      circuitName: getCircuitDef(s.circuitId).name,
      endlessModeId: s.endlessModeId,
      endlessName: getEndlessDef(s.endlessModeId).name,
      carName: cfg.name,
      cameraAngle: s.cameraAngle,
      autoRotate: s.autoRotate,
      customization: JSON.parse(JSON.stringify(custom)) as CarCustomization,
      specs: getCarSpecs(cfg, custom.setup.compound),
      raceMode: s.raceMode,
      difficulty: s.difficulty,
      qualifying: s.qualifying,
      controls: { ...s.controls },
      camera: { ...s.camera },
      accessibility: { ...s.accessibility },
      colourLook: s.colourLook,
      motionBlur: s.motionBlur,
      device: this.input.device,
      padConnected: this.input.padConnected,
      menuScreen: this.menuUI?.screen ?? 'main',
      paused: this.mode === 'paused',
      busy: this.busy,
      championship: loadChampionship(),
      yaw: this.garage?.getYaw() ?? 0,
    };
  }
}
