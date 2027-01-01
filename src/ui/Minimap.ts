import * as THREE from 'three';

const MAP_UP = new THREE.Vector3(0, 1, 0);

export interface MinimapCar {
  x: number;
  z: number;
  isPlayer: boolean;
  position?: number;
}

export interface MinimapData {
  /** Circuit centreline points (world x, z) */
  pts: number[][];
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  cars: MinimapCar[];
  /** Player heading (radians, world yaw; 0 = -Z) */
  heading: number;
  /** Lap fraction positions for the sector ticks */
  circuitId: string;
}

const W = 360;
const PAD = 26;
const MAP_COLOR = 'rgba(255,255,255,0.16)';
const MAP_INNER = 'rgba(216,255,60,0.5)';

/**
 * 2D canvas minimap: the circuit outline is drawn once to an offscreen canvas (only when the
 * circuit changes), then each update just blits it and draws the car dots on top.
 */
export class Minimap {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly layer: HTMLCanvasElement;
  private readonly layerCtx: CanvasRenderingContext2D;
  private layerKey = '';
  private map: { sx: number; sy: number; tx: number; ty: number } = { sx: 1, sy: 1, tx: 0, ty: 0 };
  private lastDraw = 0;
  private readonly v = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private carsDrawn = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.canvas.width = W;
    this.canvas.height = W;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas not available');
    this.ctx = ctx;
    this.layer = document.createElement('canvas');
    this.layer.width = W;
    this.layer.height = W;
    const lctx = this.layer.getContext('2d');
    if (!lctx) throw new Error('2D canvas not available');
    this.layerCtx = lctx;
  }

  /** Redraw the minimap. Returns the car count drawn (0 when hidden). */
  update(data: MinimapData | null): number {
    if (!data || data.pts.length < 2) {
      if (this.layerKey !== '') {
        this.layerKey = '';
        this.ctx.clearRect(0, 0, W, W);
      }
      this.carsDrawn = 0;
      return 0;
    }
    if (data.circuitId !== this.layerKey) this.buildLayer(data);
    const ctx = this.ctx;
    ctx.clearRect(0, 0, W, W);
    ctx.drawImage(this.layer, 0, 0);

    // Cars: AI dots first, then the player on top with a heading arrow
    let player: MinimapCar | null = null;
    for (const c of data.cars) {
      if (c.isPlayer) {
        player = c;
        continue;
      }
      const [x, y] = this.project(c.x, c.z);
      ctx.beginPath();
      ctx.arc(x, y, 7.2, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(242,245,248,0.9)';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = 'rgba(7,9,13,0.9)';
      ctx.stroke();
    }
    if (player) {
      const [x, y] = this.project(player.x, player.z);
      // Heading: forward (0,0,-1) rotated by the car yaw
      this.q.setFromAxisAngle(MAP_UP, data.heading);
      this.v.set(0, 0, -1).applyQuaternion(this.q);
      // World x -> right, world z -> down on the map (normalised by the same scale)
      const dx = this.v.x * this.map.sx;
      const dy = this.v.z * this.map.sy;
      const len = Math.hypot(dx, dy) || 1;
      const ux = dx / len;
      const uy = dy / len;

      // Halo
      ctx.beginPath();
      ctx.arc(x, y, 12, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(216,255,60,0.24)';
      ctx.fill();
      // Heading arrow
      ctx.beginPath();
      ctx.moveTo(x + ux * 16, y + uy * 16);
      ctx.lineTo(x - ux * 6 - uy * 7.5, y - uy * 6 + ux * 7.5);
      ctx.lineTo(x - ux * 6 + uy * 7.5, y - uy * 6 - ux * 7.5);
      ctx.closePath();
      ctx.fillStyle = '#d8ff3c';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = 'rgba(7,9,13,0.95)';
      ctx.stroke();
      // Centre dot
      ctx.beginPath();
      ctx.arc(x, y, 3.4, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(7,9,13,0.9)';
      ctx.fill();
    }
    this.carsDrawn = data.cars.length;
    this.lastDraw = performance.now();
    return this.carsDrawn;
  }

  get stats() {
    return { carsDrawn: this.carsDrawn, lastDraw: this.lastDraw, layerKey: this.layerKey };
  }

  private project(x: number, z: number): [number, number] {
    const m = this.map;
    return [m.tx + x * m.sx, m.ty + z * m.sy];
  }

  /** Fit the centreline into the canvas (uniform scale, centred) and draw the static layer. */
  private buildLayer(data: MinimapData): void {
    const ctx = this.layerCtx;
    ctx.clearRect(0, 0, W, W);
    const b = data.bounds;
    const spanX = Math.max(1, b.maxX - b.minX);
    const spanZ = Math.max(1, b.maxZ - b.minZ);
    const s = Math.min((W - PAD * 2) / spanX, (W - PAD * 2) / spanZ);
    const offX = (W - spanX * s) / 2;
    const offY = (W - spanZ * s) / 2;
    this.map = { sx: s, sy: s, tx: offX - b.minX * s, ty: offY - b.minZ * s };

    const trace = () => {
      ctx.beginPath();
      for (let i = 0; i < data.pts.length; i++) {
        const [x, y] = this.project(data.pts[i][0], data.pts[i][1]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
    };
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    // Soft shadow under the road
    trace();
    ctx.strokeStyle = 'rgba(0,0,0,0.45)';
    ctx.lineWidth = 15;
    ctx.stroke();
    // Road
    trace();
    ctx.strokeStyle = MAP_COLOR;
    ctx.lineWidth = 10;
    ctx.stroke();
    // Inner accent line
    trace();
    ctx.strokeStyle = MAP_INNER;
    ctx.lineWidth = 2;
    ctx.stroke();

    // Sector ticks at 1/3 and 2/3 of the lap, plus the start/finish line at point 0
    const n = data.pts.length;
    const tick = (idx: number, color: string, len: number) => {
      const p0 = data.pts[((idx % n) + n) % n];
      const p1 = data.pts[(idx + 1) % n];
      const [x0, y0] = this.project(p0[0], p0[1]);
      const [x1, y1] = this.project(p1[0], p1[1]);
      const tx = x1 - x0;
      const ty = y1 - y0;
      const l = Math.hypot(tx, ty) || 1;
      const nx = -ty / l;
      const ny = tx / l;
      ctx.beginPath();
      ctx.moveTo(x0 - nx * len, y0 - ny * len);
      ctx.lineTo(x0 + nx * len, y0 + ny * len);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.5;
      ctx.stroke();
    };
    tick(Math.floor(n / 3), 'rgba(255,255,255,0.5)', 8);
    tick(Math.floor((2 * n) / 3), 'rgba(255,255,255,0.5)', 8);
    tick(0, '#d8ff3c', 9);

    this.layerKey = data.circuitId;
  }
}
