import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { makeContactShadowTexture, makeCrackTexture } from '../fx/Textures';
import type { Car } from './Car';
import type { CarConfig, RimStyle } from './CarConfig';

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
}

export class CarModel {
  readonly bodyGroup = new THREE.Group();
  private paintMat: THREE.MeshPhysicalMaterial | null = null;
  private ghostMats: THREE.Material[] = [];
  private ghostLook = false;
  private readonly tireMeshes: THREE.Mesh[] = [];
  private wheelParts: WheelParts[] = [];
  private brakeMat!: THREE.MeshStandardMaterial;
  private shadowMesh: THREE.Mesh | null = null;
  // Damage visuals
  private headMat: THREE.MeshStandardMaterial | null = null;
  private shellMesh: THREE.Mesh | null = null;
  private shellOrig: Float32Array | null = null;
  private crackMesh: THREE.Mesh | null = null;
  private crackMat: THREE.MeshBasicMaterial | null = null;
  private damageApplied = -1;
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
    for (const wp of this.wheelParts) walk(wp.steer);
    if (this.shadowMesh) this.shadowMesh.visible = false;
  }

  /** Show / hide the whole model (body, wheels and contact shadow). */
  setVisible(on: boolean): void {
    this.bodyGroup.visible = on;
    for (const wp of this.wheelParts) wp.steer.visible = on;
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
    this.shellOrig = (bodyGeo.attributes.position.array as Float32Array).slice();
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
    ): THREE.Mesh => {
      const geo = new THREE.BoxGeometry(w, h, d);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, yGround - cog, z);
      m.rotation.x = rx;
      m.castShadow = cast;
      this.bodyGroup.add(m);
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

    // ---------- Glass ----------
    const placeGlass = (a: [number, number], b: [number, number]): void => {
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
      addBox(glass, width, 0.02, len * 0.96, 0, yc + ny * 0.014, zc + nz * 0.014, ang);
    };
    placeGlass(body.cabin.windshieldBase, body.cabin.roofFront);
    placeGlass(body.cabin.roofRear, body.cabin.rearGlassBase);
    const side = body.cabin.side;
    const sideX = halfWidthAt(side.y) + 0.004;
    addBox(glass, 0.02, side.h, side.len, sideX, side.y, side.z);
    addBox(glass, 0.02, side.h, side.len, -sideX, side.y, side.z);

    // ---------- Cracked windscreen overlay (hidden until the car takes damage) ----------
    {
      const a = body.cabin.windshieldBase;
      const b = body.cabin.roofFront;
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
      const crackTex = sharedMat('crackTex', makeCrackTexture as unknown as () => THREE.Material) as unknown as THREE.Texture;
      const crackMat = new THREE.MeshBasicMaterial({
        map: crackTex,
        color: 0xe6eef7,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const crack = addBox(crackMat, width * 0.94, 0.02, len * 0.9, 0, yc + ny * 0.03, zc + nz * 0.03, ang);
      crack.visible = false;
      crack.renderOrder = 2;
      this.crackMesh = crack;
      this.crackMat = crackMat;
      D.push(crackMat);
    }

    // ---------- Front end ----------
    // Grille / lower intake
    addBox(carbon, cfg.width * 0.52, 0.16, 0.09, 0, cfg.height * 0.26, frontZ - 0.015);
    // Splitter
    addBox(carbon, cfg.width * 0.94, 0.04, 0.32, 0, 0.2, frontZ + 0.24);

    // Headlights: sit just below the top of the nose
    void topY;
    const hlY = Math.max(0.35, profileTopAt(minZ + 0.32) - 0.13);
    const hlZ = frontZ - 0.01;
    if (body.headlights === 'slim') {
      addBox(headMat, 0.36, 0.065, 0.08, cfg.width * 0.3, hlY, hlZ);
      addBox(headMat, 0.36, 0.065, 0.08, -cfg.width * 0.3, hlY, hlZ);
    } else if (body.headlights === 'bar') {
      addBox(headMat, cfg.width * 0.62, 0.06, 0.08, 0, hlY, hlZ);
    } else if (body.headlights === 'round') {
      addCylinder(headMat, 0.11, 0.1, cfg.width * 0.31, hlY, hlZ, 'z');
      addCylinder(headMat, 0.11, 0.1, -cfg.width * 0.31, hlY, hlZ, 'z');
    } else {
      // quad: two round lamps per side
      for (const sx of [-1, 1]) {
        addCylinder(headMat, 0.085, 0.09, sx * cfg.width * 0.25, hlY, hlZ, 'z');
        addCylinder(headMat, 0.085, 0.09, sx * cfg.width * 0.39, hlY, hlZ, 'z');
      }
    }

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
    // Exhaust
    const exY = cfg.height * 0.21;
    if (body.exhaust.side) {
      addCylinder(carbon, 0.05, 0.16, cfg.width * 0.5 + 0.02, 0.28, 0.3, 'x');
    } else {
      const n = body.exhaust.pipes;
      const xs = n === 1 ? [cfg.width * 0.3] : n === 2 ? [-cfg.width * 0.24, cfg.width * 0.24] : [-cfg.width * 0.32, -cfg.width * 0.22, cfg.width * 0.22, cfg.width * 0.32];
      for (const x of xs) addCylinder(discMat, 0.045, 0.16, x, exY, rearZ + 0.02, 'z');
    }

    // ---------- Wing / spoiler ----------
    const deckY = body.cabin.rearGlassBase[1];
    if (body.wing === 'lip') {
      addBox(paint, cfg.width * 0.7, 0.04, 0.16, 0, deckY + 0.04, body.cabin.rearGlassBase[0] + 0.36, 0.1, true);
    } else if (body.wing === 'wing') {
      const wy = deckY + 0.2;
      const wz = rearZ - 0.3;
      addBox(carbon, cfg.width * 0.82, 0.035, 0.26, 0, wy, wz, 0.1, true);
      addBox(carbon, 0.04, 0.2, 0.12, cfg.width * 0.28, wy - 0.1, wz);
      addBox(carbon, 0.04, 0.2, 0.12, -cfg.width * 0.28, wy - 0.1, wz);
    } else if (body.wing === 'bigWing') {
      const wy = body.cabin.roofRear[1] + 0.1;
      const wz = rearZ - 0.22;
      addBox(carbon, cfg.width * 0.92, 0.04, 0.36, 0, wy, wz, 0.12, true);
      addBox(carbon, 0.035, wy - deckY - 0.05, 0.14, cfg.width * 0.3, (wy + deckY) * 0.5, wz);
      addBox(carbon, 0.035, wy - deckY - 0.05, 0.14, -cfg.width * 0.3, (wy + deckY) * 0.5, wz);
      addBox(carbon, 0.025, 0.17, 0.42, cfg.width * 0.47, wy, wz);
      addBox(carbon, 0.025, 0.17, 0.42, -cfg.width * 0.47, wy, wz);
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
    // Mirrors
    const mirrorX = halfWidthAt(body.cabin.windshieldBase[1]) + 0.06;
    addBox(accentMat, 0.14, 0.06, 0.1, mirrorX, body.cabin.windshieldBase[1] + 0.04, body.cabin.windshieldBase[0] - 0.16);
    addBox(accentMat, 0.14, 0.06, 0.1, -mirrorX, body.cabin.windshieldBase[1] + 0.04, body.cabin.windshieldBase[0] - 0.16);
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
    const cabZMid = (body.cabin.windshieldBase[0] + body.cabin.roofRear[0]) * 0.5;
    const dashY = body.cabin.windshieldBase[1] - 0.15;
    const dashZ = body.cabin.windshieldBase[0] + 0.17;
    const driverX = -cfg.width * 0.17;

    // Floor and door sills
    addBox(interiorMat, cfg.width * 0.62, 0.04, 1.7, 0, 0.3, cabZMid + 0.15);
    // Dashboard
    addBox(interiorMat, cfg.width * 0.62, 0.14, 0.32, 0, dashY, dashZ);
    // Accent strip across the dash
    addBox(accentMat, cfg.width * 0.5, 0.014, 0.02, 0, dashY + 0.04, dashZ + 0.16);
    // Binnacle visor above the dials
    addBox(interiorMat, 0.38, 0.03, 0.16, driverX + 0.02, dashY + 0.16, dashZ + 0.04);

    // Gauges: two dials with needles (tachometer left, speedometer right), facing the driver
    const dialGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.014, 20);
    dialGeo.rotateX(Math.PI / 2);
    D.push(dialGeo);
    const needleGeo = new THREE.BoxGeometry(0.006, 0.054, 0.005);
    needleGeo.translate(0, 0.023, 0);
    D.push(needleGeo);
    const dialY = dashY + 0.075;
    const dialZ = dashZ + 0.085;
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

    // Centre console, gear lever
    addBox(interiorMat, 0.22, 0.24, 1.05, 0, 0.44, dashZ + 0.55);
    addCylinder(accentMat, 0.014, 0.16, 0, 0.62, dashZ + 0.28, 'y');
    const knobGeo = new THREE.SphereGeometry(0.028, 12, 8);
    D.push(knobGeo);
    const knob = new THREE.Mesh(knobGeo, accentMat);
    knob.position.set(0, 0.71 - cog, dashZ + 0.28);
    this.bodyGroup.add(knob);

    // Seats
    for (const sx of [-1, 1]) {
      const seatX = sx * cfg.width * 0.18;
      const seatZ = cabZMid + 0.42;
      addBox(seatMat, 0.44, 0.1, 0.5, seatX, 0.42, seatZ);
      addBox(seatMat, 0.44, 0.6, 0.1, seatX, 0.7, seatZ + 0.26, 0.18);
      addBox(seatMat, 0.24, 0.15, 0.09, seatX, 1.03, seatZ + 0.32, 0.18);
    }

    // Steering wheel (tilted column; the inner group turns with the steering angle)
    const wheelY = dashY - 0.08;
    const wheelZ = dashZ + 0.26;
    const tilt = new THREE.Group();
    tilt.position.set(driverX, wheelY - cog, wheelZ);
    tilt.rotation.x = 0.28;
    const sw = new THREE.Group();
    tilt.add(sw);
    const rimGeo = new THREE.TorusGeometry(0.165, 0.022, 8, 22);
    D.push(rimGeo);
    sw.add(new THREE.Mesh(rimGeo, interiorMat));
    const hubGeo = new THREE.CylinderGeometry(0.045, 0.045, 0.035, 12);
    hubGeo.rotateX(Math.PI / 2);
    D.push(hubGeo);
    sw.add(new THREE.Mesh(hubGeo, accentMat));
    const spokeH = new THREE.BoxGeometry(0.3, 0.028, 0.02);
    const spokeV = new THREE.BoxGeometry(0.028, 0.15, 0.02);
    D.push(spokeH, spokeV);
    const sh1 = new THREE.Mesh(spokeH, interiorMat);
    const sv = new THREE.Mesh(spokeV, interiorMat);
    sv.position.y = -0.085;
    sw.add(sh1, sv);
    this.bodyGroup.add(tilt);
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
      if (this.crackMesh) keepMeshes.add(this.crackMesh);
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
      this.wheelParts.push({ steer, spinner });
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
  }



  // ---------------------------------------------------------------------------------------------
  // Damage visuals
  // ---------------------------------------------------------------------------------------------

  /**
   * Show body damage (0..1): dents in the shell at three spots, cracked windscreen from 30 %,
   * headlights fading out from 65 %. Cheap to call every frame (only reacts to changes > 0.8 %).
   */
  setDamage(damage: number): void {
    const d = Math.max(0, Math.min(1, damage));
    if (Math.abs(d - this.damageApplied) < 0.008) return;
    this.damageApplied = d;

    // ---- Shell dents (vertices pulled inward around a few corner / door spots) ----
    if (this.shellMesh && this.shellOrig) {
      const cfg = this.cfg;
      const cog = cfg.cogHeight;
      const pos = this.shellMesh.geometry.attributes.position as THREE.BufferAttribute;
      const arr = pos.array as Float32Array;
      arr.set(this.shellOrig);
      if (d > 0.1) {
        let minZ = Infinity;
        let maxZ = -Infinity;
        for (const [z] of cfg.body.profile) {
          if (z < minZ) minZ = z;
          if (z > maxZ) maxZ = z;
        }
        const hw = cfg.width * 0.5 - 0.07;
        const amount = Math.min(1, (d - 0.1) / 0.75);
        // [cx, cy, cz, radius, dirX, dirY, dirZ] in body-local space (y relative to CoG)
        const dents: Array<[number, number, number, number, number, number, number]> = [
          [-hw, cfg.height * 0.42 - cog, minZ + 0.45, 0.6, 0.85, -0.35, 0.1],
          [hw, cfg.height * 0.5 - cog, maxZ - 0.4, 0.55, -0.9, -0.25, -0.1],
          [hw, cfg.height * 0.6 - cog, (minZ + maxZ) * 0.42, 0.5, -0.95, -0.2, 0],
        ];
        for (let i = 0; i < arr.length; i += 3) {
          const x = arr[i];
          const y = arr[i + 1];
          const z = arr[i + 2];
          let dx = 0;
          let dy = 0;
          let dz = 0;
          for (const [cx, cy, cz, r, vx, vy, vz] of dents) {
            const q = ((x - cx) * (x - cx) + (y - cy) * (y - cy) + (z - cz) * (z - cz)) / (r * r);
            if (q < 1) {
              const w = (1 - q) * (1 - q) * amount * 0.085;
              dx += vx * w;
              dy += vy * w;
              dz += vz * w;
            }
          }
          arr[i] = x + dx;
          arr[i + 1] = y + dy;
          arr[i + 2] = z + dz;
        }
      }
      pos.needsUpdate = true;
      this.shellMesh.geometry.computeVertexNormals();
    }

    // ---- Cracked windscreen ----
    if (this.crackMat && this.crackMesh) {
      const k = Math.max(0, Math.min(1, (d - 0.3) / 0.55));
      this.crackMesh.visible = k > 0.01;
      this.crackMat.opacity = k * 0.9;
    }

    // ---- Broken headlights ----
    if (this.headMat) {
      const k = Math.max(0, Math.min(1, (d - 0.65) / 0.3));
      this.headMat.emissiveIntensity = 1.5 * (1 - k * 0.92);
      if (k > 0.5) this.headMat.color.setHex(0x35352f);
    }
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
  }

  /** Sync the 3D model with the interpolated physics state. */
  update(alpha: number, car: Car, braking: boolean, speedKmh: number): void {
    car.interpolatePose(alpha, this._pos, this._wheelQ);
    this.bodyGroup.position.copy(this._pos);
    this.bodyGroup.quaternion.copy(this._wheelQ);

    for (let i = 0; i < 4; i++) {
      const wp = this.wheelParts[i];
      car.interpolateWheelCenter(i, alpha, wp.steer.position);
      car.interpolateWheelAngles(i, alpha, _angles);
      _qYaw.setFromAxisAngle(UP, -_angles.steer);
      wp.steer.quaternion.copy(_qYaw);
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
    if (this.shadowMesh) {
      this.scene.remove(this.shadowMesh);
      this.shadowMesh = null;
    }
    this.headMat = null;
    this.shellMesh = null;
    this.shellOrig = null;
    this.crackMesh = null;
    this.crackMat = null;
    this.damageApplied = -1;
    this.tachNeedle = undefined;
    this.speedNeedle = undefined;
    this.steeringWheel = undefined;
  }

  dispose(): void {
    this.clear();
  }
}
