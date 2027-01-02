import * as THREE from 'three';
import type { ScreenRainQuality } from '../systems/Graphics';

/** Shared GLSL for the rain drops on the windscreen (used by the overlay and the scene composite). */
export const GLASS_GLSL = /* glsl */ `
  uniform sampler2D tDrops;
  uniform float uWet;
  uniform float uWipe;
  uniform float uGlassTime;
  uniform float uGlassAspect;
  float glassMaskAt(vec2 vUv, out vec2 dOff) {
    vec2 guv = vec2(vUv.x * uGlassAspect * 0.8, vUv.y);
    vec2 duv = guv * 2.4 + vec2(sin(uGlassTime * 0.11) * 0.02, uGlassTime * 0.012);
    float d = texture2D(tDrops, duv).r;
    float dx = texture2D(tDrops, duv + vec2(0.014, 0.0)).r;
    float dy = texture2D(tDrops, duv + vec2(0.0, 0.016)).r;
    // Wiper: one blade sweeps left to right across the lower ~80% of the screen
    float wipeX = mix(-0.2, 1.2, uWipe);
    float band = smoothstep(0.16, 0.0, abs(vUv.x - wipeX)) * smoothstep(1.02, 0.78, vUv.y);
    float clearing = band * step(0.002, uWipe) * step(uWipe, 0.998);
    float mask = clamp(d * 1.35, 0.0, 1.0) * uWet * (1.0 - clearing);
    // Keep the instrument cluster, digits and telltale row clear: drops are on the glass above
    // the dash, so fade the overlay almost completely over the dashboard centre.
    float dashZone = smoothstep(0.26, 0.34, vUv.x) * (1.0 - smoothstep(0.66, 0.74, vUv.x))
      * smoothstep(0.10, 0.17, vUv.y) * (1.0 - smoothstep(0.47, 0.55, vUv.y));
    mask *= 1.0 - dashZone * 0.97;
    dOff = vec2((dx - d) * 0.055 / max(0.4, uGlassAspect), (dy - d) * 0.07) * mask;
    return mask;
  }
`;

const WIND_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const OVERLAY_FRAG = /* glsl */ `
  varying vec2 vUv;
  ${GLASS_GLSL}
  void main() {
    vec2 off = vec2(0.0);
    float m = glassMaskAt(vUv, off);
    if (m < 0.012) discard;
    vec3 c = vec3(0.80, 0.87, 0.96) * (0.55 + 0.7 * m);
    gl_FragColor = vec4(c, clamp(m * 0.72, 0.0, 0.85));
  }
`;

