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
const views = viewsArg ? viewsArg.split('=')[1].split(',').filter(Boolean) : ['garage', 'ortho', 'chase', 'cockpit'];
// With --cockpit-only the circuit and endless blocks render only the cockpit view shot.
const cockpitOnly = args.includes('--cockpit-only');
// --fast skips the autopilot drive loop for cockpit renders (idle + binnacle only).
const fast = args.includes('--fast');
// Extra/faster selection flags for re-rendering subsets on slow software GL.
const noExtra = args.includes('--no-extra');
const noBinnacle = args.includes('--no-binnacle');
const noCiv = args.includes('--no-civ');
const modesArg = args.find((a) => a.startsWith('--modes='));
const onlyModes = modesArg ? modesArg.split('=')[1].split(',').filter(Boolean) : null;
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
await page.evaluate((preset) => {
  const g = window.__velocity;
  g.setGraphics(preset);
  g.setWeather('clear');
  g.setTimeOfDay(10.5);
  document.getElementById('garage')?.classList.add('hidden');
  document.getElementById('hud')?.classList.add('hud-hidden');
}, fast ? 'low' : 'high');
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

// ---------------------------------------------------------------- per-car cockpit shots
// For every car: stationary idle (speed 0, idle rpm, 1st gear), a driving shot in gear at
// mid/high rpm reached with the autopilot, and a close-up of the instrument binnacle.
// Each shot logs the HUD telemetry next to the values painted on the dashboard.
if (views.includes('cockpit') && (want('garage') || want('cockpit') || only?.some((o) => CAR_IDS.includes(o)))) {
  const pick = only && only.some((o) => CAR_IDS.includes(o)) ? CAR_IDS.filter((c) => only.includes(c)) : CAR_IDS;
  let extraDone = false;
  for (const id of pick) {
    console.log('cockpit', id);
    await page.evaluate(({ id, preset }) => {
      const g = window.__velocity;
      g.selectCar(id);
      g.profileScene({ circuit: 'coast', preset, cars: 1, frames: 1, warmup: 1, weather: 'clear', time: 10.5, camera: 2 });
    }, { id, preset: fast ? 'low' : 'high' });
    await page.waitForTimeout(200);
    const idle = await page.evaluate(() => {
      const g = window.__velocity;
      const d = g.drive;
      const car = d.car;
      car.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      car.speed = 0;
      car.speedAbs = 0;
      car.steerAngle = 0;
      car.brakePedal = 0;
      car.handbrakeOn = false;
      car.tcActive = false;
      car.absActive = false;
      car.drivetrain.rpm = d.cfg.engine.idleRpm;
      car.drivetrain.gear = 1;
      car.drivetrain.limiter = false;
      car.drivetrain.throttle = 0;
      d.cameraMode = 2;
      for (let i = 0; i < 10; i++) g.render(0.5, 1 / 60);
      const t = g.getTelemetry();
      const c = d.model.cockpitState();
      return {
        hud: { speedKmh: +t.speedKmh.toFixed(1), rpm: Math.round(t.rpm), gear: t.gear, redline: d.cfg.engine.redlineRpm },
        dash: { speed: Math.round(c.speed), rpm: Math.round(c.rpm), gear: c.gear, redline: c.redline, scaleMax: c.scaleMax, display: c.display, tcOn: c.tcOn, absOn: c.absOn, limiter: c.limiter, eng: c.eng, hb: c.hb, needles: c.needleCount },
      };
    });
    console.log('  idle telemetry', JSON.stringify(idle.hud));
    console.log('  idle dash     ', JSON.stringify(idle.dash));
    await page.waitForTimeout(120);
    await shot(`cockpit_${id}_idle`);
    if (!fast) {
    const drive = await page.evaluate(() => {
      const g = window.__velocity;
      const d = g.drive;
      // Inline Stanley-style pilot (built bundle has no /src imports): steers along the Coast
      // centreline and holds a sensible speed so the car stays on track for the gauge shot.
      const track = d.benchTrack;
      const samples = track.samples;
      const N = track.sampleCount;
      const spacing = track.spacing;
      const cfg = d.cfg;
      const pilot = {
        control(car, idx) {
          const speed = Math.max(0, car.speed);
          const t = car.body.translation();
          const q = car.body.rotation();
          const fwdX = -(2 * (q.x * q.z + q.w * q.y));
          const fwdZ = -(1 - 2 * (q.x * q.x + q.y * q.y));
          let target = 60;
          const brakeDist = (speed * speed) / 14;
          const horizon = Math.round(Math.min(420, 20 + brakeDist * 1.15) / spacing);
          const step = Math.max(1, Math.round(2.0 / spacing));
          for (let k = 0; k <= horizon; k += step) {
            const sm = samples[(idx + k) % N];
            const kappa = Math.abs(sm.curvature);
            if (kappa < 5e-4) continue;
            const vc = Math.sqrt((8.6 * (1 + Math.abs(sm.bank) * 4)) / kappa);
            const va = Math.sqrt(vc * vc + 2 * 7.0 * k * spacing);
            if (va < target) target = va;
          }
          let throttle = speed < target - 0.5 ? 1 : 0.25;
          let brake = speed > target + 0.8 ? Math.min(1, 0.2 + (speed - target) * 0.6) : 0;
          const cur = samples[idx % N];
          const ahead = samples[(idx + Math.max(1, Math.round((2 + speed * 0.22) / spacing))) % N];
          const yawCar = Math.atan2(fwdX, -fwdZ);
          const yawTrack = Math.atan2(cur.tx, -cur.tz);
          let herr = yawCar - yawTrack;
          while (herr > Math.PI) herr -= Math.PI * 2;
          while (herr < -Math.PI) herr += Math.PI * 2;
          const eRight = -((t.x - cur.x) * cur.rx + (t.z - cur.z) * cur.rz);
          let wa = Math.atan(cfg.wheelbase * (cur.curvature * 0.45 + ahead.curvature * 0.55)) - herr * 1.35 - Math.atan((0.9 * eRight) / (speed + 2.5));
          const sc = cfg.steering;
          const limit = sc.maxAngle * (1 - sc.speedReduction * Math.min(1, car.speedAbs / sc.speedLimit));
          wa = Math.max(-limit, Math.min(limit, wa));
          return { throttle, brake, steer: Math.max(-1, Math.min(1, wa / Math.max(0.05, limit))), handbrake: false, shiftUp: false, shiftDown: false, toggleAuto: false };
        },
      };
      const red = d.cfg.engine.redlineRpm;
      let steps = 0;
      let best = null;
      // Drive up to ~9 s; keep the frame closest to the wanted mid-rev in-gear state that stays on track.
      for (; steps < 540; steps++) {
        d.benchAutoStep(pilot);
        const sp = d.car.speedAbs * 3.6;
        const rpm = d.car.drivetrain.rpm;
        const onTrack = d.car.onTrack !== false;
        const want = sp > 100 && rpm > red * 0.55 && rpm < red * 0.9;
        if (want) {
          best = steps;
          if (rpm > red * 0.72 || sp > 150) break;
        }
      }
      d.cameraMode = 2;
      for (let i = 0; i < 12; i++) g.render(0.5, 1 / 60);
      const t = g.getTelemetry();
      const c = d.model.cockpitState();
      return {
        steps, best,
        hud: { speedKmh: +t.speedKmh.toFixed(1), rpm: Math.round(t.rpm), gear: t.gear, redline: d.cfg.engine.redlineRpm, limiter: d.isLimiting(), abs: t.abs, tc: t.tc, handbrake: d.car.handbrakeOn, steerDeg: +(t.steerAngle * 57.2958).toFixed(1) },
        dash: { speed: Math.round(c.speed), rpm: Math.round(c.rpm), gear: c.gear, redline: c.redline, scaleMax: c.scaleMax, display: c.display, tcOn: c.tcOn, tcAct: c.tcAct, absOn: c.absOn, absAct: c.absAct, limiter: c.limiter, hb: c.hb, eng: c.eng, needles: c.needleCount },
      };
    });
    console.log('  drive telemetry', JSON.stringify(drive.hud));
    console.log('  drive dash     ', JSON.stringify(drive.dash));
    await page.waitForTimeout(120);
    await shot(`cockpit_${id}_drive`);
    }
    // close-up of the instrument binnacle with the HUD hidden
    if (!noBinnacle) {
    await page.evaluate(() => {
      const g = window.__velocity;
      const hud = document.getElementById('hud');
      if (hud) hud.style.display = 'none';
      const d = g.drive;
      const cam = d.chase.camera;
      const V = cam.position.constructor;
      const eye = d.cfg.body.cockpit.eye;
      const cog = d.cfg.cogHeight;
      const q = d.carQuat;
      const base = new V(g.drive.carPos.x, g.drive.carPos.y, g.drive.carPos.z);
      const toWorld = (lx, ly, lz) => new V(lx, ly - cog, lz).applyQuaternion(q).add(base);
      // Close to the eye but high enough to see over the steering wheel rim, aimed at the cluster
      const dispY = d.model.cockpitState().dispY;
      cam.position.copy(toWorld(eye[0] + 0.03, dispY + 0.20, eye[2] - 0.14));
      cam.up.set(0, 1, 0).applyQuaternion(q);
      cam.lookAt(toWorld(eye[0] + 0.03, dispY - 0.005, eye[2] - 0.66));
      cam.fov = 46;
      cam.updateProjectionMatrix();
      g.renderer.render(d.scene, cam);
    });
    await page.waitForTimeout(120);
    await shot(`cockpit_${id}_binnacle`);
    await page.evaluate(() => {
      const hud = document.getElementById('hud');
      if (hud) hud.style.display = '';
      const cam = window.__velocity.drive.chase.camera;
      cam.up.set(0, 1, 0);
    });
    }
    // Once per run, on the first car picked: warning telltales (TC OFF, ABS OFF, PIT LIMIT,
    // ENGINE, HANDBRAKE) and one night and one rain cockpit shot. Skipped with --fast.
    if (!extraDone && !fast && !noExtra) {
      extraDone = true;
      const tell = await page.evaluate(() => {
        const g = window.__velocity;
        const d = g.drive;
        const car = d.car;
        car.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        car.speed = 0;
        car.speedAbs = 0;
        car.steerAngle = 0;
        car.brakePedal = 0.4;
        car.handbrakeOn = true;
        car.setup.tc = false;
        car.setup.abs = false;
        car.tcActive = false;
        car.absActive = false;
        car.drivetrain.rpm = d.cfg.engine.idleRpm + 1200;
        car.drivetrain.gear = 0;
        car.drivetrain.limiter = true;
        car.drivetrain.throttle = 0;
        d.condition.engine = 0.55;
        d.cameraMode = 2;
        for (let i = 0; i < 10; i++) g.render(0.5, 1 / 60);
        const t = g.getTelemetry();
        const c = d.model.cockpitState();
        return {
          hud: { gear: t.gear, tc: t.tc, abs: t.abs },
          dash: { gear: c.gear, tcOn: c.tcOn, absOn: c.absOn, limiter: c.limiter, hb: c.hb, eng: c.eng },
        };
      });
      console.log('  telltales hud ', JSON.stringify(tell.hud));
      console.log('  telltales dash', JSON.stringify(tell.dash));
      await page.waitForTimeout(120);
      await shot('cockpit_telltales');
      for (const [name, weather, time] of [['night', 'clear', 22.5], ['rain', 'heavyRain', 10.5]]) {
        const st = await page.evaluate(({ id, weather, time }) => {
          const g = window.__velocity;
          g.selectCar(id);
          g.profileScene({ circuit: 'coast', preset: 'high', cars: 1, frames: 1, warmup: 1, weather, time, camera: 2 });
          const d = g.drive;
          const car = d.car;
          car.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
          car.speed = 0;
          car.speedAbs = 0;
          car.steerAngle = 0;
          car.brakePedal = 0;
          car.handbrakeOn = false;
          car.tcActive = false;
          car.absActive = false;
          car.drivetrain.rpm = Math.round(d.cfg.engine.redlineRpm * 0.45);
          car.drivetrain.gear = 1;
          car.drivetrain.limiter = false;
          car.drivetrain.throttle = 0.3;
          d.cameraMode = 2;
          for (let i = 0; i < 10; i++) g.render(0.5, 1 / 60);
          const c = d.model.cockpitState();
          return { gear: c.gear, rpm: Math.round(c.rpm), speed: Math.round(c.speed) };
        }, { id, weather, time });
        console.log('  ' + name + ' dash', JSON.stringify(st));
        await page.waitForTimeout(120);
        await shot(`cockpit_${name}`);
      }
    }
  }
}

