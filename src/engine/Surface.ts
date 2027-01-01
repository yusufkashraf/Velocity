/**
 * Surface definitions.
 * grip: tyre-road friction coefficient multiplier (1.0 = dry asphalt reference).
 * rollingResistance: dimensionless Crr (roughly 2x a real tyre's rolling loss for playable coast-down).
 */
export interface SurfaceDef {
  id: 'asphalt' | 'grass' | 'wall' | 'sand' | 'snow' | 'gravel';
  label: string;
  grip: number;
  rollingResistance: number;
}

export const SURFACES: Record<SurfaceDef['id'], SurfaceDef> = {
  asphalt: { id: 'asphalt', label: 'Asphalt', grip: 1.0, rollingResistance: 0.012 },
  grass: { id: 'grass', label: 'Grass', grip: 0.55, rollingResistance: 0.06 },
  wall: { id: 'wall', label: 'Barrier', grip: 0.6, rollingResistance: 0.02 },
  sand: { id: 'sand', label: 'Sand', grip: 0.5, rollingResistance: 0.12 },
  snow: { id: 'snow', label: 'Snow', grip: 0.45, rollingResistance: 0.05 },
  /** Deep gravel trap: low grip and a big rolling loss, so an off at speed costs seconds */
  gravel: { id: 'gravel', label: 'Gravel trap', grip: 0.4, rollingResistance: 0.26 },
};
