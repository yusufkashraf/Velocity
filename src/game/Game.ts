import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { Input } from '../engine/Input';
import { FixedLoop } from '../engine/FixedLoop';
import { DriveSession, FIXED_DT, CAMERA_NAMES } from './DriveSession';
import { GarageScene, GARAGE_CAMERAS } from '../garage/GarageScene';
import { GarageStore, type CarCustomization } from '../garage/GarageStore';
import { getCarSpecs } from '../garage/performance';
import { GarageUI, type GarageUIHandlers } from '../ui/GarageUI';
import { GRAPHICS_DEFS, graphicsDef, isGraphicsPreset } from '../systems/Graphics';
import { Hud } from '../ui/Hud';
import { getCarConfig } from '../vehicles/cars';
import type { CarModelOptions } from '../vehicles/CarModel';
import type { CarSetup, RimStyle } from '../vehicles/CarConfig';
import { CIRCUITS, getCircuitDef } from '../tracks/circuits';
import { ENDLESS_MODES, getEndlessDef, isEndlessId } from '../tracks/endlessModes';
import { isWeatherId, type WeatherId } from '../systems/Weather';
import { formatClock } from '../systems/TimeOfDay';

export { isEndlessId };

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
  private loop!: FixedLoop;
  private garageRoot!: HTMLElement;
  private hudRoot!: HTMLElement;
  mode: 'drive' | 'garage' = 'drive';

  private dragging = false;
  private lastPointerX = 0;
  private readonly onResize = () => this.resize();

  constructor(private readonly canvas: HTMLCanvasElement) {}

  async init(): Promise<void> {
    await RAPIER.init();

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
    this.store = new GarageStore();
    this.garageRoot = document.getElementById('garage')!;
    this.hudRoot = document.getElementById('hud')!;

    // ---- Drive session with the saved car, paint and setup ----
    const cfg = getCarConfig(this.store.state.selectedCarId);
    const custom = this.store.get(cfg.id);
    this.drive = new DriveSession(this.renderer);
    this.drive.init(cfg, this.modelOptions(custom), custom.setup, this.store.state.circuitId);
    this.drive.setWeather(this.store.state.weather, true);
    this.drive.setTime(this.store.state.timeOfDay, this.store.state.timeCycle);
    this.drive.setAudioSettings(this.store.state.audioVolume, this.store.state.audioMuted);
    this.applyGraphics();
    // Restore the saved endless mode (the init above always starts on the saved circuit)
    if (this.store.state.playMode === 'endless') {
      this.drive.setEndless(this.store.state.endlessModeId);
    }

    // ---- Garage scene + UI ----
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
      drive: () => this.closeGarage(),
    };
    this.garageUI = new GarageUI(this.garageRoot, this.store, handlers);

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
    );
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
    this.input?.dispose();
    this.garageUI?.dispose?.();
    this.drive?.dispose();
    this.garage?.dispose();
    this.renderer?.dispose();
  }

  // ---------------------------------------------------------------------------------------------
  // Mode switching
  // ---------------------------------------------------------------------------------------------

  openGarage(): void {
    if (this.mode === 'garage') return;
    this.drive.setAudioActive(false);
    // Sync the live car setup (e.g. gearbox mode toggled with M while driving) into the saved state
    const tel = this.drive.getTelemetry();
    const live = this.store.get(tel.carId);
    live.setup = { ...tel.setup };
    this.store.save();

    this.mode = 'garage';
    this.garageRoot.classList.remove('hidden');
    this.hudRoot.classList.add('hud-hidden');
    const cfg = getCarConfig(this.store.state.selectedCarId);
    const custom = this.store.get(cfg.id);
    this.garage.setCar(cfg, this.modelOptions(custom));
    this.garage.setCameraPreset(this.store.state.cameraAngle);
    this.garage.setAutoRotate(this.store.state.autoRotate);
    this.garageUI.refresh();
  }

  closeGarage(): void {
    if (this.mode === 'drive') return;
    this.mode = 'drive';
    this.drive.setAudioActive(true);
    this.garageRoot.classList.add('hidden');
    this.hudRoot.classList.remove('hud-hidden');
    const cfg = getCarConfig(this.store.state.selectedCarId);
    const custom = this.store.get(cfg.id);
    if (this.store.state.playMode === 'endless') {
      this.drive.setEndless(this.store.state.endlessModeId);
    } else {
      this.drive.setCircuit(this.store.state.circuitId);
    }
    this.drive.setWeather(this.store.state.weather, true);
    this.drive.setTime(this.store.state.timeOfDay, this.store.state.timeCycle);
    this.drive.setCar(cfg, this.modelOptions(custom), custom.setup, true);
    this.drive.cameraMode = 0;
  }

  /** Select the circuit race driven from now on (saved in the garage state). */
  selectCircuit(id: string): void {
    const def = getCircuitDef(id);
    this.store.state.playMode = 'circuit';
    this.store.state.circuitId = def.id;
    this.store.save();
    this.drive.setCircuit(def.id);
    this.garageUI.refresh();
  }

  /** Select the endless mode driven from now on (saved in the garage state). */
  selectEndless(id: string): void {
    const def = getEndlessDef(id);
    this.store.state.playMode = 'endless';
    this.store.state.endlessModeId = def.id;
    this.store.save();
    this.drive.setEndless(def.id);
    this.garageUI.refresh();
  }

  /** Select the weather (saved; endless modes change it on their own while driving). */
  setWeather(id: string): void {
    if (!isWeatherId(id)) return;
    this.store.state.weather = id as WeatherId;
    this.store.save();
    this.drive.setWeather(id, true);
    this.garageUI.refresh();
  }

  /** Fixed time of day (hours 0..24), saved; the clock freezes at this time unless the cycle is on. */
  setTimeOfDay(hours: number): void {
    if (!isFinite(hours)) return;
    const h = ((hours % 24) + 24) % 24;
    this.store.state.timeOfDay = h;
    this.store.save();
    this.drive.setTime(h, this.store.state.timeCycle);
    this.garageUI.refresh();
  }

  /** Turn the slow day/night cycle on or off (saved). */
  setTimeCycle(on: boolean): void {
    this.store.state.timeCycle = on;
    this.store.save();
    this.drive.setTime(this.store.state.timeOfDay, on);
    this.garageUI.refresh();
  }

  /** Graphics preset (Low / Medium / High / Ultra), saved; changes renderer state immediately. */
  setGraphics(id: string): void {
    if (!isGraphicsPreset(id)) return;
    this.store.state.graphics = id;
    this.store.save();
    this.applyGraphics();
    this.garageUI.refresh();
  }

  /** Master audio volume 0..1, saved. */
  setAudioVolume(v: number): void {
    if (!isFinite(v)) return;
    this.store.state.audioVolume = Math.max(0, Math.min(1, v));
    this.store.save();
    this.drive.setAudioSettings(this.store.state.audioVolume, this.store.state.audioMuted);
    this.garageUI.refresh();
  }

  /** Mute switch, saved. */
  setAudioMuted(m: boolean): void {
    this.store.state.audioMuted = m;
    this.store.save();
    this.drive.setAudioSettings(this.store.state.audioVolume, this.store.state.audioMuted);
    this.garageUI.refresh();
  }

  /** Push the saved graphics preset into the renderer, HUD vignette and the drive session. */
  private applyGraphics(): void {
    const def = graphicsDef(this.store.state.graphics);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, def.pixelRatio));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.drive.setGraphics(def.id);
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
    this.garage.setCar(cfg, this.modelOptions(custom));
    this.garageUI.refresh();
  }

  setPaint(color: number): void {
    const id = this.store.state.selectedCarId;
    const cfg = getCarConfig(id);
    const c = this.store.get(id);
    c.paint = color;
    // Remember the paint for future cars selected in this session only via the palette list
    void cfg;
    this.store.save();
    this.garage.setOptions(this.modelOptions(c));
    this.garageUI.refresh();
  }

  setWheelStyle(style: RimStyle): void {
    const c = this.store.get(this.store.state.selectedCarId);
    c.wheelStyle = style;
    this.store.save();
    this.garage.setOptions(this.modelOptions(c));
    this.garageUI.refresh();
  }

  setWheelColor(color: number): void {
    const c = this.store.get(this.store.state.selectedCarId);
    c.wheelColor = color;
    this.store.save();
    this.garage.setOptions(this.modelOptions(c));
    this.garageUI.refresh();
  }

  setSetup(partial: Partial<CarSetup>): void {
    const c = this.store.get(this.store.state.selectedCarId);
    c.setup = { ...c.setup, ...partial };
    // Keep brake bias inside the valid range (the physics clamps as well)
    c.setup.brakeBias = Math.max(0.45, Math.min(0.82, c.setup.brakeBias));
    this.store.save();
    this.garageUI.refresh();
  }

  resetSetup(): void {
    this.store.resetSetup(this.store.state.selectedCarId);
    this.garageUI.refresh();
  }

  setGarageCamera(index: number): void {
    const i = Math.max(0, Math.min(GARAGE_CAMERAS.length - 1, index));
    this.store.state.cameraAngle = i;
    this.store.save();
    this.garage.setCameraPreset(i);
    this.garageUI.refresh();
  }

  setGarageAutoRotate(on: boolean): void {
    this.store.state.autoRotate = on;
    this.store.save();
    this.garage.setAutoRotate(on);
    this.garageUI.refresh();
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
    this.garage.resize(w / Math.max(1, h));
  }

  private fixedUpdate(dt: number): void {
    if (this.input.consumePress('KeyG')) {
      this.toggleGarage();
      return;
    }
    if (this.mode === 'drive') {
      if (this.input.consumePress('KeyT')) {
        this.cycleCircuit();
        return;
      }
      this.drive.fixedUpdate(dt, this.input);
    }
  }

  private render(alpha: number, frameDt: number): void {
    if (this.mode === 'drive') {
      this.drive.render(alpha, frameDt);
      const t = this.drive.getTelemetry();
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
          invalid: t.invalid,
          invalidReason: t.invalidReason,
        },
        {
          circuit: t.circuitName,
          label: `${t.carName} · ${t.circuitName} · ${CAMERA_NAMES[this.drive.cameraMode]} camera`.toUpperCase(),
          conditions: `${formatClock(t.time.hours)}${t.time.cycle ? ' ↻' : ''} · ${t.weather.label.toUpperCase()}${t.time.headlights > 0.05 ? ' · LIGHTS' : ''}${t.damage.damagePct > 0 ? ` · DMG ${t.damage.damagePct}%` : ''}${t.damage.tyrePct > 0 ? ` · TYRE ${t.damage.tyrePct}%` : ''}`,
        },
        t.endless,
      );
    } else {
      this.garage.render(frameDt);
    }
    this.input.endFrame();
  }

  // ---------------------------------------------------------------------------------------------
  // Test / debug API
  // ---------------------------------------------------------------------------------------------

  /** Telemetry snapshot for the HUD, debugging and automated tests. */
  getTelemetry() {
    return {
      ...this.drive.getTelemetry(),
      audio: this.drive.getAudioState(),
      graphics: { ...this.drive.getGraphicsState(), presets: Object.keys(GRAPHICS_DEFS) },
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
      yaw: this.garage.getYaw(),
    };
  }
}
