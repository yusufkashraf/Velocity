import * as THREE from 'three';
import { KEYBOARD_LOCK } from '../engine/Input';
import RAPIER from '@dimforge/rapier3d';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Input } from '../engine/Input';
import type { SurfaceDef } from '../engine/Surface';
import { Car, type CarInput } from '../vehicles/Car';
import { CarModel, type CarModelOptions } from '../vehicles/CarModel';
import type { CarConfig, CarSetup } from '../vehicles/CarConfig';
import { getCarConfig } from '../vehicles/cars';
import { Track } from '../tracks/Track';
import { EndlessRoad } from '../tracks/EndlessRoad';
import { EndlessRun } from '../systems/EndlessRun';
import { getEndlessDef, type EndlessModeId } from '../tracks/endlessModes';
import { DEFAULT_CIRCUIT_ID, getCircuitDef, type TrackPalette } from '../tracks/circuits';
import { ChaseCamera, type CameraFeel } from '../cameras/ChaseCamera';
import { LapTimer } from '../systems/LapTimer';
import {
  blendWeather,
  getWeatherDef,
  NEUTRAL_WEATHER,
  nextAutoWeather,
  weatherStateOf,
  type WeatherId,
  type WeatherState,
} from '../systems/Weather';
import { WeatherFx } from '../fx/WeatherFx';
import { Effects, type WheelFx } from '../fx/Effects';
import { GameAudio, type OtherCarFrame } from '../systems/Audio';
import { panelForBodyLocal, VehicleCondition, type HitInfo, type HitResult, type PanelId } from '../systems/Damage';
import { DebrisSystem, type DetachedPartSpec } from '../systems/Debris';
import { GRAPHICS_DEFS, type ColourLook, type GraphicsDef, type MirrorQuality } from '../systems/Graphics';
import { NOISE_GLSL } from '../fx/noise';
import { Profiler } from '../systems/Profiler';
import { Mirrors } from '../fx/Mirrors';
import { PostFx } from '../fx/PostFx';
import { WindscreenFx } from '../fx/WindscreenFx';
import { RoadFx } from '../fx/RoadFx';
import { AmbientLife } from '../fx/AmbientLife';
import { GhostCar } from '../fx/Ghost';
import {
  FrameRecorder,
  TraceRecorder,
  loadCarTrace,
  loadGhostRecording,
  saveBestGhost,
  saveCarTrace,
  traceTimeAt,
  type LapTraceRec,
} from '../systems/GhostStore';
import type { GhostMode, GraphicsPreset } from '../garage/GarageStore';
import { CYCLE_HOURS_PER_SECOND, sunAt } from '../systems/TimeOfDay';
import { buildRacingLine, type RacingLine } from '../systems/RacingLine';
import {
  RaceDirector,
  defaultGrid,
  gridFromQualifying,
  AI_DRIVERS,
  AI_SKILLS,
  PLAYER_ID,
  PLAYER_NAME,
  type DifficultyId,
  type GridSlot,
  type Opponent,
  type RaceModeId,
  type RaceResultRow,
} from '../systems/RaceSession';
import { difficultyDef } from '../systems/AiDriver';

export const FIXED_DT = 1 / 120;

/** The car is rescued when its origin drops this far below the road/track surface (m). */
const FALL_MARGIN = 5;

/** Small deterministic RNG for the endless weather schedule */
function rng32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 0 = far chase, 1 = close chase, 2 = cockpit, 3 = hood, 4 = circuit overview */
export type CameraMode = 0 | 1 | 2 | 3 | 4;
export const CAMERA_NAMES = ['Chase', 'Close chase', 'Cockpit', 'Hood', 'Overview'];

