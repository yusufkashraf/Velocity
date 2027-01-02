import * as THREE from 'three';
import { GLASS_GLSL } from './WindscreenFx';

/**
 * Post-processing (Medium and up):
 *  - scene render target (full drawing-buffer size, with depth for motion blur)
 *  - bloom: bright pass + two blur directions at quarter resolution (High / Ultra)
 *  - crepuscular rays: radial light shafts in the composite pass (High / Ultra)
 *  - colour grading: exposure, filmic tone curve, contrast, saturation, lift / gain / tint (Medium+)
 *  - camera motion blur: depth reprojection against the previous view-projection (High / Ultra, off by default)
 *  - windscreen rain refraction and the final linear -> screen colour conversion
 * On Low none of this runs (direct render to the screen, unchanged).
 */

const FS_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const BRIGHT_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tScene;
  uniform float uThreshold;
  void main() {
    vec3 c = texture2D(tScene, vUv).rgb;
    float l = max(c.r, max(c.g, c.b));
    float k = max(l - uThreshold, 0.0) / max(l, 1e-4);
    gl_FragColor = vec4(c * k, 1.0);
  }
`;

const BLUR_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tTex;
  uniform vec2 uDir;
  void main() {
    vec3 c = texture2D(tTex, vUv).rgb * 0.227027;
    c += texture2D(tTex, vUv + uDir * 1.384615).rgb * 0.316216;
    c += texture2D(tTex, vUv - uDir * 1.384615).rgb * 0.316216;
    c += texture2D(tTex, vUv + uDir * 3.230769).rgb * 0.070270;
    c += texture2D(tTex, vUv - uDir * 3.230769).rgb * 0.070270;
    gl_FragColor = vec4(c, 1.0);
  }
`;

const COMPOSITE_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tScene;
  uniform sampler2D tBloom;
  uniform sampler2D tDepth;
  uniform float uBloomOn;
  uniform float uBloom;
  uniform float uGlassOn;
  uniform float uGradeOn;
  uniform float uExposure;
  uniform float uContrast;
  uniform float uSaturation;
  uniform vec3 uLift;
  uniform vec3 uGain;
  uniform vec3 uTint;
  uniform float uRayOn;
  uniform float uRayStrength;
  uniform vec2 uSunUv;
  uniform float uSunVis;
  uniform vec3 uSunColor;
  uniform float uBlurOn;
  uniform float uBlur;
  uniform mat4 uInvViewProj;
  uniform mat4 uPrevViewProj;
  uniform float uHeat;
  uniform float uTime;
  ${GLASS_GLSL}

  vec3 toneMapACES(vec3 x) {
    x = max(x, 0.0);
    return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
  }

  void main() {
    vec2 uv = vUv;
    float glass = 0.0;
    if (uGlassOn > 0.001) {
      vec2 dOff = vec2(0.0);
      glass = glassMaskAt(vUv, dOff);
      uv += dOff * uGlassOn;
    }
    // Desert heat shimmer: a cheap horizontal wobble of the scene just above the horizon
    if (uHeat > 0.001) {
      float band = smoothstep(0.5, 0.62, vUv.y) * (1.0 - smoothstep(0.78, 0.96, vUv.y));
      uv.x += (sin(vUv.y * 240.0 + uTime * 6.5 + vUv.x * 18.0) * 0.0015 + sin(vUv.y * 83.0 - uTime * 3.1) * 0.0011) * uHeat * band;
    }
    vec3 col = texture2D(tScene, clamp(uv, vec2(0.001), vec2(0.999))).rgb;

    // Camera motion blur (High / Ultra, only when the setting is on and the camera moves)
    if (uBlurOn > 0.001) {
      float depth = texture2D(tDepth, vUv).x;
      if (depth < 0.9999) {
        vec4 wp = uInvViewProj * vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
        wp /= wp.w;
        vec4 pp = uPrevViewProj * wp;
        vec2 puv = pp.xy / pp.w * 0.5 + 0.5;
        vec2 vel = (vUv - puv) * uBlur;
        float len = length(vel);
        if (len > 0.0006) {
          vec3 acc = col;
          float wsum = 1.0;
          for (int i = 1; i <= 5; i++) {
            float t = (float(i) - 0.5) / 5.0;
            vec2 suv = clamp(vUv - vel * t, vec2(0.002), vec2(0.998));
            acc += texture2D(tScene, suv).rgb;
            wsum += 1.0;
          }
          col = acc / wsum;
        }
      }
    }

    if (uGlassOn > 0.001) {
      // Droplets darken and cool the view a little where they bend it
      col = mix(col, col * 0.8 + vec3(0.06, 0.075, 0.09), glass * 0.55 * uGlassOn);
    }

    if (uBloomOn > 0.001) {
      col += texture2D(tBloom, vUv).rgb * uBloom;
    }

    // Crepuscular rays: march the scene target towards the sun, keep bright samples
    if (uRayOn > 0.001 && uSunVis > 0.002) {
      vec2 dir = (uSunUv - vUv) * 0.42;
      vec3 acc = vec3(0.0);
      float wsum = 0.0;
      for (int i = 1; i <= 10; i++) {
        float t = float(i) / 10.0;
        vec2 s = clamp(vUv + dir * t, vec2(0.002), vec2(0.998));
        vec3 c = texture2D(tScene, s).rgb;
        float l = max(c.r, max(c.g, c.b));
        float w = smoothstep(0.45, 1.6, l) * (1.0 - t * 0.65);
        acc += c * w;
        wsum += w;
      }
      float fall = 1.0 - smoothstep(0.0, 0.9, length(uSunUv - vUv));
      col += uSunColor * (acc / max(wsum, 0.001)) * uRayStrength * uSunVis * (0.35 + 0.65 * fall);
    }

    // Colour grading: exposure, contrast, saturation, lift / gain / tint, filmic tone curve
    if (uGradeOn > 0.001) {
      col *= uExposure;
      col = (col - 0.18) * uContrast + 0.18;
      float l = dot(max(col, 0.0), vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(l), col, uSaturation);
      col *= uTint * uGain;
      col += uLift * (1.0 - clamp(l, 0.0, 1.0));
      col = toneMapACES(col);
      gl_FragColor = vec4(col, 1.0);
      #include <colorspace_fragment>
    } else {
      gl_FragColor = vec4(col, 1.0);
      #include <colorspace_fragment>
    }
  }
