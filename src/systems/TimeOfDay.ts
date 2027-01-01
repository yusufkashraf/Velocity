/**
 * Day / night cycle helpers.
 * Time is in hours (0..24): the sun rises at 06:00, peaks at 12:00 and sets at 18:00.
 */

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

export interface SunState {
  hours: number;
  /** Sun altitude (radians-ish, negative at night) */
  elevation: number;
  /** 0 = night, 1 = full day */
  dayK: number;
  /** 0 = day, 1 = night */
  nightK: number;
  /** 1 at sunrise / sunset, 0 when the sun is high or well below the horizon */
  duskK: number;
  /** Light direction (towards the sun by day, towards the moon by night) */
  dir: [number, number, number];
  /** True while the light comes from the moon */
  moon: boolean;
}

/** Hours of the day that pass per real second while the slow cycle is on (24 h in 12 min). */
export const CYCLE_HOURS_PER_SECOND = 24 / 720;

export function sunAt(hours: number): SunState {
  const h = ((hours % 24) + 24) % 24;
  const u = (h - 6) / 12;
  const s = Math.sin(u * Math.PI);
  const alt = s * 1.05;
  const dayK = clamp01((s + 0.09) / 0.24);
  const nightK = 1 - dayK;
  const duskK = clamp01(1 - Math.abs(s) / 0.3);
  let dir: [number, number, number];
  let moon = false;
  if (dayK > 0.001) {
    const side = Math.cos(u * Math.PI);
    const cosAlt = Math.cos(Math.max(alt, 0.03));
    dir = [side * cosAlt, Math.sin(Math.max(alt, 0.03)) + 0.02, 0.36];
  } else {
    dir = [-0.34, 0.74, 0.42];
    moon = true;
  }
  const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  dir = [dir[0] / len, dir[1] / len, dir[2] / len];
  return { hours: h, elevation: alt, dayK, nightK, duskK, dir, moon };
}

/** "HH:MM" for a time in hours. */
export function formatClock(hours: number): string {
  const h = ((hours % 24) + 24) % 24;
  const hh = Math.floor(h);
  const mm = Math.floor((h - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}
