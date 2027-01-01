import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { makeContactShadowTexture, drawCrackCanvas } from '../fx/Textures';
import type { Car } from './Car';
import type { CarConfig, RimStyle } from './CarConfig';
import type { DetachedPartSpec } from '../systems/Debris';
import { GLASS_IDS, type GlassId, type HitInfo, type HitResult, type PartId, type VehicleCondition } from '../systems/Damage';

/**
 * Parametric 3D car builder.
 * Builds an original body from the car's side profile, adds lights, aero parts, wheels with
 * rims / brake discs / calipers, and a cockpit interior (seats, dashboard, gauges, steering wheel).
 * The shell uses front faces only, so the cockpit camera can look out from inside the car.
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

/**
 * Materials that do not depend on the car or its options are shared by all car models
 * (one GPU material instead of one per car). They are never disposed by a model.
 */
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
  spinner: THREE.Group;
  outer: THREE.Group;
  caliper: THREE.Mesh;
}

const _mSteer = new THREE.Matrix4();
const _mSpin = new THREE.Matrix4();
const _mInst = new THREE.Matrix4();
const _mCali = new THREE.Matrix4();
const _mFlipY = new THREE.Matrix4().makeRotationY(Math.PI);
const ONE_SCALE = new THREE.Vector3(1, 1, 1);

export class CarModel {
  readonly bodyGroup = new THREE.Group();
  private paintMat: THREE.MeshPhysicalMaterial | null = null;
  /** Subsurface wrap glow on paint (Medium and up) */
  private readonly paintSssU = {
    level: { value: 0 },
    sunDir: { value: new THREE.Vector3(0, 1, 0) },
    sunK: { value: 1 },
  };
  private ghostMats: THREE.Material[] = [];
  private ghostLook = false;
  private readonly tireMeshes: THREE.Mesh[] = [];
  private wheelParts: WheelParts[] = [];
  /** Instanced wheel draws: the four wheels of one car drawn in a few calls (one per material). */
  private wheelInstSpin: THREE.InstancedMesh[] = [];
  private wheelInstCaliper: THREE.InstancedMesh | null = null;
  private wheelInstHandles: Array<{ dispose(): void }> = [];
  private brakeMat!: THREE.MeshStandardMaterial;
  private shadowMesh: THREE.Mesh | null = null;
  // Damage visuals (Phase 13)
  private headMat: THREE.MeshStandardMaterial | null = null;
  private shellMesh: THREE.Mesh | null = null;
  /** Undeformed positions after the shell was tessellated for panel dents */
  private shellBase: Float32Array | null = null;
  private shellTessellated = false;
  private damageApplied = -1;
  /** Detachable parts: one single-material mesh each, geometry in the body frame */
  private readonly parts = new Map<PartId, THREE.Mesh>();
  /** Separate glass panes (break independently of the body) */
  private readonly glassMeshes: Partial<Record<GlassId, THREE.Mesh>> = {};
  /** Crack overlays (lazy canvas textures: created on the first crack) */
  private readonly crackOverlays: Partial<
    Record<GlassId, { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; canvas: HTMLCanvasElement | null; tex: THREE.CanvasTexture | null; level: number }>
  > = {};
  private readonly glassBrokenApplied: Record<GlassId, boolean> = { windscreen: false, sideL: false, sideR: false };
  private readonly partDetachedApplied = new Set<PartId>();
  private tachNeedle?: THREE.Group;
  private speedNeedle?: THREE.Group;
  private steeringWheel?: THREE.Group;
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

  /** Rebuild the model with new paint / wheel options (e.g. from the garage). */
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

  // ---------------------------------------------------------------------------------------------
  /** Subsurface wrap glow level on the paint (0 = off, used on Medium and up). */
  setSubsurface(level: number): void {
    this.paintSssU.level.value = Math.max(0, Math.min(1, level));
  }

  /** Sun direction and daylight factor for the paint wrap glow. */
  setSunForSss(dir: THREE.Vector3, dayK: number, cloud: number): void {
    this.paintSssU.sunDir.value.copy(dir);
    this.paintSssU.sunK.value = (0.12 + 0.88 * dayK) * (1 - cloud * 0.45);
  }

