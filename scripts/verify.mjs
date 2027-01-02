// Release verification run: typecheck, production build, Coast AI harness, Coast race harness,
// launch tests, endless streaming probe, and the engine audio probe.
// Usage: node scripts/verify.mjs [--skip-build] [--only=ai,race,launch,stream,audio]
import { chromium } from 'playwright';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const skipBuild = args.includes('--skip-build');
const onlyArg = args.find((a) => a.startsWith('--only='));
const only = onlyArg ? onlyArg.split('=')[1].split(',').filter(Boolean) : null;
const want = (name) => !only || only.includes(name);

const lines = [];
const out = (s = '') => {
  lines.push(s);
  console.log(s);
};
const run = (cmd, cmdArgs, opts = {}) => {
  const r = spawnSync(cmd, cmdArgs, { cwd: ROOT, encoding: 'utf8', env: process.env, ...opts });
  return { status: r.status, out: (r.stdout ?? '') + (r.stderr ?? '') };
};
const pct = (sorted, p) => {
  if (!sorted.length) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[i];
};

out('# Velocity verification');
out(`date: ${new Date().toISOString()}`);
out('');

if (!skipBuild) {
  if (want('typecheck') || !only) {
    const r = run('npm', ['run', 'typecheck']);
    out(`## typecheck: ${r.status === 0 ? 'PASS' : 'FAIL'}`);
    if (r.status !== 0) out(r.out.slice(-2000));
    out('');
  }
  if (want('build') || !only) {
    const r = run('npm', ['run', 'build']);
    const tail = r.out.split('\n').filter((l) => l.includes('dist/') || l.includes('built in') || l.includes('error')).slice(-8).join('\n');
    out(`## build: ${r.status === 0 ? 'PASS' : 'FAIL'}`);
    out(tail);
    out('');
  }
}

