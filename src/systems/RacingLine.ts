/**
 * Racing line and speed profile for a circuit.
 *
 * The line is built from the centreline and its corner geometry: a lateral offset is stored for
 * every centreline sample, in the track's lateral frame (same sign convention as
 * Track.poseAt / lateralAt: positive is along the sample's right vector). The offset profile is
 * the smoothest curve that stays inside the road corridor (half width minus half a car and a
 * safety margin), so the line runs outside-inside-outside through bends. The curvature of that
 * line then gives a target speed per sample: corner speed from lateral grip, then two sweeps
 * (braking backwards from each corner, acceleration forwards out of it).
 */
import type { Track } from '../tracks/Track';

export interface RacingLine {
  count: number;
  spacing: number;
  length: number;
  /** Lateral offset from the centreline per sample (m), along the sample right vector */
  offsets: Float32Array;
  /** World position of the line point per sample */
  wx: Float32Array;
  wz: Float32Array;
  /** Lateral corridor limit per sample (m, absolute) */
  limit: Float32Array;
  /** Curvature magnitude of the line at each sample (1/m) */
  kappa: Float32Array;
  /** Signed curvature of the line (positive = right turn), smoothed over a few metres */
  signedKappa: Float32Array;
  /** Heading of the line at each sample: atan2(tx, -tz), positive = right (car yaw convention) */
  heading: Float32Array;
  /** Target speed at each sample (m/s) for the given lateral grip */
  speed: Float32Array;
  /** Ideal lap time from the speed profile (s) */
  lapEstimate: number;
  /** Signed curvature of the centreline (positive = right turn), for defending / apex logic */
  curvature: Float32Array;
}

export interface LineOptions {
  /** Half width of the car (m), default 0.95 */
  carHalfWidth?: number;
  /** Extra clearance to the white line (m), default 0.25 */
  margin?: number;
  /** Lateral acceleration budget (m/s²), default 8.2 */
  latAccel?: number;
  /** Braking deceleration budget (m/s²), default 5.8 */
  brakeDecel?: number;
  /** Forward acceleration budget (m/s²), default 3.3 */
  accel?: number;
  /** Top speed cap (m/s), default 90 */
  vMax?: number;
  /** Grip multiplier for the speed profile (weather), default 1 */
  grip?: number;
  /** Number of offset relaxation passes, default 520 */
  passes?: number;
}

const smooth = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

