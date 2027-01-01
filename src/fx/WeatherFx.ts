import * as THREE from 'three';
import type { WeatherState } from '../systems/Weather';

/**
 * Weather particles: rain streaks, snow flakes and rain splashes on the road.
 * Everything lives in one group that follows the camera, so the particle count stays fixed
 * however far the car drives and nothing is allocated per frame.
 */

function makeDotTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 32;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.45, 'rgba(255,255,255,0.85)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 32, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const RAIN_MAX = 1600;
const SNOW_MAX = 1300;
const SPLASH_MAX = 200;

const RAIN_BOX = { x: 26, y: 20, z: 26 };
const SNOW_BOX = { x: 40, y: 22, z: 40 };
const SPLASH_BOX = { x: 26, z: 26 };

/** Deterministic-ish fast random for particle init/wrap */
function rnd(): number {
  return Math.random();
}

export class WeatherFx {
  readonly group = new THREE.Group();

  private rainGeo!: THREE.BufferGeometry;
  private rainPos!: Float32Array;
  private rainMesh!: THREE.LineSegments;
  private rainDrops = new Float32Array(RAIN_MAX * 4); // x, y, z, speed for the head of each streak

  private snowGeo!: THREE.BufferGeometry;
  private snowPos!: Float32Array;
  private snowMesh!: THREE.Points;
  private snowFlakes = new Float32Array(SNOW_MAX * 4); // x, y, z, phase

  private splashGeo!: THREE.BufferGeometry;
  private splashPos!: Float32Array;
  private splashMesh!: THREE.Points;
  private splashLife = new Float32Array(SPLASH_MAX * 2); // life, max life
  private splashTex!: THREE.Texture;

  private dotTex!: THREE.Texture;
  private quality = 1; // 0..1 particle budget scale
  private time = 0;
  private lastCounts = { rain: 0, snow: 0, splash: 0 };

  /** Active droplet / flake / splash counts from the last update (for tests and telemetry). */
  stats(): { rain: number; snow: number; splash: number } {
    return { ...this.lastCounts };
  }

  constructor() {
    this.dotTex = makeDotTexture();
    this.splashTex = this.dotTex;

    // ---- Rain streaks (one line segment per drop) ----
    this.rainPos = new Float32Array(RAIN_MAX * 2 * 3);
    this.rainGeo = new THREE.BufferGeometry();
    this.rainGeo.setAttribute('position', new THREE.BufferAttribute(this.rainPos, 3));
    this.rainGeo.setDrawRange(0, 0);
    const rainMat = new THREE.LineBasicMaterial({
      color: 0xe2edf8,
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
      fog: false,
      blending: THREE.AdditiveBlending,
    });
    this.rainMesh = new THREE.LineSegments(this.rainGeo, rainMat);
    this.rainMesh.frustumCulled = false;
    this.rainMesh.visible = false;
    this.rainMesh.renderOrder = 8;
    this.group.add(this.rainMesh);

    // ---- Snow flakes ----
    this.snowPos = new Float32Array(SNOW_MAX * 3);
    this.snowGeo = new THREE.BufferGeometry();
    this.snowGeo.setAttribute('position', new THREE.BufferAttribute(this.snowPos, 3));
    this.snowGeo.setDrawRange(0, 0);
    const snowMat = new THREE.PointsMaterial({
      color: 0xffffff,
      size: 0.17,
      map: this.dotTex,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      sizeAttenuation: true,
      fog: false,
    });
    this.snowMesh = new THREE.Points(this.snowGeo, snowMat);
    this.snowMesh.frustumCulled = false;
    this.snowMesh.visible = false;
    this.snowMesh.renderOrder = 8;
    this.group.add(this.snowMesh);

    // ---- Splashes ----
    this.splashPos = new Float32Array(SPLASH_MAX * 3);
    this.splashGeo = new THREE.BufferGeometry();
    this.splashGeo.setAttribute('position', new THREE.BufferAttribute(this.splashPos, 3));
    this.splashGeo.setDrawRange(0, 0);
    const splashMat = new THREE.PointsMaterial({
      color: 0xd8e6f2,
      size: 0.09,
      map: this.splashTex,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
      sizeAttenuation: true,
      fog: false,
    });
    this.splashMesh = new THREE.Points(this.splashGeo, splashMat);
    this.splashMesh.frustumCulled = false;
    this.splashMesh.visible = false;
    this.splashMesh.renderOrder = 7;
    this.group.add(this.splashMesh);
  }