function makeDropTexture(): THREE.Texture {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, S, S);
  // Deterministic drops (same pattern each session) with soft centres and darker rims
  let seed = 0x51f15e;
  const rnd = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 150; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const r = 1.6 + rnd() * rnd() * 9.5;
    // Wrap across edges so the texture tiles
    for (const ox of [0, -S, S]) {
      for (const oy of [0, -S, S]) {
        const g = ctx.createRadialGradient(x + ox, y + oy, r * 0.15, x + ox, y + oy, r);
        g.addColorStop(0, 'rgba(255,255,255,0.62)');
        g.addColorStop(0.62, 'rgba(255,255,255,0.42)');
        g.addColorStop(0.88, 'rgba(255,255,255,0.95)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x + ox, y + oy, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  // A few run-down trails
  for (let i = 0; i < 22; i++) {
    const x = rnd() * S;
    const len = 14 + rnd() * 46;
    const y = rnd() * S;
    const g = ctx.createLinearGradient(x, y, x, y + len);
    g.addColorStop(0, 'rgba(255,255,255,0.55)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.strokeStyle = g;
    ctx.lineWidth = 1.2 + rnd() * 1.6;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, y + len);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  return tex;
}

/**
 * Rain on the windscreen in cockpit view (and the matching composite uniforms for PostFx).
 *
 * Drops build up while it rains, are wiped away by a blade that sweeps across the glass, and are
 * blown off above about 70 km/h. The panel quality picks what is drawn:
 *  - off:     nothing
 *  - plain:   translucent drops drawn over the normal render (no refraction)
 *  - refract: the drops bend the scene behind them (the scene goes through a render target)
 */
export class WindscreenFx {
  readonly dropsTex: THREE.Texture;
  wet = 0;
  wiper = 0;
  private wiperT = 0;
  private readonly overlay: THREE.ShaderMaterial;
  private readonly quadScene = new THREE.Scene();
  private readonly quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quad: THREE.Mesh;
  private readonly shared: {
    tDrops: { value: THREE.Texture };
    uWet: { value: number };
    uWipe: { value: number };
    uGlassTime: { value: number };
    uGlassAspect: { value: number };
  };
  private quality: ScreenRainQuality = 'off';
  private active = false;
  private time = 0;
  /** True after the windscreen breaks: no more drops / refraction on this car (cockpit stays usable) */
  broken = false;
  lastMaskNote = '';

  constructor() {
    this.dropsTex = makeDropTexture();
    this.shared = {
      tDrops: { value: this.dropsTex },
      uWet: { value: 0 },
      uWipe: { value: 0 },
      uGlassTime: { value: 0 },
      uGlassAspect: { value: 16 / 9 },
    };
    this.overlay = new THREE.ShaderMaterial({
      vertexShader: WIND_VERT,
      fragmentShader: OVERLAY_FRAG,
      uniforms: this.shared,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      fog: false,
    });
    const geo = new THREE.PlaneGeometry(2, 2);
    this.quad = new THREE.Mesh(geo, this.overlay);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
  }

  setQuality(q: ScreenRainQuality): void {
    this.quality = q;
  }
  get currentQuality(): ScreenRainQuality {
    return this.quality;
  }
  /** Windscreen broke: drops and refraction stop; the glass is gone. */
  setBroken(broken: boolean): void {
    this.broken = broken;
    if (broken) {
      this.wet = 0;
      this.wiper = 0;
    }
  }

  /** Composite uniforms for PostFx (same objects, so updates show in both shaders). */
  get uniforms() {
    return this.shared;
  }
  /** True when the drops must refract the scene (working a render target). */
  refractActive(cockpit: boolean): boolean {
    return cockpit && !this.broken && this.quality === 'refract' && this.active && this.wet > 0.015;
  }
  /** True when the plain overlay is drawn. */
  plainActive(cockpit: boolean): boolean {
    return cockpit && !this.broken && this.quality === 'plain' && this.active && this.wet > 0.015;
  }

  /**
   * Build-up / clearing state. `rain` is 0..1, `speedKmh` the car speed, `cockpit` is true in the
   * cockpit camera, `dt` the frame time.
   */
  update(dt: number, rain: number, speedKmh: number, cockpit: boolean): void {
    this.time += dt;
    this.active = cockpit && this.quality !== 'off';
    const step = Math.min(0.05, dt);
    if (this.broken) {
      // No glass left: no drops build up and the wiper stops
      this.wet = 0;
      this.wiper = 0;
    } else if (this.active) {
      if (rain > 0.02) {
        this.wet = Math.min(1, this.wet + step * (0.22 + 0.5 * rain));
      } else {
        this.wet = Math.max(0, this.wet - step * 0.05);
      }
      // Wind blows the drops off above ~70 km/h
      if (speedKmh > 70 && rain <= 0.02) this.wet = Math.max(0, this.wet - step * ((speedKmh - 70) / 180));
      if (speedKmh > 110) this.wet = Math.max(0, this.wet - step * ((speedKmh - 110) / 300));
      // Wiper sweeps while there is water on the glass
      if (rain > 0.05 || this.wet > 0.25) {
        this.wiperT += step;
        const period = 2.4;
        if (this.wiperT > period) this.wiperT = 0;
        const p = this.wiperT / period;
        // Quick sweep out, slower return
        this.wiper = p < 0.42 ? p / 0.42 : 1 - (p - 0.42) / 0.58;
        // Each sweep removes a little water
        if (p < 0.03) this.wet = Math.max(0, this.wet - 0.1);
      } else {
        this.wiper = 0;
      }
    } else {
      this.wiper = 0;
      if (rain <= 0.02) this.wet = Math.max(0, this.wet - step * 0.03);
    }
    this.shared.uWet.value = this.wet;
    this.shared.uWipe.value = this.wiper;
    this.shared.uGlassTime.value = this.time;
  }

  setAspect(aspect: number): void {
    this.shared.uGlassAspect.value = aspect;
  }

  /** Draw the translucent drops over the already rendered frame (plain quality). */
  renderOverlay(renderer: THREE.WebGLRenderer, cockpit: boolean): void {
    if (!this.plainActive(cockpit)) return;
    const prevAuto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.render(this.quadScene, this.quadCam);
    renderer.autoClear = prevAuto;
  }

  dispose(): void {
    this.dropsTex.dispose();
    this.overlay.dispose();
    this.quad.geometry.dispose();
  }
}
