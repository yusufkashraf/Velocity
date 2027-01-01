import type { GraphicsPreset } from '../garage/GarageStore';

/**
 * Graphics presets. Each one changes real renderer state:
 *  - pixelRatio: internal render resolution (capped by the device pixel ratio)
 *  - shadows / shadowMapSize / shadowExtent: whether the sun casts shadows, shadow map
 *    resolution and the size of the shadow frustum that follows the car
 *  - particles: rain / snow / splash / smoke / spark budget (0.3 .. 1.0 of the pool)
 *  - fogScale: visibility distance multiplier (fog far and near)
 *  - vignette: screen-space vignette overlay opacity
 */
export type MirrorQuality = 'off' | 'low' | 'real';
export type ScreenRainQuality = 'off' | 'plain' | 'refract';
export type ColourLook = 'auto' | 'neutral' | 'warm' | 'cool' | 'cinematic';

export interface GraphicsDef {
  id: GraphicsPreset;
  label: string;
  pixelRatio: number;
  shadows: boolean;
  shadowMapSize: number;
  shadowExtent: number;
  particles: number;
  fogScale: number;
  vignette: number;
  /** Rear-view / side mirror render limit on this preset (off, low-res or real) */
  mirrors: MirrorQuality;
  /** Bloom strength (0 = off). One extra full-screen pass plus 3 quarter-res passes */
  bloom: number;
  /** Windscreen rain: off, plain overlay drops, or drops that refract the scene behind them */
  screenRain: ScreenRainQuality;
  /** Ambient life: birds, boats, foam and distant traffic */
  ambient: boolean;
  /** Wind sway on trees, bushes and grass */
  sway: boolean;
  /** Environment reflections on wet tarmac and car paint */
  reflections: boolean;
  /** Puddle patch fraction (0 = none) */
  puddles: number;
  /** Impact debris particles: glass shards, plastic fragments and extra impact sparks (0 = off) */
  debris: number;
  /** Live detached car parts (rigid bodies) allowed at the same time */
  maxDebrisParts: number;
  /** Physical Rayleigh / Mie sky shader instead of the flat gradient (Medium and up) */
  rayleigh: boolean;
  /** Screen-space sun shafts through cloud and haze (0 = off) */
  godRays: number;
  /** Colour grading composite pass (exposure, contrast, saturation, tone curve, look) */
  grade: boolean;
  /** Wrap-lighting subsurface glow on foliage and car paint (0..1) */
  sss: number;
  /** Ground material splatting and baked erosion detail (Medium and up) */
  splat: boolean;
  /** Camera motion blur is allowed on this preset (still off until the setting is on) */
  motionBlur: boolean;
}

export const GRAPHICS_DEFS: Record<GraphicsPreset, GraphicsDef> = {
  low: { id: 'low', label: 'Low', pixelRatio: 0.7, shadows: false, shadowMapSize: 512, shadowExtent: 40, particles: 0.3, fogScale: 0.45, vignette: 0, mirrors: 'off', bloom: 0, screenRain: 'off', ambient: false, sway: false, reflections: false, puddles: 0.35, debris: 0, maxDebrisParts: 6, rayleigh: false, godRays: 0, grade: false, sss: 0, splat: false, motionBlur: false },
  medium: { id: 'medium', label: 'Medium', pixelRatio: 1.0, shadows: true, shadowMapSize: 1024, shadowExtent: 46, particles: 0.6, fogScale: 0.75, vignette: 0, mirrors: 'low', bloom: 0, screenRain: 'plain', ambient: true, sway: true, reflections: true, puddles: 0.7, debris: 0.5, maxDebrisParts: 8, rayleigh: true, godRays: 0, grade: true, sss: 0.35, splat: true, motionBlur: false },
  high: { id: 'high', label: 'High', pixelRatio: 1.5, shadows: true, shadowMapSize: 2048, shadowExtent: 55, particles: 1.0, fogScale: 1.0, vignette: 0.55, mirrors: 'real', bloom: 0.55, screenRain: 'refract', ambient: true, sway: true, reflections: true, puddles: 1, debris: 1, maxDebrisParts: 12, rayleigh: true, godRays: 0.55, grade: true, sss: 0.7, splat: true, motionBlur: true },
  ultra: { id: 'ultra', label: 'Ultra', pixelRatio: 2.0, shadows: true, shadowMapSize: 4096, shadowExtent: 65, particles: 1.0, fogScale: 1.1, vignette: 0.85, mirrors: 'real', bloom: 0.9, screenRain: 'refract', ambient: true, sway: true, reflections: true, puddles: 1, debris: 1, maxDebrisParts: 12, rayleigh: true, godRays: 0.9, grade: true, sss: 1, splat: true, motionBlur: true },
};

export function isGraphicsPreset(v: string): v is GraphicsPreset {
  return v === 'low' || v === 'medium' || v === 'high' || v === 'ultra';
}

export function graphicsDef(id: string): GraphicsDef {
  return isGraphicsPreset(id) ? GRAPHICS_DEFS[id] : GRAPHICS_DEFS.high;
}