// ---------------------------------------------------------------- grid before the start shots
// A few cars on the Coast grid during the countdown: AI cars rev, the player holds a launch
// rev, the start lights are on and the HUD tacho shows the green launch band.
if (views.includes('grid')) {
  const GRID_CARS = ['sovereign', 'kestrel', 'aurelia'];
  const gp = only ? GRID_CARS.filter((c) => only.includes(c)) : GRID_CARS;
  for (const id of gp) {
    console.log('grid', id);
    const info = await page.evaluate(({ id, preset }) => {
      const g = window.__velocity;
      const hud = document.getElementById('hud');
      if (hud) { hud.style.display = ''; hud.classList.remove('hud-hidden'); }
      g.selectCar(id);
      g.profileScene({ circuit: 'coast', preset, cars: 1, frames: 1, warmup: 1, weather: 'clear', time: 10.5, camera: 0 });
      const d = g.drive;
      d.startRace({ mode: 'single', laps: 5, difficulty: 'normal', seed: 4242 });
      const pilot = {
        control(car) {
          const red = d.cfg.engine.redlineRpm;
          const rpm = car.drivetrain.rpm;
          return {
            throttle: rpm < red * 0.68 ? 1 : 0,
            brake: 0,
            steer: 0,
            handbrake: true,
            shiftUp: false,
            shiftDown: false,
            toggleAuto: false,
          };
        },
      };
      // Step ~3.2 s of the countdown: lights on, clutch open, player revving in the launch band.
      for (let i = 0; i < 384; i++) d.benchAutoStep(pilot);
      d.cameraMode = 0;
      for (let i = 0; i < 6; i++) g.render(0.5, 1 / 60);
      const t = g.getTelemetry();
      const rt = d.raceTelemetry();
      const aiRpm = d.race ? d.race.opponents.map((o) => Math.round(o.car.drivetrain.rpm)) : [];
      const band = document.getElementById('rpm-band');
      return {
        hud: { rpm: Math.round(t.rpm), gear: t.gear, speed: +t.speedKmh.toFixed(1), redline: d.cfg.engine.redlineRpm },
        race: rt ? { state: rt.state, lightsOn: rt.lightsOn } : null,
        aiRpm,
        bandClass: band ? band.className : null,
      };
    }, { id, preset: fast ? 'low' : 'high' });
    console.log('  grid info', JSON.stringify(info));
    await page.waitForTimeout(150);
    await shot(`grid_start_${id}`);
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
    const modePick = cockpitOnly ? [[2, 'cockpit']] : onlyModes ? modes.filter(([, n]) => onlyModes.includes(n)) : modes;
    for (const [mode, name] of modePick) {
      await renderFrame(mode, mode === 2 ? 8 : 14);
      await shot(`${circuit}_${name}`);
    }
    if (cockpitOnly || noCiv) continue;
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
    // Chunk work is split into small stages across frames now; finish the opening chunks here so
    // the headless shot does not catch a half-built road while software rendering runs slowly.
    await page.evaluate(() => {
      const g = window.__velocity;
      const road = g.drive.road;
      if (!road) return;
      for (let i = 0; i < 400; i++) {
        const before = road.stats().chunksBuilt;
        road.update(road.startS, 6, 4);
        if (road.stats().chunksBuilt >= road.def.aheadChunks + road.def.behindChunks && road.stats().lastBuildMs === 0) break;
        void before;
      }
    });
    await page.waitForTimeout(200);
    const endModes = cockpitOnly ? [[2, 'cockpit']] : onlyModes ? [[0, 'chase'], [2, 'cockpit'], [3, 'hood']].filter(([, n]) => onlyModes.includes(n)) : [[0, 'chase'], [2, 'cockpit'], [3, 'hood']];
    for (const [m, name] of endModes) {
      await renderFrame(m, m === 2 ? 8 : 14);
      await shot(`endless_${mode}_${name}`);
    }
  }
}

await browser.close();
server.close();
console.log('done. shots in', path.relative(ROOT, OUT));
