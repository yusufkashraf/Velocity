import * as THREE from 'three';

/**
 * Procedural surface textures for the scenery rebuild (all canvas-drawn, no downloads).
 * Every texture tiles in both directions. Used by the ground splat shader, the asphalt
 * material, kerbs, painted lines, concrete walls and catch fencing.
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

function makeTex(size: number, srgb: boolean, draw: (ctx: CanvasRenderingContext2D, s: number) => void): THREE.CanvasTexture {
  return makeTexWH(size, size, srgb, (ctx) => draw(ctx, size));
}

function makeTexWH(w: number, h: number, srgb: boolean, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  draw(ctx, w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/** Draw a blob at (x, y) and wrap it across the tile edges so the texture tiles cleanly. */
function wrapBlob(ctx: CanvasRenderingContext2D, s: number, x: number, y: number, r: number, fill: string | CanvasGradient): void {
  ctx.fillStyle = fill;
  for (const ox of [0, -s, s]) {
    for (const oy of [0, -s, s]) {
      const px = x + ox;
      const py = y + oy;
      if (px + r * 2 < 0 || px - r * 2 > s || py + r * 2 < 0 || py - r * 2 > s) continue;
      ctx.beginPath();
      ctx.ellipse(px, py, r * 1.3, r, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function speckle(ctx: CanvasRenderingContext2D, s: number, rng: () => number, n: number, min: number, max: number, rgb: (g: number) => string): void {
  for (let i = 0; i < n; i++) {
    const x = rng() * s;
    const y = rng() * s;
    const sz = min + rng() * (max - min);
    ctx.fillStyle = rgb(rng());
    ctx.fillRect(x, y, sz, sz);
  }
}

// ---------------------------------------------------------------------------------------------
// Ground materials: grass, dirt, sand, gravel, rock strata
// ---------------------------------------------------------------------------------------------

export function makeGrassTexture(seed = 41): THREE.CanvasTexture {
  return makeTex(512, true, (ctx, s) => {
    const rng = rng32(seed * 2654435761 + 977);
    ctx.fillStyle = '#3d5627';
    ctx.fillRect(0, 0, s, s);
    // Broad colour variation: deep shade, lush green and dry straw patches
    for (let i = 0; i < 130; i++) {
      const x = rng() * s;
      const y = rng() * s;
      const dry = rng() < 0.26;
      const shade = rng() < 0.45;
      const g = ctx.createRadialGradient(x, y, 2, x, y, 24 + rng() * 64);
      g.addColorStop(
        0,
        dry
          ? 'rgba(132,120,66,0.32)'
          : shade
            ? `rgba(${24 + rng() * 18},${44 + rng() * 24},${18 + rng() * 14},0.5)`
            : `rgba(${44 + rng() * 30},${80 + rng() * 40},${28 + rng() * 18},0.42)`,
      );
      g.addColorStop(1, 'rgba(0,0,0,0)');
      wrapBlob(ctx, s, x, y, 30 + rng() * 30, g);
    }
    // Dark soil gaps
    for (let i = 0; i < 1100; i++) {
      const x = rng() * s;
      const y = rng() * s;
      ctx.fillStyle = `rgba(${22 + rng() * 20},${32 + rng() * 18},${14 + rng() * 12},${0.28 + rng() * 0.4})`;
      ctx.fillRect(x, y, 2 + rng() * 5, 1 + rng() * 2.4);
    }
    // Blades: short curved strokes in many greens
    ctx.lineCap = 'round';
    for (let i = 0; i < 10000; i++) {
      const x = rng() * s;
      const y = rng() * s;
      const len = 2 + rng() * 5;
      const lean = (rng() - 0.5) * 2.4;
      const c = 56 + Math.floor(rng() * 82);
      const r2 = 30 + Math.floor(rng() * 44);
      const b = 16 + Math.floor(rng() * 28);
      ctx.strokeStyle = `rgba(${r2},${c},${b},${0.32 + rng() * 0.45})`;
      ctx.lineWidth = 0.8 + rng() * 0.8;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + lean, y - len);
      ctx.stroke();
    }
    // Tiny clover / yellow flowers
    for (let i = 0; i < 70; i++) {
      ctx.fillStyle = rng() < 0.5 ? 'rgba(196,184,104,0.6)' : 'rgba(210,210,198,0.55)';
      ctx.fillRect(rng() * s, rng() * s, 1.5, 1.5);
    }
  });
}

/** Packed snow: cool white with soft blue drift shadows and a little grit. */
export function makeSnowTexture(seed = 47): THREE.CanvasTexture {
  return makeTex(512, true, (ctx, s) => {
    const rng = rng32(seed * 2654435761 + 613);
    ctx.fillStyle = '#dfe6ee';
    ctx.fillRect(0, 0, s, s);
    // Wind drifts and soft blue hollows
    for (let i = 0; i < 110; i++) {
      const x = rng() * s;
      const y = rng() * s;
      const cold = rng() < 0.55;
      const g = ctx.createRadialGradient(x, y, 2, x, y, 26 + rng() * 60);
      g.addColorStop(0, cold ? 'rgba(150,170,196,0.32)' : 'rgba(252,253,255,0.5)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      wrapBlob(ctx, s, x, y, 32 + rng() * 26, g);
    }
    // Wind ripples (long soft strokes)
    for (let i = 0; i < 70; i++) {
      const x = rng() * s;
      const y = rng() * s;
      const len = 80 + rng() * 160;
      ctx.strokeStyle = rng() < 0.5 ? `rgba(160,178,202,${0.14 + rng() * 0.16})` : `rgba(255,255,255,${0.2 + rng() * 0.22})`;
      ctx.lineWidth = 2 + rng() * 5;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.bezierCurveTo(x + len * 0.3, y + (rng() - 0.5) * 14, x + len * 0.7, y + (rng() - 0.5) * 14, x + len, y + (rng() - 0.5) * 8);
      ctx.stroke();
    }
    // Sparkle and grit
    speckle(ctx, s, rng, 16000, 1, 2, (g) => (g < 0.55 ? `rgba(255,255,255,${0.25 + g * 0.4})` : `rgba(128,142,160,${0.12 + g * 0.2})`));
    for (let i = 0; i < 90; i++) {
      ctx.fillStyle = `rgba(96,100,102,${0.2 + rng() * 0.25})`;
      ctx.fillRect(rng() * s, rng() * s, 1 + rng() * 2, 1 + rng() * 2);
    }
  });
}

/** Forest floor: dark soil, leaf litter and moss patches. */
export function makeLeafLitterTexture(seed = 53): THREE.CanvasTexture {
  return makeTex(512, true, (ctx, s) => {
    const rng = rng32(seed * 2654435761 + 431);
    ctx.fillStyle = '#3a3021';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 110; i++) {
      const x = rng() * s;
      const y = rng() * s;
      const kind = rng();
      const g = ctx.createRadialGradient(x, y, 2, x, y, 24 + rng() * 54);
      g.addColorStop(
        0,
        kind < 0.4
          ? 'rgba(84,104,48,0.42)'
          : kind < 0.75
            ? 'rgba(118,86,46,0.4)'
            : 'rgba(34,26,16,0.45)',
      );
      g.addColorStop(1, 'rgba(0,0,0,0)');
      wrapBlob(ctx, s, x, y, 28 + rng() * 26, g);
    }
    // Fallen leaves: small tilted ovals in browns, ochres and olive
    for (let i = 0; i < 1700; i++) {
      const x = rng() * s;
      const y = rng() * s;
      const r = 2 + rng() * 4.6;
      const t = rng();
      ctx.fillStyle = t < 0.35 ? `rgba(${104 + rng() * 40 | 0},${72 + rng() * 26 | 0},${34 + rng() * 20 | 0},0.8)` : t < 0.7 ? `rgba(${128 + rng() * 36 | 0},${104 + rng() * 30 | 0},${44 + rng() * 20 | 0},0.72)` : `rgba(${66 + rng() * 28 | 0},${86 + rng() * 30 | 0},${38 + rng() * 18 | 0},0.75)`;
      ctx.beginPath();
      ctx.ellipse(x, y, r, r * 0.6, rng() * 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(30,22,12,0.3)';
      ctx.beginPath();
      ctx.ellipse(x + r * 0.35, y + r * 0.35, r, r * 0.45, rng() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
    // Twigs
    ctx.lineCap = 'round';
    for (let i = 0; i < 160; i++) {
      const x = rng() * s;
      const y = rng() * s;
      const a = rng() * Math.PI * 2;
      const len = 8 + rng() * 24;
      ctx.strokeStyle = `rgba(${50 + rng() * 26 | 0},${38 + rng() * 20 | 0},${22 + rng() * 14 | 0},0.8)`;
      ctx.lineWidth = 0.8 + rng() * 1.4;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
      ctx.stroke();
    }
    speckle(ctx, s, rng, 12000, 1, 2, (g) => `rgba(${40 + g * 50 | 0},${34 + g * 40 | 0},${20 + g * 26 | 0},0.4)`);
  });
}

/** Moss: soft green cushions with darker damp patches. Used on rocks and forest ground. */
export function makeMossTexture(seed = 61): THREE.CanvasTexture {
  return makeTex(256, true, (ctx, s) => {
    const rng = rng32(seed * 2654435761 + 811);
    ctx.fillStyle = '#3e5329';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 120; i++) {
      const x = rng() * s;
      const y = rng() * s;
      const dark = rng() < 0.5;
      const g = ctx.createRadialGradient(x, y, 1, x, y, 10 + rng() * 28);
      g.addColorStop(0, dark ? 'rgba(42,58,28,0.55)' : `rgba(${96 + rng() * 40 | 0},${118 + rng() * 36 | 0},${52 + rng() * 26 | 0},0.55)`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      wrapBlob(ctx, s, x, y, 22, g);
    }
    speckle(ctx, s, rng, 7000, 1, 2, (g) => (g < 0.5 ? `rgba(140,156,72,${0.2 + g * 0.35})` : `rgba(30,44,20,${0.2 + (g - 0.5) * 0.4})`));
  });
}

export function makeDirtTexture(seed = 52): THREE.CanvasTexture {
  return makeTex(512, true, (ctx, s) => {
    const rng = rng32(seed * 2654435761 + 313);
    ctx.fillStyle = '#7a5b3a';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 120; i++) {
      const x = rng() * s;
      const y = rng() * s;
      const dark = rng() < 0.5;
      const g = ctx.createRadialGradient(x, y, 1, x, y, 26 + rng() * 50);
      g.addColorStop(0, dark ? 'rgba(62,44,28,0.45)' : 'rgba(158,126,86,0.4)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      wrapBlob(ctx, s, x, y, 30 + rng() * 24, g);
    }
    // Dry cracks / ruts
    ctx.strokeStyle = 'rgba(48,34,22,0.35)';
    for (let i = 0; i < 26; i++) {
      ctx.lineWidth = 0.8 + rng() * 1.6;
      ctx.beginPath();
      let x = rng() * s;
      let y = rng() * s;
      ctx.moveTo(x, y);
      for (let k = 0; k < 8; k++) {
        x += (rng() - 0.5) * 26;
        y += 6 + rng() * 14;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    // Small stones
    for (let i = 0; i < 900; i++) {
      const x = rng() * s;
      const y = rng() * s;
      const r = 1 + rng() * 3.2;
      const g = 120 + Math.floor(rng() * 90);
      ctx.fillStyle = `rgba(${g},${g - 12},${g - 30},${0.6 + rng() * 0.3})`;
      ctx.beginPath();
      ctx.ellipse(x, y, r, r * (0.6 + rng() * 0.4), rng() * 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(30,22,14,0.35)';
      ctx.beginPath();
      ctx.ellipse(x + r * 0.4, y + r * 0.5, r, r * 0.5, 0, 0, Math.PI);
      ctx.fill();
    }
    speckle(ctx, s, rng, 9000, 1, 2.2, (g) => `rgba(${90 + g * 70 | 0},${66 + g * 50 | 0},${42 + g * 34 | 0},0.5)`);
  });
}

export function makeSandTexture(seed = 63): THREE.CanvasTexture {
  return makeTex(512, true, (ctx, s) => {
    const rng = rng32(seed * 2654435761 + 719);
    ctx.fillStyle = '#cdb07a';
    ctx.fillRect(0, 0, s, s);
    // Wind ripples: long wavy ridges and troughs across the tile
    for (let i = 0; i < 120; i++) {
      const y = rng() * s;
      const x = rng() * s;
      const len = 90 + rng() * 190;
      const g = 30 + rng() * 30;
      const light = rng() < 0.5;
      ctx.strokeStyle = light ? `rgba(246,230,194,${0.3 + rng() * 0.34})` : `rgba(${128 + g},${102 + g},${66 + g},${0.26 + rng() * 0.32})`;
      ctx.lineWidth = 2.5 + rng() * 5.5;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.bezierCurveTo(x + len * 0.3, y + (rng() - 0.5) * 12, x + len * 0.7, y + (rng() - 0.5) * 12, x + len, y + (rng() - 0.5) * 10);
      ctx.stroke();
      // Shadow line under each ridge
      ctx.strokeStyle = `rgba(104,82,50,${0.14 + rng() * 0.2})`;
      ctx.lineWidth = 1.5 + rng() * 2.5;
      ctx.beginPath();
      ctx.moveTo(x + 6, y + 3.5);
      ctx.bezierCurveTo(x + len * 0.3 + 6, y + 3.5 + (rng() - 0.5) * 12, x + len * 0.7 + 6, y + 3.5 + (rng() - 0.5) * 12, x + len + 6, y + 3.5 + (rng() - 0.5) * 10);
      ctx.stroke();
    }
    for (let i = 0; i < 60; i++) {
      const x = rng() * s;
      const y = rng() * s;
      const g = ctx.createRadialGradient(x, y, 2, x, y, 24 + rng() * 50);
      g.addColorStop(0, rng() < 0.5 ? 'rgba(176,150,110,0.3)' : 'rgba(240,224,188,0.35)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      wrapBlob(ctx, s, x, y, 28, g);
    }
    // Fine grain
    speckle(ctx, s, rng, 22000, 1, 1.8, (g) => (g < 0.5 ? `rgba(250,240,214,${0.25 + g * 0.5})` : `rgba(120,98,66,${0.2 + (g - 0.5) * 0.5})`));
    // Pebbles and shells
    for (let i = 0; i < 260; i++) {
      const x = rng() * s;
      const y = rng() * s;
      const r = 1 + rng() * 2.6;
      const pale = rng() < 0.35;
      ctx.fillStyle = pale ? 'rgba(246,240,230,0.85)' : `rgba(${110 + rng() * 60 | 0},${100 + rng() * 50 | 0},${88 + rng() * 40 | 0},0.8)`;
      ctx.beginPath();
      ctx.ellipse(x, y, r, r * 0.7, rng() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

export function makeGravelTexture(seed = 74): THREE.CanvasTexture {
  return makeTex(512, true, (ctx, s) => {
    const rng = rng32(seed * 2654435761 + 521);
    ctx.fillStyle = '#9a9388';
    ctx.fillRect(0, 0, s, s);
    // Stone bed: many rounded stones of varied colour
    const cols = ['#b8b2a6', '#8c8578', '#c8c0b2', '#7a7368', '#d2cbc0', '#a59a88', '#6e6a62', '#b0a08a'];
    for (let i = 0; i < 2600; i++) {
      const x = rng() * s;
      const y = rng() * s;
      const r = 2.2 + rng() * 5.5;
      const fill = cols[Math.floor(rng() * cols.length)];
      // shadow
      ctx.fillStyle = 'rgba(30,28,24,0.45)';
      ctx.beginPath();
      ctx.ellipse((x + 1.6) % s, (y + 2) % s, r, r * 0.72, rng() * 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.ellipse(x, y, r, r * 0.72, rng() * 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,250,240,0.28)';
      ctx.beginPath();
      ctx.ellipse(x - r * 0.25, y - r * 0.2, r * 0.45, r * 0.3, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // Dust gaps
    speckle(ctx, s, rng, 9000, 1.5, 3, (g) => `rgba(${110 + g * 60 | 0},${104 + g * 54 | 0},${92 + g * 46 | 0},0.35)`);
  });
}

/** Cliff rock with visible horizontal strata bands. */
export function makeRockTexture(seed = 87): THREE.CanvasTexture {
  return makeTex(512, true, (ctx, s) => {
    const rng = rng32(seed * 2654435761 + 131);
    ctx.fillStyle = '#9a8d7a';
    ctx.fillRect(0, 0, s, s);
    // Strata bands along V (tileable): 14 layers with varied thickness and tone
    let y = 0;
    const bands: number[] = [];
    for (let i = 0; i < 26; i++) {
      bands.push(0.4 + rng() * 1.6);
    }
    const total = bands.reduce((a, b) => a + b, 0);
    for (const b of bands) {
      const h = (b / total) * s;
      const t = rng();
      const r = 118 + t * 62;
      ctx.fillStyle = `rgb(${r | 0},${(r * 0.9) | 0},${(r * 0.76) | 0})`;
      ctx.fillRect(0, y, s, h + 1);
      // Wavy edge lines between layers
      ctx.strokeStyle = 'rgba(48,38,28,0.55)';
      ctx.lineWidth = 1 + rng() * 2.2;
      ctx.beginPath();
      for (let x = 0; x <= s; x += 16) {
        const yy = y + Math.sin((x / s) * Math.PI * 2 * (1 + Math.floor(rng() * 2)) + rng() * 0.4) * 2.5;
        if (x === 0) ctx.moveTo(x, yy);
        else ctx.lineTo(x, yy);
      }
      ctx.stroke();
      // Lighter highlight just below the edge
      ctx.fillStyle = 'rgba(255,240,214,0.12)';
      ctx.fillRect(0, y + 2, s, Math.min(h * 0.35, 5));
      y += h;
    }
    // Vertical cracks
    for (let i = 0; i < 60; i++) {
      let x = rng() * s;
      let yy = rng() * s;
      ctx.strokeStyle = `rgba(40,32,24,${0.25 + rng() * 0.35})`;
      ctx.lineWidth = 0.8 + rng() * 1.6;
      ctx.beginPath();
      ctx.moveTo(x, yy);
      const len = 30 + rng() * 120;
      for (let k = 0; k < 8; k++) {
        yy += len / 8;
        x += (rng() - 0.5) * 10;
        ctx.lineTo(x, yy);
      }
      ctx.stroke();
    }
    // Pitting and lichen
    speckle(ctx, s, rng, 14000, 1, 2.4, (g) => `rgba(${64 + g * 90 | 0},${56 + g * 76 | 0},${44 + g * 60 | 0},${0.2 + g * 0.3})`);
    for (let i = 0; i < 40; i++) {
      const x = rng() * s;
      const y2 = rng() * s;
      const g = ctx.createRadialGradient(x, y2, 1, x, y2, 10 + rng() * 28);
      g.addColorStop(0, rng() < 0.5 ? 'rgba(110,114,72,0.32)' : 'rgba(190,170,140,0.25)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      wrapBlob(ctx, s, x, y2, 20, g);
    }
  });
}

// ---------------------------------------------------------------------------------------------
// Asphalt: fine grain, repair seams, patches, cracks (tileable). Used with a shader for
// patches/rubber/camber so the tiling repeat is broken.
// ---------------------------------------------------------------------------------------------

export function makeAsphaltGrainTexture(seed = 7): THREE.CanvasTexture {
  return makeTex(512, true, (ctx, s) => {
    const rng = rng32(seed * 2654435761 + 911);
    ctx.fillStyle = '#56585c';
    ctx.fillRect(0, 0, s, s);
    // Large tonal patches: kept low-contrast so the tarmac stays a flat grey in sun
    for (let i = 0; i < 70; i++) {
      const x = rng() * s;
      const y = rng() * s;
      const dark = rng() < 0.6;
      const g = ctx.createRadialGradient(x, y, 2, x, y, 20 + rng() * 70);
      g.addColorStop(0, dark ? 'rgba(58,60,64,0.22)' : 'rgba(112,114,118,0.18)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      wrapBlob(ctx, s, x, y, 40, g);
    }
    // Tar seams (tileable vertical and horizontal)
    ctx.strokeStyle = 'rgba(44,44,48,0.5)';
    for (let i = 0; i < 5; i++) {
      ctx.lineWidth = 1.4 + rng() * 2;
      const x0 = rng() * s;
      ctx.beginPath();
      for (let y = 0; y <= s; y += 16) {
        const x = x0 + Math.sin((y / s) * Math.PI * 2 + i) * 4 + (rng() - 0.5) * 2;
        if (y === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    for (let i = 0; i < 3; i++) {
      ctx.lineWidth = 1.4 + rng() * 2;
      const y0 = rng() * s;
      ctx.beginPath();
      for (let x = 0; x <= s; x += 16) {
        const y = y0 + Math.sin((x / s) * Math.PI * 2 + i * 2) * 4 + (rng() - 0.5) * 2;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    // Alligator cracks
    ctx.strokeStyle = 'rgba(36,36,40,0.4)';
    for (let i = 0; i < 12; i++) {
      const rng2 = rng32(seed * 31 + i * 97);
      let x = rng2() * s;
      let y = rng2() * s;
      ctx.lineWidth = 0.7 + rng2() * 0.8;
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let k = 0; k < 7; k++) {
        x += (rng2() - 0.5) * 26;
        y += (rng2() - 0.5) * 26;
        ctx.lineTo(x, y);
        if (rng2() < 0.5) ctx.lineTo(x + (rng2() - 0.5) * 18, y + (rng2() - 0.5) * 18);
      }
      ctx.stroke();
    }
    // Fine aggregate
    speckle(ctx, s, rng, 26000, 0.8, 2.2, (g) => {
      const v = 68 + Math.floor(g * 86);
      return `rgba(${v},${v},${v + 3},${0.28 + g * 0.4})`;
    });
    // Larger aggregate stones
    for (let i = 0; i < 700; i++) {
      const g = 62 + Math.floor(rng() * 96);
      ctx.fillStyle = `rgba(${g},${g},${g + 2},${0.4 + rng() * 0.3})`;
      const r = 1.1 + rng() * 2.4;
      ctx.beginPath();
      ctx.ellipse(rng() * s, rng() * s, r, r * 0.75, rng() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

/** Grayscale bump map for asphalt (same seed so it lines up with the grain texture). */
export function makeAsphaltBumpTexture(seed = 7): THREE.CanvasTexture {
  const t = makeTex(512, false, (ctx, s) => {
    const rng = rng32(seed * 2654435761 + 911);
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 30000; i++) {
      const v = 60 + Math.floor(rng() * 180);
      ctx.fillStyle = `rgba(${v},${v},${v},0.5)`;
      const sz = 0.8 + rng() * 2.2;
      ctx.fillRect(rng() * s, rng() * s, sz, sz);
    }
    for (let i = 0; i < 700; i++) {
      const v = 100 + Math.floor(rng() * 140);
      ctx.fillStyle = `rgba(${v},${v},${v},0.5)`;
      const r = 1.2 + rng() * 2.6;
      ctx.beginPath();
      ctx.ellipse(rng() * s, rng() * s, r, r * 0.75, rng() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(20,20,20,0.6)';
    for (let i = 0; i < 5; i++) {
      ctx.lineWidth = 2;
      const x0 = rng() * s;
      ctx.beginPath();
      ctx.moveTo(x0, 0);
      ctx.lineTo(x0 + 8, s);
      ctx.stroke();
    }
  });
  return t;
}

// ---------------------------------------------------------------------------------------------
// Kerbs, painted lines, concrete, fence, timber
// ---------------------------------------------------------------------------------------------

/** Worn painted kerb strip, two blocks per tile (alternate red/white). U along the kerb. */
export function makeKerbBlockTexture(colA: string, colB: string, seed = 19): THREE.CanvasTexture {
  return makeTex(256, true, (ctx, s) => {
    const rng = rng32(seed * 2654435761 + 151);
    // Two block columns and four block rows (a checker) so V can stay inside one row
    for (let by = 0; by < 4; by++) {
      for (let bx = 0; bx < 2; bx++) {
        ctx.fillStyle = (bx + by) % 2 === 0 ? colA : colB;
        ctx.fillRect(bx * 128, by * 64, 128, 64);
      }
    }
    // Block joints
    ctx.strokeStyle = 'rgba(20,20,22,0.55)';
    ctx.lineWidth = 3;
    for (let bx = 0; bx <= 2; bx++) {
      ctx.beginPath();
      ctx.moveTo(bx * 128, 0);
      ctx.lineTo(bx * 128, s);
      ctx.stroke();
    }
    // Worn / chipped paint: scuffs and rubber marks, heavier toward the inside edge (top of tile)
    for (let i = 0; i < 260; i++) {
      const x = rng() * s;
      const y = rng() * s;
      const edge = 1 - Math.abs(y / s - 0.5) * 2;
      if (rng() > 0.3 + edge * 0.7) continue;
      ctx.fillStyle = `rgba(${110 + rng() * 50 | 0},${106 + rng() * 46 | 0},${100 + rng() * 40 | 0},${0.18 + rng() * 0.35})`;
      ctx.beginPath();
      ctx.ellipse(x, y, 2 + rng() * 9, 1 + rng() * 3, rng() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
    // Black rubber streaks along the racing edge
    for (let i = 0; i < 40; i++) {
      ctx.fillStyle = `rgba(24,24,26,${0.12 + rng() * 0.25})`;
      ctx.fillRect(rng() * s, rng() * s, 12 + rng() * 50, 1 + rng() * 3);
    }
    speckle(ctx, s, rng, 4000, 1, 2, (g) => `rgba(60,58,54,${0.15 + g * 0.25})`);
  });
}

/** Painted line with worn edges (dark chips, thin paint). U along the line. */
export function makeWornLineTexture(seed = 29): THREE.CanvasTexture {
  return makeTex(256, true, (ctx, s) => {
    const rng = rng32(seed * 2654435761 + 77);
    ctx.fillStyle = '#e9e8e0';
    ctx.fillRect(0, 0, s, s);
    // Chipped paint and cracks
    for (let i = 0; i < 160; i++) {
      const x = rng() * s;
      const y = rng() * s;
      ctx.fillStyle = `rgba(${92 + rng() * 40 | 0},${92 + rng() * 40 | 0},${88 + rng() * 40 | 0},${0.2 + rng() * 0.5})`;
      ctx.beginPath();
      ctx.ellipse(x, y, 1 + rng() * 5, 1 + rng() * 2.2, rng() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
    // Worn edges: top and bottom rows get more chipping
    for (let i = 0; i < 90; i++) {
      const x = rng() * s;
      const y = rng() < 0.5 ? rng() * 10 : s - rng() * 10;
      ctx.fillStyle = `rgba(80,80,80,${0.3 + rng() * 0.45})`;
      ctx.fillRect(x, y, 2 + rng() * 14, 1 + rng() * 2);
    }
    speckle(ctx, s, rng, 3000, 1, 2, (g) => `rgba(70,70,68,${0.1 + g * 0.2})`);
  });
}

/** Concrete wall panels with joints, form lines, water stains and chips. Tiles in U. */
export function makeConcretePanelTexture(seed = 37): THREE.CanvasTexture {
  return makeTexWH(512, 256, true, (ctx, s) => {
    const rng = rng32(seed * 2654435761 + 193);
    const h = 256;
    ctx.fillStyle = '#a9a7a0';
    ctx.fillRect(0, 0, s, h);
    // Panel joint every 128 px (about 3 m on a 1.4 m tall wall)
    const panelW = 128;
    for (let x = 0; x < s; x += panelW) {
      // Per-panel tone
      const v = 150 + Math.floor(rng() * 34);
      ctx.fillStyle = `rgba(${v},${v - 2},${v - 6},0.55)`;
      ctx.fillRect(x + 1, 0, panelW - 2, h);
      ctx.fillStyle = 'rgba(40,40,40,0.6)';
      ctx.fillRect(x - 1.5, 0, 3, h);
      ctx.fillStyle = 'rgba(230,228,220,0.4)';
      ctx.fillRect(x + 2, 0, 1.5, h);
    }
    // Horizontal form line
    ctx.fillStyle = 'rgba(70,68,64,0.35)';
    ctx.fillRect(0, h * 0.32, s, 2);
    ctx.fillRect(0, h * 0.68, s, 1.5);
    // Tie holes
    for (let x = 32; x < s; x += 64) {
      for (const yy of [h * 0.22, h * 0.78]) {
        ctx.fillStyle = 'rgba(60,58,54,0.55)';
        ctx.beginPath();
        ctx.arc(x, yy, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // Rain streaks / algae stains running down from the top and from joints
    for (let i = 0; i < 70; i++) {
      const x = Math.floor(rng() * 4) * panelW + rng() * 8;
      const top = rng() < 0.6 ? 0 : rng() * h * 0.5;
      const len = 40 + rng() * 180;
      const g = ctx.createLinearGradient(0, top, 0, top + len);
      g.addColorStop(0, `rgba(${48 + rng() * 30 | 0},${52 + rng() * 28 | 0},${44 + rng() * 22 | 0},${0.35 + rng() * 0.35})`);
      g.addColorStop(1, 'rgba(60,60,50,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x, top, 2 + rng() * 16, len);
    }
    // Dirt splash near the bottom, salt bloom near the top
    const gb = ctx.createLinearGradient(0, h * 0.62, 0, h);
    gb.addColorStop(0, 'rgba(70,62,48,0)');
    gb.addColorStop(1, 'rgba(70,62,48,0.5)');
    ctx.fillStyle = gb;
    ctx.fillRect(0, h * 0.62, s, h * 0.38);
    // Chips and pores
    for (let i = 0; i < 220; i++) {
      const x = rng() * s;
      const y = rng() * h;
      ctx.fillStyle = `rgba(${70 + rng() * 60 | 0},${70 + rng() * 56 | 0},${66 + rng() * 50 | 0},${0.2 + rng() * 0.35})`;
      ctx.beginPath();
      ctx.ellipse(x, y, 1 + rng() * 5, 1 + rng() * 3, rng() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
    speckle(ctx, s, rng, 9000, 1, 2, (g) => `rgba(${90 + g * 90 | 0},${90 + g * 88 | 0},${86 + g * 82 | 0},0.25)`);
  });
}

/** Catch fence: alpha map of a chain-link diamond grid (fine, light wire mesh). */
export function makeChainLinkTexture(seed = 91): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 256);
  ctx.strokeStyle = 'rgba(236,240,244,0.78)';
  ctx.lineWidth = 1.25;
  const step = 16;
  for (let i = -256; i < 512; i += step) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 256, 256);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(i + 256, 0);
    ctx.lineTo(i, 256);
    ctx.stroke();
  }
  // Faint horizontal tension wires
  ctx.strokeStyle = 'rgba(214,220,226,0.7)';
  ctx.lineWidth = 1.6;
  for (const y of [0, 128]) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(256, y);
    ctx.stroke();
  }
  void seed;
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Weathered timber planks (palms trunks, fences, board backs are plain; used for wooden rails). */
export function makeWoodTexture(seed = 43): THREE.CanvasTexture {
  return makeTex(256, true, (ctx, s) => {
    const rng = rng32(seed * 2654435761 + 57);
    ctx.fillStyle = '#7a5a3a';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 90; i++) {
      const y = rng() * s;
      ctx.strokeStyle = rng() < 0.5 ? `rgba(58,40,24,${0.2 + rng() * 0.35})` : `rgba(160,130,92,${0.15 + rng() * 0.3})`;
      ctx.lineWidth = 0.8 + rng() * 2.4;
      ctx.beginPath();
      ctx.moveTo(0, y);
      for (let x = 0; x <= s; x += 24) ctx.lineTo(x, y + (rng() - 0.5) * 4);
      ctx.stroke();
    }
    // Knots
    for (let i = 0; i < 8; i++) {
      const x = rng() * s;
      const y = rng() * s;
      for (let r = 8; r > 0; r -= 2) {
        ctx.strokeStyle = `rgba(50,34,20,${0.3 + rng() * 0.2})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(x, y, r * 1.4, r, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    speckle(ctx, s, rng, 4000, 1, 2, (g) => `rgba(40,28,16,${0.1 + g * 0.2})`);
  });
}

/** Palm frond / foliage leaf texture with alpha (for leaf cards on trees). */
export function makeFrondTexture(seed = 59): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const rng = rng32(seed * 2654435761 + 33);
  ctx.clearRect(0, 0, 256, 128);
  // Central rib
  ctx.strokeStyle = '#6a7a3a';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(0, 64);
  ctx.quadraticCurveTo(128, 60, 256, 64);
  ctx.stroke();
  // Leaflets both sides, shorter toward the tip
  for (let i = 0; i < 46; i++) {
    const t = i / 45;
    const x = 8 + t * 240;
    const len = Math.sin(Math.min(1, t * 1.15 + 0.08) * Math.PI) * 54 + 6;
    for (const dir of [-1, 1]) {
      const shade = 54 + Math.floor(rng() * 58);
      ctx.strokeStyle = `rgba(${30 + shade * 0.55 | 0},${64 + shade | 0},${24 + shade * 0.4 | 0},1)`;
      ctx.lineWidth = 3.6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x, 64);
      ctx.quadraticCurveTo(x + 10, 64 + dir * len * 0.6, x + 22 - t * 12, 64 + dir * len);
      ctx.stroke();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/** Generic soft leaf cluster texture with alpha, for broadleaf crowns and bushes. */
export function makeLeafClusterTexture(seed = 67, hue = 0): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const rng = rng32(seed * 2654435761 + hue * 31 + 9);
  ctx.clearRect(0, 0, 128, 128);
  for (let i = 0; i < 46; i++) {
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt(rng()) * 44;
    const x = 64 + Math.cos(a) * r;
    const y = 64 + Math.sin(a) * r;
    const shade = 40 + rng() * 70;
    const g = 78 + shade + hue * 10;
    const rr = 34 + shade * 0.4;
    ctx.fillStyle = `rgba(${rr | 0},${Math.min(190, g) | 0},${30 + shade * 0.35 | 0},0.95)`;
    ctx.beginPath();
    ctx.ellipse(x, y, 4 + rng() * 7, 2.5 + rng() * 4, rng() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}
