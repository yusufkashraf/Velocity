import * as THREE from 'three';
import { GLASS_GLSL } from './WindscreenFx';

/**
 * Lightweight post-processing used on High / Ultra: a bloom (bright pass + two blur passes at
 * quarter resolution + additive composite) and the windscreen rain refraction, which reuses the
 * same scene render target. On Medium / Low none of this runs.
 *
 * Pipeline (High / Ultra, or whenever the glass refraction is active):
 *   1. scene  -> rtScene (full drawing-buffer size)
 *   2. bloom  -> rtBright (quarter size) -> rtBlurA (horizontal) -> rtBlurB (vertical)
 *   3. composite -> screen: scene (+ refract offset from the rain drops) + bloom * strength
 * The composite shader converts linear to screen colour space with the usual three chunk.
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
  uniform float uBloomOn;
  uniform float uBloom;
  uniform float uGlassOn;
  ${GLASS_GLSL}
  void main() {
    vec2 uv = vUv;
    float glass = 0.0;
    if (uGlassOn > 0.001) {
      vec2 dOff = vec2(0.0);
      glass = glassMaskAt(vUv, dOff);
      uv += dOff * uGlassOn;
    }
    vec3 col = texture2D(tScene, clamp(uv, vec2(0.001), vec2(0.999))).rgb;
    if (uGlassOn > 0.001) {
      // Droplets darken and cool the view a little where they bend it
      col = mix(col, col * 0.8 + vec3(0.06, 0.075, 0.09), glass * 0.55 * uGlassOn);
    }
    if (uBloomOn > 0.001) {
      col += texture2D(tBloom, vUv).rgb * uBloom;
    }
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`;

export interface PostOpts {
  bloomOn: boolean;
  bloom: number;
  glassOn: boolean;
  aspect: number;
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
  private w = 0;
  private h = 0;
  private bw = 0;
  private bh = 0;
  private readonly brightMat: THREE.ShaderMaterial;
  private readonly blurMat: THREE.ShaderMaterial;
  private readonly compositeMat: THREE.ShaderMaterial;
  private readonly glassUniforms: {
    tDrops: { value: THREE.Texture };
    uWet: { value: number };
    uWipe: { value: number };
    uGlassTime: { value: number };
    uGlassAspect: { value: number };
  };
  private passesLastFrame = { scene: 0, bloom: 0, composite: 0 };

  constructor(glassUniforms: PostFx['glassUniforms']) {
    this.glassUniforms = glassUniforms;
    this.brightMat = new THREE.ShaderMaterial({
      vertexShader: FS_VERT,
      fragmentShader: BRIGHT_FRAG,
      uniforms: { tScene: { value: null }, uThreshold: { value: 0.78 } },
      depthTest: false,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    this.blurMat = new THREE.ShaderMaterial({
      vertexShader: FS_VERT,
      fragmentShader: BLUR_FRAG,
      uniforms: { tTex: { value: null }, uDir: { value: new THREE.Vector2() } },
      depthTest: false,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    this.compositeMat = new THREE.ShaderMaterial({
      vertexShader: FS_VERT,
      fragmentShader: COMPOSITE_FRAG,
      uniforms: {
        tScene: { value: null },
        tBloom: { value: null },
        uBloomOn: { value: 0 },
        uBloom: { value: 0 },
        uGlassOn: { value: 0 },
        ...glassUniforms,
      },
      depthTest: false,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    this.quad = new THREE.Mesh(this.geo, this.brightMat);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  get stats() {
    return { sceneSize: [this.w, this.h], bloomSize: [this.bw, this.bh], passes: { ...this.passesLastFrame } };
  }

  /** Size the targets from the drawing buffer; called before the scene pass. */
  resize(drawW: number, drawH: number): void {
    const w = Math.max(8, Math.floor(drawW));
    const h = Math.max(8, Math.floor(drawH));
    if (w === this.w && h === this.h) return;
    this.w = w;
    this.h = h;
    const bw = Math.max(8, Math.floor(w / 4));
    const bh = Math.max(8, Math.floor(h / 4));
    this.bw = bw;
    this.bh = bh;
    const mk = (tw: number, th: number): THREE.WebGLRenderTarget => {
      const rt = new THREE.WebGLRenderTarget(tw, th, {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: tw === w,
        stencilBuffer: false,
        type: THREE.UnsignedByteType,
      });
      rt.texture.generateMipmaps = false;
      return rt;
    };
    this.rtScene?.dispose();
    this.rtBright?.dispose();
    this.rtA?.dispose();
    this.rtB?.dispose();
    this.rtScene = mk(w, h);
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
    u.uBloomOn.value = opts.bloomOn ? 1 : 0;
    u.uBloom.value = opts.bloom;
    u.uGlassOn.value = opts.glassOn ? 1 : 0;
    this.glassUniforms.uGlassAspect.value = opts.aspect;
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
