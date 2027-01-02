// Screenshot harness: renders the built game in headless Chromium (SwiftShader WebGL) and
// saves PNGs to docs/shots. Usage: node scripts/shots.mjs [--only garage,coast] [--no-build]
//
// Requires Playwright's Chromium (`npx playwright install chromium`). On a machine without
// the usual browser libraries, set PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1 and point
// LD_LIBRARY_PATH at a folder that holds them.
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const OUT = path.join(ROOT, 'docs', 'shots');
const BASE = '/Velocity/';
const WIDTH = 1280;
const HEIGHT = 720;

const args = process.argv.slice(2);
const onlyArg = args.find((a) => a.startsWith('--only=')) ?? (args.includes('--only') ? '--only=' + args[args.indexOf('--only') + 1] : '');
const only = onlyArg ? onlyArg.split('=')[1].split(',').filter(Boolean) : null;
const viewsArg = args.find((a) => a.startsWith('--views=')) ?? '';
const views = viewsArg ? viewsArg.split('=')[1].split(',').filter(Boolean) : ['garage', 'ortho', 'chase'];
const want = (name) => !only || only.some((o) => name === o || name.startsWith(o));

if (!args.includes('--no-build')) {
  console.log('Building…');
  execSync('npm run build', { cwd: ROOT, stdio: 'inherit' });
}
if (!fs.existsSync(DIST)) {
  console.error('dist/ not found. Run npm run build first.');
  process.exit(1);
}

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.wasm': 'application/wasm',
  '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon',
};

