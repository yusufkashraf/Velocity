import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { SURFACES, type SurfaceDef } from '../engine/Surface';

export interface TrackSample {
  x: number;
  z: number;
  /** Unit tangent (direction of travel) */
  tx: number;
  tz: number;
  /** Unit right vector in the ground plane */
  rx: number;
  rz: number;
  /** Distance along the centreline from the start line (m) */
  dist: number;
}

/** Circuit control points (x, z) in metres. Closed loop, driven in listed order. */
const CONTROL_POINTS: Array<[number, number]> = [
  [0, 0],
  [140, 0],
  [230, -10],
  [280, -70],
  [285, -150],
  [250, -215],
  [180, -245],
  [110, -235],
  [70, -190],
  [30, -165],
  [-20, -175],
  [-60, -220],
  [-130, -250],
  [-210, -235],
  [-265, -180],
  [-270, -105],
  [-230, -45],
  [-160, -15],
  [-90, -5],
  [-40, 0],
];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeTexture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

interface RibbonData {
  positions: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
}

export class TestCircuit {
  readonly name = 'Velocity Test Circuit';
  readonly samples: TrackSample[] = [];
  readonly sampleCount = 900;
  readonly length: number;
  readonly halfWidth = 5.5;
  readonly kerbWidth = 0.55;
  readonly barrierOffset = 7.6;
  readonly barrierThickness = 0.3;
  readonly barrierHeight = 0.9;
  /** Sample index used as the car's grid slot (just after the start line) */
  readonly gridSample = 4;

  readonly group = new THREE.Group();
  private readonly surfaceMap = new Map<number, SurfaceDef>();
  private readonly disposables: Array<{ dispose(): void }> = [];
  private readonly fixedBodies: RAPIER.RigidBody[] = [];

