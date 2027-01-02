// Measure triangle counts of civilian kinds and urban scenery meshes.
import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({ root: ROOT, logLevel: 'error', server: { port: 0, host: '127.0.0.1' } });
await server.listen();
const port = server.httpServer.address().port;
const browser = await chromium.launch({ args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 400, height: 300 } });
page.setDefaultTimeout(120000);
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
const out = await page.evaluate(async () => {
  const mod = await import('/src/vehicles/carBody.ts');
  const tris = (g) => Math.round((g.index ? g.index.count : g.getAttribute('position').count) / 3);
  const res = {};
  for (const k of ['hatch', 'saloon', 'van', 'truck', 'bus']) res[k] = tris(mod.civilianGeometry(k));
  res.wheel = tris(mod.civilianWheelGeometry('hatch'));
  const body = await import('/src/vehicles/bodyShell.ts');
  const cfg = (await import('/src/vehicles/cars.ts')).getCarConfig('aurelia');
  for (const detail of ['civilian', 'player']) {
    const pack = body.buildBodyShell({ ...cfg.body, detail, lightDetail: detail === 'civilian' });
    res['shell_' + detail] = Object.fromEntries(Object.entries(pack).map(([k, v]) => [k, v && v.index !== undefined ? tris(v) : 0]));
  }
  return res;
});
console.log(out);
await browser.close();
await server.close();
