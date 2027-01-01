import { CARS, DEFAULT_CAR_ID, getCarConfig } from '../vehicles/cars';
import { defaultSetup, type CarConfig, type CarSetup, type Compound, type RimStyle } from '../vehicles/CarConfig';
import { CIRCUITS, DEFAULT_CIRCUIT_ID } from '../tracks/circuits';
import { ENDLESS_IDS, type EndlessModeId } from '../tracks/endlessModes';
import { isWeatherId, type WeatherId } from '../systems/Weather';
import type { DifficultyId, RaceModeId } from '../systems/RaceSession';
import type { ColourLook, MirrorQuality } from '../systems/Graphics';

export type GraphicsPreset = 'low' | 'medium' | 'high' | 'ultra';
export const GRAPHICS_PRESETS: Array<{ id: GraphicsPreset; label: string }> = [
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
  { id: 'ultra', label: 'Ultra' },
];

/** Player customisation of one car. */
export interface CarCustomization {
  paint: number;
  wheelStyle: RimStyle;
  wheelColor: number;
  caliperColor: number;
  setup: CarSetup;
}

export type PlayMode = 'circuit' | 'endless';

/** Controls, camera and accessibility settings (saved with the garage state). */
/** Steering profile: auto switches with the device in use, or lock a profile. */
export type SteerProfile = 'auto' | 'keyboard' | 'gamepad';

export interface ControlsSettings {
  /** Steering profile: auto (keyboard or gamepad by active device) or a fixed profile */
  steerProfile: SteerProfile;
  /** Gamepad stick dead zone 0..0.4 */
  steerDeadZone: number;
  /** Gamepad stick sensitivity 0.5..1.5 */
  steerSensitivity: number;
  /** Keyboard steering ramp speed multiplier 0.5..1.5 */
  keyboardSensitivity: number;
  /** Keyboard steering ramps in and out instead of snapping */
  keyboardSmoothing: boolean;
  /** Rumble strength 0..1 */
  vibration: number;
}

export interface CameraSettings {
  /** Camera stiffness 0.5..1.6 (how fast the chase camera follows) */
  stiffness: number;
  /** Camera distance 0.8..1.3 */
  distance: number;
  /** Shake amount 0..1.5 (0 = off) */
  shake: number;
}

export const DEFAULT_CONTROLS: ControlsSettings = {
  steerProfile: 'auto',
  steerDeadZone: 0.08,
  steerSensitivity: 1,
  keyboardSensitivity: 1,
  keyboardSmoothing: true,
  vibration: 0.7,
};

export const DEFAULT_CAMERA: CameraSettings = {
  stiffness: 1,
  distance: 1,
  shake: 1,
};

export type GhostMode = 'off' | 'best';

/** Result of the built-in auto-quality benchmark (stored in settings). */
export interface BenchmarkResult {
  avgMs: number;
  low1Ms: number;
  fps: number;
  frames: number;
  preset: GraphicsPreset;
  scale: number;
}

export interface AccessibilitySettings {
  /** Speed-based field of view change (default on) */
  dynamicFov: boolean;
  /** Camera pull on hard braking / acceleration (default on) */
  cameraPull: boolean;
  /** Show the circuit minimap (default on) */
  minimap: boolean;
  /** Show the key / button hints (default on) */
  hints: boolean;
  /** HUD scale 0.85..1.25 */
  hudScale: number;
  /** High-contrast HUD (brighter panels and text) */
  highContrast: boolean;
  /** Reduce motion: no camera shake, no pull, no dynamic field of view */
  reduceMotion: boolean;
  /** Mirror quality preference: off, low (low-res, short view) or real; the graphics preset caps it */
  mirrorQuality: MirrorQuality;
  /** Ghost car: off, or the circuit's best lap recording */
  ghost: GhostMode;
  /** Telemetry overlay (tyre slip, pedals, g-forces): on / off */
  telemetry: boolean;
  /** Ambient life: birds, boats, foam and distant traffic */
  ambientLife: boolean;
}

export const DEFAULT_ACCESSIBILITY: AccessibilitySettings = {
  dynamicFov: true,
  cameraPull: true,
  minimap: true,
  hints: true,
  hudScale: 1,
  highContrast: false,
  reduceMotion: false,
  mirrorQuality: 'real',
  ghost: 'best',
  telemetry: false,
  ambientLife: true,
};

