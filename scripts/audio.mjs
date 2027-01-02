// Audio probe + WAV renderer: runs the real engine graph in headless Chromium (offline Web Audio)
// through the Vite dev server, prints the measurement table and writes WAV files to docs/audio/.
// Usage: node scripts/audio.mjs [--no-wav] [--wav-only] [--only=aurelia,amg]
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'docs', 'audio');
const args = process.argv.slice(2);
const noWav = args.includes('--no-wav');
const wavOnly = args.includes('--wav-only');
const onlyArg = args.find((a) => a.startsWith('--only='));
const only = onlyArg ? onlyArg.split('=')[1].split(',').filter(Boolean) : null;
const ALL_CARS = ['aurelia', 'kestrel', 'hikari', 'vanguard', 'zephyr', 'sovereign', 'amg', 'mclaren'];
const CARS = only ? ALL_CARS.filter((c) => only.includes(c)) : ALL_CARS;

const server = await createServer({ root: ROOT, logLevel: 'error', server: { port: 0, host: '127.0.0.1' } });
await server.listen();
const port = server.httpServer.address().port;
const url = `http://127.0.0.1:${port}/`;

const browser = await chromium.launch({
  args: [
    '--no-sandbox',
    '--autoplay-policy=no-user-gesture-required',
    '--disable-dev-shm-usage',
  ],
});
const page = await browser.newPage();
page.on('console', (m) => {
  if (m.type() === 'error') console.log('[page error]', m.text().slice(0, 300));
});
page.on('pageerror', (e) => console.log('[page exception]', String(e).slice(0, 400)));
page.setDefaultTimeout(300000);
await page.goto(url, { waitUntil: 'domcontentloaded' });
// Load the worker module through Vite so TypeScript is transformed on the fly.
await page.evaluate(async () => {
  window.__audio = await import('/src/dev/audioWorker.ts');
});

const fmt = (v, n = 1) => (typeof v === 'number' ? v.toFixed(n) : String(v));
const pad = (s, n) => String(s).padEnd(n);
const lpad = (s, n) => String(s).padStart(n);

fs.mkdirSync(OUT, { recursive: true });

if (!wavOnly) {
  console.log('Measuring eight engine voices (offline Web Audio)…');
  const result = await page.evaluate(async (cars) => {
    // Restrict the measurement to the requested cars by measuring all and filtering in Node.
    return await window.__audio.measureAll();
  }, CARS);
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(result, null, 2));
  const sel = result.cars.filter((c) => CARS.includes(c.id));
  console.log('\n=== SPECTRUM PROBE: idle / mid / redline (throttle full at mid + redline, 8 % idle) ===');
  for (const c of sel) {
    console.log(`\n${c.id.toUpperCase()} — ${c.layout} | ${c.name} | redline ${c.redline} rpm`);
    console.log(`  character: ${c.character}`);
    for (const [label, s] of [['idle', c.idleSpec], ['mid ', c.mid], ['red  ', c.redlineSpec]]) {
      const ord = s.orders.map((o) => `${o.order}x ${lpad(fmt(o.db, 1), 5)}dB`).join('  ');
      console.log(`  ${label} ${lpad(s.rpm, 4)} rpm: firing expected ${fmt(s.firingHz, 2)} Hz, measured ${fmt(s.measuredFiringHz, 2)} Hz (${s.firingErrorPct >= 0 ? '+' : ''}${fmt(s.firingErrorPct, 2)}%) | dom ${fmt(s.dominantHz, 1)} Hz (${s.dominantOrder}x) | centroid ${s.centroidHz} Hz | high>1k ${s.highShare} | rms ${s.rms}`);
      console.log(`        orders: ${ord}`);
    }
    console.log(`  events: limiter depth ${c.events.limiterModDepth}, TC depth ${c.events.tcModDepth}, lift pops ${c.events.liftPops}, lift BOV ${c.events.liftBovs}, upshift pops ${c.events.upshiftPops}`);
    console.log(`  mix cockpit vs exterior: rms ${c.mixRatio.engineDb} dB, centroid x${c.mixRatio.centroidRatio}, high-share x${c.mixRatio.highRatio} | peak cockpit ${c.cockpit.peak} exterior ${c.exterior.peak} | clipping ${c.cockpit.clipping}/${c.exterior.clipping}`);
  }
  console.log('\n=== UPDATE COST (player + 5 AI other cars, per frame) ===');
  console.log(`  avg ${result.cost.avgMs} ms, p95 ${result.cost.p95Ms} ms, engine-section avg ${result.cost.perUpdateEngineMs} ms, other voices ${result.cost.others}`);

  const live = await page.evaluate(async () => await window.__audio.testGameAudio());
  console.log('\n=== LIVE GAME AUDIO CHECK ===');
  console.log(' ', JSON.stringify(live));
}

if (!noWav) {
  console.log('\nRendering WAV files to docs/audio/<car>/ …');
  let bytes = 0;
  for (const carId of CARS) {
    const dir = path.join(OUT, carId);
    fs.mkdirSync(dir, { recursive: true });
    const files = await page.evaluate(async (id) => await window.__audio.renderCarWavs(id), carId);
    for (const f of files) {
      const buf = Buffer.from(f.base64, 'base64');
      bytes += buf.length;
      fs.writeFileSync(path.join(dir, f.file), buf);
      console.log(`  ${carId}/${f.file}  ${lpad(f.seconds, 4)} s  ${lpad(Math.round(buf.length / 1024), 4)} KB  peak ${f.peak}  clip ${f.clipping}  pops ${f.pops}  bov ${f.bovs}  upshiftPops ${f.upshiftPops}`);
    }
  }
  console.log(`Total WAV size: ${(bytes / 1024 / 1024).toFixed(2)} MB`);
}

await browser.close();
await server.close();
