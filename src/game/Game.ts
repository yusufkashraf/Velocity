import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Input } from '../engine/Input';
import { FixedLoop } from '../engine/FixedLoop';
import type { SurfaceDef } from '../engine/Surface';
import { Car, type CarInput } from '../vehicles/Car';
import { CarMesh } from '../vehicles/CarMesh';
import { DEFAULT_CAR } from '../vehicles/CarConfig';
import { TestCircuit } from '../tracks/TestCircuit';
import { ChaseCamera } from '../cameras/ChaseCamera';
import { LapTimer } from '../systems/LapTimer';
import { Hud } from '../ui/Hud';

const FIXED_DT = 1 / 120;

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
  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;
    vec3 col = mix(horizonColor, topColor, pow(clamp(h, 0.0, 1.0), 0.55));
    col = mix(col, bottomColor, smoothstep(0.0, -0.22, h));
    float s = max(dot(d, normalize(sunDir)), 0.0);
    col += vec3(1.0, 0.86, 0.62) * (pow(s, 420.0) * 2.4 + pow(s, 10.0) * 0.2);
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class Game {
  private renderer!: THREE.WebGLRenderer;
  private scene!: THREE.Scene;
  private world!: RAPIER.World;
  private track!: TestCircuit;
  private car!: Car;
  private carMesh!: CarMesh;
  private chase!: ChaseCamera;
  private input!: Input;
  private timer!: LapTimer;
  private hud!: Hud;
  private loop!: FixedLoop;
  private sun!: THREE.DirectionalLight;
  private sky!: THREE.Mesh;
  private skyMat!: THREE.ShaderMaterial;
  private readonly sunDir = new THREE.Vector3(0.52, 0.62, 0.38).normalize();
  private readonly skyPos = new THREE.Vector3();

  private sampleIdx = 0;
  private simTime = 0;
  private physicsMs = 0;
  private readonly carPos = new THREE.Vector3();
  private readonly carQuat = new THREE.Quaternion();
  private readonly surfaceOfBound = (handle: number): SurfaceDef => this.track.surfaceOf(handle);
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

    // ---- Scene ----
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(0xbcd4e8, 200, 1250);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = envTex;
    this.scene.environmentIntensity = 0.55;
    pmrem.dispose();

    // Sky dome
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
      },
    });
    const skyGeo = new THREE.SphereGeometry(2600, 32, 16);
    this.sky = new THREE.Mesh(skyGeo, this.skyMat);
    this.sky.frustumCulled = false;
    this.scene.add(this.sky);

    // Lights
    const hemi = new THREE.HemisphereLight(0xaecbff, 0x51603f, 0.85);
    this.scene.add(hemi);

    this.sun = new THREE.DirectionalLight(0xfff0d8, 3.1);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -50;
    sc.right = 50;
    sc.top = 50;
    sc.bottom = -50;
    sc.near = 1;
    sc.far = 320;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    // ---- Physics world ----
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = FIXED_DT;

    // ---- Track, car, camera ----
    this.track = new TestCircuit(this.world);
    this.scene.add(this.track.group);

    this.car = new Car(DEFAULT_CAR, this.world);
    this.carMesh = new CarMesh(DEFAULT_CAR, this.scene);

    this.chase = new ChaseCamera(window.innerWidth / window.innerHeight);
    this.timer = new LapTimer(this.track.sampleCount, this.track.gridSample);
    this.input = new Input(window);
    this.hud = new Hud();

    this.placeCarAt(this.track.gridSample, true);

    window.addEventListener('resize', this.onResize);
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
    this.input?.dispose();
    if (this.world) {
      this.car?.dispose(this.world);
      this.track?.dispose(this.scene);
      this.world.free();
    }
    this.carMesh?.dispose(this.scene);
    this.sky.geometry.dispose();
    this.skyMat.dispose();
    this.scene?.environment?.dispose();
    this.renderer?.dispose();
  }

  private resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.chase.resize(w / h);
  }

  /** Place the car on the centreline at a sample index and point it along the track. */
  private placeCarAt(idx: number, isInitial: boolean): void {
    const pose = this.track.poseAt(idx, DEFAULT_CAR.cogHeight);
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
  }

  private resetToTrack(): void {
    const t = this.car.body.translation();
    const nearest = this.track.nearestSample(t.x, t.z, this.sampleIdx);
    this.placeCarAt(nearest, false);
  }

  private fixedUpdate(dt: number): void {
    const input = this.input;

    if (input.consumePress('KeyR')) {
      this.resetToTrack();
      return;
    }
    if (input.consumePress('KeyC')) {
      this.chase.mode = this.chase.mode === 0 ? 1 : 0;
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
    this.timer.update(dt, idx);
  }

  private render(alpha: number, frameDt: number): void {
    const braking = this.input.brake > 0.1 || this.input.handbrake;

    this.car.interpolatePose(alpha, this.carPos, this.carQuat);
    this.carMesh.update(alpha, this.car, braking);
    this.chase.update(frameDt, this.carPos, this.carQuat, this.car.speed, braking);

    // Sun and shadow frustum follow the car so shadows stay sharp
    this.sun.position.copy(this.carPos).addScaledVector(this.sunDir, 110);
    this.sun.target.position.copy(this.carPos);
    this.sun.target.updateMatrixWorld();

    // Sky dome stays centred on the camera
    this.skyPos.copy(this.chase.camera.position);
    this.sky.position.copy(this.skyPos);

    this.hud.update(
      {
        speedKmh: this.car.speedAbs * 3.6,
        rpm: this.car.drivetrain.rpm,
        redlineRpm: this.car.cfg.engine.redlineRpm,
        gear: this.car.drivetrain.displayGear,
        shifting: this.car.drivetrain.shiftTimer > 0,
        auto: this.car.drivetrain.auto,
        abs: this.car.absActive,
        tc: this.car.tcActive,
        limiter: this.car.drivetrain.limiter,
      },
      this.timer,
    );

    this.input.endFrame();
    this.renderer.render(this.scene, this.chase.camera);
  }

  /** Telemetry snapshot for debugging and automated tests. */
  getTelemetry() {
    const t = this.car.body.translation();
    const r = this.car.body.rotation();
    const v = this.car.body.linvel();
    const a = this.car.body.angvel();
    return {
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
      lap: this.timer.lap,
      currentLap: this.timer.current,
      lastLap: this.timer.last,
      bestLap: this.timer.best,
      sampleIdx: this.sampleIdx,
      trackLength: this.track.length,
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