  /** Scale particle counts with the graphics preset (0 = off, 1 = full). */
  setQuality(scale: number): void {
    this.quality = Math.max(0, Math.min(1, scale));
  }

  private initDrop(i: number, cam: THREE.Vector3): void {
    const d = this.rainDrops;
    d[i * 4] = cam.x + (rnd() - 0.5) * RAIN_BOX.x;
    d[i * 4 + 1] = cam.y + (rnd() - 0.5) * RAIN_BOX.y;
    d[i * 4 + 2] = cam.z + (rnd() - 0.5) * RAIN_BOX.z;
    d[i * 4 + 3] = 24 + rnd() * 10;
  }

  private initFlake(i: number, cam: THREE.Vector3): void {
    const f = this.snowFlakes;
    f[i * 4] = cam.x + (rnd() - 0.5) * SNOW_BOX.x;
    f[i * 4 + 1] = cam.y + (rnd() - 0.5) * SNOW_BOX.y;
    f[i * 4 + 2] = cam.z + (rnd() - 0.5) * SNOW_BOX.z;
    f[i * 4 + 3] = rnd() * 6.28;
  }

  /** Weather particle update, driven from the render loop. */
  update(dt: number, camera: THREE.PerspectiveCamera, carPos: THREE.Vector3, wx: WeatherState): void {
    this.time += dt;
    const step = Math.min(dt, 0.05);
    this.group.position.set(0, 0, 0);

    // ---------- Rain ----------
    const rainN = Math.floor(RAIN_MAX * this.quality * Math.min(1, wx.rain * 1.15));
    this.lastCounts.rain = rainN;
    this.rainMesh.visible = rainN > 0;
    if (rainN > 0) {
      const cam = camera.position;
      const windX = 5.5 + wx.rain * 3.5;
      const drops = this.rainDrops;
      const pos = this.rainPos;
      const streak = 0.05; // seconds of travel drawn as a streak
      for (let i = 0; i < rainN; i++) {
        let x = drops[i * 4];
        let y = drops[i * 4 + 1];
        let z = drops[i * 4 + 2];
        const speed = drops[i * 4 + 3];
        y -= speed * step;
        x += windX * step;
        z += windX * 0.45 * step;
        // Wrap the drop into the box around the camera
        if (y < cam.y - RAIN_BOX.y * 0.5) y += RAIN_BOX.y;
        if (y > cam.y + RAIN_BOX.y * 0.5) y -= RAIN_BOX.y;
        if (x < cam.x - RAIN_BOX.x * 0.5) x += RAIN_BOX.x;
        if (x > cam.x + RAIN_BOX.x * 0.5) x -= RAIN_BOX.x;
        if (z < cam.z - RAIN_BOX.z * 0.5) z += RAIN_BOX.z;
        if (z > cam.z + RAIN_BOX.z * 0.5) z -= RAIN_BOX.z;
        drops[i * 4] = x;
        drops[i * 4 + 1] = y;
        drops[i * 4 + 2] = z;
        const o = i * 6;
        pos[o] = x;
        pos[o + 1] = y;
        pos[o + 2] = z;
        pos[o + 3] = x - windX * streak;
        pos[o + 4] = y + speed * streak;
        pos[o + 5] = z - windX * 0.45 * streak;
      }
      this.rainGeo.setDrawRange(0, rainN * 2);
      (this.rainGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      (this.rainMesh.material as THREE.LineBasicMaterial).opacity = 0.4 + 0.35 * wx.rain;
    }

    // ---------- Snow ----------
    const snowN = Math.floor(SNOW_MAX * this.quality * Math.min(1, wx.snow * 1.1));
    this.lastCounts.snow = snowN;
    this.snowMesh.visible = snowN > 0;
    if (snowN > 0) {
      const cam = camera.position;
      const flakes = this.snowFlakes;
      const pos = this.snowPos;
      for (let i = 0; i < snowN; i++) {
        let x = flakes[i * 4];
        let y = flakes[i * 4 + 1];
        let z = flakes[i * 4 + 2];
        const ph = flakes[i * 4 + 3];
        y -= (1.4 + (i % 5) * 0.18) * step;
        x += (Math.sin(this.time * 0.9 + ph) * 0.9 + 1.3) * step;
        z += (Math.cos(this.time * 0.7 + ph * 1.3) * 0.7 + 0.5) * step;
        if (y < cam.y - SNOW_BOX.y * 0.5) y += SNOW_BOX.y;
        if (y > cam.y + SNOW_BOX.y * 0.5) y -= SNOW_BOX.y;
        if (x < cam.x - SNOW_BOX.x * 0.5) x += SNOW_BOX.x;
        if (x > cam.x + SNOW_BOX.x * 0.5) x -= SNOW_BOX.x;
        if (z < cam.z - SNOW_BOX.z * 0.5) z += SNOW_BOX.z;
        if (z > cam.z + SNOW_BOX.z * 0.5) z -= SNOW_BOX.z;
        flakes[i * 4] = x;
        flakes[i * 4 + 1] = y;
        flakes[i * 4 + 2] = z;
        pos[i * 3] = x;
        pos[i * 3 + 1] = y;
        pos[i * 3 + 2] = z;
      }
      this.snowGeo.setDrawRange(0, snowN);
      (this.snowGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }

    // ---------- Splashes on the road ----------
    const splashActive = wx.rain > 0.12 && wx.wetness > 0.25;
    const splashN = splashActive ? Math.floor(SPLASH_MAX * this.quality * Math.min(1, wx.rain * 1.1)) : 0;
    this.lastCounts.splash = splashN;
    this.splashMesh.visible = splashN > 0;
    if (splashN > 0) {
      const pos = this.splashPos;
      const life = this.splashLife;
      for (let i = 0; i < splashN; i++) {
        let l = life[i * 2] - step;
        if (l <= 0) {
          // Respawn at a new spot on the road surface near the car
          l = 0.16 + rnd() * 0.22;
          life[i * 2 + 1] = l;
          pos[i * 3] = carPos.x + (rnd() - 0.5) * SPLASH_BOX.x;
          pos[i * 3 + 1] = carPos.y - 0.35 + rnd() * 0.12;
          pos[i * 3 + 2] = carPos.z + (rnd() - 0.5) * SPLASH_BOX.z;
        }
        life[i * 2] = l;
      }
      this.splashGeo.setDrawRange(0, splashN);
      (this.splashGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  /** (Re)seed particles around a camera position, e.g. after a big jump or a mode change. */
  reseed(camera: THREE.Camera): void {
    for (let i = 0; i < RAIN_MAX; i++) this.initDrop(i, camera.position);
    for (let i = 0; i < SNOW_MAX; i++) this.initFlake(i, camera.position);
  }

  dispose(): void {
    this.rainGeo.dispose();
    (this.rainMesh.material as THREE.Material).dispose();
    this.snowGeo.dispose();
    (this.snowMesh.material as THREE.Material).dispose();
    this.splashGeo.dispose();
    (this.splashMesh.material as THREE.Material).dispose();
    this.dotTex.dispose();
  }
}
