import * as THREE from 'three';

/**
 * Shared procedural textures for the visual upgrade pass.
 * Generated on a canvas at startup, so there are no image downloads.
 */

function rng32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Asphalt: 512 px tile with fine aggregate speckle, larger stones, patches, tar seams and two
 * darker wheel-track bands. U runs across the road width, V along the road, so the bands line up
 * with the two wheel paths of a car.
 */
export function makeAsphaltTexture(seed = 7): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  const w = 512;
  const h = 512;
  const rng = rng32(seed);
  ctx.fillStyle = '#77797d';
  ctx.fillRect(0, 0, w, h);

  // Old patches / repairs (low contrast)
  for (let i = 0; i < 46; i++) {
    const dark = rng() < 0.6;
    ctx.fillStyle = dark ? `rgba(38,40,44,${0.04 + rng() * 0.05})` : `rgba(150,152,156,${0.035 + rng() * 0.045})`;
    ctx.beginPath();
    ctx.ellipse(rng() * w, rng() * h, 18 + rng() * 90, 10 + rng() * 46, rng() * 3.14, 0, Math.PI * 2);
    ctx.fill();
  }

  // Wheel-track bands (slightly polished / darker where tyres run)
  for (const cx of [0.3, 0.7]) {
    const g = ctx.createLinearGradient((cx - 0.11) * w, 0, (cx + 0.11) * w, 0);
    g.addColorStop(0, 'rgba(30,32,36,0)');
    g.addColorStop(0.5, 'rgba(30,32,36,0.13)');
    g.addColorStop(1, 'rgba(30,32,36,0)');
    ctx.fillStyle = g;
    ctx.fillRect((cx - 0.11) * w, 0, 0.22 * w, h);
  }

  // Tar seams (thin, mostly along the road)
  ctx.strokeStyle = 'rgba(26,26,28,0.22)';
  for (let i = 0; i < 7; i++) {
    ctx.lineWidth = 1 + rng() * 1.6;
    ctx.beginPath();
    let x = 20 + rng() * (w - 40);
    let y = 0;
    ctx.moveTo(x, y);
    while (y < h) {
      y += 16 + rng() * 24;
      x += (rng() - 0.5) * 14;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  for (let i = 0; i < 3; i++) {
    ctx.lineWidth = 1.2 + rng();
    const y = 40 + rng() * (h - 80);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y + (rng() - 0.5) * 30);
    ctx.stroke();
  }

  // Fine aggregate
  for (let i = 0; i < 16000; i++) {
    const g = 86 + Math.floor(rng() * 76);
    ctx.fillStyle = `rgba(${g},${g},${g + 2},${0.22 + rng() * 0.4})`;
    const s = 0.8 + rng() * 1.7;
    ctx.fillRect(rng() * w, rng() * h, s, s);
  }
  // Larger stones
  for (let i = 0; i < 420; i++) {
    const g = 74 + Math.floor(rng() * 86);
    ctx.fillStyle = `rgba(${g},${g},${g},${0.32 + rng() * 0.28})`;
    ctx.beginPath();
    ctx.ellipse(rng() * w, rng() * h, 1.2 + rng() * 2.6, 1 + rng() * 2, rng() * 3, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Soft radial contact-shadow blob (car underbody). */
export function makeContactShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
  g.addColorStop(0, 'rgba(0,0,0,0.72)');
  g.addColorStop(0.55, 'rgba(0,0,0,0.45)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  return tex;
}

/** Subtle detail map for terrain: mottled grass / rock / snow variation that tiles. */
export function makeTerrainDetailTexture(seed = 21): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const rng = rng32(seed);
  ctx.fillStyle = '#b8b8b8';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 260; i++) {
    const g = 140 + Math.floor(rng() * 90);
    ctx.fillStyle = `rgba(${g},${g},${g},${0.1 + rng() * 0.16})`;
    ctx.beginPath();
    ctx.ellipse(rng() * 256, rng() * 256, 8 + rng() * 40, 6 + rng() * 26, rng() * 3.14, 0, Math.PI * 2);
    ctx.fill();
  }
  for (let i = 0; i < 5000; i++) {
    const g = 150 + Math.floor(rng() * 80);
    ctx.fillStyle = `rgba(${g},${g},${g},0.25)`;
    ctx.fillRect(rng() * 256, rng() * 256, 1 + rng() * 2, 1 + rng() * 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Draw a cracked-glass pattern on a 2D canvas. `level` (0..1) grows the crack: the rays get
 * longer, more branches appear and the impact star gets bigger. `seed` makes it repeatable.
 */
export function drawCrackCanvas(ctx: CanvasRenderingContext2D, level: number, seed = 11): void {
  const lv = Math.max(0.05, Math.min(1, level));
  const rng = rng32(seed);
  ctx.clearRect(0, 0, 256, 256);
  const cx = 108 + rng() * 30;
  const cy = 118 + rng() * 24;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const ray = (x: number, y: number, ang: number, len: number, w: number, depth: number): void => {
    let px = x;
    let py = y;
    let a = ang;
    ctx.strokeStyle = `rgba(232,240,248,${0.55 + rng() * 0.35})`;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(px, py);
    const steps = 5 + Math.floor(len / 22);
    for (let i = 0; i < steps; i++) {
      a += (rng() - 0.5) * 0.55;
      const seg = len / steps;
      px += Math.cos(a) * seg;
      py += Math.sin(a) * seg;
      ctx.lineTo(px, py);
      if (depth > 0 && rng() < 0.3) {
        const before = { a, px, py };
        ray(px, py, a + (rng() < 0.5 ? 0.7 : -0.7) + (rng() - 0.5) * 0.3, len * 0.45, Math.max(0.7, w * 0.7), depth - 1);
        px = before.px;
        py = before.py;
        a = before.a;
      }
    }
    ctx.stroke();
  };
  // More rays and longer cracks as the damage level grows; each ray is cut to the current radius
  const rays = 5 + Math.floor(lv * 9);
  const maxReach = 26 + lv * 165;
  for (let i = 0; i < rays; i++) {
    const ang = (i / rays) * Math.PI * 2 + rng() * 0.5;
    const len = Math.min(maxReach, 34 + rng() * 140 * lv + lv * 20);
    ray(cx, cy, ang, len, 1.3 + rng() * 1.2 + lv * 0.5, lv > 0.55 ? 2 : 1);
  }
  // Impact point: small bright star that grows with the crack
  ctx.fillStyle = 'rgba(240,246,252,0.85)';
  ctx.beginPath();
  ctx.arc(cx, cy, 1.8 + lv * 3.2, 0, Math.PI * 2);
  ctx.fill();
}

/** Cracked-glass overlay texture (transparent background, pale crack lines) at a given level. */
export function makeCrackTexture(seed = 11, level = 1): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  drawCrackCanvas(ctx, level, seed);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