  /** Reflections on car paint (clearcoat env-map boost): off on the Low preset. */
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
    // Keep only two draw groups: the body shell and the four tyre tubes (5 draw calls in total).
    // Every other mesh (interior, rims, lights, arches) is hidden: it is see-through anyway.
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
    for (const im of this.wheelInstSpin) im.visible = false;
    if (this.wheelInstCaliper) this.wheelInstCaliper.visible = false;
    if (this.shadowMesh) this.shadowMesh.visible = false;
  }

  /** Show / hide the whole model (body, wheels and contact shadow). */
  setVisible(on: boolean): void {
    this.bodyGroup.visible = on;
    for (const wp of this.wheelParts) wp.steer.visible = on;
    if (!this.ghostLook) {
      for (const im of this.wheelInstSpin) im.visible = on;
      if (this.wheelInstCaliper) this.wheelInstCaliper.visible = on;
    }
    if (this.shadowMesh) this.shadowMesh.visible = on && !this.ghostLook;
  }

  /** Place a ghost at a world pose with front-wheel steer (no physics state needed). */
  placeGhost(pos: THREE.Vector3, quat: THREE.Quaternion, steer: number): void {
    this.bodyGroup.position.copy(pos);
    this.bodyGroup.quaternion.copy(quat);
    const cfg = this.cfg;
    const toFront = cfg.wheelbase * (1 - cfg.frontWeight);
    const toRear = cfg.wheelbase * cfg.frontWeight;
    const hx = cfg.trackWidth * 0.5;
    const xs = [-hx, hx, -hx, hx];
    const zs = [-toFront, -toFront, toRear, toRear];
    for (let i = 0; i < 4; i++) {
      const wp = this.wheelParts[i];
      this._pos.set(xs[i], cfg.wheelRadius - cfg.cogHeight, zs[i]).applyQuaternion(quat).add(pos);
      wp.steer.position.copy(this._pos);
      if (i < 2) wp.steer.quaternion.setFromAxisAngle(UP, -steer);
      else wp.steer.quaternion.identity();
    }
  }

  // Build
  // ---------------------------------------------------------------------------------------------

  private build(): void {
    const cfg = this.cfg;
    const body = cfg.body;
    const cog = cfg.cogHeight;
    const opt = this.options;
    const D = this.disposables;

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
      color: 0x05080d,
      metalness: 0.25,
      roughness: 0.05,
      clearcoat: 1,
      envMapIntensity: 1.0,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      side: THREE.DoubleSide,
    }));
    // Windscreen: much clearer than the side glass so the cockpit view is not tinted dark
    const glassClear = sharedMat('glassClear', () => new THREE.MeshPhysicalMaterial({
      color: 0xc8d8e6,
      metalness: 0.0,
      roughness: 0.04,
      clearcoat: 1,
      envMapIntensity: 0.8,
      transparent: true,
      opacity: 0.13,
      depthWrite: false,
      side: THREE.DoubleSide,
    }));
    const carbon = sharedMat('carbon', () => new THREE.MeshStandardMaterial({ color: 0x15171b, metalness: 0.45, roughness: 0.5 }));
    const headMat = new THREE.MeshStandardMaterial({ color: 0xf6f1df, emissive: 0xfff4d6, emissiveIntensity: 1.5, roughness: 0.3 });
    this.headMat = headMat;
    this.brakeMat = new THREE.MeshStandardMaterial({ color: 0x3a0505, emissive: 0xff1a10, emissiveIntensity: 0.6, roughness: 0.35 });
    const tireMat = sharedMat('tire', () => new THREE.MeshStandardMaterial({ color: 0x121316, roughness: 0.92, side: THREE.DoubleSide }));
    const rimMat = sharedMat('rim:' + opt.wheelColor, () => new THREE.MeshStandardMaterial({ color: opt.wheelColor, metalness: 0.92, roughness: 0.24, envMapIntensity: 1.2, side: THREE.DoubleSide }));
    const rimDarkMat = sharedMat('rimDark', () => new THREE.MeshStandardMaterial({ color: 0x1b1d21, metalness: 0.7, roughness: 0.4, side: THREE.DoubleSide }));
    const discMat = sharedMat('disc', () => new THREE.MeshStandardMaterial({ color: 0x8d9196, metalness: 0.9, roughness: 0.32, side: THREE.DoubleSide }));
    const caliperMat = sharedMat('caliper:' + opt.caliperColor, () => new THREE.MeshStandardMaterial({ color: opt.caliperColor, metalness: 0.35, roughness: 0.4 }));
    const interiorMat = sharedMat('interior', () => new THREE.MeshStandardMaterial({ color: 0x1c1e22, roughness: 0.85 }));
    const seatMat = sharedMat('seat', () => new THREE.MeshStandardMaterial({ color: 0x2a2c31, roughness: 0.9 }));
    const accentMat = sharedMat('accent:' + cfg.visuals.accent, () => new THREE.MeshStandardMaterial({ color: cfg.visuals.accent, metalness: 0.4, roughness: 0.5 }));
    const dialMat = sharedMat('dial', () => new THREE.MeshStandardMaterial({ color: 0x0b0e13, roughness: 0.4, metalness: 0.3 }));
    const needleMat = sharedMat('needle', () => new THREE.MeshStandardMaterial({ color: 0xff6a2a, emissive: 0xff5a1a, emissiveIntensity: 1.2, roughness: 0.4 }));
    const stripMat = sharedMat('strip', () => new THREE.MeshStandardMaterial({ color: 0x111318, emissive: 0x66e0ff, emissiveIntensity: 0.6, roughness: 0.5 }));
    // Only the per-model materials are disposed with the model
    D.push(paint, headMat, this.brakeMat);

    // ---------- Body shell ----------
    const shape = new THREE.Shape();
    body.profile.forEach(([z, y], i) => {
      const sx = -z;
      const sy = y - cog;
      if (i === 0) shape.moveTo(sx, sy);
      else shape.lineTo(sx, sy);
    });
    shape.closePath();

    const bodyDepth = cfg.width - 0.14;
    const bodyGeo = new THREE.ExtrudeGeometry(shape, {
      depth: bodyDepth,
      bevelEnabled: true,
      bevelThickness: 0.035,
      bevelSize: 0.035,
      bevelSegments: 2,
      curveSegments: 4,
    });
    bodyGeo.translate(0, 0, -bodyDepth / 2);
    bodyGeo.rotateY(Math.PI / 2);

    // Taper the greenhouse toward the roof (tumblehome)
    const pos = bodyGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const yAbove = pos.getY(i) + cog;
      if (yAbove > body.taperStart) {
        const t = clamp((yAbove - body.taperStart) / (body.taperTop - body.taperStart), 0, 1);
        pos.setX(i, pos.getX(i) * (1 - body.taperAmount * t));
      }
    }
    pos.needsUpdate = true;
    bodyGeo.computeVertexNormals();
    const shell = new THREE.Mesh(bodyGeo, paint);
    shell.castShadow = true;
    shell.receiveShadow = true;
    this.bodyGroup.add(shell);
    this.shellMesh = shell;
    D.push(bodyGeo);

    // Extents for placing details
    let minZ = Infinity;
    let maxZ = -Infinity;
    let maxY = 0;
    for (const [z, y] of body.profile) {
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
      if (y > maxY) maxY = y;
    }
    const bevel = 0.035;
    const frontZ = minZ - bevel;
    const rearZ = maxZ + bevel;
    const topY = maxY + bevel;
    const halfWidthAt = (yAbove: number): number => {
      const t = clamp((yAbove - body.taperStart) / (body.taperTop - body.taperStart), 0, 1);
      return bodyDepth * 0.5 * (1 - body.taperAmount * t) + bevel;
    };
    /** Height of the upper body surface at a given z (m above ground). */
    const profileTopAt = (z: number): number => {
      let best = 0;
      const pts = body.profile;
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
    };

    const addBox = (
      mat: THREE.Material,
      w: number,
      h: number,
      d: number,
      x: number,
      yGround: number,
      z: number,
      rx = 0,
      cast = false,
      parent: THREE.Object3D = this.bodyGroup,
    ): THREE.Mesh => {
      const geo = new THREE.BoxGeometry(w, h, d);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, yGround - cog, z);
      m.rotation.x = rx;
      m.castShadow = cast;
      parent.add(m);
      D.push(geo);
      return m;
    };

    const addCylinder = (
      mat: THREE.Material,
      radius: number,
      length: number,
      x: number,
      yGround: number,
      z: number,
      axis: 'x' | 'y' | 'z',
      cast = false,
    ): THREE.Mesh => {
      const geo = new THREE.CylinderGeometry(radius, radius, length, 14);
      if (axis === 'z') geo.rotateX(Math.PI / 2);
      else if (axis === 'x') geo.rotateZ(Math.PI / 2);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, yGround - cog, z);
      m.castShadow = cast;
      this.bodyGroup.add(m);
      D.push(geo);
      return m;
    };

    // ---- Detachable parts and glass helpers (geometry baked into the body frame) ----
    const boxFrame = (w: number, h: number, d: number, x: number, yGround: number, z: number, rx = 0): THREE.BufferGeometry => {
      const g = new THREE.BoxGeometry(w, h, d);
      if (rx) g.rotateX(rx);
      g.translate(x, yGround - cog, z);
      return g;
    };
    const cylFrame = (radius: number, length: number, x: number, yGround: number, z: number, axis: 'x' | 'y' | 'z'): THREE.BufferGeometry => {
      const g = new THREE.CylinderGeometry(radius, radius, length, 14);
      if (axis === 'z') g.rotateX(Math.PI / 2);
      else if (axis === 'x') g.rotateZ(Math.PI / 2);
      g.translate(x, yGround - cog, z);
      return g;
    };
    // Detachable panels do not cast their own shadow (saves shadow-pass draw calls; the shell still does)
    const registerPart = (id: PartId, mat: THREE.Material, geos: THREE.BufferGeometry[], shadow = false): THREE.Mesh => {
      const merged = mergeGeometries(geos, false)!;
      for (const g of geos) g.dispose();
      merged.computeBoundingBox();
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      this.bodyGroup.add(mesh);
      this.parts.set(id, mesh);
      D.push(merged);
      return mesh;
    };

    // ---------- Glass (separate panes so the windscreen and side windows can crack and break) ----------
    const glassPane = (id: GlassId | null, w: number, h: number, d: number, x: number, yGround: number, z: number, rx = 0, mat: THREE.Material = glass): void => {
      const geo = boxFrame(w, h, d, x, yGround, z, rx);
      const mesh = new THREE.Mesh(geo, mat);
      this.bodyGroup.add(mesh);
      D.push(geo);
      if (id) this.glassMeshes[id] = mesh;
    };
    const glassPair = (a: [number, number], b: [number, number]): { w: number; len: number; ang: number; zc: number; yc: number } => {
      const dz = b[0] - a[0];
      const dy = b[1] - a[1];
      const len = Math.hypot(dz, dy);
      const zc = (a[0] + b[0]) * 0.5;
      const yc = (a[1] + b[1]) * 0.5;
      const ang = -Math.atan2(dy, dz);
      const t = clamp((yc - body.taperStart) / (body.taperTop - body.taperStart), 0, 1);
      const width = bodyDepth * (1 - body.taperAmount * t) * 0.8;
      const ny = dz / len;
      const nz = -dy / len;
      return { w: width, len, ang, zc: zc + nz * 0.014, yc: yc + ny * 0.014 };
    };
    const wsG = glassPair(body.cabin.windshieldBase, body.cabin.roofFront);
    glassPane('windscreen', wsG.w, 0.02, wsG.len * 0.96, 0, wsG.yc, wsG.zc, wsG.ang, glassClear);
    const rgG = glassPair(body.cabin.roofRear, body.cabin.rearGlassBase);
    glassPane(null, rgG.w, 0.02, rgG.len * 0.96, 0, rgG.yc, rgG.zc, rgG.ang);
    const side = body.cabin.side;
    const sideX = halfWidthAt(side.y) + 0.004;
    glassPane('sideR', 0.02, side.h, side.len, sideX, side.y, side.z);
    glassPane('sideL', 0.02, side.h, side.len, -sideX, side.y, side.z);

    // ---------- Crack overlays (hidden until a hit cracks the glass; canvas texture made lazily) ----------
    const addCrackOverlay = (id: GlassId, w: number, h: number, d: number, x: number, yGround: number, z: number, rx = 0): void => {
      const geo = boxFrame(w, h, d, x, yGround, z, rx);
      const mat = new THREE.MeshBasicMaterial({ color: 0xe6eef7, transparent: true, opacity: 0, depthWrite: false });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      mesh.renderOrder = 2;
      this.bodyGroup.add(mesh);
      D.push(geo, mat);
      this.crackOverlays[id] = { mesh, mat, canvas: null, tex: null, level: 0 };
    };
    // Slightly outside the glass panes so they never z-fight
    addCrackOverlay('windscreen', wsG.w * 0.94, 0.016, wsG.len * 0.9, 0, wsG.yc, wsG.zc, wsG.ang);
    addCrackOverlay('sideR', 0.016, side.h * 0.92, side.len * 0.92, sideX + 0.006, side.y, side.z);
    addCrackOverlay('sideL', 0.016, side.h * 0.92, side.len * 0.92, -sideX - 0.006, side.y, side.z);

    // ---------- Front end ----------
    // Grille / lower intake
    addBox(carbon, cfg.width * 0.52, 0.16, 0.09, 0, cfg.height * 0.26, frontZ - 0.015);
    // Splitter
    addBox(carbon, cfg.width * 0.94, 0.04, 0.32, 0, 0.2, frontZ + 0.24);
    // Front bumper cover (detachable part, paint colour)
    registerPart('frontBumper', paint, [boxFrame(cfg.width * 0.95, 0.2, 0.24, 0, 0.43, frontZ + 0.04)]);

    // Headlights: sit just below the top of the nose (one detachable assembly)
    void topY;
    const hlY = Math.max(0.35, profileTopAt(minZ + 0.32) - 0.13);
    const hlZ = frontZ - 0.01;
    const lampGeos: THREE.BufferGeometry[] = [];
    if (body.headlights === 'slim') {
      lampGeos.push(boxFrame(0.36, 0.065, 0.08, cfg.width * 0.3, hlY, hlZ), boxFrame(0.36, 0.065, 0.08, -cfg.width * 0.3, hlY, hlZ));
    } else if (body.headlights === 'bar') {
      lampGeos.push(boxFrame(cfg.width * 0.62, 0.06, 0.08, 0, hlY, hlZ));
    } else if (body.headlights === 'round') {
      lampGeos.push(cylFrame(0.11, 0.1, cfg.width * 0.31, hlY, hlZ, 'z'), cylFrame(0.11, 0.1, -cfg.width * 0.31, hlY, hlZ, 'z'));
    } else {
      // quad: two round lamps per side
      for (const sx of [-1, 1]) {
        lampGeos.push(cylFrame(0.085, 0.09, sx * cfg.width * 0.25, hlY, hlZ, 'z'), cylFrame(0.085, 0.09, sx * cfg.width * 0.39, hlY, hlZ, 'z'));
      }
    }
    registerPart('lights', headMat, lampGeos, false);

    // ---------- Rear end ----------
    const tlY = Math.max(0.4, profileTopAt(maxZ - 0.3) - 0.14);
    const tlZ = rearZ + 0.01;
    if (body.taillights === 'strip') {
      addBox(this.brakeMat, cfg.width * 0.72, 0.055, 0.08, 0, tlY, tlZ);
    } else if (body.taillights === 'bar') {
      addBox(this.brakeMat, 0.46, 0.08, 0.08, cfg.width * 0.29, tlY, tlZ);
      addBox(this.brakeMat, 0.46, 0.08, 0.08, -cfg.width * 0.29, tlY, tlZ);
    } else if (body.taillights === 'round') {
      for (const sx of [-1, 1]) {
        addCylinder(this.brakeMat, 0.085, 0.09, sx * cfg.width * 0.25, tlY, tlZ, 'z');
        addCylinder(this.brakeMat, 0.085, 0.09, sx * cfg.width * 0.37, tlY, tlZ, 'z');
      }
    } else {
      // triple: three slim bars per side
      for (const sx of [-1, 1]) {
        for (let k = 0; k < 3; k++) {
          addBox(this.brakeMat, 0.09, 0.07, 0.08, sx * (cfg.width * 0.24 + k * 0.11), tlY + 0.1, tlZ - 0.01);
        }
      }
    }
    // Diffuser
    addBox(carbon, cfg.width * 0.76, 0.13, 0.2, 0, cfg.height * 0.23, rearZ - 0.02);
    // Rear bumper cover (detachable part)
    registerPart('rearBumper', paint, [boxFrame(cfg.width * 0.92, 0.2, 0.22, 0, 0.43, rearZ - 0.04)]);
    // Exhaust
    const exY = cfg.height * 0.21;
    if (body.exhaust.side) {
      addCylinder(carbon, 0.05, 0.16, cfg.width * 0.5 + 0.02, 0.28, 0.3, 'x');
    } else {
      const n = body.exhaust.pipes;
      const xs = n === 1 ? [cfg.width * 0.3] : n === 2 ? [-cfg.width * 0.24, cfg.width * 0.24] : [-cfg.width * 0.32, -cfg.width * 0.22, cfg.width * 0.22, cfg.width * 0.32];
      for (const x of xs) addCylinder(discMat, 0.045, 0.16, x, exY, rearZ + 0.02, 'z');
    }

    // ---------- Wing / spoiler (detachable part) ----------
    const deckY = body.cabin.rearGlassBase[1];
    if (body.wing === 'lip') {
      registerPart('spoiler', paint, [boxFrame(cfg.width * 0.7, 0.04, 0.16, 0, deckY + 0.04, body.cabin.rearGlassBase[0] + 0.36, 0.1)]);
    } else if (body.wing === 'wing') {
      const wy = deckY + 0.2;
      const wz = rearZ - 0.3;
      registerPart('spoiler', carbon, [
        boxFrame(cfg.width * 0.82, 0.035, 0.26, 0, wy, wz, 0.1),
        boxFrame(0.04, 0.2, 0.12, cfg.width * 0.28, wy - 0.1, wz),
        boxFrame(0.04, 0.2, 0.12, -cfg.width * 0.28, wy - 0.1, wz),
      ]);
    } else if (body.wing === 'bigWing') {
      const wy = body.cabin.roofRear[1] + 0.1;
      const wz = rearZ - 0.22;
      registerPart('spoiler', carbon, [
        boxFrame(cfg.width * 0.92, 0.04, 0.36, 0, wy, wz, 0.12),
        boxFrame(0.035, wy - deckY - 0.05, 0.14, cfg.width * 0.3, (wy + deckY) * 0.5, wz),
        boxFrame(0.035, wy - deckY - 0.05, 0.14, -cfg.width * 0.3, (wy + deckY) * 0.5, wz),
        boxFrame(0.025, 0.17, 0.42, cfg.width * 0.47, wy, wz),
        boxFrame(0.025, 0.17, 0.42, -cfg.width * 0.47, wy, wz),
      ]);
    }

    // ---------- Bonnet overlay (detachable panel; same paint as the shell) ----------
    {
      const z0 = minZ + 0.38;
      const z1 = body.cabin.windshieldBase[0] - 0.07;
      const y0 = profileTopAt(z0) + 0.02;
      const y1 = profileTopAt(z1) + 0.02;
      const len = Math.hypot(z1 - z0, y1 - y0);
      const rx = -Math.atan2(y1 - y0, z1 - z0);
      registerPart('bonnet', paint, [boxFrame(cfg.width * 0.76, 0.03, len, 0, (y0 + y1) * 0.5, (z0 + z1) * 0.5, rx)]);
    }

    // ---------- Details ----------
    // Side skirts
    addBox(carbon, 0.05, 0.1, cfg.wheelbase * 0.78, cfg.width * 0.5 - 0.01, 0.19, 0);
    addBox(carbon, 0.05, 0.1, cfg.wheelbase * 0.78, -(cfg.width * 0.5 - 0.01), 0.19, 0);
    // Side intakes (ahead of the rear wheels)
    const toFront = cfg.wheelbase * (1 - cfg.frontWeight);
    const toRear = cfg.wheelbase * cfg.frontWeight;
    addBox(carbon, 0.04, 0.16, 0.36, cfg.width * 0.5 - 0.01, 0.52, toRear - 0.95);
    addBox(carbon, 0.04, 0.16, 0.36, -(cfg.width * 0.5 - 0.01), 0.52, toRear - 0.95);
    // Mirrors (separate detachable parts)
    const mirrorX = halfWidthAt(body.cabin.windshieldBase[1]) + 0.06;
    registerPart('mirrorR', accentMat, [boxFrame(0.14, 0.06, 0.1, mirrorX, body.cabin.windshieldBase[1] + 0.04, body.cabin.windshieldBase[0] - 0.16)], false);
    registerPart('mirrorL', accentMat, [boxFrame(0.14, 0.06, 0.1, -mirrorX, body.cabin.windshieldBase[1] + 0.04, body.cabin.windshieldBase[0] - 0.16)], false);
    // Hood scoop (muscle car)
    if (body.scoop) {
      const hoodZ = (minZ + body.cabin.windshieldBase[0]) * 0.5;
      const hoodY = profileTopAt(hoodZ + 0.1);
      addBox(carbon, cfg.width * 0.32, 0.09, 0.56, 0, hoodY + 0.035, hoodZ + 0.1, -0.05, true);
      addBox(carbon, cfg.width * 0.26, 0.06, 0.08, 0, hoodY + 0.078, hoodZ - 0.12);
    }

    // ---------- Wheel arches ----------
    const archGeo = new THREE.TorusGeometry(cfg.wheelRadius * 1.16, 0.03, 6, 18, Math.PI);
    archGeo.rotateY(Math.PI / 2);
    D.push(archGeo);
    for (const sx of [-1, 1]) {
      for (const z of [-toFront, toRear]) {
        const arch = new THREE.Mesh(archGeo, carbon);
        arch.position.set(sx * (cfg.width * 0.5 - 0.03), cfg.wheelRadius - cog, z);
        this.bodyGroup.add(arch);
      }
    }

    // ---------- Cockpit interior ----------
    const cab = body.cabin;
    const cabZMid = (cab.windshieldBase[0] + cab.roofRear[0]) * 0.5;
    const dashY = cab.windshieldBase[1] - 0.15;
    const dashZ = cab.windshieldBase[0] + 0.17;
    const driverX = -cfg.width * 0.17;
    const seatZ = cabZMid + 0.42;
    const roofZ0 = cab.roofFront[0];
    const roofZ1 = cab.roofRear[0];
    const roofTopY = Math.max(cab.roofFront[1], cab.roofRear[1]);
    const cabinW = (y: number): number => Math.max(0.62, halfWidthAt(y) * 2 - 0.16);

    // Floor and centre tunnel
    addBox(interiorMat, cabinW(0.4) - 0.08, 0.04, 1.9, 0, 0.3, cabZMid + 0.2);
    addBox(interiorMat, 0.18, 0.26, 1.2, 0, 0.45, cabZMid + 0.25);
    // Dashboard: main beam, padded top, lower fascia and accent strip
    addBox(interiorMat, cabinW(dashY + 0.1), 0.16, 0.36, 0, dashY, dashZ);
    addBox(interiorMat, cabinW(dashY + 0.14), 0.05, 0.44, 0, dashY + 0.1, dashZ + 0.03);
    addBox(interiorMat, cabinW(0.6) - 0.06, 0.26, 0.08, 0, 0.52, dashZ + 0.16);
    addBox(accentMat, cabinW(dashY + 0.05) - 0.14, 0.014, 0.02, 0, dashY + 0.055, dashZ + 0.215);
    // Centre screen, angled a little toward the driver
    addBox(dialMat, 0.2, 0.11, 0.012, 0, dashY + 0.085, dashZ + 0.205, -0.22);
    // Binnacle hood over the dials (top + side cheeks)
    addBox(interiorMat, 0.42, 0.028, 0.24, driverX, dashY + 0.17, dashZ + 0.08);
    addBox(interiorMat, 0.028, 0.09, 0.2, driverX - 0.2, dashY + 0.125, dashZ + 0.08);
    addBox(interiorMat, 0.028, 0.09, 0.2, driverX + 0.2, dashY + 0.125, dashZ + 0.08);

    // Roof headliner, windscreen header and A-pillars (close the cabin in from the inside)
    const roofAng = -Math.atan2(cab.roofRear[1] - cab.roofFront[1], roofZ1 - roofZ0);
    addBox(interiorMat, cabinW(roofTopY - 0.08), 0.03, roofZ1 - roofZ0 + 0.52, 0, (cab.roofFront[1] + cab.roofRear[1]) * 0.5 - 0.06, (roofZ0 + roofZ1) * 0.5 + 0.1, roofAng);
    addBox(interiorMat, cabinW(cab.roofFront[1] - 0.06), 0.05, 0.12, 0, cab.roofFront[1] - 0.055, roofZ0 + 0.02);
    {
      const dy = cab.roofFront[1] - cab.windshieldBase[1];
      const dz = cab.roofFront[0] - cab.windshieldBase[0];
      const len = Math.hypot(dy, dz);
      const ang = -Math.atan2(dy, dz);
      const yMid = (cab.roofFront[1] + cab.windshieldBase[1]) * 0.5;
      const zMid = (cab.roofFront[0] + cab.windshieldBase[0]) * 0.5;
      const xm = Math.max(0.5, halfWidthAt(yMid) - 0.05);
      for (const sx of [-1, 1]) {
        addBox(interiorMat, 0.07, 0.06, len + 0.04, sx * xm, yMid, zMid, ang);
      }
    }
    // Door cards with armrests and window sills
    for (const sx of [-1, 1]) {
      const dx = Math.max(0.55, halfWidthAt(0.72) - 0.06);
      addBox(interiorMat, 0.035, 0.36, 1.35, sx * dx, 0.62, cabZMid + 0.25);
      addBox(interiorMat, 0.09, 0.05, 0.5, sx * (dx - 0.05), 0.79, cabZMid + 0.28);
      addBox(interiorMat, 0.04, 0.13, 1.35, sx * (dx - 0.005), 0.84, cabZMid + 0.25);
    }
    // Rear bulkhead behind the seats, and the rear-view mirror on the header
    addBox(interiorMat, cabinW(0.9), 0.72, 0.05, 0, 0.7, seatZ + 0.62);
    addBox(interiorMat, 0.025, 0.06, 0.03, 0, cab.roofFront[1] - 0.09, roofZ0 + 0.16);
    addBox(interiorMat, 0.25, 0.07, 0.03, 0, cab.roofFront[1] - 0.13, roofZ0 + 0.17);
    addBox(dialMat, 0.22, 0.05, 0.008, 0, cab.roofFront[1] - 0.13, roofZ0 + 0.15);

    // Gauges: two dials with needles (tachometer left, speedometer right), on top of the dash face
    const dialGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.014, 20);
    dialGeo.rotateX(Math.PI / 2);
    D.push(dialGeo);
    const needleGeo = new THREE.BoxGeometry(0.006, 0.054, 0.005);
    needleGeo.translate(0, 0.023, 0);
    D.push(needleGeo);
    const dialY = dashY + 0.085;
    const dialZ = dashZ + 0.195;
    const makeDial = (x: number): THREE.Group => {
      const face = new THREE.Mesh(dialGeo, dialMat);
      face.position.set(x, dialY - cog, dialZ);
      this.bodyGroup.add(face);
      const pivot = new THREE.Group();
      pivot.position.set(x, dialY - cog, dialZ + 0.009);
      const needle = new THREE.Mesh(needleGeo, needleMat);
      pivot.add(needle);
      this.bodyGroup.add(pivot);
      return pivot;
    };
    this.tachNeedle = makeDial(driverX - 0.075);
    this.speedNeedle = makeDial(driverX + 0.075);

    // Centre console and gear lever
    addBox(interiorMat, 0.22, 0.24, 1.05, 0, 0.44, dashZ + 0.55);
    addCylinder(accentMat, 0.014, 0.16, 0, 0.62, dashZ + 0.28, 'y');
    const knobGeo = new THREE.SphereGeometry(0.028, 12, 8);
    D.push(knobGeo);
    const knob = new THREE.Mesh(knobGeo, accentMat);
    knob.position.set(0, 0.71 - cog, dashZ + 0.28);
    this.bodyGroup.add(knob);

    // Seats (the driver seat lines up with the driver's eye)
    for (const sx of [-1, 1]) {
      const seatX = sx < 0 ? driverX : cfg.width * 0.18;
      addBox(seatMat, 0.46, 0.12, 0.52, seatX, 0.44, seatZ);
      addBox(seatMat, 0.46, 0.62, 0.1, seatX, 0.74, seatZ + 0.26, 0.18);
      addBox(seatMat, 0.25, 0.16, 0.09, seatX, 1.03, seatZ + 0.32, 0.18);
      addBox(accentMat, 0.05, 0.46, 0.014, seatX, 0.78, seatZ + 0.2, 0.18);
    }

    // Steering wheel (tilted column; the inner group turns with the steering angle)
    const wheelY = dashY + 0.045;
    const wheelZ = dashZ + 0.24;
    const tilt = new THREE.Group();
    tilt.position.set(driverX, wheelY - cog, wheelZ);
    tilt.rotation.x = 0.3;
    const sw = new THREE.Group();
    tilt.add(sw);
    const rimGeo = new THREE.TorusGeometry(0.175, 0.024, 8, 24);
    D.push(rimGeo);
    sw.add(new THREE.Mesh(rimGeo, interiorMat));
    const hubGeo = new THREE.CylinderGeometry(0.05, 0.05, 0.04, 12);
    hubGeo.rotateX(Math.PI / 2);
    D.push(hubGeo);
    sw.add(new THREE.Mesh(hubGeo, accentMat));
    const spokeH = new THREE.BoxGeometry(0.32, 0.03, 0.02);
    const spokeV = new THREE.BoxGeometry(0.03, 0.15, 0.02);
    D.push(spokeH, spokeV);
    sw.add(new THREE.Mesh(spokeH, interiorMat));
    const sv = new THREE.Mesh(spokeV, interiorMat);
    sv.position.y = -0.09;
    sw.add(sv);
    this.bodyGroup.add(tilt);
    // Column shroud from the dash to the wheel hub
    addBox(interiorMat, 0.11, 0.1, 0.28, driverX, wheelY - 0.025, wheelZ - 0.17, 0.3);
    this.steeringWheel = sw;

    // Small instrument glow for the footwell
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.012, 0.012), stripMat);
    strip.position.set(0, dashY - 0.06 - cog, dashZ - 0.12);
    this.bodyGroup.add(strip);
    D.push(strip.geometry);

    this.scene.add(this.bodyGroup);

    // Merge the static body parts by material: interior, glass, carbon, lights, seats and
    // trim each become one mesh. The shell (damage dents), the cracked glass overlay, the two
    // gauge needles and the steering wheel keep their own objects because they animate.
    {
      const keepMeshes = new Set<THREE.Mesh>();
      if (this.shellMesh) keepMeshes.add(this.shellMesh);
      // Glass panes, crack overlays and detachable parts stay separate objects
      for (const id of GLASS_IDS) {
        const gm = this.glassMeshes[id];
        if (gm) keepMeshes.add(gm);
        const ov = this.crackOverlays[id];
        if (ov) keepMeshes.add(ov.mesh);
      }
      for (const mesh of this.parts.values()) keepMeshes.add(mesh);
      const exclude = new Set<THREE.Object3D>();
      if (this.tachNeedle) exclude.add(this.tachNeedle);
      if (this.speedNeedle) exclude.add(this.speedNeedle);
      if (this.steeringWheel) exclude.add(this.steeringWheel.parent ?? this.steeringWheel);
      this.mergeStatic(this.bodyGroup, keepMeshes, exclude);
      if (this.steeringWheel) this.mergeStatic(this.steeringWheel, new Set(), new Set());
    }

    // ---------- Wheels ----------
    const r = cfg.wheelRadius;
    const widths = [cfg.wheelWidthFront, cfg.wheelWidthFront, cfg.wheelWidthRear, cfg.wheelWidthRear];
    const hx = cfg.trackWidth * 0.5;
    const xs = [-hx, hx, -hx, hx];
    for (let i = 0; i < 4; i++) {
      const width = widths[i];
      const w2 = width * 0.5;
      const steer = new THREE.Group();
      const spinner = new THREE.Group();
      steer.add(spinner);
      // Local +X is the outside face of the wheel (flipped for the left side)
      const outer = new THREE.Group();
      if (xs[i] < 0) outer.rotation.y = Math.PI;
      spinner.add(outer);
      const push = (geo: THREE.BufferGeometry): THREE.BufferGeometry => {
        D.push(geo);
        return geo;
      };

      // Tyre: open tread tube plus two sidewall rings, so the rim stays visible
      const tread = push(new THREE.CylinderGeometry(r, r, width, 28, 1, true));
      tread.rotateZ(Math.PI / 2);
      const treadMesh = new THREE.Mesh(tread, tireMat);
      treadMesh.castShadow = true;
      outer.add(treadMesh);
      this.tireMeshes.push(treadMesh);
      for (const s of [1, -1]) {
        const wall = push(new THREE.RingGeometry(r * 0.68, r, 28));
        wall.rotateY((s * Math.PI) / 2);
        const m = new THREE.Mesh(wall, tireMat);
        m.position.x = s * w2;
        outer.add(m);
      }

      // Brake disc spins with the wheel
      const discGeo = push(new THREE.CylinderGeometry(r * 0.56, r * 0.56, 0.035, 20));
      discGeo.rotateZ(Math.PI / 2);
      outer.add(new THREE.Mesh(discGeo, discMat));

      // Rim barrel (thin open tube) and lips
      const barrelGeo = push(new THREE.CylinderGeometry(r * 0.7, r * 0.7, width * 0.9, 24, 1, true));
      barrelGeo.rotateZ(Math.PI / 2);
      outer.add(new THREE.Mesh(barrelGeo, rimDarkMat));
      for (const s of [1, -1]) {
        const lipGeo = push(new THREE.TorusGeometry(r * 0.69, 0.02, 6, 24));
        lipGeo.rotateY(Math.PI / 2);
        const lip = new THREE.Mesh(lipGeo, rimMat);
        lip.position.x = s * w2 * 0.9;
        outer.add(lip);
      }

      if (opt.wheelStyle === 'dish') {
        const faceGeo = push(new THREE.CylinderGeometry(r * 0.67, r * 0.67, width * 0.4, 24));
        faceGeo.rotateZ(Math.PI / 2);
        const face = new THREE.Mesh(faceGeo, rimMat);
        face.position.x = w2 * 0.32;
        outer.add(face);
        const capGeo = push(new THREE.CylinderGeometry(r * 0.24, r * 0.24, width * 0.46, 16));
        capGeo.rotateZ(Math.PI / 2);
        const cap = new THREE.Mesh(capGeo, rimDarkMat);
        cap.position.x = w2 * 0.34;
        outer.add(cap);
      } else {
        // Open spoke design: hub and spokes in the wheel plane
        const hubGeo = push(new THREE.CylinderGeometry(r * 0.19, r * 0.19, width * 0.5, 14));
        hubGeo.rotateZ(Math.PI / 2);
        const hub = new THREE.Mesh(hubGeo, rimMat);
        hub.position.x = w2 * 0.28;
        outer.add(hub);
        const count = opt.wheelStyle === 'star' ? 5 : 10;
        const spokeGeo = push(new THREE.BoxGeometry(width * 0.32, r * 0.52, count === 5 ? 0.075 : 0.04));
        spokeGeo.translate(0, r * 0.36, 0);
        for (let k = 0; k < count; k++) {
          const holder = new THREE.Group();
          holder.rotation.x = (k / count) * Math.PI * 2;
          const spoke = new THREE.Mesh(spokeGeo, rimMat);
          spoke.position.x = w2 * 0.26;
          holder.add(spoke);
          outer.add(holder);
        }
      }

      // Caliper stays upright on the steering group (does not spin)
      const calGeo = push(new THREE.BoxGeometry(Math.min(width * 0.42, 0.08), r * 0.34, r * 0.36));
      const caliper = new THREE.Mesh(calGeo, caliperMat);
      caliper.position.set(Math.sign(xs[i]) * w2 * 0.5, r * 0.34, 0);
      steer.add(caliper);

      // Merge the spinning wheel parts by material (tyre tread stays separate for the ghost)
      this.mergeStatic(outer, new Set<THREE.Mesh>([treadMesh]), new Set());

      this.scene.add(steer);
      this.wheelParts.push({ steer, spinner, outer, caliper });
    }

    // ---------- Contact shadow (soft blob under the car; the real shadow map fades at speed) ----------
    const shadowTex = sharedMat('contactShadowTex', makeContactShadowTexture as unknown as () => THREE.Material) as unknown as THREE.Texture;
    const shadowGeo = new THREE.PlaneGeometry(cfg.width * 1.6, cfg.length * 1.14);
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

    this.buildWheelInstances();
  }

  /**
   * Draw the four wheels with one InstancedMesh per wheel material instead of ~6 meshes per
   * corner. Geometry, materials, transforms and shadow flags are the same as the per-wheel
   * meshes, which stay in the scene (hidden) for the ghost look.
   */
  private buildWheelInstances(): void {
    const ref = this.wheelParts[0];
    if (!ref) return;
    type Bucket = { mat: THREE.Material; geos: THREE.BufferGeometry[]; cast: boolean; recv: boolean };
    const buckets = new Map<string, Bucket>();
    const addGeo = (mat: THREE.Material, geo: THREE.BufferGeometry, cast: boolean, recv: boolean): void => {
      const key = mat.uuid + '|' + (cast ? 1 : 0) + '|' + (recv ? 1 : 0);
      let b = buckets.get(key);
      if (!b) {
        b = { mat, geos: [], cast, recv };
        buckets.set(key, b);
      }
      b.geos.push(geo);
    };
    ref.outer.updateMatrix();
    const outerM = ref.outer.matrix;
    const tmp = new THREE.Matrix4();
    for (const child of ref.outer.children) {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh || Array.isArray(mesh.material)) continue;
      mesh.updateMatrix();
      const g = mesh.geometry.clone();
      g.applyMatrix4(tmp.multiplyMatrices(outerM, mesh.matrix));
      addGeo(mesh.material as THREE.Material, g, mesh.castShadow, mesh.receiveShadow);
    }
    for (const { mat, geos, cast, recv } of buckets.values()) {
      const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
      if (geos.length > 1) for (const g of geos) g.dispose();
      if (!merged) continue;
      merged.computeBoundingSphere();
      const im = new THREE.InstancedMesh(merged, mat, 4);
      im.castShadow = cast;
      im.receiveShadow = recv;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.name = 'wheelInst';
      this.scene.add(im);
      this.wheelInstSpin.push(im);
      this.wheelInstHandles.push(merged, im);
    }
    // Caliper (does not spin, stays upright on the steering group)
    const cal = ref.caliper;
    if (cal && !Array.isArray(cal.material)) {
      const geo = cal.geometry.clone();
      geo.computeBoundingSphere();
      const im = new THREE.InstancedMesh(geo, cal.material as THREE.Material, 4);
      im.castShadow = cal.castShadow;
      im.receiveShadow = cal.receiveShadow;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.name = 'caliperInst';
      this.scene.add(im);
      this.wheelInstCaliper = im;
      this.wheelInstHandles.push(geo, im);
    }
    for (const wp of this.wheelParts) {
      wp.spinner.visible = false;
      wp.caliper.visible = false;
    }
    this.updateWheelInstances();
  }

  /** Refresh the instanced wheel matrices from the steering / spinning groups. */
  private updateWheelInstances(): void {
    if (this.ghostLook || (this.wheelInstSpin.length === 0 && !this.wheelInstCaliper)) return;
    for (let i = 0; i < 4; i++) {
      const wp = this.wheelParts[i];
      if (!wp) continue;
      _mSteer.compose(wp.steer.position, wp.steer.quaternion, ONE_SCALE);
      _mSpin.makeRotationX(wp.spinner.rotation.x);
      _mInst.multiplyMatrices(_mSteer, _mSpin);
      // The merged wheel geometry was baked from the left wheel (outer group flipped 180 deg about Y).
      // Right-side wheels (indices 1 and 3) must cancel that flip so their rim faces point outward.
      if (i === 1 || i === 3) _mInst.multiply(_mFlipY);
      for (const im of this.wheelInstSpin) im.setMatrixAt(i, _mInst);
      if (this.wheelInstCaliper) {
        _mCali.makeTranslation(wp.caliper.position.x, wp.caliper.position.y, wp.caliper.position.z);
        _mInst.multiplyMatrices(_mSteer, _mCali);
        this.wheelInstCaliper.setMatrixAt(i, _mInst);
      }
    }
    for (const im of this.wheelInstSpin) {
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();
    }
    if (this.wheelInstCaliper) {
      this.wheelInstCaliper.instanceMatrix.needsUpdate = true;
      this.wheelInstCaliper.computeBoundingSphere();
    }
  }



  // ---------------------------------------------------------------------------------------------
  // Damage visuals
  // ---------------------------------------------------------------------------------------------

  /**
   * Legacy whole-car call: broken headlights from 65 % overall damage. Body dents, glass and
   * detached parts are driven by `applyHit` (panel-aware).
   */
  setDamage(damage: number): void {
    const d = Math.max(0, Math.min(1, damage));
    if (Math.abs(d - this.damageApplied) < 0.008) return;
    this.damageApplied = d;
    if (this.headMat) {
      const k = Math.max(0, Math.min(1, (d - 0.65) / 0.3));
      this.headMat.emissiveIntensity = 1.5 * (1 - k * 0.92);
      if (k > 0.5) this.headMat.color.setHex(0x35352f);
    }
  }

  /**
   * Panel-aware hit: dent the shell around the contact point (permanent, adds up), grow the
   * glass cracks / break the glass, and return the parts that came off (cloned geometry and
   * material for the debris physics system).
   */
  applyHit(hit: HitInfo, res: HitResult, condition: VehicleCondition): DetachedPartSpec[] {
    this.deformShell(hit);
    this.updateGlass(condition);
    return this.detachParts(res.detached);
  }

  /** Tessellate the shell once, on the first hit, so a local dent has vertices to move. */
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
    // Split long triangles at their edge midpoints (two passes): vertices stay on the surface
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

  /** Push shell vertices near the hit point along the impact direction (permanent, capped). */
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
      // Cap the total displacement from the original surface so panels never turn inside out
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

  /** Progressive glass cracks (redrawn canvas at growing levels) and broken panes. */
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

  /** Hide the detached part on the car and hand a copy to the debris physics system. */
  private detachParts(ids: PartId[]): DetachedPartSpec[] {
    const out: DetachedPartSpec[] = [];
    for (const id of ids) {
      if (this.partDetachedApplied.has(id)) continue;
      const mesh = this.parts.get(id);
      if (!mesh) continue;
      this.partDetachedApplied.add(id);
      mesh.visible = false;
      out.push({
        id,
        geometry: (mesh.geometry as THREE.BufferGeometry).clone(),
        material: (mesh.material as THREE.Material).clone(),
      });
    }
    return out;
  }

  /** True when a detachable part is still on the car (tests / telemetry). */
  hasPart(id: PartId): boolean {
    return !this.partDetachedApplied.has(id);
  }

  /** True when a glass pane is still on the car (tests / telemetry). */
  glassIntact(id: GlassId): boolean {
    return !this.glassBrokenApplied[id];
  }

  // ---------------------------------------------------------------------------------------------
  // Update
  // ---------------------------------------------------------------------------------------------

  /** Place the model at rest on flat ground (used by the garage studio where there is no physics). */
  showStatic(): void {
    const cfg = this.cfg;
    const toFront = cfg.wheelbase * (1 - cfg.frontWeight);
    const toRear = cfg.wheelbase * cfg.frontWeight;
    const hx = cfg.trackWidth * 0.5;
    const xs = [-hx, hx, -hx, hx];
    const zs = [-toFront, -toFront, toRear, toRear];
    this.bodyGroup.position.set(0, cfg.cogHeight, 0);
    this.bodyGroup.quaternion.identity();
    for (let i = 0; i < 4; i++) {
      const wp = this.wheelParts[i];
      wp.steer.position.set(xs[i], cfg.wheelRadius, zs[i]);
      wp.steer.quaternion.identity();
      wp.spinner.rotation.x = 0;
    }
    if (this.tachNeedle) this.tachNeedle.rotation.z = -0.65;
    if (this.speedNeedle) this.speedNeedle.rotation.z = -0.65;
    if (this.steeringWheel) this.steeringWheel.rotation.z = 0;
    if (this.shadowMesh) {
      this.shadowMesh.position.set(0, 0.03, 0);
      this.shadowMesh.rotation.y = 0;
    }
    this.updateWheelInstances();
  }

  /** Sync the 3D model with the interpolated physics state. */
  /** All scene roots that belong to this car (profiler category attribution). */
  profilingRoots(): THREE.Object3D[] {
    const roots: THREE.Object3D[] = [this.bodyGroup];
    for (const wp of this.wheelParts) roots.push(wp.steer);
    if (this.shadowMesh) roots.push(this.shadowMesh);
    for (const im of this.wheelInstSpin) roots.push(im);
    if (this.wheelInstCaliper) roots.push(this.wheelInstCaliper);
    return roots;
  }

  update(alpha: number, car: Car, braking: boolean, speedKmh: number): void {
    car.interpolatePose(alpha, this._pos, this._wheelQ);
    this.bodyGroup.position.copy(this._pos);
    this.bodyGroup.quaternion.copy(this._wheelQ);

    for (let i = 0; i < 4; i++) {
      const wp = this.wheelParts[i];
      car.interpolateWheelCenter(i, alpha, wp.steer.position);
      car.interpolateWheelAngles(i, alpha, _angles);
      // Only the front axle (wheel indices 0, 1) may steer; the rear wheels always stay straight.
      const steerVis = i < 2 ? _angles.steer : 0;
      if (steerVis === 0) wp.steer.quaternion.identity();
      else {
        _qYaw.setFromAxisAngle(UP, -steerVis);
        wp.steer.quaternion.copy(_qYaw);
      }
      wp.spinner.rotation.x = -_angles.spin;
    }

    const target = braking ? 3.2 : 0.6;
    this.brakeMat.emissiveIntensity += (target - this.brakeMat.emissiveIntensity) * 0.35;

    if (this.shadowMesh) {
      this.shadowMesh.position.set(this._pos.x, this._pos.y - this.cfg.cogHeight + 0.035, this._pos.z);
      _shadowFwd.set(0, 0, -1).applyQuaternion(this._wheelQ);
      this.shadowMesh.rotation.y = Math.atan2(-_shadowFwd.x, -_shadowFwd.z);
    }

    // Cockpit gauges and steering wheel
    const rpm = car.drivetrain.rpm;
    const redline = this.cfg.engine.redlineRpm;
    if (this.tachNeedle) {
      this.tachNeedle.rotation.z = -(0.65 + clamp(rpm / redline, 0, 1.05) * 4.3);
    }
    if (this.speedNeedle) {
      this.speedNeedle.rotation.z = -(0.65 + clamp(speedKmh / 320, 0, 1.05) * 4.3);
    }
    if (this.steeringWheel) {
      this.steeringWheel.rotation.z = -car.steerAngle * 5.2;
    }
    this.updateWheelInstances();
  }

  /**
   * Merge all mesh descendants of `root` (except the keep set and excluded subtrees) by material
   * into one mesh per material. Geometry is transformed into `root` space, so the result looks
   * the same while it costs far fewer draw calls.
   */
  private mergeStatic(root: THREE.Object3D, keep: Set<THREE.Mesh>, exclude: Set<THREE.Object3D>): void {
    root.updateMatrixWorld(true);
    const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert();
    interface Bucket {
      meshes: THREE.Mesh[];
      mats: THREE.Matrix4[];
      cast: boolean;
      recv: boolean;
    }
    // Split by material and shadow flags, so the shadow pass draws the same parts as before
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
      const geos = b.meshes.map((m, i) => {
        const g = m.geometry.clone();
        g.applyMatrix4(b.mats[i]);
        return g;
      });
      const merged = mergeGeometries(geos, false);
      for (const g of geos) g.dispose();
      if (!merged) continue;
      merged.computeBoundingSphere();
      merged.computeBoundingBox();
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = b.cast;
      mesh.receiveShadow = b.recv;
      mesh.matrixAutoUpdate = false;
      for (const m of b.meshes) m.parent?.remove(m);
      // Original geometries stay in `disposables` and are freed with the model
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
    for (const h of this.wheelInstHandles) h.dispose();
    this.wheelInstHandles = [];
    for (const im of this.wheelInstSpin) this.scene.remove(im);
    this.wheelInstSpin = [];
    if (this.wheelInstCaliper) this.scene.remove(this.wheelInstCaliper);
    this.wheelInstCaliper = null;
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
  }

  dispose(): void {
    this.clear();
  }
}
