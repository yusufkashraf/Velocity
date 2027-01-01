/**
 * Damage and tyre wear for a drive run.
 *
 * Damage comes from hard impacts (sudden speed loss) and is forgiving: one heavy hit costs a few
 * percent, the effect is capped, and it only trims peak grip and power slightly. Tyre wear builds
 * with distance and sliding and slowly lowers grip, so a long run gets gradually trickier.
 * The visuals and the HUD read the same numbers.
 */

export interface DamageTelemetry {
  /** 0..1 body damage */
  damage: number;
  /** 0..1 tyre wear */
  tyreWear: number;
  /** Damage as a whole percent (shown in the HUD) */
  damagePct: number;
  /** Tyre wear as a whole percent (shown in the HUD) */
  tyrePct: number;
  /** Current grip multiplier from damage + wear (1 = as new) */
  gripMul: number;
  /** Current engine power multiplier from damage (1 = as new) */
  powerMul: number;
  /** Visual thresholds reached */
  cracked: boolean;
  lightsOut: boolean;
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

export class VehicleCondition {
  damage = 0;
  tyreWear = 0;

  reset(): void {
    this.damage = 0;
    this.tyreWear = 0;
  }

  /** Add damage from an impact. `strength` is the sudden speed loss / 22 m/s, clamped to 0..1. */
  addImpact(strength: number): void {
    const s = clamp01(strength);
    // Light scrapes (< ~0.05) do almost nothing; hard hits cost a chunk but never more than 1
    const add = Math.max(0, s - 0.04) * 0.24;
    this.damage = Math.min(1, this.damage + add);
  }

  /** Per fixed step: tyre wear from distance covered and sliding. */
  update(dt: number, speedAbs: number, slip: number, surfaceId: string): void {
    const surfK = surfaceId === 'asphalt' ? 1 : surfaceId === 'snow' ? 1.2 : 1.5;
    const slide = Math.min(1.5, Math.max(0, slip - 0.25));
    // per metre: 22e-6 wear (about 11 % per 5 km); sliding adds about 0.004 / s at full slide
    const wear = (speedAbs * dt * 0.000022 + slide * slide * dt * 0.0028) * surfK;
    this.tyreWear = Math.min(1, this.tyreWear + wear);
  }

  /** Grip multiplier: damage trims at most 10 %, full tyre wear at most 14 %. */
  get gripMul(): number {
    return (1 - 0.1 * this.damage) * (1 - 0.14 * this.tyreWear);
  }

  /** Power multiplier: full damage trims at most 14 % of engine output. */
  get powerMul(): number {
    return 1 - 0.14 * this.damage;
  }

  get cracked(): boolean {
    return this.damage >= 0.3;
  }

  get lightsOut(): boolean {
    return this.damage >= 0.65;
  }

  telemetry(): DamageTelemetry {
    return {
      damage: this.damage,
      tyreWear: this.tyreWear,
      damagePct: Math.round(this.damage * 100),
      tyrePct: Math.round(this.tyreWear * 100),
      gripMul: this.gripMul,
      powerMul: this.powerMul,
      cracked: this.cracked,
      lightsOut: this.lightsOut,
    };
  }
}
