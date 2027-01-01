/**
 * Ghost car and lap-trace storage (Phase 11 hot-lap tools).
 *
 * ONE file per circuit (`velocity.ghost.<circuitId>`):
 *  - `best`: the recording of the circuit's best valid lap (position, rotation, front-wheel steer
 *    at 30 Hz, quantised) plus the small trace of the same lap, tagged with the car that set it.
 *    Only a lap that beats the saved circuit best replaces it, so the ghost frames never grow
 *    beyond one lap.
 *  - `cars`: per car (up to 6) the best lap's trace only (distance / time pairs at 15 Hz, 4 bytes
 *    each) used for the live delta. No frames are kept per car.
 *
 * Numbers: 120 Hz physics ticks are recorded, then the lap is compressed to 30 Hz for the ghost
 * (about 22 bytes per frame: 3 × float32 position, 4 × int16 rotation, int16 steer) and 15 Hz for
 * the trace (2 × uint16 per pair: distance in 0.1 m, time in 0.01 s). A 55 s lap is about 36 KB of
 * frames and 4.4 KB of trace before base64. That keeps six circuits well inside localStorage.
 */

export const GHOST_RATE = 30;
export const GHOST_SAMPLE_TICKS = 4; // 120 Hz / 30 Hz
export const TRACE_RATE = 15;
export const TRACE_SAMPLE_TICKS = 8; // 120 Hz / 15 Hz

export interface GhostRecording {
  carId: string;
  lap: number;
  rate: number;
  count: number;
  /** count × 8 floats: x, y, z, qx, qy, qz, qw, steer */
  frames: Float32Array;
  splits: [number | null, number | null, number | null];
}

export interface LapTraceRec {
  lap: number;
  splits: [number | null, number | null, number | null];
  /** distance (0.1 m) / time (0.01 s) pairs */
  trace: Uint16Array;
}

interface TraceJson {
  lap: number;
  splits: [number | null, number | null, number | null];
  trace: string;
}

interface BestJson extends TraceJson {
  carId: string;
  rate: number;
  count: number;
  frames: string;
}

interface GhostFileJson {
  v: number;
  best?: BestJson;
  cars?: Record<string, TraceJson>;
}

const MAX_CAR_TRACES = 6;

// ---------------------------------------------------------------------------------------------
// base64 helpers (binary safe, chunked)
// ---------------------------------------------------------------------------------------------

function b64FromBytes(bytes: Uint8Array): string {
  let out = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(bytes.length, i + chunk)) as unknown as number[]);
  }
  return btoa(out);
}

function bytesFromB64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Trace helpers (distance -> reference time)
// ---------------------------------------------------------------------------------------------

/** Reference time (s) at a lap distance (m) from a distance/time trace. */
export function traceTimeAt(trace: Uint16Array, distM: number): number | null {
  const n = trace.length >> 1;
  if (n < 2) return null;
  const d = Math.max(0, Math.min(65535, distM * 10));
  // Binary search for the last pair with distance <= d
  let lo = 0;
  let hi = n - 1;
  if (d <= trace[0]) return trace[1] / 100;
  if (d >= trace[(n - 1) * 2]) return trace[(n - 1) * 2 + 1] / 100;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (trace[mid * 2] <= d) lo = mid;
    else hi = mid;
  }
  const d0 = trace[lo * 2];
  const t0 = trace[lo * 2 + 1];
  const d1 = trace[hi * 2];
  const t1 = trace[hi * 2 + 1];
  if (d1 <= d0) return t1 / 100;
  const f = (d - d0) / (d1 - d0);
  return (t0 + (t1 - t0) * f) / 100;
}

/** Total lap time (s) of a trace (last pair). */
export function traceLapTime(trace: Uint16Array): number {
  const n = trace.length >> 1;
  return n > 0 ? trace[(n - 1) * 2 + 1] / 100 : 0;
}

function encodeTrace(trace: Uint16Array): string {
  const bytes = new Uint8Array(trace.buffer, trace.byteOffset, trace.byteLength);
  return b64FromBytes(bytes);
}