if (want('ai') || want('race') || want('launch') || want('stream')) {
  const server = await createServer({ root: ROOT, logLevel: 'error', server: { port: 0, host: '127.0.0.1' } });
  await server.listen();
  const port = server.httpServer.address().port;
  const browser = await chromium.launch({
    args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage({ viewport: { width: 1024, height: 640 } });
  const consoleErrors = [];
  page.on('pageerror', (e) => consoleErrors.push(String(e).slice(0, 300)));
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') consoleErrors.push(`[${m.type()}] ${m.text().slice(0, 300)}`);
  });
  page.setDefaultTimeout(300000);
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !!window.__velocity, null, { timeout: 180000 });
  await page.evaluate(async () => {
    window.__race = await import('/src/dev/raceTests.ts');
    window.__gameTests = await import('/src/dev/gameTests.ts');
  });

  if (want('ai')) {
    out('## Coast AI harness (Expert, 2 laps, seed 777, solo)');
    const ai = await page.evaluate(() => {
      const { runAiLaps } = window.__race;
      const ids = ['aurelia', 'kestrel', 'hikari', 'vanguard', 'zephyr', 'sovereign', 'amg', 'mclaren'];
      return ids.map((id) => {
        const r = runAiLaps('coast', id, 'expert', { laps: 2, seed: 777 });
        return { carId: id, best: r.best, avg: r.avg, topKmh: r.topKmh, resets: r.resets, offTrack: r.offTrackTotal, recoveries: r.recoveries, mistakes: r.mistakes, laps: r.laps.map((l) => +l.time.toFixed(3)) };
      });
    });
    out('| Car | Best (s) | Avg (s) | Top (km/h) | Resets | Off-track (s) | Laps |');
    out('| --- | --- | --- | --- | --- | --- | --- |');
    for (const r of ai) out(`| ${r.carId} | ${r.best?.toFixed(3)} | ${r.avg?.toFixed(3)} | ${Math.round(r.topKmh)} | ${r.resets} | ${r.offTrack?.toFixed(2)} | ${r.laps.join(' / ')} |`);
    const bests = ai.map((r) => r.best).filter((v) => v != null);
    out(`Best range: ${Math.min(...bests).toFixed(3)}–${Math.max(...bests).toFixed(3)} s; total resets ${ai.reduce((a, r) => a + r.resets, 0)}; off-track ${ai.reduce((a, r) => a + r.offTrack, 0).toFixed(2)} s`);
    out('');
  }

  if (want('race')) {
    out('## Coast race harness (2 laps, Normal, player Sovereign, AI-driven player)');
    const race = await page.evaluate(() => {
      const r = window.__race.runRace('coast', 'sovereign', 2, { raceDifficulty: 'normal', playerDifficulty: 'normal', seed: 0x51a7 });
      return {
        winner: r.winner, playerPosition: r.playerPosition, dnfs: r.dnfs, spreadS: r.spreadS,
        aiResets: r.aiResets, aiRecoveries: r.aiRecoveries, aiOffTrackS: r.aiOffTrackS,
        playerPenalties: r.playerPenalties, goAt: r.goAt, lights: r.lights.map((l) => l.on).join(''),
        results: r.results.map((x) => ({ pos: x.position, name: x.name, carId: x.carId, total: x.totalTime, best: x.bestLap, isPlayer: x.isPlayer, penalties: x.penalties })),
        simSeconds: r.simSeconds,
      };
    });
    out('| Pos | Driver | Car | Total (s) / gap | Best lap (s) | Pen |');
    out('| --- | --- | --- | --- | --- | --- |');
    const win = race.results[0]?.total ?? 0;
    for (const x of race.results) out(`| ${x.pos} | ${x.name}${x.isPlayer ? ' (YOU)' : ''} | ${x.carId} | ${x.total != null ? (x.pos === 1 ? x.total.toFixed(3) : `+${(x.total - win).toFixed(3)}`) : 'DNF'} | ${x.best != null ? x.best.toFixed(3) : '—'} | ${x.penalties} |`);
    out(`Winner ${race.winner}, player P${race.playerPosition}, DNF ${race.dnfs}, spread ${race.spreadS.toFixed(3)} s, AI resets ${race.aiResets}, recoveries ${race.aiRecoveries}, off-track ${race.aiOffTrackS} s, lights ${race.lights}, GO at ${race.goAt} s, simulated ${race.simSeconds} s`);
    out('');
  }

  if (want('launch')) {
    out('## Launch tests (Kestrel and Aurelia, TC on/off)');
    const launch = await page.evaluate(() => {
      const { launchTest } = window.__race;
      const rows = [];
      for (const car of ['kestrel', 'aurelia']) {
        for (const tc of [true, false]) {
          for (const [label, frac] of [['25%', 0.25], ['65%', 0.65], ['75%', 0.75], ['90%', 0.90]]) {
            const r = launchTest(car, frac, tc);
            rows.push({ car, tc, label, t100: r.t100, t100m: r.t100m, launchRpm: r.launchRpm, spin: r.spinTimeS });
          }
          const lim = launchTest(car, 0.9, tc, { holdLimiter: true });
          rows.push({ car, tc, label: 'limiter', t100: lim.t100, t100m: lim.t100m, launchRpm: lim.launchRpm, spin: lim.spinTimeS });
        }
      }
      return rows;
    });
    out('| Car | TC | Rev | 0–100 km/h (s) | 0–100 m (s) | Launch rpm | Spin (s) |');
    out('| --- | --- | --- | --- | --- | --- | --- |');
    for (const r of launch) out(`| ${r.car} | ${r.tc ? 'on' : 'off'} | ${r.label} | ${r.t100?.toFixed(3) ?? '—'} | ${r.t100m?.toFixed(3) ?? '—'} | ${r.launchRpm} | ${r.spin?.toFixed(2)} |`);
    out('');
  }

  if (want('stream')) {
    out('## Endless streaming probe (2.5 m per frame, 1800 frames = 4.5 km per mode, update(s, 6, 4))');
    const modes = ['highway', 'mountain', 'scenic'];
    const rows = [];
    for (const mode of modes) {
      const r = await page.evaluate(async (mode) => {
        const g = window.__velocity;
        g.loop.stop();
        g.loadDelayMs = 0;
        g.startEndless(mode);
        for (let i = 0; i < 600; i++) {
          await new Promise((res) => setTimeout(res, 20));
          if (g.mode === 'drive' && !g.busy && g.drive.road) break;
        }
        g.loop.stop();
        const road = g.drive.road;
        // settle the opening prefill
        for (let i = 0; i < 400; i++) {
          road.update(road.startS, 64, 1000);
          if (road.lastBuildMs === 0) break;
        }
        road.maxBuildMs = 0;
        road.maxStageMs = 0;
        road.maxChunkMs = 0;
        const frames = [];
        const startChunksBuilt = road.chunksBuilt;
        for (let i = 0; i < 1800; i++) {
          const s = road.startS + i * 2.5;
          road.update(s, 6, 4);
          if (road.lastBuildMs > 0) frames.push(road.lastBuildMs);
        }
        const st = road.stats();
        const sorted = [...frames].sort((a, b) => a - b);
        const p = (q) => {
          if (!sorted.length) return 0;
          return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((q / 100) * sorted.length) - 1))];
        };
        return {
          mode, framesWithWork: frames.length, median: +p(50).toFixed(2), p95: +p(95).toFixed(2), max: +Math.max(0, ...frames).toFixed(2),
          maxStage: +st.maxStageMs.toFixed(2), maxChunk: +st.maxChunkMs.toFixed(2), liveChunks: st.chunks,
          built: st.chunksBuilt - startChunksBuilt, unloaded: st.chunksUnloaded,
        };
      }, mode);
      rows.push(r);
    }
    out('| Mode | Frames with work | Median frame (ms) | p95 (ms) | Max frame (ms) | Max stage (ms) | Max chunk total (ms) | Live chunks | Built / unloaded |');
    out('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const r of rows) out(`| ${r.mode} | ${r.framesWithWork} | ${r.median} | ${r.p95} | ${r.max} | ${r.maxStage} | ${r.maxChunk} | ${r.liveChunks} | ${r.built} / ${r.unloaded} |`);
    out('');
  }

  out(`Console errors/warnings during harness runs: ${consoleErrors.length}`);
  for (const e of consoleErrors.slice(0, 12)) out(`  ${e}`);
  out('');

  await browser.close();
  await server.close();
}

if (want('audio')) {
  out('## Audio probe (npm run audio -- --no-wav)');
  const r = run(process.execPath, ['scripts/audio.mjs', '--no-wav']);
  const keep = r.out.split('\n').filter((l) => /SPECTRUM|UPDATE COST|LIVE GAME|avg |clipping|events:|firing expected|error|exception|ok/i.test(l));
  out(`exit ${r.status}`);
  for (const l of keep) out(l);
  out('');
}

import fs from 'node:fs';
fs.writeFileSync(path.join(ROOT, 'docs', 'verify-last.txt'), lines.join('\n') + '\n');
console.log('\nWrote docs/verify-last.txt');
