import * as THREE from 'three';
import type { MirrorQuality } from '../systems/Graphics';

/**
 * Cockpit mirrors (rear-view + two door mirrors) drawn from ONE low-resolution rear camera.
 *
 * The rear camera sits just behind the roof trailing edge and looks back along the car, pitched
 * slightly down. Its render target is mapped onto three mirror planes: the centre crop goes to the
 * rear-view mirror and the left / right crops go to the door mirrors. So one extra scene pass
 * gives all three mirrors a live view of the cars behind.
 *
 * The target is 4:1 and the camera has a narrow 8 degree vertical field of view, so each crop is
 * aspect-correct for its plane: the rear-view mirror samples 92 % of the width (28.9 deg x 8 deg
 * = 3.68:1 for a 3.71:1 plane) and the door mirrors sample 26 % x 65 % (1.6:1). The sky and
 * horizon stay level because the camera up vector follows the car's up vector.
 *
 *  - off:  no render at all, no mirror meshes
 *  - low:  256 x 64 target, camera far plane 120 m, refreshed every second frame
 *  - real: 512 x 128 target, camera far plane 260 m, every frame
 *
 * The caller hides the mirror planes, particles and glass effects during the mirror pass.
 */

const MIRROR_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const MIRROR_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tMap;
  uniform vec4 uRect;
  void main() {
    // Mirrors flip left and right: the left of a mirror image is what lies to the driver's left.
    vec2 v = vec2(1.0 - vUv.x, vUv.y);
    vec2 uv = uRect.xy + v * uRect.zw;
    vec3 c = texture2D(tMap, uv).rgb;
    gl_FragColor = vec4(c, 1.0);
    #include <colorspace_fragment>
  }