function decodeTrace(s: string): Uint16Array {
  const bytes = bytesFromB64(s);
  const out = new Uint16Array(Math.floor(bytes.byteLength / 2));
  const dv = new DataView(bytes.buffer, bytes.byteOffset, out.byteLength);
  for (let i = 0; i < out.length; i++) out[i] = dv.getUint16(i * 2, true);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Per-tick recorders
// ---------------------------------------------------------------------------------------------

/**
 * Records the ghost frames every fixed physics tick (x, y, z, quat, steer). The lap is thinned to
 * 30 Hz and quantised when it finishes. A hard tick cap bounds memory (180 s at 120 Hz).
 */
export class FrameRecorder {
  private static readonly CAP = 120 * 180;
  private readonly ticks: Float32Array;
  count = 0;

  constructor() {
    this.ticks = new Float32Array(FrameRecorder.CAP * 8);
  }

  reset(): void {
    this.count = 0;
  }

  push(x: number, y: number, z: number, qx: number, qy: number, qz: number, qw: number, steer: number): void {
    if (this.count >= FrameRecorder.CAP) return;
    const o = this.count * 8;
    const a = this.ticks;
    a[o] = x;
    a[o + 1] = y;
    a[o + 2] = z;
    a[o + 3] = qx;
    a[o + 4] = qy;
    a[o + 5] = qz;
    a[o + 6] = qw;
    a[o + 7] = steer;
    this.count++;
  }

  /** Thin to GHOST_RATE and pack into `count × 8` floats (position kept, quat / steer unquantised). */
  finish(): { frames: Float32Array; count: number; rate: number } {
    const stride = GHOST_SAMPLE_TICKS;
    const count = Math.max(1, Math.ceil(this.count / stride));
    const frames = new Float32Array(count * 8);
    for (let i = 0; i < count; i++) {
      const s = Math.min(this.count - 1, i * stride);
      const o = s * 8;
      frames.set(this.ticks.subarray(o, o + 8), i * 8);
    }
    return { frames, count, rate: GHOST_RATE };
  }
}

/** Small distance / time trace of the current lap (15 Hz), used for the live delta. */
export class TraceRecorder {
  private static readonly MAX_PAIRS = 2400; // 160 s at 15 Hz
  private readonly pairs: Uint16Array;
  private n = 0;
  private nextT = 0;

  constructor() {
    this.pairs = new Uint16Array(TraceRecorder.MAX_PAIRS * 2);
  }

  reset(): void {
    this.n = 0;
    this.nextT = 0;
  }

  get count(): number {
    return this.n;
  }

  /** Call every physics tick while the lap clock runs. */
  sample(lapTimeS: number, distM: number): void {
    if (lapTimeS < this.nextT - 1e-6 || this.n >= TraceRecorder.MAX_PAIRS) return;
    this.nextT = lapTimeS + 1 / TRACE_RATE;
    const d = Math.max(0, Math.min(65535, Math.round(distM * 10)));
    const t = Math.max(0, Math.min(65535, Math.round(lapTimeS * 100)));
    this.pairs[this.n * 2] = d;
    this.pairs[this.n * 2 + 1] = t;
    this.n++;
  }

  finish(): Uint16Array {
    return this.pairs.slice(0, Math.max(2, this.n) * 2);
  }
}

// ---------------------------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------------------------

export function ghostKey(circuitId: string): string {
  return `velocity.ghost.${circuitId}`;
}

function readFile(circuitId: string): GhostFileJson | null {
  try {
    const raw = localStorage.getItem(ghostKey(circuitId));
    if (!raw) return null;
    const v = JSON.parse(raw) as GhostFileJson;
    if (!v || typeof v !== 'object' || v.v !== 1) return null;
    return v;
  } catch {
    return null;
  }
}

function writeFile(circuitId: string, file: GhostFileJson): boolean {
  try {
    localStorage.setItem(ghostKey(circuitId), JSON.stringify(file));
    return true;
  } catch {
    // Storage full: drop the per-car traces (small but many) and try once more with the best only
    try {
      if (file.cars) {
        delete file.cars;
        localStorage.setItem(ghostKey(circuitId), JSON.stringify(file));
        return true;
      }
    } catch {
      // give up: the ghost still works for this session in memory
    }
    return false;
  }
}

function pruneCars(cars: Record<string, TraceJson>): void {
  const keys = Object.keys(cars);
  if (keys.length <= MAX_CAR_TRACES) return;
  // Drop the slowest car traces
  keys.sort((a, b) => (cars[b].lap ?? 1e9) - (cars[a].lap ?? 1e9));
  while (keys.length > MAX_CAR_TRACES) {
    const k = keys.shift()!;
    delete cars[k];
  }
}

export interface NewGhost extends LapTraceRec {
  carId: string;
  frames: Float32Array;
  count: number;
  rate: number;
}

/** Save the new circuit-best ghost (frames + trace) and the car trace for the same lap. */
export function saveBestGhost(circuitId: string, rec: NewGhost): boolean {
  const file = readFile(circuitId) ?? { v: 1 };
  const frames = new Uint8Array(rec.count * 22);
  const dv = new DataView(frames.buffer);
  const q = (v: number): number => Math.max(-32767, Math.min(32767, Math.round(v * 32767)));
  for (let i = 0; i < rec.count; i++) {
    const o = i * 8;
    const b = i * 22;
    dv.setFloat32(b, rec.frames[o], true);
    dv.setFloat32(b + 4, rec.frames[o + 1], true);
    dv.setFloat32(b + 8, rec.frames[o + 2], true);
    dv.setInt16(b + 12, q(rec.frames[o + 3]), true);
    dv.setInt16(b + 14, q(rec.frames[o + 4]), true);
    dv.setInt16(b + 16, q(rec.frames[o + 5]), true);
    dv.setInt16(b + 18, q(rec.frames[o + 6]), true);
    dv.setInt16(b + 20, Math.max(-32767, Math.min(32767, Math.round(rec.frames[o + 7] * 20000))), true);
  }
  file.v = 1;
  file.best = {
    carId: rec.carId,
    lap: +rec.lap.toFixed(3),
    splits: rec.splits,
    rate: rec.rate,
    count: rec.count,
    frames: b64FromBytes(frames),
    trace: encodeTrace(rec.trace),
  };
  file.cars = file.cars ?? {};
  file.cars[rec.carId] = { lap: +rec.lap.toFixed(3), splits: rec.splits, trace: encodeTrace(rec.trace) };
  pruneCars(file.cars);
  return writeFile(circuitId, file);
}

/** Save (or keep) the best lap trace for one car on one circuit (delta reference). */
export function saveCarTrace(circuitId: string, carId: string, rec: LapTraceRec): boolean {
  const file = readFile(circuitId) ?? { v: 1 };
  const prev = file.cars?.[carId];
  if (prev && typeof prev.lap === 'number' && prev.lap <= rec.lap + 1e-6) return false;
  file.v = 1;
  file.cars = file.cars ?? {};
  file.cars[carId] = { lap: +rec.lap.toFixed(3), splits: rec.splits, trace: encodeTrace(rec.trace) };
  pruneCars(file.cars);
  return writeFile(circuitId, file);
}

/** Decode the circuit's best ghost lap, or null when there is none. */
export function loadGhostRecording(circuitId: string): GhostRecording | null {
  const file = readFile(circuitId);
  const b = file?.best;
  if (!b || typeof b.frames !== 'string' || !(b.count > 0)) return null;
  try {
    const bytes = bytesFromB64(b.frames);
    const count = Math.floor(bytes.byteLength / 22);
    if (count < 2) return null;
    const dv = new DataView(bytes.buffer, bytes.byteOffset, count * 22);
    const frames = new Float32Array(count * 8);
    for (let i = 0; i < count; i++) {
      const o = i * 8;
      const p = i * 22;
      frames[o] = dv.getFloat32(p, true);
      frames[o + 1] = dv.getFloat32(p + 4, true);
      frames[o + 2] = dv.getFloat32(p + 8, true);
      frames[o + 3] = dv.getInt16(p + 12, true) / 32767;
      frames[o + 4] = dv.getInt16(p + 14, true) / 32767;
      frames[o + 5] = dv.getInt16(p + 16, true) / 32767;
      frames[o + 6] = dv.getInt16(p + 18, true) / 32767;
      frames[o + 7] = dv.getInt16(p + 20, true) / 20000;
    }
    return { carId: String(b.carId), lap: Number(b.lap) || 0, rate: Number(b.rate) || GHOST_RATE, count, frames, splits: b.splits ?? [null, null, null] };
  } catch {
    return null;
  }
}

/** Saved best trace for one car on one circuit (delta reference), or null. */
export function loadCarTrace(circuitId: string, carId: string): LapTraceRec | null {
  const file = readFile(circuitId);
  const c = file?.cars?.[carId];
  if (!c || typeof c.trace !== 'string') return null;
  try {
    return { lap: Number(c.lap) || 0, splits: c.splits ?? [null, null, null], trace: decodeTrace(c.trace) };
  } catch {
    return null;
  }
}

/** Size and content summary of the circuit's ghost file (for docs / tests). */
export function ghostFileInfo(circuitId: string): { bytes: number; carId: string | null; lap: number | null; frames: number; cars: string[] } | null {
  try {
    const raw = localStorage.getItem(ghostKey(circuitId));
    if (!raw) return null;
    const file = JSON.parse(raw) as GhostFileJson;
    return {
      bytes: raw.length,
      carId: file.best?.carId ?? null,
      lap: file.best?.lap ?? null,
      frames: file.best?.count ?? 0,
      cars: Object.keys(file.cars ?? {}),
    };
  } catch {
    return null;
  }
}