export function buildRacingLine(track: Track, opts: LineOptions = {}): RacingLine {
  const N = track.sampleCount;
  const sp = track.spacing;
  const samples = track.samples;
  const carHalf = opts.carHalfWidth ?? 0.95;
  const margin = opts.margin ?? 0.3;
  const latAccel = (opts.latAccel ?? 8.2) * (opts.grip ?? 1);
  const brakeDecel = (opts.brakeDecel ?? 5.8) * (opts.grip ?? 1);
  const accel = (opts.accel ?? 3.3) * (opts.grip ?? 1);
  const vMax = opts.vMax ?? 90;
  const passes = opts.passes ?? 520;

  const limit = new Float32Array(N);
  const maxOff = Math.max(0.15, track.halfWidth - carHalf - margin);
  for (let i = 0; i < N; i++) {
    // Allow half a kerb width more where the corner is tight, never beyond the kerb edge
    const k = Math.abs(samples[i].curvature);
    const extra = k > 0.02 ? Math.min(track.kerbWidth * 0.45, 0.5) : 0;
    limit[i] = Math.min(track.halfWidth - carHalf - 0.15, maxOff + extra);
  }

  // ---- 1. Offset profile: a smooth line that moves to the inside of each corner ----
  // Fixed-point relaxation of  o'' = -kappa(s)  (kappa signed, positive = right turn and the
  // lateral axis points left, so a right-hander pulls the line to negative offsets), clamped to
  // the corridor; a few pure smoothing passes at the end remove the kinks left by the clamp.
  // On a straight (kappa = 0) the equation pulls the offset back toward the centreline, so the
  // line comes out wide at entry, tight at the apex and wide again at the exit.
  const ks = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    let acc = 0;
    let wsum = 0;
    for (let k = -3; k <= 3; k++) {
      const w = 4 - Math.abs(k);
      acc += samples[(i + k + N) % N].curvature * w;
      wsum += w;
    }
    ks[i] = acc / wsum;
  }
  const ds2 = sp * sp;
  const off = new Float32Array(N);
  for (let pass = 0; pass < passes; pass++) {
    for (let k = 0; k < N; k++) {
      const i = pass % 2 === 0 ? k : N - 1 - k;
      const im = (i - 1 + N) % N;
      const ip = (i + 1) % N;
      const lap = 0.5 * (off[im] + off[ip]);
      off[i] = smooth(off[i] + 0.5 * (lap - off[i] - ks[i] * ds2 * 0.5), -limit[i], limit[i]);
    }
  }
  for (let pass = 0; pass < 14; pass++) {
    for (let i = 0; i < N; i++) {
      const im = (i - 1 + N) % N;
      const ip = (i + 1) % N;
      off[i] = smooth(off[i] + 0.3 * (0.5 * (off[im] + off[ip]) - off[i]), -limit[i], limit[i]);
    }
  }

  // ---- 2. World points on the line, then its curvature ----
  const wx = new Float32Array(N);
  const wz = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    wx[i] = samples[i].x + samples[i].rx * off[i];
    wz[i] = samples[i].z + samples[i].rz * off[i];
  }
  const kappa = new Float32Array(N);
  const curvature = new Float32Array(N);
  const win = Math.max(2, Math.round(4.0 / sp));
  const headingAt = (i: number): number => {
    const a = (i - 1 + N) % N;
    const b = (i + 1) % N;
    return Math.atan2(wx[b] - wx[a], wz[b] - wz[a]);
  };
  for (let i = 0; i < N; i++) {
    const a = (i - win + N) % N;
    const b = (i + win) % N;
    let d = headingAt(b) - headingAt(a);
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    kappa[i] = Math.abs(d) / (win * 2 * sp);
    curvature[i] = samples[i].curvature;
  }
  // Widen the curvature slightly at the entry (brake a touch earlier, inside the true corner)
  const kSmooth = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    kSmooth[i] = Math.max(kappa[i], kappa[(i - 1 + N) % N] * 0.86, kappa[(i - 2 + N) % N] * 0.68, kappa[(i + 1) % N] * 0.86, kappa[(i + 2) % N] * 0.68);
  }
  kappa.set(kSmooth);
  const signedKappa = new Float32Array(N);
  const heading = new Float32Array(N);
  const hwin = Math.max(2, Math.round(5.0 / sp));
  for (let i = 0; i < N; i++) {
    const a = (i - 1 + N) % N;
    const b = (i + 1) % N;
    heading[i] = Math.atan2(wx[b] - wx[a], -(wz[b] - wz[a]));
    const ia = (i - hwin + N) % N;
    const ib = (i + hwin) % N;
    let d = heading[ib] - heading[ia];
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    signedKappa[i] = d / (hwin * 2 * sp);
  }

  // ---- 3. Speed profile: corner limit, then braking and acceleration sweeps ----
  const speed = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const k = Math.max(kappa[i], 1e-4);
    const bankHelp = 1 + Math.min(0.18, Math.abs(samples[i].bank) * 2.2);
    speed[i] = Math.min(vMax, Math.sqrt((latAccel * bankHelp) / k));
  }
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 2 * N - 1; i >= 0; i--) {
      const a = i % N;
      const b = (i + 1) % N;
      const lim = Math.sqrt(speed[b] * speed[b] + 2 * brakeDecel * sp);
      if (lim < speed[a]) speed[a] = lim;
    }
    for (let i = 0; i < 2 * N; i++) {
      const a = i % N;
      const b = (i + 1) % N;
      const lim = Math.sqrt(speed[a] * speed[a] + 2 * accel * sp);
      if (lim < speed[b]) speed[b] = lim;
    }
  }
  let lapEstimate = 0;
  for (let i = 0; i < N; i++) lapEstimate += sp / Math.max(1, speed[i]);

  return { count: N, spacing: sp, length: N * sp, offsets: off, wx, wz, limit, kappa, signedKappa, heading, speed, lapEstimate, curvature };
}

/** Smallest / largest lateral offset and corner speed range, for test reports. */
export function lineSummary(line: RacingLine): Record<string, number> {
  let minOff = 0;
  let maxOff = 0;
  let minV = Infinity;
  let maxV = 0;
  let maxK = 0;
  for (let i = 0; i < line.count; i++) {
    minOff = Math.min(minOff, line.offsets[i]);
    maxOff = Math.max(maxOff, line.offsets[i]);
    minV = Math.min(minV, line.speed[i]);
    maxV = Math.max(maxV, line.speed[i]);
    maxK = Math.max(maxK, line.kappa[i]);
  }
  return {
    samples: line.count,
    minOffset: +minOff.toFixed(2),
    maxOffset: +maxOff.toFixed(2),
    minKmh: Math.round(minV * 3.6),
    maxKmh: Math.round(maxV * 3.6),
    minRadiusM: maxK > 0 ? +(1 / maxK).toFixed(1) : 0,
    lapEstimateS: +line.lapEstimate.toFixed(2),
  };
}
