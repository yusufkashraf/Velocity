/**
 * Surface definitions.
 * grip: tyre-road friction coefficient multiplier (1.0 = dry asphalt reference).
 * rollingResistance: dimensionless Crr (roughly 2x a real tyre's rolling loss for playable coast-down).
 */
export interface SurfaceDef {
  id: 'asphalt' | 'grass' | 'wall';
  label: string;
  grip: number;
  rollingResistance: number;
}

export const SURFACES: Record<SurfaceDef['id'], SurfaceDef> = {
  asphalt: { id: 'asphalt', label: 'Asphalt', grip: 1.0, rollingResistance: 0.012 },
  grass: { id: 'grass', label: 'Grass', grip: 0.55, rollingResistance: 0.06 },
  wall: { id: 'wall', label: 'Barrier', grip: 0.6, rollingResistance: 0.02 },
};
