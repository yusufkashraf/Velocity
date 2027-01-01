import * as THREE from 'three';
import type { Car } from './Car';
import type { CarConfig } from './CarConfig';

/**
 * Original low-poly sports coupe built from an extruded side profile.
 * Body parts live in one group (transformed by the chassis); wheels are separate
 * world-space groups so suspension travel and steering can be shown directly.
 */
export class CarMesh {
  readonly bodyGroup = new THREE.Group();
  readonly wheelGroups: THREE.Group[] = [];
  private readonly brakeMaterial: THREE.MeshStandardMaterial;
  private readonly disposables: Array<{ dispose(): void }> = [];

  private readonly _pos = new THREE.Vector3();
  private readonly _quat = new THREE.Quaternion();
  private readonly _wheelQ = new THREE.Quaternion();

  constructor(cfg: CarConfig, scene: THREE.Scene) {
    const cog = cfg.cogHeight;

    // ---------- Paint ----------
    const paint = new THREE.MeshPhysicalMaterial({
      color: cfg.visuals.paint,
      metalness: 0.55,
      roughness: 0.3,
      clearcoat: 1.0,
      clearcoatRoughness: 0.07,
      envMapIntensity: 1.15,
    });
    const glass = new THREE.MeshPhysicalMaterial({
      color: 0x0a0e14,
      metalness: 0.5,
      roughness: 0.06,
      clearcoat: 1,
      envMapIntensity: 1.4,
    });
    const trim = new THREE.MeshStandardMaterial({ color: cfg.visuals.accent, metalness: 0.4, roughness: 0.55 });
    const carbon = new THREE.MeshStandardMaterial({ color: 0x15171b, metalness: 0.5, roughness: 0.45 });
    const headlightMat = new THREE.MeshStandardMaterial({ color: 0xf6f1df, emissive: 0xfff4d6, emissiveIntensity: 1.4, roughness: 0.3 });
    this.brakeMaterial = new THREE.MeshStandardMaterial({ color: 0x4a0606, emissive: 0xff1a10, emissiveIntensity: 0.55, roughness: 0.35 });
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x121316, roughness: 0.92, metalness: 0.0 });
    const rimMat = new THREE.MeshStandardMaterial({ color: 0xd4d8dd, metalness: 0.95, roughness: 0.22, envMapIntensity: 1.2 });
    const rimDarkMat = new THREE.MeshStandardMaterial({ color: 0x1b1d21, metalness: 0.7, roughness: 0.4 });
    this.disposables.push(paint, glass, trim, carbon, headlightMat, this.brakeMaterial, tireMat, rimMat, rimDarkMat);

    // ---------- Body shell from a side profile ----------
    // Profile points are (z position, height above ground) in metres.
    const profile: Array<[number, number]> = [
      [-2.12, 0.24],
      [-2.2, 0.34],
      [-2.16, 0.5],
      [-2.02, 0.64],
      [-1.45, 0.76],
      [-0.8, 0.82],
      [-0.18, 1.14],
      [0.64, 1.14],
      [1.4, 0.89],
      [1.96, 0.85],
      [2.16, 0.8],
      [2.17, 0.36],
      [1.98, 0.24],
      [-1.96, 0.22],
    ];
    const shape = new THREE.Shape();
    profile.forEach(([z, y], i) => {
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

    // Taper the greenhouse toward the roof (tumblehome) so the body is not a plain slab
    const pos = bodyGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const yAbove = pos.getY(i) + cog;
      if (yAbove > 0.84) {
        const t = Math.min(1, (yAbove - 0.84) / (1.175 - 0.84));
        pos.setX(i, pos.getX(i) * (1 - 0.17 * t));
      }
    }
    pos.needsUpdate = true;
    bodyGeo.computeVertexNormals();
    const body = new THREE.Mesh(bodyGeo, paint);
    body.castShadow = true;
    body.receiveShadow = true;
    this.bodyGroup.add(body);
    this.disposables.push(bodyGeo);

    // ---------- Windows ----------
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
      this.disposables.push(geo);
      return m;
    };

    // Windshield and rear glass, tilted to match the roofline
    addBox(glass, 1.36, 0.02, 0.64, 0, 0.99, -0.49, -0.5);
    addBox(glass, 1.24, 0.02, 0.72, 0, 1.0, 1.0, 0.32);
    // Side windows follow the tapered cabin
    addBox(glass, 0.02, 0.2, 0.95, 0.82, 0.95, 0.2);
    addBox(glass, 0.02, 0.2, 0.95, -0.82, 0.95, 0.2);

    // ---------- Front end ----------
    addBox(carbon, 1.05, 0.15, 0.07, 0, 0.33, -2.21); // grille
    addBox(carbon, 1.82, 0.05, 0.34, 0, 0.22, -1.98); // splitter
    addBox(headlightMat, 0.36, 0.08, 0.07, 0.62, 0.635, -2.2);
    addBox(headlightMat, 0.36, 0.08, 0.07, -0.62, 0.635, -2.2);
    // Side intakes
    addBox(carbon, 0.05, 0.18, 0.34, 0.9, 0.5, 0.86);
    addBox(carbon, 0.05, 0.18, 0.34, -0.9, 0.5, 0.86);

    // ---------- Rear end ----------
    addBox(this.brakeMaterial, 0.44, 0.09, 0.07, 0.56, 0.73, 2.21);
    addBox(this.brakeMaterial, 0.44, 0.09, 0.07, -0.56, 0.73, 2.21);
    addBox(carbon, 1.5, 0.13, 0.2, 0, 0.3, 2.14); // diffuser
    // Rear wing
    addBox(carbon, 1.56, 0.035, 0.28, 0, 1.02, 1.98, 0.08, true);
    addBox(carbon, 0.04, 0.2, 0.14, 0.55, 0.9, 1.98);
    addBox(carbon, 0.04, 0.2, 0.14, -0.55, 0.9, 1.98);

    // ---------- Mirrors ----------
    addBox(trim, 0.16, 0.07, 0.12, 0.94, 0.9, -0.62);
    addBox(trim, 0.16, 0.07, 0.12, -0.94, 0.9, -0.62);

    scene.add(this.bodyGroup);

    // ---------- Wheels ----------
    const r = cfg.wheelRadius;
    const tireGeo = new THREE.CylinderGeometry(r, r, 0.27, 28);
    tireGeo.rotateZ(Math.PI / 2);
    const rimGeo = new THREE.CylinderGeometry(r * 0.67, r * 0.67, 0.28, 20);
    rimGeo.rotateZ(Math.PI / 2);
    const hubGeo = new THREE.CylinderGeometry(r * 0.2, r * 0.2, 0.3, 12);
    hubGeo.rotateZ(Math.PI / 2);
    this.disposables.push(tireGeo, rimGeo, hubGeo);

    for (let i = 0; i < 4; i++) {
      const g = new THREE.Group();
      const tire = new THREE.Mesh(tireGeo, tireMat);
      tire.castShadow = true;
      const rim = new THREE.Mesh(rimGeo, rimMat);
      const hub = new THREE.Mesh(hubGeo, rimDarkMat);
      // Simple spokes make rotation visible
      const spokeGeo = new THREE.BoxGeometry(0.29, r * 0.12, r * 1.28);
      const spoke = new THREE.Mesh(spokeGeo, rimDarkMat);
      const spoke2 = new THREE.Mesh(spokeGeo, rimDarkMat);
      spoke2.rotation.x = Math.PI / 3;
      const spoke3 = new THREE.Mesh(spokeGeo, rimDarkMat);
      spoke3.rotation.x = (2 * Math.PI) / 3;
      g.add(tire, rim, hub, spoke, spoke2, spoke3);
      if (i === 0) this.disposables.push(spokeGeo);
      scene.add(g);
      this.wheelGroups.push(g);
    }
  }

  /** Sync the 3D model with the interpolated physics state. */
  update(alpha: number, car: Car, braking: boolean): void {
    car.interpolatePose(alpha, this._pos, this._quat);
    this.bodyGroup.position.copy(this._pos);
    this.bodyGroup.quaternion.copy(this._quat);

    for (let i = 0; i < 4; i++) {
      const g = this.wheelGroups[i];
      car.interpolateWheel(i, alpha, g.position, this._wheelQ);
      g.quaternion.copy(this._wheelQ);
    }

    const target = braking ? 3.2 : 0.55;
    this.brakeMaterial.emissiveIntensity += (target - this.brakeMaterial.emissiveIntensity) * 0.35;
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.bodyGroup);
    for (const g of this.wheelGroups) scene.remove(g);
    for (const d of this.disposables) d.dispose();
  }
}
