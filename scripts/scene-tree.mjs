// List scene meshes (triangles, shadow flags) for one circuit or endless mode.
import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const map = args.find((a) => a.startsWith('--map='))?.split('=')[1] ?? 'urban';
const server = await createServer({ root: ROOT, logLevel: 'error', server: { port: 0, host: '127.0.0.1' } });
await server.listen();
const port = server.httpServer.address().port;
const browser = await chromium.launch({ args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 640, height: 400 } });
page.setDefaultTimeout(300000);
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => !!window.__velocity, null, { timeout: 180000 });
const rows = await page.evaluate(async (map) => {
  const g = window.__velocity;
  g.loop.stop();
  g.loadDelayMs = 0;
  g.selectCar('sovereign');
  if (map.startsWith('endless_')) {
    g.drive.setEndless(map.replace('endless_', ''));
  } else {
    g.profileScene({ circuit: map, preset: 'low', cars: 1, frames: 1, warmup: 1, weather: 'clear', time: 11, camera: 0 });
  }
  const seen = new Map();
  const list = true;
  g.drive.scene.traverse((o) => {
    if (o.isMesh) {
      const geo = o.geometry;
      const tri = Math.round((geo.index ? geo.index.count : geo.getAttribute('position').count) / 3);
      const n = o.isInstancedMesh ? o.count : 1;
      const mat = Array.isArray(o.material) ? o.material.length + 'mats' : (o.material.type + ':' + (o.material.color ? o.material.color.getHexString() : ''));
      const group = (() => { let p = o; while (p && p !== g.drive.scene) { if (['trackside', 'tracksideDetail', 'urbanScenery', 'ambient', 'car', 'player'].includes(p.name)) return p.name; p = p.parent; } return 'other'; })();
      const key = group + ' / ' + (o.name || o.parent?.name || 'unnamed') + ' | ' + mat + ' | shadow=' + (o.castShadow ? 1 : 0) + ' | inst=' + (o.isInstancedMesh ? 1 : 0) + (list ? ' | #' + seen.size : '');
      const cur = seen.get(key) ?? { key, meshes: 0, tris: 0, trisShadow: 0, visible: o.visible };
      cur.meshes++;
      cur.tris += tri * n;
      if (o.castShadow) cur.trisShadow += tri * n;
      seen.set(key, cur);
    }
  });
  return [...seen.values()].sort((a, b) => b.tris - a.tris).slice(0, list ? 400 : 45);
}, map);
for (const r of rows) console.log(`${String(r.tris).padStart(8)} tris (${String(r.trisShadow).padStart(8)} shadow)  meshes ${String(r.meshes).padStart(3)}  ${r.key}`);
await browser.close();
await server.close();
