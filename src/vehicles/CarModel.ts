import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildShapeGeos, buildTopPatch, shapeLayout, tubeGeo, type CarShape } from './carBody';
import { buildWheelGeometry, type WheelDesign, type WheelGeo } from './wheel';
import { makeContactShadowTexture, drawCrackCanvas } from '../fx/Textures';
import type { Car } from './Car';
import type { CarConfig, RimStyle } from './CarConfig';
import type { DetachedPartSpec } from '../systems/Debris';
import { GLASS_IDS, type GlassId, type HitInfo, type HitResult, type PartId, type VehicleCondition } from '../systems/Damage';

/**
 * Procedural 3D car builder (Stage 1 realism overhaul).
 *
 * The body is assembled from real parts instead of a single loft:
 *  - lower body shell with shoulder crease, crowned deck and cut wheel arches
 *  - separate roof, windscreen, rear glass, side glass with pillars and trim
 *  - arch lips, wheel wells, splitter, diffuser, grille mesh, mirrors, exhaust tips,
 *    lights with clear lenses and chrome reflectors, wing with end plates, wipers,
 *    door shut lines, handles and fuel cap
 *  - a cockpit interior placed from the driver's eye: dashboard, binnacle gauges,
 *    centre console, steering wheel with rim and spokes, bucket seats, door cards,
 *    rear-view mirror, headliner and A-pillars
 *  - procedural wheels built in wheel.ts with separate spinning and static parts
 */

export interface CarModelOptions {
  paint: number;
  wheelStyle: RimStyle;
  wheelColor: number;
  caliperColor: number;
}

const _qYaw = new THREE.Quaternion();
const _angles = { steer: 0, spin: 0 };
const _shadowFwd = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const GLASS_SEED: Record<GlassId, number> = { windscreen: 11, sideL: 23, sideR: 37 };
const CAMBER = 0.022;

const sharedMats = new Map<string, THREE.Material>();
function sharedMat<T extends THREE.Material>(key: string, make: () => T): T {
  let m = sharedMats.get(key);
  if (!m) {
    m = make();
    sharedMats.set(key, m);
  }
  return m as T;
}

interface WheelParts {
  steer: THREE.Group;
  camber: THREE.Group;
  spinner: THREE.Group;
  outer: THREE.Group;
}

/** Live values painted on the cockpit displays (same numbers as the HUD telemetry). */
interface CupInput {
  speed: number;
  rpm: number;
  gear: number;
  limiter: boolean;
  tcOn: boolean;
  tcAct: boolean;
  absOn: boolean;
  absAct: boolean;
  hb: boolean;
  eng: number;
  thr: number;
  brk: number;
  steer: number;
}

const _mSteer = new THREE.Matrix4();
const _mSpin = new THREE.Matrix4();
const _mInst = new THREE.Matrix4();
const _mFlipY = new THREE.Matrix4();
const _mCam = new THREE.Matrix4().makeRotationZ(CAMBER);
const ONE_SCALE = new THREE.Vector3(1, 1, 1);
const _vTrack = new THREE.Vector3();

interface InstGroup {
  im: THREE.InstancedMesh;
  wheels: number[];
}

export class CarModel {
  readonly bodyGroup = new THREE.Group();
  private paintMat: THREE.MeshPhysicalMaterial | null = null;
  private readonly paintSssU = {
    level: { value: 0 },
    sunDir: { value: new THREE.Vector3(0, 1, 0) },
    sunK: { value: 1 },
  };
  private ghostMats: THREE.Material[] = [];
  private ghostLook = false;
  private readonly tireMeshes: THREE.Mesh[] = [];
  private wheelParts: WheelParts[] = [];
  /** Instanced wheel draws: spinning and static parts, split by front / rear width. */
  private wheelInstSpin: InstGroup[] = [];
  private wheelInstStatic: InstGroup[] = [];
  private wheelInstHandles: Array<{ dispose(): void }> = [];
  private brakeMat!: THREE.MeshStandardMaterial;
  private shadowMesh: THREE.Mesh | null = null;
  private headMat: THREE.MeshStandardMaterial | null = null;
  private shellMesh: THREE.Mesh | null = null;
  private shellBase: Float32Array | null = null;
  private shellTessellated = false;
  private damageApplied = -1;
  /** Detachable parts: one or more meshes per part (lights have lens + reflector) */
  private readonly parts = new Map<PartId, THREE.Mesh[]>();
  private readonly glassMeshes: Partial<Record<GlassId, THREE.Mesh>> = {};
  private readonly crackOverlays: Partial<
    Record<GlassId, { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; canvas: HTMLCanvasElement | null; tex: THREE.CanvasTexture | null; level: number }>
  > = {};
  private readonly glassBrokenApplied: Record<GlassId, boolean> = { windscreen: false, sideL: false, sideR: false };
  private readonly partDetachedApplied = new Set<PartId>();
  private tachNeedle?: THREE.Group;
  private speedNeedle?: THREE.Group;
  private steeringWheel?: THREE.Group;
  private gaugePivots: Array<{ pivot: THREE.Group; scale: number; source: 'rpm' | 'speed' }> = [];
  private digitalCtx: CanvasRenderingContext2D | null = null;
  private digitalTex: THREE.CanvasTexture | null = null;
  private tellCtx: CanvasRenderingContext2D | null = null;
  private tellTex: THREE.CanvasTexture | null = null;
  private shiftCtx: CanvasRenderingContext2D | null = null;
  private shiftTex: THREE.CanvasTexture | null = null;
  private gearCtx: CanvasRenderingContext2D | null = null;
  private gearTex: THREE.CanvasTexture | null = null;
  private dataCtx: CanvasRenderingContext2D | null = null;
  private dataTex: THREE.CanvasTexture | null = null;
  private cockpitLive = true;
  private engineDamage = 0;
  private cupDisplay: 'digital' | 'analogue' = 'digital';
  private cupDispY = 0.85;
  private cupRedline = 7000;
  private cupScale = 8000;
  private cupAccent = '#ffffff';
  private cupSig = '';
  private cupDrawAt = -1000;
  private cupLast: CupInput & { redline: number; scaleMax: number; display: 'digital' | 'analogue' } = {
    speed: 0,
    rpm: 0,
    gear: 1,
    limiter: false,
    tcOn: false,
    tcAct: false,
    absOn: false,
    absAct: false,
    hb: false,
    eng: 0,
    thr: 0,
    brk: 0,
    steer: 0,
    redline: 7000,
    scaleMax: 8000,
    display: 'digital',
  };
  private cfg: CarConfig;
  private scene: THREE.Object3D;
  private options: CarModelOptions;
  private disposables: Array<{ dispose(): void }> = [];

  private readonly _pos = new THREE.Vector3();
  private readonly _wheelQ = new THREE.Quaternion();

  constructor(cfg: CarConfig, scene: THREE.Object3D, options: CarModelOptions) {
    this.cfg = cfg;
    this.scene = scene;
    this.options = { ...options };
    this.build();
  }

  setOptions(options: CarModelOptions): void {
    if (
      options.paint === this.options.paint &&
      options.wheelStyle === this.options.wheelStyle &&
      options.wheelColor === this.options.wheelColor &&
      options.caliperColor === this.options.caliperColor
    ) {
      return;
    }
    this.options = { ...options };
    this.clear();
    this.build();
  }

  setSubsurface(level: number): void {
    this.paintSssU.level.value = Math.max(0, Math.min(1, level));
  }

  setSunForSss(dir: THREE.Vector3, dayK: number, cloud: number): void {
    this.paintSssU.sunDir.value.copy(dir);
    this.paintSssU.sunK.value = (0.12 + 0.88 * dayK) * (1 - cloud * 0.45);
  }

  setPaintReflections(on: boolean): void {
    if (!this.paintMat) return;
    this.paintMat.envMapIntensity = on ? 1.35 : 0.4;
    this.paintMat.roughness = on ? 0.24 : 0.42;
    this.paintMat.needsUpdate = true;
  }

