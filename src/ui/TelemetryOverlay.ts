/**
 * Telemetry overlay (Phase 11): one canvas 2D panel drawn on top of the HUD.
 *  - throttle / brake traces over the last 4 s
 *  - tyre slip per wheel (slip ratio and slip angle combined, 0..100 %)
 *  - lateral / longitudinal g-forces and a simple g-g circle
 *
 * No DOM per value: everything is one <canvas> redrawn each frame (about 0.1–0.3 ms of 2D work).
 * When the overlay is off, update() returns at once and nothing is drawn or sampled.
 */

export interface OverlayWheel {
  contact: boolean;
  slipRatio: number;
  slipAngle: number;
}

export interface OverlayTelemetry {
  throttle: number;
  brake: number;
  gLat: number;
  gLong: number;
  speedKmh: number;
  wheels: OverlayWheel[];
}

const W = 320;
const H = 212;
const HIST_N = 120; // 4 s at 30 Hz
const SAMPLE_DT = 1 / 30;
const WHEEL_NAMES = ['FL', 'FR', 'RL', 'RR'];

function clamp(v: number, a: number, b: number): number {
  return v < a ? a : v > b ? b : v;
}

export class TelemetryOverlay {
  private readonly ctx: CanvasRenderingContext2D;
  private visible = false;
  /** ring of (throttle, brake, gLat, gLong) */
  private readonly hist = new Float32Array(HIST_N * 4);
  private head = 0;
  private n = 0;
  private acc = 0;
  private ms = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('telemetry canvas: no 2D context');
    this.ctx = ctx;
    this.canvas.width = W;
    this.canvas.height = H;
  }

  get isVisible(): boolean {
    return this.visible;
  }

  setVisible(on: boolean): void {
    if (on === this.visible) return;
    this.visible = on;
    this.canvas.classList.toggle('hidden', !on);
    if (!on) {
      this.n = 0;
      this.head = 0;
      this.acc = 0;
      this.ctx.clearRect(0, 0, W, H);
    }
  }

  /** Call once per rendered frame. No work at all when the overlay is off. */
  update(dt: number, d: OverlayTelemetry): void {
    if (!this.visible) return;
    const t0 = performance.now();
    // Sample history at 30 Hz
    this.acc += dt;
    if (this.acc >= SAMPLE_DT || this.n === 0) {
      this.acc = Math.min(this.acc % SAMPLE_DT, SAMPLE_DT);
      const o = this.head * 4;
      this.hist[o] = d.throttle;
      this.hist[o + 1] = d.brake;
      this.hist[o + 2] = d.gLat;
      this.hist[o + 3] = d.gLong;
      this.head = (this.head + 1) % HIST_N;
      if (this.n < HIST_N) this.n++;
    }
    this.draw(d);
    this.ms = this.ms * 0.9 + (performance.now() - t0) * 0.1;
  }

  stats() {
    return { visible: this.visible, ms: +this.ms.toFixed(3), samples: this.n };
  }

  private draw(d: OverlayTelemetry): void {
    const c = this.ctx;
    c.clearRect(0, 0, W, H);
    // Panel
    c.fillStyle = 'rgba(6, 9, 13, 0.74)';
    c.beginPath();
    c.roundRect(0.5, 0.5, W - 1, H - 1, 12);
    c.fill();
    c.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    c.lineWidth = 1;
    c.stroke();

    c.textBaseline = 'alphabetic';
    c.font = '800 10px "Barlow Semi Condensed", "Segoe UI", system-ui, Arial, sans-serif';
    c.fillStyle = 'rgba(255, 255, 255, 0.55)';
    c.fillText('TELEMETRY', 10, 14);
    c.textAlign = 'right';
    c.fillText(`${Math.round(d.speedKmh)} KM/H`, W - 10, 14);
    c.textAlign = 'left';

    // ---- Throttle / brake traces (last 4 s) ----
    const tx = 10;
    const ty = 42;
    const tw = 140;
    const th = 50;
    c.fillStyle = 'rgba(255, 255, 255, 0.04)';
    c.fillRect(tx, ty, tw, th);
    c.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    c.beginPath();
    c.moveTo(tx, ty + th * 0.5);
    c.lineTo(tx + tw, ty + th * 0.5);
    c.stroke();
    c.font = '700 9px "Barlow Semi Condensed", "Segoe UI", system-ui, Arial, sans-serif';
    c.fillStyle = 'rgba(109, 255, 138, 0.9)';
    c.fillText('THR', tx, 21);
    c.fillStyle = 'rgba(255, 107, 107, 0.9)';
    c.fillText('BRK', tx + 26, 21);
    c.fillStyle = 'rgba(255, 255, 255, 0.4)';
    c.fillText('4 s', tx + tw - 14, 21);
    const count = this.n;
    if (count >= 2) {
      const start = (this.head - count + HIST_N) % HIST_N;
      // Throttle
      c.strokeStyle = '#6dff8a';
      c.lineWidth = 1.4;
      c.beginPath();
      for (let k = 0; k < count; k++) {
        const idx = (start + k) % HIST_N;
        const x = tx + (k / (HIST_N - 1)) * tw;
        const y = ty + th - clamp(this.hist[idx * 4], 0, 1) * th;
        if (k === 0) c.moveTo(x, y);
        else c.lineTo(x, y);
      }
      c.stroke();
      // Brake
      c.strokeStyle = '#ff6b6b';
      c.beginPath();
      for (let k = 0; k < count; k++) {
        const idx = (start + k) % HIST_N;
        const x = tx + (k / (HIST_N - 1)) * tw;
        const y = ty + th - clamp(this.hist[idx * 4 + 1], 0, 1) * th;
        if (k === 0) c.moveTo(x, y);
        else c.lineTo(x, y);
      }
      c.stroke();
    }

    // ---- Tyre slip per wheel ----
    c.font = '800 10px "Barlow Semi Condensed", "Segoe UI", system-ui, Arial, sans-serif';
    c.fillStyle = 'rgba(255, 255, 255, 0.55)';
    c.fillText('TYRE SLIP', 10, 110);
    const bx = 34;
    const bw = 88;
    for (let i = 0; i < 4; i++) {
      const w = d.wheels[i];
      const y = 118 + i * 20;
      c.font = '800 10px "Barlow Semi Condensed", "Segoe UI", system-ui, Arial, sans-serif';
      c.fillStyle = 'rgba(255, 255, 255, 0.7)';
      c.fillText(WHEEL_NAMES[i], 10, y + 9);
      c.fillStyle = 'rgba(255, 255, 255, 0.07)';
      c.fillRect(bx, y, bw, 11);
      if (w) {
        // Combined slip: |slip ratio| / 1.0 or |slip angle| / 0.5 rad, whichever is larger
        const v = clamp(Math.max(Math.abs(w.slipRatio) / 1.0, Math.abs(w.slipAngle) / 0.5), 0, 1);
        const r = Math.round(80 + 175 * v);
        const g = Math.round(220 - 150 * v);
        const b = Math.round(120 - 90 * v);
        c.fillStyle = w.contact ? `rgb(${r},${g},${b})` : 'rgba(120,120,120,0.5)';
        c.fillRect(bx + 1, y + 1, Math.max(0, (bw - 2) * v), 9);
        c.font = '700 9px "Barlow Semi Condensed", "Segoe UI", system-ui, Arial, sans-serif';
        c.fillStyle = 'rgba(255, 255, 255, 0.75)';
        c.fillText(`${Math.round(v * 100)}%`, bx + bw + 8, y + 9);
      } else {
        c.fillStyle = 'rgba(255, 255, 255, 0.3)';
        c.fillText('--', bx + bw + 8, y + 9);
      }
    }

    // ---- G-g circle (2 g range) ----
    const cx = 238;
    const cy = 72;
    const rad = 42;
    const gScale = rad / 2;
    c.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    c.lineWidth = 1;
    c.beginPath();
    c.arc(cx, cy, rad, 0, Math.PI * 2);
    c.stroke();
    c.beginPath();
    c.arc(cx, cy, rad * 0.5, 0, Math.PI * 2);
    c.stroke();
    c.strokeStyle = 'rgba(255, 255, 255, 0.09)';
    c.beginPath();
    c.moveTo(cx - rad, cy);
    c.lineTo(cx + rad, cy);
    c.moveTo(cx, cy - rad);
    c.lineTo(cx, cy + rad);
    c.stroke();
    // Trail of the last 24 samples (0.8 s)
    const trail = Math.min(count, 24);
    if (trail >= 2) {
      c.strokeStyle = 'rgba(216, 255, 60, 0.45)';
      c.lineWidth = 1.2;
      c.beginPath();
      for (let k = 0; k < trail; k++) {
        const idx = (this.head - trail + k + HIST_N) % HIST_N;
        const x = cx + clamp(this.hist[idx * 4 + 2], -2, 2) * gScale;
        const y = cy - clamp(this.hist[idx * 4 + 3], -2, 2) * gScale;
        if (k === 0) c.moveTo(x, y);
        else c.lineTo(x, y);
      }
      c.stroke();
    }
    const gx = cx + clamp(d.gLat, -2, 2) * gScale;
    const gy = cy - clamp(d.gLong, -2, 2) * gScale;
    c.fillStyle = '#d8ff3c';
    c.beginPath();
    c.arc(gx, gy, 3.4, 0, Math.PI * 2);
    c.fill();
    c.font = '700 9px "Barlow Semi Condensed", "Segoe UI", system-ui, Arial, sans-serif';
    c.fillStyle = 'rgba(255, 255, 255, 0.4)';
    c.textAlign = 'right';
    c.fillText('ACC', cx, cy - rad - 3);
    c.textAlign = 'left';

    // Readouts
    c.font = '800 11px "Barlow Semi Condensed", "Segoe UI", system-ui, Arial, sans-serif';
    const lat = d.gLat;
    const lon = d.gLong;
    c.fillStyle = 'rgba(255, 255, 255, 0.55)';
    c.fillText('LAT', 168, 136);
    c.fillText('LON', 168, 152);
    c.textAlign = 'right';
    c.fillStyle = lat >= 0 ? '#d8ff3c' : '#ff9a5a';
    c.fillText(`${lat >= 0 ? '+' : '−'}${Math.abs(lat).toFixed(2)} g`, W - 10, 136);
    c.fillStyle = lon >= 0 ? '#6dff8a' : '#ff6b6b';
    c.fillText(`${lon >= 0 ? '+' : '−'}${Math.abs(lon).toFixed(2)} g`, W - 10, 152);
    // Pedal percentages
    c.fillStyle = 'rgba(255, 255, 255, 0.55)';
    c.textAlign = 'left';
    c.fillText('THR', 168, 174);
    c.fillText('BRK', 168, 190);
    c.textAlign = 'right';
    c.fillStyle = '#6dff8a';
    c.fillText(`${Math.round(clamp(d.throttle, 0, 1) * 100)}%`, W - 10, 174);
    c.fillStyle = '#ff6b6b';
    c.fillText(`${Math.round(clamp(d.brake, 0, 1) * 100)}%`, W - 10, 190);
    c.textAlign = 'left';
  }
}