`;

export class Mirrors {
  readonly group = new THREE.Group();
  private readonly cam = new THREE.PerspectiveCamera(8, 4, 0.25, 120);
  private rt: THREE.WebGLRenderTarget | null = null;
  private quality: MirrorQuality = 'off';
  private frame = 0;
  private lastRendered = false;
  private readonly rear: THREE.Mesh;
  private readonly rearFrame: THREE.Mesh;
  private readonly left: THREE.Mesh;
  private readonly leftFrame: THREE.Mesh;
  private readonly right: THREE.Mesh;
  private readonly rightFrame: THREE.Mesh;
  private readonly mats: THREE.ShaderMaterial[] = [];
  private readonly frameMat: THREE.MeshBasicMaterial;
  private readonly disposables: Array<{ dispose(): void }> = [];
  private readonly _v = new THREE.Vector3();
  private readonly _t = new THREE.Vector3();
  private readonly _upW = new THREE.Vector3();

  constructor(private readonly scene: THREE.Scene) {
    // Transparent + depthTest off: the mirrors draw in the transparent pass after the windscreen
    // glass pass, so the live image is never veiled by the glass tint.
    this.frameMat = new THREE.MeshBasicMaterial({ color: 0x0b0d10, toneMapped: false, depthTest: false, depthWrite: false, fog: false, transparent: true });
    const plane = new THREE.PlaneGeometry(1, 1);
    const mk = (w: number, h: number, rect: [number, number, number, number], framePad = 0.012) => {
      const f = new THREE.Mesh(plane, this.frameMat);
      f.scale.set(w + framePad, h + framePad * 0.8, 1);
      f.renderOrder = 30;
      f.frustumCulled = false;
      f.visible = false;
      const mat = new THREE.ShaderMaterial({
        vertexShader: MIRROR_VERT,
        fragmentShader: MIRROR_FRAG,
        uniforms: {
          tMap: { value: null as THREE.Texture | null },
          uRect: { value: new THREE.Vector4(rect[0], rect[1], rect[2], rect[3]) },
        },
        depthTest: false,
        depthWrite: false,
        fog: false,
        transparent: true,
      });
      this.mats.push(mat);
      const g = new THREE.Mesh(plane, mat);
      g.scale.set(w, h, 1);
      g.position.z = 0.001;
      g.renderOrder = 31;
      g.frustumCulled = false;
      g.visible = false;
      this.group.add(f, g);
      return { g, f };
    };
    // uv rects into the wide rear-camera image: [offsetX, offsetY, repeatX, repeatY]
    const r = mk(0.26, 0.07, [0.04, 0, 0.92, 1]);
    this.rear = r.g;
    this.rearFrame = r.f;
    const l = mk(0.128, 0.074, [0.005, 0.175, 0.26, 0.65], 0.008);
    this.left = l.g;
    this.leftFrame = l.f;
    const rr = mk(0.128, 0.074, [0.735, 0.175, 0.26, 0.65], 0.008);
    this.right = rr.g;
    this.rightFrame = rr.f;
    this.disposables.push(plane, this.frameMat, ...this.mats);
    this.group.visible = false;
    this.scene.add(this.group);
  }

  get currentQuality(): MirrorQuality {
    return this.quality;
  }
  get targetSize(): [number, number] {
    return this.rt ? [this.rt.width, this.rt.height] : [0, 0];
  }
  /** True when the mirror pass drew a new image on the last render call. */
  get renderedThisFrame(): boolean {
    return this.lastRendered;
  }

  setQuality(q: MirrorQuality): void {
    if (q === this.quality) return;
    this.quality = q;
    if (q === 'off') {
      this.rt?.dispose();
      this.rt = null;
      this.group.visible = false;
      this.setVisible(false);
      return;
    }
    const w = q === 'low' ? 256 : 512;
    const h = q === 'low' ? 64 : 128;
    if (!this.rt || this.rt.width !== w || this.rt.height !== h) {
      this.rt?.dispose();
      const rt = new THREE.WebGLRenderTarget(w, h, {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: true,
        stencilBuffer: false,
        type: THREE.UnsignedByteType,
      });
      rt.texture.generateMipmaps = false;
      this.rt = rt;
      this.cam.aspect = w / h;
      this.cam.updateProjectionMatrix();
      for (const m of this.mats) {
        m.uniforms.tMap.value = rt.texture;
        m.needsUpdate = true;
      }
    }
    this.frame = 0;
  }

  private setVisible(on: boolean): void {
    this.rear.visible = on;
    this.left.visible = on;
    this.right.visible = on;
    this.rearFrame.visible = on;
    this.leftFrame.visible = on;
    this.rightFrame.visible = on;
  }

  /**
   * Place the mirror meshes in the cockpit and (when active) render the rear view.
   * `hidden.before()` / `hidden.after()` hide objects during the mirror pass (particles, glass,
   * ambient life and the mirror planes themselves).
   */
  render(
    renderer: THREE.WebGLRenderer,
    mode: 'off' | 'low' | 'real',
    carPos: THREE.Vector3,
    carQuat: THREE.Quaternion,
    eye: [number, number, number],
    cog: number,
    width: number,
    hidden: { before(): void; after(): void },
    roofRear: readonly [number, number] = [0.3, 1.2],
    doorAnchors?: ReadonlyArray<{ x: number; y: number; z: number }>,
  ): void {
    const q: MirrorQuality = mode === 'off' ? 'off' : this.quality === 'off' ? 'off' : this.quality;
    this.lastRendered = false;
    if (q === 'off' || !this.rt) {
      this.group.visible = false;
      this.setVisible(false);
      return;
    }
    // Mirror planes ride with the body
    this.group.position.copy(carPos);
    this.group.quaternion.copy(carQuat);
    this.group.visible = true;
    this.setVisible(true);
    // Local layout in body coordinates (x right, y up from ground, z back)
    this.rear.position.set(eye[0], eye[1] + 0.105 - cog, eye[2] - 0.5);
    this.rearFrame.position.copy(this.rear.position);
    this.rearFrame.position.z -= 0.001;
    // Door mirror overlays sit on the actual mirror glass in the housing (local body coords,
    // ground-referenced y), facing the driver's eye. If no anchors are given, fall back to the
    // old side positions so the mirror still draws.
    const sideX = width * 0.5 + 0.02;
    const anchors = doorAnchors && doorAnchors.length === 2
      ? doorAnchors
      : [{ x: -sideX, y: eye[1] - 0.02, z: eye[2] - 0.6 }, { x: sideX, y: eye[1] - 0.02, z: eye[2] - 0.6 }];
    for (const [mesh, frame, a] of [[this.left, this.leftFrame, anchors[0]], [this.right, this.rightFrame, anchors[1]]] as const) {
      mesh.position.set(a.x, a.y - cog, a.z);
      frame.position.copy(mesh.position);
      frame.position.z -= 0.001;
      const yaw = Math.atan2(eye[0] - a.x, eye[2] - a.z);
      mesh.rotation.set(0, yaw, 0);
      frame.rotation.set(0, yaw, 0);
    }

    // Low quality refreshes every second frame; the last image stays on the mirrors in between
    this.frame++;
    if (q === 'low' && this.frame % 2 === 0) return;
    // Rear camera: above the roof trailing edge and above the car's own wing, pitched 1.5
    // degrees down so the horizon sits in the upper part of the mirror and the wing, deck and
    // roof stay below or above the view. Up follows the car so the horizon stays level.
    const camY = roofRear[1] + 0.30;
    const camZ = roofRear[0] + 0.06;
    this._v.set(0, camY - cog, camZ).applyQuaternion(carQuat).add(carPos);
    this.cam.position.copy(this._v);
    this._t.set(0, camY - 0.26 - cog, camZ + 10).applyQuaternion(carQuat).add(carPos);
    this._upW.set(0, 1, 0).applyQuaternion(carQuat);
    this.cam.up.copy(this._upW);
    this.cam.lookAt(this._t);
    this.cam.far = q === 'low' ? 120 : 260;
    this.cam.updateProjectionMatrix();
    this.cam.updateMatrixWorld(true);

    const prevTarget = renderer.getRenderTarget();
    hidden.before();
    renderer.setRenderTarget(this.rt);
    renderer.clear();
    renderer.render(this.scene, this.cam);
    renderer.setRenderTarget(prevTarget);
    hidden.after();
    this.lastRendered = true;
  }

  dispose(): void {
    this.rt?.dispose();
    for (const d of this.disposables) d.dispose();
    this.scene.remove(this.group);
  }

  stats() {
    return { quality: this.quality, size: this.targetSize, drawnLastFrame: this.lastRendered };
  }
}