  /** Turn the model into a translucent ghost car (cyan tint, no shadows, see-through materials). */
  setGhostLook(): void {
    if (this.ghostLook) return;
    this.ghostLook = true;
    const tint = new THREE.Color(0x8fe6ff);
    const cache = new Map<THREE.Material, THREE.Material>();
    const conv = (mat: THREE.Material): THREE.Material => {
      const hit = cache.get(mat);
      if (hit) return hit;
      const m = mat.clone() as THREE.MeshStandardMaterial;
      m.transparent = true;
      m.opacity = 0.27;
      m.depthWrite = false;
      m.toneMapped = true;
      if ((m as unknown as { isMeshStandardMaterial?: boolean }).isMeshStandardMaterial) {
        m.color.lerp(tint, 0.72);
        m.emissive.copy(tint);
        m.emissiveIntensity = 0.4;
        m.metalness = 0;
        m.roughness = 0.55;
        m.map = null;
        m.emissiveMap = null;
      } else if ((m as unknown as { isMeshBasicMaterial?: boolean }).isMeshBasicMaterial) {
        m.color.copy(tint);
      }
      cache.set(mat, m);
      this.ghostMats.push(m);
      return m;
    };
    const keep = new Set<THREE.Mesh>();
    if (this.shellMesh) keep.add(this.shellMesh as unknown as THREE.Mesh);
    for (const t of this.tireMeshes) keep.add(t);
    const walk = (root: THREE.Object3D): void => {
      root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!(mesh as unknown as { isMesh?: boolean }).isMesh) return;
        if (!keep.has(mesh)) {
          mesh.visible = false;
          return;
        }
        mesh.material = conv(mesh.material as THREE.Material);
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        mesh.renderOrder = 4;
      });
    };
    walk(this.bodyGroup);
    for (const wp of this.wheelParts) {
      wp.spinner.visible = true;
      walk(wp.steer);
    }
    for (const g of this.wheelInstSpin) g.im.visible = false;
    for (const g of this.wheelInstStatic) g.im.visible = false;
    if (this.shadowMesh) this.shadowMesh.visible = false;
  }

  setVisible(on: boolean): void {
    this.bodyGroup.visible = on;
    for (const wp of this.wheelParts) wp.steer.visible = on;
    if (!this.ghostLook) {
      for (const g of this.wheelInstSpin) g.im.visible = on;
      for (const g of this.wheelInstStatic) g.im.visible = on;
    }
    if (this.shadowMesh) this.shadowMesh.visible = on && !this.ghostLook;
  }

  placeGhost(pos: THREE.Vector3, quat: THREE.Quaternion, steer: number): void {
    this.bodyGroup.position.copy(pos);
    this.bodyGroup.quaternion.copy(quat);
    const cfg = this.cfg;
    const toFront = cfg.wheelbase * (1 - cfg.frontWeight);
    const toRear = cfg.wheelbase * cfg.frontWeight;
    const vtf = (cfg.body.visualTrackFront ?? cfg.trackWidth) * 0.5;
    const vtr = (cfg.body.visualTrackRear ?? cfg.trackWidth) * 0.5;
    const xs = [-vtf, vtf, -vtr, vtr];
    const zs = [-toFront, -toFront, toRear, toRear];
    for (let i = 0; i < 4; i++) {
      const wp = this.wheelParts[i];
      this._pos.set(xs[i], cfg.wheelRadius - cfg.cogHeight, zs[i]).applyQuaternion(quat).add(pos);
      wp.steer.position.copy(this._pos);
      // The steer groups are scene-level (world space): base orientation is the car body pose,
      // plus the steering angle for the front axle only. Rear wheels never steer.
      wp.steer.quaternion.copy(quat);
      if (i < 2) {
        _qYaw.setFromAxisAngle(UP, -steer);
        wp.steer.quaternion.multiply(_qYaw);
      }
      wp.spinner.rotation.set(0, 0, 0);
    }
  }

  // Build
  // ---------------------------------------------------------------------------------------------

  private build(): void {
    const cfg = this.cfg;
    const body = cfg.body;
    const vWidth = body.visualWidth ?? cfg.width;
    const cog = cfg.cogHeight;
    const opt = this.options;
    const D = this.disposables;
    const shape: CarShape = {
      ...body,
      width: vWidth,
      wheelbase: cfg.wheelbase,
      frontWeight: cfg.frontWeight,
      wheelRadius: cfg.wheelRadius,
      detail: 'player',
    };
    const L = shapeLayout(shape);
    const shellTop = makeShellTopFn(shape);
    const ws = body.cabin.windshieldBase;
    const rf = body.cabin.roofFront;
    const rr = body.cabin.roofRear;
    const rg = body.cabin.rearGlassBase;
    const halfW = vWidth * 0.5;
    const gt3 = body.gt3;

    // ---------- Materials ----------
    const paint = new THREE.MeshPhysicalMaterial({
      color: opt.paint,
      metalness: 0.62,
      roughness: 0.24,
      clearcoat: 1.0,
      clearcoatRoughness: 0.035,
      envMapIntensity: 1.35,
    });
    this.paintMat = paint;
    paint.customProgramCacheKey = () => 'velocity-paint-sss';
    paint.onBeforeCompile = (shader) => {
      shader.uniforms.uSSS = this.paintSssU.level;
      shader.uniforms.uSSSunDir = this.paintSssU.sunDir;
      shader.uniforms.uSSSunK = this.paintSssU.sunK;
      shader.fragmentShader =
        'uniform float uSSS; uniform float uSSSunK; uniform vec3 uSSSunDir;\n' +
        shader.fragmentShader.replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>
          if (uSSS > 0.001) {
            vec3 sunV = normalize((viewMatrix * vec4(uSSSunDir, 0.0)).xyz);
            float back = clamp(dot(normalize(normal), -sunV), 0.0, 1.0);
            reflectedLight.directDiffuse += uSSS * uSSSunK * back * back * (diffuseColor.rgb * 0.45 + vec3(0.02, 0.02, 0.025));
          }`,
        );
    };
    const glass = sharedMat('glass', () => new THREE.MeshPhysicalMaterial({
      color: 0x0c141b,
      metalness: 0.0,
      roughness: 0.16,
      clearcoat: 0.55,
      envMapIntensity: 0.45,
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
      side: THREE.DoubleSide,
    }));
    const glassClear = sharedMat('glassClear', () => new THREE.MeshPhysicalMaterial({
      color: 0x9db2c2,
      metalness: 0.0,
      roughness: 0.12,
      clearcoat: 0.6,
      envMapIntensity: 0.4,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      side: THREE.DoubleSide,
    }));
    const carbon = sharedMat('carbon', () => new THREE.MeshStandardMaterial({ color: 0x15171b, metalness: 0.45, roughness: 0.5, side: THREE.DoubleSide }));
    const headMat = new THREE.MeshStandardMaterial({ color: 0xf6f1df, emissive: 0xfff4d6, emissiveIntensity: 1.5, roughness: 0.3 });
    this.headMat = headMat;
    this.brakeMat = new THREE.MeshStandardMaterial({ color: 0x8c0d0d, emissive: 0xff1a10, emissiveIntensity: 0.55, roughness: 0.3 });
    const lensMat = sharedMat('lens', () => new THREE.MeshPhysicalMaterial({ color: 0xdfeaf5, metalness: 0.0, roughness: 0.03, clearcoat: 1, envMapIntensity: 1.4, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide }));
    const chromeMat = sharedMat('chrome', () => new THREE.MeshStandardMaterial({ color: 0xd8dde3, metalness: 1.0, roughness: 0.08, envMapIntensity: 1.4, side: THREE.DoubleSide }));
    const darkTrim = sharedMat('darkTrim', () => new THREE.MeshStandardMaterial({ color: 0x111317, metalness: 0.2, roughness: 0.62, side: THREE.DoubleSide }));
    const tireMat = gt3
      ? sharedMat('tireSlick', () => new THREE.MeshStandardMaterial({ color: 0xffffff, map: makeSlickTireTexture(), roughness: 0.9, side: THREE.DoubleSide }))
      : sharedMat('tire', () => new THREE.MeshStandardMaterial({ color: 0x111214, roughness: 0.94, side: THREE.DoubleSide }));
    const rimMat = sharedMat('rim:' + opt.wheelColor, () => new THREE.MeshStandardMaterial({ color: opt.wheelColor, metalness: 0.92, roughness: 0.24, envMapIntensity: 1.2, side: THREE.DoubleSide }));
    const rimDarkMat = sharedMat('rimDark', () => new THREE.MeshStandardMaterial({ color: 0x1b1d21, metalness: 0.7, roughness: 0.4, side: THREE.DoubleSide }));
    const discMat = sharedMat('disc', () => new THREE.MeshStandardMaterial({ color: 0x8d9196, metalness: 0.9, roughness: 0.32, side: THREE.DoubleSide }));
    const caliperMat = sharedMat('caliper:' + opt.caliperColor, () => new THREE.MeshStandardMaterial({ color: opt.caliperColor, metalness: 0.35, roughness: 0.4 }));
    const interiorMat = sharedMat('interior', () => new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.88, side: THREE.DoubleSide }));
    const accentMat = sharedMat('accent:' + cfg.visuals.accent, () => new THREE.MeshStandardMaterial({ color: cfg.visuals.accent, metalness: 0.4, roughness: 0.5, side: THREE.DoubleSide }));
    const dialMat = sharedMat('dial', () => new THREE.MeshStandardMaterial({ color: 0x151b24, emissive: 0x223349, emissiveIntensity: 0.55, roughness: 0.4, metalness: 0.2 }));
    const needleMat = sharedMat('needle', () => new THREE.MeshStandardMaterial({ color: 0xff6a2a, emissive: 0xff5a1a, emissiveIntensity: 1.2, roughness: 0.4 }));
    const mirrorGlass = sharedMat('mirrorGlass', () => new THREE.MeshStandardMaterial({ color: 0xbfd0dc, metalness: 1.0, roughness: 0.05, envMapIntensity: 1.5 }));
    const livTrimMat = gt3
      ? sharedMat('livTrim:' + gt3.livery.trim, () => new THREE.MeshStandardMaterial({ color: gt3.livery.trim, metalness: 0.35, roughness: 0.3, side: THREE.DoubleSide }))
      : accentMat;
    const livAccentMat = gt3
      ? sharedMat('livAccent:' + gt3.livery.accent, () => new THREE.MeshStandardMaterial({ color: gt3.livery.accent, metalness: 0.35, roughness: 0.3, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }))
      : accentMat;
    const rainLightMat = sharedMat('rainLight', () => new THREE.MeshStandardMaterial({ color: 0x4a0505, emissive: 0xff1a10, emissiveIntensity: 1.9, roughness: 0.3 }));
    const meshMat = gt3
      ? sharedMat('grilleMesh', () => {
          const c = document.createElement('canvas');
          c.width = c.height = 128;
          const x = c.getContext('2d')!;
          x.fillStyle = '#0b0c0e';
          x.fillRect(0, 0, 128, 128);
          x.strokeStyle = '#3c4048';
          x.lineWidth = 3;
          for (let i = 0; i <= 128; i += 16) {
            x.beginPath(); x.moveTo(i, 0); x.lineTo(i, 128); x.stroke();
            x.beginPath(); x.moveTo(0, i); x.lineTo(128, i); x.stroke();
          }
          const t = new THREE.CanvasTexture(c);
          t.colorSpace = THREE.SRGBColorSpace;
          t.wrapS = t.wrapT = THREE.RepeatWrapping;
          t.repeat.set(5, 2);
          return new THREE.MeshStandardMaterial({ map: t, color: 0xffffff, roughness: 0.6, metalness: 0.2, side: THREE.DoubleSide });
        })
      : darkTrim;
    const numberMat = gt3 ? makeLiveryMaterial(gt3.livery) : darkTrim;
    D.push(paint, headMat, this.brakeMat);

    // ---------- Helpers ----------
    const addBox = (
      mat: THREE.Material,
      w: number,
      h: number,
      d: number,
      x: number,
      yGround: number,
      z: number,
      rx = 0,
      ry = 0,
      rz = 0,
      cast = false,
      parent: THREE.Object3D = this.bodyGroup,
    ): THREE.Mesh => {
      const geo = new THREE.BoxGeometry(w, h, d);
      if (rx) geo.rotateX(rx);
      if (ry) geo.rotateY(ry);
      if (rz) geo.rotateZ(rz);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, yGround - cog, z);
      m.castShadow = cast;
      m.receiveShadow = true;
      parent.add(m);
      D.push(geo);
      return m;
    };
    const addGeo = (mat: THREE.Material, geo: THREE.BufferGeometry, cast = false): THREE.Mesh => {
      const g = geo.clone();
      g.translate(0, -cog, 0);
      const m = new THREE.Mesh(g, mat);
      m.castShadow = cast;
      m.receiveShadow = true;
      this.bodyGroup.add(m);
      D.push(g);
      return m;
    };
    const addCyl = (
      mat: THREE.Material,
      radius: number,
      length: number,
      x: number,
      yGround: number,
      z: number,
      axis: 'x' | 'y' | 'z',
      seg = 16,
      cast = false,
    ): THREE.Mesh => {
      const geo = new THREE.CylinderGeometry(radius, radius, length, seg);
      if (axis === 'z') geo.rotateX(Math.PI / 2);
      else if (axis === 'x') geo.rotateZ(Math.PI / 2);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, yGround - cog, z);
      m.castShadow = cast;
      this.bodyGroup.add(m);
      D.push(geo);
      return m;
    };
    const addTube = (mat: THREE.Material, a: [number, number, number], b: [number, number, number], radius: number, seg = 8, cast = false): THREE.Mesh => {
      const g = tubeGeo([a[0], a[1] - cog, a[2]], [b[0], b[1] - cog, b[2]], radius, seg);
      const m = new THREE.Mesh(g, mat);
      m.castShadow = cast;
      m.receiveShadow = true;
      this.bodyGroup.add(m);
      D.push(g);
      return m;
    };

    // Detachable part registration: a part can have several meshes (different materials)
    const registerPartGeo = (id: PartId, mat: THREE.Material, geos: THREE.BufferGeometry[], shadow = false): void => {
      const clean = geos.map((g) => {
        if (!g.getAttribute('normal')) g.computeVertexNormals();
        if (!g.getAttribute('uv')) {
          const n = g.getAttribute('position').count;
          g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
        }
        for (const name of Object.keys(g.attributes)) {
          if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
        }
        if (!g.index) {
          const n = g.getAttribute('position').count;
          const seq = new Uint32Array(n);
          for (let i = 0; i < n; i++) seq[i] = i;
          g.setIndex(new THREE.BufferAttribute(seq, 1));
        }
        return g;
      });
      const merged = clean.length === 1 ? clean[0] : mergeGeometries(clean, false)!;
      if (clean.length > 1) for (const g of clean) g.dispose();
      if (merged) {
        merged.translate(0, -cog, 0);
        merged.computeBoundingBox();
        merged.computeBoundingSphere();
      }
      const mesh = new THREE.Mesh(merged ?? new THREE.BufferGeometry(), mat);
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      this.bodyGroup.add(mesh);
      const list = this.parts.get(id) ?? [];
      list.push(mesh);
      this.parts.set(id, list);
      if (merged) D.push(merged);
    };
    const boxFrame = (w: number, h: number, d: number, x: number, yGround: number, z: number, rx = 0, ry = 0, rz = 0): THREE.BufferGeometry => {
      const g = new THREE.BoxGeometry(w, h, d);
      if (rx) g.rotateX(rx);
      if (ry) g.rotateY(ry);
      if (rz) g.rotateZ(rz);
      g.translate(x, yGround, z);
      return g;
    };
    const cylFrame = (radius: number, length: number, x: number, yGround: number, z: number, axis: 'x' | 'y' | 'z', seg = 16, rTop = radius): THREE.BufferGeometry => {
      const g = new THREE.CylinderGeometry(rTop, radius, length, seg);
      if (axis === 'z') g.rotateX(Math.PI / 2);
      else if (axis === 'x') g.rotateZ(Math.PI / 2);
      g.translate(x, yGround, z);
      return g;
    };

    // ---------- Body shell and greenhouse ----------
    const geos = buildShapeGeos(shape);
    const shell = addGeo(paint, geos.lower, true);
    this.shellMesh = shell;
    D.push(geos.lower, geos.roof, geos.framePaint, geos.frameTrim, geos.archLips, geos.wheelWells, geos.windscreen, geos.rearGlass, geos.sideL, geos.sideR);
    addGeo(paint, geos.roof, true);
    addGeo(paint, geos.framePaint, true);
    addGeo(paint, geos.archLips, false);
    addGeo(darkTrim, geos.frameTrim, false);
    addGeo(interiorMat, geos.wheelWells, false);
    addGeo(glass, geos.rearGlass, false);

    const addGlassPane = (id: GlassId | null, geo: THREE.BufferGeometry, mat: THREE.Material, offset: [number, number, number]): void => {
      const g = geo.clone();
      g.translate(offset[0], offset[1] - cog, offset[2]);
      const mesh = new THREE.Mesh(g, mat);
      mesh.receiveShadow = true;
      this.bodyGroup.add(mesh);
      D.push(g);
      if (id) this.glassMeshes[id] = mesh;
      if (id) {
        const og = geo.clone();
        const c = new THREE.Vector3();
        og.computeBoundingBox();
        og.boundingBox?.getCenter(c);
        const s = 0.98;
        og.translate(-c.x, -c.y, -c.z);
        og.scale(s, s, s);
        og.translate(c.x + offset[0] * 2, c.y + offset[1] * 2 - cog, c.z + offset[2] * 2);
        const omat = new THREE.MeshBasicMaterial({ color: 0xe6eef7, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
        const omesh = new THREE.Mesh(og, omat);
        omesh.visible = false;
        omesh.renderOrder = 2;
        this.bodyGroup.add(omesh);
        D.push(og, omat);
        this.crackOverlays[id] = { mesh: omesh, mat: omat, canvas: null, tex: null, level: 0 };
      }
    };
    addGlassPane('windscreen', geos.windscreen, glassClear, [0, 0, 0]);
    addGlassPane('sideR', geos.sideR, glass, [0, 0, 0]);
    addGlassPane('sideL', geos.sideL, glass, [0, 0, 0]);

    // ---------- Extents and surface helpers ----------
    const frontZ = L.minZ - 0.004;
    const rearZ = L.maxZ + 0.004;
    const sideXAt = (y: number): number => {
      const tt = clamp((y - body.taperStart) / Math.max(0.01, body.taperTop - body.taperStart), 0, 1);
      return (halfW - 0.02) * (1 - body.taperAmount * tt * tt);
    };
    const topAt = (z: number): number => L.profileTop(z);
    let deckY = rg[1];
    // Tail/deck height for wings and exhausts
    const deckZ = rg[0] + 0.25;
    deckY = Math.min(L.profileTop(Math.min(deckZ, rearZ - 0.1)), rg[1] + 0.05);

    // ---------- Front end: flush grille/intakes, tucked splitter, painted bumper lip ----------
    if (!gt3) {
    const noseTop = topAt(frontZ + 0.45);
    const grilleY = clamp(noseTop - 0.3, 0.36, 2.2);
    // grille recessed into the nose: dark backing nearly flush with the skin, carbon slats
    addBox(darkTrim, vWidth * 0.34, 0.13, 0.03, 0, grilleY, frontZ + 0.02);
    for (let k = 0; k < 3; k++) addBox(carbon, vWidth * 0.32, 0.012, 0.022, 0, grilleY - 0.04 + k * 0.04, frontZ + 0.008);
    // corner intakes: flush dark wedges inside the bumper corners
    for (const sx of [-1, 1]) {
      addBox(darkTrim, vWidth * 0.15, 0.11, 0.03, sx * vWidth * 0.28, grilleY - 0.04, frontZ + 0.03, 0, sx * 0.36, 0);
      addBox(carbon, vWidth * 0.13, 0.012, 0.022, sx * vWidth * 0.28, grilleY - 0.04, frontZ + 0.014, 0, sx * 0.36, 0);
    }
    // thin splitter lip tucked under the nose, following the bumper line (never past it)
    {
      const sy = 0.17;
      const sz0 = frontZ + 0.2;
      const sz1 = frontZ + 0.6;
      addBox(carbon, vWidth * 0.7, 0.018, sz1 - sz0, 0, sy, (sz0 + sz1) * 0.5);
    }
    // front bumper cover: kept as a damage part id, flush strip inside the nose surface
    registerPartGeo('frontBumper', paint, [boxFrame(vWidth * 0.6, 0.06, 0.03, 0, 0.28, frontZ + 0.06)], false);
    // front badge and tow hook
    addCyl(darkTrim, 0.046, 0.01, 0, grilleY + 0.115, frontZ + 0.012, 'z', 18);
    addCyl(chromeMat, 0.036, 0.014, 0, grilleY + 0.115, frontZ + 0.004, 'z', 18);
    addBox(accentMat, 0.028, 0.08, 0.028, vWidth * 0.2, 0.21, frontZ + 0.06, -0.4);
    }

    // ---------- Headlights: clear lens + chrome reflectors + dark housing ----------
    const hlY = clamp(topAt(frontZ + (gt3 ? 0.66 : 0.52)) - (gt3 ? 0.12 : 0.15), 0.42, 2.2);
    const hlZ = frontZ + (gt3 ? 0.17 : 0.03);
    const lightLens: THREE.BufferGeometry[] = [];
    const lightRefl: THREE.BufferGeometry[] = [];
    const lightHouse: THREE.BufferGeometry[] = [];
    const roundLamp = (x: number, y: number, z: number, r: number): void => {
      lightHouse.push(cylFrame(r * 1.18, 0.1, x, y, z + 0.035, 'z', 20));
      lightRefl.push(cylFrame(r * 0.86, 0.03, x, y, z - 0.008, 'z', 20));
      lightLens.push(cylFrame(r, 0.035, x, y, z - 0.025, 'z', 20));
    };
    if (body.headlights === 'slim') {
      for (const sx of [-1, 1]) {
        lightHouse.push(boxFrame(0.46, 0.105, 0.1, sx * vWidth * 0.3, hlY, hlZ + 0.04, 0, sx * -0.12, 0));
        lightRefl.push(boxFrame(0.35, 0.05, 0.03, sx * vWidth * 0.3, hlY, hlZ - 0.008, 0, sx * -0.12, 0));
        lightLens.push(boxFrame(0.42, 0.07, 0.035, sx * vWidth * 0.3, hlY, hlZ - 0.025, 0, sx * -0.12, 0));
      }
    } else if (body.headlights === 'bar') {
      lightHouse.push(boxFrame(vWidth * 0.66, 0.1, 0.09, 0, hlY, hlZ + 0.04));
      lightRefl.push(boxFrame(vWidth * 0.6, 0.05, 0.03, 0, hlY, hlZ - 0.008));
      lightLens.push(boxFrame(vWidth * 0.64, 0.068, 0.035, 0, hlY, hlZ - 0.025));
    } else if (body.headlights === 'round') {
      for (const sx of [-1, 1]) roundLamp(sx * vWidth * 0.31, hlY, hlZ, 0.115);
    } else {
      for (const sx of [-1, 1]) {
        roundLamp(sx * vWidth * 0.24, hlY, hlZ, 0.085);
        roundLamp(sx * vWidth * 0.385, hlY + 0.015, hlZ, 0.085);
      }
    }
    registerPartGeo('lights', headMat, lightRefl, false);
    registerPartGeo('lights', lensMat, lightLens, false);
    registerPartGeo('lights', darkTrim, lightHouse, false);

    // ---------- Tail: wraparound lights in housings, integrated bumper, diffuser, exhausts ----------
    const tlY = clamp(topAt(rearZ - 0.35) - 0.14, 0.45, 2.2);
    const tlZ = rearZ - 0.004;
    const wrapLamp = (x: number, w: number, h: number): void => {
      addBox(darkTrim, w + 0.05, h + 0.045, 0.06, x, tlY, rearZ - 0.035);
      addBox(this.brakeMat, w, h, 0.03, x, tlY, tlZ + 0.004);
      const sx = Math.sign(x) || 1;
      addBox(darkTrim, 0.06, h + 0.04, 0.24, sx * (halfW - 0.105), tlY, rearZ - 0.14);
      addBox(this.brakeMat, 0.028, h * 0.85, 0.2, sx * (halfW - 0.07), tlY, rearZ - 0.14);
    };
    if (body.taillights === 'strip') {
      addBox(darkTrim, vWidth * 0.76, 0.1, 0.06, 0, tlY, rearZ - 0.03);
      addBox(this.brakeMat, vWidth * 0.7, 0.05, 0.03, 0, tlY, tlZ + 0.004);
      for (const sx of [-1, 1]) {
        addBox(this.brakeMat, 0.05, 0.11, 0.03, sx * vWidth * 0.33, tlY, tlZ + 0.004);
        addBox(darkTrim, 0.06, 0.14, 0.22, sx * (halfW - 0.105), tlY, rearZ - 0.13);
        addBox(this.brakeMat, 0.028, 0.1, 0.18, sx * (halfW - 0.07), tlY, rearZ - 0.13);
      }
    } else if (body.taillights === 'bar') {
      for (const sx of [-1, 1]) wrapLamp(sx * vWidth * 0.29, 0.44, 0.07);
    } else if (body.taillights === 'round') {
      for (const sx of [-1, 1]) {
        for (const xd of [0.23, 0.35]) {
          addCyl(darkTrim, 0.1, 0.05, sx * vWidth * xd, tlY, rearZ - 0.02, 'z', 18);
          addCyl(this.brakeMat, 0.078, 0.03, sx * vWidth * xd, tlY, rearZ + 0.006, 'z', 18);
        }
        addBox(darkTrim, 0.06, 0.16, 0.2, sx * (halfW - 0.026), tlY, rearZ - 0.1);
        addBox(this.brakeMat, 0.028, 0.09, 0.16, sx * (halfW - 0.072), tlY, rearZ - 0.12);
      }
    } else {
      for (const sx of [-1, 1]) {
        for (let k = 0; k < 3; k++) {
          const x = sx * (vWidth * 0.22 + k * 0.1);
          addBox(darkTrim, 0.075, 0.18, 0.05, x, tlY + 0.01, rearZ - 0.02);
          addBox(this.brakeMat, 0.058, 0.15, 0.025, x, tlY + 0.01, tlZ + 0.004);
        }
        addBox(darkTrim, 0.06, 0.18, 0.22, sx * (halfW - 0.105), tlY, rearZ - 0.12);
        addBox(this.brakeMat, 0.028, 0.09, 0.18, sx * (halfW - 0.07), tlY, rearZ - 0.12);
      }
    }
    // rear number-plate recess with plate
    addBox(darkTrim, 0.44, 0.14, 0.022, 0, 0.44, rearZ - 0.035);
    addBox(chromeMat, 0.37, 0.095, 0.012, 0, 0.44, rearZ - 0.022);

    // diffuser with visible fins under the rear body (GT3 diffuser is built below)
    if (!gt3) {
      const dy = 0.2;
      const dz0 = rearZ - 0.62;
      const dz1 = rearZ - 0.16;
      addBox(carbon, vWidth * 0.62, 0.02, dz1 - dz0, 0, dy + 0.05, (dz0 + dz1) * 0.5, 0.06);
      for (let k = -2; k <= 2; k++) {
        addBox(carbon, 0.016, 0.1, dz1 - dz0, k * vWidth * 0.115, dy - 0.045, (dz0 + dz1) * 0.5, 0.06);
      }
    }
    // rear bumper cover: painted lip inside the tail (detachable)
    registerPartGeo('rearBumper', paint, [
      boxFrame(vWidth * 0.68, 0.07, 0.03, 0, 0.36, rearZ - 0.055),
    ], false);
    // exhaust tips cut into the rear bumper, never past the tail
    const exY = 0.26;
    if (body.exhaust.side) {
      addCyl(darkTrim, 0.058, 0.22, vWidth * 0.5 + 0.02, exY + 0.04, 0.25, 'x', 18);
      addCyl(chromeMat, 0.044, 0.2, vWidth * 0.5 + 0.03, exY + 0.04, 0.25, 'x', 18);
    } else {
      const n = body.exhaust.pipes;
      const xs = n === 1 ? [vWidth * 0.3] : n === 2 ? [-vWidth * 0.24, vWidth * 0.24] : [-vWidth * 0.31, -vWidth * 0.22, vWidth * 0.22, vWidth * 0.31];
      for (const x of xs) {
        addBox(darkTrim, 0.135, 0.115, 0.05, x, exY, rearZ - 0.04);
        addCyl(chromeMat, 0.045, 0.1, x, exY, rearZ - 0.021, 'z', 18);
        addCyl(carbon, 0.035, 0.104, x, exY, rearZ - 0.02, 'z', 16);
      }
    }

    // ---------- Wing / spoiler: aerofoil element, end plates with thickness, deck mounts ----------
    const aerofoil = (span: number, chord: number, thick: number, aoa: number, y: number, z: number): THREE.BufferGeometry => {
      const sh = new THREE.Shape();
      const n = 10;
      sh.moveTo(0, 0);
      for (let i = 1; i <= n; i++) {
        const t = i / n;
        sh.lineTo(t * chord, thick * Math.pow(Math.sin(Math.PI * t), 0.75) + 0.01 * chord * t);
      }
      for (let i = n - 1; i >= 0; i--) {
        const t = i / n;
        sh.lineTo(t * chord, -thick * 0.22 * Math.pow(Math.sin(Math.PI * t), 0.75) - 0.008 * chord * t);
      }
      sh.closePath();
      const ext = new THREE.ExtrudeGeometry(sh, { depth: span, bevelEnabled: false, steps: 1, curveSegments: 2 });
      ext.translate(0, 0, -span / 2);
      ext.rotateY(-Math.PI / 2);
      ext.translate(0, 0, -chord * 0.5);
      ext.rotateX(aoa);
      ext.translate(0, y, z);
      // ExtrudeGeometry is non-indexed; add a sequential index so it merges with the box parts.
      const g = ext.index ? ext.toNonIndexed() : ext;
      if (g !== ext) ext.dispose();
      const seq = new Uint32Array(g.getAttribute('position').count);
      for (let i = 0; i < seq.length; i++) seq[i] = i;
      g.setIndex(new THREE.BufferAttribute(seq, 1));
      g.deleteAttribute('uv');
      const uvCount = g.getAttribute('position').count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvCount * 2), 2));
      return g;
    };
    if (gt3) {
      // GT3 swan-neck rear wing: main plane + flap, tall painted endplates, two curved
      // swan-neck pylons that hook over and sit on the TOP surface of the main plane.
      const wy = deckY + 0.3;
      const wz = rearZ - 0.34;
      const span = vWidth * 0.9;
      const chord = 0.32;
      const thick = 0.07;
      const main = aerofoil(span, chord, thick, -0.16, wy, wz);
      const flap = aerofoil(span * 0.97, 0.12, 0.04, 0.08, wy + 0.1, wz + 0.11);
      registerPartGeo('spoiler', carbon, [main, flap], true);
      // Extrude a z-y profile (points in [z, y]) across a thin x thickness, centred on x0.
      const zyExtrude = (pts: Array<[number, number]>, thick: number, x0: number, mat: THREE.Material, parts: THREE.BufferGeometry[]) => {
        const sh = new THREE.Shape();
        sh.moveTo(-pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i++) sh.lineTo(-pts[i][0], pts[i][1]);
        sh.closePath();
        const ex = new THREE.ExtrudeGeometry(sh, { depth: thick, bevelEnabled: false, steps: 1, curveSegments: 1 });
        ex.rotateY(Math.PI / 2);
        ex.translate(x0 - thick * 0.5, 0, 0);
        const ng = ex.index ? ex.toNonIndexed() : ex;
        if (ng !== ex) ex.dispose();
        const seq = new Uint32Array(ng.getAttribute('position').count);
        for (let i = 0; i < seq.length; i++) seq[i] = i;
        ng.setIndex(new THREE.BufferAttribute(seq, 1));
        ng.deleteAttribute('uv');
        ng.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(ng.getAttribute('position').count * 2), 2));
        parts.push(ng);
        void mat;
      };
      // Swept end plates: slim vertical plates, deeper at the rear, angled top edge (not boxes)
      const plateGeos: THREE.BufferGeometry[] = [];
      for (const sx of [-1, 1]) {
        const px = sx * (span * 0.5 + 0.008);
        zyExtrude([
          [wz - 0.2, wy - 0.075],
          [wz + 0.15, wy - 0.115],
          [wz + 0.2, wy + 0.03],
          [wz + 0.14, wy + 0.21],
          [wz - 0.08, wy + 0.165],
          [wz - 0.21, wy + 0.05],
        ], 0.022, px, livTrimMat, plateGeos);
      }
      registerPartGeo('spoiler', livTrimMat, plateGeos, true);
      // Slim twin swan-neck blades (2.2 cm thick), flush into the deck and hooking over the
      // top of the main plane; no foot plate and nothing hanging under the wing.
      const pylonGeos: THREE.BufferGeometry[] = [];
      for (const sx of [-1, 1]) {
        const x0 = sx * vWidth * 0.25;
        const ctrl = [
          new THREE.Vector3(rearZ - 0.86, deckY - 0.06, 0),
          new THREE.Vector3(rearZ - 0.72, deckY + 0.02, 0),
          new THREE.Vector3(rearZ - 0.48, wy - 0.035, 0),
          new THREE.Vector3(wz - 0.16, wy + 0.062, 0),
          new THREE.Vector3(wz - 0.03, wy + 0.075, 0),
          new THREE.Vector3(wz + 0.04, wy + 0.052, 0),
        ];
        const curve = new THREE.CatmullRomCurve3(ctrl, false, 'catmullrom', 0.4);
        const pts = curve.getPoints(24);
        const half = 0.011;
        const outer: Array<[number, number]> = [];
        const inner: Array<[number, number]> = [];
        for (let i = 0; i < pts.length; i++) {
          const p = pts[i];
          const a = pts[Math.max(0, i - 1)];
          const b = pts[Math.min(pts.length - 1, i + 1)];
          const dz = b.x - a.x;
          const dy = b.y - a.y;
          const l = Math.hypot(dz, dy) || 1;
          const nz = -dy / l;
          const ny = dz / l;
          outer.push([p.x + nz * half, p.y + ny * half]);
          inner.push([p.x - nz * half, p.y - ny * half]);
        }
        const outline: Array<[number, number]> = [...outer];
        for (let i = inner.length - 1; i >= 0; i--) outline.push(inner[i]);
        zyExtrude(outline, 0.022, x0, carbon, pylonGeos);
      }
      registerPartGeo('spoiler', carbon, pylonGeos, true);
    } else if (body.wing === 'lip') {
      const lz = Math.min(rearZ - 0.2, destZ(rg[0], rearZ));
      registerPartGeo('spoiler', paint, [
        aerofoil(vWidth * 0.72, 0.17, 0.06, -0.14, deckY + 0.05, lz),
        boxFrame(0.028, 0.055, 0.16, vWidth * 0.36, deckY + 0.04, lz),
        boxFrame(0.028, 0.055, 0.16, -vWidth * 0.36, deckY + 0.04, lz),
      ], true);
    } else if (body.wing === 'wing') {
      const wy = deckY + 0.24;
      const wz = rearZ - 0.4;
      const span = vWidth * 0.86;
      registerPartGeo('spoiler', carbon, [
        aerofoil(span, 0.28, 0.07, -0.16, wy, wz),
        boxFrame(0.03, 0.15, 0.34, span * 0.5 + 0.01, wy + 0.012, wz, -0.1),
        boxFrame(0.03, 0.15, 0.34, -span * 0.5 - 0.01, wy + 0.012, wz, -0.1),
        // pylons rising out of the rear deck with a base foot
        // slim pylons that start inside the deck (no gap, no T foot)
        boxFrame(0.05, wy - deckY + 0.06, 0.16, vWidth * 0.27, (wy + deckY) * 0.5 - 0.04, wz + 0.02),
        boxFrame(0.05, wy - deckY + 0.06, 0.16, -vWidth * 0.27, (wy + deckY) * 0.5 - 0.04, wz + 0.02),
      ], true);
    } else if (body.wing === 'bigWing') {
      const wy = rr[1] + 0.17;
      const wz = rearZ - 0.3;
      const span = vWidth * 0.98;
      registerPartGeo('spoiler', carbon, [
        aerofoil(span, 0.34, 0.07, -0.18, wy, wz),
        boxFrame(0.034, 0.21, 0.46, span * 0.5 + 0.012, wy + 0.02, wz + 0.02, -0.1),
        boxFrame(0.034, 0.21, 0.46, -span * 0.5 - 0.012, wy + 0.02, wz + 0.02, -0.1),
        boxFrame(0.055, wy - deckY + 0.06, 0.2, vWidth * 0.29, (wy + deckY) * 0.5 - 0.04, wz + 0.03),
        boxFrame(0.055, wy - deckY + 0.06, 0.2, -vWidth * 0.29, (wy + deckY) * 0.5 - 0.04, wz + 0.03),
      ], true);
    }

    // ---------- Bonnet: detachable top panel with panel gap + engine bay underneath ----------
    {
      const z0 = frontZ + 0.32;
      const z1 = ws[0] - 0.025;
      let bonnetPass: THREE.BufferGeometry[];
      if (gt3) {
        // Flush bonnet lid that follows the smoothed shell top (no z-fighting, no gap).
        const rows = 18;
        const cols = 9;
        const pos: number[] = [];
        const uv: number[] = [];
        const ix: number[] = [];
        const thB = Math.max(0.3, (halfW - 0.02) * 0.93);
        const xMax = thB * 0.72;
        for (let i = 0; i < rows; i++) {
          const tv = i / (rows - 1);
          const z = z0 + (z1 - z0) * tv;
          for (let j = 0; j < cols; j++) {
            const tu = j / (cols - 1);
            const x = -xMax + 2 * xMax * tu;
            const crown = 0.022 * Math.max(0, 1 - Math.min(1, Math.abs(x) / thB) ** 2) ** 2;
            pos.push(x, shellTop(z) + crown + 0.009, z);
            uv.push(tu, tv);
          }
        }
        for (let i = 0; i < rows - 1; i++) {
          for (let j = 0; j < cols - 1; j++) {
            const a = i * cols + j;
            const b = a + 1;
            const c = a + cols;
            const d = c + 1;
            ix.push(a, c, b, b, c, d);
          }
        }
        const bg = new THREE.BufferGeometry();
        bg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        bg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        bg.setIndex(ix);
        bg.computeVertexNormals();
        bonnetPass = [bg];
      } else {
        bonnetPass = [buildTopPatch(shape, z0, z1, 0.04)];
      }
      registerPartGeo('bonnet', paint, bonnetPass, true);
      // Engine bay opening under the bonnet (visible when it comes off)
      const bayZ = (z0 + z1) * 0.5;
      const bayY = topAt(bayZ) - 0.07;
      addBox(darkTrim, vWidth * 0.68, 0.03, z1 - z0 - 0.1, 0, bayY, bayZ);
      if (body.scoop) {
        const hoodZ = (frontZ + ws[0]) * 0.5;
        const hoodY = topAt(hoodZ + 0.1);
        registerPartGeo('bonnet', carbon, [
          boxFrame(vWidth * 0.3, 0.075, 0.56, 0, hoodY + 0.04, hoodZ + 0.1, -0.045),
          boxFrame(vWidth * 0.25, 0.04, 0.07, 0, hoodY + 0.082, hoodZ - 0.13),
        ], false);
      }
    }

    // ---------- Details: sills, real shut-line grooves, handles, fuel flap, vents, wipers ----------
    {
      // side skirts between the arches
      const zA = L.wheelZFront + L.archR;
      const zB = L.wheelZRear - L.archR;
      const sillLen = Math.max(0.2, zB - zA);
      void sillLen;
      const beltY = ws[1];
      const sideYAt = (y: number): number =>
        (halfW - 0.02) * (1 - body.taperAmount * clamp((y - body.taperStart) / Math.max(0.01, body.taperTop - body.taperStart), 0, 1) ** 2);
      // door seams: thin dark grooves on the body surface behind the front arch and before the rear arch
      const seamFront = L.wheelZFront + L.archR + 0.06;
      const seamRear = L.wheelZRear - L.archR - 0.05;
      for (const sx of [-1, 1]) {
        for (const zdd of [seamFront, seamRear]) {
          for (let k = 0; k < 5; k++) {
            const y0 = 0.29 + ((beltY - 0.035) - 0.29) * (k / 5);
            const y1 = 0.29 + ((beltY - 0.035) - 0.29) * ((k + 1) / 5);
            addTube(darkTrim, [sx * (sideYAt(y0) + 0.004), y0, zdd], [sx * (sideYAt(y1) + 0.004), y1, zdd], 0.0055, 5);
          }
        }
        // sill line along the bottom of the doors
        addTube(darkTrim, [sx * (sideYAt(0.3) + 0.004), 0.3, seamFront], [sx * (sideYAt(0.3) + 0.004), 0.3, seamRear], 0.006, 5);
        // door handle set flush into the surface (GT3 cars have no handle or fuel flap)
        const hz = body.cabin.side.z + 0.06;
        const hy = beltY - 0.155;
        if (!gt3) {
          addBox(darkTrim, 0.012, 0.04, 0.15, sx * (sideYAt(hy) + 0.004), hy, hz);
          addBox(chromeMat, 0.008, 0.022, 0.115, sx * (sideYAt(hy) + 0.009), hy, hz);
        }
      }
      // bonnet shut lines on the top surface (road cars; the GT3 bonnet lid edge is smooth)
      const z0b = frontZ + 0.32;
      const z1b = ws[0] - 0.025;
      if (!gt3) {
      addTube(darkTrim, [-vWidth * 0.33, topAt(z0b) + 0.016, z0b], [vWidth * 0.33, topAt(z0b) + 0.016, z0b], 0.006, 5);
      addTube(darkTrim, [-vWidth * 0.4, topAt(z1b) + 0.016, z1b], [vWidth * 0.4, topAt(z1b) + 0.016, z1b], 0.006, 5);
      for (const sx of [-1, 1]) {
        addTube(darkTrim, [sx * vWidth * 0.33, topAt(z0b) + 0.016, z0b], [sx * vWidth * 0.4, topAt(z1b) + 0.016, z1b], 0.005, 5);
      }
      }
      // boot / hatch shut line around the rear deck
      const bz = rg[0] + 0.1;
      addTube(darkTrim, [-vWidth * 0.34, topAt(bz) + 0.014, bz], [vWidth * 0.34, topAt(bz) + 0.014, bz], 0.006, 5);
      for (const sx of [-1, 1]) {
        addTube(darkTrim, [sx * vWidth * 0.34, topAt(bz) + 0.014, bz], [sx * vWidth * 0.33, topAt(rearZ - 0.16) + 0.012, rearZ - 0.16], 0.005, 5);
      }
      // fuel flap on the right rear quarter (road cars only)
      if (!gt3) {
        const fz = Math.max(L.wheelZRear + 0.36, rg[0] + 0.42);
        const fy = beltY - 0.17;
        addCyl(darkTrim, 0.072, 0.012, halfW - 0.022, fy, fz, 'x', 20);
        addCyl(paint, 0.062, 0.016, halfW - 0.018, fy, fz, 'x', 20);
        addBox(darkTrim, 0.012, 0.012, 0.05, halfW - 0.011, fy - 0.04, fz, 0, 0, 0.3);
      }
      // bonnet vents near the cowl on front-engine road cars
      if (!gt3 && ws[0] > -0.45) {
        const vz = ws[0] - 0.34;
        for (const sx of [-1, 1]) {
          addBox(darkTrim, 0.22, 0.018, 0.055, sx * vWidth * 0.24, topAt(vz) + 0.012, vz, 0.08);
          addBox(darkTrim, 0.2, 0.014, 0.045, sx * vWidth * 0.24, topAt(vz + 0.1) + 0.012, vz + 0.1, 0.08);
        }
      }
      // roll hoop visible through the glass on the road cars (GT3 racers have the full cage instead)
      if (!gt3 && (body.wing === 'wing' || body.wing === 'bigWing')) {
        const hz = rr[0] - 0.3;
        const topHoop = rr[1] - 0.07;
        for (const sx of [-1, 1]) {
          addTube(darkTrim, [sx * 0.34, 0.42, hz + 0.1], [sx * 0.29, topHoop, hz], 0.028, 8);
        }
        addTube(darkTrim, [-0.29, topHoop - 0.02, hz], [0.29, topHoop - 0.02, hz], 0.028, 8);
        addTube(darkTrim, [-0.34, 0.82, hz + 0.12], [0.34, 0.82, hz + 0.12], 0.022, 8);
      }
      // wipers parked at the base of the windscreen, lying flat on the glass
      for (const sgn of [-0.5, 0.2]) {
        const x0 = sgn * vWidth * 0.36;
        const x1 = x0 + 0.46;
        const za = ws[0] + 0.07;
        const zb = ws[0] + 0.24;
        addTube(darkTrim, [x0, topAt(za) + 0.014, za], [x1, topAt(zb) + 0.014, zb], 0.007, 6);
        const ang = Math.atan2(topAt(zb) - topAt(za), zb - za);
        addBox(darkTrim, 0.36, 0.009, 0.014, (x0 + x1) * 0.5, (topAt(za) + topAt(zb)) * 0.5 + 0.02, (za + zb) * 0.5, ang);
      }
    }

    // ---------- GT3 aero package + livery ----------
    if (gt3) {
      const liv = gt3.livery;
      const wHalf = vWidth * 0.5;
      const th = Math.max(0.3, (wHalf - 0.02) * 0.93);
      // Shell top surface: smoothed roofline + the shell's crowned top section.
      const crownAt = (x: number): number => 0.022 * Math.max(0, 1 - Math.min(1, Math.abs(x) / th) ** 2) ** 2;
      const topY = (x: number, z: number): number => shellTop(z) + crownAt(x) + 0.008;

      // ---- Front splitter with end fences and lip ----
      addBox(carbon, vWidth * 0.93, 0.022, 0.62, 0, 0.17, frontZ + 0.19);
      addBox(carbon, vWidth * 0.93, 0.075, 0.022, 0, 0.145, frontZ - 0.115);
      for (const sx of [-1, 1]) {
        addBox(carbon, 0.022, 0.155, 0.3, sx * wHalf * 0.92, 0.2, frontZ - 0.02);
      }
      // painted bumper strip kept as the detachable front bumper part
      registerPartGeo('frontBumper', paint, [boxFrame(vWidth * 0.6, 0.05, 0.03, 0, 0.3, frontZ + 0.05)], false);

      // ---- Wide low grille with mesh, splitter lip and canards ----
      const grilleY = 0.41;
      if (gt3.grille === 'split') {
        for (const sx of [-1, 1]) {
          addBox(darkTrim, 0.3, 0.17, 0.03, sx * 0.27, grilleY, frontZ + 0.025);
          addGeo(meshMat, new THREE.PlaneGeometry(0.28, 0.15).rotateY(Math.PI).translate(sx * 0.27, grilleY, frontZ + 0.006));
          addBox(carbon, 0.29, 0.022, 0.04, sx * 0.27, grilleY + 0.075, frontZ + 0.01);
        }
      } else {
        addBox(darkTrim, vWidth * 0.74, 0.17, 0.03, 0, grilleY, frontZ + 0.025);
        addGeo(meshMat, new THREE.PlaneGeometry(vWidth * 0.7, 0.15).rotateY(Math.PI).translate(0, grilleY, frontZ + 0.006));
        addBox(carbon, vWidth * 0.76, 0.024, 0.045, 0, grilleY + 0.075, frontZ + 0.008);
        if (gt3.grille === 'star') {
          // Big three-pointed star panel inside the grille
          const starZ = frontZ - 0.002;
          const ring = new THREE.TorusGeometry(0.15, 0.016, 8, 28);
          ring.translate(0, grilleY, starZ);
          D.push(ring);
          addGeo(chromeMat, ring);
          for (let k = 0; k < 3; k++) {
            const spoke = new THREE.BoxGeometry(0.032, 0.16, 0.012);
            spoke.translate(0, 0.07, 0);
            spoke.rotateZ((k / 3) * Math.PI * 2);
            spoke.translate(0, grilleY, starZ - 0.004);
            addGeo(chromeMat, spoke);
            D.push(spoke);
          }
        }
      }
      // splitter lip under the grille
      addBox(carbon, vWidth * 0.8, 0.024, 0.06, 0, 0.3, frontZ + 0.01);
      // dive planes / canards on both bumper corners
      for (const sx of [-1, 1]) {
        addBox(carbon, 0.15, 0.014, 0.13, sx * wHalf * 0.86, 0.33, frontZ + 0.17, 0, sx * 0.28, sx * 0.12);
        addBox(carbon, 0.13, 0.014, 0.11, sx * wHalf * 0.85, 0.43, frontZ + 0.21, 0, sx * 0.28, sx * 0.12);
      }

      // ---- Vented bonnet: louvres and quick-release pins ----
      const louvZ0 = ws[0] - 0.1;
      for (let k = 0; k < gt3.louvres; k++) {
        const z = louvZ0 - k * 0.058;
        const slope = Math.atan((shellTop(z + 0.08) - shellTop(z - 0.08)) / 0.16);
        addBox(darkTrim, vWidth * 0.4, 0.014, 0.034, 0, topY(vWidth * 0.2, z) + 0.004, z, -slope, 0, 0);
        addBox(carbon, vWidth * 0.42, 0.008, 0.022, 0, topY(vWidth * 0.2, z) + 0.013, z + 0.024, -slope, 0, 0);
      }
      for (const sx of [-1, 1]) {
        for (const pz of [frontZ + 0.5, ws[0] - 0.22, rg[0] + 0.32]) {
          const px = sx * vWidth * 0.33;
          const py = topY(px, pz);
          addCyl(chromeMat, 0.016, 0.018, px, py, pz, 'y', 10);
          addCyl(darkTrim, 0.008, 0.022, px, py + 0.008, pz, 'y', 8);
        }
      }

      // ---- Extended side skirts with end fins ----
      const skA = L.wheelZFront + L.archR + 0.02;
      const skB = L.wheelZRear - L.archR - 0.02;
      const skLen = Math.max(0.2, skB - skA);
      for (const sx of [-1, 1]) {
        addBox(carbon, 0.075, 0.035, skLen, sx * wHalf * 0.945, 0.14, (skA + skB) * 0.5);
        addBox(carbon, 0.025, 0.1, 0.1, sx * wHalf * 0.97, 0.185, skA + 0.04);
        addBox(carbon, 0.025, 0.1, 0.1, sx * wHalf * 0.97, 0.185, skB - 0.04);
      }

      // ---- Roof scoop ----
      if (gt3.roofScoop) {
        const span = rr[0] - rf[0];
        const roofMidZ = rf[0] + span * 0.36;
        const scoopLen = Math.min(0.32, span * 0.62);
        const baseY = shellTop(roofMidZ) + crownAt(0);
        const sl = Math.atan((shellTop(roofMidZ + 0.12) - shellTop(roofMidZ - 0.12)) / 0.24);
        addBox(darkTrim, 0.24, 0.075, scoopLen, 0, baseY + 0.02, roofMidZ, -sl, 0, 0);
        addBox(paint, 0.27, 0.04, scoopLen * 0.7, 0, baseY + 0.03, roofMidZ + 0.05, -sl, 0, 0);
        addBox(carbon, 0.19, 0.05, 0.025, 0, baseY + 0.052, roofMidZ - scoopLen * 0.5 + 0.02, -sl, 0, 0);
      }

      // ---- Rear diffuser with vertical strakes ----
      addBox(carbon, vWidth * 0.72, 0.022, 0.76, 0, 0.16, rearZ - 0.4, 0.12, 0, 0);
      for (let k = -3; k <= 3; k++) {
        addBox(carbon, 0.016, 0.125, 0.7, k * vWidth * 0.095, 0.13, rearZ - 0.38, 0.12, 0, 0);
      }
      for (const sx of [-1, 1]) {
        addBox(carbon, 0.022, 0.16, 0.72, sx * wHalf * 0.36, 0.14, rearZ - 0.38, 0.12, 0, 0);
      }
      // rain light: vertical red LED strip in the tail centre
      addBox(darkTrim, 0.07, 0.18, 0.03, 0, 0.62, rearZ - 0.004);
      addBox(rainLightMat, 0.036, 0.13, 0.022, 0, 0.62, rearZ + 0.006);

      // ---- Tow straps front and rear ----
      addBox(livAccentMat, 0.05, 0.11, 0.02, vWidth * 0.26, 0.25, frontZ + 0.01, -0.35, 0, 0);
      addBox(livAccentMat, 0.05, 0.11, 0.02, -vWidth * 0.26, 0.29, rearZ - 0.02, 0.35, 0, 0);

      // ---- Livery: number panels on the doors, bonnet and roof, roof/nose stripes ----
      const doorPlane = (sx: number): void => {
        const g = new THREE.PlaneGeometry(0.74, 0.46);
        g.rotateY(sx * Math.PI * 0.5);
        const x = sx * (wHalf - 0.016);
        g.translate(x, 0.56 - cog, gt3.doorNumberZ);
        const m = new THREE.Mesh(g, numberMat);
        m.receiveShadow = true;
        this.bodyGroup.add(m);
        D.push(g);
      };
      doorPlane(1);
      doorPlane(-1);

      const topPatchDecal = (mat: THREE.Material, z0: number, z1: number, xc: number, xHalf2: number, forNumber: boolean): void => {
        const rows = 7;
        const cols = 5;
        const pos: number[] = [];
        const uv: number[] = [];
        const ix: number[] = [];
        for (let i = 0; i < rows; i++) {
          const tv = i / (rows - 1);
          const z = z0 + (z1 - z0) * tv;
          for (let j = 0; j < cols; j++) {
            const tu = j / (cols - 1);
            const x = xc - xHalf2 + xHalf2 * 2 * tu;
            pos.push(x, topY(x, z) - cog, z);
            uv.push(tu, forNumber ? 1 - tv : tv);
          }
        }
        for (let i = 0; i < rows - 1; i++) {
          for (let j = 0; j < cols - 1; j++) {
            const a = i * cols + j;
            const b = a + 1;
            const c = a + cols;
            const d = c + 1;
            ix.push(a, c, b, b, c, d);
          }
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        g.setIndex(ix);
        g.computeVertexNormals();
        const m = new THREE.Mesh(g, mat);
        m.receiveShadow = true;
        this.bodyGroup.add(m);
        D.push(g);
      };
      // bonnet number panel
      topPatchDecal(numberMat, Math.max(frontZ + 0.36, gt3.bonnetNumberZ - 0.3), Math.min(ws[0] - 0.06, gt3.bonnetNumberZ + 0.3), 0, 0.32, true);
      // roof number panel (roofs without a scoop have room for it; scoop cars use the rear deck)
      if (!gt3.roofScoop && rr[0] - rf[0] > 0.34) {
        const roofNumZ = rf[0] + (rr[0] - rf[0]) * 0.55;
        topPatchDecal(numberMat, roofNumZ - 0.19, roofNumZ + 0.19, 0, 0.24, true);
      }
      // rear deck number panel (readable in the chase camera)
      const rearNumZ0 = rg[0] + 0.07;
      const rearNumZ1 = Math.min(rearZ - 0.3, rearNumZ0 + 0.7);
      if (rearNumZ1 - rearNumZ0 > 0.22) {
        topPatchDecal(numberMat, rearNumZ0, rearNumZ1, 0, 0.36, true);
      }
      // twin accent stripes over the roof and nose
      for (const sx of [-1, 1]) {
        const xc = sx * 0.15;
        topPatchDecal(livAccentMat, rf[0] + 0.02, rr[0] - 0.02, xc, 0.065, false);
        topPatchDecal(livAccentMat, Math.max(frontZ + 0.3, gt3.bonnetNumberZ - 1.05), ws[0] - 0.05, xc, 0.065, false);
      }
      // coloured side blade along the lower doors between the arches
      for (const sx of [-1, 1]) {
        const g = new THREE.PlaneGeometry(skLen, 0.08);
        g.rotateY(sx * Math.PI * 0.5);
        g.translate(sx * (wHalf - 0.014), 0.3 - cog, (skA + skB) * 0.5);
        const m = new THREE.Mesh(g, livTrimMat);
        m.receiveShadow = true;
        this.bodyGroup.add(m);
        D.push(g);
      }
      // mirror cap colour comes from livTrimMat below
      void liv;
    }

    // ---------- Mirrors (proper housing, stalk, reflective glass; detachable) ----------
    {
      // Door mirrors sit 1.30 m ahead of the driver's eye (front fender / cowl line) so both
      // housings are inside the 74 deg cockpit view even from the left-hand driver's eye.
      const mz = body.cockpit.eye[2] - 1.30;
      const my = ws[1] + 0.075;
      for (const sx of [-1, 1] as const) {
        const id: PartId = sx < 0 ? 'mirrorL' : 'mirrorR';
        const hx = sx * (sideXAt(my) + 0.105);
        const housing = new THREE.SphereGeometry(0.09, 14, 10);
        housing.scale(1.0, 0.56, 1.2);
        housing.translate(hx, my, mz);
        const stalk = gt3
          ? boxFrame(0.14, 0.022, 0.035, sx * (sideXAt(my) + 0.03), my - 0.015, mz - 0.015)
          : boxFrame(0.13, 0.03, 0.055, sx * (sideXAt(my) + 0.025), my - 0.01, mz - 0.01);
        const glassP = boxFrame(0.006, 0.08, 0.125, hx - sx * 0.006, my, mz + 0.095);
        registerPartGeo(id, livTrimMat, [housing, stalk], false);
        registerPartGeo(id, mirrorGlass, [glassP], false);
        // small indicator strip on the housing
        registerPartGeo(id, darkTrim, [boxFrame(0.02, 0.012, 0.11, hx + sx * 0.082, my - 0.01, mz + 0.02)], false);
      }
    }

    // ---------- GT3 cockpit interior (built around the driver eye; static + dynamic parts) ----------
    {
      const ck = body.cockpit;
      const eyeX = ck.eye[0];
      const eyeY = ck.eye[1];
      const eyeZ = ck.eye[2];
      const beltY = ws[1];
      const floorY = 0.3;
      const roofYAt = (z: number): number => {
        if (z <= rf[0]) {
          const t = clamp((z - ws[0]) / Math.max(0.01, rf[0] - ws[0]), 0, 1);
          return ws[1] + (rf[1] - ws[1]) * t;
        }
        if (z <= rr[0]) {
          const t = (z - rf[0]) / Math.max(0.01, rr[0] - rf[0]);
          return rf[1] + (rr[1] - rf[1]) * t;
        }
        const t = clamp((z - rr[0]) / Math.max(0.01, rg[0] - rr[0]), 0, 1);
        return rr[1] + (rg[1] - rr[1]) * t;
      };
      const windscreenYAt = (z: number): number => {
        const t = clamp((z - ws[0]) / Math.max(0.01, rf[0] - ws[0]), 0, 1);
        return ws[1] + (rf[1] - ws[1]) * t;
      };
      const cabinHalfAt = (y: number): number => Math.max(0.5, sideXAt(y) - 0.06);
      const roofHalfIn = Math.max(0.5, L.roofHalf - 0.07);
      const dashBackZ = eyeZ - 0.6;
      const dashFrontZ = Math.max(ws[0] + 0.02, dashBackZ - 0.28);
      const podFrontZ = Math.max(ws[0] + 0.06, dashBackZ - 0.06);
      // Cluster centre: above the steering wheel rim line, below the sloping windscreen.
      const dispY = Math.min(ws[1], windscreenYAt(podFrontZ) - 0.098);
      this.cupDispY = dispY;
      const dashTop = dispY - 0.005;
      const dashHalf = Math.max(0.62, L.beltHalf - 0.05);
      const bulkheadZ = Math.min(rg[0] - 0.1, eyeZ + 0.86);
      const hoopZ = eyeZ + 0.36;
      const backZ = eyeZ + 0.17;
      const wheelY = eyeY - 0.365;
      const wheelZ = Math.max(dashBackZ + 0.15, eyeZ - 0.38);
      const faceZ = dashBackZ + 0.034;
      const faceZ2 = dashBackZ + 0.028;

      const dashColor = ck.dash ?? 0x14161a;
      const cageColor = ck.cage ?? 0xb9bfc7;
      const seatColor = ck.seat ?? 0x16181c;
      const accentCk = ck.accent ?? (gt3 ? gt3.livery.accent : cfg.visuals.accent);
      const accentCss = '#' + accentCk.toString(16).padStart(6, '0');
      const displayKind = ck.display ?? 'digital';
      const wheelKind = ck.wheel ?? 'flat';
      const lowDash = ck.lowDash ?? false;
      this.cupDisplay = displayKind;
      this.cupRedline = cfg.engine.redlineRpm;
      this.cupScale = Math.ceil((cfg.engine.redlineRpm + 200) / 1000) * 1000;
      this.cupAccent = accentCss;
      const scaleMax = this.cupScale;

      const dashMat = new THREE.MeshStandardMaterial({ color: dashColor, roughness: 0.78, metalness: 0.08 });
      const dashSoftMat = new THREE.MeshStandardMaterial({ color: 0x1b1d21, roughness: 0.96 });
      const cageMat = new THREE.MeshStandardMaterial({ color: cageColor, metalness: 0.25, roughness: 0.58 });
      const padMat = new THREE.MeshStandardMaterial({ color: 0x1f2126, roughness: 0.98 });
      const seatShellMat = new THREE.MeshStandardMaterial({ color: seatColor, metalness: 0.3, roughness: 0.45 });
      const seatPadMat = new THREE.MeshStandardMaterial({ color: 0x101114, roughness: 0.95 });
      const accentCkMat = new THREE.MeshStandardMaterial({ color: accentCk, metalness: 0.4, roughness: 0.42 });
      const beltMat = new THREE.MeshStandardMaterial({ color: accentCk, roughness: 0.78 });
      const aluMat = new THREE.MeshStandardMaterial({ color: 0xaeb4ba, metalness: 0.85, roughness: 0.32 });
      const redBottleMat = new THREE.MeshStandardMaterial({ color: 0xb51b12, roughness: 0.4, metalness: 0.25 });
      const wheelRimMat = new THREE.MeshStandardMaterial({ color: 0x111216, roughness: 0.9 });
      const btnMat = new THREE.MeshStandardMaterial({ color: 0x8d949c, metalness: 0.15, roughness: 0.7 });
      const mirrorMat = new THREE.MeshStandardMaterial({ color: 0x0e141b, metalness: 0.0, roughness: 0.55 });
      D.push(dashMat, dashSoftMat, cageMat, padMat, seatShellMat, seatPadMat, accentCkMat, beltMat, aluMat, redBottleMat, wheelRimMat, btnMat, mirrorMat);

      const addPlate = (
        mat: THREE.Material,
        w: number,
        h: number,
        x: number,
        yGround: number,
        z: number,
        rx = 0,
        ry = 0,
        rz = 0,
        parent: THREE.Object3D = this.bodyGroup,
      ): THREE.Mesh => {
        const g = new THREE.PlaneGeometry(w, h);
        if (rx) g.rotateX(rx);
        if (ry) g.rotateY(ry);
        if (rz) g.rotateZ(rz);
        const m = new THREE.Mesh(g, mat);
        m.position.set(x, yGround - cog, z);
        parent.add(m);
        D.push(g);
        return m;
      };
      const makeCanvas = (w: number, h: number): HTMLCanvasElement => {
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        return c;
      };
      const makeTex = (c: HTMLCanvasElement): THREE.CanvasTexture => {
        const t = new THREE.CanvasTexture(c);
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = 8;
        return t;
      };
      const FONT = '"Barlow Semi Condensed", Arial, sans-serif';

      // ---- floor, front firewall, centre tunnel ----
      const floorLen = Math.max(0.9, rg[0] - ws[0] - 0.3);
      addBox(interiorMat, 2 * (L.beltHalf - 0.06), 0.03, floorLen, 0, floorY, (ws[0] + rg[0]) * 0.5 + 0.2);
      addBox(darkTrim, 2 * dashHalf, dashTop - floorY, 0.03, 0, (dashTop + floorY) * 0.5, dashFrontZ - 0.03);
      const tunTop = floorY + (lowDash ? 0.34 : 0.26);
      addBox(dashMat, lowDash ? 0.26 : 0.22, tunTop - floorY, bulkheadZ - dashFrontZ, 0, (tunTop + floorY) * 0.5, (dashFrontZ + bulkheadZ) * 0.5);
      addBox(carbon, (lowDash ? 0.26 : 0.22) - 0.02, 0.014, bulkheadZ - dashFrontZ - 0.04, 0, tunTop + 0.007, (dashFrontZ + bulkheadZ) * 0.5 - 0.02);

      // ---- dashboard (full-width on front-engine cars, low dash on mid-engine cars) ----
      const ckFirst = this.bodyGroup.children.length;
      const dashMidZ = (dashFrontZ + dashBackZ) * 0.5;
      const dashDepth = dashBackZ - dashFrontZ;
      addBox(dashMat, 2 * dashHalf, 0.15, dashDepth, 0, dashTop - 0.02 - 0.075, dashMidZ);
      addBox(dashSoftMat, 2 * dashHalf, 0.022, dashDepth + 0.06, 0, dashTop - 0.011, dashMidZ + 0.015);
      for (const sx of [-1, 1]) addBox(interiorMat, 0.03, dashTop - floorY, dashDepth, sx * (dashHalf - 0.015), (dashTop + floorY) * 0.5, dashMidZ);
      // slim dash accent strip: subdued livery tone on GT3 cars so it does not dominate the dash
      const bandMat = gt3
        ? sharedMat('dashBand:' + cfg.visuals.accent, () => {
            const c = new THREE.Color(cfg.visuals.accent).multiplyScalar(0.5);
            return new THREE.MeshStandardMaterial({ color: c, metalness: 0.15, roughness: 0.66, side: THREE.DoubleSide });
          })
        : livTrimMat;
      addBox(bandMat, 2 * dashHalf - 0.24, 0.007, 0.012, 0, dashTop - 0.052, dashBackZ + 0.008);
      addBox(dashMat, 0.62, Math.max(0.1, dashTop - 0.15 - (floorY + 0.22)), 0.04, eyeX + 0.02, (dashTop - 0.15 + floorY + 0.22) * 0.5, dashBackZ - 0.07);
      // passenger footrest plate and fire extinguisher bottle within reach
      addBox(darkTrim, 0.36, 0.02, 0.46, 0.44, floorY + 0.34, dashFrontZ + 0.34, 0.6);
      addCyl(redBottleMat, 0.048, 0.3, 0.44, floorY + 0.085, eyeZ - 0.2, 'z', 16);
      addCyl(aluMat, 0.022, 0.05, 0.44, floorY + 0.085, eyeZ - 0.37, 'z', 12);
      addBox(darkTrim, 0.12, 0.022, 0.06, 0.44, floorY + 0.085, eyeZ - 0.41);
      addTube(darkTrim, [0.44, floorY + 0.085, eyeZ - 0.44], [0.36, floorY + 0.2, eyeZ - 0.56], 0.012, 6);

      // ---- instrument binnacle pod ----
      // Analogue dials sit at the front face of the pod, clear of the dash top pad edge and of
      // the pod lower lip, so the full sweep, the lowest number and the label stay visible from
      // the driver eye. Digital clusters keep their original recessed layout.
      const podW = displayKind === 'analogue' ? 0.50 : 0.4;
      const podTop = displayKind === 'analogue' ? dispY + 0.112 : dispY + 0.07;
      const podBot = displayKind === 'analogue' ? dispY - 0.082 : dispY - 0.084;
      const podH = podTop - podBot;
      const dialZ = displayKind === 'analogue' ? dashBackZ + 0.082 : faceZ;
      const podFrontEdge = dialZ - 0.004;
      const podBackEdge = faceZ - 0.12;
      const podDepth = Math.max(0.12, podFrontEdge - podBackEdge);
      const podMidZ = (podFrontEdge + podBackEdge) * 0.5;
      addBox(darkTrim, podW, podH, 0.02, eyeX, (podTop + podBot) * 0.5, dashBackZ - 0.038);
      addBox(dashSoftMat, podW + 0.02, 0.022, Math.max(0.1, podFrontEdge - podFrontZ), eyeX, podTop, (podFrontZ + podFrontEdge) * 0.5);
      for (const sx of [-1, 1]) addBox(dashSoftMat, 0.024, podH, podDepth, eyeX + sx * (podW * 0.5 + 0.004), dispY - 0.003, podMidZ);
      addBox(dashMat, podW + 0.02, 0.018, podDepth, eyeX, podBot, podMidZ);

      // instrument faces: twin analogue dials or one digital race display
      this.gaugePivots = [];
      if (displayKind === 'analogue') {
        const makeDialFace = (kind: 'tach' | 'speed'): THREE.MeshBasicMaterial => {
          const c = makeCanvas(512, 512);
          const x = c.getContext('2d')!;
          x.fillStyle = '#070b11';
          x.beginPath();
          x.arc(256, 256, 254, 0, Math.PI * 2);
          x.fill();
          x.strokeStyle = '#2b333e';
          x.lineWidth = 10;
          x.beginPath();
          x.arc(256, 256, 240, 0, Math.PI * 2);
          x.stroke();
          const max = kind === 'tach' ? scaleMax : 320;
          const major = kind === 'tach' ? 1000 : 80;
          const minor = kind === 'tach' ? 250 : 20;
          const total = Math.round(max / minor);
          const redFrac = kind === 'tach' ? cfg.engine.redlineRpm / max : 1;
          // Launch rev band (60-75 % of redline) marked on the tach face in the same style
          if (kind === 'tach') {
            const red = cfg.engine.redlineRpm;
            const a0 = Math.PI * 0.75 + Math.PI * 1.5 * ((red * 0.6) / max);
            const a1 = Math.PI * 0.75 + Math.PI * 1.5 * ((red * 0.75) / max);
            x.strokeStyle = 'rgba(61, 255, 122, 0.45)';
            x.lineWidth = 16;
            x.beginPath();
            x.arc(256, 256, 178, a0, a1);
            x.stroke();
            x.strokeStyle = '#4dff8a';
            x.lineWidth = 5;
            for (const a of [a0, a1]) {
              x.beginPath();
              x.moveTo(256 + Math.cos(a) * 166, 256 + Math.sin(a) * 166);
              x.lineTo(256 + Math.cos(a) * 190, 256 + Math.sin(a) * 190);
              x.stroke();
            }
          }
          x.textAlign = 'center';
          x.textBaseline = 'middle';
          for (let i = 0; i <= total; i++) {
            const v = i * minor;
            const f = v / max;
            const a = Math.PI * 0.75 + Math.PI * 1.5 * f;
            const isMajor = Math.abs(v / major - Math.round(v / major)) < 1e-6;
            const isRed = kind === 'tach' && f >= redFrac - 1e-6;
            x.strokeStyle = isRed ? '#ff4136' : isMajor ? '#eef3f8' : '#8b98a6';
            x.lineWidth = isMajor ? 12 : 5;
            const r0 = isMajor ? 190 : 212;
            x.beginPath();
            x.moveTo(256 + Math.cos(a) * r0, 256 + Math.sin(a) * r0);
            x.lineTo(256 + Math.cos(a) * 236, 256 + Math.sin(a) * 236);
            x.stroke();
            if (isMajor) {
              x.fillStyle = isRed ? '#ff5a4d' : '#f1f6fa';
              x.font = `700 ${kind === 'tach' ? 64 : 58}px ${FONT}`;
              // The speed needle rests exactly on the 0 tick at idle, so the 0 label sits just
              // beside the tick (still on the face, clear of the needle and the rim).
              const la = kind === 'speed' && v === 0 ? a + 0.24 : a;
              x.fillText(String(Math.round(v / (kind === 'tach' ? 1000 : 1))), 256 + Math.cos(la) * 124, 256 + Math.sin(la) * 124);
            }
          }
          x.fillStyle = '#c3ced9';
          x.font = `700 36px ${FONT}`;
          x.fillText(kind === 'tach' ? 'RPM x1000' : 'KM/H', 256, 300);
          x.fillStyle = '#ff5a4d';
          x.font = `700 28px ${FONT}`;
          x.fillText(kind === 'tach' ? `REDLINE ${cfg.engine.redlineRpm}` : 'RACE', 256, 338);
          if (kind === 'tach') {
            x.fillStyle = '#5dff93';
            x.font = `700 22px ${FONT}`;
            x.fillText('LAUNCH 60-75%', 256, 398);
          }
          const t = makeTex(c);
          D.push(t);
          return new THREE.MeshBasicMaterial({ map: t, toneMapped: false });
        };
        const dials: Array<{ kind: 'tach' | 'speed'; x: number; y: number; r: number; source: 'rpm' | 'speed' }> = [
          { kind: 'tach', x: eyeX - 0.092, y: dispY + 0.020, r: 0.068, source: 'rpm' },
          { kind: 'speed', x: eyeX + 0.094, y: dispY + 0.016, r: 0.055, source: 'speed' },
        ];
        for (const d of dials) {
          const back = new THREE.CylinderGeometry(d.r + 0.004, d.r + 0.004, 0.014, 32);
          back.rotateX(Math.PI / 2);
          D.push(back);
          const bm = new THREE.Mesh(back, dialMat);
          bm.position.set(d.x, d.y - cog, dialZ);
          this.bodyGroup.add(bm);
          const faceMat = makeDialFace(d.kind);
          const fg = new THREE.CircleGeometry(d.r, 40);
          D.push(fg);
          const fm = new THREE.Mesh(fg, faceMat);
          fm.position.set(d.x, d.y - cog, dialZ + 0.0082);
          this.bodyGroup.add(fm);
          const rg = new THREE.TorusGeometry(d.r + 0.004, 0.0045, 8, 40);
          D.push(rg);
          const rm = new THREE.Mesh(rg, chromeMat);
          rm.position.set(d.x, d.y - cog, dialZ + 0.009);
          this.bodyGroup.add(rm);
          const nl = d.r - 0.014;
          const ng = new THREE.BoxGeometry(0.0065, nl, 0.004);
          ng.translate(0, nl * 0.5 - 0.008, 0);
          D.push(ng);
          const pivot = new THREE.Group();
          pivot.position.set(d.x, d.y - cog, dialZ + 0.0125);
          pivot.rotation.z = 2.356;
          const nm = new THREE.Mesh(ng, needleMat);
          pivot.add(nm);
          this.bodyGroup.add(pivot);
          this.gaugePivots.push({ pivot, scale: d.kind === 'tach' ? scaleMax : 320, source: d.source });
          if (d.kind === 'tach') this.tachNeedle = pivot;
          else this.speedNeedle = pivot;
        }
        // analogue gear window between the dials
        const gc = makeCanvas(128, 96);
        this.gearCtx = gc.getContext('2d');
        this.gearTex = makeTex(gc);
        D.push(this.gearTex);
        const gm = new THREE.MeshBasicMaterial({ map: this.gearTex, toneMapped: false });
        addPlate(gm, 0.042, 0.032, eyeX + 0.006, dispY + 0.020, dialZ + 0.008);
      } else {
        const dc = makeCanvas(512, 256);
        this.digitalCtx = dc.getContext('2d');
        this.digitalTex = makeTex(dc);
        D.push(this.digitalTex);
        const dm = new THREE.MeshBasicMaterial({ map: this.digitalTex, toneMapped: false });
        addPlate(dm, 0.23, 0.115, eyeX, dispY + 0.006, faceZ);
        addBox(darkTrim, 0.252, 0.012, 0.022, eyeX, dispY + 0.069, faceZ - 0.008);
        addBox(darkTrim, 0.252, 0.012, 0.022, eyeX, dispY - 0.057, faceZ - 0.008);
        for (const sx of [-1, 1]) addBox(darkTrim, 0.012, 0.136, 0.022, eyeX + sx * 0.12, dispY + 0.006, faceZ - 0.008);
      }

      // shift light strip (LED canvas) along the bottom lip of the pod
      {
        const sc = makeCanvas(512, 48);
        this.shiftCtx = sc.getContext('2d');
        this.shiftTex = makeTex(sc);
        D.push(this.shiftTex);
        const sm = new THREE.MeshBasicMaterial({ map: this.shiftTex, toneMapped: false });
        addPlate(sm, 0.3, 0.028, eyeX, dispY - 0.092, dialZ - 0.02);
      }

      // ---- centre stack: telltales, switch panel, data screen, vents ----
      {
        const tc = makeCanvas(1024, 176);
        this.tellCtx = tc.getContext('2d');
        this.tellTex = makeTex(tc);
        D.push(this.tellTex);
        const tm = new THREE.MeshBasicMaterial({ map: this.tellTex, toneMapped: false });
        addPlate(tm, 0.34, 0.058, 0.1, dispY + 0.005, faceZ2 + 0.004);
        addBox(darkTrim, 0.356, 0.07, 0.016, 0.1, dispY + 0.005, faceZ2 - 0.008);
      }
      {
        const swc = makeCanvas(768, 160);
        const x = swc.getContext('2d')!;
        x.fillStyle = '#0b0f14';
        x.fillRect(0, 0, 768, 160);
        x.strokeStyle = '#2a323d';
        x.lineWidth = 4;
        x.strokeRect(2, 2, 764, 156);
        x.textAlign = 'center';
        x.textBaseline = 'middle';
        x.font = `700 56px ${FONT}`;
        const labels = ['IGN', 'LIGHTS', 'PIT', 'TC'];
        labels.forEach((l, i) => {
          const cx = 96 + i * 192;
          x.fillStyle = '#e8eef5';
          x.fillText(l, cx, 62);
          x.fillStyle = accentCss;
          x.fillRect(cx - 42, 104, 84, 6);
        });
        const swt = makeTex(swc);
        D.push(swt);
        const swm = new THREE.MeshBasicMaterial({ map: swt, toneMapped: false });
        addPlate(swm, 0.17, 0.04, -0.02, dispY - 0.066, faceZ2 + 0.004);
        addBox(darkTrim, 0.184, 0.054, 0.014, -0.02, dispY - 0.066, faceZ2 - 0.007);
        // labelled toggle switches in 3D under the printed labels
        const toggleX = [-0.083, -0.041, 0.001, 0.043];
        toggleX.forEach((tx, i) => {
          addBox(aluMat, 0.024, 0.028, 0.008, tx, dispY - 0.098, faceZ2 + 0.004);
          const tg = addCyl(chromeMat, 0.0045, 0.022, tx, dispY - 0.104, faceZ2 + 0.012, 'z', 8);
          tg.rotation.x = i === 2 ? 0.4 : -0.35;
        });
      }
      {
        const scc = makeCanvas(384, 224);
        this.dataCtx = scc.getContext('2d');
        this.dataTex = makeTex(scc);
        D.push(this.dataTex);
        const scm = new THREE.MeshBasicMaterial({ map: this.dataTex, toneMapped: false });
        addPlate(scm, 0.18, 0.105, 0.21, dispY - 0.088, faceZ2 + 0.012, 0, -0.24);
        addBox(darkTrim, 0.2, 0.125, 0.016, 0.21, dispY - 0.088, faceZ2, 0, -0.24);
      }
      // air vents on the passenger side of the dash
      for (const vx of [0.36, 0.45]) {
        addCyl(darkTrim, 0.03, 0.03, vx, dispY + 0.015, faceZ2 + 0.006, 'z', 18);
        addCyl(chromeMat, 0.033, 0.01, vx, dispY + 0.015, faceZ2 + 0.024, 'z', 18);
        for (let k = -1; k <= 1; k++) addBox(aluMat, 0.05, 0.005, 0.006, vx, dispY + 0.015 + k * 0.013, faceZ2 + 0.026);
      }

      // ---- steering column + wheel (dynamic group, turns with the steering input) ----
      addTube(darkTrim, [eyeX, wheelY + 0.005, wheelZ - 0.01], [eyeX, dashTop - 0.13, dashBackZ - 0.03], 0.034, 10);
      addBox(darkTrim, 0.17, 0.11, 0.17, eyeX, wheelY + 0.005, dashBackZ - 0.05);
      {
        const tilt = new THREE.Group();
        tilt.position.set(eyeX, wheelY - cog, wheelZ);
        tilt.rotation.x = -0.3;
        const sw = new THREE.Group();
        tilt.add(sw);
        const R = 0.165;
        if (wheelKind === 'flat') {
          const rimGeo = new THREE.TorusGeometry(R, 0.019, 12, 48, Math.PI * 1.5);
          rimGeo.rotateZ(-Math.PI / 4);
          D.push(rimGeo);
          sw.add(new THREE.Mesh(rimGeo, wheelRimMat));
          const flat = new THREE.BoxGeometry(0.236, 0.032, 0.04);
          D.push(flat);
          const fm = new THREE.Mesh(flat, wheelRimMat);
          fm.position.set(0, -R * Math.SQRT1_2, 0);
          sw.add(fm);
        } else {
          const rimGeo = new THREE.TorusGeometry(R, 0.019, 12, 48);
          D.push(rimGeo);
          sw.add(new THREE.Mesh(rimGeo, wheelRimMat));
          const sp = new THREE.BoxGeometry(0.03, R - 0.055, 0.018);
          sp.translate(0, -(0.05 + (R - 0.055) / 2), -0.004);
          D.push(sp);
          sw.add(new THREE.Mesh(sp, aluMat));
        }
        for (const sx of [-1, 1]) {
          const sg = new THREE.BoxGeometry(R - 0.05, 0.032, 0.018);
          sg.translate(sx * (0.05 + (R - 0.05) / 2), -0.004, -0.004);
          D.push(sg);
          sw.add(new THREE.Mesh(sg, aluMat));
        }
        const marker = new THREE.BoxGeometry(0.05, 0.02, 0.026);
        marker.translate(0, R - 0.004, 0);
        D.push(marker);
        sw.add(new THREE.Mesh(marker, accentCkMat));
        const hubGeo = new THREE.CylinderGeometry(0.048, 0.05, 0.05, 24);
        hubGeo.rotateX(Math.PI / 2);
        hubGeo.translate(0, 0, -0.008);
        D.push(hubGeo);
        sw.add(new THREE.Mesh(hubGeo, darkTrim));
        const collarGeo = new THREE.CylinderGeometry(0.058, 0.058, 0.018, 24);
        collarGeo.rotateX(Math.PI / 2);
        collarGeo.translate(0, 0, 0.022);
        D.push(collarGeo);
        sw.add(new THREE.Mesh(collarGeo, accentCkMat));
        const capGeo = new THREE.CylinderGeometry(0.02, 0.02, 0.012, 16);
        capGeo.rotateX(Math.PI / 2);
        capGeo.translate(0, 0, 0.034);
        D.push(capGeo);
        sw.add(new THREE.Mesh(capGeo, chromeMat));
        const plate = new THREE.BoxGeometry(0.098, 0.11, 0.012);
        plate.translate(0, 0.005, 0.032);
        D.push(plate);
        sw.add(new THREE.Mesh(plate, darkTrim));
        const btnGeo = new THREE.CylinderGeometry(0.009, 0.009, 0.01, 10);
        btnGeo.rotateX(Math.PI / 2);
        D.push(btnGeo);
        const btnDefs: Array<[number, number, THREE.Material]> = [
          [-0.028, 0.036, accentCkMat],
          [0.028, 0.036, btnMat],
          [-0.028, 0.006, btnMat],
          [0.028, 0.006, redBottleMat],
          [-0.028, -0.024, btnMat],
          [0.028, -0.024, accentCkMat],
        ];
        for (const [bx, by, bm] of btnDefs) {
          const m = new THREE.Mesh(btnGeo, bm);
          m.position.set(bx, by, 0.041);
          sw.add(m);
        }
        for (const sx of [-1, 1]) {
          const pg = new THREE.BoxGeometry(0.03, 0.115, 0.008);
          pg.translate(sx * 0.088, -0.015, -0.045);
          D.push(pg);
          sw.add(new THREE.Mesh(pg, carbon));
        }
        this.bodyGroup.add(tilt);
        this.steeringWheel = sw;
      }

      // ---- sequential shifter on the tunnel ----
      addBox(carbon, 0.11, 0.012, 0.2, 0.0, tunTop + 0.02, eyeZ - 0.26, 0.04);
      const shifterStick = addCyl(aluMat, 0.012, 0.17, 0.0, tunTop + 0.11, eyeZ - 0.24, 'y', 10);
      shifterStick.rotation.x = -0.3;
      {
        const knob = new THREE.SphereGeometry(0.03, 14, 10);
        D.push(knob);
        const km = new THREE.Mesh(knob, accentCkMat);
        km.position.set(0, tunTop + 0.2 - cog, eyeZ - 0.215);
        this.bodyGroup.add(km);
      }

      // ---- pedals in the driver footwell ----
      const pedZ = dashFrontZ + 0.17;
      const pedalDefs: Array<[number, number]> = [
        [-0.07, 0.05],
        [0.035, 0.042],
        [-0.18, 0.06],
      ];
      for (const [px, w] of pedalDefs) addBox(aluMat, w, 0.11, 0.014, eyeX + px, floorY + 0.17, pedZ, -0.35);

      // ---- driver bucket seat, cut for belts, with 6-point harness (driver side only) ----
      const seatX = eyeX;
      const cushionY = floorY + 0.2;
      addBox(seatPadMat, 0.42, 0.09, 0.48, seatX, floorY + 0.155, eyeZ - 0.09, 0.05);
      addBox(seatShellMat, 0.48, 0.03, 0.52, seatX, floorY + 0.1, eyeZ - 0.09, 0.05);
      for (const sx of [-1, 1]) addBox(seatPadMat, 0.07, 0.13, 0.46, seatX + sx * 0.225, floorY + 0.19, eyeZ - 0.09, 0.05);
      const roofAtBack = roofYAt(backZ + 0.04) - 0.09;
      const headTop = Math.min(eyeY + 0.11, roofAtBack);
      const headBot = headTop - 0.15;
      const shoulderTop = eyeY + 0.02;
      const backBot = floorY + 0.16;
      const backH = shoulderTop - backBot;
      const backCY = (shoulderTop + backBot) * 0.5;
      const tiltBack = 0.2;
      addBox(seatShellMat, 0.46, backH, 0.035, seatX, backCY, backZ, tiltBack);
      addBox(seatPadMat, 0.34, backH - 0.05, 0.07, seatX, backCY, backZ - 0.012, tiltBack);
      for (const sx of [-1, 1]) {
        addBox(seatPadMat, 0.075, backH + 0.02, 0.17, seatX + sx * 0.205, backCY + 0.01, backZ, tiltBack);
        addBox(seatShellMat, 0.06, 0.17, 0.2, seatX + sx * 0.2, shoulderTop - 0.08, backZ, tiltBack);
        addBox(darkTrim, 0.052, 0.034, 0.016, seatX + sx * 0.075, shoulderTop - 0.035, backZ + 0.028, tiltBack);
      }
      addBox(seatShellMat, 0.2, 0.15, 0.09, seatX, (headTop + headBot) * 0.5, backZ + 0.04, tiltBack);
      addBox(seatPadMat, 0.15, 0.1, 0.03, seatX, (headTop + headBot) * 0.5, backZ, tiltBack);
      {
        const buckleY = floorY + 0.31;
        const buckleZ = eyeZ - 0.13;
        for (const sx of [-1, 1]) {
          addTube(beltMat, [seatX + sx * 0.075, shoulderTop - 0.02, backZ + 0.005], [seatX + sx * 0.03, eyeY - 0.25, backZ - 0.05], 0.015, 6);
          addTube(beltMat, [seatX + sx * 0.03, eyeY - 0.25, backZ - 0.05], [seatX + sx * 0.02, buckleY + 0.03, buckleZ + 0.02], 0.015, 6);
          addTube(beltMat, [seatX + sx * 0.23, cushionY + 0.07, eyeZ - 0.02], [seatX + sx * 0.03, buckleY + 0.02, buckleZ], 0.015, 6);
          addTube(beltMat, [seatX + sx * 0.055, cushionY + 0.04, eyeZ - 0.25], [seatX + sx * 0.02, buckleY, buckleZ + 0.01], 0.013, 6);
        }
        addBox(aluMat, 0.075, 0.055, 0.028, seatX, buckleY + 0.005, buckleZ + 0.02);
        addBox(redBottleMat, 0.03, 0.022, 0.012, seatX, buckleY + 0.012, buckleZ + 0.038);
      }

      // ---- FIA roll cage: main hoop with diagonal, harness bar, A-pillar bars, roof rails,
      //      roof diagonal, rear stays and door X-bars, with foam padding on the head bars ----
      const cageR = 0.022;
      const legBotY = floorY + 0.04;
      const legMidY = beltY - 0.02;
      const legLowerX = cabinHalfAt(0.66) - 0.07;
      const legMidX = cabinHalfAt(legMidY) - 0.07;
      const hoopTopX = roofHalfIn - 0.02;
      const hoopTopY = roofYAt(hoopZ) - 0.115;
      for (const sx of [-1, 1]) {
        addTube(cageMat, [sx * legLowerX, legBotY, hoopZ], [sx * legMidX, legMidY, hoopZ], cageR, 8);
        addTube(cageMat, [sx * legMidX, legMidY, hoopZ], [sx * hoopTopX, hoopTopY, hoopZ], cageR, 8);
      }
      addTube(cageMat, [-hoopTopX, hoopTopY, hoopZ], [hoopTopX, hoopTopY, hoopZ], cageR, 8);
      addTube(cageMat, [-legMidX * 0.8, legBotY + 0.15, hoopZ], [hoopTopX * 0.8, hoopTopY - 0.05, hoopZ], cageR * 0.9, 8);
      addTube(cageMat, [-(legMidX - 0.02), eyeY - 0.1, hoopZ + 0.02], [legMidX - 0.02, eyeY - 0.1, hoopZ + 0.02], 0.02, 8);
      const apTopZ = rf[0] + 0.03;
      const apTopX = roofHalfIn - 0.04;
      const apTopY = roofYAt(apTopZ) - 0.11;
      const apBotZ = ws[0] + 0.18;
      const apBotX = cabinHalfAt(beltY + 0.02) - 0.1;
      const apBotY = beltY + 0.04;
      for (const sx of [-1, 1]) {
        addTube(cageMat, [sx * apBotX, apBotY, apBotZ], [sx * apTopX, apTopY, apTopZ], cageR, 8);
        addTube(
          padMat,
          [sx * (apBotX + (apTopX - apBotX) * 0.3), apBotY + (apTopY - apBotY) * 0.3, apBotZ + (apTopZ - apBotZ) * 0.3],
          [sx * apTopX, apTopY, apTopZ],
          0.034,
          8,
        );
        // roof side rail + foam padding
        const z1 = hoopZ - 0.02;
        addTube(cageMat, [sx * apTopX, apTopY, apTopZ], [sx * hoopTopX, hoopTopY, z1], cageR, 8);
        addTube(
          padMat,
          [sx * (apTopX + (hoopTopX - apTopX) * 0.08), apTopY + (hoopTopY - apTopY) * 0.08, apTopZ + (z1 - apTopZ) * 0.08],
          [sx * (apTopX + (hoopTopX - apTopX) * 0.55), apTopY + (hoopTopY - apTopY) * 0.55, apTopZ + (z1 - apTopZ) * 0.55],
          0.033,
          8,
        );
        // rear stay
        addTube(cageMat, [sx * hoopTopX, hoopTopY, hoopZ], [sx * (hoopTopX - 0.06), roofYAt(bulkheadZ) - 0.16, bulkheadZ - 0.05], cageR * 0.9, 8);
        // door X-bars (dark padded sleeves, tucked against the door card)
        const dbX = L.beltHalf - 0.082;
        const zf = ws[0] + 0.34;
        const zr = hoopZ - 0.03;
        addTube(padMat, [sx * dbX, beltY - 0.05, zf], [sx * dbX, floorY + 0.22, zr], cageR * 0.8, 8);
        addTube(padMat, [sx * dbX, floorY + 0.24, zf], [sx * dbX, beltY - 0.07, zr], cageR * 0.8, 8);
      }
      {
        // roof diagonal lies in the roof plane, from the left A-pillar top to the right rail
        const diagZ1 = Math.min(hoopZ - 0.04, Math.max(apTopZ + 0.22, rr[0]));
        const diagY0 = roofYAt(apTopZ) - 0.055;
        const diagY1 = roofYAt(diagZ1) - 0.055;
        addTube(cageMat, [-apTopX, diagY0, apTopZ], [hoopTopX, diagY1, diagZ1], 0.018, 8);
      }

      // ---- rear bulkhead / firewall behind the seats ----
      {
        const bulkTopY = roofYAt(bulkheadZ) - 0.06;
        const bulkH = bulkTopY - floorY;
        addBox(interiorMat, 2 * (L.beltHalf - 0.04), bulkH, 0.05, 0, (bulkTopY + floorY) * 0.5, bulkheadZ);
        addBox(dashMat, 2 * (L.beltHalf - 0.1), 0.22, 0.03, 0, floorY + 0.36, bulkheadZ - 0.035);
        addBox(livTrimMat, 2 * (L.beltHalf - 0.14), 0.012, 0.012, 0, bulkTopY - 0.16, bulkheadZ - 0.03);
      }

      // ---- door cards, window switches, door pulls and the driver window safety net ----
      for (const sx of [-1, 1]) {
        const dx = sx * (L.beltHalf - 0.065);
        const zc0 = ws[0] + 0.32;
        const zc1 = Math.min(rg[0] - 0.12, hoopZ + 0.1);
        const dcZ = (zc0 + zc1) * 0.5;
        const dcLen = Math.max(0.4, zc1 - zc0);
        addBox(dashMat, 0.035, Math.max(0.3, beltY - floorY - 0.05), dcLen, dx, (beltY + floorY) * 0.5, dcZ);
        addBox(carbon, 0.014, 0.2, dcLen * 0.42, dx - sx * 0.024, beltY - 0.14, dcZ - 0.04);
        addBox(aluMat, 0.012, 0.018, 0.05, dx - sx * 0.03, beltY - 0.055, dcZ + dcLen * 0.3);
        addBox(beltMat, 0.012, 0.03, 0.22, dx - sx * 0.034, beltY - 0.225, dcZ - 0.04);
        addBox(interiorMat, 0.05, 0.03, dcLen, dx - sx * 0.008, beltY - 0.02, dcZ);
      }
      {
        const netCanvas = makeCanvas(64, 64);
        const nx = netCanvas.getContext('2d')!;
        nx.clearRect(0, 0, 64, 64);
        nx.strokeStyle = '#101216';
        nx.lineWidth = 9;
        nx.beginPath();
        nx.moveTo(0, 0);
        nx.lineTo(64, 64);
        nx.moveTo(64, 0);
        nx.lineTo(0, 64);
        nx.stroke();
        nx.strokeStyle = accentCss;
        nx.lineWidth = 2;
        nx.strokeRect(0, 0, 64, 64);
        const netTex = makeTex(netCanvas);
        netTex.wrapS = netTex.wrapT = THREE.RepeatWrapping;
        netTex.repeat.set(2.4, 1.3);
        D.push(netTex);
        const netMat = new THREE.MeshStandardMaterial({ map: netTex, transparent: true, alphaTest: 0.5, depthWrite: false, side: THREE.DoubleSide, roughness: 0.95, color: 0x6f757d });
        D.push(netMat);
        const sw0 = body.cabin.side;
        const netX = -(Math.min(sideXAt(sw0.y + 0.02), L.beltHalf) - 0.04);
        const ng = new THREE.PlaneGeometry(sw0.len * 0.94, sw0.h * 0.94);
        ng.rotateY(-Math.PI / 2);
        const nm = new THREE.Mesh(ng, netMat);
        nm.position.set(netX, sw0.y - cog + 0.02, sw0.z);
        this.bodyGroup.add(nm);
        D.push(ng);
        addBox(beltMat, 0.014, 0.03, sw0.len * 0.92, netX, sw0.y + sw0.h * 0.47 + 0.02, sw0.z);
        addBox(beltMat, 0.014, sw0.h * 0.92, 0.03, netX, sw0.y + 0.02, sw0.z - sw0.len * 0.47);
      }

      // ---- headliner, A-pillar trims, sun strip, rear-view mirror ----
      const roofAng = -Math.atan2(rr[1] - rf[1], rr[0] - rf[0]);
      addBox(interiorMat, 2 * roofHalfIn, 0.022, Math.max(0.5, rr[0] - rf[0] + 0.18), 0, (rf[1] + rr[1]) * 0.5 - 0.058, (rf[0] + rr[0]) * 0.5, roofAng);
      addBox(padMat, 2 * roofHalfIn - 0.06, 0.012, Math.max(0.3, rr[0] - rf[0] - 0.12), 0, (rf[1] + rr[1]) * 0.5 - 0.075, (rf[0] + rr[0]) * 0.5, roofAng);
      for (const sx of [-1, 1]) {
        addTube(interiorMat, [sx * (apBotX + 0.055), apBotY + 0.01, apBotZ - 0.02], [sx * (apTopX + 0.04), apTopY + 0.055, apTopZ + 0.03], 0.028, 8);
      }
      addBox(interiorMat, 2 * (apTopX + 0.04), 0.045, 0.09, 0, apTopY + 0.055, apTopZ + 0.035);
      {
        const sz0 = rf[0] - 0.17;
        // run the strip up past the roof front so there is no slot between it and the roof header
        const sz1 = rf[0] + 0.035;
        const smid = (sz0 + sz1) * 0.5;
        const slope = (rf[1] - ws[1]) / Math.max(0.01, rf[0] - ws[0]);
        const ang = -Math.atan(slope);
        const sW = 2 * (roofHalfIn - 0.05);
        addBox(interiorMat, sW, 0.016, sz1 - sz0, 0, windscreenYAt(smid) - 0.024, smid, ang);
      }
      {
        // Rear-view mirror housing sits exactly where the game's live mirror overlay draws the
        // rear view (fx/Mirrors.ts: 0.26 x 0.07 plane at eye + (0, 0.105, -0.5)), so the live
        // image fills this housing. With mirrors off, the dark glass shows.
        const rvZ = eyeZ - 0.5;
        const rvY = eyeY + 0.105;
        addBox(darkTrim, 0.288, 0.092, 0.03, eyeX, rvY, rvZ - 0.008);
        addBox(mirrorMat, 0.26, 0.07, 0.004, eyeX, rvY, rvZ + 0.012);
        addTube(darkTrim, [eyeX, rvY + 0.045, rvZ - 0.015], [eyeX, rvY + 0.085, rvZ - 0.02], 0.011, 6);
      }

      // Interior parts receive the exterior shell's sun shadow (roof, pillars, wing) so the
      // cabin is shaded and the footwells go dark, but they do not cast shadows themselves:
      // interior self-shadowing was the source of the shadow-map acne stripes on the dash,
      // headliner and mirror.
      for (let i = ckFirst; i < this.bodyGroup.children.length; i++) {
        this.bodyGroup.children[i].traverse((o) => {
          const m = o as THREE.Mesh;
          if (m.isMesh && !m.userData.noSunShadow) {
            m.castShadow = false;
            m.receiveShadow = true;
          }
        });
      }

      // initial display draws (idle, no telemetry yet)
      this.paintCockpit({
        speed: 0,
        rpm: cfg.engine.idleRpm,
        gear: 1,
        limiter: false,
        tcOn: cfg.assists.tcEnabled,
        tcAct: false,
        absOn: cfg.brakes.absEnabled,
        absAct: false,
        hb: false,
        eng: 0,
        thr: 0,
        brk: 0,
        steer: 0,
      });
    }

    this.scene.add(this.bodyGroup);

    // Merge static parts by material (interior, trim, paint details, lights that are not
    // detachable). Shell, glass panes, crack overlays and detachable parts stay separate.
    {
      const keepMeshes = new Set<THREE.Mesh>();
      if (this.shellMesh) keepMeshes.add(this.shellMesh);
      for (const id of GLASS_IDS) {
        const gm = this.glassMeshes[id];
        if (gm) keepMeshes.add(gm);
        const ov = this.crackOverlays[id];
        if (ov) keepMeshes.add(ov.mesh);
      }
      for (const list of this.parts.values()) for (const mesh of list) keepMeshes.add(mesh);
      const exclude = new Set<THREE.Object3D>();
      if (this.tachNeedle) exclude.add(this.tachNeedle);
      if (this.speedNeedle) exclude.add(this.speedNeedle);
      for (const g of this.gaugePivots) exclude.add(g.pivot);
      if (this.steeringWheel) exclude.add(this.steeringWheel.parent ?? this.steeringWheel);
      this.mergeStatic(this.bodyGroup, keepMeshes, exclude);
      if (this.steeringWheel) this.mergeStatic(this.steeringWheel, new Set(), new Set());
    }

    // ---------- Wheels ----------
    const R = cfg.wheelRadius;
    const design: WheelDesign = opt.wheelStyle === 'mesh' ? 'mesh' : opt.wheelStyle === 'dish' ? 'dish' : cfg.visuals.wheelDesign;
    const slick = !!gt3;
    const frontGeo = buildWheelGeometry(design, R, cfg.wheelWidthFront, slick);
    const rearGeo = buildWheelGeometry(design, R, cfg.wheelWidthRear, slick);
    for (const g of [frontGeo, rearGeo]) {
      for (const geo of [g.tread, g.spinTire, g.spinRim, g.spinRimDark, g.staticDisc, g.staticCaliper]) {
        geo.computeBoundingSphere();
        D.push(geo);
      }
    }
    const hx = cfg.trackWidth * 0.5;
    const xs = [-hx, hx, -hx, hx];
    for (let i = 0; i < 4; i++) {
      const steer = new THREE.Group();
      const camber = new THREE.Group();
      camber.rotation.z = CAMBER;
      steer.add(camber);
      const spinner = new THREE.Group();
      camber.add(spinner);
      const outer = new THREE.Group();
      // Local +X points out of the wheel; the left side is flipped around Y
      if (xs[i] < 0) outer.rotation.y = Math.PI;
      spinner.add(outer);
      const wheelGeo = i < 2 ? frontGeo : rearGeo;
      // Tyre sidewall bulge where the tyre meets the road (static, does not spin)
      const bulgeW = i < 2 ? cfg.wheelWidthFront : cfg.wheelWidthRear;
      const bulgeGeo = new THREE.SphereGeometry(1, 12, 8);
      bulgeGeo.scale(bulgeW * 0.62, 0.075, 0.19);
      const bulge = new THREE.Mesh(bulgeGeo, tireMat);
      bulge.position.set(0, -R + 0.035, 0);
      steer.add(bulge);
      // Only the tyre tube lives in the per-wheel groups (used by the ghost look)
      const tread = new THREE.Mesh(wheelGeo.tread, tireMat);
      tread.castShadow = true;
      outer.add(tread);
      this.tireMeshes.push(tread);
      this.scene.add(steer);
      this.wheelParts.push({ steer, camber, spinner, outer });
      // Instanced wheel meshes are created below; the per-wheel groups stay hidden
      spinner.visible = false;
    }
    this.buildWheelInstances([
      { geo: frontGeo, wheels: [0, 1] },
      { geo: rearGeo, wheels: [2, 3] },
    ], tireMat, rimMat, rimDarkMat, discMat, caliperMat);

    // ---------- Contact shadow ----------
    const shadowTex = sharedMat('contactShadowTex', makeContactShadowTexture as unknown as () => THREE.Material) as unknown as THREE.Texture;
    const shadowGeo = new THREE.PlaneGeometry(vWidth * 1.55, cfg.length * 1.12);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = sharedMat('contactShadowMat', () => new THREE.MeshBasicMaterial({
      map: shadowTex,
      color: 0x000000,
      transparent: true,
      opacity: 0.66,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    }));
    const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    shadowMesh.position.set(0, 0.03, 0);
    shadowMesh.renderOrder = 2;
    shadowMesh.frustumCulled = false;
    this.scene.add(shadowMesh);
    this.shadowMesh = shadowMesh;
    D.push(shadowGeo);

  }

  private buildWheelInstances(
    sets: Array<{ geo: WheelGeo; wheels: number[] }>,
    tireMat: THREE.Material,
    rimMat: THREE.Material,
    rimDarkMat: THREE.Material,
    discMat: THREE.Material,
    caliperMat: THREE.Material,
  ): void {
    for (const set of sets) {
      const n = set.wheels.length;
      const addSpin = (geo: THREE.BufferGeometry, mat: THREE.Material, cast: boolean): void => {
        const im = new THREE.InstancedMesh(geo, mat, n);
        im.castShadow = cast;
        im.receiveShadow = true;
        im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        im.name = 'wheelInst';
        this.scene.add(im);
        this.wheelInstSpin.push({ im, wheels: set.wheels });
        this.wheelInstHandles.push(im);
      };
      addSpin(set.geo.spinTire, tireMat, true);
      addSpin(set.geo.spinRim, rimMat, false);
      addSpin(set.geo.spinRimDark, rimDarkMat, false);
      const addStatic = (geo: THREE.BufferGeometry, mat: THREE.Material): void => {
        const im = new THREE.InstancedMesh(geo, mat, n);
        im.castShadow = false;
        im.receiveShadow = true;
        im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        im.name = 'wheelInstStatic';
        this.scene.add(im);
        this.wheelInstStatic.push({ im, wheels: set.wheels });
        this.wheelInstHandles.push(im);
      };
      addStatic(set.geo.staticDisc, discMat);
      addStatic(set.geo.staticCaliper, caliperMat);
    }
    this.updateWheelInstances();
  }

  private updateWheelInstances(): void {
    if (this.ghostLook) return;
    for (const g of this.wheelInstSpin) {
      for (let j = 0; j < g.wheels.length; j++) {
        const i = g.wheels[j];
        const wp = this.wheelParts[i];
        if (!wp) continue;
        _mSteer.compose(wp.steer.position, wp.steer.quaternion, ONE_SCALE);
        // left wheels (0, 2) are mirrored to put the wheel face outward
        if (i === 0 || i === 2) _mFlipY.makeRotationY(Math.PI);
        else _mFlipY.identity();
        _mSpin.makeRotationX(wp.spinner.rotation.x);
        _mInst.multiplyMatrices(_mSteer, _mFlipY);
        _mInst.multiply(_mCam);
        _mInst.multiply(_mSpin);
        g.im.setMatrixAt(j, _mInst);
      }
      g.im.instanceMatrix.needsUpdate = true;
      g.im.computeBoundingSphere();
    }
    for (const g of this.wheelInstStatic) {
      for (let j = 0; j < g.wheels.length; j++) {
        const i = g.wheels[j];
        const wp = this.wheelParts[i];
        if (!wp) continue;
        _mSteer.compose(wp.steer.position, wp.steer.quaternion, ONE_SCALE);
        if (i === 0 || i === 2) _mFlipY.makeRotationY(Math.PI);
        else _mFlipY.identity();
        _mInst.multiplyMatrices(_mSteer, _mFlipY);
        _mInst.multiply(_mCam);
        g.im.setMatrixAt(j, _mInst);
      }
      g.im.instanceMatrix.needsUpdate = true;
      g.im.computeBoundingSphere();
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Damage visuals
  // ---------------------------------------------------------------------------------------------

  setDamage(damage: number, engine = 0): void {
    this.engineDamage = Math.max(0, Math.min(1, engine));
    const d = Math.max(0, Math.min(1, damage));
    if (Math.abs(d - this.damageApplied) < 0.008) return;
    this.damageApplied = d;
    if (this.headMat) {
      const k = Math.max(0, Math.min(1, (d - 0.65) / 0.3));
      this.headMat.emissiveIntensity = 1.5 * (1 - k * 0.92);
      if (k > 0.5) this.headMat.color.setHex(0x35352f);
    }
  }

  applyHit(hit: HitInfo, res: HitResult, condition: VehicleCondition): DetachedPartSpec[] {
    this.deformShell(hit);
    this.updateGlass(condition);
    return this.detachParts(res.detached);
  }

  private ensureDeformableShell(): void {
    if (this.shellTessellated || !this.shellMesh) return;
    this.shellTessellated = true;
    const geo = this.shellMesh.geometry;
    let arr: Float32Array;
    if (geo.index) {
      const flat = geo.toNonIndexed();
      arr = (flat.attributes.position.array as Float32Array).slice();
      this.shellMesh.geometry = flat;
    } else {
      arr = (geo.attributes.position.array as Float32Array).slice();
    }
    for (let pass = 0; pass < 2; pass++) {
      const tris = Math.floor(arr.length / 9);
      const out = new Float32Array(tris * 36);
      let n = 0;
      let splits = 0;
      for (let t = 0; t < tris; t++) {
        const o = t * 9;
        const ax = arr[o], ay = arr[o + 1], az = arr[o + 2];
        const bx = arr[o + 3], by = arr[o + 4], bz = arr[o + 5];
        const cx = arr[o + 6], cy = arr[o + 7], cz = arr[o + 8];
        const ab = Math.hypot(ax - bx, ay - by, az - bz);
        const bc = Math.hypot(bx - cx, by - cy, bz - cz);
        const ca = Math.hypot(cx - ax, cy - ay, cz - az);
        if (Math.max(ab, bc, ca) > 0.24 && n + 36 <= out.length) {
          splits++;
          const mab = [(ax + bx) / 2, (ay + by) / 2, (az + bz) / 2];
          const mbc = [(bx + cx) / 2, (by + cy) / 2, (bz + cz) / 2];
          const mca = [(cx + ax) / 2, (cy + ay) / 2, (cz + az) / 2];
          const A = [ax, ay, az], B = [bx, by, bz], C = [cx, cy, cz];
          const push = (p: number[], q: number[], r: number[]): void => {
            out[n++] = p[0]; out[n++] = p[1]; out[n++] = p[2];
            out[n++] = q[0]; out[n++] = q[1]; out[n++] = q[2];
            out[n++] = r[0]; out[n++] = r[1]; out[n++] = r[2];
          };
          push(A, mab, mca);
          push(mab, B, mbc);
          push(mca, mbc, C);
          push(mab, mbc, mca);
        } else {
          out[n++] = ax; out[n++] = ay; out[n++] = az;
          out[n++] = bx; out[n++] = by; out[n++] = bz;
          out[n++] = cx; out[n++] = cy; out[n++] = cz;
        }
      }
      arr = out.slice(0, n);
      if (splits === 0) break;
    }
    const ng = new THREE.BufferGeometry();
    ng.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    ng.computeVertexNormals();
    ng.computeBoundingSphere();
    ng.computeBoundingBox();
    this.shellMesh.geometry = ng;
    this.disposables.push(ng);
    this.shellBase = arr.slice();
  }

  private deformShell(hit: HitInfo): void {
    if (!this.shellMesh) return;
    const s = Math.max(0, Math.min(1, hit.strength));
    const k = Math.max(0, s - 0.04);
    if (k <= 0) return;
    this.ensureDeformableShell();
    const pos = this.shellMesh.geometry.attributes.position as THREE.BufferAttribute;
    const arr = pos.array as Float32Array;
    const base = this.shellBase;
    if (!base || base.length !== arr.length) return;
    const r = 0.34 + 0.5 * s;
    const invR2 = 1 / (r * r);
    const amount = Math.min(0.15, 0.03 + k * 0.17);
    const hx = hit.local[0];
    const hy = hit.local[1];
    const hz = hit.local[2];
    const dx = hit.dir[0];
    const dy = hit.dir[1];
    const dz = hit.dir[2];
    const maxDisp = 0.17;
    for (let i = 0; i < arr.length; i += 3) {
      const px = arr[i];
      const py = arr[i + 1];
      const pz = arr[i + 2];
      const q = ((px - hx) * (px - hx) + (py - hy) * (py - hy) + (pz - hz) * (pz - hz)) * invR2;
      if (q >= 1) continue;
      const fall = (1 - q) * (1 - q);
      let move = fall * amount;
      const cur = (px - base[i]) * dx + (py - base[i + 1]) * dy + (pz - base[i + 2]) * dz;
      if (cur + move > maxDisp) move = Math.max(0, maxDisp - cur);
      if (move <= 0) continue;
      arr[i] = px + dx * move;
      arr[i + 1] = py + dy * move;
      arr[i + 2] = pz + dz * move;
    }
    pos.needsUpdate = true;
    this.shellMesh.geometry.computeVertexNormals();
    this.shellMesh.geometry.computeBoundingSphere();
  }

  private updateGlass(condition: VehicleCondition): void {
    for (const id of GLASS_IDS) {
      if (condition.glassBroken[id] && !this.glassBrokenApplied[id]) {
        this.glassBrokenApplied[id] = true;
        const gm = this.glassMeshes[id];
        if (gm) gm.visible = false;
        const ov = this.crackOverlays[id];
        if (ov) ov.mesh.visible = false;
      }
    }
    for (const id of GLASS_IDS) {
      if (condition.glassBroken[id]) continue;
      const ov = this.crackOverlays[id];
      if (!ov) continue;
      const lv = condition.glass[id];
      if (lv < 0.02) continue;
      if (ov.level === 0 || lv - ov.level > 0.06) {
        ov.level = lv;
        if (!ov.canvas) {
          ov.canvas = document.createElement('canvas');
          ov.canvas.width = 256;
          ov.canvas.height = 256;
          ov.tex = new THREE.CanvasTexture(ov.canvas);
          ov.tex.colorSpace = THREE.SRGBColorSpace;
          ov.mat.map = ov.tex;
          ov.mat.needsUpdate = true;
        }
        const ctx = ov.canvas.getContext('2d');
        if (ctx) drawCrackCanvas(ctx, lv, GLASS_SEED[id]);
        if (ov.tex) ov.tex.needsUpdate = true;
        ov.mesh.visible = true;
        ov.mat.opacity = Math.min(0.92, 0.32 + lv * 0.6);
      }
    }
  }

  private detachParts(ids: PartId[]): DetachedPartSpec[] {
    const out: DetachedPartSpec[] = [];
    for (const id of ids) {
      if (this.partDetachedApplied.has(id)) continue;
      const list = this.parts.get(id);
      if (!list || !list.length) continue;
      this.partDetachedApplied.add(id);
      for (const mesh of list) {
        mesh.visible = false;
        out.push({
          id,
          geometry: (mesh.geometry as THREE.BufferGeometry).clone(),
          material: (mesh.material as THREE.Material).clone(),
        });
      }
    }
    return out;
  }

  hasPart(id: PartId): boolean {
    return !this.partDetachedApplied.has(id);
  }

  glassIntact(id: GlassId): boolean {
    return !this.glassBrokenApplied[id];
  }

  // ---------------------------------------------------------------------------------------------
  // Update
  // ---------------------------------------------------------------------------------------------

  // ---------------------------------------------------------------------------------------------
  // Cockpit displays (drawn from the same live telemetry as the HUD)
  // ---------------------------------------------------------------------------------------------

  /** Cockpit displays only repaint while the cockpit camera is in use (saves AI / other views). */
  setCockpitLive(on: boolean): void {
    this.cockpitLive = on;
  }

  /** Last values drawn on the dashboard displays (tests and shot harness compare them to telemetry). */
  cockpitState(): CupInput & { redline: number; scaleMax: number; display: 'digital' | 'analogue'; needleCount: number; dispY: number } {
    return { ...this.cupLast, needleCount: this.gaugePivots.length, dispY: this.cupDispY };
  }

  private paintCockpit(s: CupInput): void {
    const redline = this.cupRedline;
    const scaleMax = this.cupScale;
    const accent = this.cupAccent;
    const gearStr = s.gear < 0 ? 'R' : s.gear === 0 ? 'N' : String(s.gear);
    this.cupLast = { ...s, redline, scaleMax, display: this.cupDisplay };
    const FONT = '"Barlow Semi Condensed", Arial, sans-serif';
    const flash = s.limiter;

    // ---- digital race display ----
    // The dash top pad sits in front of the display plane, so from the driver eye only the top
    // ~150 of the 256 canvas rows are visible (rows below that are behind the pad / wheel rim).
    // All readouts (gear, speed, unit, rpm value, scale and rpm bar) are laid out inside rows
    // 0..142 so the whole cluster reads from the eye point.
    if (this.digitalCtx && this.digitalTex) {
      const x = this.digitalCtx;
      x.fillStyle = '#04070b';
      x.fillRect(0, 0, 512, 256);
      x.fillStyle = accent;
      x.fillRect(0, 0, 512, 5);
      // gear panel (left)
      x.fillStyle = '#0b1219';
      x.fillRect(8, 10, 118, 130);
      x.strokeStyle = accent;
      x.lineWidth = 4;
      x.strokeRect(8, 10, 118, 130);
      x.textAlign = 'center';
      x.textBaseline = 'middle';
      x.fillStyle = '#93a3b2';
      x.font = `600 22px ${FONT}`;
      x.fillText('GEAR', 67, 28);
      x.fillStyle = flash ? '#ff5340' : accent;
      x.font = `italic 800 98px ${FONT}`;
      x.fillText(gearStr, 67, 88);
      // speed (right); textBaseline is 'middle', so the 92 px digits sit at y 44 (rows 11..77)
      x.textAlign = 'right';
      x.fillStyle = '#f2f6fa';
      x.font = `800 92px ${FONT}`;
      x.fillText(String(Math.round(s.speed)), 500, 44);
      x.font = `600 26px ${FONT}`;
      x.fillStyle = '#93a3b2';
      x.fillText('KM/H', 500, 96);
      // rpm readout and scale (rpm row, rows 87..105), then the bar underneath (rows 112..134)
      x.textAlign = 'left';
      x.fillStyle = '#cdd8e2';
      x.font = `600 26px ${FONT}`;
      x.fillText(`RPM ${Math.round(s.rpm)}`, 136, 96);
      x.textAlign = 'right';
      x.fillStyle = '#7f8d9b';
      x.fillText(`${scaleMax / 1000}k`, 430, 96);
      x.fillStyle = '#111a23';
      x.fillRect(136, 112, 364, 22);
      const frac = clamp(s.rpm / scaleMax, 0, 1);
      const over = s.rpm >= redline;
      x.fillStyle = flash ? '#ff5340' : over ? '#ff4a3a' : '#e9eff5';
      x.fillRect(136, 112, 364 * frac, 22);
      // Launch rev band (60-75 % of redline) on the rpm bar
      const b0 = 136 + 364 * ((redline * 0.6) / scaleMax);
      const b1 = 136 + 364 * ((redline * 0.75) / scaleMax);
      x.fillStyle = 'rgba(61, 255, 122, 0.2)';
      x.fillRect(b0, 108, b1 - b0, 30);
      x.strokeStyle = '#4dff8a';
      x.lineWidth = 2;
      x.strokeRect(b0, 108, b1 - b0, 30);
      const rx = 136 + 364 * (redline / scaleMax);
      x.fillStyle = '#ff4030';
      x.fillRect(rx - 2, 106, 4, 34);
      this.digitalTex.needsUpdate = true;
    }

    // ---- analogue gear window ----
    if (this.gearCtx && this.gearTex) {
      const x = this.gearCtx;
      x.fillStyle = '#05090d';
      x.fillRect(0, 0, 128, 96);
      x.strokeStyle = flash ? '#ff5340' : accent;
      x.lineWidth = 5;
      x.strokeRect(3, 3, 122, 90);
      x.textAlign = 'center';
      x.textBaseline = 'middle';
      x.fillStyle = flash ? '#ff5340' : accent;
      x.font = `italic 800 76px ${FONT}`;
      x.fillText(gearStr, 64, 50);
      this.gearTex.needsUpdate = true;
    }

    // ---- shift light strip ----
    if (this.shiftCtx && this.shiftTex) {
      const x = this.shiftCtx;
      x.fillStyle = '#05080c';
      x.fillRect(0, 0, 512, 48);
      const frac = clamp(s.rpm / redline, 0, 1.05);
      const lit = flash ? 10 : clamp(Math.floor((frac - 0.68) / 0.32 * 11), 0, 10);
      for (let i = 0; i < 10; i++) {
        const on = i < lit;
        const col = flash ? '#ff3a2c' : i < 5 ? '#24e07a' : i < 8 ? '#ffb31a' : '#ff3a2c';
        x.fillStyle = on ? col : '#18202a';
        x.beginPath();
        x.arc(28 + i * 50.5, 24, 13, 0, Math.PI * 2);
        x.fill();
      }
      this.shiftTex.needsUpdate = true;
    }

    // ---- warning telltales: TC on/off, ABS on/off/active, pit limit, engine damage, handbrake ----
    if (this.tellCtx && this.tellTex) {
      const x = this.tellCtx;
      x.fillStyle = '#06090d';
      x.fillRect(0, 0, 1024, 176);
      const cells: Array<{ text: string; state: 'off' | 'on' | 'warn' | 'alert' }> = [
        s.tcOn ? { text: s.tcAct ? 'TC ACT' : 'TC', state: s.tcAct ? 'warn' : 'on' } : { text: 'TC OFF', state: 'off' },
        s.absOn ? { text: s.absAct ? 'ABS ACT' : 'ABS', state: s.absAct ? 'warn' : 'on' } : { text: 'ABS OFF', state: 'off' },
        { text: 'PIT LIMIT', state: s.limiter ? 'alert' : 'off' },
        s.eng > 0.02 ? { text: `ENGINE ${Math.round(s.eng * 100)}%`, state: s.eng > 0.4 ? 'alert' : 'warn' } : { text: 'ENGINE', state: 'off' },
        { text: 'HANDBRAKE', state: s.hb ? 'alert' : 'off' },
      ];
      const bg = { off: '#141b23', on: '#19c37d', warn: '#f2b01e', alert: '#e8432f' };
      const fg = { off: '#5d6b79', on: '#05130c', warn: '#1a1204', alert: '#fff5f2' };
      for (let i = 0; i < cells.length; i++) {
        const cw = 196;
        const cx0 = 8 + i * 202;
        x.fillStyle = bg[cells[i].state];
        x.fillRect(cx0, 8, cw, 160);
        x.fillStyle = fg[cells[i].state];
        x.textAlign = 'center';
        x.textBaseline = 'middle';
        const t = cells[i].text;
        let fs = t.length <= 3 ? 84 : t.length <= 5 ? 66 : t.length <= 7 ? 52 : 40;
        // Long labels (e.g. "ENGINE 55%", "HANDBRAKE") must stay inside their 196 px cell.
        x.font = `700 ${fs}px ${FONT}`;
        const tw = x.measureText(t).width;
        if (tw > cw - 14) {
          fs = Math.max(24, Math.floor((fs * (cw - 14)) / tw));
          x.font = `700 ${fs}px ${FONT}`;
        }
        x.fillText(t, cx0 + cw / 2, 90);
      }
      this.tellTex.needsUpdate = true;
    }

    // ---- centre data screen ----
    if (this.dataCtx && this.dataTex) {
      const x = this.dataCtx;
      x.fillStyle = '#05090d';
      x.fillRect(0, 0, 384, 224);
      x.fillStyle = accent;
      x.fillRect(0, 0, 384, 5);
      x.textBaseline = 'middle';
      x.textAlign = 'left';
      x.fillStyle = '#8b9aa9';
      x.font = `600 24px ${FONT}`;
      x.fillText('LIVE DATA', 14, 28);
      const rows: Array<[string, number, string, boolean]> = [
        ['THR', s.thr, '#27d17c', false],
        ['BRK', s.brk, '#ff5a3c', false],
        ['STEER', clamp(s.steer / 0.45, -1, 1), '#4cc3ff', true],
      ];
      rows.forEach(([label, val, col, centred], i) => {
        const y = 62 + i * 52;
        x.fillStyle = '#c9d4de';
        x.font = `600 24px ${FONT}`;
        x.fillText(label, 14, y + 13);
        x.fillStyle = '#111a23';
        x.fillRect(100, y, 268, 26);
        x.fillStyle = col;
        if (centred) {
          const w = Math.abs(val) * 134;
          x.fillRect(val >= 0 ? 234 : 234 - w, y, w, 26);
          x.fillStyle = '#34404c';
          x.fillRect(233, y - 4, 2, 34);
        } else {
          x.fillRect(100, y, 268 * clamp(val, 0, 1), 26);
        }
      });
      this.dataTex.needsUpdate = true;
    }
  }

  showStatic(): void {
    const cfg = this.cfg;
    const toFront = cfg.wheelbase * (1 - cfg.frontWeight);
    const toRear = cfg.wheelbase * cfg.frontWeight;
    const vtf = (cfg.body.visualTrackFront ?? cfg.trackWidth) * 0.5;
    const vtr = (cfg.body.visualTrackRear ?? cfg.trackWidth) * 0.5;
    const xs = [-vtf, vtf, -vtr, vtr];
    const zs = [-toFront, -toFront, toRear, toRear];
    this.bodyGroup.position.set(0, cfg.cogHeight, 0);
    this.bodyGroup.quaternion.identity();
    for (let i = 0; i < 4; i++) {
      const wp = this.wheelParts[i];
      wp.steer.position.set(xs[i], cfg.wheelRadius, zs[i]);
      wp.steer.quaternion.identity();
      wp.spinner.rotation.x = 0;
    }
    for (const g of this.gaugePivots) g.pivot.rotation.z = 2.356;
    if (this.steeringWheel) this.steeringWheel.rotation.z = 0;
    if (this.shadowMesh) {
      this.shadowMesh.position.set(0, 0.03, 0);
      this.shadowMesh.rotation.y = 0;
    }
    this.updateWheelInstances();
  }

  profilingRoots(): THREE.Object3D[] {
    const roots: THREE.Object3D[] = [this.bodyGroup];
    for (const wp of this.wheelParts) roots.push(wp.steer);
    if (this.shadowMesh) roots.push(this.shadowMesh);
    for (const g of this.wheelInstSpin) roots.push(g.im);
    for (const g of this.wheelInstStatic) roots.push(g.im);
    return roots;
  }

  update(alpha: number, car: Car, braking: boolean, speedKmh: number): void {
    car.interpolatePose(alpha, this._pos, this._wheelQ);
    this.bodyGroup.position.copy(this._pos);
    this.bodyGroup.quaternion.copy(this._wheelQ);

    for (let i = 0; i < 4; i++) {
      const wp = this.wheelParts[i];
      car.interpolateWheelCenter(i, alpha, wp.steer.position);
      // Visual track width override: physics keeps cfg.trackWidth, the model draws the GT3 wheels wider.
      const vHalf = ((i < 2 ? this.cfg.body.visualTrackFront : this.cfg.body.visualTrackRear) ?? this.cfg.trackWidth) * 0.5;
      const dTrack = vHalf - this.cfg.trackWidth * 0.5;
      if (dTrack !== 0) {
        _vTrack.set(dTrack * (i === 0 || i === 2 ? -1 : 1), 0, 0).applyQuaternion(this._wheelQ);
        wp.steer.position.add(_vTrack);
      }
      car.interpolateWheelAngles(i, alpha, _angles);
      // Wheel groups live in world space: rebuild the orientation from the body pose every
      // frame, plus the steering angle for the front axle only. Nothing accumulates, and the
      // rear wheels carry no steering angle at all.
      const steerVis = i < 2 ? _angles.steer : 0;
      wp.steer.quaternion.copy(this._wheelQ);
      if (steerVis !== 0) {
        _qYaw.setFromAxisAngle(UP, -steerVis);
        wp.steer.quaternion.multiply(_qYaw);
      }
      wp.spinner.rotation.set(-_angles.spin, 0, 0);
    }

    const target = braking ? 3.2 : 0.6;
    this.brakeMat.emissiveIntensity += (target - this.brakeMat.emissiveIntensity) * 0.35;

    if (this.shadowMesh) {
      this.shadowMesh.position.set(this._pos.x, this._pos.y - this.cfg.cogHeight + 0.035, this._pos.z);
      _shadowFwd.set(0, 0, -1).applyQuaternion(this._wheelQ);
      this.shadowMesh.rotation.y = Math.atan2(-_shadowFwd.x, -_shadowFwd.z);
    }

    // Cockpit gauges read the same live telemetry as the HUD: speed (car.speedAbs * 3.6),
    // engine rpm, gear, rev limiter, TC / ABS state, handbrake and engine damage.
    const rpm = car.drivetrain.rpm;
    for (const g of this.gaugePivots) {
      const v = g.source === 'rpm' ? rpm : speedKmh;
      g.pivot.rotation.z = 2.356 - 4.712 * clamp(v / g.scale, 0, 1.02);
    }
    if (this.steeringWheel) {
      this.steeringWheel.rotation.z = -car.steerAngle * 5.6;
    }
    if (this.cockpitLive) {
      const sig = [
        Math.round(speedKmh),
        Math.round(rpm / 20),
        car.drivetrain.gear,
        car.drivetrain.limiter ? 1 : 0,
        car.setup.tc ? 1 : 0,
        car.tcActive ? 1 : 0,
        car.setup.abs ? 1 : 0,
        car.absActive ? 1 : 0,
        car.handbrakeOn ? 1 : 0,
        Math.round(this.engineDamage * 100),
        Math.round(car.drivetrain.throttle * 20),
        Math.round(car.brakePedal * 20),
        Math.round(car.steerAngle * 20),
      ].join('|');
      const now = typeof performance !== 'undefined' ? performance.now() : 0;
      if (sig !== this.cupSig || now - this.cupDrawAt > 60) {
        this.cupSig = sig;
        this.cupDrawAt = now;
        this.paintCockpit({
          speed: speedKmh,
          rpm,
          gear: car.drivetrain.gear,
          limiter: car.drivetrain.limiter,
          tcOn: car.setup.tc,
          tcAct: car.tcActive,
          absOn: car.setup.abs,
          absAct: car.absActive,
          hb: car.handbrakeOn,
          eng: this.engineDamage,
          thr: car.drivetrain.throttle,
          brk: car.brakePedal,
          steer: car.steerAngle,
        });
      }
    }
    this.updateWheelInstances();
  }

  private mergeStatic(root: THREE.Object3D, keep: Set<THREE.Mesh>, exclude: Set<THREE.Object3D>): void {
    root.updateMatrixWorld(true);
    const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert();
    interface Bucket {
      meshes: THREE.Mesh[];
      mats: THREE.Matrix4[];
      cast: boolean;
      recv: boolean;
    }
    const buckets = new Map<string, { mat: THREE.Material; b: Bucket }>();
    const visit = (node: THREE.Object3D): void => {
      for (const child of node.children) {
        if (exclude.has(child)) continue;
        if ((child as THREE.Mesh).isMesh) {
          const mesh = child as THREE.Mesh;
          if (keep.has(mesh) || Array.isArray(mesh.material)) continue;
          const mat = mesh.material as THREE.Material;
          const key = mat.uuid + '|' + (mesh.castShadow ? 1 : 0) + '|' + (mesh.receiveShadow ? 1 : 0);
          let entry = buckets.get(key);
          if (!entry) {
            entry = { mat, b: { meshes: [], mats: [], cast: mesh.castShadow, recv: mesh.receiveShadow } };
            buckets.set(key, entry);
          }
          entry.b.meshes.push(mesh);
          entry.b.mats.push(new THREE.Matrix4().multiplyMatrices(rootInv, mesh.matrixWorld));
        } else {
          visit(child);
        }
      }
    };
    visit(root);
    for (const { mat, b } of buckets.values()) {
      if (b.meshes.length < 2) continue;
      const anyColor = b.meshes.some((mm) => !!mm.geometry.getAttribute('color'));
      const geos = b.meshes.map((m, i) => {
        let g = m.geometry.clone();
        // Normalise every geometry to the same attribute set (position, normal, uv, optional
        // color, indexed) so mergeGeometries never rejects the bucket and parts never vanish.
        if (!g.getAttribute('normal')) g.computeVertexNormals();
        if (!g.getAttribute('uv')) {
          const n = g.getAttribute('position').count;
          g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
        }
        if (anyColor && !g.getAttribute('color')) {
          const n = g.getAttribute('position').count;
          g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
        }
        for (const name of Object.keys(g.attributes)) {
          if (name !== 'position' && name !== 'normal' && name !== 'uv' && name !== 'color') g.deleteAttribute(name);
        }
        if (!g.index) {
          const n = g.getAttribute('position').count;
          const seq = new Uint32Array(n);
          for (let i = 0; i < n; i++) seq[i] = i;
          g.setIndex(new THREE.BufferAttribute(seq, 1));
        }
        g.applyMatrix4(b.mats[i]);
        return g;
      });
      if (geos.some((g) => !g)) {
        for (const g of geos) g?.dispose();
        continue;
      }
      const merged = mergeGeometries(geos as THREE.BufferGeometry[], false);
      for (const g of geos) g?.dispose();
      if (!merged) continue;
      merged.computeBoundingSphere();
      merged.computeBoundingBox();
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = b.cast;
      mesh.receiveShadow = b.recv;
      mesh.matrixAutoUpdate = false;
      for (const m of b.meshes) m.parent?.remove(m);
      this.disposables.push(merged);
      root.add(mesh);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Teardown
  // ---------------------------------------------------------------------------------------------

  private clear(): void {
    this.scene.remove(this.bodyGroup);
    for (const d of this.disposables) d.dispose();
    this.disposables = [];
    for (const m of this.ghostMats) m.dispose();
    this.ghostMats = [];
    this.ghostLook = false;
    this.bodyGroup.clear();
    for (const wp of this.wheelParts) this.scene.remove(wp.steer);
    this.wheelParts = [];
    this.tireMeshes.length = 0;
    for (const h of this.wheelInstHandles) h.dispose();
    this.wheelInstHandles = [];
    for (const g of this.wheelInstSpin) this.scene.remove(g.im);
    this.wheelInstSpin = [];
    for (const g of this.wheelInstStatic) this.scene.remove(g.im);
    this.wheelInstStatic = [];
    if (this.shadowMesh) {
      this.scene.remove(this.shadowMesh);
      this.shadowMesh = null;
    }
    this.headMat = null;
    this.shellMesh = null;
    this.shellBase = null;
    this.shellTessellated = false;
    this.damageApplied = -1;
    this.parts.clear();
    (this.glassMeshes as Record<string, THREE.Mesh | undefined>) = {};
    for (const id of GLASS_IDS) {
      const ov = this.crackOverlays[id];
      if (ov) {
        ov.tex?.dispose();
        ov.mat.dispose();
      }
      delete this.crackOverlays[id];
      this.glassBrokenApplied[id] = false;
    }
    this.partDetachedApplied.clear();
    this.tachNeedle = undefined;
    this.speedNeedle = undefined;
    this.steeringWheel = undefined;
    this.gaugePivots = [];
    this.digitalCtx = this.digitalTex = this.tellCtx = this.tellTex = null;
    this.shiftCtx = this.shiftTex = this.gearCtx = this.gearTex = this.dataCtx = this.dataTex = null;
    this.engineDamage = 0;
    this.cupSig = '';
    this.cupDrawAt = -1000;
  }

  dispose(): void {
    this.clear();
  }
}

/** Helper: place a lip spoiler on the deck just behind the rear glass. */
function destZ(rgZ: number, rearZ: number): number {
  return Math.min(rearZ - 0.12, rgZ + 0.42);
}

// ---- Shell top sampler (matches bodyShell.ts smoothing, used for flush GT3 decals/louvres) --
function makeShellTopFn(shape: CarShape): (z: number) => number {
  const L = shapeLayout(shape);
  const nSt = 84;
  const rawTop: number[] = [];
  for (let i = 0; i <= nSt; i++) rawTop.push(L.profileTop(L.minZ + ((L.maxZ - L.minZ) * i) / nSt));
  for (let p = 0; p < 3; p++) {
    const b = rawTop.slice();
    for (let i = 2; i < rawTop.length - 2; i++) b[i] = (rawTop[i - 2] + 2 * rawTop[i - 1] + 3 * rawTop[i] + 2 * rawTop[i + 1] + rawTop[i + 2]) / 9;
    for (let i = 0; i < rawTop.length; i++) rawTop[i] = b[i];
  }
  const sm: number[] = [];
  const at = (i: number): number => rawTop[Math.max(0, Math.min(rawTop.length - 1, i))];
  for (let i = 0; i < rawTop.length - 1; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    sm.push(p1);
    sm.push(0.5 * (2 * p1 + (-p0 + p2) * 0.5 + (2 * p0 - 5 * p1 + 4 * p2 - p3) * 0.25 + (-p0 + 3 * p1 - 3 * p2 + p3) * 0.125));
  }
  sm.push(rawTop[rawTop.length - 1]);
  return (z: number): number => {
    const t = Math.max(0, Math.min(1, (z - L.minZ) / Math.max(0.001, L.maxZ - L.minZ))) * (sm.length - 1);
    const i = Math.floor(t);
    const f = t - i;
    return sm[i] * (1 - f) + sm[Math.min(sm.length - 1, i + 1)] * f;
  };
}

// ---- GT3 shared textures / materials -------------------------------------------------------
const liveryMats = new Map<string, THREE.Material>();
const slickTexes = new Map<string, THREE.Texture>();

/** Slick tyre texture: black rubber with white sidewall lettering bands. */
function makeSlickTireTexture(): THREE.Texture {
  const hit = slickTexes.get('slick');
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const x = c.getContext('2d')!;
  x.fillStyle = '#121316';
  x.fillRect(0, 0, 512, 128);
  x.fillStyle = '#d6d6d6';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.font = '600 11px "Barlow Semi Condensed", Arial, sans-serif';
  for (let i = 0; i < 4; i++) {
    x.fillText('VELOCITY', 64 + i * 128, 14);
    x.fillText('SLICK', 64 + i * 128, 114);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 4;
  slickTexes.set('slick', t);
  return t;
}

/** Number roundel / panel decal material for a livery (cached per livery). */
function makeLiveryMaterial(liv: { panel: number; secondary: number; numberColor: number; number: string }): THREE.Material {
  const key = JSON.stringify(liv);
  const hit = liveryMats.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 320;
  const x = c.getContext('2d')!;
  const hex = (n: number): string => '#' + n.toString(16).padStart(6, '0');
  // rounded panel
  const r = 34;
  x.fillStyle = hex(liv.panel);
  x.beginPath();
  x.moveTo(r, 0);
  x.arcTo(512, 0, 512, 320, r);
  x.arcTo(512, 320, 0, 320, r);
  x.arcTo(0, 320, 0, 0, r);
  x.arcTo(0, 0, 512, 0, r);
  x.closePath();
  x.fill();
  // inner trim border
  x.strokeStyle = hex(liv.secondary === liv.panel ? 0xe9ecef : liv.secondary);
  x.lineWidth = 12;
  x.strokeRect(16, 16, 480, 288);
  x.strokeStyle = hex(liv.numberColor);
  x.lineWidth = 4;
  x.strokeRect(30, 30, 452, 260);
  // race number
  x.fillStyle = hex(liv.numberColor);
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.font = 'italic 900 210px "Barlow Semi Condensed", Arial, sans-serif';
  x.fillText(liv.number, 256, 166);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  const m = new THREE.MeshStandardMaterial({
    map: t,
    transparent: true,
    alphaTest: 0.05,
    roughness: 0.9,
    metalness: 0.0,
    envMapIntensity: 0.15,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  liveryMats.set(key, m);
  return m;
}