export interface GarageState {
  selectedCarId: string;
  circuitId: string;
  /** Circuit race or endless mode */
  playMode: PlayMode;
  endlessModeId: EndlessModeId;
  cameraAngle: number;
  autoRotate: boolean;
  cars: Record<string, CarCustomization>;
  /** Conditions and settings */
  weather: WeatherId;
  /** Fixed time of day in hours (0..24) */
  timeOfDay: number;
  /** Slow day/night cycle instead of a fixed time */
  timeCycle: boolean;
  graphics: GraphicsPreset;
  /** Resolution multiplier on top of the preset's pixel ratio (0.5 .. 1.5) */
  resolutionScale: number;
  /** Colour grading look: auto by time of day and weather, or a fixed look */
  colourLook: ColourLook;
  /** Camera motion blur (off by default, High / Ultra only) */
  motionBlur: boolean;
  /** Last auto-quality benchmark result, or null when it has not been run */
  benchmark: BenchmarkResult | null;
  audioVolume: number;
  audioMuted: boolean;
  /** Circuit play style: free practice or a race */
  raceMode: RaceModeId;
  /** AI difficulty for races */
  difficulty: DifficultyId;
  /** Qualifying lap before single / sprint races */
  qualifying: boolean;
  /** Gamepad, keyboard and vibration settings */
  controls: ControlsSettings;
  /** Chase camera feel */
  camera: CameraSettings;
  /** FOV, pull, minimap, hints, HUD scale, contrast, reduce motion */
  accessibility: AccessibilitySettings;
}

export const RIM_STYLES: Array<{ id: RimStyle; name: string }> = [
  { id: 'star', name: '5-spoke' },
  { id: 'mesh', name: 'Mesh' },
  { id: 'dish', name: 'Dish' },
];

export const RIM_COLORS: Array<{ name: string; value: number }> = [
  { name: 'Silver', value: 0x9aa0a8 },
  { name: 'Graphite', value: 0x3a3f47 },
  { name: 'Black', value: 0x15171b },
  { name: 'Gold', value: 0xc9a227 },
  { name: 'White', value: 0xe9ecef },
];

const STORAGE_KEY = 'velocity.garage.v1';

