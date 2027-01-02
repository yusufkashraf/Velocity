import * as THREE from 'three';
import { NOISE_GLSL, fbm2D, valueNoise2D } from './noise';

/**
 * Pacific Coast scenery systems: a living sea (moving wave surface, depth colour, shore foam,
 * sun glint), a rocky headland and distant inland ridges so the horizon is terrain, not a flat
 * plane meeting a flat sky. Shared by any circuit that asks for the `coastal` scenery.
 */

export interface SeaHeightField {
  texture: THREE.DataTexture;
  /** world x/z of grid cell (0, 0) */
  originX: number;
  originZ: number;
  cell: number;
  nx: number;
  nz: number;
}

/** Pack the terrain height grid into an RGBA byte texture: y in [-64, 64] m. */
export function makeHeightTexture(heights: Float32Array, nx: number, nz: number): THREE.DataTexture {
  const data = new Uint8Array(nx * nz * 4);
  for (let i = 0; i < nx * nz; i++) {
    const v = Math.max(0, Math.min(255, Math.round(((heights[i] + 64) / 128) * 255)));
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, nx, nz, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

const SEA_VERT = /* glsl */ `
  uniform float uTime;
  uniform float uWaterY;
  uniform sampler2D uHeightMap;
  uniform vec4 uHeightRect;
  varying vec3 vW;
  varying float vDepth;
  #include <common>
  #include <fog_pars_vertex>
  float terH(vec2 xz) {
    vec2 uv = (xz - uHeightRect.xy) * uHeightRect.zw;
    if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return -64.0;
    return texture2D(uHeightMap, uv).r * 128.0 - 64.0;
  }
  float waveH(vec2 p, float t) {
    float h = 0.0;
    h += sin(p.x * 0.085 + p.y * 0.031 + t * 0.85) * 0.42;
    h += sin(-p.x * 0.036 + p.y * 0.112 + t * 1.15) * 0.26;
    h += sin(p.x * 0.171 + p.y * 0.143 + t * 1.9) * 0.10;
    return h;
  }
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    float d = uWaterY - terH(wp.xz);
    vDepth = d;
    float amp = clamp(d * 0.4, 0.0, 1.0);
    wp.y += waveH(wp.xz, uTime) * amp;
    vW = wp.xyz;
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const SEA_FRAG = /* glsl */ `
  uniform float uTime;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uSkyCol;
  uniform vec3 uHazeCol;
  uniform float uDayK;
  varying vec3 vW;
  varying float vDepth;
  #include <common>
  #include <fog_pars_fragment>
  ${NOISE_GLSL}
  float waveH(vec2 p, float t) {
    float h = 0.0;
    h += sin(p.x * 0.085 + p.y * 0.031 + t * 0.85) * 0.42;
    h += sin(-p.x * 0.036 + p.y * 0.112 + t * 1.15) * 0.26;
    h += sin(p.x * 0.171 + p.y * 0.143 + t * 1.9) * 0.10;
    return h;
  }
  float surfaceH(vec2 p, float t) {
    return waveH(p, t) + (vFbm(p * 0.19 + vec2(t * 0.21, -t * 0.13)) - 0.5) * 0.16;
  }
  void main() {
    vec2 p = vW.xz;
    float depth = max(vDepth, 0.0);
    // Normal from finite differences of the wave + ripple height field
    float e = 0.9;
    float h0 = surfaceH(p, uTime);
    float hx = surfaceH(p + vec2(e, 0.0), uTime);
    float hz = surfaceH(p + vec2(0.0, e), uTime);
    float amp = clamp(depth * 0.4, 0.15, 1.0);
    vec3 n = normalize(vec3(-(hx - h0) * amp / e, 1.0, -(hz - h0) * amp / e));

    vec3 viewDir = normalize(cameraPosition - vW);
    // Water body colour changes with depth: green-teal shallows to deep blue
    float turb = vFbm(p * 0.045 + 3.1);
    vec3 shallow = vec3(0.16, 0.58, 0.54);
    vec3 mid = vec3(0.035, 0.34, 0.43);
    vec3 deep = vec3(0.012, 0.13, 0.27);
    vec3 water = mix(shallow, mid, smoothstep(0.0, 3.5 + turb * 1.5, depth));
    water = mix(water, deep, smoothstep(3.0, 26.0, depth));
    water *= 0.86 + 0.28 * turb;

    // Sky reflection with fresnel
    vec3 r = reflect(-viewDir, n);
    vec3 sky = mix(uHazeCol, uSkyCol, pow(clamp(r.y, 0.0, 1.0), 0.6));
    float fres = pow(1.0 - clamp(dot(viewDir, n), 0.0, 1.0), 4.0);
    fres = clamp(0.02 + fres * 0.92, 0.0, 1.0);
    vec3 col = mix(water, sky, fres * 0.72);

    // Sun glint (tight sparkle on the wavelets, kept subtle so it does not alias)
    vec3 hVec = normalize(viewDir + normalize(uSunDir));
    float spec = pow(max(dot(n, hVec), 0.0), 160.0);
    col += uSunColor * spec * 1.6;

    // Foam: breaking surf at the shoreline, pushed in and out by the swell
    float shore = 1.0 - smoothstep(0.0, 2.2, depth);
    float n1 = vFbm(p * 0.28 + vec2(uTime * 0.22, -uTime * 0.14));
    float surfBand = sin(depth * 3.4 - uTime * 2.0 + n1 * 5.0) * 0.5 + 0.5;
    float foamShore = smoothstep(0.30, 0.86, shore * (0.5 + 0.7 * n1) + surfBand * shore * 0.45);
    // Thin white fringe right on the sand
    float fringe = (1.0 - smoothstep(0.0, 0.35, depth)) * (0.55 + 0.45 * n1);
    float foam = clamp(foamShore + fringe * 0.8, 0.0, 1.0);
    col = mix(col, vec3(0.93, 0.96, 0.95), foam * 0.9);
    col *= mix(0.07, 1.0, uDayK);

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

export class Sea {
  readonly mesh: THREE.Mesh;
  readonly uniforms: Record<string, THREE.IUniform>;
  private readonly material: THREE.ShaderMaterial;

  constructor(hf: SeaHeightField, centerX: number, centerZ: number, waterY: number, size = 2600, segments = 180) {
    const geo = new THREE.PlaneGeometry(size, size, segments, segments);
    geo.rotateX(-Math.PI / 2);
    geo.computeBoundingSphere();
    const uniforms: Record<string, THREE.IUniform> = Object.assign(THREE.UniformsUtils.clone(THREE.UniformsLib.fog), {
      uTime: { value: 0 },
      uWaterY: { value: waterY },
      uHeightMap: { value: hf.texture },
      uHeightRect: {
        value: new THREE.Vector4(hf.originX, hf.originZ, 1 / (hf.cell * (hf.nx - 1)), 1 / (hf.cell * (hf.nz - 1))),
      },
      uSunDir: { value: new THREE.Vector3(0.4, 0.7, 0.4) },
      uSunColor: { value: new THREE.Color(1, 0.95, 0.85) },
      uSkyCol: { value: new THREE.Color(0x2f78c8) },
      uHazeCol: { value: new THREE.Color(0xc6e0f2) },
      uDayK: { value: 1 },
    });
    this.uniforms = uniforms;
    this.material = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: SEA_VERT,
      fragmentShader: SEA_FRAG,
      fog: true,
      side: THREE.FrontSide,
    });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.position.set(centerX, waterY, centerZ);
    this.mesh.name = 'sea';
    this.mesh.frustumCulled = false;
  }

  /** Outer flat ocean to the horizon (beyond the detailed wave patch). */
  makeOuterOcean(size = 9000): THREE.Mesh {
    const geo = new THREE.PlaneGeometry(size, size, 1, 1);
    geo.rotateX(-Math.PI / 2);
    // Same deep-water tone as the detailed sea shader (no glossy sky reflection, so the far
    // plane can never flash pale where it meets the wave patch), and fogged into the haze.
    const mat = new THREE.MeshBasicMaterial({ color: 0x133449, fog: true });
    const outer = new THREE.Mesh(geo, mat);
    outer.position.copy(this.mesh.position);
    // Just below the wave troughs so the moving surface never dips under it, but close enough
    // that the seam has no visible step from the orbit view.
    outer.position.y -= 1.05;
    outer.name = 'seaOuter';
    outer.userData.sharedMat = true;
    return outer;
  }

  update(time: number, sunDir: THREE.Vector3, sunColor: THREE.Color, skyTop: THREE.Color, haze: THREE.Color, dayK = 1): void {
    const u = this.uniforms;
    u.uTime.value = time;
    u.uDayK.value = dayK;
    (u.uSunDir.value as THREE.Vector3).copy(sunDir);
    (u.uSunColor.value as THREE.Color).copy(sunColor);
    (u.uSkyCol.value as THREE.Color).copy(skyTop);
    (u.uHazeCol.value as THREE.Color).copy(haze);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}

// ---------------------------------------------------------------------------------------------
// Distant terrain: headlands in the sea and inland ridges so the horizon reads as coast.
// ---------------------------------------------------------------------------------------------

interface RidgeSpec {
  x: number;
  z: number;
  yaw: number;
  length: number;
  width: number;
  height: number;
  seed: number;
  /** 0 = lush coast hill, 1 = dry/hazy far mountain */
  dry: number;
}

function buildRidgeGeometry(r: RidgeSpec): { geo: THREE.BufferGeometry; tris: number } {
  const nx = 44;
  const nz = 16;
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const c = Math.cos(r.yaw);
  const s = Math.sin(r.yaw);
  const lush = new THREE.Color(0x2c4426);
  const dry = new THREE.Color(0x4a5448);
  const rock = new THREE.Color(0x5c564c);
  const sand = new THREE.Color(0x9a8a68);
  const tmp = new THREE.Color();
  for (let j = 0; j <= nz; j++) {
    const v = j / nz;
    const lz = (v - 0.5) * r.width;
    // Ridge cross-section: rises fast from the water, peaks off-centre, falls to the base
    const cross = Math.pow(Math.sin(Math.PI * Math.min(1, Math.max(0, v))), 1.35);
    for (let i = 0; i <= nx; i++) {
      const u = i / nx;
      const lx = (u - 0.5) * r.length;
      const along = Math.pow(Math.sin(Math.PI * Math.min(1, Math.max(0, u))), 0.8);
      const n = fbm2D(lx * 0.006 + r.seed * 1.7, lz * 0.012 + r.seed * 3.1);
      const n2 = fbm2D(lx * 0.02 + r.seed, lz * 0.03 + 5.0);
      let h = r.height * along * cross * (0.55 + 0.6 * n) + r.height * 0.12 * n2 * along;
      // Sea cliff on the sides: keep the base slightly below sea level so it meets the water
      h = Math.max(h - 2.0, -2.5);
      const wx = r.x + lx * c - lz * s;
      const wz = r.z + lx * s + lz * c;
      pos.push(wx, h, wz);
      // Colour by height: sand at the waterline, green lower slopes, rock upper, hazy dry tones
      tmp.copy(sand).lerp(lush, Math.min(1, h / 7));
      tmp.lerp(rock, Math.min(1, Math.max(0, (h - r.height * 0.5) / (r.height * 0.35))));
      tmp.lerp(dry, r.dry * 0.4 + n2 * 0.15);
      tmp.multiplyScalar(0.72 + n * 0.4);
      col.push(tmp.r, tmp.g, tmp.b);
    }
  }
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i;
      const b = a + 1;
      const d = a + nx + 1;
      const e = d + 1;
      idx.push(a, d, b, b, d, e);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return { geo, tris: nx * nz * 2 };
}

export function buildDistantTerrain(centerX: number, centerZ: number, span: number, waterY: number): { group: THREE.Group; tris: number } {
  const group = new THREE.Group();
  group.name = 'coastDistance';
  const specs: RidgeSpec[] = [];
  // Headlands out in the sea on several azimuths (the coast is an island ring road)
  const R = span * 0.95 + 320;
  const headlands: Array<{ ang: number; len: number; wid: number; h: number; dry: number }> = [
    { ang: 0.35, len: 900, wid: 330, h: 78, dry: 0.25 },
    { ang: 1.75, len: 1100, wid: 380, h: 105, dry: 0.35 },
    { ang: 3.05, len: 820, wid: 300, h: 62, dry: 0.2 },
    { ang: 4.35, len: 1250, wid: 420, h: 135, dry: 0.5 },
    { ang: 5.5, len: 760, wid: 280, h: 54, dry: 0.18 },
  ];
  headlands.forEach((h, i) => {
    const x = centerX + Math.cos(h.ang) * R;
    const z = centerZ + Math.sin(h.ang) * R;
    specs.push({
      x,
      z,
      yaw: -h.ang + Math.PI / 2 + (i % 2 === 0 ? 0.25 : -0.2),
      length: h.len,
      width: h.wid,
      height: h.h,
      seed: 11 + i * 7,
      dry: h.dry,
    });
  });
  // A far mountain ridge out beyond the headlands, mostly a hazy silhouette on the horizon
  specs.push({
    x: centerX + Math.cos(2.45) * R * 1.45,
    z: centerZ + Math.sin(2.45) * R * 1.45,
    yaw: 2.45 + Math.PI / 2 + 0.3,
    length: span * 2.4,
    width: span * 0.7,
    height: 150,
    seed: 71,
    dry: 0.55,
  });
  // Place the whole ridge group relative to the water level
  group.position.y = waterY;
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1.0, metalness: 0.0 });
  let tris = 0;
  for (const sp of specs) {
    const { geo, tris: t } = buildRidgeGeometry(sp);
    tris += t;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    group.add(mesh);
  }
  group.userData.mat = mat;
  return { group, tris };
}

// ---------------------------------------------------------------------------------------------
// Rock strata / sea-stack helpers used on the shore (visual rocks with vertical strata lines)
// ---------------------------------------------------------------------------------------------

/** A displaced rock geometry (flat shaded) with UVs that follow height for strata banding. */
export function makeRockGeometry(seed: number, detail = 1): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1, detail);
  const p = geo.getAttribute('position') as THREE.BufferAttribute;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i);
    let y = p.getY(i);
    let z = p.getZ(i);
    const n = valueNoise2D(x * 1.9 + seed * 3.1, y * 1.9 + z * 2.3 + seed * 1.7);
    const k = 0.72 + n * 0.55;
    x *= k;
    y *= k * (0.75 + 0.25 * valueNoise2D(z * 2.1 + seed, x * 1.3));
    z *= k;
    p.setXYZ(i, x, y, z);
    uv[i * 2] = (x + z) * 0.35;
    uv[i * 2 + 1] = y * 0.55;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.computeVertexNormals();
  return geo;
}
