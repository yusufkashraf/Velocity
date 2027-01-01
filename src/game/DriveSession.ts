import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Input } from '../engine/Input';
import type { SurfaceDef } from '../engine/Surface';
import { Car, type CarInput } from '../vehicles/Car';
import { CarModel, type CarModelOptions } from '../vehicles/CarModel';
import type { CarConfig, CarSetup } from '../vehicles/CarConfig';
import { Track } from '../tracks/Track';
import { DEFAULT_CIRCUIT_ID, getCircuitDef } from '../tracks/circuits';
import { ChaseCamera } from '../cameras/ChaseCamera';
import { LapTimer } from '../systems/LapTimer';

export const FIXED_DT = 1 / 120;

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
  uniform float sunPower;
  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;
    vec3 col = mix(horizonColor, topColor, pow(clamp(h, 0.0, 1.0), 0.55));
    col = mix(col, bottomColor, smoothstep(0.0, -0.22, h));
    float s = max(dot(d, normalize(sunDir)), 0.0);
    col += sunTint * (pow(s, 420.0) * sunPower + pow(s, 10.0) * sunPower * 0.08);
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

  private cfg!: CarConfig;
  private cameraFov = 58;
  private sampleIdx = 0;
  private lateral = 0;
  private simTime = 0;
  private physicsMs = 0;
  private readonly carPos = new THREE.Vector3();
  private readonly carQuat = new THREE.Quaternion();
  private readonly surfaceOfBound = (handle: number): SurfaceDef => this.track.surfaceOf(handle);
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
      },
    });
    const skyGeo = new THREE.SphereGeometry(2600, 32, 16);
    this.sky = new THREE.Mesh(skyGeo, this.skyMat);
    this.sky.frustumCulled = false;
    this.scene.add(this.sky);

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

    // Headlights for night circuits
    for (let i = 0; i < 2; i++) {
      const light = new THREE.SpotLight(0xf2f6ff, 0, 85, 0.58, 0.65, 1.25);
      light.castShadow = false;
      const target = new THREE.Object3D();
      this.scene.add(light, target);
      light.target = target;
      this.headlights.push(light);
      this.headlightTargets.push(target);
    }

    // ---- Physics world + circuit ----
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = FIXED_DT;
    this.circuitId = circuitId;
    this.track = new Track(this.world, circuitId);
    this.scene.add(this.track.group);
    this.timer = this.makeTimer();
    this.applyTheme();
    this.setCar(cfg, options, setup);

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

  /** Apply the circuit's sky, fog, sun, hemisphere and exposure. */
  private applyTheme(): void {
    const pal = this.track.def.palette;
    const fog = this.scene.fog as THREE.Fog;
    fog.color.setHex(pal.fogColor);
    fog.near = pal.fogNear;
    fog.far = pal.fogFar;
    this.sunDir.set(pal.sunDir[0], pal.sunDir[1], pal.sunDir[2]).normalize();
    const u = this.skyMat.uniforms;
    (u.topColor.value as THREE.Color).setHex(pal.skyTop);
    (u.horizonColor.value as THREE.Color).setHex(pal.skyHorizon);
    (u.bottomColor.value as THREE.Color).setHex(pal.skyBottom);
    (u.sunDir.value as THREE.Vector3).copy(this.sunDir);
    (u.sunTint.value as THREE.Color).setHex(pal.sunColor);
    (u.sunPower.value as number) = pal.night ? 0.6 : 2.4;
    this.hemi.color.setHex(pal.hemiSky);
    this.hemi.groundColor.setHex(pal.hemiGround);
    this.hemi.intensity = pal.hemiIntensity;
    this.sun.color.setHex(pal.sunColor);
    this.sun.intensity = pal.sunIntensity;
    this.renderer.toneMappingExposure = pal.exposure;
    this.scene.environmentIntensity = pal.night ? 0.18 : 0.55;
    for (const l of this.headlights) l.intensity = pal.night ? 750 : 0;
  }

  /** Switch circuit: rebuild the track, timer and sky, then place the car on the grid. */
  setCircuit(circuitId: string): void {
    const id = getCircuitDef(circuitId).id;
    if (this.track && id === this.circuitId) return;
    if (this.track) this.track.dispose(this.scene);
    this.circuitId = id;
    this.track = new Track(this.world, id);
    this.scene.add(this.track.group);
    this.timer = this.makeTimer();
    this.applyTheme();
    this.sampleIdx = this.track.gridSample;
    if (this.car) {
      this.timer.resetSession(this.track.gridSample);
      this.placeCarAt(this.track.gridSample, true);
    }
  }

  /** Swap the active car (or rebuild it with new paint / wheels / setup) and put it on the grid. */
  setCar(cfg: CarConfig, options: CarModelOptions, setup: CarSetup, place = true): void {
    this.cfg = cfg;
    if (this.car) {
      this.car.dispose(this.world);
      this.model.dispose();
    }
    this.car = new Car(cfg, this.world);
    this.car.setSetup(setup);
    this.model = new CarModel(cfg, this.scene, options);
    if (place) {
      this.timer.resetSession(this.track.gridSample);
      this.placeCarAt(this.track.gridSample, true);
    }
  }

  dispose(): void {
    window.removeEventListener('resize', this.onResize);
    this.car?.dispose(this.world);
    this.track?.dispose(this.scene);
    this.model?.dispose();
    this.world?.free();
    this.sky.geometry.dispose();
    this.skyMat?.dispose();
    this.scene.environment?.dispose();
  }

  resize(): void {
    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    this.chase.resize(aspect);
  }

  private placeCarAt(idx: number, isInitial: boolean): void {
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
  }

  private resetToTrack(): void {
    const t = this.car.body.translation();
    const nearest = this.track.nearestSample(t.x, t.z, this.sampleIdx);
    this.placeCarAt(nearest, false);
  }

  fixedUpdate(dt: number, input: Input): void {
    if (input.consumePress('KeyR')) {
      this.resetToTrack();
      return;
    }
    if (input.consumePress('KeyC')) {
      this.cameraMode = ((this.cameraMode + 1) % CAMERA_NAMES.length) as CameraMode;
    }

    const carInput: CarInput = {
      throttle: input.throttle,
      brake: input.brake,
      steer: input.steer,
      handbrake: input.handbrake,
      shiftUp: input.consumePress('KeyE'),
      shiftDown: input.consumePress('KeyQ'),
      toggleAuto: input.consumePress('KeyM'),
    };

    const t0 = performance.now();
    this.car.step(dt, carInput, this.world, this.surfaceOfBound);
    this.world.step();
    this.car.saveSnapshot();
    this.physicsMs += (performance.now() - t0 - this.physicsMs) * 0.05;

    this.simTime += dt;

    const t = this.car.body.translation();
    const idx = this.track.nearestSample(t.x, t.z, this.sampleIdx);
    this.sampleIdx = idx;
    this.lateral = this.track.lateralAt(t.x, t.z, idx).lateral;
    this.timer.update(dt, idx, this.lateral);
  }

  render(alpha: number, frameDt: number): void {
    const braking = this.car.brakePedal > 0.1 || this.car.handbrakeOn;
    this.car.interpolatePose(alpha, this.carPos, this.carQuat);
    const speedKmh = this.car.speedAbs * 3.6;
    this.model.update(alpha, this.car, braking, speedKmh);

    const camera = this.chase.camera;
    const mode = this.cameraMode;
    const fog = this.scene.fog as THREE.Fog;
    const pal = this.track.def.palette;
    if (mode === 4) {
      // Pull the fog back in the circuit overview so the whole lap stays visible
      const span = Math.max(this.track.bounds.maxX - this.track.bounds.minX, this.track.bounds.maxZ - this.track.bounds.minZ);
      fog.near = Math.max(pal.fogNear, span * 0.7);
      fog.far = Math.max(pal.fogFar, span * 3.2);
    } else {
      fog.near = pal.fogNear;
      fog.far = pal.fogFar;
    }

    if (mode <= 1) {
      this.chase.mode = mode;
      this.chase.setFov(this.cameraFov);
      this.chase.update(frameDt, this.carPos, this.carQuat, this.car.speed, braking);
      this.cameraFov = camera.fov;
    } else if (mode === 4) {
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
        targetFov = 66;
      } else {
        // Hood camera: just above the bonnet, in front of the windscreen and mirrors
        lx = 0;
        lz = this.cfg.body.cabin.windshieldBase[0] - 0.55;
        ly = this.hoodTopAt(lz) + 0.07 - cog;
        lookZ = lz - 10;
        targetFov = 68;
      }
      this._fwd.set(lx, ly, lz).applyQuaternion(this.carQuat).add(this.carPos);
      camera.position.copy(this._fwd);
      this._look.set(lx, ly - 0.12, lookZ).applyQuaternion(this.carQuat).add(this.carPos);
      camera.lookAt(this._look);
      this.cameraFov += (targetFov - this.cameraFov) * (1 - Math.exp(-frameDt * 8));
      if (Math.abs(camera.fov - this.cameraFov) > 0.02 || mode === 2 || mode === 3) {
        camera.fov = this.cameraFov;
        camera.updateProjectionMatrix();
      }
    }

    // Headlights follow the body
    if (this.track.def.palette.night) {
      const cog = this.cfg.cogHeight;
      const frontZ = this.cfg.body.cabin.windshieldBase[0] - 1.55;
      const half = this.cfg.width * 0.3;
      for (let i = 0; i < 2; i++) {
        const side = i === 0 ? -1 : 1;
        this._fwd.set(side * half, 0.62 - cog, frontZ).applyQuaternion(this.carQuat).add(this.carPos);
        this.headlights[i].position.copy(this._fwd);
        this._look.set(side * half * 0.6, 0.05 - cog, frontZ - 18).applyQuaternion(this.carQuat).add(this.carPos);
        this.headlightTargets[i].position.copy(this._look);
        this.headlightTargets[i].updateMatrixWorld();
      }
    }

    // Sun and shadow frustum follow the car so shadows stay sharp
    this.sun.position.copy(this.carPos).addScaledVector(this.sunDir, 110);
    this.sun.target.position.copy(this.carPos);
    this.sun.target.updateMatrixWorld();

    // Sky dome stays centred on the camera
    this.skyPos.copy(camera.position);
    this.sky.position.copy(this.skyPos);

    // Cockpit fill light
    if (mode === 2) {
      this.cockpitLight.intensity = this.track.def.palette.night ? 2.6 : 1.6;
      this.cockpitLight.position.copy(camera.position);
      this.cockpitLight.position.y -= 0.05;
    } else {
      this.cockpitLight.intensity = 0;
    }

    this.renderer.render(this.scene, camera);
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
    const offTrack = Math.abs(this.lateral) > this.track.halfWidth + this.track.kerbWidth + 0.6;
    return {
      carId: this.cfg.id,
      carName: this.cfg.name,
      circuitId: this.track.id,
      circuitName: this.track.name,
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
      lap: this.timer.lap,
      currentLap: this.timer.current,
      lastLap: this.timer.last,
      bestLap: this.timer.best,
      sector1: this.timer.sector1,
      sector2: this.timer.sector2,
      splitsLast: [...this.timer.splitsLast] as [number | null, number | null, number | null],
      invalid: this.timer.invalid,
      invalidReason: this.timer.invalidReason,
      lastValid: this.timer.lastValid,
      lastInvalidReason: this.timer.lastInvalidReason,
      validLaps: this.timer.validLaps,
      invalidLaps: this.timer.invalidLaps,
      sampleIdx: this.sampleIdx,
      lateral: this.lateral,
      offTrack,
      trackLength: this.track.length,
      trackTheme: this.track.def.theme,
      pos: { x: t.x, y: t.y, z: t.z },
      quat: { x: r.x, y: r.y, z: r.z, w: r.w },
      vel: { x: v.x, y: v.y, z: v.z },
      angvel: { x: a.x, y: a.y, z: a.z },
      physicsMs: this.physicsMs,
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
