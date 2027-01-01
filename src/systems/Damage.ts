import type { CarConfig } from '../vehicles/CarConfig';

/**
 * Damage model for a drive run (Phase 13).
 *
 * Impacts are placed on body panels (front bumper, bonnet, front wings, doors, rear quarters,
 * roof, boot, rear bumper). Each panel keeps a permanent damage value that adds up over a race.
 * Panel hits also feed the systems:
 *  - engine (bonnet / front end): cuts engine power
 *  - steering / wheels (front wing, wheel hits): pulls the steering and can flat-spot a tyre
 *  - body (doors, quarters, bumpers): adds aero drag
 *  - glass: windscreen and side windows crack, then break
 *  - parts: bumpers, bonnet, mirrors, lights and spoiler detach above their threshold
 *
 * `addImpact(strength)` is the old whole-car entry point and keeps the old numbers.
 * `addHit(hit)` is the panel-aware entry point used by the game.
 */

export type PanelId =
  | 'frontBumper'
  | 'bonnet'
  | 'frontWingL'
  | 'frontWingR'
  | 'doorL'
  | 'doorR'
  | 'rearQuarterL'
  | 'rearQuarterR'
  | 'roof'
  | 'boot'
  | 'rearBumper';

export const PANEL_IDS: PanelId[] = [
  'frontBumper',
  'bonnet',
  'frontWingL',
  'frontWingR',
  'doorL',
  'doorR',
  'rearQuarterL',
  'rearQuarterR',
  'roof',
  'boot',
  'rearBumper',
];

export type PartId = 'frontBumper' | 'rearBumper' | 'bonnet' | 'mirrorL' | 'mirrorR' | 'lights' | 'spoiler';
export const PART_IDS: PartId[] = ['frontBumper', 'rearBumper', 'bonnet', 'mirrorL', 'mirrorR', 'lights', 'spoiler'];

export type GlassId = 'windscreen' | 'sideL' | 'sideR';
export const GLASS_IDS: GlassId[] = ['windscreen', 'sideL', 'sideR'];

export interface HitInfo {
  /** Impact energy, 0..1 (speed loss / 22 m/s). */
  strength: number;
  panel: PanelId;
  /** Body-local contact point in metres, relative to the body origin (CoG). */
  local: [number, number, number];
  /** Body-local impact direction (unit vector, pointing into the body). */
  dir: [number, number, number];
  /** Wheel index 0=FL 1=FR 2=RL 3=RR, or -1. */
  wheel: number;
}

export interface HitResult {
  /** Parts that came off on this hit (geometry / physics is spawned by the caller). */
  detached: PartId[];
  /** Glass that broke on this hit. */
  glassBroke: GlassId[];
  /** Wheel that went flat on this hit, or -1. */
  flatWheel: number;
}