const SKY_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SKY_FRAG = /* glsl */ `
  varying vec3 vDir;
  uniform vec3 topColor;
  uniform vec3 horizonColor;
  uniform vec3 bottomColor;
  uniform vec3 sunDir;
  uniform vec3 sunTint;
  uniform vec3 cloudLit;
  uniform vec3 cloudShade;
  uniform float sunPower;
  uniform float cloudCover;
  uniform float cloudTime;
  uniform float grey;
  uniform float starPower;
  uniform float shaftPower;
  uniform float phys;
  uniform vec3 physSunDir;
  uniform float rayStrength;
  uniform float haze;
  uniform float nightK;
  ${NOISE_GLSL}
  float hash21(vec2 p) { return vHash21(p); }
  float vnoise(vec2 p) { return vNoise(p); }
  float fbm(vec2 p) { return vFbm(p); }
  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;
    // Three-stop dome: a thin haze band at the horizon, blue above and a deeper zenith
    float hh = clamp(h, 0.0, 1.0);
    vec3 col = mix(horizonColor, topColor, smoothstep(0.0, 0.30, hh) * 0.72 + pow(hh, 0.55) * 0.28);
    col = mix(col, horizonColor, exp(-hh * 16.0) * 0.4);
    col = mix(col, bottomColor, smoothstep(0.0, -0.22, h));
    vec3 gradCol = col;
    // Physical Rayleigh / Mie sky (Medium and up): sun height drives the colour, so dawn and
    // dusk warm up, the horizon glows and blue hour falls off into a deep twilight blue.
    if (phys > 0.5) {
      vec3 sd = normalize(physSunDir);
      float mu = dot(d, sd);
      float sy = sd.y;
      float sunUp = smoothstep(-0.12, 0.06, sy);
      float vMass = min(1.0 / (max(h, 0.0) + 0.08), 12.0);
      float sMass = min(1.0 / (max(sy, 0.0) + 0.08), 12.0);
      vec3 betaR = vec3(5.8, 13.5, 33.1) * 0.075;
      vec3 betaM = vec3(0.04, 0.038, 0.034);
      vec3 transView = exp(-(betaR + betaM) * vMass);
      vec3 transSun = exp(-(betaR + betaM) * sMass * 0.18);
      float phaseR = 0.0596831 * (1.0 + mu * mu);
      float g = 0.76;
      float phaseM = 0.1193662 * ((1.0 - g * g) * (1.0 + mu * mu)) / ((2.0 + g * g) * pow(max(1.0 + g * g - 2.0 * g * mu, 0.0001), 1.5));
      vec3 scatR = (1.0 - transView) * (betaR / (betaR + betaM));
      vec3 scatM = (1.0 - exp(-betaM * vMass)) * phaseM * 2.4;
      vec3 sunCol = vec3(1.0, 0.97, 0.92) * 24.0 * transSun;
      vec3 sky = (scatR * (phaseR * 2.5 + 0.30) + scatM) * sunCol * 0.035;
      // Twilight / blue hour floor and cool zenith when the sun is low
      vec3 twi = vec3(0.015, 0.024, 0.055) * (0.45 + 0.55 * smoothstep(-0.25, 0.02, sy));
      vec3 coolZenith = vec3(0.02, 0.05, 0.12) * clamp(1.0 - sy * 3.0, 0.0, 1.0) * smoothstep(0.08, 0.7, h);
      vec3 physCol = sky * sunUp + twi * (1.0 - sunUp) + coolZenith * sunUp;
      // Haze forward scattering near the sun (Mie lobe)
      float hz = haze * (pow(max(mu, 0.0), 8.0) * 0.6 + pow(max(mu, 0.0), 48.0) * 0.9);
      physCol += sunCol * hz * 0.018 * sunUp;
      if (h < 0.0) physCol = mix(physCol, bottomColor * (0.25 + 0.75 * sunUp), smoothstep(0.0, -0.22, h));
      // The physical sun is clamped above the horizon for the day look, so fade the Rayleigh
      // sky into the palette night gradient as night falls: endless modes and circuits share the
      // same dark night sky and fog instead of a bright blue night.
      col = mix(physCol, gradCol, clamp(nightK, 0.0, 1.0));
    }
    // Stars (night)
    if (starPower > 0.01 && h > 0.02) {
      vec2 sp = d.xz / (d.y + 0.45) * 52.0;
      vec2 cell = floor(sp);
      float r = hash21(cell);
      vec2 off = (vec2(hash21(cell + 3.0), hash21(cell + 7.0)) - 0.5) * 0.5;
      float star = step(0.991, r) * smoothstep(0.09, 0.0, length(fract(sp) - 0.5 - off));
      col += vec3(0.82, 0.9, 1.0) * star * starPower * 1.5 * smoothstep(0.02, 0.25, h);
    }
    // Sun / moon disc and glow
    float s = max(dot(d, normalize(sunDir)), 0.0);
    col += sunTint * (pow(s, 420.0) * sunPower + pow(s, 10.0) * sunPower * 0.08);
    // Clouds on a dome projection
    if (cloudCover > 0.01) {
      float fade = smoothstep(0.004, 0.14, h);
      vec2 uv = d.xz / (max(d.y, 0.0) + 0.13) * 0.72 + vec2(cloudTime * 0.35, cloudTime * 0.12);
      // Domain-warped cumulus billows with brighter sun-facing flanks and shaded bases
      vec2 wq = vec2(fbm(uv * 0.55 + 3.7), fbm(uv * 0.55 + 9.1));
      float c = fbm(uv * 1.1 + wq * 0.85);
      float cov = smoothstep(1.0 - cloudCover, 1.0 - cloudCover + 0.24, c);
      float shade = fbm(uv * 2.2 + wq * 1.3 + vec2(0.42, 0.27));
      float lit = clamp(pow(shade, 0.85) * 1.25 + (c - 0.5) * 0.35 + 0.12, 0.0, 1.0);
      vec3 ccol = mix(cloudShade, cloudLit, lit);
      ccol += sunTint * pow(s, 6.0) * 0.9 * (1.0 - cloudCover * 0.6);
      col = mix(col, ccol, cov * fade * 0.95);
    }
    // Light shafts: streaky glow rays around the sun, shown when fog scatters the light
    if (shaftPower > 0.01 && h > -0.02) {
      vec3 sd = normalize(sunDir);
      float ang = acos(clamp(dot(d, sd), -1.0, 1.0));
      vec3 sx = normalize(cross(vec3(0.0, 1.0, 0.0), sd) + vec3(0.0001));
      vec3 sy = cross(sd, sx);
      float a = atan(dot(d, sy), dot(d, sx));
      float rays = fbm(vec2(a * 3.0 + 4.0, ang * 1.5)) * 0.62 + fbm(vec2(a * 7.0, ang * 0.7 + 3.0)) * 0.38;
      float smask = smoothstep(1.5, 0.12, ang) * smoothstep(0.015, 0.28, ang) * smoothstep(-0.03, 0.1, h);
      col += sunTint * shaftPower * rays * smask * 0.9;
      if (rayStrength > 0.01) col += sunTint * rayStrength * pow(rays, 1.4) * smask * 1.2;
    }
    // Weather wash: desaturate and slightly darken
    float lum = dot(col, vec3(0.299, 0.587, 0.114));
    col = mix(col, vec3(lum) * vec3(0.9, 0.94, 1.0), grey);
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * Driving scene: physics world, active circuit, active car and camera.
 * Owns its own THREE.Scene; the Game owns the renderer and the loop.
 */
export class DriveSession {
  readonly scene = new THREE.Scene();
  private world!: RAPIER.World;
  private track!: Track;
  private circuitLive = false;
  private road: EndlessRoad | null = null;
  private run: EndlessRun | null = null;
  private speedHist: number[] = [];
  private crashCooldown = 0;
  private stuckTimer = 0;
  private throttleHeld = false;
  private car!: Car;
  private model!: CarModel;
  private readonly chase = new ChaseCamera(1);
  private timer!: LapTimer;
  private sun!: THREE.DirectionalLight;
  private hemi!: THREE.HemisphereLight;
  private sky!: THREE.Mesh;
  private skyMat!: THREE.ShaderMaterial;
  private cockpitLight!: THREE.PointLight;
  private headlights: THREE.SpotLight[] = [];
  private headlightTargets: THREE.Object3D[] = [];
  private readonly sunDir = new THREE.Vector3(0.52, 0.62, 0.38).normalize();
  private readonly skyPos = new THREE.Vector3();

  // ---- Weather ----
  private fx!: WeatherFx;
  private carFx!: Effects;
  private audio!: GameAudio;
  private lastThrottle = 0;
  private impactAcc = 0;
  private readonly condition = new VehicleCondition();
  // ---- Damage visuals (Phase 13): impact direction, detached parts, debris ----
  private debris!: DebrisSystem;
  private readonly impactVec = new THREE.Vector3();
  private wallHitLocal: [number, number, number] | null = null;
  private readonly _velBefore = new THREE.Vector3();
  private readonly _qInv = new THREE.Quaternion();
  private readonly _hitLocal = new THREE.Vector3();
  private readonly _fxPoint = new THREE.Vector3();
  private readonly _fxDir = new THREE.Vector3();
  private readonly _partPos = new THREE.Vector3();
  private readonly _partQuat = new THREE.Quaternion();
  private readonly _partVel = new THREE.Vector3();
  private readonly _angZero = new THREE.Vector3();
  private wallCooldown = 0;
  private shadowExtent = 55;
  private gfxDef: GraphicsDef = GRAPHICS_DEFS.high;
  private readonly _shR = new THREE.Vector3();
  private readonly _shU = new THREE.Vector3();
  private readonly _shT = new THREE.Vector3();
  private readonly _shUp = new THREE.Vector3(0, 1, 0);
  private readonly wx: WeatherState = { ...NEUTRAL_WEATHER };
  private readonly wxFrom: WeatherState = { ...NEUTRAL_WEATHER };
  private readonly wxTo: WeatherState = { ...NEUTRAL_WEATHER };
  private wxT = 1;
  private selectedWeather: WeatherId = 'clear';
  private weatherAuto = false;
  private weatherTimer = 0;
  private readonly weatherRng = rng32(0x5eed1234);
  private wetnessApplied = -1;
  private cloudTime = 0;
  // Base palette values of the active theme (set by applyTheme)
  private readonly baseTop = new THREE.Color();
  private readonly baseHorizon = new THREE.Color();
  private readonly baseBottom = new THREE.Color();
  private readonly baseFog = new THREE.Color();
  private readonly baseSun = new THREE.Color();
  private readonly baseHemiSky = new THREE.Color();
  private readonly baseHemiGround = new THREE.Color();
  private baseFogNear = 200;
  private baseFogFar = 1250;
  private baseSunIntensity = 3.1;
  private baseHemiIntensity = 0.85;
  private baseExposure = 1.05;
  private readonly skyTopNow = new THREE.Color();
  private readonly skyHorizonNow = new THREE.Color();
  private readonly skyBottomNow = new THREE.Color();
  private readonly fogNow = new THREE.Color();
  private readonly cloudLit = new THREE.Color();
  private readonly cloudShade = new THREE.Color();
  private fogNearNow = 200;
  private fogFarNow = 1250;
  private hemiIntensityNow = 0.85;
  private sunIntensityNow = 3.1;
  private exposureNow = 1.05;
  private readonly _c1 = new THREE.Color();
  private readonly _c2 = new THREE.Color();
  private readonly _c3 = new THREE.Color();
  private readonly _c4 = new THREE.Color();

  // ---- Time of day ----
  private timeHours = 10.5;
  private timeCycle = false;
  // ---- Race (AI field + rules) ----
  private race: RaceDirector | null = null;
  private line: RacingLine | null = null;
  private raceLineCircuit = '';
  private raceTimerStarted = false;
  /** Qualifying: the race director runs with only the player on a 1-lap run */
  private qualifyingRun = false;
  private qualifyingDifficulty: DifficultyId = 'normal';
  private nightLevelNow = 0;
  private dayKNow = 1;
  private sunElevationNow = 1;
  private lampApplied = -1;
  private headKNow = 0;
  private readonly nightTopC = new THREE.Color(0x060a16);
  private readonly nightHorizonC = new THREE.Color(0x121b30);
  private readonly nightBottomC = new THREE.Color(0x080b12);
  private readonly nightFogC = new THREE.Color(0x0f141e);
  private readonly nightHemiSkyC = new THREE.Color(0x283654);
  private readonly nightHemiGroundC = new THREE.Color(0x10141a);
  private readonly nightSunC = new THREE.Color(0xcfdcff);
  private coneMat!: THREE.MeshBasicMaterial;
  private readonly headlightCones: THREE.Mesh[] = [];
  private cockpitLightBase = 1.6;
  private readonly disposables: Array<{ dispose(): void }> = [];

  // ---- Environment realism (Phase 10) ----
  private mirrors!: Mirrors;
  private postFx!: PostFx;
  private windscreen!: WindscreenFx;
  private roadFx!: RoadFx;
  private ambient!: AmbientLife;
  private gradeEl: HTMLElement | null = null;
  private gradeKey = '';
  private duskNow = 0;
  private envUser: { mirrorQuality: MirrorQuality; ambientLife: boolean; colourLook: ColourLook; motionBlur: boolean } = { mirrorQuality: 'real', ambientLife: true, colourLook: 'auto', motionBlur: false };
  private readonly physSunDir = new THREE.Vector3(0, 1, 0);
  private readonly curViewProj = new THREE.Matrix4();
  private readonly invViewProj = new THREE.Matrix4();
  private prevViewProj: THREE.Matrix4 | null = null;
  /** Set on teleports, respawns and camera-mode switches: motion blur must not reproject across the cut. */
  private camCutPending = false;
  private readonly _prevCamPos = new THREE.Vector3();
  private readonly _prevCamDir = new THREE.Vector3(0, 0, -1);
  private hasPrevCam = false;
  private readonly _sunProj = new THREE.Vector3();
  private readonly _camFwd = new THREE.Vector3();
  private gradeLookNow = 'neutral';
  private readonly gradePresets: Record<string, { exposure: number; contrast: number; saturation: number; lift: [number, number, number]; gain: [number, number, number]; tint: [number, number, number] }> = {
    neutral: { exposure: 1.0, contrast: 1.04, saturation: 1.06, lift: [0, 0, 0], gain: [1, 1, 1], tint: [1, 1, 1] },
    warm: { exposure: 1.0, contrast: 1.05, saturation: 1.10, lift: [0.012, 0.004, 0.0], gain: [1.05, 1.0, 0.93], tint: [1.05, 1.0, 0.93] },
    cool: { exposure: 1.0, contrast: 1.06, saturation: 0.96, lift: [0.0, 0.004, 0.012], gain: [0.96, 1.0, 1.06], tint: [0.93, 1.0, 1.07] },
    cinematic: { exposure: 0.98, contrast: 1.13, saturation: 0.92, lift: [0.0, 0.010, 0.022], gain: [1.05, 1.0, 0.94], tint: [1, 1, 1] },
  };
  private lapsCarCounted = 0;
  // ---- Hot-lap tools (Phase 11): ghost, live delta, g-forces ----
  private ghost!: GhostCar;
  private ghostMode: GhostMode = 'best';
  private telemetryOn = false;
  private ghostBaseVisible = false;
  private readonly ghostRec = new FrameRecorder();
  private readonly traceRec = new TraceRecorder();
  private sessionBestTrace: LapTraceRec | null = null;
  private sessionBestCar = '';
  private sessionBestLap: number | null = null;
  private deltaTrace: LapTraceRec | null = null;
  private deltaRef: 'best' | 'session' | null = null;
  private deltaValue: number | null = null;
  private deltaTick = 0;
  private lapSeen = 0;
  private gLat = 0;
  private gLong = 0;
  private hasPrevVel = false;
  private readonly prevVel = new THREE.Vector3();
  private readonly _gq = new THREE.Quaternion();
  private readonly _vel = new THREE.Vector3();
  private readonly perfNow = {
    mirrorCalls: 0,
    mirrorTris: 0,
    mirrorMs: 0,
    mainCalls: 0,
    mainTris: 0,
    renderCalls: 0,
    renderTris: 0,
    renderMs: 0,
    postCalls: 0,
    totalMs: 0,
  };

  /** Phase 14 profiler: per-system timings and draw-call attribution (off unless enabled). */
  readonly prof = new Profiler();
  /** Add elapsed time to a profiler phase; returns the new mark. No cost when profiling is off. */
  private lapProf(name: string, since: number): number {
    if (!this.prof.enabled) return since;
    const n = performance.now();
    this.prof.add(name, n - since);
    return n;
  }

  private cfg!: CarConfig;
  private cameraFov = 58;
  // ---- Feel: rumble + camera shake inputs ----
  private rumbleStrong = 0;
  private rumbleWeak = 0;
  private rumblePulseS = 0;
  private rumblePulseW = 0;
  private rumblePulseMs = 0;
  private kerbLevel = 0;
  private mapTrackId = '';
  private mapPts: number[][] = [];
  private mapBounds = { minX: -1, maxX: 1, minZ: -1, maxZ: 1 };
  private readonly _mapF = new THREE.Vector3();
  private sampleIdx = 0;
  private lateral = 0;
  /** Safety-net rescues (fell below the road or track surface) since the session started. */
  fallRescues = 0;
  private simTime = 0;
  private physicsMs = 0;
  private readonly carPos = new THREE.Vector3();
  private readonly carQuat = new THREE.Quaternion();
  private readonly surfaceOfBound = (handle: number): SurfaceDef =>
    this.road ? this.road.surfaceOf(handle) : this.track.surfaceOf(handle);
  private readonly onResize = () => this.resize();
  private readonly _fwd = new THREE.Vector3();
  private readonly _look = new THREE.Vector3();
  cameraMode: CameraMode = 0;
  circuitId = DEFAULT_CIRCUIT_ID;

  constructor(private readonly renderer: THREE.WebGLRenderer) {}

  init(cfg: CarConfig, options: CarModelOptions, setup: CarSetup, circuitId = DEFAULT_CIRCUIT_ID): void {
    // ---- Scene ----
    this.scene.fog = new THREE.Fog(0xbcd4e8, 200, 1250);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = envTex;
    this.scene.environmentIntensity = 0.55;
    pmrem.dispose();

    this.skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        topColor: { value: new THREE.Color(0x1a4ea6) },
        horizonColor: { value: new THREE.Color(0xbcd8f0) },
        bottomColor: { value: new THREE.Color(0x8fa3b5) },
        sunDir: { value: this.sunDir.clone() },
        sunTint: { value: new THREE.Color(1.0, 0.86, 0.62) },
        sunPower: { value: 2.4 },
        cloudLit: { value: new THREE.Color(0xffffff) },
        cloudShade: { value: new THREE.Color(0x8a94a0) },
        cloudCover: { value: 0.06 },
        cloudTime: { value: 0 },
        grey: { value: 0 },
        starPower: { value: 0 },
        shaftPower: { value: 0 },
        phys: { value: 0 },
        physSunDir: { value: new THREE.Vector3(0, 1, 0) },
        rayStrength: { value: 0 },
        haze: { value: 0.35 },
        nightK: { value: 0 },
      },
    });
    const skyGeo = new THREE.SphereGeometry(2600, 32, 16);
    this.sky = new THREE.Mesh(skyGeo, this.skyMat);
    this.sky.frustumCulled = false;
    this.scene.add(this.sky);

    // Weather particles (rain, snow, splashes) and car effects (smoke, dust, sparks, marks)
    this.fx = new WeatherFx();
    this.scene.add(this.fx.group);
    this.carFx = new Effects();
    this.scene.add(this.carFx.group);
    this.audio = new GameAudio();

    // Environment realism systems (mirrors, post / bloom, windscreen rain, road reaction, ambient life)
    this.mirrors = new Mirrors(this.scene);
    this.windscreen = new WindscreenFx();
    this.postFx = new PostFx(this.windscreen.uniforms);
    this.roadFx = new RoadFx();
    this.scene.add(this.roadFx.group);
    this.ambient = new AmbientLife();
    this.scene.add(this.ambient.group);
    this.ghost = new GhostCar(this.scene);
    this.gradeEl = document.getElementById('grade');
    this.renderer.info.autoReset = false;
    this.prof.attach(this.renderer);

    this.hemi = new THREE.HemisphereLight(0xaecbff, 0x51603f, 0.85);
    this.scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(0xfff0d8, 3.1);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -55;
    sc.right = 55;
    sc.top = 55;
    sc.bottom = -55;
    sc.near = 1;
    sc.far = 320;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    // Soft fill light for the cockpit camera
    this.cockpitLight = new THREE.PointLight(0xfff1dd, 0, 3.5, 2);
    this.scene.add(this.cockpitLight);

    // Headlights for night driving
    for (let i = 0; i < 2; i++) {
      const light = new THREE.SpotLight(0xf2f6ff, 0, 95, 0.6, 0.65, 1.15);
      light.castShadow = false;
      const target = new THREE.Object3D();
      this.scene.add(light, target);
      light.target = target;
      this.headlights.push(light);
      this.headlightTargets.push(target);
    }
    // Soft additive light cones so the beams are visible in the air at night and in fog
    const coneGeo = new THREE.ConeGeometry(3.4, 17, 14, 1, true);
    coneGeo.translate(0, -8.5, 0);
    coneGeo.rotateX(Math.PI / 2);
    this.coneMat = new THREE.MeshBasicMaterial({
      color: 0xfff1cf,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      fog: true,
    });
    this.disposables.push(coneGeo, this.coneMat);
    for (let i = 0; i < 2; i++) {
      const cone = new THREE.Mesh(coneGeo, this.coneMat);
      cone.frustumCulled = false;
      cone.renderOrder = 6;
      cone.visible = false;
      this.scene.add(cone);
      this.headlightCones.push(cone);
    }

    // ---- Physics world + circuit ----
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = FIXED_DT;
    // Detached car parts: rigid bodies in the same physics world
    this.debris = new DebrisSystem(this.world);
    this.debris.setMaxParts(this.gfxDef.maxDebrisParts);
    this.scene.add(this.debris.group);
    this.circuitId = circuitId;
    this.track = new Track(this.world, circuitId);
    this.circuitLive = true;
    this.scene.add(this.track.group);
    this.timer = this.makeTimer();
    this.applyTheme();
    this.roadFx.setTrack(this.track, null);
    this.ambient.setTrack(this.track);
    this.setCar(cfg, options, setup);
    this.loadGhostForCircuit();

    window.addEventListener('resize', this.onResize);
    this.resize();
  }

  private makeTimer(): LapTimer {
    return new LapTimer({
      trackId: this.track.id,
      sampleCount: this.track.sampleCount,
      spacing: this.track.spacing,
      halfWidth: this.track.halfWidth,
      kerbWidth: this.track.kerbWidth,
      sectors: this.track.def.sectors,
    });
  }

  /** Palette of the active circuit or endless mode. */
  private palette(): TrackPalette {
    return this.road ? this.road.def.palette : this.track.def.palette;
  }

  /** Apply the active circuit's / endless mode's base palette (colour grading in refreshLook). */
  private applyTheme(): void {
    const pal = this.palette();
    if (pal.night) {
      // Night-themed circuits keep their own colours for the night look; daytime uses a normal day sky
      this.nightTopC.setHex(pal.skyTop);
      this.nightHorizonC.setHex(pal.skyHorizon);
      this.nightBottomC.setHex(pal.skyBottom);
      this.nightFogC.setHex(pal.fogColor);
      this.nightHemiSkyC.setHex(pal.hemiSky);
      this.nightHemiGroundC.setHex(pal.hemiGround);
      this.baseTop.setHex(0x1a4ea6);
      this.baseHorizon.setHex(0xbcd8f0);
      this.baseBottom.setHex(0x8fa3b5);
      this.baseFog.setHex(0xbcd4e8);
      this.baseSun.setHex(0xfff0d8);
      this.baseHemiSky.setHex(0xaecbff);
      this.baseHemiGround.setHex(0x51603f);
      this.baseFogNear = 220;
      this.baseFogFar = 1400;
      this.baseSunIntensity = 3.1;
      this.baseHemiIntensity = 0.85;
      this.baseExposure = 1.05;
    } else {
      this.baseTop.setHex(pal.skyTop);
      this.baseHorizon.setHex(pal.skyHorizon);
      this.baseBottom.setHex(pal.skyBottom);
      this.baseFog.setHex(pal.fogColor);
      this.baseSun.setHex(pal.sunColor);
      this.baseHemiSky.setHex(pal.hemiSky);
      this.baseHemiGround.setHex(pal.hemiGround);
      this.baseFogNear = pal.fogNear;
      this.baseFogFar = pal.fogFar;
      this.baseSunIntensity = pal.sunIntensity;
      this.baseHemiIntensity = pal.hemiIntensity;
      this.baseExposure = pal.exposure;
    }
    this.refreshLook();
  }

  // =============================================================================================
  // Weather and time of day
  // =============================================================================================

  /** Set the time of day (hours 0..24) and whether it advances slowly on its own. */
  setTime(hours: number, cycle: boolean): void {
    this.timeHours = ((hours % 24) + 24) % 24;
    this.timeCycle = cycle;
    this.refreshLook();
  }

  /** Current time of day in hours (0..24). */
  get timeOfDay(): number {
    return this.timeHours;
  }

  /** Select a weather (from the garage / settings). The change blends in over a few seconds unless instant. */
  setWeather(id: WeatherId, instant = false): void {
    const def = getWeatherDef(id);
    this.selectedWeather = def.id;
    this.startWeather(def.id, instant);
  }

  private startWeather(id: WeatherId, instant: boolean): void {
    this.wxFrom.id = this.wx.id;
    this.wxFrom.asphaltGrip = this.wx.asphaltGrip;
    this.wxFrom.offGrip = this.wx.offGrip;
    this.wxFrom.snowGrip = this.wx.snowGrip;
    this.wxFrom.rollingAdd = this.wx.rollingAdd;
    this.wxFrom.wetness = this.wx.wetness;
    this.wxFrom.cloud = this.wx.cloud;
    this.wxFrom.fogScale = this.wx.fogScale;
    this.wxFrom.rain = this.wx.rain;
    this.wxFrom.snow = this.wx.snow;
    const def = getWeatherDef(id);
    Object.assign(this.wxTo, weatherStateOf(def));
    if (instant) {
      Object.assign(this.wx, this.wxTo);
      this.wxT = 1;
    } else {
      this.wxT = 0;
    }
    this.pushWeatherToCar();
    this.refreshLook();
  }

  private pushWeatherToCar(): void {
    if (!this.car) return;
    this.car.weather.asphaltGrip = this.wx.asphaltGrip;
    this.car.weather.offGrip = this.wx.offGrip;
    this.car.weather.snowGrip = this.wx.snowGrip;
    this.car.weather.rollingAdd = this.wx.rollingAdd;
  }

  /** Advance the weather blend (and the automatic weather changes in endless modes). */
  private updateWeather(dt: number): void {
    this.cloudTime += dt;
    if (this.wxT < 1) {
      this.wxT = Math.min(1, this.wxT + dt / 7);
      blendWeather(this.wxFrom, this.wxTo, this.wxT, this.wx);
      this.pushWeatherToCar();
      this.refreshLook();
    }
    if (this.weatherAuto) {
      this.weatherTimer -= dt;
      if (this.weatherTimer <= 0) {
        this.weatherTimer = 45 + this.weatherRng() * 40;
        const next = nextAutoWeather(this.wxTo.id, this.weatherRng);
        this.startWeather(next, false);
      }
    }
  }

  /** Start automatic weather changes (endless) or stop them (circuits). */
  private setWeatherAuto(on: boolean, firstDelay = 0): void {
    this.weatherAuto = on;
    if (on) this.weatherTimer = firstDelay > 0 ? firstDelay : 45 + this.weatherRng() * 40;
  }

  /**
   * Make the world look right: time of day (sun / moon, sky, horizon colour, stars), weather
   * (clouds, fog, light dimming, wet road), street lamps and headlights. Called every frame.
   */
  private refreshLook(): void {
    const wx = this.wx;
    const cloud = wx.cloud;
    const sun = sunAt(this.timeHours);
    const dayK = sun.dayK;
    const nightK = sun.nightK;
    const duskK = sun.duskK;
    this.dayKNow = dayK;
    this.duskNow = duskK;
    this.nightLevelNow = nightK;
    this.sunElevationNow = sun.elevation;
    this.sunDir.set(sun.dir[0], sun.dir[1], sun.dir[2]).normalize();
    {
      const hu = (this.timeHours - 6) / 12;
      const hs = Math.sin(hu * Math.PI);
      const hAlt = hs * 1.05;
      const hSide = Math.cos(hu * Math.PI);
      const hCos = Math.cos(Math.max(hAlt, 0.03));
      this.physSunDir.set(hSide * hCos, Math.sin(hAlt), 0.36).normalize();
    }
    const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

    // ---- Sky colours: day / night blend, dusk warmth, then weather grey ----
    this._c1.copy(this.nightTopC).lerp(this.baseTop, dayK); // top
    this._c2.copy(this.nightHorizonC).lerp(this.baseHorizon, dayK); // horizon
    this._c3.copy(this.nightBottomC).lerp(this.baseBottom, dayK); // bottom
    if (duskK > 0.01) {
      this._c2.lerp(this._c4.setHex(0xff8a4a), duskK * 0.55);
      this._c1.lerp(this._c4.setHex(0x36366a), duskK * 0.28);
    }
    this.skyTopNow.copy(this._c1).lerp(this._c4.setHex(0x5c6672).multiplyScalar(0.22 + 0.78 * dayK), cloud * 0.82);
    this.skyHorizonNow.copy(this._c2).lerp(this._c4.setHex(0xa2abb4).multiplyScalar(0.16 + 0.84 * dayK), cloud * 0.85);
    this.skyBottomNow.copy(this._c3).lerp(this._c4.setHex(0x7d858d).multiplyScalar(0.14 + 0.86 * dayK), cloud * 0.8);

    // Cloud lit / shade colours
    this.cloudLit.setHex(0x27303e).lerp(this._c4.setHex(0xffffff), dayK);
    this.cloudLit.lerp(this._c4.setHex(0x35404e).lerp(this._c3.setHex(0xe6eaee), dayK), cloud);
    this.cloudShade.setHex(0x0b0f16).lerp(this._c4.setHex(0x5d6670), dayK);
    this.cloudShade.lerp(this._c4.setHex(0x0d1118).lerp(this._c3.setHex(0x3a424c), dayK), cloud * 0.8);

    const u = this.skyMat.uniforms;
    (u.topColor.value as THREE.Color).copy(this.skyTopNow);
    (u.horizonColor.value as THREE.Color).copy(this.skyHorizonNow);
    (u.bottomColor.value as THREE.Color).copy(this.skyBottomNow);
    (u.sunDir.value as THREE.Vector3).copy(this.sunDir);
    // Sun tint: warm at the horizon, palette colour when high, cool moonlight at night
    this._c1.setHex(0xffa868).lerp(this._c2.setHex(this.baseSun.getHex()), clamp01(sun.elevation / 0.5));
    (u.sunTint.value as THREE.Color).copy(this.nightSunC).lerp(this._c1, dayK);
    (u.cloudLit.value as THREE.Color).copy(this.cloudLit);
    (u.cloudShade.value as THREE.Color).copy(this.cloudShade);
    u.sunPower.value = dayK * 2.4 * (1 - cloud * 0.86) + nightK * 0.55 * (1 - cloud * 0.9);
    u.cloudCover.value = Math.max(0.02, cloud);
    u.cloudTime.value = this.cloudTime;
    u.grey.value = cloud * 0.35;
    u.starPower.value = nightK * (1 - cloud) * 0.95;
    // Light shafts grow with fog thickness while the sun is up (clear air = no shafts)
    u.shaftPower.value = clamp01((1 - wx.fogScale) * 1.6) * (1 - cloud * 0.55) * (dayK * 0.85 + duskK * 0.45) * (1 - nightK);
    u.phys.value = this.gfxDef.rayleigh && dayK < 0.72 ? 1 : 0;
    (u.physSunDir.value as THREE.Vector3).copy(this.physSunDir);
    u.rayStrength.value = this.gfxDef.godRays * (0.35 + 0.65 * clamp01((1 - wx.fogScale) * 1.6 + cloud * 0.5));
    u.haze.value = 0.3 + 0.5 * (1 - wx.fogScale) + cloud * 0.25;
    u.nightK.value = nightK;

    // ---- Fog ----
    this._c1.copy(this.nightFogC).lerp(this.baseFog, dayK);
    this.fogNow.copy(this._c1).lerp(this._c4.setHex(0xa9b2ba).multiplyScalar(0.14 + 0.86 * dayK), cloud * 0.7);
    const vis = wx.fogScale * (0.9 + 0.1 * dayK);
    // At night the fog tightens to the night-circuit values (near 80, far 520) on every mode, so
    // endless modes match the circuits instead of showing a bright, far horizon at night.
    // Only the endless modes are pulled to the circuit night values, so circuit night looks do not change.
    const endNight = this.road ? nightK : 0;
    const baseNearN = this.baseFogNear + (80 - this.baseFogNear) * endNight;
    const baseFarN = this.baseFogFar + (520 - this.baseFogFar) * endNight;
    this.fogNearNow = Math.max(8, baseNearN * vis);
    this.fogFarNow = Math.max(this.fogNearNow + 60, baseFarN * vis);
    const fog = this.scene.fog as THREE.Fog;
    fog.color.copy(this.fogNow);
    fog.near = this.fogNearNow;
    fog.far = this.fogFarNow;

    // ---- Lights ----
    const weatherDim = 1 - cloud * 0.74;
    this.sunIntensityNow = this.baseSunIntensity * dayK * weatherDim + 0.32 * nightK * (1 - cloud * 0.6);
    this.hemiIntensityNow = this.baseHemiIntensity * (0.24 + 0.76 * dayK) * (1 - cloud * 0.22) + 0.1 * nightK;
    this.exposureNow = this.baseExposure * (0.94 + 0.06 * dayK) * (1 - cloud * 0.06 * dayK);
    this.sun.intensity = this.sunIntensityNow;
    this.hemi.color.copy(this.nightHemiSkyC).lerp(this.baseHemiSky, dayK);
    this.hemi.groundColor.copy(this.nightHemiGroundC).lerp(this.baseHemiGround, dayK);
    this.hemi.intensity = this.hemiIntensityNow;
    this.renderer.toneMappingExposure = this.exposureNow;
    this.scene.environmentIntensity = 0.16 * nightK + (0.55 - cloud * 0.2) * dayK;

    // ---- Street lamps, lit windows, neon (darkness brings them on) ----
    const lampK = clamp01(Math.max(nightK * 1.15, (cloud - 0.55) * 1.3 + wx.rain * 0.4 + (wx.fogScale < 0.45 ? 0.4 : 0)));
    if (Math.abs(lampK - this.lampApplied) > 0.02) {
      this.lampApplied = lampK;
      if (this.road) this.road.setNight(lampK);
      if (this.circuitLive && this.track) this.track.setNight(lampK);
    }

    // ---- Headlights: on at night, in heavy cloud, rain or fog. Stronger when it is darker ----
    const headK = clamp01(Math.max(nightK, (cloud - 0.55) * 1.4 + wx.rain * 0.5, wx.fogScale < 0.45 ? 0.75 : 0));
    this.headKNow = headK;
    // In cockpit / hood view, keep the exterior beam lights on but avoid over-brightening the cabin
    for (const l of this.headlights) l.intensity = 1300 * headK;
    if (this.coneMat) {
      this.coneMat.opacity = headK * (0.05 + cloud * 0.035 + wx.rain * 0.025 + (1 - wx.fogScale) * 0.06);
      for (const c of this.headlightCones) c.visible = headK > 0.02;
    }
    this.cockpitLightBase = nightK > 0.5 || headK > 0.5 ? 1.7 : 1.0;

    // ---- Wet road ----
    if (Math.abs(wx.wetness - this.wetnessApplied) > 0.01) {
      this.wetnessApplied = wx.wetness;
      if (this.road) this.road.setWetness(wx.wetness);
      if (this.circuitLive && this.track) this.track.setWetness(wx.wetness);
    }
    if (this.circuitLive && this.track) this.track.setSunForSss(this.sunDir, dayK, cloud);
    if (this.model) this.model.setSunForSss(this.sunDir, dayK, cloud);
  }

  /** Switch to a circuit race: dispose any endless road, rebuild the track, timer and sky, then place the car on the grid. */
  setCircuit(circuitId: string): void {
    this.clearRace();
    this.fallRescues = 0;
    this.condition.reset();
    this.resetDamageVisuals();
    const id = getCircuitDef(circuitId).id;
    if (this.road) {
      this.run?.flush();
      this.road.dispose(this.scene);
      this.road = null;
      this.run = null;
    }
    if (this.circuitLive && id === this.circuitId) return;
    this.line = null;
    this.raceLineCircuit = '';
    if (this.circuitLive && this.track) this.track.dispose(this.scene);
    this.circuitLive = true;
    this.circuitId = id;
    this.track = new Track(this.world, id);
    this.scene.add(this.track.group);
    this.timer = this.makeTimer();
    this.carFx?.clear();
    this.wetnessApplied = -1;
    this.lapsCarCounted = 0;
    // Hot-lap tools: drop the old circuit's ghost / traces, load the new circuit's ghost file
    this.sessionBestTrace = null;
    this.sessionBestCar = '';
    this.sessionBestLap = null;
    this.ghostRec.reset();
    this.traceRec.reset();
    this.hasPrevVel = false;
    this.gLat = 0;
    this.gLong = 0;
    this.deltaValue = null;
    this.deltaTick = 0;
    this.loadGhostForCircuit();
    this.refreshDeltaRef();
    this.roadFx.setTrack(this.track, null);
    if (this.cfg) this.roadFx.setRubber(this.track.id, this.cfg.carClass);
    this.ambient.setTrack(this.track);
    this.applyTheme();
    this.setWeatherAuto(false);
    this.startWeather(this.selectedWeather, true);
    this.sampleIdx = this.track.gridSample;
    if (this.car) {
      this.timer.resetSession(this.track.gridSample);
      this.placeCarAt(this.track.gridSample, true);
    }
  }

  /** Switch to an endless mode: dispose the circuit, start the road stream and a new run. */
  setEndless(modeId: EndlessModeId | string): void {
    this.clearRace();
    this.fallRescues = 0;
    this.condition.reset();
    this.resetDamageVisuals();
    // No lap timer on the endless road: no ghost, no delta; the telemetry overlay still works
    this.ghost.setRecording(null);
    this.ghostBaseVisible = false;
    this.ghostRec.reset();
    this.traceRec.reset();
    this.deltaTrace = null;
    this.deltaRef = null;
    this.deltaValue = null;
    this.hasPrevVel = false;
    const def = getEndlessDef(modeId);
    if (this.road && this.road.id === def.id) {
      // Same mode: start a fresh run from the start of the road
      this.run?.reset();
      this.cameraMode = 0;
      this.sampleIdx = this.road.startIdx;
      this.speedHist = [];
      this.crashCooldown = 0;
      this.stuckTimer = 0;
      // Rebuild the road around the start synchronously: the chunks near the start were unloaded
      // as the car drove away, so a restart must not drop the car over a hole.
      this.road.update(this.road.startS, 64, 1000);
      if (this.car) this.placeEndlessAt(this.road.startIdx);
      return;
    }
    this.run?.flush();
    if (this.road) {
      this.road.dispose(this.scene);
      this.road = null;
    }
    if (this.circuitLive && this.track) {
      this.track.dispose(this.scene);
      this.circuitLive = false;
    }
    this.road = new EndlessRoad(this.world, def.id);
    this.road.setAmbient(this.envUser.ambientLife && this.gfxDef.ambient);
    this.scene.add(this.road.group);
    this.run = new EndlessRun(def);
    this.roadFx.setTrack(null, null);
    this.ambient.setTrack(null);
    this.carFx?.clear();
    this.wetnessApplied = -1;
    this.applyTheme();
    this.setWeatherAuto(true, 50);
    this.startWeather(this.selectedWeather, true);
    this.cameraMode = 0;
    this.sampleIdx = this.road.startIdx;
    this.speedHist = [];
    this.crashCooldown = 0;
    this.stuckTimer = 0;
    if (this.car) this.placeEndlessAt(this.road.startIdx);
  }

  /** True while an endless mode is active. */
  get isEndless(): boolean {
    return this.road !== null;
  }

  get endlessModeId(): EndlessModeId | null {
    return this.road ? this.road.def.id : null;
  }

  /** Swap the active car (or rebuild it with new paint / wheels / setup) and put it on the grid / start. */
  setCar(cfg: CarConfig, options: CarModelOptions, setup: CarSetup, place = true): void {
    this.clearRace();
    this.condition.reset();
    this.resetDamageVisuals();
    const carChanged = !this.cfg || this.cfg.id !== cfg.id;
    if (carChanged) {
      this.sessionBestTrace = null;
      this.sessionBestCar = '';
      this.sessionBestLap = null;
    }
    this.cfg = cfg;
    if (this.car) {
      this.car.dispose(this.world);
      this.model.dispose();
    }
    this.car = new Car(cfg, this.world);
    this.car.setSetup(setup);
    this.model = new CarModel(cfg, this.scene, options);
    this.lapsCarCounted = 0;
    this.roadFx.setRubber(this.road ? this.road.id : this.track.id, cfg.carClass);
    if (this.line && this.circuitLive) this.roadFx.ensureRubber(this.line);
    this.applyEnvGraphics();
    if (this.timer) {
      // Delta reference for the new car: saved car trace, else this session's best for the car
      this.refreshDeltaRef();
      this.ghostRec.reset();
      this.traceRec.reset();
      this.deltaValue = null;
      this.deltaTick = 0;
    }
    if (place) {
      if (this.road) {
        this.run?.reset();
        this.placeEndlessAt(this.road.startIdx);
      } else {
        this.timer.resetSession(this.track.gridSample);
        this.placeCarAt(this.track.gridSample, true);
      }
    }
  }


  // =============================================================================================
  // Race: AI opponents, grid, start lights, results
  // =============================================================================================

  private ensureRaceLine(): RacingLine {
    if (!this.line || this.raceLineCircuit !== this.track.id) {
      this.line = buildRacingLine(this.track);
      this.raceLineCircuit = this.track.id;
      this.roadFx.ensureRubber(this.line);
    }
    return this.line;
  }

  /** Remove the AI field and any race state (back to free practice on the circuit). */
  clearRace(): void {
    if (this.race) {
      this.race.dispose();
      this.race = null;
    }
    this.qualifyingRun = false;
    this.raceTimerStarted = false;
  }

  get raceDirector(): RaceDirector | null {
    return this.race;
  }

  get isRace(): boolean {
    return this.race !== null && !this.qualifyingRun;
  }

  get isQualifying(): boolean {
    return this.race !== null && this.qualifyingRun;
  }

  /** Sync the camera / sample trackers with the grid pose the director put the player car on. */
  private afterGridPlacement(race: RaceDirector): void {
    const p = race.player;
    const t = this.car.body.translation();
    const q = this.car.body.rotation();
    this.carPos.set(t.x, t.y, t.z);
    this.carQuat.set(q.x, q.y, q.z, q.w);
    this.sampleIdx = p.idx;
    this.lateral = p.lateral;
    this.impactAcc = 0;
    this.throttleHeld = false;
    this.chase.reset(this.carPos, this.carQuat);
    this.cameraMode = 0;
    this.camCutPending = true;
    this.timer.resetSession(p.idx);
    this.timer.setSampleIndex(p.idx);
    this.condition.reset();
    this.resetDamageVisuals();
    this.raceTimerStarted = false;
  }

  /**
   * Start a race on the current circuit: the AI field on the grid, start lights, lap and gap
   * timing, penalties and results. `grid` is the starting order (pole first); without it the
   * five AI drivers start in roster order and the player starts last.
   */
  startRace(opts: { mode: RaceModeId; laps: number; difficulty: DifficultyId; grid?: GridSlot[]; seed?: number; qualifying?: boolean }): void {
    this.clearRace();
    if (this.road) {
      this.run?.flush();
      this.road.dispose(this.scene);
      this.road = null;
      this.run = null;
      this.applyTheme();
    }
    this.setWeatherAuto(false);
    const line = this.ensureRaceLine();
    const grid = opts.grid ?? defaultGrid(this.cfg.id);
    this.qualifyingRun = opts.qualifying === true;
    if (this.qualifyingRun) this.qualifyingDifficulty = opts.difficulty;
    this.race = new RaceDirector({
      world: this.world,
      track: this.track,
      scene: this.scene,
      line,
      playerCar: this.car,
      playerCfg: this.cfg,
      grid,
      mode: this.qualifyingRun ? 'single' : opts.mode,
      laps: opts.laps,
      difficulty: opts.difficulty,
      surfaceOf: this.surfaceOfBound,
      gripNow: () => Math.max(0.36, this.wx.asphaltGrip),
      models: true,
      seed: opts.seed,
    });
    this.race.prof = this.prof;
    this.afterGridPlacement(this.race);
  }

  /** Qualifying: only the player on track for one timed lap from a standing start. */
  startQualifying(difficulty: DifficultyId): void {
    this.startRace({
      mode: 'free',
      laps: 1,
      difficulty,
      grid: [{ id: PLAYER_ID, name: PLAYER_NAME, carId: this.cfg.id, isPlayer: true }],
      qualifying: true,
    });
  }

  /** Starting grid from the player's qualifying lap and the simulated AI times. */
  qualifyingGrid(playerTime: number): GridSlot[] {
    const line = this.ensureRaceLine();
    const pace = difficultyDef(this.qualifyingDifficulty).pace;
    const aiTimes: Record<string, number> = {};
    for (const d of AI_DRIVERS) {
      // Ideal line time / the AI's race pace, plus the standing-start launch
      aiTimes[d.id] = (line.lapEstimate / (pace * (AI_SKILLS[d.id] ?? 1))) * 0.985 + 1.15;
    }
    return gridFromQualifying(this.cfg.id, playerTime, aiTimes);
  }

  /** Minimap data: circuit outline (cached), sector-independent car dots and player heading. */
  minimapData(): {
    pts: number[][];
    bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
    cars: Array<{ x: number; z: number; isPlayer: boolean; position: number }>;
    heading: number;
    circuitId: string;
  } | null {
    if (this.road) return null;
    const tr = this.track;
    if (this.mapTrackId !== tr.id) {
      this.mapTrackId = tr.id;
      const n = tr.samples.length;
      const stride = Math.max(1, Math.floor(n / 220));
      const pts: number[][] = [];
      for (let i = 0; i < n; i += stride) pts.push([tr.samples[i].x, tr.samples[i].z]);
      this.mapPts = pts;
      this.mapBounds = { minX: tr.bounds.minX, maxX: tr.bounds.maxX, minZ: tr.bounds.minZ, maxZ: tr.bounds.maxZ };
    }
    const f = this._mapF.set(0, 0, -1).applyQuaternion(this.carQuat);
    const heading = Math.atan2(-f.x, -f.z);
    const cars: Array<{ x: number; z: number; isPlayer: boolean; position: number }> = this.race
      ? this.race.carPositions()
      : [{ x: this.carPos.x, z: this.carPos.z, isPlayer: true, position: 0 }];
    return { pts: this.mapPts, bounds: this.mapBounds, cars, heading, circuitId: tr.id };
  }

  /** Race telemetry for the HUD, the results screen and tests (null outside a race). */
  raceTelemetry() {
    const r = this.race;
    if (!r) return null;
    const p = r.player;
    const racing = r.state === 'racing';
    return {
      active: true,
      qualifying: this.qualifyingRun,
      state: r.state,
      mode: r.mode,
      laps: r.laps,
      difficulty: r.difficulty,
      lightsOn: r.lightsOn,
      goFlash: r.goFlash,
      launchRpm: r.launchRpm,
      penaltyFlash: r.penaltyFlash,
      penaltyFlashTime: r.penaltyFlashTime,
      raceTime: r.raceTime,
      position: p.position,
      total: r.racers.length,
      gapAhead: p.gapAhead,
      gapLeader: p.gapLeader,
      lapsDown: p.lapsDown,
      gapText: p.gapText,
      lap: Math.min(r.laps, p.lapsDone + 1),
      lapsDone: p.lapsDone,
      currentLap: racing && !p.finished ? Math.max(0, r.raceTime - p.lapStart) : 0,
      lastLap: p.lastLap,
      bestLap: p.bestLap,
      penalties: p.penalties,
      penaltyTime: p.penaltyTime,
      playerFinished: p.finished,
      sincePlayerFinished: r.sincePlayerFinished,
      standings: r.standings(),
      results: r.state === 'finished' ? (r.results() as RaceResultRow[]) : null,
    };
  }

  dispose(): void {
    window.removeEventListener('resize', this.onResize);
    this.clearRace();
    this.run?.flush();
    this.car?.dispose(this.world);
    this.ghost?.dispose();
    this.road?.dispose(this.scene);
    this.track?.dispose(this.scene);
    this.model?.dispose();
    this.fx?.dispose();
    this.carFx?.dispose();
    this.debris?.dispose();
    this.mirrors?.dispose();
    this.windscreen?.dispose();
    this.postFx?.dispose();
    this.roadFx?.dispose();
    this.ambient?.dispose();
    this.audio?.dispose();
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
    this.world?.free();
    this.sky.geometry.dispose();
    this.skyMat?.dispose();
    this.scene.environment?.dispose();
  }

  resize(): void {
    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    this.chase.resize(aspect);
    this.windscreen?.setAspect(aspect);
  }

  private placeCarAt(idx: number, isInitial: boolean): void {
    this.impactAcc = 0;
    const pose = this.track.poseAt(idx, this.cfg.cogHeight);
    this.carPos.set(pose.x, pose.y, pose.z);
    this.carQuat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), pose.yaw);
    this.car.resetPose(this.carPos, this.carQuat);
    this.sampleIdx = idx;
    if (isInitial) {
      this.timer.setSampleIndex(idx);
    } else {
      this.timer.resetCurrentLap(idx);
    }
    this.chase.reset(this.carPos, this.carQuat);
    if (this.cameraMode >= 2) this.cameraMode = 0;
    this.camCutPending = true;
  }

  private resetToTrack(): void {
    const t = this.car.body.translation();
    if (this.road) {
      const nearest = this.road.nearestSample(t.x, t.z, this.sampleIdx);
      this.placeEndlessAt(nearest);
      return;
    }
    const nearest = this.track.nearestSample(t.x, t.z, this.sampleIdx);
    this.placeCarAt(nearest, false);
  }

  /** Clear all damage visuals and debris (new run / circuit / car). Keeps the condition as set by the caller. */
  private resetDamageVisuals(): void {
    this.impactAcc = 0;
    this.impactVec.set(0, 0, 0);
    this.wallHitLocal = null;
    this.debris?.clear();
    this.windscreen?.setBroken(false);
    if (this.car) {
      this.car.dragMul = 1;
      this.car.steerPull = 0;
      this.car.flatTyres[0] = this.car.flatTyres[1] = this.car.flatTyres[2] = this.car.flatTyres[3] = false;
    }
  }

  /** Copy the condition's driving losses into the car (power, drag, steering pull, flat tyres). */
  private syncCarDamage(): void {
    this.car.wearGrip = this.condition.gripMul;
    this.car.drivetrain.powerMul = this.condition.powerMul;
    this.car.dragMul = this.condition.dragMul;
    this.car.steerPull = this.condition.steerPull;
    for (let i = 0; i < 4; i++) this.car.flatTyres[i] = this.condition.flat[i];
  }

  /**
   * Turn accumulated impact energy into a panel hit on the player car: panel and system damage,
   * permanent shell dent, glass crack / break, detached parts and impact particles.
   */
  private applyPlayerImpact(strength: number): void {
    const q = this.car.body.rotation();
    this._qInv.set(q.x, q.y, q.z, q.w).invert();
    const localDir = this._fxDir.copy(this.impactVec.lengthSq() > 1e-6 ? this.impactVec : this._velBefore.set(0, 0, -1)).normalize().applyQuaternion(this._qInv);
    let local: [number, number, number];
    if (this.wallHitLocal) {
      local = this.wallHitLocal;
    } else {
      // No wall contact point (car-to-car): estimate the point on the body box along the hit direction
      local = [localDir.x * this.cfg.width * 0.45, localDir.y * this.cfg.height * 0.45, localDir.z * this.cfg.length * 0.45];
    }
    this.wallHitLocal = null;
    const panel = panelForBodyLocal(this.cfg, local[0], local[1], local[2]);
    let wheel = -1;
    if (panel === 'frontWingL') wheel = 0;
    else if (panel === 'frontWingR') wheel = 1;
    else if (panel === 'rearQuarterL') wheel = 2;
    else if (panel === 'rearQuarterR') wheel = 3;
    const hit: HitInfo = { strength, panel, local, dir: [localDir.x, localDir.y, localDir.z], wheel };
    const res = this.condition.addHit(hit);
    const specs = this.model.applyHit(hit, res, this.condition);
    const t = this.car.body.translation();
    this._partPos.set(t.x, t.y, t.z);
    this._partQuat.set(q.x, q.y, q.z, q.w);
    const lv = this.car.body.linvel();
    this._partVel.set(lv.x, lv.y, lv.z);
    this.spawnImpactFx(hit, res, specs, this._partPos, this._partQuat, this._partVel, true);
    this.syncCarDamage();
    this.windscreen.setBroken(this.condition.glassBroken.windscreen);
    this.model.setDamage(this.condition.damage, this.condition.engine);
  }

  /** AI impact: same visuals (dent, glass, detached parts, particles), no change to AI pace. */
  private applyAiDamage(o: Opponent, hit: HitInfo, res: HitResult): void {
    const specs = o.model.applyHit(hit, res, o.condition);
    const t = o.car.body.translation();
    const q = o.car.body.rotation();
    this._partPos.set(t.x, t.y, t.z);
    this._partQuat.set(q.x, q.y, q.z, q.w);
    const lv = o.car.body.linvel();
    this._partVel.set(lv.x, lv.y, lv.z);
    const dx = this._partPos.x - this.carPos.x;
    const dz = this._partPos.z - this.carPos.z;
    const near = dx * dx + dz * dz < 90 * 90;
    this.spawnImpactFx(hit, res, specs, this._partPos, this._partQuat, this._partVel, near);
    o.model.setDamage(o.condition.damage, o.condition.engine);
  }

  /**
   * Spawn detached-part bodies and the impact particles. Particles only near the player and only
   * when the graphics preset allows debris (Low = off, Medium = half, High / Ultra = full).
   */
  private spawnImpactFx(
    hit: HitInfo,
    res: HitResult,
    specs: DetachedPartSpec[],
    pos: THREE.Vector3,
    quat: THREE.Quaternion,
    linvel: THREE.Vector3,
    nearPlayer: boolean,
  ): void {
    const kick = this._fxDir.set(hit.dir[0], hit.dir[1], hit.dir[2]).applyQuaternion(quat).multiplyScalar(2.0 + hit.strength * 5);
    for (const spec of specs) {
      this.debris.spawn(spec, pos, quat, linvel, this._angZero, kick);
    }
    if (!nearPlayer) return;
    const wp = this._fxPoint.set(hit.local[0], hit.local[1], hit.local[2]).applyQuaternion(quat).add(pos);
    const s = hit.strength;
    const metal = hit.panel === 'frontBumper' || hit.panel === 'bonnet' || hit.panel === 'rearBumper' || hit.panel === 'boot' || hit.panel === 'roof';
    if (s > 0.26 && metal) this.carFx.sparkBurst(wp.x, wp.y, wp.z, 4 + Math.round(s * 16), 6 + s * 10);
    if (s > 0.18 && !metal) this.carFx.debrisBurst(wp.x, wp.y, wp.z, 5 + Math.round(s * 12), 'plastic', 0.16, 0.17, 0.19, 3.5 + s * 3);
    if (res.flatWheel >= 0) this.carFx.debrisBurst(wp.x, wp.y, wp.z, 8, 'plastic', 0.1, 0.1, 0.1, 4);
    if (res.glassBroke.length > 0) {
      for (const g of res.glassBroke) {
        this._fxPoint
          .set(
            g === 'sideL' ? -this.cfg.width * 0.42 : g === 'sideR' ? this.cfg.width * 0.42 : 0,
            (g === 'windscreen' ? this.cfg.height * 0.72 : this.cfg.height * 0.62) - this.cfg.cogHeight,
            g === 'windscreen' ? this.cfg.body.cabin.windshieldBase[0] + 0.15 : this.cfg.body.cabin.side.z,
          )
          .applyQuaternion(quat)
          .add(pos);
        this.carFx.debrisBurst(this._fxPoint.x, this._fxPoint.y, this._fxPoint.z, 16 + Math.round(s * 14), 'glass', 0.8, 0.9, 1.0, 4.5);
      }
      this.chase.addShake(0.2);
    }
  }

  /**
   * Test / measurement hook: apply a synthetic panel impact to the player car (same path as a
   * real crash). Not used by the game itself.
   */
  testImpact(strength: number, panel: PanelId, wheel = -1, local?: [number, number, number], dir?: [number, number, number]): void {
    const front = panel === 'frontBumper' || panel === 'bonnet' || panel === 'frontWingL' || panel === 'frontWingR';
    const loc: [number, number, number] = local ?? [0, 0.15, panel === 'rearBumper' || panel === 'boot' ? 1.8 : front ? -1.9 : 0];
    const d: [number, number, number] = dir ?? [0, 0, front ? 1 : -1];
    const hit: HitInfo = { strength, panel, local: loc, dir: d, wheel };
    const res = this.condition.addHit(hit);
    const specs = this.model.applyHit(hit, res, this.condition);
    const t = this.car.body.translation();
    const q = this.car.body.rotation();
    this._partPos.set(t.x, t.y, t.z);
    this._partQuat.set(q.x, q.y, q.z, q.w);
    const lv = this.car.body.linvel();
    this._partVel.set(lv.x, lv.y, lv.z);
    this.spawnImpactFx(hit, res, specs, this._partPos, this._partQuat, this._partVel, true);
    this.syncCarDamage();
    this.windscreen.setBroken(this.condition.glassBroken.windscreen);
    this.model.setDamage(this.condition.damage, this.condition.engine);
  }

  /** Put the car at rest on the centreline of the endless road at sample `idx`. */
  private placeEndlessAt(idx: number): void {
    this.impactAcc = 0;
    const road = this.road;
    if (!road || !this.car) return;
    const pose = road.poseAt(idx, this.cfg.cogHeight, 0);
    this.carPos.set(pose.x, pose.y, pose.z);
    this.carQuat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), pose.yaw);
    this.car.resetPose(this.carPos, this.carQuat);
    this.sampleIdx = idx;
    this.lateral = 0;
    this.speedHist = [];
    this.chase.reset(this.carPos, this.carQuat);
    this.camCutPending = true;
  }

  fixedUpdate(dt: number, input: Input): void {
    if (input.consumePress('KeyR')) {
      // No reset-to-track shortcut during a race (the race rules and the AI field stay fair)
      if (!this.race) {
        if (this.road) {
          this.run?.notifyReset();
          this.resetToTrack();
          this.crashCooldown = 0.6;
          this.throttleHeld = false;
          return;
        }
        this.resetToTrack();
        return;
      }
    }
    if (input.consumePress('KeyC') || input.consumePress('PadY')) {
      const count = this.road ? 4 : CAMERA_NAMES.length;
      this.cameraMode = ((this.cameraMode + 1) % count) as CameraMode;
      this.camCutPending = true;
    }

    // Keyboard steering gets a speed-dependent lock limit: full lock up to 12 m/s, easing to
    // 60 % at 57 m/s (205 km/h) and above, so key taps do not twitch the car at speed.
    let steerIn = input.steer;
    if (input.activeProfile === 'keyboard') {
      const sp = this.car.speedAbs;
      const lock = 1 - (1 - KEYBOARD_LOCK.minLock) * Math.max(0, Math.min(1, (sp - KEYBOARD_LOCK.startSpeed) / (KEYBOARD_LOCK.endSpeed - KEYBOARD_LOCK.startSpeed)));
      steerIn *= lock;
    }
    const carInput: CarInput = {
      throttle: input.throttle,
      brake: input.brake,
      steer: steerIn,
      handbrake: input.handbrake,
      shiftUp: input.isPadShiftUp() || input.consumePress('KeyE'),
      shiftDown: input.isPadShiftDown() || input.consumePress('KeyQ'),
      toggleAuto: input.consumePress('KeyM') || input.consumePress('PadBack'),
    };
    this.throttleHeld = input.throttle > 0.1;

    const t0 = performance.now();
    let tProf = this.prof.enabled ? t0 : 0;
    const vBefore = this.car.speedAbs;
    {
      const lv0 = this.car.body.linvel();
      this._velBefore.set(lv0.x, lv0.y, lv0.z);
    }
    if (this.race) {
      // Race: the director steps the player car (held on the grid during the countdown), the AI
      // cars and the physics world once per step.
      const applied = this.race.step(dt, carInput);
      this.lastThrottle = applied.throttle;
      this.throttleHeld = applied.throttle > 0.1;
      tProf = this.lapProf('fixed.raceStep', tProf);
    } else {
      this.lastThrottle = carInput.throttle;
      this.car.step(dt, carInput, this.world, this.surfaceOfBound);
      tProf = this.lapProf('physics.playerStep', tProf);
      this.world.step();
      tProf = this.lapProf('physics.worldStep', tProf);
    }
    this.checkWallContact(dt);
    // Hard impacts: the solver spreads a wall hit over a few fixed steps, so accumulate the
    // sudden speed loss (and the direction of the velocity change) over a short window
    // (normal braking loses only ~0.09 m/s per step).
    const dv = vBefore - this.car.speedAbs;
    if (dv > 0.15) {
      const lv1 = this.car.body.linvel();
      this.impactAcc += dv;
      this.impactVec.x += this._velBefore.x - lv1.x;
      this.impactVec.y += this._velBefore.y - lv1.y;
      this.impactVec.z += this._velBefore.z - lv1.z;
    }
    this.impactAcc *= 0.9;
    this.impactVec.multiplyScalar(0.9);
    if (this.impactAcc > 2.5) {
      const strength = Math.min(1, this.impactAcc / 22);
      this.applyPlayerImpact(strength);
      this.audio.impact(strength);
      this.chase.addShake(0.18 + strength * 0.9);
      this.rumblePulseS = Math.max(this.rumblePulseS, Math.min(1, 0.35 + strength * 0.65));
      this.rumblePulseW = Math.max(this.rumblePulseW, Math.min(1, 0.25 + strength * 0.5));
      this.rumblePulseMs = Math.max(this.rumblePulseMs, 140 + strength * 160);
      this.impactAcc = 0;
      this.impactVec.set(0, 0, 0);
    }
    // AI impacts from this step (visual damage only)
    if (this.race) {
      const evs = this.race.takeDamageEvents();
      for (const ev of evs) this.applyAiDamage(ev.opponent, ev.hit, ev.result);
    }
    // Tyre wear builds with distance and sliding; both damage and wear trim grip slightly.
    {
      let slip = 0;
      for (const w of this.car.wheels) {
        if (!w.contact) continue;
        slip = Math.max(slip, Math.abs(w.slipAngle), Math.abs(w.slipRatio) * 0.6);
      }
      this.condition.update(dt, this.car.speedAbs, slip, this.car.wheels[0].surface.id);
      this.syncCarDamage();
    }
    this.car.saveSnapshot();
    this.physicsMs += (performance.now() - t0 - this.physicsMs) * 0.05;
    tProf = this.lapProf('physics.other', tProf);

    this.simTime += dt;
    if (this.timeCycle) this.timeHours = (this.timeHours + dt * CYCLE_HOURS_PER_SECOND) % 24;
    this.updateWeather(dt);
    tProf = this.lapProf('weather.update', tProf);

    const t = this.car.body.translation();
    if (this.road) {
      this.updateEndless(dt, t.x, t.y, t.z);
      this.updateRumble(dt, null);
      this.lapProf('track.update', tProf);
      return;
    }
    const idx = this.track.nearestSample(t.x, t.z, this.sampleIdx);
    this.sampleIdx = idx;
    this.lateral = this.track.lateralAt(t.x, t.z, idx).lateral;
    // Safety net: a car that leaves the circuit and drops below the track surface is put back on
    // the nearest centreline facing along the track, at rest. It can never fall forever.
    if (t.y < this.track.yAt(idx, this.lateral) - FALL_MARGIN) {
      this.fallRescues++;
      this.placeCarAt(idx, false);
    }
    this.updateRumble(dt, this.track);
    if (this.race) {
      // The player's lap timer only runs once the lights are out
      if (this.race.state !== 'countdown') {
        if (!this.raceTimerStarted) {
          this.raceTimerStarted = true;
          this.timer.resetSession(idx);
          this.timer.setSampleIndex(idx);
          this.lapSeen = this.timer.lap;
          this.ghostRec.reset();
          this.traceRec.reset();
        }
        this.timer.update(dt, idx, this.lateral);
        this.updateLapTools(dt);
      }
    } else {
      this.timer.update(dt, idx, this.lateral);
      this.updateLapTools(dt);
    }
    this.lapProf('track.update', tProf);
  }

  // ---------------------------------------------------------------------------------------------
  // Hot-lap tools (Phase 11): ghost recording, live delta, g-forces
  // ---------------------------------------------------------------------------------------------

  /** Ghost setting: 'off' (no recording, no replay, no cost) or 'best' (circuit best lap ghost). */
  setGhostMode(mode: GhostMode): void {
    if (this.ghostMode === mode) return;
    this.ghostMode = mode;
    if (mode === 'off') {
      this.ghostRec.reset();
      this.ghost.setRecording(null);
      this.ghostBaseVisible = false;
    } else {
      this.loadGhostForCircuit();
    }
    this.refreshDeltaRef();
  }

  /** Benchmark helper: the active track and one scripted physics step (no real input needed). */
  get benchTrack(): Track {
    return this.track;
  }

  benchAutoStep(pilot: { control(car: Car, idx: number): CarInput }): void {
    const inp = pilot.control(this.car, this.sampleIdx);
    const fake = {
      throttle: inp.throttle,
      brake: inp.brake,
      steer: inp.steer,
      handbrake: inp.handbrake,
      consumePress: () => false,
      isPadShiftUp: () => false,
      isPadShiftDown: () => false,
    } as unknown as Input;
    this.fixedUpdate(FIXED_DT, fake);
  }

  /** Telemetry overlay switch: when off, g-force integration and history stay idle. */
  setTelemetryEnabled(on: boolean): void {
    if (this.telemetryOn === on) return;
    this.telemetryOn = on;
    this.hasPrevVel = false;
    this.gLat = 0;
    this.gLong = 0;
  }

  private loadGhostForCircuit(): void {
    if (!this.circuitLive || this.ghostMode === 'off') {
      this.ghost.setRecording(null);
      return;
    }
    this.ghost.setRecording(loadGhostRecording(this.track.id));
  }

  /** Pick the delta reference: saved best for this circuit + car, else the session best for the car. */
  private refreshDeltaRef(): void {
    if (!this.circuitLive || !this.cfg) {
      this.deltaTrace = null;
      this.deltaRef = null;
      this.deltaValue = null;
      return;
    }
    const saved = loadCarTrace(this.track.id, this.cfg.id);
    if (saved && saved.trace.length >= 4) {
      this.deltaTrace = saved;
      this.deltaRef = 'best';
    } else if (this.sessionBestTrace && this.sessionBestCar === this.cfg.id) {
      this.deltaTrace = this.sessionBestTrace;
      this.deltaRef = 'session';
    } else {
      this.deltaTrace = null;
      this.deltaRef = null;
      this.deltaValue = null;
    }
  }

  /** Per-tick hot-lap work while the lap clock runs. */
  private updateLapTools(dt: number): void {
    const timer = this.timer;
    if (timer.lap !== this.lapSeen) {
      // A lap just crossed the line: save its ghost / trace before the recorders reset.
      // Completed valid laps also lay rubber on the racing line (saved per circuit and car class).
      if (timer.validLaps > this.lapsCarCounted) {
        this.lapsCarCounted = timer.validLaps;
        this.saveLapGhost();
        RoadFx.addLap(this.track.id, this.cfg.carClass);
        this.roadFx.setRubber(this.track.id, this.cfg.carClass);
        this.roadFx.ensureRubber(this.line);
      }
      // New lap: fresh recorders, delta hidden until the next 0.1 s sample
      this.lapSeen = timer.lap;
      this.ghostRec.reset();
      this.traceRec.reset();
      this.deltaValue = null;
      this.deltaTick = 0;
    }
    const t = timer.lapElapsed;
    const dist = Math.max(0, timer.lapProgress) * this.track.spacing;
    // Ghost frames: every fixed physics tick (skipped once the lap is already invalid)
    if (this.ghostMode !== 'off' && !timer.invalid) {
      const p = this.car.body.translation();
      const r = this.car.body.rotation();
      this.ghostRec.push(p.x, p.y, p.z, r.x, r.y, r.z, r.w, this.car.steerAngle);
    }
    // Distance / time trace at 15 Hz (internal rate limiter)
    this.traceRec.sample(t, dist);
    // Live delta vs the reference trace: refreshed every 12 ticks (0.1 s = 10 Hz)
    this.deltaTick++;
    if (this.deltaTick >= 12) {
      this.deltaTick = 0;
      if (this.deltaTrace && t > 0.05) {
        const ref = traceTimeAt(this.deltaTrace.trace, dist);
        this.deltaValue = ref === null ? null : t - ref;
      } else {
        this.deltaValue = null;
      }
    }
    // G-forces (lateral, longitudinal) in the car frame, only while the telemetry overlay is on
    if (this.telemetryOn) {
      const v = this.car.body.linvel();
      if (this.hasPrevVel && dt > 1e-5) {
        const ax = (v.x - this.prevVel.x) / dt;
        const ay = (v.y - this.prevVel.y) / dt;
        const az = (v.z - this.prevVel.z) / dt;
        const r = this.car.body.rotation();
        this._gq.set(r.x, r.y, r.z, r.w).invert();
        this._vel.set(ax, ay, az).applyQuaternion(this._gq);
        const rawLat = Math.max(-3, Math.min(3, this._vel.x / 9.81));
        const rawLong = Math.max(-3, Math.min(3, -this._vel.z / 9.81));
        const k = 0.18;
        this.gLat += (rawLat - this.gLat) * k;
        this.gLong += (rawLong - this.gLong) * k;
      }
      this.prevVel.set(v.x, v.y, v.z);
      this.hasPrevVel = true;
    }
  }

  /** Save the ghost / trace of a just-completed valid lap (call before the recorders reset). */
  private saveLapGhost(): void {
    if (!this.circuitLive) return;
    const timer = this.timer;
    const lapTime = timer.last;
    if (lapTime === null || !timer.lastValid) return;
    const splits = [...timer.splitsLast] as [number | null, number | null, number | null];
    const trace = this.traceRec.finish();
    const circuitId = this.track.id;
    const carId = this.cfg.id;
    // Session best per car (in memory): delta fallback when no saved best exists yet
    if (this.sessionBestCar !== carId || this.sessionBestLap === null || lapTime < this.sessionBestLap) {
      this.sessionBestCar = carId;
      this.sessionBestLap = lapTime;
      this.sessionBestTrace = { lap: lapTime, splits, trace };
    }
    // Ghost frames: recorded only when the ghost is on. Keep the file's best ghost while it is
    // still the fastest recorded lap (and the lap is at least as fast as the circuit best).
    const stored = this.ghostMode !== 'off' ? loadGhostRecording(circuitId) : null;
    const fasterThanStored = stored === null || lapTime < stored.lap - 1e-4;
    const isCircuitBest = timer.best !== null && lapTime <= timer.best + 1e-4;
    if (this.ghostMode !== 'off' && this.ghostRec.count > 8 && fasterThanStored && isCircuitBest) {
      const rec = this.ghostRec.finish();
      const ok = saveBestGhost(circuitId, { carId, lap: lapTime, splits, trace, frames: rec.frames, count: rec.count, rate: rec.rate });
      if (ok) this.ghost.setRecording(loadGhostRecording(circuitId));
    } else {
      saveCarTrace(circuitId, carId, { lap: lapTime, splits, trace });
    }
    // The just-driven lap is now the reference for the next lap
    this.refreshDeltaRef();
  }

  /**
   * Rumble sources: tyre slip (weak), kerbs and rough surfaces (weak + strong), impacts
   * (pulse, set in fixedUpdate). Also gives the camera its kerb shake level.
   */
  private updateRumble(dt: number, track: Track | null): void {
    let slip = 0;
    let rough = 0;
    let gravel = 0;
    for (const w of this.car.wheels) {
      if (!w.contact) continue;
      const sid = w.surface.id;
      if (sid === 'asphalt') {
        slip = Math.max(slip, Math.abs(w.slipAngle) * 1.0, Math.abs(w.slipRatio) * 0.75);
        if (Math.abs(w.brakeT) > 0.8 && Math.abs(w.omega) < 2) slip = Math.max(slip, 0.7);
      } else if (sid !== 'wall') {
        if (sid === 'grass' || sid === 'snow') rough = Math.max(rough, 1);
        else gravel = Math.max(gravel, sid === 'sand' ? 1 : 0.7);
      }
    }
    // Kerbs: the wheels sit on the striped band just outside the asphalt edge
    let kerb = 0;
    if (track && this.car.speedAbs > 3) {
      const absLat = Math.abs(this.lateral);
      const hw = track.halfWidth;
      const kw = track.kerbWidth;
      if (absLat > hw - 0.1 && absLat <= hw + kw + 0.05) {
        kerb = Math.min(1, (absLat - (hw - 0.1)) / 0.25) * Math.min(1, (hw + kw + 0.05 - absLat) / 0.2);
      } else if (absLat > hw + kw + 0.05) {
        gravel = Math.max(gravel, 1);
      }
    }
    // Smooth quickly so the rumble does not flicker between steps
    const a = 1 - Math.exp(-dt * 22);
    this.kerbLevel += (kerb - this.kerbLevel) * a;
    const speedK = Math.min(1, this.car.speedAbs / 30);
    const slide = Math.max(0, slip - 0.16);
    const slipW = Math.min(1, slide / 0.55) * (0.35 + 0.45 * speedK);
    const roughS = rough * (0.12 + 0.28 * speedK);
    const gravelS = gravel * (0.22 + 0.4 * speedK);
    const kerbW = this.kerbLevel * (0.25 + 0.45 * speedK);
    const kerbS = this.kerbLevel * 0.25 * speedK;
    // Body slide / handbrake at speed adds a little weak rumble
    const targetW = Math.min(1, Math.max(slipW, gravelS, kerbW));
    const targetS = Math.min(1, Math.max(roughS, gravelS * 0.7, kerbS, slipW * 0.25));
    const b = 1 - Math.exp(-dt * 18);
    this.rumbleWeak += (targetW - this.rumbleWeak) * b;
    this.rumbleStrong += (targetS - this.rumbleStrong) * b;
  }

  /** Current rumble levels (strong, weak 0..1). */
  getRumble(): { strong: number; weak: number } {
    return { strong: this.rumbleStrong, weak: this.rumbleWeak };
  }

  /** Returns one pending impact rumble pulse, or null. Clears it. */
  consumeRumblePulse(): { strong: number; weak: number; ms: number } | null {
    if (this.rumblePulseMs <= 0) return null;
    const p = { strong: this.rumblePulseS, weak: this.rumblePulseW, ms: this.rumblePulseMs };
    this.rumblePulseS = 0;
    this.rumblePulseW = 0;
    this.rumblePulseMs = 0;
    return p;
  }

  /** Camera feel options (stiffness, distance, shake, dynamic FOV, pull). */
  setCameraFeel(feel: Partial<CameraFeel>): void {
    this.chase.setFeel(feel);
  }

  getCameraFeel(): CameraFeel {
    return { ...this.chase.feel };
  }

  /** Sparks when the body scrapes a barrier (wall colliders in contact while moving). */
  private checkWallContact(dt: number): void {
    this.wallCooldown = Math.max(0, this.wallCooldown - dt);
    if (this.wallCooldown > 0) return;
    const speed = this.car.speedAbs;
    if (speed < 3.5) return;
    let hit = false;
    let px = 0;
    let py = 0;
    let pz = 0;
    this.world.contactPairsWith(this.car.collider, (other) => {
      if (hit) return;
      if (this.surfaceOfBound(other.handle).id !== 'wall') return;
      // Use the actual contact point from the solver manifold (wall colliders are long boxes,
      // so their translation is the box centre and would put sparks far from the car).
      this.world.contactPair(this.car.collider, other, (manifold) => {
        if (hit || manifold.numSolverContacts() === 0) return;
        const p = manifold.solverContactPoint(0);
        if (!p) return;
        px = p.x;
        py = p.y;
        pz = p.z;
        hit = true;
      });
      if (!hit) {
        const t = other.translation();
        px = t.x;
        py = t.y;
        pz = t.z;
        hit = true;
      }
    });
    if (hit) {
      this.wallCooldown = 0.035;
      this.carFx.sparkBurst(px, py, pz, 2 + Math.min(5, Math.floor(speed / 9)), speed * 0.55);
      // Remember the contact point in body-local space for the damage panel on a hard hit
      const bt = this.car.body.translation();
      const br = this.car.body.rotation();
      this._qInv.set(br.x, br.y, br.z, br.w).invert();
      this._hitLocal.set(px - bt.x, py - bt.y, pz - bt.z).applyQuaternion(this._qInv);
      this.wallHitLocal = [this._hitLocal.x, this._hitLocal.y, this._hitLocal.z];
    }
  }

  /** Endless run update: progress, crash / stuck / fall recovery, score and chunk streaming. */
  private updateEndless(dt: number, x: number, y: number, z: number): void {
    const road = this.road!;
    const run = this.run!;
    const idx = road.nearestSample(x, z, this.sampleIdx);
    const absS = road.sAt(x, z, idx);
    const s = absS - road.startS;
    this.sampleIdx = idx;
    this.lateral = road.lateralAt(x, z, idx).lateral;

    // Crash = a sudden loss of speed over the last 0.1 s (a barrier impact). Hard braking sheds at
    // most ~1.2 m/s in 0.1 s, so a 4.5 m/s drop is clearly an impact.
    const v = this.car.body.linvel();
    const speed = Math.hypot(v.x, v.y, v.z);
    const speedKmh = speed * 3.6;
    this.crashCooldown = Math.max(0, this.crashCooldown - dt);
    this.speedHist.push(speed);
    let crashed = false;
    if (this.speedHist.length > 12) {
      const old = this.speedHist.shift()!;
      if (this.crashCooldown <= 0 && old - speed > 4.5 && old > 3) crashed = true;
    }
    if (this.throttleHeld && speed < 0.8) this.stuckTimer += dt;
    else this.stuckTimer = Math.max(0, this.stuckTimer - dt * 2);
    const stuck = this.stuckTimer > 1.6;
    if (stuck) this.stuckTimer = 0;

    run.update(dt, s, speedKmh);

    // Safety net: the car dropped below the road surface (missed chunk, launched over the
    // barrier, anything). Put it back on the nearest centreline facing along the road, at rest,
    // and show the recovery note.
    if (y < road.yAt(idx, this.lateral) - FALL_MARGIN) {
      this.fallRescues++;
      this.crashCooldown = 1.6;
      this.stuckTimer = 0;
      this.speedHist = [];
      run.notifyFall();
      this.placeEndlessAt(idx);
      road.update(road.samples[idx].s, 64, 1000);
      return;
    }

    // Build several chunks per step within a small time budget so the road ahead is never late.
    road.update(absS, 6, 4);

    if (stuck) run.notifyReset();
    else if (crashed) run.notifyCrash();
    if (crashed || stuck) {
      this.crashCooldown = 1.6;
      this.placeEndlessAt(idx);
      road.update(absS, 64, 1000);
    }
  }

  render(alpha: number, frameDt: number): void {
    let tR = this.prof.enabled ? performance.now() : 0;
    const braking = this.car.brakePedal > 0.1 || this.car.handbrakeOn;
    this.car.interpolatePose(alpha, this.carPos, this.carQuat);
    const speedKmh = this.car.speedAbs * 3.6;
    // Dash displays repaint only for the player's cockpit view.
    this.model.setCockpitLive(this.cameraMode === 2 && !this.road);
    this.model.update(alpha, this.car, braking, speedKmh);
    this.model.setDamage(this.condition.damage, this.condition.engine);
    if (this.race) {
      for (const o of this.race.opponents) {
        const ob = o.car.brakePedal > 0.1 || o.car.handbrakeOn;
        o.model.setCockpitLive(false);
        o.model.update(alpha, o.car, ob, o.car.speedAbs * 3.6);
      }
    }
    tR = this.lapProf('render.carModels', tR);
    this.debris.update(frameDt);
    tR = this.lapProf('render.debris', tR);
    this.carFx.update(frameDt, this.car.wheels as unknown as WheelFx[], Math.abs(this.car.speed), braking);
    tR = this.lapProf('render.fx', tR);

    // Audio: engine, tyre squeal, wind, ambient bed, gear shifts and impacts
    {
      let slip = 0;
      for (const w of this.car.wheels) {
        slip = Math.max(slip, Math.abs(w.slipAngle) * 1.25, Math.abs(w.slipRatio) * 0.75);
      }
      const theme = this.road ? this.road.id : this.track.def.theme;
      this.audio.setTheme(theme);
      // Other cars: AI opponents + the ghost (ghost speed/rpm is approximate, it is visual only)
      const others: OtherCarFrame[] = [];
      if (this.race) {
        for (const o of this.race.opponents) {
          const p = o.car.body.translation();
          others.push({
            id: o.racer.id,
            carId: o.cfg.id,
            x: p.x,
            y: p.y,
            z: p.z,
            rpm: o.car.drivetrain.rpm,
            redline: o.cfg.engine.redlineRpm,
            throttle: o.car.drivetrain.throttle,
            speed: o.car.speed,
            gear: o.car.drivetrain.gear,
            shifting: o.car.drivetrain.shiftTimer > 0,
            limiter: o.car.drivetrain.limiter,
            tc: o.car.tcActive,
            active: true,
          });
        }
      }
      if (this.ghost.visible && this.ghost.recordingCarId) {
        const gp = this.ghost.position;
        const gcfg = getCarConfig(this.ghost.recordingCarId);
        const gs = this.ghost.speed;
        others.push({
          id: 'ghost',
          carId: this.ghost.recordingCarId,
          x: gp.x,
          y: gp.y,
          z: gp.z,
          rpm: Math.max(gcfg.engine.idleRpm, Math.min(gcfg.engine.redlineRpm, gcfg.engine.idleRpm + gs * 95)),
          redline: gcfg.engine.redlineRpm,
          throttle: 0.65,
          speed: gs,
          gear: 4,
          shifting: false,
          limiter: false,
        });
      }
      const cam = this.chase.camera;
      this.audio.update(frameDt, {
        rpm: this.car.drivetrain.rpm,
        redline: this.cfg.engine.redlineRpm,
        throttle: this.lastThrottle,
        speed: this.car.speed,
        slip,
        gear: this.car.drivetrain.gear,
        shifting: this.car.drivetrain.shiftTimer > 0,
        surface: this.car.wheels[0].surface.id,
        theme,
        carId: this.cfg.id,
        limiter: this.car.drivetrain.limiter,
        tc: this.car.tcActive,
        cameraMode: this.cameraMode,
        listener: {
          x: cam.position.x,
          y: cam.position.y,
          z: cam.position.z,
          rightX: cam.matrixWorld.elements[0],
          rightZ: cam.matrixWorld.elements[2],
        },
        others,
      });
    }

    tR = this.lapProf('render.audio', tR);
    const camera = this.chase.camera;
    const mode = this.cameraMode;
    const fog = this.scene.fog as THREE.Fog;
    this.refreshLook();
    if (mode === 4 && this.circuitLive) {
      // Pull the fog back in the circuit overview so the whole lap stays visible
      const span = Math.max(this.track.bounds.maxX - this.track.bounds.minX, this.track.bounds.maxZ - this.track.bounds.minZ);
      fog.near = Math.max(this.fogNearNow, span * 0.7);
      fog.far = Math.max(this.fogFarNow, span * 3.2);
    } else {
      // Graphics preset visibility multiplier (Low fades scenery in much earlier)
      const fg = this.gfxDef.fogScale;
      fog.near = this.fogNearNow * Math.min(1, fg);
      fog.far = this.fogFarNow * fg;
    }
    tR = this.lapProf('render.look', tR);

    if (mode <= 1) {
      const endActive = this.road !== null;
      const kerbShake = endActive ? 0 : this.kerbLevel * Math.min(1, this.car.speedAbs / 25);
      this.chase.mode = mode;
      this.chase.setFov(this.cameraFov);
      this.chase.update(frameDt, this.carPos, this.carQuat, this.car.speed, braking, kerbShake);
      this.cameraFov = camera.fov;
    } else if (mode === 4 && this.circuitLive) {
      // Circuit overview: fixed camera framing the whole loop
      const ov = this.track.overview;
      camera.position.copy(ov.position);
      camera.lookAt(ov.target);
      this.cameraFov += (48 - this.cameraFov) * (1 - Math.exp(-frameDt * 8));
      if (Math.abs(camera.fov - this.cameraFov) > 0.02) {
        camera.fov = this.cameraFov;
        camera.updateProjectionMatrix();
      }
    } else {
      // Cockpit / hood: rigidly attached to the body
      const eye = this.cfg.body.cockpit.eye;
      const cog = this.cfg.cogHeight;
      let lx: number;
      let ly: number;
      let lz: number;
      let lookZ: number;
      let targetFov: number;
      if (mode === 2) {
        lx = eye[0];
        ly = eye[1] - cog;
        lz = eye[2];
        lookZ = lz - 10;
        targetFov = 74;
        if (this.chase.feel.dynamicFov) targetFov += Math.min(1, this.car.speedAbs / 80) * 5;
      } else {
        // Hood camera: just above the bonnet, in front of the windscreen and mirrors
        lx = 0;
        lz = this.cfg.body.cabin.windshieldBase[0] - 0.55;
        ly = this.hoodTopAt(lz) + 0.07 - cog;
        lookZ = lz - 10;
        targetFov = 68;
        if (this.chase.feel.dynamicFov) targetFov += Math.min(1, this.car.speedAbs / 80) * 6;
      }
      this._fwd.set(lx, ly, lz).applyQuaternion(this.carQuat).add(this.carPos);
      camera.position.copy(this._fwd);
      this._look.set(lx, ly - (mode === 2 ? 0.2 : 0.12), lookZ).applyQuaternion(this.carQuat).add(this.carPos);
      camera.lookAt(this._look);
      this.cameraFov += (targetFov - this.cameraFov) * (1 - Math.exp(-frameDt * 8));
      if (Math.abs(camera.fov - this.cameraFov) > 0.02 || mode === 2 || mode === 3) {
        camera.fov = this.cameraFov;
        camera.updateProjectionMatrix();
      }
    }

    tR = this.lapProf('render.camera', tR);
    // Headlights follow the body (beams + soft light cones)
    {
      const cog = this.cfg.cogHeight;
      const frontZ = this.cfg.body.cabin.windshieldBase[0] - 1.55;
      const half = this.cfg.width * 0.3;
      const beamsOn = this.headKNow > 0.02;
      for (let i = 0; i < 2; i++) {
        const side = i === 0 ? -1 : 1;
        this._fwd.set(side * half, 0.62 - cog, frontZ).applyQuaternion(this.carQuat).add(this.carPos);
        this.headlights[i].position.copy(this._fwd);
        this._look.set(side * half * 0.6, 0.05 - cog, frontZ - 18).applyQuaternion(this.carQuat).add(this.carPos);
        this.headlightTargets[i].position.copy(this._look);
        this.headlightTargets[i].updateMatrixWorld();
        const cone = this.headlightCones[i];
        if (cone) {
          cone.visible = beamsOn && mode !== 4;
          cone.position.copy(this._fwd);
          cone.quaternion.copy(this.carQuat);
          // Slight downward tilt so the cone sits on the road
          cone.rotateX(0.055);
          cone.position.y -= 0.08;
        }
      }
    }

    // Sun and shadow frustum follow the car so shadows stay sharp. The target is snapped to the
    // shadow-map texel grid in light space, so the shadow edges do not shimmer at speed.
    this._shR.crossVectors(this._shUp, this.sunDir);
    if (this._shR.lengthSq() < 1e-6) this._shR.set(1, 0, 0);
    this._shR.normalize();
    this._shU.crossVectors(this.sunDir, this._shR).normalize();
    const texel = (this.shadowExtent * 2) / (this.sun.shadow.mapSize.x || 2048);
    const sx = Math.round(this.carPos.dot(this._shR) / texel) * texel;
    const sy = Math.round(this.carPos.dot(this._shU) / texel) * texel;
    const sz = this.carPos.dot(this.sunDir);
    this._shT.copy(this._shR).multiplyScalar(sx).addScaledVector(this._shU, sy).addScaledVector(this.sunDir, sz);
    this.sun.position.copy(this._shT).addScaledVector(this.sunDir, 110);
    this.sun.target.position.copy(this._shT);
    this.sun.target.updateMatrixWorld();

    // Sky dome stays centred on the camera
    this.skyPos.copy(camera.position);
    this.sky.position.copy(this.skyPos);
    tR = this.lapProf('render.sunSky', tR);

    // Weather particles around the camera
    this.fx.update(frameDt, camera, this.carPos, this.wx);
    tR = this.lapProf('render.weatherFx', tR);

    // Cockpit fill light
    if (mode === 2) {
      this.cockpitLight.intensity = this.cockpitLightBase;
      this.cockpitLight.position.copy(camera.position);
      this.cockpitLight.position.y -= 0.05;
    } else {
      this.cockpitLight.intensity = 0;
    }

    // ---- Environment update (Phase 10): sway, windscreen rain, ambient life, road reaction, grade ----
    {
      const cockpit = mode === 2 && !this.road;
      const lv = this.car.body.linvel();
      this._vel.set(lv.x, lv.y, lv.z);
      if (this.circuitLive && this.track) this.track.setSway(this.simTime, this.carPos, this._vel, this.gfxDef.sway);
      this.windscreen.update(frameDt, this.wx.rain, speedKmh, cockpit);
      this.ambient.update(frameDt, this.simTime, this.carPos);
      if (this.road) this.road.animate(frameDt, this.simTime, this.carPos);
      const w0 = this.car.wheels[0];
      this.roadFx.update(
        frameDt,
        this.wx,
        this.carPos,
        this.carQuat,
        this.car.speedAbs,
        this.cfg.width,
        !!w0 && w0.contact && w0.surface.id === 'asphalt',
      );
      this.updateGrade();
    }
    tR = this.lapProf('render.env', tR);

    // ---- Ghost replay (visual only; hidden during the mirror pass) ----
    {
      const raceOk = !this.race || (this.race.state !== 'countdown' && this.race.state !== 'finished');
      const allowed = this.circuitLive && this.ghostMode !== 'off' && raceOk && !this.road;
      const gt = this.timer ? this.timer.lapElapsed + alpha * FIXED_DT : 0;
      this.ghostBaseVisible = this.ghost.update(gt, allowed);
      if (allowed && !this.ghostBaseVisible && this.ghost.visible) this.ghost.setVisible(false);
    }
    tR = this.lapProf('render.ghost', tR);

    // ---- Render pipeline with frame statistics ----
    const info = this.renderer.info;
    info.reset();
    const perf = this.perfNow;
    perf.mirrorCalls = 0;
    perf.mirrorTris = 0;
    perf.mirrorMs = 0;
    perf.mainCalls = 0;
    perf.mainTris = 0;
    perf.renderCalls = 0;
    perf.renderTris = 0;
    perf.renderMs = 0;
    perf.postCalls = 0;
    perf.totalMs = 0;
    {
      // Mirrors draw in cockpit view on circuits AND endless modes: the centre mirror always shows
      // the live road behind (in chase view no mirror glass is on screen, so no pass is needed).
      const cockpit = mode === 2;
      let tMark = performance.now();
      const mirrorMode: MirrorQuality = cockpit && (this.circuitLive || this.road) ? this.mirrorCap() : 'off';
      if (mirrorMode !== 'off') {
        const c0 = info.render.calls;
        const t0 = info.render.triangles;
        const hiddenState = {
          before: () => {
            this.mirrors.group.visible = false;
            this.fx.group.visible = false;
            this.carFx.group.visible = false;
            this.ambient.group.visible = false;
            this.roadFx.group.visible = false;
            this.debris.group.visible = false;
            this.ghost.setVisible(false);
          },
          after: () => {
            this.mirrors.group.visible = true;
            this.fx.group.visible = true;
            this.carFx.group.visible = true;
            this.ambient.group.visible = this.ambient.groupVisible;
            this.roadFx.group.visible = true;
            this.debris.group.visible = true;
            this.ghost.setVisible(this.ghostBaseVisible);
            this.mirrorCallsAfter = info.render.calls - c0;
            this.mirrorTrisAfter = info.render.triangles - t0;
          },
        };
        const bc = this.cfg.body;
        const vw = bc.visualWidth ?? this.cfg.width;
        const mY = bc.cabin.windshieldBase[1] + 0.075;
        const mZ = bc.cockpit.eye[2] - 1.30 + 0.095;
        const mt = Math.max(0, Math.min(1, (mY - bc.taperStart) / Math.max(0.01, bc.taperTop - bc.taperStart)));
        const mX = (vw * 0.5 - 0.02) * (1 - bc.taperAmount * mt * mt) + 0.105 - 0.006;
        const doorAnchors = [
          { x: -mX, y: mY, z: mZ },
          { x: mX, y: mY, z: mZ },
        ];
        this.mirrors.render(this.renderer, mirrorMode, this.carPos, this.carQuat, bc.cockpit.eye, this.cfg.cogHeight, this.cfg.width, hiddenState, bc.cabin.roofRear, doorAnchors);
        if (this.mirrors.renderedThisFrame) {
          perf.mirrorCalls = this.mirrorCallsAfter;
          perf.mirrorTris = this.mirrorTrisAfter;
        }
        perf.mirrorMs = performance.now() - tMark;
        tMark = performance.now();
      } else {
        this.mirrors.render(this.renderer, 'off', this.carPos, this.carQuat, [0, 0, 0], 0, this.cfg.width, { before() {}, after() {} }, this.cfg.body.cabin.roofRear);
      }
      tR = this.lapProf('render.mirrors', tR);
      const c1 = info.render.calls;
      const t1 = info.render.triangles;
      const bloomOn = this.gfxDef.bloom > 0;
      const glassOn = cockpit && this.windscreen.refractActive(cockpit);
      const aspect = this.renderer.domElement.width / Math.max(1, this.renderer.domElement.height);
      const gradeOn = this.gfxDef.grade;
      const look = this.resolveGradeLook();
      // Camera matrices for motion blur (previous frame's view-projection -> reprojection)
      camera.updateMatrixWorld();
      camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
      this.curViewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      this.invViewProj.copy(this.curViewProj).invert();
      // Camera cut guard: after a respawn, teleport, reset or camera-mode change the view jumps
      // to a completely different place. Reprojecting this frame through the previous camera
      // would paint ghost copies of the old view over the new one, so skip blur for that frame
      // and restart the history from the new camera.
      camera.getWorldDirection(this._camFwd);
      let camCut = this.camCutPending;
      this.camCutPending = false;
      if (!camCut && this.hasPrevCam) {
        const jump = this._prevCamPos.distanceTo(camera.position);
        const turn = Math.acos(Math.max(-1, Math.min(1, this._prevCamDir.dot(this._camFwd))));
        if (jump > 4.5 || turn > 0.3) camCut = true;
      }
      this._prevCamPos.copy(camera.position);
      this._prevCamDir.copy(this._camFwd);
      this.hasPrevCam = true;
      const blurAllowed = this.gfxDef.motionBlur && this.envUser.motionBlur && !camCut;
      const blurStrength = blurAllowed && this.prevViewProj ? Math.min(1, this.car.speedAbs / 55) * 0.75 : 0;
      const blurOn = blurStrength > 0.02;
      // Desert heat haze over the horizon (cheap UV wobble in the composite pass)
      const heat = this.track && !this.road && this.track.def.theme === 'desert' ? 0.85 * (1 - this.nightLevelNow) : 0;
      // Sun screen position and visibility for the crepuscular ray pass (High / Ultra)
      const raysWanted = this.gfxDef.godRays > 0;
      let sunUv: [number, number] = [0.5, 0.9];
      let sunVis = 0;
      if (raysWanted && this.physSunDir.y > -0.04) {
        this._sunProj.copy(camera.position).addScaledVector(this.physSunDir, 1000).project(camera);
        camera.getWorldDirection(this._camFwd);
        if (this._sunProj.z < 1 && this._camFwd.dot(this.physSunDir) > 0) {
          sunUv = [this._sunProj.x * 0.5 + 0.5, this._sunProj.y * 0.5 + 0.5];
          sunVis =
            Math.max(0, Math.min(1, (this.physSunDir.y + 0.02) / 0.14)) *
            (1 - this.wx.cloud * 0.8) *
            (1 - this.nightLevelNow);
        }
      }
      const postOn = glassOn || bloomOn || gradeOn || (raysWanted && sunVis > 0.002) || blurOn || heat > 0.02;
      if (postOn) {
        this.postFx.resize(this.renderer.domElement.width, this.renderer.domElement.height);
        this.postFx.beginScene(this.renderer);
        this.renderer.render(this.scene, camera);
        tR = this.lapProf('render.sceneSubmit', tR);
        this.postFx.composite(this.renderer, {
          bloomOn,
          bloom: this.gfxDef.bloom,
          glassOn,
          aspect,
          gradeOn,
          grade: look,
          exposure: this.exposureNow,
          raysOn: raysWanted,
          rayStrength: this.gfxDef.godRays * 0.85,
          sunUv,
          sunVis,
          sunColor: [1.0, 0.86, 0.64],
          blurOn,
          blurStrength,
          invViewProj: this.invViewProj,
          prevViewProj: this.prevViewProj ?? undefined,
          heat,
          time: this.simTime,
        });
        tR = this.lapProf('render.post', tR);
      } else {
        this.renderer.render(this.scene, camera);
        tR = this.lapProf('render.sceneSubmit', tR);
        this.postFx.markIdle();
      }
      if (!this.prevViewProj) this.prevViewProj = new THREE.Matrix4();
      this.prevViewProj.copy(this.curViewProj);
      if (cockpit) this.windscreen.renderOverlay(this.renderer, cockpit);
      tR = this.lapProf('render.overlay', tR);
      perf.mainCalls = info.render.calls - c1;
      perf.mainTris = info.render.triangles - t1;
      perf.renderCalls = info.render.calls;
      perf.renderTris = info.render.triangles;
      perf.renderMs = performance.now() - tMark;
      perf.postCalls = this.postFx.stats.passes.scene + this.postFx.stats.passes.bloom + this.postFx.stats.passes.composite;
      perf.totalMs = perf.mirrorMs + perf.renderMs;
    }
  }

  private mirrorCallsAfter = 0;
  private mirrorTrisAfter = 0;

  /** Effective mirror quality: the user setting, capped by the graphics preset. */
  private mirrorCap(): MirrorQuality {
    const cap = this.gfxDef.mirrors;
    const u = this.envUser.mirrorQuality;
    if (cap === 'off' || u === 'off') return 'off';
    if (cap === 'low') return 'low';
    return u;
  }

  /** Apply the user environment settings and the graphics preset caps to all environment systems. */
  private applyEnvGraphics(): void {
    const g = this.gfxDef;
    if (!this.mirrors) return;
    this.mirrors.setQuality(this.mirrorCap());
    this.windscreen.setQuality(g.screenRain);
    this.roadFx.setPreset(g);
    this.ambient.setEnabled(this.envUser.ambientLife);
    this.ambient.setPreset(g.ambient);
    this.road?.setAmbient(this.envUser.ambientLife && g.ambient);
    if (this.circuitLive && this.track) {
      this.track.setReflections(g.reflections);
      this.track.setWetness(this.wx.wetness);
      this.track.setDetail(g.splat);
      this.track.setSubsurface(g.sss);
    }
    this.wetnessApplied = -1;
    if (this.model) {
      this.model.setPaintReflections(g.reflections);
      this.model.setSubsurface(g.sss);
    }
  }

  /** User environment settings (mirror quality, ambient life). Saved by the game store. */
  setEnvSettings(partial: { mirrorQuality?: MirrorQuality; ambientLife?: boolean; colourLook?: ColourLook; motionBlur?: boolean }): void {
    if (partial.mirrorQuality) this.envUser.mirrorQuality = partial.mirrorQuality;
    if (typeof partial.ambientLife === 'boolean') this.envUser.ambientLife = partial.ambientLife;
    if (partial.colourLook) this.envUser.colourLook = partial.colourLook;
    if (typeof partial.motionBlur === 'boolean') this.envUser.motionBlur = partial.motionBlur;
    this.applyEnvGraphics();
  }

  /** Resolve the active colour look: the chosen look, or one picked from time of day and weather. */
  private resolveGradeLook(): { exposure: number; contrast: number; saturation: number; lift: [number, number, number]; gain: [number, number, number]; tint: [number, number, number] } {
    let id = this.envUser.colourLook;
    if (id === 'auto') {
      if (this.nightLevelNow > 0.55) id = 'cinematic';
      else if (this.duskNow > 0.4) id = 'warm';
      else if (this.wx.cloud > 0.45 || this.wx.rain > 0.08 || this.wx.snow > 0.08) id = 'cool';
      else id = 'neutral';
    }
    this.gradeLookNow = id;
    return this.gradePresets[id] ?? this.gradePresets.neutral;
  }

  /** Colour grade overlay: warm at dusk, deep blue at night, cool and grey in cloud / rain, pale in snow. */
  private updateGrade(): void {
    const el = this.gradeEl;
    const useShaderGrade = this.gfxDef.grade;
    if (useShaderGrade) {
      const g = this.resolveGradeLook();
      const key = 'shader:' + g.exposure + ':' + g.contrast + ':' + g.saturation + ':' + g.tint.join(',');
      if (key !== this.gradeKey) {
        this.gradeKey = key;
        if (el) el.style.display = 'none';
      }
      return;
    }
    if (!el) return;
    const dayK = this.dayKNow;
    const nightK = this.nightLevelNow;
    const duskK = this.duskNow;
    const cloud = this.wx.cloud;
    const rain = this.wx.rain;
    const snow = this.wx.snow;
    // Weighted tint contributions
    let r = 0, g = 0, b = 0, a = 0;
    const add = (cr: number, cg: number, cb: number, w: number) => {
      r += cr * w;
      g += cg * w;
      b += cb * w;
      a += w;
    };
    add(255, 138, 70, duskK * 0.22 * dayK);
    add(18, 32, 78, nightK * 0.3);
    add(110, 128, 148, cloud * 0.18);
    add(60, 84, 108, rain * 0.2);
    add(214, 226, 238, snow * 0.16);
    if (a < 0.01) {
      if (this.gradeKey !== 'none') {
        this.gradeKey = 'none';
        el.style.display = 'none';
      }
      return;
    }
    const cr = Math.round(r / a), cg = Math.round(g / a), cb = Math.round(b / a);
    const al = Math.min(0.4, a).toFixed(3);
    const key = `${cr},${cg},${cb},${al}`;
    if (key === this.gradeKey) return;
    this.gradeKey = key;
    el.style.display = 'block';
    el.style.background = `linear-gradient(180deg, rgba(${cr},${cg},${cb},${al}) 0%, rgba(${cr},${cg},${cb},${(Number(al) * 0.35).toFixed(3)}) 100%)`;
  }

  /** Register scene roots for profiler draw-call attribution (scenery, cars, fx, mirrors ...). */
  setProfilerRoots(): void {
    const entries: Array<{ root: THREE.Object3D; name: string }> = [];
    const add = (root: THREE.Object3D | null | undefined, name: string) => {
      if (root) entries.push({ root, name });
    };
    add(this.track?.group, 'scenery');
    add(this.road?.group, 'scenery');
    add(this.fx?.group, 'weatherFx');
    add(this.carFx?.group, 'effects');
    add(this.roadFx?.group, 'roadFx');
    add(this.ambient?.group, 'ambient');
    add(this.debris?.group, 'debris');
    add(this.mirrors?.group, 'mirrors');
    add(this.sky, 'sky');
    add((this.ghost as unknown as { group?: THREE.Object3D; mesh?: THREE.Object3D }).group ?? null, 'ghost');
    if (this.model) for (const r of this.model.profilingRoots()) add(r, 'car.player');
    if (this.race) {
      for (const o of this.race.opponents) for (const r of o.model.profilingRoots()) add(r, 'car.ai');
    }
    this.prof.setRoots(entries);
  }

  /** Live state of all environment systems, for telemetry and the cost tests. */
  getEnvState() {
    const g = this.gfxDef;
    const cockpit = this.cameraMode === 2 && !this.road;
    return {
      presets: { mirrors: g.mirrors, bloom: g.bloom, screenRain: g.screenRain, ambient: g.ambient, sway: g.sway, reflections: g.reflections, puddles: g.puddles },
      settings: { ...this.envUser },
      mirrors: { ...this.mirrors.stats(), effective: this.mirrorCap(), cockpit },
      windscreen: {
        quality: this.windscreen.currentQuality,
        wet: +this.windscreen.wet.toFixed(3),
        wiper: +this.windscreen.wiper.toFixed(2),
        refract: this.windscreen.refractActive(cockpit),
        plain: this.windscreen.plainActive(cockpit),
        broken: this.windscreen.broken,
      },
      road: this.roadFx.stats(),
      ambient: this.ambient.stats(),
      post: this.postFx.stats,
      sway: this.circuitLive && this.track ? this.track.swayStats() : { meshes: 0, enabled: false },
      trackside: this.circuitLive && this.track ? this.track.tracksideStats() : null,
      grade: this.gradeKey,
      perf: { ...this.perfNow },
    };
  }

  /** Upper body height (m above ground) at a body-local z position. */
  private hoodTopAt(z: number): number {
    const pts = this.cfg.body.profile;
    let best = 0.5;
    for (let i = 0; i < pts.length; i++) {
      const [z0, y0] = pts[i];
      const [z1, y1] = pts[(i + 1) % pts.length];
      if (z0 === z1) continue;
      if (z >= Math.min(z0, z1) && z <= Math.max(z0, z1)) {
        const y = y0 + ((y1 - y0) * (z - z0)) / (z1 - z0);
        if (y > best) best = y;
      }
    }
    return best;
  }

  /** Create/resume the Web Audio context. Call from a user gesture (key press, click). */
  resumeAudio(): Promise<string> {
    return this.audio.resumeAudio();
  }

  /** Mute all game audio while the garage (or another screen) is shown. */
  setAudioActive(on: boolean): void {
    this.audio.setActive(on);
  }

  /** Master volume (0..1) and mute switch, saved in the garage store. */
  setAudioSettings(volume: number, muted: boolean): void {
    this.audio.setVolume(volume);
    this.audio.setMuted(muted);
  }

  getAudioState() {
    return this.audio.getState();
  }

  /**
   * Apply a graphics preset to the live scene: shadow map size and frustum, sun shadow on/off,
   * particle budgets and the visibility multiplier used in render(). The renderer pixel ratio
   * and the vignette overlay are handled by Game (it owns the renderer and the DOM).
   */
  setGraphics(preset: GraphicsPreset): void {
    const g = GRAPHICS_DEFS[preset] ?? GRAPHICS_DEFS.high;
    this.gfxDef = g;
    this.shadowExtent = g.shadowExtent;
    const sc = this.sun.shadow.camera;
    sc.left = -g.shadowExtent;
    sc.right = g.shadowExtent;
    sc.top = g.shadowExtent;
    sc.bottom = -g.shadowExtent;
    sc.updateProjectionMatrix();
    if (this.sun.shadow.mapSize.x !== g.shadowMapSize) {
      this.sun.shadow.mapSize.set(g.shadowMapSize, g.shadowMapSize);
      // Free the old shadow render target so it is rebuilt at the new resolution
      this.sun.shadow.map?.dispose();
      (this.sun.shadow as unknown as { map: unknown }).map = null;
    }
    this.sun.castShadow = g.shadows;
    this.fx.setQuality(g.particles);
    this.carFx.setQuality(Math.min(1, g.particles), g.debris);
    this.debris?.setMaxParts(g.maxDebrisParts);
    this.envUser.mirrorQuality = this.envUser.mirrorQuality ?? 'real';
    this.applyEnvGraphics();
  }

  /** Live graphics state for telemetry / tests. */
  getGraphicsState() {
    const g = this.gfxDef;
    const sc = this.sun.shadow.camera;
    return {
      preset: g.id,
      pixelRatio: this.renderer.getPixelRatio(),
      shadows: this.sun.castShadow,
      shadowMapSize: this.sun.shadow.mapSize.x,
      shadowMapLive: this.sun.shadow.map ? this.sun.shadow.map.width : 0,
      shadowExtent: g.shadowExtent,
      shadowCameraWidth: sc.right - sc.left,
      particles: g.particles,
      fogScale: g.fogScale,
      vignette: g.vignette,
      mirrors: g.mirrors,
      bloom: g.bloom,
      screenRain: g.screenRain,
      ambient: g.ambient,
      sway: g.sway,
      reflections: g.reflections,
      puddles: g.puddles,
      debris: g.debris,
      maxDebrisParts: g.maxDebrisParts,
      rayleigh: g.rayleigh,
      godRays: g.godRays,
      grade: g.grade,
      gradeLook: this.gradeLookNow,
      colourLook: this.envUser.colourLook,
      sss: g.sss,
      splat: g.splat,
      motionBlur: g.motionBlur && this.envUser.motionBlur,
    };
  }

  isShifting(): boolean {
    return this.car.drivetrain.shiftTimer > 0;
  }

  isLimiting(): boolean {
    return this.car.drivetrain.limiter;
  }

  /** Telemetry snapshot for the HUD, debugging and automated tests. */
  getTelemetry() {
    const t = this.car.body.translation();
    const r = this.car.body.rotation();
    const v = this.car.body.linvel();
    const a = this.car.body.angvel();
    const road = this.road;
    const run = this.run;
    const endActive = road !== null && run !== null;
    const offTrack = endActive
      ? Math.abs(this.lateral) > road.halfWidth + 0.45
      : Math.abs(this.lateral) > this.track.halfWidth + this.track.kerbWidth + 0.6;
    return {
      carId: this.cfg.id,
      carName: this.cfg.name,
      playMode: endActive ? 'endless' : 'circuit',
      circuitId: road ? road.id : this.track.id,
      circuitName: road ? road.name : this.track.name,
      simTime: this.simTime,
      speedKmh: this.car.speedAbs * 3.6,
      forwardSpeed: this.car.speed,
      rpm: this.car.drivetrain.rpm,
      gear: this.car.drivetrain.gear,
      auto: this.car.drivetrain.auto,
      engineTorque: this.car.drivetrain.engineTorque,
      steerAngle: this.car.steerAngle,
      abs: this.car.absActive,
      tc: this.car.tcActive,
      esc: this.car.escActive,
      setup: { ...this.car.setup },
      cameraMode: this.cameraMode,
      cameraFov: +this.cameraFov.toFixed(2),
      cameraFeel: this.chase.feel,
      // Lap timing is disabled while an endless mode runs.
      lap: endActive ? 0 : this.timer.lap,
      currentLap: endActive ? 0 : this.timer.current,
      lastLap: endActive ? null : this.timer.last,
      bestLap: endActive ? null : this.timer.best,
      sector1: endActive ? null : this.timer.sector1,
      sector2: endActive ? null : this.timer.sector2,
      splitsLast: (endActive ? [null, null, null] : [...this.timer.splitsLast]) as [number | null, number | null, number | null],
      sectorBest: (endActive ? [null, null, null] : [...this.timer.sectorBest]) as [number | null, number | null, number | null],
      lastDelta: endActive ? null : this.timer.lastDelta,
      // Live delta vs best lap for this circuit and car (or the session best when nothing is saved)
      delta: endActive ? null : (this.deltaValue === null ? null : +this.deltaValue.toFixed(3)),
      deltaRef: endActive ? null : this.deltaRef,
      deltaLap: endActive || !this.deltaTrace ? null : this.deltaTrace.lap,
      ghost: this.ghost.stats(),
      gforce: { lat: +this.gLat.toFixed(3), long: +this.gLong.toFixed(3) },
      throttle: +this.lastThrottle.toFixed(3),
      brake: +this.car.brakePedal.toFixed(3),
      rumble: { strong: +this.rumbleStrong.toFixed(3), weak: +this.rumbleWeak.toFixed(3), kerb: +this.kerbLevel.toFixed(3) },
      invalid: endActive ? false : this.timer.invalid,
      invalidReason: endActive ? '' : this.timer.invalidReason,
      lastValid: endActive ? true : this.timer.lastValid,
      lastInvalidReason: endActive ? '' : this.timer.lastInvalidReason,
      validLaps: endActive ? 0 : this.timer.validLaps,
      invalidLaps: endActive ? 0 : this.timer.invalidLaps,
      sampleIdx: this.sampleIdx,
      lateral: this.lateral,
      offTrack,
      trackLength: road ? 0 : this.track.length,
      trackTheme: road ? road.id : this.track.def.theme,
      endless: endActive
        ? {
            modeId: road.id,
            modeName: road.name,
            distanceM: run.distanceM,
            timeS: run.timeS,
            topSpeedKmh: run.topSpeedKmh,
            crashes: run.crashes,
            resets: run.resets,
            score: run.score,
            best: { ...run.best },
            bestScore: run.best.score,
            bestDistanceM: run.best.distanceM,
            newRecord: run.newRecord,
            crashFlash: run.crashFlash,
            crashText: run.crashText,
            road: road.stats(),
          }
        : null,
      pos: { x: t.x, y: t.y, z: t.z },
      quat: { x: r.x, y: r.y, z: r.z, w: r.w },
      vel: { x: v.x, y: v.y, z: v.z },
      angvel: { x: a.x, y: a.y, z: a.z },
      physicsMs: this.physicsMs,
      fx: this.carFx ? this.carFx.stats() : { smoke: 0, sparks: 0, skidQuads: 0, debris: 0 },
      debris: this.debris ? this.debris.stats() : { live: 0, asleep: 0, max: 0, tris: 0 },
      glassIntact: {
        windscreen: this.model ? this.model.glassIntact('windscreen') : true,
        sideL: this.model ? this.model.glassIntact('sideL') : true,
        sideR: this.model ? this.model.glassIntact('sideR') : true,
      },
      env: this.mirrors ? this.getEnvState() : null,
      weatherFx: this.fx ? this.fx.stats() : { rain: 0, snow: 0, splash: 0 },
      damage: this.condition.telemetry(),
      time: {
        hours: this.timeHours,
        cycle: this.timeCycle,
        dayK: this.dayKNow,
        nightLevel: this.nightLevelNow,
        sunElevationDeg: +((this.sunElevationNow * 180) / Math.PI).toFixed(1),
        sunDir: { x: +this.sunDir.x.toFixed(3), y: +this.sunDir.y.toFixed(3), z: +this.sunDir.z.toFixed(3) },
        sunIntensity: +this.sunIntensityNow.toFixed(2),
        hemiIntensity: +this.hemiIntensityNow.toFixed(2),
        exposure: +this.exposureNow.toFixed(2),
        headlights: +this.headKNow.toFixed(2),
        lampLevel: +this.lampApplied.toFixed(2),
        coneOpacity: this.coneMat ? +this.coneMat.opacity.toFixed(3) : 0,
      },
      weather: {
        id: this.wx.id,
        label: this.wx.label,
        targetId: this.wxTo.id,
        auto: this.weatherAuto,
        nextIn: this.weatherAuto ? Math.max(0, this.weatherTimer) : null,
        blend: this.wxT,
        asphaltGrip: this.wx.asphaltGrip,
        offGrip: this.wx.offGrip,
        snowGrip: this.wx.snowGrip,
        rollingAdd: this.wx.rollingAdd,
        wetness: this.wx.wetness,
        cloud: this.wx.cloud,
        rain: this.wx.rain,
        snow: this.wx.snow,
        fogNear: this.fogNearNow,
        fogFar: this.fogFarNow,
      },
      race: this.raceTelemetry(),
      wheels: this.car.wheels.map((w, i) => ({
        contact: w.contact,
        surface: w.surface.id,
        fz: w.fz,
        fx: w.fx,
        fy: w.fy,
        slipRatio: w.slipRatio,
        slipAngle: w.slipAngle,
        omega: w.omega,
        brakeT: w.brakeT,
        driveT: this.car.drivetrain.wheelTorque[i],
        compression: w.compression,
      })),
    };
  }
}
