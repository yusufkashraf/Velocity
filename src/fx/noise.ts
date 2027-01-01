/**
 * Shared procedural noise: one GLSL chunk for sky, terrain splatting and water, and one JS
 * implementation for terrain erosion detail. Deterministic and texture-free.
 */

/** GLSL value noise + fbm (2D). Include it after the shader's uniform declarations. */
export const NOISE_GLSL = /* glsl */ `
float vHash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = vHash21(i);
  float b = vHash21(i + vec2(1.0, 0.0));
  float c = vHash21(i + vec2(0.0, 1.0));
  float d = vHash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float vFbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * vNoise(p);
    p = p * 2.03 + vec2(17.1, 9.2);
    a *= 0.5;
  }
  return v;
}
float vRidged(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    v += a * (1.0 - abs(vNoise(p) * 2.0 - 1.0));
    p = p * 2.11 + vec2(5.3, 13.7);
    a *= 0.5;
  }
  return v;
}
`;

/** JS value noise in [0, 1] (same lattice hash family as the shader). */
export function valueNoise2D(x: number, z: number): number {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const fx = x - xi;
  const fz = z - zi;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const h = (ix: number, iz: number): number => {
    let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  const a = h(xi, zi);
  const b = h(xi + 1, zi);
  const c = h(xi, zi + 1);
  const d = h(xi + 1, zi + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

/** JS fbm (3 octaves) in [0, 1]. */
export function fbm2D(x: number, z: number): number {
  return valueNoise2D(x, z) * 0.57 + valueNoise2D(x * 2.07 + 3.1, z * 2.07 + 7.3) * 0.29 + valueNoise2D(x * 4.13 + 11.7, z * 4.13 + 1.9) * 0.14;
}