export interface DamageTelemetry {
  /** 0..1 body damage */
  damage: number;
  /** 0..1 tyre wear */
  tyreWear: number;
  /** Damage as a whole percent (shown in the HUD) */
  damagePct: number;
  /** Tyre wear as a whole percent (shown in the HUD) */
  tyrePct: number;
  /** Current grip multiplier from damage + wear + steering (1 = as new) */
  gripMul: number;
  /** Current engine power multiplier from damage (1 = as new) */
  powerMul: number;
  /** Visual thresholds reached */
  cracked: boolean;
  lightsOut: boolean;
  /** System damage and losses (0..1, whole percent, and the applied factors) */
  engine: number;
  steer: number;
  body: number;
  enginePct: number;
  powerLossPct: number;
  steerPct: number;
  steerPullDeg: number;
  bodyPct: number;
  dragMul: number;
  dragPct: number;
  flat: [boolean, boolean, boolean, boolean];
  flatCount: number;
  /** Glass state */
  glass: Record<GlassId, number>;
  glassBroken: Record<GlassId, boolean>;
  /** Detached parts */
  detached: PartId[];
  /** Per-panel accumulated damage 0..1 */
  panels: Record<PanelId, number>;
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

const emptyPanels = (): Record<PanelId, number> => ({
  frontBumper: 0,
  bonnet: 0,
  frontWingL: 0,
  frontWingR: 0,
  doorL: 0,
  doorR: 0,
  rearQuarterL: 0,
  rearQuarterR: 0,
  roof: 0,
  boot: 0,
  rearBumper: 0,
});

const emptyGlass = (): Record<GlassId, number> => ({ windscreen: 0, sideL: 0, sideR: 0 });
const emptyGlassBroken = (): Record<GlassId, boolean> => ({ windscreen: false, sideL: false, sideR: false });

/**
 * Find the body panel for a point in body-local space (metres, y relative to the CoG).
 * Front of the car is -Z (same as the body profile).
 */
export function panelForBodyLocal(cfg: CarConfig, x: number, y: number, z: number): PanelId {
  const cfgBody = cfg.body;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let maxY = 0;
  for (const [pz, py] of cfgBody.profile) {
    if (pz < minZ) minZ = pz;
    if (pz > maxZ) maxZ = pz;
    if (py > maxY) maxY = py;
  }
  const cog = cfg.cogHeight;
  const halfW = cfg.width * 0.5;
  const left = x < 0;
  const wsZ = cfgBody.cabin.windshieldBase[0];
  const rrZ = cfgBody.cabin.roofRear[0];
  const side = Math.abs(x) / halfW;
  const yGround = y + cog;

  // Front section: bumper, bonnet, front wings
  if (z < wsZ - 0.12) {
    if (z < minZ + 0.5 && (side < 0.78 || yGround < cfg.height * 0.45)) return 'frontBumper';
    if (side >= 0.62) return left ? 'frontWingL' : 'frontWingR';
    if (yGround >= cfg.height * 0.52) return 'bonnet';
    return 'frontBumper';
  }
  // Cabin section: roof and doors
  if (z <= rrZ + 0.12) {
    const roofY = cfgBody.cabin.roofFront[1] - cog;
    if (y > roofY - 0.2 && side < 0.82) return 'roof';
    return left ? 'doorL' : 'doorR';
  }
  // Rear section: boot, rear quarters, rear bumper
  if (z > maxZ - 0.5 && (side < 0.78 || yGround < cfg.height * 0.45)) return 'rearBumper';
  if (side >= 0.62) return left ? 'rearQuarterL' : 'rearQuarterR';
  return 'boot';
}

/** Panel name for reports and tests. */
export const PANEL_LABEL: Record<PanelId, string> = {
  frontBumper: 'Front bumper',
  bonnet: 'Bonnet',
  frontWingL: 'Front left wing',
  frontWingR: 'Front right wing',
  doorL: 'Left door',
  doorR: 'Right door',
  rearQuarterL: 'Left rear quarter',
  rearQuarterR: 'Right rear quarter',
  roof: 'Roof',
  boot: 'Boot',
  rearBumper: 'Rear bumper',
};

const SIDE_OF: Record<PanelId, 'L' | 'R' | null> = {
  frontBumper: null,
  bonnet: null,
  frontWingL: 'L',
  frontWingR: 'R',
  doorL: 'L',
  doorR: 'R',
  rearQuarterL: 'L',
  rearQuarterR: 'R',
  roof: null,
  boot: null,
  rearBumper: null,
};

export class VehicleCondition {
  /** Overall damage 0..1 (old whole-car number; drives cracked / lightsOut thresholds) */
  damage = 0;
  tyreWear = 0;
  /** System damage 0..1 */
  engine = 0;
  steer = 0;
  body = 0;
  /** Flat tyres FL FR RL RR */
  flat: [boolean, boolean, boolean, boolean] = [false, false, false, false];
  /** Steering pull direction: -1 = left, +1 = right (set by the first steering / wheel hit) */
  pullSign = 1;
  panels: Record<PanelId, number> = emptyPanels();
  glass: Record<GlassId, number> = emptyGlass();
  glassBroken: Record<GlassId, boolean> = emptyGlassBroken();
  detached: PartId[] = [];
  /** Number of panel hits applied (for tests / telemetry). */
  hitCount = 0;