export function defaultCustomization(cfg: CarConfig): CarCustomization {
  return {
    paint: cfg.visuals.paint,
    wheelStyle: 'star',
    wheelColor: cfg.visuals.rim,
    caliperColor: cfg.visuals.caliper,
    setup: defaultSetup(cfg),
  };
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

function sanitizeCustomization(cfg: CarConfig, raw: unknown): CarCustomization {
  const def = defaultCustomization(cfg);
  if (!raw || typeof raw !== 'object') return def;
  const r = raw as Partial<CarCustomization>;
  const out = def;
  if (typeof r.paint === 'number' && isFinite(r.paint)) out.paint = r.paint;
  if (r.wheelStyle === 'star' || r.wheelStyle === 'mesh' || r.wheelStyle === 'dish') out.wheelStyle = r.wheelStyle;
  if (typeof r.wheelColor === 'number' && isFinite(r.wheelColor)) out.wheelColor = r.wheelColor;
  if (typeof r.caliperColor === 'number' && isFinite(r.caliperColor)) out.caliperColor = r.caliperColor;
  const s = r.setup as Partial<CarSetup> | undefined;
  if (s && typeof s === 'object') {
    if (typeof s.brakeBias === 'number' && isFinite(s.brakeBias)) out.setup.brakeBias = clamp(s.brakeBias, 0.45, 0.82);
    if (s.suspension === 'soft' || s.suspension === 'standard' || s.suspension === 'stiff') out.setup.suspension = s.suspension;
    if (s.compound === 'soft' || s.compound === 'medium' || s.compound === 'hard') out.setup.compound = s.compound as Compound;
    if (typeof s.abs === 'boolean') out.setup.abs = s.abs;
    if (typeof s.tc === 'boolean') out.setup.tc = s.tc;
    if (typeof s.esc === 'boolean') out.setup.esc = s.esc;
    if (s.transmission === 'auto' || s.transmission === 'manual') out.setup.transmission = s.transmission;
  }
  return out;
}

/** Loads and saves the garage state in localStorage. */
export class GarageStore {
  state: GarageState;

  constructor() {
    this.state = this.load();
  }

  private defaults(): GarageState {
    const cars: Record<string, CarCustomization> = {};
    for (const cfg of CARS) cars[cfg.id] = defaultCustomization(cfg);
    return {
      selectedCarId: DEFAULT_CAR_ID,
      circuitId: DEFAULT_CIRCUIT_ID,
      playMode: 'circuit',
      endlessModeId: 'highway',
      cameraAngle: 0,
      autoRotate: true,
      cars,
      weather: 'clear',
      timeOfDay: 10.5,
      timeCycle: false,
      graphics: 'high',
      resolutionScale: 1,
      colourLook: 'auto',
      motionBlur: false,
      benchmark: null,
      audioVolume: 0.7,
      audioMuted: false,
      raceMode: 'free',
      difficulty: 'normal',
      qualifying: false,
      controls: { ...DEFAULT_CONTROLS },
      camera: { ...DEFAULT_CAMERA },
      accessibility: { ...DEFAULT_ACCESSIBILITY },
    };
  }

  private load(): GarageState {
    const base = this.defaults();
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return base;
      const parsed = JSON.parse(raw) as Partial<GarageState>;
      if (typeof parsed.selectedCarId === 'string' && CARS.some((c) => c.id === parsed.selectedCarId)) {
        base.selectedCarId = parsed.selectedCarId;
      }
      if (typeof parsed.circuitId === 'string' && CIRCUITS.some((c) => c.id === parsed.circuitId)) {
        base.circuitId = parsed.circuitId;
      }
      if (parsed.playMode === 'circuit' || parsed.playMode === 'endless') base.playMode = parsed.playMode;
      if (typeof parsed.endlessModeId === 'string' && ENDLESS_IDS.includes(parsed.endlessModeId as EndlessModeId)) {
        base.endlessModeId = parsed.endlessModeId as EndlessModeId;
      }
      if (typeof parsed.cameraAngle === 'number' && parsed.cameraAngle >= 0 && parsed.cameraAngle < 4) {
        base.cameraAngle = Math.floor(parsed.cameraAngle);
      }
      if (typeof parsed.autoRotate === 'boolean') base.autoRotate = parsed.autoRotate;
      if (isWeatherId(parsed.weather)) base.weather = parsed.weather;
      if (typeof parsed.timeOfDay === 'number' && isFinite(parsed.timeOfDay)) {
        base.timeOfDay = ((parsed.timeOfDay % 24) + 24) % 24;
      }
      if (typeof parsed.timeCycle === 'boolean') base.timeCycle = parsed.timeCycle;
      if (parsed.graphics === 'low' || parsed.graphics === 'medium' || parsed.graphics === 'high' || parsed.graphics === 'ultra') {
        base.graphics = parsed.graphics;
      }
      if (typeof parsed.resolutionScale === 'number' && isFinite(parsed.resolutionScale)) {
        base.resolutionScale = clamp(parsed.resolutionScale, 0.5, 1.5);
      }
      if (parsed.colourLook === 'auto' || parsed.colourLook === 'neutral' || parsed.colourLook === 'warm' || parsed.colourLook === 'cool' || parsed.colourLook === 'cinematic') {
        base.colourLook = parsed.colourLook;
      }
      if (typeof parsed.motionBlur === 'boolean') base.motionBlur = parsed.motionBlur;
      const pb = parsed.benchmark as Partial<BenchmarkResult> | null | undefined;
      if (pb && typeof pb === 'object' && typeof pb.avgMs === 'number' && isFinite(pb.avgMs) && pb.avgMs > 0) {
        base.benchmark = {
          avgMs: pb.avgMs,
          low1Ms: typeof pb.low1Ms === 'number' && isFinite(pb.low1Ms) ? pb.low1Ms : pb.avgMs,
          fps: typeof pb.fps === 'number' && isFinite(pb.fps) ? pb.fps : 1000 / pb.avgMs,
          frames: typeof pb.frames === 'number' && isFinite(pb.frames) ? pb.frames : 0,
          preset: typeof pb.preset === 'string' && ['low', 'medium', 'high', 'ultra'].includes(pb.preset) ? (pb.preset as GraphicsPreset) : base.graphics,
          scale: typeof pb.scale === 'number' && isFinite(pb.scale) ? clamp(pb.scale, 0.5, 1.5) : 1,
        };
      }
      if (typeof parsed.audioVolume === 'number' && isFinite(parsed.audioVolume)) {
        base.audioVolume = clamp(parsed.audioVolume, 0, 1);
      }
      if (typeof parsed.audioMuted === 'boolean') base.audioMuted = parsed.audioMuted;
      if (parsed.raceMode === 'free' || parsed.raceMode === 'single' || parsed.raceMode === 'sprint' || parsed.raceMode === 'championship') {
        base.raceMode = parsed.raceMode;
      }
      if (parsed.difficulty === 'easy' || parsed.difficulty === 'normal' || parsed.difficulty === 'hard' || parsed.difficulty === 'expert') {
        base.difficulty = parsed.difficulty;
      }
      if (typeof parsed.qualifying === 'boolean') base.qualifying = parsed.qualifying;
      const pc = parsed.controls as Partial<ControlsSettings> | undefined;
      if (pc && typeof pc === 'object') {
        if (pc.steerProfile === 'auto' || pc.steerProfile === 'keyboard' || pc.steerProfile === 'gamepad') base.controls.steerProfile = pc.steerProfile;
        if (typeof pc.steerDeadZone === 'number' && isFinite(pc.steerDeadZone)) base.controls.steerDeadZone = clamp(pc.steerDeadZone, 0, 0.4);
        if (typeof pc.steerSensitivity === 'number' && isFinite(pc.steerSensitivity)) base.controls.steerSensitivity = clamp(pc.steerSensitivity, 0.5, 1.5);
        if (typeof pc.keyboardSensitivity === 'number' && isFinite(pc.keyboardSensitivity)) base.controls.keyboardSensitivity = clamp(pc.keyboardSensitivity, 0.5, 1.5);
        if (typeof pc.keyboardSmoothing === 'boolean') base.controls.keyboardSmoothing = pc.keyboardSmoothing;
        if (typeof pc.vibration === 'number' && isFinite(pc.vibration)) base.controls.vibration = clamp(pc.vibration, 0, 1);
      }
      const pcm = parsed.camera as Partial<CameraSettings> | undefined;
      if (pcm && typeof pcm === 'object') {
        if (typeof pcm.stiffness === 'number' && isFinite(pcm.stiffness)) base.camera.stiffness = clamp(pcm.stiffness, 0.5, 1.6);
        if (typeof pcm.distance === 'number' && isFinite(pcm.distance)) base.camera.distance = clamp(pcm.distance, 0.8, 1.3);
        if (typeof pcm.shake === 'number' && isFinite(pcm.shake)) base.camera.shake = clamp(pcm.shake, 0, 1.5);
      }
      const pa = parsed.accessibility as Partial<AccessibilitySettings> | undefined;
      if (pa && typeof pa === 'object') {
        if (typeof pa.dynamicFov === 'boolean') base.accessibility.dynamicFov = pa.dynamicFov;
        if (typeof pa.cameraPull === 'boolean') base.accessibility.cameraPull = pa.cameraPull;
        if (typeof pa.minimap === 'boolean') base.accessibility.minimap = pa.minimap;
        if (typeof pa.hints === 'boolean') base.accessibility.hints = pa.hints;
        if (typeof pa.hudScale === 'number' && isFinite(pa.hudScale)) base.accessibility.hudScale = clamp(pa.hudScale, 0.85, 1.25);
        if (typeof pa.highContrast === 'boolean') base.accessibility.highContrast = pa.highContrast;
        if (typeof pa.reduceMotion === 'boolean') base.accessibility.reduceMotion = pa.reduceMotion;
        if (pa.mirrorQuality === 'off' || pa.mirrorQuality === 'low' || pa.mirrorQuality === 'real') base.accessibility.mirrorQuality = pa.mirrorQuality;
        if (pa.ghost === 'off' || pa.ghost === 'best') base.accessibility.ghost = pa.ghost;
        if (typeof pa.telemetry === 'boolean') base.accessibility.telemetry = pa.telemetry;
        if (typeof pa.ambientLife === 'boolean') base.accessibility.ambientLife = pa.ambientLife;
      }
      if (parsed.cars && typeof parsed.cars === 'object') {
        for (const cfg of CARS) {
          base.cars[cfg.id] = sanitizeCustomization(cfg, (parsed.cars as Record<string, unknown>)[cfg.id]);
        }
      }
    } catch {
      // Corrupt or unavailable storage: fall back to defaults.
    }
    return base;
  }

  save(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      // Storage full or unavailable: the garage still works for this session.
    }
  }

  get(carId: string): CarCustomization {
    if (!this.state.cars[carId]) {
      this.state.cars[carId] = defaultCustomization(getCarConfig(carId));
    }
    return this.state.cars[carId];
  }

  resetSetup(carId: string): void {
    const cfg = getCarConfig(carId);
    const c = this.get(carId);
    c.setup = defaultSetup(cfg);
    this.save();
  }
}
