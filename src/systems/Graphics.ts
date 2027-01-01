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
}

export const GRAPHICS_DEFS: Record<GraphicsPreset, GraphicsDef> = {
  low: { id: 'low', label: 'Low', pixelRatio: 0.7, shadows: false, shadowMapSize: 512, shadowExtent: 40, particles: 0.3, fogScale: 0.45, vignette: 0 },
  medium: { id: 'medium', label: 'Medium', pixelRatio: 1.0, shadows: true, shadowMapSize: 1024, shadowExtent: 46, particles: 0.6, fogScale: 0.75, vignette: 0 },
  high: { id: 'high', label: 'High', pixelRatio: 1.5, shadows: true, shadowMapSize: 2048, shadowExtent: 55, particles: 1.0, fogScale: 1.0, vignette: 0.55 },
  ultra: { id: 'ultra', label: 'Ultra', pixelRatio: 2.0, shadows: true, shadowMapSize: 4096, shadowExtent: 65, particles: 1.0, fogScale: 1.1, vignette: 0.85 },
};

export function isGraphicsPreset(v: string): v is GraphicsPreset {
  return v === 'low' || v === 'medium' || v === 'high' || v === 'ultra';
}

export function graphicsDef(id: string): GraphicsDef {
  return isGraphicsPreset(id) ? GRAPHICS_DEFS[id] : GRAPHICS_DEFS.high;
}