  reset(): void {
    this.damage = 0;
    this.tyreWear = 0;
    this.engine = 0;
    this.steer = 0;
    this.body = 0;
    this.flat = [false, false, false, false];
    this.pullSign = 1;
    this.panels = emptyPanels();
    this.glass = emptyGlass();
    this.glassBroken = emptyGlassBroken();
    this.detached = [];
    this.hitCount = 0;
  }

  /** Old whole-car entry point: `strength` is the sudden speed loss / 22 m/s, clamped to 0..1. */
  addImpact(strength: number): void {
    const s = clamp01(strength);
    // Light scrapes (< ~0.05) do almost nothing; hard hits cost a chunk but never more than 1
    const add = Math.max(0, s - 0.04) * 0.24;
    this.damage = Math.min(1, this.damage + add);
  }

  /**
   * Panel-aware impact. Adds permanent damage to the hit panel, feeds the systems, cracks or
   * breaks glass, flattens a hit wheel and detaches parts above their threshold.
   */
  addHit(hit: HitInfo): HitResult {
    const s = clamp01(hit.strength);
    const base = Math.max(0, s - 0.04);
    const result: HitResult = { detached: [], glassBroke: [], flatWheel: -1 };
    if (base <= 0) return result;
    this.hitCount++;
    const panel = hit.panel;

    // Overall damage (same formula as addImpact) and panel damage (adds up, capped)
    this.damage = Math.min(1, this.damage + base * 0.24);
    this.panels[panel] = Math.min(1, this.panels[panel] + base * 0.42);

    // ---- Systems ----
    // Engine: bonnet hits mostly, front bumper hits partly
    if (panel === 'bonnet') this.engine = Math.min(1, this.engine + base * 0.36);
    else if (panel === 'frontBumper') this.engine = Math.min(1, this.engine + base * 0.22);
    // Body aero drag: doors, quarters, bumpers, boot, roof (and a little for the bonnet)
    if (panel === 'doorL' || panel === 'doorR' || panel === 'rearQuarterL' || panel === 'rearQuarterR' || panel === 'rearBumper' || panel === 'boot' || panel === 'roof') {
      this.body = Math.min(1, this.body + base * 0.42);
    } else if (panel === 'frontBumper' || panel === 'bonnet') {
      this.body = Math.min(1, this.body + base * 0.18);
    } else if (panel === 'frontWingL' || panel === 'frontWingR') {
      this.body = Math.min(1, this.body + base * 0.25);
    }
    // Steering / wheels: front wing and wheel hits
    if (panel === 'frontWingL' || panel === 'frontWingR' || hit.wheel >= 0) {
      this.steer = Math.min(1, this.steer + base * 0.4);
      if (this.steer === base * 0.4) this.pullSign = hit.local[0] < 0 ? -1 : 1;
      if (hit.wheel >= 0 && s >= 0.5 && !this.flat[hit.wheel]) {
        this.flat[hit.wheel] = true;
        result.flatWheel = hit.wheel;
      }
    }

    // ---- Glass: crack grows with each hit, breaks at 1 ----
    const crack = (id: GlassId, add: number): void => {
      if (this.glassBroken[id]) return;
      const before = this.glass[id];
      const next = Math.min(1, before + add);
      this.glass[id] = next;
      if (next >= 1) {
        this.glassBroken[id] = true;
        result.glassBroke.push(id);
      }
    };
    if (panel === 'frontBumper') crack('windscreen', base * 0.32);
    if (panel === 'bonnet') crack('windscreen', base * 0.5);
    if (panel === 'roof') crack('windscreen', base * 0.42);
    if (panel === 'doorL' || panel === 'frontWingL' || panel === 'rearQuarterL') crack('sideL', base * 0.55);
    if (panel === 'doorR' || panel === 'frontWingR' || panel === 'rearQuarterR') crack('sideR', base * 0.55);

    // ---- Detachable parts (thresholds on the panel damage, plus a single very hard hit) ----
    const detach = (id: PartId): void => {
      if (this.detached.includes(id)) return;
      this.detached.push(id);
      result.detached.push(id);
    };
    if (this.panels.frontBumper >= 0.62 || (panel === 'frontBumper' && s >= 0.74)) detach('frontBumper');
    if (this.panels.rearBumper >= 0.62 || (panel === 'rearBumper' && s >= 0.74)) detach('rearBumper');
    if (this.panels.bonnet >= 0.68 || (panel === 'bonnet' && s >= 0.8)) detach('bonnet');
    if (this.panels.doorL >= 0.5 || this.panels.frontWingL >= 0.55 || (SIDE_OF[panel] === 'L' && s >= 0.72)) detach('mirrorL');
    if (this.panels.doorR >= 0.5 || this.panels.frontWingR >= 0.55 || (SIDE_OF[panel] === 'R' && s >= 0.72)) detach('mirrorR');
    if (this.panels.frontBumper >= 0.5 || this.panels.bonnet >= 0.55 || (panel === 'frontBumper' && s >= 0.62) || (panel === 'bonnet' && s >= 0.6)) detach('lights');
    if (this.panels.boot >= 0.48 || this.panels.rearBumper >= 0.5 || this.panels.rearQuarterL >= 0.55 || this.panels.rearQuarterR >= 0.55) detach('spoiler');

    return result;
  }

