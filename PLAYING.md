# How to play Velocity

## Run it locally

Needs Node.js 20 or newer.

```bash
npm install
npm run dev       # Vite dev server on http://localhost:3001
```

Open the URL, wait for the loading screen to fade and the main menu appears. Click the page
once if the keyboard does not answer. To test the production build locally:

```bash
npm run build     # typecheck + build into dist/ (base path /Velocity/)
npm run preview   # serves dist/
```

`npm run preview` serves the build at the root, so open the URL it prints. The service worker
is registered only in production builds.

## Play online

Target address: **https://yusufkashraf.github.io/Velocity/**

The site is published by the GitHub Actions workflow `.github/workflows/deploy.yml` on every
push to `main`. Pages must be switched on once in the repo (Settings → Pages → Build and
deployment → Source: GitHub Actions). Until then the URL returns 404 and the workflow stops at
the "Configure GitHub Pages" step.

### Install and play offline

Velocity is a PWA. After the first full visit in a browser that supports service workers
(Chrome, Edge, Firefox, Safari 16.4+):

- **Install**: use the install button in the address bar (or browser menu → Install app / Add
  to Home Screen). It opens in its own window.
- **Offline**: the first visit stores the page, the hashed game bundle (which includes the
  Three.js renderer and the Rapier physics engine/WASM) and the icons. Later visits start and
  play with no network. If a page is opened offline before it was cached, the offline screen
  shows a **TRY AGAIN** button and returns to the game as soon as the network is back.
- To get a new version, reload once while online.

## Controls

| Key | Action |
| --- | --- |
| W / Arrow Up | Throttle |
| S / Arrow Down | Brake (keep holding at a stop for reverse) |
| A / D (or arrows) | Steer |
| Space | Handbrake |
| E / Q | Upshift / downshift (manual gearbox) |
| M | Toggle automatic / manual gearbox |
| C | Cycle camera: chase, close chase, cockpit, hood (and circuit overview in circuit mode) |
| T | Next circuit (circuit mode) / next endless mode (endless mode) |
| R | Reset the car onto the nearest track point (counts as a reset in an endless run) |
| G | Open / close the garage |
| V | Toggle the telemetry overlay |
| F3 | Toggle the live performance profiler overlay (frame time, draw calls, per-system breakdown) |
| Esc (or P / pad Start) | Pause menu: Resume, Restart, Options, Quit to menu |

In menus: arrows or `W` / `S` move, `Enter` / `Space` select, `Esc` / `Backspace` go back. Mouse
and touch work on every menu button.

Gamepad: left stick steers, RT / LT throttle and brake, A or X handbrake, RB / LB shift, Y camera,
Back automatic / manual, Start pause. Menus: D-pad or left stick, A select, B back.

## Modes

- **Quick Race** – 3 laps against 5 AI on the selected circuit and car.
- **Championship** – a season of rounds with AI; points and the next round are saved. There is a
  qualifying option and a reset in the garage (Race tab).
- **Free Practice** – solo laps with lap, sector and invalid-lap timing, plus the ghost car and
  live delta when they are on.
- **Endless** – Highway, Mountain and Scenic: a streaming road with no finish line. `R` drops you
  back on the road (counts as a reset).
- **Garage** – car and circuit select, paint, wheels, setup, assists, race mode, difficulty,
  weather, time of day, graphics, audio and cameras.
- **Settings** (main menu and pause → Options) – graphics preset, **Auto quality**, resolution
  scale, weather, time, colour look (Auto / Neutral / Warm / Cool / Cinematic), motion blur
  (High and Ultra only, off by default), steering profile (Auto / Keyboard / Gamepad) with a
  sensitivity slider for each, audio, controls, camera, accessibility (HUD scale, high
  contrast, ghost car, telemetry overlay).
- **Hot-lap tools** – ghost car (Best lap / Off), live delta in the lap and race panels, and the
  telemetry overlay (`V`).

### Auto quality

Settings → **Benchmark this device → RUN AUTO QUALITY**. It runs a fixed benchmark: Coast
circuit, clear weather, 11:00, chase camera, solo, ghost and telemetry off, the selected car
driving itself along a fixed path; 12 warm-up frames plus 150 measured frames at two physics
steps per frame. It reports the **average** and **1% low** frame time, then picks the graphics
preset and resolution scale for that machine and shows the result in Settings. The resolution
scale slider next to it multiplies the preset resolution (50 % – 150 %). The last result is
saved. Run it on the machine you play on, with the tab focused; it takes a few seconds.

### Damage

Crashes now leave permanent dents on the body panels and can cost you speed and grip. The HUD shows
a damage report under the conditions line once anything is damaged: **ENGINE** (power loss),
**STEERING** (pull to one side), **BODY** (extra drag), **TYRES** (flat tyres drag and grip less),
**GLASS** (cracked or broken panes) and **PARTS** (bumpers, mirror, lights, bonnet or spoiler lost).
Bumpers, mirrors, lights, bonnet and spoiler fly off above a damage threshold and tumble on the road;
the windscreen and side glass crack first and then shatter (the broken windscreen no longer holds
rain drops in cockpit view). AI cars dent and lose parts too, but they never slow down or stop from
damage. Debris particles follow the graphics preset: Low turns shards and plastic fragments off
(sparks stay at 30 %), Medium uses half, High and Ultra all of it; live debris parts are capped at
6 / 8 / 12. Starting a new circuit, endless mode or car resets the damage.

## Known rough spots

- Damage is stylised: panels are damage accounting regions on one shell mesh (dents push vertices
  inward, seams do not open), detachable parts are simple boxes with no broken mounts, and flat
  tyres change physics only (no flat mesh). Wheels and brakes never come off. AI damage only triggers
  on live-race collisions; the race test harness runs without car models and skips it.
- Glass breaks in stages (a crack overlay grows, then the pane disappears with glass shards); the
  rear glass is not cracked and a cracked pane has no see-through refraction.
- The damage report was checked by script (DOM text and values), not by eye; real-GPU frame cost of
  dented cars and debris was not measured (software renderer only).
- The benchmark measures real frame timing, so it is only as steady as the device at that
  moment (other tabs, background load and thermals change the result). On the cloud test
  browser (software rendering) it reports about 2 fps and picks Low / 50 %.
- Frame rate on real GPU hardware has not been measured (the test browser has no GPU).
- The 1% low is the average of the slowest 1 % of measured frames; with 150 frames that is the
  two slowest frames, so a single stall moves it.
- The offline cache keeps the previous version's hashed bundle until the worker's cache version
  is bumped; a normal reload online fetches the new page and new bundle.
- Mirrors share one rear image (no independent side views); the Coast sea and boats are far
  below the cliff; ambient life is off in endless modes.
- The ghost has no wheel spin and no interior; it does not appear in mirrors.
- Two-lap races: the Forest first corner still causes a few incidents and resets, and one
  Desert seed has a lap-2 incident (same as before this stage).
- Screens were checked by scripted browser tests, not by eye (screenshots time out in the test
  browser), so the visual look of the new Settings card and benchmark overlay was not reviewed
  by hand.
- The full offline test (network switched off in the browser) could not be run in the cloud
  test browser; the shell cache, runtime asset cache (including Three.js and the Rapier module)
  and the offline screen were verified from the cache contents and the build output.
