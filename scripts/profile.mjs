// Scene frame-cost profiler across circuits, endless modes and presets.
import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const json = args.includes('--json');
const mapArg = args.find((a) => a.startsWith('--map='))?.split('=')[1];
const presetArg = args.find((a) => a.startsWith('--presets='))?.split('=')[1];
const frames = Number(args.find((a) => a.startsWith('--frames='))?.split('=')[1] ?? 3);
const server = await createServer({ root: ROOT, logLevel: 'error', server: { port: 0, host: '127.0.0.1' } });
await server.listen();
const port = server.httpServer.address().port;
const browser = await chromium.launch({
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-dev-shm-usage'],
});
const page = await browser.newPage({ viewport: { width: 1024, height: 640 } });
page.setDefaultTimeout(300000);
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => !!window.__velocity, null, { timeout: 180000 });
const out = await page.evaluate(async ({ mapArg, presetArg, frames }) => {
  const g = window.__velocity;
  g.loop.stop();
  g.loadDelayMs = 0;
  g.selectCar('sovereign');
  const presets = presetArg ? presetArg.split(',') : ['low', 'medium', 'high', 'ultra'];
  const rows = [];
  const circuits = !mapArg || mapArg === 'all' ? ['coast', 'alpine', 'forest', 'desert', 'urban'] : mapArg.startsWith('endless') ? [] : mapArg.split(',');
  for (const circuit of circuits) {
    for (const preset of presets) {
      const r = g.profileScene({ circuit, preset, cars: 1, frames, warmup: 1, weather: 'clear', time: 11, camera: 0 });
      const load = g.getLoadProfile();
      rows.push({
        map: circuit, preset, calls: Math.round(r.counters.drawCalls), tris: Math.round(r.counters.triangles),
        shadowDraws: r.counters.shadowDraws, geometries: load.renderer.geometries, textures: load.renderer.textures,
        ms: +((r.phases['frame.total']?.avgMs ?? 0)).toFixed(2),
        categories: Object.fromEntries(Object.entries(r.categories).map(([k, v]) => [k, { draws: v.draws, tris: Math.round(v.tris) }])),
      });
    }
  }
  const modes = !mapArg || mapArg === 'all' || mapArg.startsWith('endless') ? (mapArg && mapArg !== 'all' && mapArg !== 'endless' ? mapArg.replace('endless_', '').split(',') : ['highway', 'mountain', 'scenic']) : [];
  for (const mode of modes) {
    for (const preset of presets) {
      g.mode = 'drive';
      g.busy = false;
      g.drive.setEndless(mode);
      g.drive.setGraphics(preset);
      g.drive.setWeather('clear', true);
      g.drive.setTime(11, false);
      g.drive.cameraMode = 0;
      const ctl = { control: () => ({ throttle: 0.6, brake: 0, steer: 0, handbrake: false, shiftUp: false, shiftDown: false, toggleAuto: false }) };
      for (let i = 0; i < 2; i++) { g.drive.benchAutoStep(ctl); g.render(0.5, 1 / 60); }
      g.drive.setProfilerRoots();
      g.drive.prof.start(g.renderer);
      for (let i = 0; i < frames; i++) {
        g.drive.prof.beginFrame();
        const t0 = performance.now();
        g.drive.benchAutoStep(ctl);
        g.render(0.5, 1 / 60);
        g.drive.prof.add('frame.total', performance.now() - t0);
        g.drive.prof.endFrame();
      }
      g.drive.prof.stop();
      const r = g.drive.prof.snapshot();
      const load = g.getLoadProfile();
      rows.push({
        map: 'endless_' + mode, preset, calls: Math.round(r.counters.drawCalls), tris: Math.round(r.counters.triangles),
        shadowDraws: r.counters.shadowDraws, geometries: load.renderer.geometries, textures: load.renderer.textures,
        ms: +((r.phases['frame.total']?.avgMs ?? 0)).toFixed(2),
        categories: Object.fromEntries(Object.entries(r.categories).map(([k, v]) => [k, { draws: v.draws, tris: Math.round(v.tris) }])),
      });
    }
  }
  return rows;
}, { mapArg, presetArg, frames });
if (json) console.log(JSON.stringify(out, null, 2));
else {
  console.log('| Map | Preset | Calls | Tris | Geoms | Tex | ms | Top categories (draws/tris) |');
  console.log('| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const r of out) {
    const cats = Object.entries(r.categories).sort((a, b) => b[1].draws - a[1].draws).slice(0, 5).map(([k, v]) => `${k} ${v.draws}/${Math.round(v.tris / 1000)}k`).join(', ');
    console.log(`| ${r.map} | ${r.preset} | ${r.calls} | ${r.tris} | ${r.geometries} | ${r.textures} | ${r.ms} | ${cats} |`);
  }
}
await browser.close();
await server.close();
