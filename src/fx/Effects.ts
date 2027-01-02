import * as THREE from 'three';

/**
 * Car effects: tyre smoke, dust, snow spray, skid marks, brake marks and barrier sparks.
 * One particle pool (points with per-particle colour and size) and one ring-buffer ribbon mesh
 * for the tyre marks, so the draw-call count stays fixed whatever happens on track.
 */

const SMOKE_MAX = 260;
const SPARK_MAX = 120;
const DEBRIS_MAX = 160;
const SKID_QUADS = 900; // ring buffer of mark segments (oldest overwritten first; no time fade, lasts the session)

const SMOKE_VERT = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  attribute vec3 aColor;
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vAlpha = aAlpha;
    vColor = aColor;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * (420.0 / max(1.0, -mv.z));
    gl_Position = projectionMatrix * mv;
  }
`;
const SMOKE_FRAG = /* glsl */ `
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    if (d > 0.5) discard;
    float a = smoothstep(0.5, 0.08, d) * vAlpha;
    if (a < 0.004) discard;
    gl_FragColor = vec4(vColor, a);
  }
`;

export interface WheelFx {
  contact: boolean;
  surface: { id: string };
  slipRatio: number;
  slipAngle: number;
  contactPoint: THREE.Vector3;
  center: THREE.Vector3;
  isFront: boolean;
}

interface SmokeParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
  r: number;
  g: number;
  b: number;
  alpha: number;
  drag: number;
  gravity: number;
}

export class Effects {
  readonly group = new THREE.Group();

  private smoke: SmokeParticle[] = [];
  private smokePos!: Float32Array;
  private smokeCol!: Float32Array;
  private smokeSize!: Float32Array;
  private smokeAlpha!: Float32Array;
  private smokeGeo!: THREE.BufferGeometry;
  private smokeMesh!: THREE.Points;
  private smokeNext = 0;

  // Impact debris (glass shards, plastic fragments): short-lived, pooled, gravity + ground stop
  private debris: SmokeParticle[] = [];
  private debrisPos!: Float32Array;
  private debrisCol!: Float32Array;
  private debrisSize!: Float32Array;
  private debrisAlpha!: Float32Array;
  private debrisGeo!: THREE.BufferGeometry;
  private debrisMesh!: THREE.Points;
  private debrisNext = 0;

  private sparks: SmokeParticle[] = [];
  private sparkPos!: Float32Array;
  private sparkCol!: Float32Array;
  private sparkSize!: Float32Array;
  private sparkAlpha!: Float32Array;
  private sparkGeo!: THREE.BufferGeometry;
  private sparkMesh!: THREE.Points;
  private sparkNext = 0;

  // Skid marks
  private skidGeo!: THREE.BufferGeometry;
  private skidPos!: Float32Array;
  private skidCol!: Float32Array;
  private skidMesh!: THREE.Mesh;
  private skidNext = 0;
  private skidCount = 0;
  private lastPoint: Array<THREE.Vector3 | null> = [null, null, null, null];
  private skidAccent = 0; // 0 = black rubber, 1 = darker brake smear

  private emitAcc = 0;
  private quality = 1;
  private debrisScale = 1;

  constructor() {
    // ---- Particle pool (smoke, dust, snow spray and sparks share the layout) ----
    const mk = (max: number): { geo: THREE.BufferGeometry; pos: Float32Array; col: Float32Array; size: Float32Array; alpha: Float32Array } => {
      const geo = new THREE.BufferGeometry();
      const pos = new Float32Array(max * 3);
      const col = new Float32Array(max * 3);
      const size = new Float32Array(max);
      const alpha = new Float32Array(max);
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
      geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
      geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1));
      geo.setDrawRange(0, 0);
      return { geo, pos, col, size, alpha };
    };
    const mat = (additive: boolean): THREE.ShaderMaterial =>
      new THREE.ShaderMaterial({
        vertexShader: SMOKE_VERT,
        fragmentShader: SMOKE_FRAG,
        transparent: true,
        depthWrite: false,
        fog: false,
        blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      });

    const s = mk(SMOKE_MAX);
    this.smokeGeo = s.geo;
    this.smokePos = s.pos;
    this.smokeCol = s.col;
    this.smokeSize = s.size;
    this.smokeAlpha = s.alpha;
    this.smokeMesh = new THREE.Points(s.geo, mat(false));
    this.smokeMesh.frustumCulled = false;
    this.smokeMesh.renderOrder = 9;
    this.group.add(this.smokeMesh);
    for (let i = 0; i < SMOKE_MAX; i++) this.smoke.push(this.emptyParticle());

    const k = mk(SPARK_MAX);
    this.sparkGeo = k.geo;
    this.sparkPos = k.pos;
    this.sparkCol = k.col;
    this.sparkSize = k.size;
    this.sparkAlpha = k.alpha;
    this.sparkMesh = new THREE.Points(k.geo, mat(true));
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.renderOrder = 10;
    this.group.add(this.sparkMesh);
    for (let i = 0; i < SPARK_MAX; i++) this.sparks.push(this.emptyParticle());

    const d = mk(DEBRIS_MAX);
    this.debrisGeo = d.geo;
    this.debrisPos = d.pos;
    this.debrisCol = d.col;
    this.debrisSize = d.size;
    this.debrisAlpha = d.alpha;
    const debrisMat = mat(false);
    debrisMat.blending = THREE.NormalBlending;
    this.debrisMesh = new THREE.Points(d.geo, debrisMat);
    this.debrisMesh.frustumCulled = false;
    this.debrisMesh.renderOrder = 9;
    this.group.add(this.debrisMesh);
    for (let i = 0; i < DEBRIS_MAX; i++) this.debris.push(this.emptyParticle());

    // ---- Skid marks (ring buffer of quads) ----
    this.skidPos = new Float32Array(SKID_QUADS * 4 * 3);
    this.skidCol = new Float32Array(SKID_QUADS * 4 * 4);
    const idx = new Uint32Array(SKID_QUADS * 6);
    for (let q = 0; q < SKID_QUADS; q++) {
      const a = q * 4;
      idx.set([a, a + 1, a + 2, a, a + 2, a + 3], q * 6);
    }
    this.skidGeo = new THREE.BufferGeometry();
    this.skidGeo.setAttribute('position', new THREE.BufferAttribute(this.skidPos, 3));
    this.skidGeo.setAttribute('color', new THREE.BufferAttribute(this.skidCol, 4));
    this.skidGeo.setIndex(new THREE.BufferAttribute(idx, 1));
    this.skidGeo.setDrawRange(0, 0);
    const skidMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      fog: true,
    });
    this.skidMesh = new THREE.Mesh(this.skidGeo, skidMat);
    this.skidMesh.frustumCulled = false;
    this.skidMesh.renderOrder = 3;
    this.group.add(this.skidMesh);
    this.resetSkid();
  }

  private emptyParticle(): SmokeParticle {
    return { x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0, size: 0, r: 1, g: 1, b: 1, alpha: 0, drag: 0, gravity: 0 };
  }

  /**
   * 0..1 scale for particle emission and skid mark rate, plus the impact debris density
   * (graphics presets: 0 = no debris particles / glass shards on Low).
   */
  setQuality(scale: number, debris = this.debrisScale): void {
    this.quality = Math.max(0, Math.min(1, scale));
    this.debrisScale = Math.max(0, Math.min(1, debris));
    this.smokeMesh.visible = this.quality > 0.05;
    this.sparkMesh.visible = this.quality > 0.05;
    this.skidMesh.visible = this.quality > 0.15;
    this.debrisMesh.visible = this.debrisScale > 0.05;
  }

  /** Live counters for tests and telemetry. */
  stats(): { smoke: number; sparks: number; skidQuads: number; debris: number } {
    let smoke = 0;
    for (const p of this.smoke) if (p.life > 0) smoke++;
    let sparks = 0;
    for (const p of this.sparks) if (p.life > 0) sparks++;
    let debris = 0;
    for (const p of this.debris) if (p.life > 0) debris++;
    return { smoke, sparks, skidQuads: this.skidCount, debris };
  }

  /** Clear all particle and mark state (mode / circuit change). */
  clear(): void {
    for (const p of this.smoke) p.life = 0;
    for (const p of this.sparks) p.life = 0;
    for (const p of this.debris) p.life = 0;
    this.resetSkid();
  }

  /**
   * Impact debris burst at a contact point: `kind` picks the look (glass shards are pale and
   * shiny, plastic fragments take the paint colour). Density follows the graphics preset.
   */
  debrisBurst(x: number, y: number, z: number, count: number, kind: 'glass' | 'plastic', r = 0.7, g = 0.75, b = 0.8, speed = 4): void {
    if (this.debrisScale <= 0.02) return;
    const n = Math.max(1, Math.round(count * this.debrisScale));
    for (let i = 0; i < n; i++) {
      const p = this.debris[this.debrisNext];
      this.debrisNext = (this.debrisNext + 1) % DEBRIS_MAX;
      const a = Math.random() * Math.PI * 2;
      const up = 0.6 + Math.random() * 3.2;
      const sp = speed * (0.2 + Math.random() * 0.9);
      p.x = x + (Math.random() - 0.5) * 0.35;
      p.y = y + (Math.random() - 0.3) * 0.25;
      p.z = z + (Math.random() - 0.5) * 0.35;
      p.vx = Math.cos(a) * sp;
      p.vy = up + Math.random() * sp * 0.4;
      p.vz = Math.sin(a) * sp;
      p.life = 0.55 + Math.random() * 0.9;
      p.maxLife = p.life;
      p.size = kind === 'glass' ? 0.1 + Math.random() * 0.16 : 0.12 + Math.random() * 0.2;
      if (kind === 'glass') {
        const c = 0.78 + Math.random() * 0.22;
        p.r = 0.78 * c;
        p.g = 0.9 * c;
        p.b = 1.0 * c;
      } else {
        const c = 0.75 + Math.random() * 0.4;
        p.r = r * c;
        p.g = g * c;
        p.b = b * c;
      }
      p.alpha = 0.92;
      p.drag = 0.5;
      p.gravity = -9.81;
    }
  }

  private resetSkid(): void {
    this.skidPos.fill(0);
    this.skidCol.fill(0);
    this.skidGeo.setDrawRange(0, 0);
    this.skidNext = 0;
    this.skidCount = 0;
    for (let i = 0; i < 4; i++) this.lastPoint[i] = null;
  }

  private emitSmoke(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    size: number,
    r: number,
    g: number,
    b: number,
    alpha: number,
    life: number,
    drag = 1.6,
    gravity = -0.4,
  ): void {
    const p = this.smoke[this.smokeNext];
    this.smokeNext = (this.smokeNext + 1) % SMOKE_MAX;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.life = life;
    p.maxLife = life;
    p.size = size;
    p.r = r;
    p.g = g;
    p.b = b;
    p.alpha = alpha;
    p.drag = drag;
    p.gravity = gravity;
  }

  /** Burst of sparks at a barrier contact point. */
  sparkBurst(x: number, y: number, z: number, count: number, speed = 10): void {
    const n = Math.max(1, Math.round(count * 2 * this.quality));
    for (let i = 0; i < n; i++) {
      const p = this.sparks[this.sparkNext];
      this.sparkNext = (this.sparkNext + 1) % SPARK_MAX;
      const a = Math.random() * Math.PI * 2;
      const up = 0.6 + Math.random() * 2.6;
      const sp = speed * (0.25 + Math.random() * 0.7);
      p.x = x + (Math.random() - 0.5) * 0.3;
      p.y = y + Math.random() * 0.3;
      p.z = z + (Math.random() - 0.5) * 0.3;
      p.vx = Math.cos(a) * sp;
      p.vy = up + Math.random() * sp * 0.35;
      p.vz = Math.sin(a) * sp;
      p.life = 0.16 + Math.random() * 0.34;
      p.maxLife = p.life;
      p.size = 0.2 + Math.random() * 0.34;
      p.r = 1.0;
      p.g = 0.72 + Math.random() * 0.26;
      p.b = 0.3 + Math.random() * 0.3;
      p.alpha = 0.95;
      p.drag = 0.4;
      p.gravity = -9.5;
    }
  }

  /** Add one skid-mark quad between the wheel's previous and current contact point. */
  private addSkid(wi: number, pt: THREE.Vector3): void {
    const last = this.lastPoint[wi];
    if (!last) {
      this.lastPoint[wi] = pt.clone();
      return;
    }
    const dx = pt.x - last.x;
    const dz = pt.z - last.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.1) return;
    if (len > 3.5) {
      last.copy(pt);
      return;
    }
    // Perpendicular in the ground plane for the mark width
    const nx = (-dz / len) * 0.115;
    const nz = (dx / len) * 0.115;
    const q = this.skidNext;
    this.skidNext = (this.skidNext + 1) % SKID_QUADS;
    this.skidCount = Math.min(SKID_QUADS, this.skidCount + 1);
    const o = q * 12;
    const y0 = last.y + 0.02;
    const y1 = pt.y + 0.02;
    this.skidPos[o] = last.x - nx;
    this.skidPos[o + 1] = y0;
    this.skidPos[o + 2] = last.z - nz;
    this.skidPos[o + 3] = last.x + nx;
    this.skidPos[o + 4] = y0;
    this.skidPos[o + 5] = last.z + nz;
    this.skidPos[o + 6] = pt.x + nx;
    this.skidPos[o + 7] = y1;
    this.skidPos[o + 8] = pt.z + nz;
    this.skidPos[o + 9] = pt.x - nx;
    this.skidPos[o + 10] = y1;
    this.skidPos[o + 11] = pt.z - nz;
    const c = q * 16;
    const shade = this.skidAccent > 0.5 ? 0.015 : 0.03;
    for (let v = 0; v < 4; v++) {
      this.skidCol[c + v * 4] = shade;
      this.skidCol[c + v * 4 + 1] = shade;
      this.skidCol[c + v * 4 + 2] = shade;
      this.skidCol[c + v * 4 + 3] = 0.62;
    }
    last.copy(pt);
    this.skidGeo.setDrawRange(0, this.skidCount * 6);
    (this.skidGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.skidGeo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
  }

  /**
   * Per-frame car effects: tyre smoke / dust / snow spray and tyre marks from wheel slip, plus
   * particle simulation. `dt` is the render frame time.
   */
  update(dt: number, wheels: WheelFx[], speed: number, braking: boolean): void {
    const step = Math.min(dt, 0.05);

    // ---- Emit smoke / dust / marks from the wheels ----
    if (speed > 2.0 && this.quality > 0.05) {
      for (let i = 0; i < wheels.length; i++) {
        const w = wheels[i];
        if (!w.contact) {
          this.lastPoint[i] = null;
          continue;
        }
        // Only smoke when the tyre is really sliding (about 12 deg of slip angle or 24 % slip
        // ratio), not on every corner where the slip angle is a few degrees.
        const slide = Math.max(Math.abs(w.slipAngle), Math.abs(w.slipRatio));
        const sliding = slide > 0.24;
        const locked = braking && Math.abs(w.slipRatio) > 0.4;
        if (!sliding && !locked) {
          this.lastPoint[i] = null;
          continue;
        }
        const surf = w.surface.id;
        const intensity = Math.min(1, (slide - 0.2) * 1.8 + (locked ? 0.35 : 0));
        const cp = w.contactPoint;
        // Marks on hard surfaces: rubber on asphalt, light dust lines on snow
        if (surf === 'asphalt' && slide > 0.28) {
          this.skidAccent = locked && Math.abs(w.slipRatio) > 0.75 ? 1 : 0;
          this.addSkid(i, cp);
        } else if (surf === 'snow' && slide > 0.3 && w.isFront === false) {
          this.lastPoint[i] = null;
        }
        const emit = intensity * this.quality * step * 60;
        this.emitAcc += emit;
        let guard = 0;
        while (this.emitAcc >= 1 && guard < 3) {
          this.emitAcc -= 1;
          guard++;
          const jx = (Math.random() - 0.5) * 0.35;
          const jz = (Math.random() - 0.5) * 0.35;
          if (surf === 'asphalt') {
            // Tyre smoke: light grey, rises and spreads
            this.emitSmoke(cp.x + jx, cp.y + 0.12, cp.z + jz, (Math.random() - 0.5) * 1.2, 0.8 + Math.random() * 1.1, (Math.random() - 0.5) * 1.2, 1.3 + Math.random() * 1.4, 0.82, 0.82, 0.84, 0.34 + intensity * 0.22, 0.8 + Math.random() * 0.7, 1.5, -0.35);
          } else if (surf === 'snow') {
            this.emitSmoke(cp.x + jx, cp.y + 0.15, cp.z + jz, (Math.random() - 0.5) * 1.6, 1.0 + Math.random() * 1.2, (Math.random() - 0.5) * 1.6, 1.0 + Math.random() * 1.1, 0.93, 0.95, 0.98, 0.34 + intensity * 0.25, 0.5 + Math.random() * 0.4, 1.8, -0.6);
          } else {
            // Grass / sand / wall: dry dust
            this.emitSmoke(cp.x + jx, cp.y + 0.15, cp.z + jz, (Math.random() - 0.5) * 1.4, 0.7 + Math.random() * 1.1, (Math.random() - 0.5) * 1.4, 1.3 + Math.random() * 1.5, 0.62, 0.55, 0.44, 0.3 + intensity * 0.22, 0.9 + Math.random() * 0.7, 1.4, -0.25);
          }
        }
      }
    }
    if (this.emitAcc > 3) this.emitAcc = 3;

    // ---- Simulate smoke ----
    let smokeActive = 0;
    for (let i = 0; i < SMOKE_MAX; i++) {
      const p = this.smoke[i];
      if (p.life > 0) {
        p.life -= step;
        const k = Math.exp(-p.drag * step);
        p.vx *= k;
        p.vz *= k;
        p.vy = p.vy * k + p.gravity * step;
        p.x += p.vx * step;
        p.y += p.vy * step;
        p.z += p.vz * step;
        const age = 1 - Math.max(0, p.life) / p.maxLife;
        this.smokePos[i * 3] = p.x;
        this.smokePos[i * 3 + 1] = p.y;
        this.smokePos[i * 3 + 2] = p.z;
        this.smokeCol[i * 3] = p.r;
        this.smokeCol[i * 3 + 1] = p.g;
        this.smokeCol[i * 3 + 2] = p.b;
        this.smokeSize[i] = p.size * (1 + age * 1.9);
        this.smokeAlpha[i] = p.alpha * (1 - age) * Math.min(1, age * 6);
        smokeActive = i + 1;
      } else if (this.smokeAlpha[i] !== 0) {
        this.smokeAlpha[i] = 0;
      }
    }
    this.smokeGeo.setDrawRange(0, smokeActive);
    (this.smokeGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.smokeGeo.attributes.aColor as THREE.BufferAttribute).needsUpdate = true;
    (this.smokeGeo.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
    (this.smokeGeo.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;

    // ---- Simulate impact debris (falls, bounces once, short lived) ----
    let debrisActive = 0;
    if (this.debrisScale > 0.02) {
      for (let i = 0; i < DEBRIS_MAX; i++) {
        const p = this.debris[i];
        if (p.life > 0) {
          p.life -= step;
          p.vy += p.gravity * step;
          const k = Math.exp(-p.drag * step);
          p.vx *= k;
          p.vz *= k;
          p.x += p.vx * step;
          p.y += p.vy * step;
          p.z += p.vz * step;
          if (p.y < 0.035) {
            p.y = 0.035;
            p.vy = -p.vy * 0.32;
            p.vx *= 0.55;
            p.vz *= 0.55;
            p.life = Math.min(p.life, 0.22);
          }
          const age = 1 - Math.max(0, p.life) / p.maxLife;
          this.debrisPos[i * 3] = p.x;
          this.debrisPos[i * 3 + 1] = p.y;
          this.debrisPos[i * 3 + 2] = p.z;
          this.debrisCol[i * 3] = p.r;
          this.debrisCol[i * 3 + 1] = p.g;
          this.debrisCol[i * 3 + 2] = p.b;
          this.debrisSize[i] = p.size;
          this.debrisAlpha[i] = p.alpha * (1 - age * age);
          debrisActive = i + 1;
        } else if (this.debrisAlpha[i] !== 0) {
          this.debrisAlpha[i] = 0;
        }
      }
    }
    this.debrisGeo.setDrawRange(0, debrisActive);
    (this.debrisGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.debrisGeo.attributes.aColor as THREE.BufferAttribute).needsUpdate = true;
    (this.debrisGeo.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
    (this.debrisGeo.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;

    // ---- Simulate sparks ----
    let sparkActive = 0;
    for (let i = 0; i < SPARK_MAX; i++) {
      const p = this.sparks[i];
      if (p.life > 0) {
        p.life -= step;
        p.vy += p.gravity * step;
        p.x += p.vx * step;
        p.y += p.vy * step;
        p.z += p.vz * step;
        const age = 1 - Math.max(0, p.life) / p.maxLife;
        this.sparkPos[i * 3] = p.x;
        this.sparkPos[i * 3 + 1] = Math.max(0.03, p.y);
        this.sparkPos[i * 3 + 2] = p.z;
        this.sparkCol[i * 3] = p.r;
        this.sparkCol[i * 3 + 1] = p.g * (1 - age * 0.5);
        this.sparkCol[i * 3 + 2] = p.b;
        this.sparkSize[i] = p.size * (1 - age * 0.6);
        this.sparkAlpha[i] = p.alpha * (1 - age);
        sparkActive = i + 1;
      } else if (this.sparkAlpha[i] !== 0) {
        this.sparkAlpha[i] = 0;
      }
    }
    this.sparkGeo.setDrawRange(0, sparkActive);
    (this.sparkGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.sparkGeo.attributes.aColor as THREE.BufferAttribute).needsUpdate = true;
    (this.sparkGeo.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
    (this.sparkGeo.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose(): void {
    this.smokeGeo.dispose();
    (this.smokeMesh.material as THREE.Material).dispose();
    this.sparkGeo.dispose();
    (this.sparkMesh.material as THREE.Material).dispose();
    this.debrisGeo.dispose();
    (this.debrisMesh.material as THREE.Material).dispose();
    this.skidGeo.dispose();
    (this.skidMesh.material as THREE.Material).dispose();
  }
}