  constructor(private readonly world: RAPIER.World) {
    // ---- Centreline samples ----
    const pts = CONTROL_POINTS.map(([x, z]) => new THREE.Vector3(x, 0, z));
    const curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal');
    const spaced = curve.getSpacedPoints(this.sampleCount);
    const N = this.sampleCount;
    let dist = 0;
    for (let i = 0; i < N; i++) {
      const p = spaced[i];
      const prev = spaced[(i - 1 + N) % N];
      const next = spaced[(i + 1) % N];
      let tx = next.x - prev.x;
      let tz = next.z - prev.z;
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl;
      tz /= tl;
      if (i > 0) dist += Math.hypot(p.x - spaced[i - 1].x, p.z - spaced[i - 1].z);
      this.samples.push({ x: p.x, z: p.z, tx, tz, rx: tz, rz: -tx, dist });
    }
    dist += Math.hypot(spaced[N].x - spaced[N - 1].x, spaced[N].z - spaced[N - 1].z);
    this.length = dist;

    const aniso = 8;
    // ---- Materials ----
    const asphaltTex = makeTexture(256, 256, (ctx, w, h) => {
      ctx.fillStyle = '#34383e';
      ctx.fillRect(0, 0, w, h);
      const rng = mulberry32(7);
      for (let i = 0; i < 5200; i++) {
        const g = 38 + Math.floor(rng() * 46);
        ctx.fillStyle = `rgba(${g},${g + 2},${g + 5},${0.25 + rng() * 0.4})`;
        const s = 1 + rng() * 1.8;
        ctx.fillRect(rng() * w, rng() * h, s, s);
      }
      for (let i = 0; i < 26; i++) {
        ctx.fillStyle = `rgba(18,20,24,${0.05 + rng() * 0.07})`;
        ctx.beginPath();
        ctx.ellipse(rng() * w, rng() * h, 12 + rng() * 34, 8 + rng() * 22, rng() * 3, 0, Math.PI * 2);
        ctx.fill();
      }
    });
    asphaltTex.anisotropy = aniso;

    const kerbTex = makeTexture(128, 16, (ctx, w, h) => {
      ctx.fillStyle = '#d62828';
      ctx.fillRect(0, 0, w / 2, h);
      ctx.fillStyle = '#f1f1ee';
      ctx.fillRect(w / 2, 0, w / 2, h);
    });

    const barrierTex = makeTexture(128, 64, (ctx, w, h) => {
      ctx.fillStyle = '#e9e9e4';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#cf2b25';
      ctx.fillRect(0, 0, w / 2, h);
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.fillRect(0, h - 9, w, 9);
    });

    const startTex = makeTexture(256, 32, (ctx, w, h) => {
      const cols = 16;
      const rows = 2;
      const cw = w / cols;
      const ch = h / rows;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          ctx.fillStyle = (r + c) % 2 === 0 ? '#f4f4f2' : '#15171a';
          ctx.fillRect(c * cw, r * ch, cw, ch);
        }
      }
    });

    const grassTex = makeTexture(256, 256, (ctx, w, h) => {
      ctx.fillStyle = '#4e7a3a';
      ctx.fillRect(0, 0, w, h);
      const rng = mulberry32(21);
      for (let i = 0; i < 4200; i++) {
        const g = 92 + Math.floor(rng() * 50);
        ctx.fillStyle = `rgba(${40 + Math.floor(rng() * 24)},${g},${34 + Math.floor(rng() * 20)},0.35)`;
        ctx.fillRect(rng() * w, rng() * h, 2 + rng() * 3, 2 + rng() * 3);
      }
    });
    grassTex.repeat.set(220, 220);

    const asphaltMat = new THREE.MeshStandardMaterial({ map: asphaltTex, roughness: 0.92, metalness: 0.0 });
    const kerbMat = new THREE.MeshStandardMaterial({ map: kerbTex, roughness: 0.7, metalness: 0.0, side: THREE.DoubleSide });
    const lineMat = new THREE.MeshStandardMaterial({ color: 0xe8e8e2, roughness: 0.65, side: THREE.DoubleSide });
    const barrierMat = new THREE.MeshStandardMaterial({ map: barrierTex, roughness: 0.75, metalness: 0.05, side: THREE.DoubleSide });
    const startMat = new THREE.MeshStandardMaterial({ map: startTex, roughness: 0.7, side: THREE.DoubleSide });
    const grassMat = new THREE.MeshStandardMaterial({ map: grassTex, color: 0xa9c79a, roughness: 1.0 });
    this.disposables.push(
      asphaltTex,
      kerbTex,
      barrierTex,
      startTex,
      grassTex,
      asphaltMat,
      kerbMat,
      lineMat,
      barrierMat,
      startMat,
      grassMat,
    );

    // ---- Road surface ----
    const roadGeo = this.buildRibbonGeometry(-this.halfWidth, this.halfWidth, 0, 6);
    const road = new THREE.Mesh(roadGeo, asphaltMat);
    road.receiveShadow = true;
    this.group.add(road);
    this.disposables.push(roadGeo);

    // ---- Painted edge lines ----
    for (const side of [-1, 1]) {
      const a = side > 0 ? this.halfWidth - 0.3 : -this.halfWidth + 0.14;
      const b = side > 0 ? this.halfWidth - 0.14 : -this.halfWidth + 0.3;
      const geo = this.buildRibbonGeometry(a, b, 0.012, 4);
      const m = new THREE.Mesh(geo, lineMat);
      this.group.add(m);
      this.disposables.push(geo);
    }

    // ---- Kerbs ----
    for (const side of [-1, 1]) {
      const a = side > 0 ? this.halfWidth : -this.halfWidth - this.kerbWidth;
      const b = side > 0 ? this.halfWidth + this.kerbWidth : -this.halfWidth;
      const geo = this.buildRibbonGeometry(a, b, 0.008, 1.4);
      const m = new THREE.Mesh(geo, kerbMat);
      m.receiveShadow = true;
      this.group.add(m);
      this.disposables.push(geo);
    }

    // ---- Start / finish line ----
    this.buildStartLine(startMat);

    // ---- Barrier walls (visual) ----
    for (const side of [-1, 1]) {
      const geo = this.buildBarrierGeometry(side);
      const wall = new THREE.Mesh(geo, barrierMat);
      wall.castShadow = true;
      wall.receiveShadow = true;
      this.group.add(wall);
      this.disposables.push(geo);
    }

    // ---- Grass ground ----
    const groundGeo = new THREE.CircleGeometry(1900, 72);
    groundGeo.rotateX(-Math.PI / 2);
    const ground = new THREE.Mesh(groundGeo, grassMat);
    ground.position.y = -0.02;
    ground.receiveShadow = true;
    this.group.add(ground);
    this.disposables.push(groundGeo);

    // ---- Scenery ----
    this.buildScenery();
    this.buildGantry();
    this.buildPaddock();

    // ---- Physics colliders ----
    this.buildColliders();
  }

  // ---------- Geometry helpers ----------

  /** Flat ribbon between two lateral offsets from the centreline. */
  private ribbonData(offA: number, offB: number, y: number, uScale: number): RibbonData {
    const N = this.sampleCount;
    const rows = N + 1;
    const positions = new Float32Array(rows * 2 * 3);
    const uvs = new Float32Array(rows * 2 * 2);
    const indices = new Uint32Array(N * 6);
    for (let i = 0; i < rows; i++) {
      const s = this.samples[i % N];
      const d = i === N ? this.length : s.dist;
      const k = i * 6;
      positions[k] = s.x + s.rx * offA;
      positions[k + 1] = y;
      positions[k + 2] = s.z + s.rz * offA;
      positions[k + 3] = s.x + s.rx * offB;
      positions[k + 4] = y;
      positions[k + 5] = s.z + s.rz * offB;
      const u = d / uScale;
      const u2 = (i + 1) * 4;
      uvs[u2] = u;
      uvs[u2 + 1] = 0;
      uvs[u2 + 2] = u;
      uvs[u2 + 3] = 1;
      if (i < N) {
        const a = i * 2;
        const b = a + 1;
        const c = a + 2;
        const dd = a + 3;
        const t = i * 6;
        // (A_i, A_next, B_i) and (B_i, A_next, B_next) -> normals up
        indices[t] = a;
        indices[t + 1] = c;
        indices[t + 2] = b;
        indices[t + 3] = b;
        indices[t + 4] = c;
        indices[t + 5] = dd;
      }
    }
    return { positions, uvs, indices };
  }

  private buildRibbonGeometry(offA: number, offB: number, y: number, uScale: number): THREE.BufferGeometry {
    const data = this.ribbonData(offA, offB, y, uScale);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(data.uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(data.indices, 1));
    geo.computeVertexNormals();
    return geo;
  }

  private buildStartLine(mat: THREE.Material): void {
    const s = this.samples[0];
    const halfLen = 0.9;
    const hw = this.halfWidth;
    const corner = (lat: number, along: number): [number, number, number] => [
      s.x + s.rx * lat + s.tx * along,
      0.016,
      s.z + s.rz * lat + s.tz * along,
    ];
    const A0 = corner(-hw, halfLen);
    const B0 = corner(hw, halfLen);
    const A1 = corner(-hw, -halfLen);
    const B1 = corner(hw, -halfLen);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([...A0, ...B0, ...A1, ...B1], 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 1, 1, 0, 0, 1, 0], 2));
    geo.setIndex([0, 2, 1, 1, 2, 3]);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, mat);
    this.group.add(mesh);
    this.disposables.push(geo);
  }

  /** Barrier wall as a three-face strip (inner face, top, outer face). */
  private buildBarrierGeometry(side: number): THREE.BufferGeometry {
    const N = this.sampleCount;
    const rows = N + 1;
    const inner = side * this.barrierOffset;
    const outer = side * (this.barrierOffset + this.barrierThickness);
    const y0 = 0;
    const y1 = this.barrierHeight;
    const positions = new Float32Array(rows * 4 * 3);
    const uvs = new Float32Array(rows * 4 * 2);
    const indices: number[] = [];
    for (let i = 0; i < rows; i++) {
      const s = this.samples[i % N];
      const d = i === N ? this.length : s.dist;
      const p = i * 4 * 3;
      const ix = s.x + s.rx * inner;
      const iz = s.z + s.rz * inner;
      const ox = s.x + s.rx * outer;
      const oz = s.z + s.rz * outer;
      // IB, IT, OT, OB
      positions.set([ix, y0, iz, ix, y1, iz, ox, y1, oz, ox, y0, oz], p);
      const u = d / 2.2;
      const q = i * 4 * 2;
      uvs.set([u, 0, u, 0.28, u, 0.5, u, 0.78], q);
      if (i < N) {
        const a = i * 4;
        const b = a + 4;
        const quad = (i0: number, i1: number, i2: number, i3: number) => {
          indices.push(i0, i1, i2, i0, i2, i3);
        };
        quad(a + 0, b + 0, b + 1, a + 1); // inner face
        quad(a + 1, b + 1, b + 2, a + 2); // top
        quad(a + 2, b + 2, b + 3, a + 3); // outer face
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  private buildScenery(): void {
    // ---- Trees (instanced) ----
    const rng = mulberry32(2027);
    const trunkGeo = new THREE.CylinderGeometry(0.16, 0.26, 2.4, 6);
    trunkGeo.translate(0, 1.2, 0);
    const crownGeo = new THREE.ConeGeometry(1.9, 5.6, 7);
    crownGeo.translate(0, 2.4 + 2.6, 0);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3626, roughness: 0.95 });
    const crownMat = new THREE.MeshStandardMaterial({ color: 0x2f5c2c, roughness: 0.9 });
    this.disposables.push(trunkGeo, crownGeo, trunkMat, crownMat);

    const placements: Array<{ x: number; z: number; s: number; rot: number }> = [];
    let guard = 0;
    while (placements.length < 230 && guard < 3000) {
      guard++;
      const s = this.samples[Math.floor(rng() * this.sampleCount)];
      const side = rng() < 0.5 ? -1 : 1;
      const lat = side * (this.barrierOffset + 7 + rng() * 55);
      const x = s.x + s.rx * lat;
      const z = s.z + s.rz * lat;
      // Keep clear of every part of the circuit
      let ok = true;
      for (let j = 0; j < this.sampleCount; j += 3) {
        const o = this.samples[j];
        const dx = o.x - x;
        const dz = o.z - z;
        if (dx * dx + dz * dz < 16 * 16) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      placements.push({ x, z, s: 0.75 + rng() * 0.9, rot: rng() * Math.PI * 2 });
    }

    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, placements.length);
    const crowns = new THREE.InstancedMesh(crownGeo, crownMat, placements.length);
    crowns.castShadow = true;
    const dummy = new THREE.Object3D();
    placements.forEach((p, i) => {
      dummy.position.set(p.x, -0.02, p.z);
      dummy.rotation.set(0, p.rot, 0);
      dummy.scale.setScalar(p.s);
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);
      crowns.setMatrixAt(i, dummy.matrix);
    });
    trunks.instanceMatrix.needsUpdate = true;
    crowns.instanceMatrix.needsUpdate = true;
    this.group.add(trunks, crowns);
    this.disposables.push(trunks, crowns);
  }

  private buildGantry(): void {
    const s = this.samples[0];
    const g = new THREE.Group();
    g.position.set(s.x, 0, s.z);
    g.rotation.y = Math.atan2(-s.rz, s.rx); // local +X = track right vector

    const metal = new THREE.MeshStandardMaterial({ color: 0x1c1f24, metalness: 0.6, roughness: 0.4 });
    this.disposables.push(metal);
    const span = this.halfWidth + 1.3;
    const pillarGeo = new THREE.BoxGeometry(0.42, 6.2, 0.42);
    const beamGeo = new THREE.BoxGeometry(span * 2 + 0.42, 0.9, 0.42);
    this.disposables.push(pillarGeo, beamGeo);
    for (const side of [-1, 1]) {
      const p = new THREE.Mesh(pillarGeo, metal);
      p.position.set(side * span, 3.1, 0);
      p.castShadow = true;
      g.add(p);
    }
    const beam = new THREE.Mesh(beamGeo, metal);
    beam.position.set(0, 6.2, 0);
    beam.castShadow = true;
    g.add(beam);

    const bannerTex = makeTexture(1024, 96, (ctx, w, h) => {
      ctx.fillStyle = '#0b0e13';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#d8ff3c';
      ctx.fillRect(0, h - 6, w, 6);
      ctx.font = 'bold 54px Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#f2f5f8';
      ctx.fillText('V E L O C I T Y   T E S T   C I R C U I T', w / 2, h / 2 - 2);
    });
    const bannerMat = new THREE.MeshBasicMaterial({ map: bannerTex });
    const bannerGeo = new THREE.PlaneGeometry(span * 1.72, 0.72);
    this.disposables.push(bannerTex, bannerMat, bannerGeo);
    for (const side of [-1, 1]) {
      const b = new THREE.Mesh(bannerGeo, bannerMat);
      b.position.set(0, 6.2, side * 0.225);
      if (side < 0) b.rotation.y = Math.PI;
      g.add(b);
    }
    this.group.add(g);
  }

  private buildPaddock(): void {
    // Pit-style building beside the start straight
    const s = this.samples[30];
    const side = 1;
    const lat = side * (this.barrierOffset + 17);
    const g = new THREE.Group();
    g.position.set(s.x + s.rx * lat, 0, s.z + s.rz * lat);
    g.rotation.y = Math.atan2(-s.rz, s.rx);

    const wallMat = new THREE.MeshStandardMaterial({ color: 0xe6e8ea, roughness: 0.7 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x1a1d22, roughness: 0.5, metalness: 0.4 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x14202e, roughness: 0.08, metalness: 0.7, envMapIntensity: 1.3 });
    const bodyGeo = new THREE.BoxGeometry(34, 6, 10);
    const roofGeo = new THREE.BoxGeometry(36, 0.4, 12);
    const glassGeo = new THREE.BoxGeometry(30, 2.2, 0.14);
    this.disposables.push(wallMat, roofMat, glassMat, bodyGeo, roofGeo, glassGeo);
    const body = new THREE.Mesh(bodyGeo, wallMat);
    body.position.y = 3;
    body.castShadow = true;
    body.receiveShadow = true;
    const roof = new THREE.Mesh(roofGeo, roofMat);
    roof.position.y = 6.2;
    roof.castShadow = true;
    const glassFront = new THREE.Mesh(glassGeo, glassMat);
    glassFront.position.set(0, 3.9, -5.03);
    g.add(body, roof, glassFront);
    // Rotate so the long side faces the track
    g.rotation.y += Math.PI / 2;
    this.group.add(g);
  }

  // ---------- Physics ----------

  private buildColliders(): void {
    const world = this.world;

    // Road + kerbs as a trimesh (collision surface is slightly wider than the asphalt paint)
    const roadData = this.ribbonData(-(this.halfWidth + this.kerbWidth), this.halfWidth + this.kerbWidth, 0, 1);
    const roadBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    this.fixedBodies.push(roadBody);
    const roadCol = world.createCollider(
      RAPIER.ColliderDesc.trimesh(roadData.positions, roadData.indices).setFriction(1.0).setRestitution(0.02),
      roadBody,
    );
    this.surfaceMap.set(roadCol.handle, SURFACES.asphalt);

    // Grass ground
    const grassBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.52, 0));
    this.fixedBodies.push(grassBody);
    const grassCol = world.createCollider(
      RAPIER.ColliderDesc.cuboid(1900, 0.5, 1900).setFriction(1.0).setRestitution(0.0),
      grassBody,
    );
    this.surfaceMap.set(grassCol.handle, SURFACES.grass);

    // Barriers: cuboid segments along both edges
    const barrierBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    this.fixedBodies.push(barrierBody);
    const step = 3;
    const N = this.sampleCount;
    for (const side of [-1, 1]) {
      const off = side * (this.barrierOffset + this.barrierThickness * 0.5);
      for (let i = 0; i < N; i += step) {
        const a = this.samples[i];
        const b = this.samples[(i + step) % N];
        const ax = a.x + a.rx * off;
        const az = a.z + a.rz * off;
        const bx = b.x + b.rx * off;
        const bz = b.z + b.rz * off;
        const dx = bx - ax;
        const dz = bz - az;
        const len = Math.hypot(dx, dz);
        if (len < 0.01) continue;
        const angle = Math.atan2(dx, dz);
        const halfAngle = angle * 0.5;
        const col = world.createCollider(
          RAPIER.ColliderDesc.cuboid(this.barrierThickness * 0.5, this.barrierHeight * 0.5, len * 0.5 + 0.2)
            .setTranslation((ax + bx) * 0.5, this.barrierHeight * 0.5, (az + bz) * 0.5)
            .setRotation({ x: 0, y: Math.sin(halfAngle), z: 0, w: Math.cos(halfAngle) })
            .setFriction(0.15)
            .setRestitution(0.12),
          barrierBody,
        );
        this.surfaceMap.set(col.handle, SURFACES.wall);
      }
    }
  }

  surfaceOf(handle: number): SurfaceDef {
    return this.surfaceMap.get(handle) ?? SURFACES.asphalt;
  }

  /** Nearest centreline sample. Uses a local window first, then a full scan if far away. */
  nearestSample(x: number, z: number, hint: number): number {
    const N = this.sampleCount;
    let best = -1;
    let bestD = Infinity;
    const scan = (from: number, to: number) => {
      for (let k = from; k <= to; k++) {
        const idx = ((k % N) + N) % N;
        const s = this.samples[idx];
        const dx = s.x - x;
        const dz = s.z - z;
        const d = dx * dx + dz * dz;
        if (d < bestD) {
          bestD = d;
          best = idx;
        }
      }
    };
    scan(hint - 45, hint + 45);
    if (bestD > 30 * 30 || best < 0) {
      best = -1;
      bestD = Infinity;
      scan(0, N - 1);
    }
    return best;
  }

  /** Centreline pose at a sample: returns world position (at CoG height) and heading quaternion. */
  poseAt(idx: number, cogHeight: number, lateral = 0): { x: number; y: number; z: number; yaw: number } {
    const s = this.samples[((idx % this.sampleCount) + this.sampleCount) % this.sampleCount];
    const yaw = Math.atan2(-s.tx, -s.tz);
    return {
      x: s.x + s.rx * lateral,
      y: cogHeight,
      z: s.z + s.rz * lateral,
      yaw,
    };
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.group);
    for (const d of this.disposables) d.dispose();
    // Colliders live on fixed bodies owned by the circuit.
    for (const body of this.fixedBodies) this.world.removeRigidBody(body);
    this.fixedBodies.length = 0;
    this.surfaceMap.clear();
  }
}
