import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { CarModel, type CarModelOptions } from '../vehicles/CarModel';
import type { CarConfig } from '../vehicles/CarConfig';

export interface GarageCameraPreset {
  name: string;
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
}

export const GARAGE_CAMERAS: GarageCameraPreset[] = [
  { name: 'Front 3/4', position: [7.4, 2.7, -8.8], target: [0, 0.5, 0], fov: 32 },
  { name: 'Side', position: [11.6, 1.9, 0.3], target: [0, 0.5, 0], fov: 30 },
  { name: 'Rear 3/4', position: [-7.2, 2.8, 9.0], target: [0, 0.5, 0], fov: 32 },
  { name: 'Low front', position: [5.0, 0.95, -9.6], target: [0, 0.52, -0.2], fov: 36 },
];

/**
 * Studio garage scene: lit turntable, rotating car preview and smooth camera presets.
 */
export class GarageScene {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(36, 1, 0.05, 140);
  private readonly orthoCam = new THREE.OrthographicCamera(-2.8, 2.8, 1.6, -1.6, 0.1, 60);
  private orthoMode: 'side' | 'front' | 'rear34' | 'top' | null = null;
  autoRotate = true;

  private readonly turntable = new THREE.Group();
  private model: CarModel | null = null;
  private yaw = 0.55;
  private currentYaw = 0.55;
  private preset = 0;
  private readonly camPos = new THREE.Vector3();
  private readonly camTarget = new THREE.Vector3();
  private camFov = 36;
  private readonly disposables: Array<{ dispose(): void }> = [];

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    this.build();
  }

  private build(): void {
    const scene = this.scene;
    scene.background = new THREE.Color(0x05070a);
    scene.fog = new THREE.Fog(0x05070a, 18, 46);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    scene.environmentIntensity = 0.7;
    pmrem.dispose();
    this.disposables.push(envTex);

    // ---------- Floor and turntable ----------
    const floorGeo = new THREE.CircleGeometry(46, 64);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = new THREE.MeshStandardMaterial({ color: 0x0c0e12, roughness: 0.32, metalness: 0.55, envMapIntensity: 0.55 });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.position.y = -0.14;
    floor.receiveShadow = true;
    scene.add(floor);

    const baseGeo = new THREE.CylinderGeometry(3.7, 3.82, 0.08, 64);
    const baseMat = new THREE.MeshStandardMaterial({ color: 0x15181d, roughness: 0.35, metalness: 0.7, envMapIntensity: 0.8 });
    const base = new THREE.Mesh(baseGeo, baseMat);
    base.position.y = -0.1;
    base.receiveShadow = true;
    scene.add(base);

    const topGeo = new THREE.CylinderGeometry(3.5, 3.5, 0.06, 64);
    const topMat = new THREE.MeshStandardMaterial({ color: 0x1b1f25, roughness: 0.28, metalness: 0.65, envMapIntensity: 0.9 });
    const top = new THREE.Mesh(topGeo, topMat);
    top.position.y = -0.03;
    top.receiveShadow = true;
    scene.add(top);

    const ringGeo = new THREE.TorusGeometry(3.58, 0.03, 8, 96);
    ringGeo.rotateX(Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xd8ff3c });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = -0.055;
    scene.add(ring);

    scene.add(this.turntable);
    this.disposables.push(floorGeo, floorMat, baseGeo, baseMat, topGeo, topMat, ringGeo, ringMat);

    // ---------- Studio light bars (visible reflections / depth) ----------
    const barMat = new THREE.MeshBasicMaterial({ color: 0xf2f6ff });
    this.disposables.push(barMat);
    const bars: Array<[number, number, number, number, number, number]> = [
      // width, height, depth, x, y, z
      [13, 0.1, 0.35, 0, 6.2, -5.2],
      [13, 0.1, 0.35, 0, 6.2, 5.2],
      [0.35, 0.1, 10.4, -6.5, 6.2, 0],
      [0.35, 0.1, 10.4, 6.5, 6.2, 0],
      [0.18, 4.2, 0.18, -8.5, 3.0, -7.5],
      [0.18, 4.2, 0.18, 8.5, 3.0, -7.5],
    ];
    for (const [w, h, d, x, y, z] of bars) {
      const geo = new THREE.BoxGeometry(w, h, d);
      const bar = new THREE.Mesh(geo, barMat);
      bar.position.set(x, y, z);
      scene.add(bar);
      this.disposables.push(geo);
    }

    // ---------- Lights ----------
    scene.add(new THREE.HemisphereLight(0x93a8c8, 0x08090b, 0.32));

    const key = new THREE.SpotLight(0xfff2e0, 950, 34, 0.55, 0.7, 2);
    key.position.set(4.5, 8.5, -5.0);
    key.target.position.set(0, 0.5, 0);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.near = 3;
    key.shadow.camera.far = 26;
    key.shadow.bias = -0.0006;
    key.shadow.normalBias = 0.02;
    scene.add(key, key.target);

    const rim = new THREE.SpotLight(0x9fc4ff, 700, 34, 0.7, 0.8, 2);
    rim.position.set(-6.5, 4.5, 6.5);
    rim.target.position.set(0, 0.6, 0);
    scene.add(rim, rim.target);

    const fill = new THREE.SpotLight(0xffe8cf, 420, 30, 0.75, 0.85, 2);
    fill.position.set(6.0, 3.2, 5.5);
    fill.target.position.set(0, 0.5, 0);
    scene.add(fill, fill.target);

    this.setCameraPreset(0, true);
  }

  // ---------------------------------------------------------------------------------------------

  setCar(cfg: CarConfig, options: CarModelOptions): void {
    if (this.model) {
      this.model.dispose();
      this.model = null;
    }
    this.model = new CarModel(cfg, this.turntable, options);
    this.model.showStatic();
    this.yaw = 0.55;
  }

  setOptions(options: CarModelOptions): void {
    if (!this.model) return;
    this.model.setOptions(options);
    this.model.showStatic();
  }

  setCameraPreset(index: number, instant = false): void {
    this.preset = Math.max(0, Math.min(GARAGE_CAMERAS.length - 1, Math.floor(index)));
    if (instant) {
      const p = GARAGE_CAMERAS[this.preset];
      this.camPos.set(...p.position);
      this.camTarget.set(...p.target);
      this.camFov = p.fov;
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camTarget);
      this.camera.fov = this.camFov;
      this.camera.updateProjectionMatrix();
    }
  }

  /** Orthographic verification view (side, front, rear 3/4 or top) with the car fixed. */
  setOrtho(mode: 'side' | 'front' | 'rear34' | 'top' | null): void {
    this.orthoMode = mode;
    if (mode) {
      this.yaw = mode === 'rear34' ? -0.785 : 0;
      this.currentYaw = this.yaw;
      this.turntable.rotation.y = this.yaw;
    }
  }

  setAutoRotate(on: boolean): void {
    this.autoRotate = on;
  }

  /** Rotate the turntable by a drag delta (pixels). */
  rotateBy(deltaX: number): void {
    this.yaw += deltaX * 0.008;
  }

  getYaw(): number {
    return this.yaw;
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  render(frameDt: number): void {
    if (this.autoRotate) this.yaw += frameDt * 0.32;
    const k = 1 - Math.exp(-frameDt * 8);
    this.currentYaw += (this.yaw - this.currentYaw) * k;
    this.turntable.rotation.y = this.currentYaw;

    const p = GARAGE_CAMERAS[this.preset];
    const ck = 1 - Math.exp(-frameDt * 5.5);
    this.camPos.lerp(_tmpPos.set(...p.position), ck);
    this.camTarget.lerp(_tmpTarget.set(...p.target), ck);
    this.camFov += (p.fov - this.camFov) * ck;
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camTarget);
    if (Math.abs(this.camera.fov - this.camFov) > 0.01) {
      this.camera.fov = this.camFov;
      this.camera.updateProjectionMatrix();
    }

    if (this.orthoMode) {
      const aspect = this.camera.aspect || 16 / 9;
      const mode = this.orthoMode;
      const hh = mode === 'top' ? 2.6 : mode === 'rear34' ? 1.85 : 1.55;
      const oc = this.orthoCam;
      oc.left = -hh * aspect;
      oc.right = hh * aspect;
      oc.top = hh;
      oc.bottom = -hh;
      oc.up.set(0, 1, 0);
      if (mode === 'side') oc.position.set(12, 0.72, 0);
      else if (mode === 'front') oc.position.set(0, 0.72, -12);
      else if (mode === 'rear34') oc.position.set(-8.5, 5.2, 8.5);
      else oc.position.set(0, 14, 0.001);
      if (mode === 'top') oc.up.set(0, 0, -1);
      oc.lookAt(0, mode === 'top' ? 0 : 0.62, 0);
      oc.updateProjectionMatrix();
      this.renderer.render(this.scene, oc);
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  dispose(): void {
    this.model?.dispose();
    this.model = null;
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
  }
}

const _tmpPos = new THREE.Vector3();
const _tmpTarget = new THREE.Vector3();