const server = http.createServer((req, res) => {
  let url = decodeURIComponent((req.url ?? '/').split('?')[0]);
  if (!url.startsWith(BASE)) {
    res.writeHead(302, { Location: BASE });
    res.end();
    return;
  }
  url = url.slice(BASE.length);
  if (url === '' || url.endsWith('/')) url += 'index.html';
  const file = path.join(DIST, url);
  if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const url = `http://127.0.0.1:${port}${BASE}`;
console.log('Serving', DIST, 'at', url);

fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({
  // Use the bundled fonts so HUD text renders even on a machine with no system fonts.
  env: { ...process.env, FONTCONFIG_FILE: path.join(ROOT, 'scripts', 'fonts.conf') },
  args: [
    '--no-sandbox',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--enable-webgl',
    '--disable-dev-shm-usage',
  ],
});
const context = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
const page = await context.newPage();
page.on('console', (m) => {
  if (m.type() === 'error') console.log('[page error]', m.text().slice(0, 300));
});
page.setDefaultTimeout(180000);
page.on('pageerror', (e) => console.log('[page exception]', String(e).slice(0, 400)));

await page.goto(url, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction(() => !!window.__velocity && !document.getElementById('loading')?.classList.contains('hidden') === false, null, { timeout: 120000 });
await page.evaluate(() => {
  const g = window.__velocity;
  g.setGraphics('high');
  g.setWeather('clear');
  g.setTimeOfDay(10.5);
  document.getElementById('garage')?.classList.add('hidden');
  document.getElementById('hud')?.classList.add('hud-hidden');
});
await page.waitForTimeout(500);

const shot = async (name) => {
  const file = path.join(OUT, name + '.png');
  await page.screenshot({ path: file, timeout: 180000 });
  console.log('shot', path.relative(ROOT, file));
};

const CAR_IDS = ['aurelia', 'kestrel', 'hikari', 'vanguard', 'zephyr', 'sovereign', 'amg', 'mclaren'];
const CIRCUITS = ['coast', 'alpine', 'forest', 'desert', 'urban'];
const ENDLESS = ['highway', 'mountain', 'scenic'];

// ---------------------------------------------------------------- garage
if (want('garage') || only?.some((o) => CAR_IDS.includes(o))) {
  await page.evaluate(() => {
    const g = window.__velocity;
    g.openGarage();
    g.store.state.autoRotate = false;
    g.garage.setAutoRotate(false);
    for (const id of ['garage', 'hud', 'menu-root', 'pause-root']) {
      const el = document.getElementById(id);
      if (el) el.style.display = 'none';
    }
  });
  const carViews = [
    { name: 'front34', preset: 0, yaw: 0.55 },
    { name: 'side', preset: 1, yaw: 0 },
    { name: 'rear34', preset: 2, yaw: 0.55 },
    { name: 'lowfront', preset: 3, yaw: 0.55 },
  ];
  const cars = only ? CAR_IDS.filter((c) => want(c) || only.includes('all')) : CAR_IDS;
  if (only && !only.includes('garage') && !only.includes('cars')) {
    // only specific cars requested
  }
  const pick = only && only.some((o) => CAR_IDS.includes(o)) ? CAR_IDS.filter((c) => only.includes(c)) : CAR_IDS;
  for (const id of pick) {
    await page.evaluate((id) => {
      const g = window.__velocity;
      g.selectCar(id);
      g.garage.setAutoRotate(false);
    }, id);
    if (views.includes('garage')) {
      for (const v of carViews) {
        await page.evaluate(({ preset, yaw }) => {
          const g = window.__velocity;
          g.garage.setCameraPreset(preset, true);
          g.garage.yaw = yaw;
          g.garage.currentYaw = yaw;
        }, v);
        await page.waitForTimeout(350);
        await shot(`garage_${id}_${v.name}`);
      }
    }
    // Orthographic side, front, rear 3/4 and top views for judging the silhouette.
    if (views.includes('ortho')) {
      for (const mode of ['side', 'front', 'rear34', 'top']) {
        await page.evaluate((mode) => window.__velocity.garage.setOrtho(mode), mode);
        await page.waitForTimeout(350);
        await shot(`garage_${id}_ortho_${mode}`);
      }
      await page.evaluate(() => window.__velocity.garage.setOrtho(null));
    }
  }
  await page.evaluate(() => {
    for (const id of ['garage', 'hud', 'menu-root', 'pause-root']) {
      const el = document.getElementById(id);
      if (el) el.style.display = '';
    }
  });
}

// ---------------------------------------------------------------- per-car chase shots
if ((want('garage') || want('chase') || only?.some((o) => CAR_IDS.includes(o))) && views.includes('chase')) {
  const pick = only && only.some((o) => CAR_IDS.includes(o)) ? CAR_IDS.filter((c) => only.includes(c)) : CAR_IDS;
  for (const id of pick) {
    console.log('chase', id);
    await page.evaluate((id) => {
      const g = window.__velocity;
      g.selectCar(id);
      g.profileScene({ circuit: 'coast', preset: 'high', cars: 1, frames: 1, warmup: 1, weather: 'clear', time: 10.5, camera: 0 });
    }, id);
    await page.waitForTimeout(250);
    await page.evaluate(() => {
      const g = window.__velocity;
      g.drive.cameraMode = 0;
      for (let i = 0; i < 16; i++) g.render(0.5, 1 / 60);
    });
    await page.waitForTimeout(120);
    await shot(`chase_${id}`);
  }
}

// ---------------------------------------------------------------- circuits
async function renderFrame(cameraMode, frames = 24) {
  await page.evaluate(({ cameraMode, frames }) => {
    const g = window.__velocity;
    g.drive.cameraMode = cameraMode;
    for (let i = 0; i < frames; i++) g.render(0.5, 1 / 60);
  }, { cameraMode, frames });
  await page.waitForTimeout(120);
}

if (want('circuit') || only?.some((o) => CIRCUITS.includes(o))) {
  const list = only && only.some((o) => CIRCUITS.includes(o)) ? CIRCUITS.filter((c) => only.includes(c)) : CIRCUITS;
  for (const circuit of list) {
    console.log('circuit', circuit);
    // Builds the circuit with six cars and steps the race a little so the field is on track.
    await page.evaluate((circuit) => {
      const g = window.__velocity;
      g.selectCar('sovereign');
      g.profileScene({ circuit, preset: 'high', cars: 6, frames: 1, warmup: 1, weather: 'clear', time: 10.5, camera: 0 });
    }, circuit);
    await page.waitForTimeout(300);
    const modes = [
      [0, 'chase'],
      [1, 'close'],
      [2, 'cockpit'],
      [3, 'hood'],
      [4, 'orbit'],
    ];
    for (const [mode, name] of modes) {
      await renderFrame(mode, mode === 2 ? 8 : 14);
      await shot(`${circuit}_${name}`);
    }
    // Free camera look at parked civilians (close-up of a saloon/bus if present) and the
    // coastal highway traffic from the land side.
    await page.evaluate(() => {
      const g = window.__velocity;
      const amb = g.drive.ambient;
      const slot = amb.civPose('saloon') || amb.civPose();
      if (!slot) return;
      const V = g.drive.scene.position.constructor;
      const cam = g.drive.chase.camera;
      const ang = slot.yaw + 2.35;
      cam.position.set(slot.x + Math.sin(ang) * 7.5, slot.y + 2.0, slot.z + Math.cos(ang) * 7.5);
      cam.lookAt(new V(slot.x, slot.y + 0.8, slot.z));
      cam.fov = 48;
      cam.updateProjectionMatrix();
      g.renderer.render(g.drive.scene, cam);
    });
    await page.waitForTimeout(150);
    await shot(`${circuit}_civilians`);
    // Close-up of every civilian kind from the side and from a 3/4 view.
    for (const kind of ['hatch', 'saloon', 'van', 'truck', 'bus']) {
      for (const [suffix, angOff] of [['side', Math.PI / 2], ['34', 2.35]]) {
        const ok = await page.evaluate(({ kind, angOff }) => {
          const g = window.__velocity;
          const amb = g.drive.ambient;
          const slot = amb.civPose(kind);
          if (!slot) return false;
          const V = g.drive.scene.position.constructor;
          const cam = g.drive.chase.camera;
          const ang = slot.yaw + angOff;
          cam.position.set(slot.x + Math.sin(ang) * 8.5, slot.y + 1.8, slot.z + Math.cos(ang) * 8.5);
          cam.lookAt(new V(slot.x, slot.y + 0.75, slot.z));
          cam.fov = 46;
          cam.updateProjectionMatrix();
          g.renderer.render(g.drive.scene, cam);
          return true;
        }, { kind, angOff });
        if (!ok) continue;
        await page.waitForTimeout(120);
        await shot(`${circuit}_civ_${kind}_${suffix}`);
      }
    }
    // Highway traffic close-up (coastal highway) from the land side.
    if (circuit === 'coast') {
      await page.evaluate(() => {
        const g = window.__velocity;
        const amb = g.drive.ambient;
        const slot = amb.trafficPose();
        if (!slot) return;
        const V = g.drive.scene.position.constructor;
        const cam = g.drive.chase.camera;
        cam.position.set(slot.camX, slot.camY, slot.camZ);
        cam.lookAt(new V(slot.x, slot.y + 0.7, slot.z));
        cam.fov = 50;
        cam.updateProjectionMatrix();
        g.renderer.render(g.drive.scene, cam);
      });
      await page.waitForTimeout(150);
      await shot(`${circuit}_traffic`);
    }
  }
}

// ---------------------------------------------------------------- endless
if (want('endless') || only?.some((o) => ENDLESS.includes(o))) {
  const list = only && only.some((o) => ENDLESS.includes(o)) ? ENDLESS.filter((c) => only.includes(c)) : ENDLESS;
  for (const mode of list) {
    console.log('endless', mode);
    await page.evaluate((mode) => {
      const g = window.__velocity;
      g.startEndless(mode);
    }, mode);
    await page.waitForFunction(() => {
      const g = window.__velocity;
      return g.mode === 'drive' && !g.busy && !!g.drive.road;
    }, null, { timeout: 60000 });
    await page.waitForTimeout(600);
    for (const [m, name] of [[0, 'chase'], [2, 'cockpit'], [3, 'hood']]) {
      await renderFrame(m, m === 2 ? 8 : 14);
      await shot(`endless_${mode}_${name}`);
    }
  }
}

await browser.close();
server.close();
console.log('done. shots in', path.relative(ROOT, OUT));