`;

export interface GradeParams {
  exposure: number;
  contrast: number;
  saturation: number;
  lift: [number, number, number];
  gain: [number, number, number];
  tint: [number, number, number];
}

export const NEUTRAL_GRADE: GradeParams = {
  exposure: 1,
  contrast: 1.04,
  saturation: 1.06,
  lift: [0, 0, 0],
  gain: [1, 1, 1],
  tint: [1, 1, 1],
};

export interface PostOpts {
  bloomOn: boolean;
  bloom: number;
  glassOn: boolean;
  aspect: number;
  gradeOn?: boolean;
  grade?: GradeParams;
  exposure?: number;
  raysOn?: boolean;
  rayStrength?: number;
  sunUv?: [number, number];
  sunVis?: number;
  sunColor?: [number, number, number];
  blurOn?: boolean;
  blurStrength?: number;
  invViewProj?: THREE.Matrix4;
  prevViewProj?: THREE.Matrix4;
  /** 0..1 strength of the desert heat shimmer over the horizon. */
  heat?: number;
  /** Time in seconds for animated post effects. */
  time?: number;
}

export class PostFx {
  private readonly cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly scene = new THREE.Scene();
  private readonly quad: THREE.Mesh;
  private readonly geo = new THREE.PlaneGeometry(2, 2);
  private rtScene: THREE.WebGLRenderTarget | null = null;
  private rtBright: THREE.WebGLRenderTarget | null = null;
  private rtA: THREE.WebGLRenderTarget | null = null;
  private rtB: THREE.WebGLRenderTarget | null = null;
  private readonly brightMat: THREE.ShaderMaterial;
  private readonly blurMat: THREE.ShaderMaterial;
  private readonly compositeMat: THREE.ShaderMaterial;
  private readonly glassUniforms: Record<string, { value: unknown }>;
  private w = 0;
  private h = 0;
  private bw = 0;
  private bh = 0;
  private passesLastFrame = { scene: 0, bloom: 0, composite: 0 };

  constructor(glassUniforms: Record<string, { value: unknown }>) {
    this.glassUniforms = glassUniforms;
    this.brightMat = new THREE.ShaderMaterial({
      vertexShader: FS_VERT,
      fragmentShader: BRIGHT_FRAG,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tScene: { value: null },
        uThreshold: { value: 0.82 },
      },
    });
    this.blurMat = new THREE.ShaderMaterial({
      vertexShader: FS_VERT,
      fragmentShader: BLUR_FRAG,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tTex: { value: null },
        uDir: { value: new THREE.Vector2() },
      },
    });
    this.compositeMat = new THREE.ShaderMaterial({
      vertexShader: FS_VERT,
      fragmentShader: COMPOSITE_FRAG,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        ...glassUniforms,
        tScene: { value: null },
        tBloom: { value: null },
        tDepth: { value: null },
        uBloomOn: { value: 0 },
        uBloom: { value: 0 },
        uGlassOn: { value: 0 },
        uGradeOn: { value: 0 },
        uExposure: { value: 1 },
        uContrast: { value: 1.04 },
        uSaturation: { value: 1.06 },
        uLift: { value: new THREE.Vector3() },
        uGain: { value: new THREE.Vector3(1, 1, 1) },
        uTint: { value: new THREE.Vector3(1, 1, 1) },
        uRayOn: { value: 0 },
        uRayStrength: { value: 0 },
        uSunUv: { value: new THREE.Vector2(0.5, 0.9) },
        uSunVis: { value: 0 },
        uSunColor: { value: new THREE.Color(1, 0.92, 0.75) },
        uBlurOn: { value: 0 },
        uBlur: { value: 0 },
        uInvViewProj: { value: new THREE.Matrix4() },
        uPrevViewProj: { value: new THREE.Matrix4() },
        uHeat: { value: 0 },
        uTime: { value: 0 },
      },
    });
    this.quad = new THREE.Mesh(this.geo, this.compositeMat);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  get stats() {
    return { passes: this.passesLastFrame };
  }

  resize(w: number, h: number): void {
    if (w === this.w && h === this.h && this.rtScene) return;
    this.w = w;
    this.h = h;
    const bw = Math.max(2, Math.floor(w / 4));
    const bh = Math.max(2, Math.floor(h / 4));
    this.bw = bw;
    this.bh = bh;
    const mk = (tw: number, th: number, withDepth = false): THREE.WebGLRenderTarget => {
      const rt = new THREE.WebGLRenderTarget(tw, th, {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: withDepth || tw === w,
        stencilBuffer: false,
        type: THREE.UnsignedByteType,
      });
      rt.texture.generateMipmaps = false;
      if (withDepth) {
        const dt = new THREE.DepthTexture(tw, th);
        dt.minFilter = THREE.NearestFilter;
        dt.magFilter = THREE.NearestFilter;
        rt.depthTexture = dt;
      }
      return rt;
    };
    this.rtScene?.dispose();
    this.rtBright?.dispose();
    this.rtA?.dispose();
    this.rtB?.dispose();
    this.rtScene = mk(w, h, true);
    this.rtBright = mk(bw, bh);
    this.rtA = mk(bw, bh);
    this.rtB = mk(bw, bh);
  }

  /** Mark the post pipeline idle this frame (direct render to the screen, no passes). */
  markIdle(): void {
    this.passesLastFrame = { scene: 0, bloom: 0, composite: 0 };
  }

  /** Start the frame: redirect the scene render into the scene target. */
  beginScene(renderer: THREE.WebGLRenderer): void {
    if (!this.rtScene) this.resize(renderer.domElement.width, renderer.domElement.height);
    this.passesLastFrame = { scene: 1, bloom: 0, composite: 0 };
    renderer.setRenderTarget(this.rtScene);
  }

  /** Run the requested passes and write the final image to the screen. */
  composite(renderer: THREE.WebGLRenderer, opts: PostOpts): void {
    if (!this.rtScene || !this.rtBright || !this.rtA || !this.rtB) {
      renderer.setRenderTarget(null);
      return;
    }
    this.passesLastFrame = { scene: 1, bloom: 0, composite: 0 };
    const prevAuto = renderer.autoClear;
    renderer.autoClear = true;
    if (opts.bloomOn) {
      // Bright pass from the scene target
      this.brightMat.uniforms.tScene.value = this.rtScene.texture;
      this.quad.material = this.brightMat;
      renderer.setRenderTarget(this.rtBright);
      renderer.render(this.scene, this.cam);
      // Blur horizontal, then vertical
      this.blurMat.uniforms.tTex.value = this.rtBright.texture;
      this.blurMat.uniforms.uDir.value.set(1 / this.bw, 0);
      this.quad.material = this.blurMat;
      renderer.setRenderTarget(this.rtA);
      renderer.render(this.scene, this.cam);
      this.blurMat.uniforms.tTex.value = this.rtA.texture;
      this.blurMat.uniforms.uDir.value.set(0, 1 / this.bh);
      renderer.setRenderTarget(this.rtB);
      renderer.render(this.scene, this.cam);
      this.passesLastFrame.bloom = 3;
    }
    // Final composite to the screen
    const u = this.compositeMat.uniforms;
    u.tScene.value = this.rtScene.texture;
    u.tBloom.value = this.rtB.texture;
    u.tDepth.value = this.rtScene.depthTexture;
    u.uBloomOn.value = opts.bloomOn ? 1 : 0;
    u.uBloom.value = opts.bloom;
    u.uGlassOn.value = opts.glassOn ? 1 : 0;
    this.glassUniforms.uGlassAspect.value = opts.aspect;
    const gradeOn = !!opts.gradeOn && !!opts.grade;
    u.uGradeOn.value = gradeOn ? 1 : 0;
    if (opts.grade) {
      const g = opts.grade;
      u.uExposure.value = g.exposure * (opts.exposure ?? 1);
      u.uContrast.value = g.contrast;
      u.uSaturation.value = g.saturation;
      (u.uLift.value as THREE.Vector3).set(g.lift[0], g.lift[1], g.lift[2]);
      (u.uGain.value as THREE.Vector3).set(g.gain[0], g.gain[1], g.gain[2]);
      (u.uTint.value as THREE.Vector3).set(g.tint[0], g.tint[1], g.tint[2]);
    }
    const raysOn = !!opts.raysOn && (opts.rayStrength ?? 0) > 0.001 && (opts.sunVis ?? 0) > 0.002;
    u.uRayOn.value = raysOn ? 1 : 0;
    u.uRayStrength.value = opts.rayStrength ?? 0;
    if (opts.sunUv) (u.uSunUv.value as THREE.Vector2).set(opts.sunUv[0], opts.sunUv[1]);
    u.uSunVis.value = opts.sunVis ?? 0;
    if (opts.sunColor) (u.uSunColor.value as THREE.Color).setRGB(opts.sunColor[0], opts.sunColor[1], opts.sunColor[2]);
    const blurOn = !!opts.blurOn && (opts.blurStrength ?? 0) > 0.001 && !!opts.invViewProj && !!opts.prevViewProj;
    u.uBlurOn.value = blurOn ? 1 : 0;
    u.uBlur.value = opts.blurStrength ?? 0;
    if (blurOn) {
      (u.uInvViewProj.value as THREE.Matrix4).copy(opts.invViewProj as THREE.Matrix4);
      (u.uPrevViewProj.value as THREE.Matrix4).copy(opts.prevViewProj as THREE.Matrix4);
    }
    u.uHeat.value = opts.heat ?? 0;
    u.uTime.value = opts.time ?? 0;
    this.quad.material = this.compositeMat;
    renderer.setRenderTarget(null);
    renderer.render(this.scene, this.cam);
    this.passesLastFrame.composite = 1;
    renderer.autoClear = prevAuto;
  }

  dispose(): void {
    this.rtScene?.dispose();
    this.rtBright?.dispose();
    this.rtA?.dispose();
    this.rtB?.dispose();
    this.brightMat.dispose();
    this.blurMat.dispose();
    this.compositeMat.dispose();
    this.geo.dispose();
  }
}
