/**
 * Weather definitions and runtime weather state.
 *
 * Each weather changes both the look (rain, snow, cloud, fog, wet road) and the physics:
 *  - asphaltGrip / snowGrip / offGrip multiply the surface grip (dry asphalt = 1.0),
 *  - rollingAdd adds rolling resistance on asphalt (standing water, slush),
 *  - wetness drives the wet-road look and the rain splash particles.
 * The runtime state is blended over a few seconds when the weather changes.
 */

export type WeatherId = 'clear' | 'partlyCloudy' | 'overcast' | 'lightRain' | 'heavyRain' | 'fog' | 'snow';

export interface WeatherDef {
  id: WeatherId;
  label: string;
  short: string;
  /** Grip multiplier on asphalt (kerbs share the asphalt collider) */
  asphaltGrip: number;
  /** Grip multiplier on grass and sand run-off */
  offGrip: number;
  /** Grip multiplier on a snow surface */
  snowGrip: number;
  /** Added rolling resistance on asphalt */
  rollingAdd: number;
  /** 0..1: wet road look and rain splashes */
  wetness: number;
  /** 0..1: cloud cover on the sky and light dimming */
  cloud: number;
  /** Fog distance multiplier (near / far both scale down below 1) */
  fogScale: number;
  /** 0..1 rain particle amount */
  rain: number;
  /** 0..1 snow particle amount */
  snow: number;
}

/** Blended weather values used by the physics, the scene and the HUD every frame. */
export interface WeatherState {
  id: WeatherId;
  label: string;
  asphaltGrip: number;
  offGrip: number;
  snowGrip: number;
  rollingAdd: number;
  wetness: number;
  cloud: number;
  fogScale: number;
  rain: number;
  snow: number;
}

export const WEATHER_DEFS: WeatherDef[] = [
  {
    id: 'clear',
    label: 'Clear',
    short: 'CLEAR',
    asphaltGrip: 1.0,
    offGrip: 1.0,
    snowGrip: 1.0,
    rollingAdd: 0,
    wetness: 0,
    cloud: 0.06,
    fogScale: 1.0,
    rain: 0,
    snow: 0,
  },
  {
    id: 'partlyCloudy',
    label: 'Partly cloudy',
    short: 'PARTLY CLOUDY',
    asphaltGrip: 1.0,
    offGrip: 1.0,
    snowGrip: 1.0,
    rollingAdd: 0,
    wetness: 0,
    cloud: 0.42,
    fogScale: 0.96,
    rain: 0,
    snow: 0,
  },
  {
    id: 'overcast',
    label: 'Overcast',
    short: 'OVERCAST',
    asphaltGrip: 0.97,
    offGrip: 0.94,
    snowGrip: 0.96,
    rollingAdd: 0.001,
    wetness: 0.18,
    cloud: 0.86,
    fogScale: 0.88,
    rain: 0,
    snow: 0,
  },
  {
    id: 'lightRain',
    label: 'Light rain',
    short: 'LIGHT RAIN',
    asphaltGrip: 0.84,
    offGrip: 0.74,
    snowGrip: 0.82,
    rollingAdd: 0.004,
    wetness: 0.72,
    cloud: 0.93,
    fogScale: 0.76,
    rain: 0.45,
    snow: 0,
  },
  {
    id: 'heavyRain',
    label: 'Heavy rain',
    short: 'HEAVY RAIN',
    asphaltGrip: 0.7,
    offGrip: 0.58,
    snowGrip: 0.72,
    rollingAdd: 0.009,
    wetness: 1.0,
    cloud: 1.0,
    fogScale: 0.56,
    rain: 1.0,
    snow: 0,
  },
  {
    id: 'fog',
    label: 'Fog',
    short: 'FOG',
    asphaltGrip: 0.92,
    offGrip: 0.86,
    snowGrip: 0.9,
    rollingAdd: 0.002,
    wetness: 0.38,
    cloud: 0.88,
    fogScale: 0.22,
    rain: 0,
    snow: 0,
  },
  {
    id: 'snow',
    label: 'Snow',
    short: 'SNOW',
    asphaltGrip: 0.62,
    offGrip: 0.8,
    snowGrip: 0.8,
    rollingAdd: 0.011,
    wetness: 0.45,
    cloud: 0.92,
    fogScale: 0.6,
    rain: 0,
    snow: 1.0,
  },
];

export const WEATHER_IDS: WeatherId[] = WEATHER_DEFS.map((w) => w.id);

export function isWeatherId(id: unknown): id is WeatherId {
  return typeof id === 'string' && WEATHER_IDS.includes(id as WeatherId);
}

export function getWeatherDef(id: string): WeatherDef {
  return WEATHER_DEFS.find((w) => w.id === id) ?? WEATHER_DEFS[0];
}

export function weatherStateOf(def: WeatherDef): WeatherState {
  return {
    id: def.id,
    label: def.label,
    asphaltGrip: def.asphaltGrip,
    offGrip: def.offGrip,
    snowGrip: def.snowGrip,
    rollingAdd: def.rollingAdd,
    wetness: def.wetness,
    cloud: def.cloud,
    fogScale: def.fogScale,
    rain: def.rain,
    snow: def.snow,
  };
}

const LERP_KEYS: Array<keyof Pick<WeatherState, 'asphaltGrip' | 'offGrip' | 'snowGrip' | 'rollingAdd' | 'wetness' | 'cloud' | 'fogScale' | 'rain' | 'snow'>> = [
  'asphaltGrip',
  'offGrip',
  'snowGrip',
  'rollingAdd',
  'wetness',
  'cloud',
  'fogScale',
  'rain',
  'snow',
];

/** Blend two weather states (t = 0 → a, 1 → b); the id / label come from b once t ≥ 0.5. */
export function blendWeather(a: WeatherState, b: WeatherState, t: number, out: WeatherState): WeatherState {
  const s = Math.max(0, Math.min(1, t));
  for (const k of LERP_KEYS) out[k] = a[k] + (b[k] - a[k]) * s;
  out.id = s < 0.5 ? a.id : b.id;
  out.label = s < 0.5 ? a.label : b.label;
  return out;
}

/** Neutral weather used by the isolated physics tests (dry, full grip). */
export const NEUTRAL_WEATHER: WeatherState = weatherStateOf(WEATHER_DEFS[0]);

/**
 * Endless modes change the weather on their own. This picks the next weather from the current
 * one with a random walk over the weather list (never the same twice in a row).
 */
export function nextAutoWeather(current: WeatherId, rng: () => number): WeatherId {
  const rings: Record<WeatherId, WeatherId[]> = {
    clear: ['partlyCloudy', 'partlyCloudy', 'overcast', 'clear'],
    partlyCloudy: ['clear', 'overcast', 'overcast', 'lightRain'],
    overcast: ['partlyCloudy', 'lightRain', 'lightRain', 'fog', 'heavyRain'],
    lightRain: ['overcast', 'heavyRain', 'heavyRain', 'fog', 'snow'],
    heavyRain: ['lightRain', 'lightRain', 'overcast', 'fog'],
    fog: ['overcast', 'lightRain', 'clear'],
    snow: ['overcast', 'lightRain', 'fog', 'snow'],
  };
  const opts = rings[current] ?? ['clear'];
  const pick = opts[Math.floor(rng() * opts.length) % opts.length];
  return pick === current ? 'overcast' : pick;
}