  /** Per fixed step: tyre wear from distance covered and sliding. */
  update(dt: number, speedAbs: number, slip: number, surfaceId: string): void {
    const surfK = surfaceId === 'asphalt' ? 1 : surfaceId === 'snow' ? 1.2 : 1.5;
    const slide = Math.min(1.5, Math.max(0, slip - 0.25));
    // per metre: 22e-6 wear (about 11 % per 5 km); sliding adds about 0.004 / s at full slide
    const wear = (speedAbs * dt * 0.000022 + slide * slide * dt * 0.0028) * surfK;
    this.tyreWear = Math.min(1, this.tyreWear + wear);
  }

  /** Grip multiplier: damage trims at most 10 %, steering damage 6 %, full tyre wear 14 %. */
  get gripMul(): number {
    return (1 - 0.1 * this.damage) * (1 - 0.06 * this.steer) * (1 - 0.14 * this.tyreWear);
  }

  /** Power multiplier: full damage trims at most 14 %, a full engine hit 42 % more. */
  get powerMul(): number {
    return (1 - 0.14 * this.damage) * (1 - 0.42 * this.engine);
  }

  /** Aero drag multiplier: up to +50 % with a fully damaged body. */
  get dragMul(): number {
    return 1 + 0.5 * this.body;
  }

  /** Steering pull in radians at the road wheels (up to about 6 deg); 0 with no steering damage. */
  get steerPull(): number {
    return this.steer * 0.11 * this.pullSign;
  }

  get cracked(): boolean {
    return this.damage >= 0.3;
  }

  get lightsOut(): boolean {
    return this.damage >= 0.65;
  }

  telemetry(): DamageTelemetry {
    const flatCount = this.flat.filter(Boolean).length;
    return {
      damage: this.damage,
      tyreWear: this.tyreWear,
      damagePct: Math.round(this.damage * 100),
      tyrePct: Math.round(this.tyreWear * 100),
      gripMul: this.gripMul,
      powerMul: this.powerMul,
      cracked: this.cracked,
      lightsOut: this.lightsOut,
      engine: this.engine,
      steer: this.steer,
      body: this.body,
      enginePct: Math.round(this.engine * 100),
      powerLossPct: Math.round((1 - this.powerMul) * 100),
      steerPct: Math.round(this.steer * 100),
      steerPullDeg: +((this.steerPull * 180) / Math.PI).toFixed(1),
      bodyPct: Math.round(this.body * 100),
      dragMul: this.dragMul,
      dragPct: Math.round((this.dragMul - 1) * 100),
      flat: [...this.flat] as [boolean, boolean, boolean, boolean],
      flatCount,
      glass: { ...this.glass },
      glassBroken: { ...this.glassBroken },
      detached: [...this.detached],
      panels: { ...this.panels },
    };
  }
}
