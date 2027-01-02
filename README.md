# Velocity

A 3D browser racing simulator built with TypeScript, Three.js, Rapier 3D and Vite.

This repository contains **Phase 1 to Phase 12** (first release): a fixed-step physics loop with
interpolated rendering, six distinct cars with their own models, cockpits, engines, drivetrains
and handling, a 3D garage with paint, wheels and setup controls, five circuits with full scenery
and a weather / day / night pass, three endless driving modes, synthesised Web Audio, damage and
tyre wear, a main menu with Quick Race, Championship, Free Practice, Endless, Garage and
Settings, AI opponents with qualifying, penalties and points, visual effect and environment
passes, hot-lap tools (ghost car, live delta, telemetry overlay), a built-in Auto quality
benchmark, an installable offline PWA shell and a GitHub Pages deploy workflow.

Quick start: [PLAYING.md](PLAYING.md). Online target:
https://yusufkashraf.github.io/Velocity/ (Pages must be switched on once in the repo settings,
see the workflow note below and the Phase 12 section).

## Run

Requires Node.js 20 or newer.

```bash
npm install
npm run dev       # starts Vite on http://localhost:3001
npm run build     # typecheck + production build into dist/
npm run preview   # serve the production build
npm run typecheck # TypeScript only
npm run shots     # headless Chromium screenshots of the built game -> docs/shots/
```

Open the URL, wait for the loading screen to fade, and the main menu appears. Click the page once
if the keyboard does not respond.

## Screenshot harness

`npm run shots` renders the built app in headless Chromium with software WebGL (SwiftShader) and
saves PNGs to `docs/shots/`: every car in the garage, every circuit (chase, close, cockpit, hood,
orbit, parked civilians; Coast also shows highway traffic) and the three endless modes. Options:
`--only=coast`, `--only=aurelia,sovereign`, `--only=garage,forest,endless`, `--no-build`. See
[docs/SHOTS.md](docs/SHOTS.md) for details and requirements.

## Controls

| Key           | Action                                  |
| ------------- | --------------------------------------- |
| W / Arrow Up  | Throttle                                |
| S / Arrow Down| Brake (keep holding at a stop for reverse) |
| A / D (or arrows) | Steer                              |
| Space         | Handbrake (locks the rear wheels)       |
| E / Q         | Upshift / downshift (manual mode)       |
| M             | Toggle automatic / manual gearbox       |
| C             | Cycle camera: chase, close chase, cockpit, hood (and circuit overview in circuit mode) |
| T             | Next circuit (circuit mode) / next endless mode (endless mode) |
| R             | Reset the car onto the nearest track point (counts as a reset in an endless run) |
| G             | Open / close the garage (car, circuit and endless mode selection) |
| V             | Toggle the telemetry overlay (saved in settings) |
| Esc (or Start / P) | Pause menu (Resume, Restart, Options, Quit to menu) |

In menus: arrow keys or `W` / `S` move, `Enter` / `Space` select, `Esc` / `Backspace` go back; the
main menu is also reachable with `G` → **MENU**.

### Gamepad

Any controller with a standard button / axis layout (Xbox, PlayStation, most generic pads) works
next to the keyboard; the larger input wins, and the last device used sets the button hints.

| Pad control | Action |
| --- | --- |
| Left stick | Steer (analog, with dead zone and sensitivity) |
| RT / LT | Throttle / brake (analog triggers) |
| A or X | Handbrake |
| RB / LB | Shift up / down (manual gearbox) |
| Y | Cycle camera |
| Back / Select | Toggle automatic / manual gearbox |
| Start | Pause menu |
| D-pad / left stick + A, B | Menus: move, select, back |

Rumble comes from tyre slip, kerbs, gravel and impacts; strength is adjustable. Dead zone, stick
sensitivity, vibration strength and keyboard steering smoothing are in **Settings → Controls**.

## Cars

| Car | Class | Layout | Diff | Gearbox | Mass | Power |
| --- | --- | --- | --- | --- | --- | --- |
| Aurelia V10 | Mid-engine supercar | RWD | LSD | 7-speed DCT | 1505 kg | 629 hp |
| Kestrel R | Rear-engine coupe | RWD | LSD | 8-speed DCT | 1460 kg | 541 hp |
| Hikari RS | Japanese AWD coupe | AWD | LSD | 6-speed DCT | 1520 kg | 549 hp |
| Vanguard V8 | American muscle | RWD | LSD (low lock) | 6-speed manual-ratio auto | 1560 kg | 539 hp |
| Zephyr S | Lightweight track car | FWD | LSD | 6-speed close-ratio | 860 kg | 256 hp |
| Sovereign GT | Front-engine GT | RWD | LSD | 8-speed auto | 1480 kg | 576 hp |
| Mercedes-AMG GT3 | Front-engine GT3 | RWD | LSD | 6-speed sequential | 1285 kg | ~545 hp |
| McLaren 720S GT3 | Mid-engine GT3 | RWD | LSD | 6-speed sequential | 1250 kg | ~605 hp |

All eight cars wear a GT3 body kit and livery: wide flared arches, splitter with end fences,
canards, wide mesh grille, vented bonnet, swan-neck wing on the top surface, diffuser strakes,
extended side skirts, roof scoop where the real car has one, centre-lock 18 in slick wheels and a
chase-readable number panel. Bodies copy the real GT3 proportions (see `docs/CHECKLIST.md` and
`RELEASE_NOTES.md` for the mapping table and dimensions used). Existing cars keep their physics
wheelbase, mass and drivetrain; only visual width and track are overridden.

Each car has its own body profile, lights, wheels, cockpit, torque curve, gearbox, differential,
suspension, aero and assists. Defaults: ABS and TC on for the road cars, ESC on for all except the
Zephyr S (track car).

## Circuits

| Circuit | Length | Laps driven by autopilot | Character |
| --- | --- | --- | --- |
| Pacific Coastal Highway | 2.07 km | ~57 s, up to 212 km/h | Fast, flowing sweepers along a sea coast. Cliffs and palms on the inside, ocean and two bridges on the outside, two rock tunnels. Bright daylight. |
| Alpine Mountain Pass | 1.68 km | ~74 s, up to 179 km/h | Climb and descent with two hairpins (15.8 m radius) and 10 m of elevation change. Pines, snow banks, snow-capped peaks, cool haze. |
| Forest Technical Circuit | 0.80 km | ~52 s, up to 93 km/h | Short, tight handling circuit. Linked corners (17.6 m minimum radius), dense trees close to the barriers, green shade. |
| Desert Canyon Sprint | 2.86 km | ~88 s, up to 174 km/h | Long, open, fast sweepers between red sandstone walls, mesas, rocks and cacti. Sand run-off and harsh sun. |
| Urban Night Circuit | 1.80 km | ~93 s, up to 136 km/h | Night street circuit with 90° corners, chicanes, concrete walls, lit towers, street lamps, neon signs and working car headlights. |

Each circuit is generated from a centreline definition (straights and arcs with elevation change,
closed with a Dubins connector), so length, closure and spacing are exact. From the centreline the
game builds:

- road surface with elevation and banking, edge lines, kerbs, run-off strips, start/finish line,
  barriers with real collision, a trimesh terrain with theme colours and physics, water, bridge
  decks and piers, tunnels, gantry and pit building,
- instanced scenery per theme (palms, bushes, pines, boulders, snow peaks, trees, mesas, cacti, lit
  buildings, street lamps, neon signs) so the draw-call count stays low,
- a separate sky gradient, fog, sun, hemisphere light, exposure and palette per theme.

Pick a circuit with `T` while driving, or in the garage under **CIRCUIT**. The choice is saved in the
garage state (`velocity.garage.v1`).

### Lap timing

- A lap counts only when the car crosses the start/finish line forwards, with continuous progress
  along the centreline.
- Sector 1, 2 and 3 times are recorded at 33 % and 66 % of the lap and shown live on the HUD.
- Best lap is saved per circuit in `localStorage` as `velocity.best.<circuitId>`.
- A lap is flagged **INVALID** (with the reason) if the car leaves the track surface beyond the kerb,
  cuts the track (a jump in sample position), drives the wrong way for more than 25 m, reverses over
  the line, or is reset to the track with `R`. Invalid laps never count as a best lap.

## Endless modes

Three endless modes sit beside the circuits. Pick one under **ENDLESS MODES** in the garage
(`G`), or press `T` while driving to cycle to the next endless mode; the choice is saved with the
garage state (`playMode`, `endlessModeId`) and restored on reload.

| Mode | Road | Length / look | Score multiplier |
| --- | --- | --- | --- |
| Highway Endless | Long, fast motorway: long straights and gentle sweepers (`R` 620–1900 m), hard-shoulder slip lanes, overpasses, tunnels, green signs and lamp posts | 2 lanes + hard shoulder each way; open green hills | 1.0 |
| Mountain Endless | Switchback pass: hairpins (`R` 20–28 m) with chevron boards and guard rails, alternating legs with gentle kinks, long grades, rock wall on the uphill side and a drop into the valley on the other | climb and descent up to 26 m; snow, pines, boulders, snow-capped peaks | 1.4 |
| Scenic Endless | Wide, relaxed cruise road: flowing curves (`R` 90 m and up), gentle hills, long coastal stretches with water on one side | fields, hedgerows, broadleaf trees, wooden fence, barns, blue signs | 1.2 |

How it works:

- **Streaming chunks.** Each mode is generated as a deterministic plan of features and then built
  in fixed-size chunks (`src/tracks/EndlessRoad.ts`). Chunks grow ahead of the car and unload
  behind it; at most one chunk is built per physics step. Neighbouring chunks share their boundary
  sample row, so the road, shoulder, barrier, terrain and collider surfaces meet with no seam.
- **Shared resources.** Textures, materials and scenery prototype geometries are created once per
  mode; per-chunk geometries are disposed when the chunk unloads, static scenery is instanced
  per chunk. Live chunk count, draw calls and geometry count stay flat while driving.
- **Real physics on the generated road.** Each chunk carries its own fixed collider body: a
  trimesh for the road, shoulder and terrain plus cuboid colliders for the barriers, tagged with
  the surface type (asphalt, snow, grass, wall). The car uses the same physics as on the circuits.
- **Run tracking.** Distance, run time, top speed, crash count, reset count and a score:
  `score = floor((distance_m + time_s × 8 + top_kmh × 4 − crashes × 200 − resets × 150) × multiplier)`,
  never below 0. The best run per mode is saved in `localStorage` as `velocity.endless.<mode>`
  (score, distance, top speed, time, crashes, resets) and shown on the HUD and the garage card.
- **Crashes and resets.** A hard hit (speed drop over 4.5 m/s within 0.1 s) counts as a **crash**;
  holding throttle while stuck below 0.8 km/h for 1.6 s or pressing `R` counts as a **reset**. In
  both cases the run continues: the car is placed back on the centreline, a `CRASH · RECOVERING`
  or `RESET · RECOVERING` badge shows for 1.6 s and the penalty is taken from the score. A crash
  sets a 1.6 s cooldown.
- **HUD.** While an endless mode runs the lap panel is hidden and the endless panel shows the mode
  name, SCORE, BEST, DISTANCE, TIME, TOP SPEED, CRASHES and RESETS (plus a `NEW BEST RUN` badge).
  The lap timer does not run and no lap is counted.

## Weather and time of day

Pick a weather from the **WEATHER** chips in the garage (Clear, Partly cloudy, Overcast, Light rain,
Heavy rain, Fog, Snow); the choice is saved with the garage state. In the endless modes the weather
starts as selected and then changes on its own: the first change comes after about 50 s, then every
45–85 s it blends over 7 s into a new one from a random walk on the weather list. The current weather
and clock are shown in the top right of the HUD.

Each weather type changes both the look and the physics:

| Weather | Asphalt grip | Braking 100→0 km/h | Peak lateral g | Fog far / near (coast) |
| --- | --- | --- | --- | --- |
| Clear / Partly cloudy | 1.00 | 34.93 m | 1.43 g | 1500 / 260 m |
| Overcast | 0.97 | 35.88 m | 1.40 g | — |
| Fog | 0.92 | 37.80 m | 1.36 g | 330 / 57 m |
| Light rain | 0.84 | 41.08 m | 1.32 g | 1140 / 146 m |
| Heavy rain | 0.70 | 48.23 m | 1.26 g | 840 / 146 m |
| Snow | 0.62 | 53.88 m | 1.23 g | 900 / 146 m |

(Measured with `carTests.brakeTest` / `gripProbe` on the Sovereign GT: flat asphalt, 100→0 km/h.)
Off-road surfaces and snow get their own multipliers, and wet roads add rolling resistance. Visibility
is the scene fog; the rain / snow particle counts also drop with the weather intensity.

**Time of day.** The **TIME OF DAY** block in the garage has a clock slider and a **Fixed / Slow
cycle** switch (the cycle runs 24 h in 12 minutes). The sun moves with the clock and the sky, fog,
sun and hemisphere lights and exposure follow it. At night (and in heavy weather) the headlights come
on with additive light cones and real spotlights, brake lights glow red under braking, and street
lamps, lamp pools, lit windows and neon signs on the Urban circuit switch on with the night level.
Night is playable: at 23:00 on the coast the sun is at 0.31, exposure 0.99 and the headlights give a
clear cone on the road ahead.

## Visual effects and audio

- **Sky:** procedural gradient with drifting clouds and stars at night (one shader).
- **Road:** 512 px procedural asphalt texture with aggregate speckle, patches, tar seams and
  wheel-track bands, used by the circuits and the endless roads; wet weather darkens it and raises
  its gloss.
- **Car:** clearcoat paint with tighter clearcoat roughness, a soft contact-shadow blob under the
  body, and damage visuals (see below). The sun shadow target is snapped to the shadow-map texel
  grid so shadow edges stay still at speed.
- **Tyre effects** (`src/fx/Effects.ts`): tyre smoke on asphalt, dust on grass / sand and snow spray
  on snow from wheel slip; dark skid and brake marks on the asphalt (a 520-quad ring buffer, the
  oldest marks are replaced); sparks flying from the barrier at the real contact point while the
  body scrapes it. Rain adds splashes on the road.
- **Audio** (`src/systems/Audio.ts`, `src/systems/EngineAudio.ts`): all synthesised in the browser,
  no audio files.
  - Engine: one voice per car (`ENGINE_VOICES`), built from the real GT3 engine layout
    (`gt3-specs.md`). Seven oscillators (firing order `rpm / 60 × cylinders / 2`, half-order lope,
    2nd-order hard square, 3rd-order scream, quarter-order sub, detuned buzz, 1.5-order rasp) go
    through an asymmetric waveshaper and a low-pass with exhaust and intake resonance peaks, plus
    an uneven-firing burble for cross-plane V8s and the flat-six. Pitch, brightness and level
    follow the car's rpm, torque curve and redline.

    | Car | Real engine | Voice |
    | --- | --- | --- |
    | Aurelia V10 | 5.2 NA V10 | sharpest V10 scream, 3× dominant at redline, biggest high-rpm rasp |
    | Kestrel R | 4.2 NA flat-six | boxer half-order burble under a 1.5× / 3× howl |
    | Hikari RS | 3.0 twin-turbo inline-six | smooth 1×/3× tone, induction bark, turbo spool, whistle, blow-off |
    | Vanguard V8 | 5.4 NA cross-plane V8 | deepest lope and sub, lowest centroid, loudest crackle |
    | Zephyr S | 5.2 NA V10 | hard V10 scream with a strong induction note |
    | Sovereign GT | 4.0 twin-turbo cross-plane V8 | V8 lope under a boosted mid-range, turbo spool + blow-off |
    | Mercedes-AMG GT3 | 6.2 NA cross-plane V8 | big urgent rumble, strong lope and sub, deep crackle |
    | McLaren 720S GT3 | 4.0 twin-turbo flat-plane V8 | flat-plane 1×/2×/3× scream with turbo spool and blow-off |

  - Extras: induction hiss and bark, turbo spool / whistle / blow-off on the three turbo cars,
    high-rpm rasp, overrun crackle and backfire, limiter bounce, TC ignition-cut stutter, gearshift
    cut with an overrun pop on every upshift, sequential gearbox whine rising with road speed.
  - Two mixes: cockpit (muffled engine, louder induction and gearbox) and exterior / chase (full
    exhaust, more crackle). Master bus limiter; volume slider (0–100 %) and Mute are respected.
  - AI opponents and the ghost have engine audio with distance attenuation and left/right panning.
  - Probe, WAV files and the measurement table: `docs/AUDIO.md` (`npm run audio`).
  - Tyre squeal from wheel slip (strongest on asphalt), wind noise from speed.
  - Impacts (thump + noise burst from a sudden speed loss), a mechanical clunk on every gear change.
  - Ambient bed per environment: coast surf swell, forest breeze with bird chirps, city hum with
    traffic wash, alpine / desert wind.
  - Opening the garage mutes everything. Browsers need a user gesture first: press any key or click
    once and the sound starts.

## Race modes (AI opponents)

The **RACE MODE** block in the garage (`G`) picks what **DRIVE →** starts on the selected circuit:

- **Free practice** – the circuit with lap timing only, no opponents (as before).
- **Single race** – 3 laps against five AI cars, grid start.
- **Sprint** – 1 lap, grid start.
- **Championship** – 5 rounds of 2 laps, one per circuit in the order Coast, Alpine, Forest, Desert,
  Urban, points 10-8-6-5-4-3 per round. Progress is saved in `localStorage` (`velocity.champ.v1`);
  **Restart championship** clears it. The results screen shows the standings and offers
  **Next round** or **New season**.

**Difficulty and qualifying.** Easy / Normal / Hard / Expert scale AI pace, lap-to-lap consistency,
the mistake rate (running wide or lifting in a corner) and how hard the AI defends:

| Difficulty | Pace | Consistency (lap form) | Mistake chance per corner | Aggression |
| --- | --- | --- | --- | --- |
| Easy | ×0.85 | 0.014 | 0.90 | 0.10 |
| Normal | ×0.91 | 0.008 | 0.50 | 0.45 |
| Hard | ×0.96 | 0.0045 | 0.24 | 0.75 |
| Expert | ×0.99 | 0.002 | 0.08 | 1.00 |

With **Qualifying lap: on**, a race begins with one timed lap on your own; the AI grid times are
simulated from the circuit's line estimate, the AI pace and skill, and the grid is set fastest
first.

**On track.**
- **Racing line** (`src/systems/RacingLine.ts`): built from the centreline of each circuit by
  relaxing the lateral offset inside the track corridor (out-in-out through the corners), then a
  speed profile: corner speed from lateral grip and curvature, a braking sweep back from each
  corner and an acceleration sweep forward, with a top-speed cap.
- **AI drivers** (`src/systems/AiDriver.ts`): R. Vega, M. Sato, L. Duval, A. Novak and K. Mensah
  drive the other five cars with the real car physics. They steer with pure pursuit along the line,
  plan speed over the braking distance, slow for corners, follow at a speed-scaled gap, pull out to
  pass on straights, cover the inside when chased, keep a car's width when alongside, and recover
  from an off (reverse, drive back, and only as a last resort a counted reset onto the line after
  6 s). No teleporting or extra grip: they use the same `Car` inputs, tyres and weather grip as you.
- **Grid and lights**: 6 cars in a staggered 2-wide grid just after the line, pole furthest ahead;
  without qualifying the AI fills the first five slots in roster order and you start P6. Five red
  lights come on one by one (0.9 s, then 0.75 s apart); when they all go out the race is on (GO
  banner, player lap timer starts).
- **Rules**: live positions from continuous track progress, gaps to the leader and the car ahead,
  lap counter, lap / last / best lap times, a **+1 s penalty** for staying beyond the kerbs + 0.6 m
  for over 0.35 s in one excursion (shown in the HUD, counted at the finish), and DNF for a car
  that is not home 25 s after the player finishes. Car-to-car collisions use the same Rapier bodies
  and colliders as the walls.
- **Weather and time of day** are respected: the garage weather and clock apply to the race, and
  AI speed targets scale with the asphalt grip.
- **HUD and results**: the race panel replaces the lap panel (mode · difficulty, lap, position,
  race time, current / last / best lap, penalties, live standings with gaps), plus the start-light
  pod, GO banner and penalty banner. At the end a results table shows position, driver, car,
  time / gap, best lap, penalties and points, with **Race again** / **Next round** / **Garage**.
  `R` (reset to track) and `T` (cycle circuit) are disabled during a race.
- **Grid and pack behaviour after Phase 9**: rows are 13 m apart, the start holds each car's grid
  lane until it has room to merge, the AI keeps a stopping-distance gap behind a car in its lane,
  caps its closing speed on cars ahead in the next lane, holds a car's width when alongside, brakes
  and steers around a slow / stopped car (even in a bend), and only passes on a straight long
  enough to finish the pass before the next braking zone. Cars are much closer in pace now (solo
  Coast best laps 53.02–54.15 s, 2.1 % spread); the tight Forest first corner is still the roughest
  start (see `docs/CHECKLIST.md`, Phase 9).
- Not in this phase: pit stops, fuel, tyre wear per race, safety car, rolling starts, key rebinding.

## Damage, tyre wear and graphics settings

**Damage and wear** (`src/systems/Damage.ts`, Phase 13). Impacts are classified into 11 body panels
(front bumper, bonnet, front wings L/R, doors L/R, rear quarters L/R, roof, boot, rear bumper) from
the contact point and the hit energy. A hard impact (a sudden drop in speed) adds overall damage (a
wall hit at 82 km/h adds about 8–10 %, one light scrape almost nothing) and permanently pushes the
shell vertices near the contact point in the direction of the hit: the dent grows with impact energy,
adds up over a race and caps at 0.17 m per vertex. Damage also feeds four systems:

| System | From | Effect at 100 % |
| --- | --- | --- |
| Engine | bonnet, front bumper hits | engine power −42 % (bonnet weighs 0.36, bumper 0.22) |
| Steering | front wing or wheel hits | steering pull up to 6.3° (0.11 rad, toward the hit side) and grip −6 % |
| Body | doors, quarters, bumpers, boot, roof, wings | aero drag +50 % |
| Tyres | hard wheel hit (strength ≥ 0.5) | that tyre goes flat: grip ×0.55, rolling resistance ×3.4 |

Overall damage also trims grip by up to 10 % and power by up to 14 % as before; full damage readings
are `gripMul = (1 − 0.1·damage)(1 − 0.06·steer)(1 − 0.14·tyreWear)`, `powerMul = (1 − 0.14·damage)(1 −
0.42·engine)`, `dragMul = 1 + 0.5·body`. Detachable parts (front / rear bumper, bonnet, lights, mirrors,
spoiler) come off when their panel (or the overall damage) passes a threshold, become Rapier rigid
bodies that tumble and settle on the road, and stay in the world: live parts are capped at 6 (Low),
8 (Medium), 12 (High / Ultra), the oldest is dropped above the cap, and parts sleep after 4 s
stationary or 10 s age. Debris particles (glass shards, plastic fragments, spark bursts on hard metal
contact) come from a pooled 160-point pool and follow the preset: Low turns shards / plastic off and
keeps sparks at 30 %, Medium 50 %, High / Ultra 100 %. The windscreen and side glass crack in stages
with a canvas crack overlay that grows, then break at 100 %: the pane disappears, glass shards spawn,
and cockpit rain drops / refraction stop on the broken pane (the rest of the cockpit stays usable).
A damage report under the HUD conditions line lists ENGINE / STEERING / BODY / TYRES / GLASS / PARTS
once anything is damaged, and the pause screen adds a one-line summary (`DMG %`, `ENGINE`, `STEER`,
`DRAG`, `FLAT`, `LOST`). AI opponents take the same visual damage (dents, glass, detachable parts with
capped debris) from live-race collisions, but their performance is never cut and they never break
down; the headless harness and benchmark run without models and skip it. Tyre wear builds with
distance (about 11 % per 5 km) and faster when sliding; at 100 % wear grip is 14 % lower (braking from
100 km/h grows from 34.9 m to 40.4 m). Damage and tyre wear show in the HUD conditions line
(`DMG 12% · TYRE 4%`) once above zero, and reset when you start a new circuit, endless mode or car.

**Graphics presets** in the garage (Low / Medium / High / Ultra), saved with the rest of the garage
state. Each preset changes real renderer state:

| Preset | Pixel ratio | Sun shadows | Shadow map | Shadow frustum | Particles | Visibility | Vignette |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Low | 0.7 | off | — | 80 m | 30 % | ×0.45 | off |
| Medium | 1.0 | on | 1024 | 92 m | 60 % | ×0.75 | off |
| High | up to 1.5 | on | 2048 | 110 m | 100 % | ×1.0 | 0.55 |
| Ultra | up to 2.0 | on | 4096 | 130 m | 100 % | ×1.1 | 0.85 |

Pixel ratio is capped by the screen's device pixel ratio. Measured on the Coast circuit in heavy
rain before Phase 10: Low 125 draw calls / 53,584 triangles (no shadow pass, 480 rain streaks, fog
far 378 m); Medium 141 / 72,356 / 1024 shadow map / 960 streaks / fog far 630 m; High and Ultra
141 / 72,356 with 2048 / 4096 shadow maps, 1600 streaks and fog far 840 / 924 m.

Phase 10 environment features follow the preset:

| Preset | Mirrors | Bloom | Windscreen rain | Ambient life | Sway | Reflections | Puddles |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Low | off | off | off | off | off | off | 35 % |
| Medium | low (192 × 64, every 2nd frame) | off | plain overlay | on | on | on | 70 % |
| High | real (320 × 112, every frame) | 0.55 | refract | on | on | on | 100 % |
| Ultra | real | 0.90 | refract | on | on | on | 100 % |

Measured in the same cockpit / heavy rain Coast scene (default preset High, software test
browser): Low 71 draw calls / 50,248 triangles; Medium 155 / 134,128; High 159 / 133,046; Ultra
159 / 133,046.

## Environment realism (Phase 10)

- **Cockpit mirrors** – rear-view mirror plus two door mirrors, live in the cockpit camera. One
  wide rear camera behind the cabin is cropped onto the three mirrors (rear view = centre of the
  image, door mirrors = left / right thirds), so all three cost one extra pass. Setting: off /
  low / real. Low = 192 × 64 target, 120 m view, every second frame; real = 320 × 112 target,
  260 m view, every frame. The preset caps the setting (Low off, Medium low, High / Ultra real).
- **Road that reacts** – a dark rubbered ribbon grows on the racing line with each completed valid
  lap (saved per circuit and per car class in `velocity.rubber.v1`); pooled skid marks (900
  quads, ring buffer, last the session); puddles that fill during rain and dry out in about a
  minute; tyre spray behind the rear wheels in the wet; snow / slush ribbons on the kerb edges
  when it snows.
- **Windscreen rain** – drops build up on the glass in the cockpit view, a wiper sweeps them
  every 2.4 s and speed blows water off above 70 km/h. Low: off; Medium: plain translucent
  drops; High / Ultra: the view behind the drops is bent by refraction.
- **Living sky** – drifting clouds, weather / time-matched distance haze, procedural light shafts
  around the sun in fog (sky shader only), and a colour grade overlay (warm dusk, blue night, cool
  cloud / rain, pale snow). No per-frame texture uploads.
- **Swaying vegetation** – tree crowns, bushes and new grass tufts sway with the wind in the
  vertex shader and push away from the car when it passes close at speed.
- **Trackside detail** – braking boards (100 / 50) before every corner, distance markers before
  the start line, marshal posts with yellow flags, tyre walls outside tight corners, gravel traps
  that catch the car (own `gravel` surface: grip 0.40, high rolling drag, so running wide costs
  time), two grandstands with a crowd and readable sponsor boards at the start line with invented
  names (NORTHWIND, VECTRA OIL, BLUEFIN AERO, MONTARA, HERON FUEL, SOLIS TYRES). Merged per
  material: 18–22 draw calls per circuit.
- **Ambient life** – birds above every circuit; on Coast four sailing boats, foam rings at the
  water line and distant traffic on the highway side. Switch: ambient life (Low preset: off).
- **Reflections and bloom** – wet tarmac gloss (env-map intensity), car paint clearcoat
  reflection, reflective puddles, and a lightweight bloom (bright pass + two ¼-resolution blurs +
  composite) on High / Ultra. All off on Low.

Cost of each item at the default preset (High, Coast, software test browser; “on → off”):

| Item | Draw calls / triangles | Submit ms (on → off) |
| --- | --- | --- |
| Ambient life | 5 calls / 844 tris (Coast: birds, boats, foam, traffic) | 2.2 → 1.5 (noise) |
| Trackside detail | 12 calls / 888 tris (Coast; 18–22 meshes exist, rest culled) | 2.2 → 1.3 |
| Swaying vegetation | 0 calls, 0 tris (vertex shader) | below noise |
| Snow / slush edges | 2 calls / 3,840 tris | 1.2 → 1.5 (noise) |
| Reflections | 0 calls, 0 tris (material gloss only) | below noise |
| Bloom | 4 calls (+8 tris) + 3 quarter-res blur passes | 1.1 → 1.3 (noise) |
| Rubbered racing line | 1 call / 1,920 tris | 1.2 → 1.4 (noise) |
| Puddles (36 shown) | 1 call / 504 tris | 1.7 → 1.1 (noise) |
| Light shafts + colour grade | 0 calls, 0 tris | below noise |
| Cockpit mirrors (real) | +64 calls / +64,676 tris in the mirror pass + 6 planes | 3.12 → 1.08 (all cockpit items on → off) |
| Cockpit mirrors (low) | half-rate 192 × 64 pass + 6 planes | 1.85 |
| Windscreen refract rain | 1 scene target pass + 1 full-screen composite (+1 call) | +3.9 (High / Ultra only) |
| Windscreen plain rain | +1 call | +1.1 (Medium) |

Submit ms is CPU time to queue a frame in the software test browser and is noisy (±0.3 ms);
draw calls and triangles are exact. Full tables, preset checks and the Phase 10 regression run
are in [docs/CHECKLIST.md](docs/CHECKLIST.md).

Engine voices were re-checked with the offline spectrum probe: all six cars differ in dominant
order (1.5 / 2 / 3 / 4), spectral centroid (717–2,143 Hz) and high-energy share (0.30–0.93). The
Zephyr (quietest, closest to the Hikari) and Hikari got more drive and loudness, the Sovereign
and Aurelia more aggression.

Known rough edges: the three mirrors share one rear image (no independent side views); the Coast
sea is far below the cliff so boats and foam are distant; Coast and the snow Alpine circuit have
no gravel traps; ambient life is off in endless modes; track rubber is one fixed-width ribbon.

## Hot-lap tools (Phase 11)

- **Ghost car** – a translucent cyan ghost of the circuit's best lap drives with you. The best lap's
  position, rotation and front-wheel steer are recorded every physics tick (120 Hz), thinned to
  30 Hz and stored compressed in one file per circuit (`velocity.ghost.<circuit>`): 22 bytes per
  frame (3 × float32 position, 4 × int16 rotation, int16 steer) and a 15 Hz distance / time trace
  of the same lap. A 52.4 s lap is **54.8 KB** (1,573 frames + 787 trace pairs); the file keeps
  only the current circuit best, so it never grows past one lap (about 55–60 KB per circuit). The
  ghost's car (the car that set the lap) costs **6 draw calls / 466 triangles** (body shell + four
  tyre tubes; interior, rims and lights are hidden). It has no physics body and never collides;
  it is hidden during the mirror pass and during the race countdown / results. Setting: **Ghost
  car: Off / Best lap** (default Best lap). When off, nothing is recorded, loaded or drawn.
- **Live delta** – a signed delta in the lap panel (free practice / qualifying) and in the race
  panel (quick race / championship): `+1.23` (red, behind) or `−0.45` (green, ahead), with a
  small `BEST` or `SESSION` tag showing the reference. It is sampled every 12 physics ticks
  (10 Hz) against a distance / time trace: the saved best for the same circuit and car, or the
  session best for that car when nothing is saved yet. The sector splits stay in the lap panel as
  before.
- **Telemetry overlay** – a canvas 2D panel (`#telemetry-canvas`, 320 × 212) drawn on top of the
  HUD, not DOM per value: throttle and brake traces over the last 4 s, tyre slip per wheel (slip
  ratio and slip angle combined, 0–100 %, coloured, grey when the wheel is off the ground),
  lateral and longitudinal g-forces with a g-g circle (2 g range, 0.8 s trail) and pedal
  percentages. Toggle with **V** during a run or **Settings → Accessibility → Telemetry overlay**
  (default off, saved in `velocity.garage.v1`). G-forces are integrated in the car frame in
  `DriveSession.fixedUpdate` only while the overlay is on.

Measured cost (Coast, Low preset, chase camera, free practice, software test browser):

| Item | Off | On | Cost |
| --- | --- | --- | --- |
| Ghost car (main pass) | 128 draw calls / 55,238 tris | 134 draw calls / 55,704 tris | +6 calls, +466 tris |
| Ghost recording (fixedUpdate, 600 ticks) | 0.106 ms / tick | 0.104 ms / tick | below noise |
| Ghost file on disk | no file | 54,818 bytes (52.4 s lap) | one file per circuit |
| Telemetry overlay (canvas 2D, per frame) | 0 ms, 0 draws, canvas hidden | 0.11–0.25 ms (EMA; typical 0.15) | 1 2D canvas, 0 WebGL calls |

The 2D overlay draws in one canvas; the cost is CPU 2D time, not a WebGL draw call. Draw calls and
triangles are exact; millisecond figures are CPU time only in the software renderer.

Which modes get what:

| Mode | Ghost car | Live delta | Telemetry overlay |
| --- | --- | --- | --- |
| Free practice / time-trial style (lap panel) | yes | yes, lap panel | yes |
| Qualifying lap (race panel) | yes | yes, race panel | yes |
| Quick race / championship (race panel) | yes | yes, race panel | yes |
| Endless (Highway, Scenic, Mountain) | no (no lap timer) | no (no lap timer) | yes |

Race panel note: the delta row sits under BEST LAP; sector splits stay in the lap panel (hidden
during a race). Settings save / restore on reload; the regression harness (solo laps, race
spreads, difficulty spread, penalty, qualifying) gives the same numbers as Phase 10.

## First release (Phase 12)

- **Optimization pass** – no look or behaviour change; draw calls and material / geometry counts
  cut by merging static car geometry per material and sharing materials and textures across car
  models, plus small per-frame allocation cleanups in the HUD, minimap and ambient life. On Coast:

  | Scene | Before (draw calls / triangles) | After (draw calls / triangles) |
  | --- | --- | --- |
  | Free practice, Low | 92 / 51,080 | 56 / 51,080 |
  | Free practice, High | 113 / 70,480 | 77 / 70,480 |
  | Race (6 cars), Low | 367 / 65,826 | 147 / 65,826 |
  | Race (6 cars), High | 399 / 86,118 | 179 / 86,118 |

  Race scene: 785 → 358 meshes, 185 → 109 materials, 662 → 343 geometries. Triangles are
  unchanged by design. Full table and notes in [docs/CHECKLIST.md](docs/CHECKLIST.md).
- **Benchmark and Auto quality** – Settings → **Benchmark this device → RUN AUTO QUALITY** runs a
  fixed scene (Coast, clear, 11:00, chase camera, solo, ghost and telemetry off, the selected car
  on the grid driven by the autopilot, two physics steps per rendered frame, 12 warm-up + 150
  measured frames). It reports average and 1% low frame time and picks the preset and resolution
  scale: average ≤ 8.5 ms → Ultra; ≤ 17.5 ms → High; ≤ 62 ms → Medium with scale
  16.7 / avg (clamped 0.5–1); slower → Low with scale √(16.7 / avg) (clamped 0.5–1); scale is
  rounded to 0.05. The new **Resolution scale** slider (50–150 %) multiplies the preset pixel
  ratio. The result and its settings are saved and shown in Settings.
- **PWA** – `public/manifest.webmanifest`, icon set in `public/icons/` (192, 512, 512 maskable,
  180), `public/offline.html`, `public/sw.js`. The service worker precaches the app shell (page,
  manifest, offline screen, icons) and caches every same-origin asset it fetches (the hashed
  bundle includes Three.js and the Rapier WASM module; there are no worker files). Navigations
  are network-first with cached page and offline-screen fallback; all URLs are scope-relative, so
  it works at the site root and under `/Velocity/`. It is registered in production builds only.
- **GitHub Pages** – Vite base is `/Velocity/` for builds (dev stays at `/`).
  `.github/workflows/deploy.yml` builds and deploys on every push to `main` (Node 22, `npm ci`,
  `npm run build`, `configure-pages`, `upload-pages-artifact`, `deploy-pages`). The first run
  built the site and then stopped at "Configure GitHub Pages": GitHub Pages is not enabled for
  the repository yet (Pages API returns 404) and the workflow token cannot create the Pages site.
  Yusuf must click once: **repo → Settings → Pages → Build and deployment → Source: GitHub
  Actions**, then re-run the "Deploy to GitHub Pages" workflow (Actions → the run → Re-run all
  jobs). If Actions are restricted, allow them in Settings → Actions → General.
- **Whole-game review** – scripted browser pass over every menu screen and mode with no errors
  (main menu, circuit select, car select, garage, endless ×3, settings, about, practice, pause /
  options / resume, quick race countdown → racing, championship, all five weather ids, time of
  day, ghost load, all four presets, resolution slider). Screenshots are not possible in the
  test browser, so looks were not checked by eye. See [PLAYING.md](PLAYING.md) for how to run
  and play, controls, and the known rough spots.

## Realistic damage (Phase 13)

- **Deforming panels** – the shell is a separate mesh; at the first dent it is tessellated once
  (492 → 5,829 vertices, about +1,779 triangles per car) and every later hit pushes the vertices
  inside a radius (`0.34 + 0.5 × strength` m) along the hit direction by `min(0.15, 0.03 + 0.17 ×
  strength)` m, capped at 0.17 m total per vertex. Dents are permanent and add up over a race. The
  11 panel values are damage accounting regions, not separate meshes.
- **Detachable parts** – front bumper, rear bumper, bonnet, lights, left / right mirror and spoiler
  are separate meshes with their own Rapier body once detached (`src/systems/Debris.ts`: cuboid
  collider from the mesh bounds, density 45, restitution 0.22, friction 0.85, linear / angular
  damping 0.18 / 0.55, can sleep). A part comes off when its panel passes 0.48–0.68 or overall
  strength passes the part limit (for example front / rear bumper at panel ≥ 0.62); each car can
  shed up to 7 parts, the world keeps 6 / 8 / 12 live bodies (Low / Medium / High / Ultra), the
  oldest is trimmed above the cap and bodies sleep after 4 s below 0.3 rad/s or 10 s age.
- **Shattered glass** – windscreen and both side panes are separate meshes; glass crack 
  (0–1 per pane) grows with front bumper, bonnet, roof and side hits. Crack overlays are lazy
  canvas textures (`drawCrackCanvas`) and only cost a draw call once a crack exists. At 1.0 the pane
  hides, shards spawn and `WindscreenFx.setBroken` stops rain drops, wiper and refraction on it.
- **Cost** (Coast, Sovereign, clear 11:00, chase camera, software test browser; medians):

  | Scene | Clean (calls / tris / submit) | Damaged (calls / tris / submit) |
  | --- | --- | --- |
  | Free practice, Low | 71 / 51,172 / 0.8 ms | 74 / 52,987 / 0.8 ms (shell tessellated, 3 crack overlays) |
  | Race (6 cars), Low | 242 / 70,288 / 3.2 ms | 241 / 72,055 / 2.4 ms (player: 7 parts off, 6 live bodies, windscreen broken) |
  | Race (6 cars), High | 246 / 87,536 / 2.3 ms | 263 / 102,150 / 3.1 ms (player + 3 AI damaged, 11 live parts, 111 particles) |

  Each car costs +13 draw calls / +168 triangles over Phase 12 (7 separate parts + 4 glass panes
  instead of merged glass); a live debris body adds 1 call, a visible crack overlay 1 call per pane,
  and a dented shell about +1,779 triangles. First dent 2.6 ms once per car (tessellation + first
  crack map), later dents 0.5–0.6 ms, debris body update < 0.01 ms per frame for 11–12 bodies, debris
  particle update 0.06 ms per frame with 111 active. A stress test with 30 parts detached on 5 AI
  cars stayed at 12 live bodies (269 calls / 111,078 triangles). No real-GPU frame time (software
  renderer only).
- **Damage changes driving** (Coast, Sovereign, autopilot laps, clean 52.36–52.37 s, top 219.9 km/h):
  engine 100 % (power −42 %) 67.94 s (+29.8 %), top 195.8 km/h; body 100 % (drag +50 %) 52.52 s
  (+0.3 %), top 216.5; flat front-left only 53.67 s (+2.5 %), top 217.5; steering 100 % (6.3° pull)
  51.88 s (the autopilot counter-steers, a human must hold opposite lock); engine + body + steering at
  50 % 52.73 s (+0.7 %), top 208.1; everything full plus flat 81.80 s (+56.2 %), top 189.5 km/h. The
  car stays drivable and finishes; full damage is deliberately harsh.
- **AI and races** – AI cars get the same dented shell, glass cracks and detachable parts in live
  races (`models` on). Their grip / power / drag multipliers are never changed, so a damaged AI car
  never breaks down or stops the race. Measured in a live Forest quick race: one AI car picked up a
  boot hit (2 % damage) from contact and kept racing; the headless race harness skips AI damage
  (`models: false`) and all harness numbers are identical to Phase 12 (see below).
- **Damage report** – `#damage-report` in the HUD (`src/ui/Hud.ts`) lists ENGINE, STEERING, BODY,
  TYRES, GLASS and PARTS when any damage exists; the pause / menu session line adds a summary.
  No repair button (a new circuit, endless mode or car resets the car).
- **Regression harness** – re-run after Phase 13, all identical to Phase 12: solo Coast laps
  Sovereign 54.15 / Vortex 53.71 / Comet 53.71 s; race spreads Coast 5.67 / 5.29 / 4.54, Alpine
  17.23, Desert 35.61 (3 resets) / 6.86 / 21.04, Urban 11.16, Forest 40.72 (7 resets), 0 DNFs, all
  cars finished; difficulty spread 8.6 %; penalty +1 s at 23.4 s; qualifying order ai1, ai2, player,
  ai3, ai4, ai5. Typecheck and production build pass.

## Deep optimization (Phase 14)

- **Profiling mode** – press **F3** while driving for a live profiler overlay (frame time, draw
  calls, triangles, material / shader / texture switches, shadow draws and ms, per-category draws /
  triangles / material switches and top phases). `window.__velocity.profileScene({ circuit, preset,
  cars, frames, warmup })` runs a fixed profiling scene and returns the per-system breakdown;
  `getProfile()` and `getLoadProfile()` expose the last profile and boot / load numbers. Details in
  [docs/CHECKLIST.md](docs/CHECKLIST.md).
- **What was cut (zero look or behaviour change)** – Rapier now loads as a separate 3.08 MB wasm
  file instead of base64 inside the JS bundle; car wheels are drawn with one instanced draw per
  wheel material instead of 24 meshes per car; the garage scene and panel are built on first open
  instead of at boot. Nothing else was touched: same geometry, materials, shadows, physics, AI,
  damage, ghost, mirrors, weather, camera and UI behaviour. Scenery LOD, shadow and mirror
  resolution, far-car AI/physics skipping and material merging were refused because they could
  change the look or the race results.
- **Load, memory and frame cost** – production JS 5,341 kB → 1,313 kB (gzip 1,947 → 332 kB) plus a
  separate 3,082 kB wasm (gzip 1,188 kB); total script + wasm 5.34 → 4.40 MB raw and
  1.95 → 1.52 MB gzip. Boot to menu 450 → 240–269 ms; renderer resources at boot 83 programs / 74
  geometries → 39–41 / 72–79. Draw calls fall by 15–17 % with 2 cars (player car 58 → 37) and 5–8 %
  with 6 cars (Coast High 266 → 245, Forest High 262 → 241). Triangles are unchanged. The JS heap
  number now includes the wasm linear memory (about +34 MB in `usedJSHeapSize`); see the note in
  [docs/CHECKLIST.md](docs/CHECKLIST.md). Frame times on the shared test VM move by ±20–35 %
  between runs.
- **Checks** – solo Coast expert laps identical (Sovereign 54.15 s, 0 resets), Coast 2-lap race
  all 6 cars finish, 0 DNFs, typecheck and production build pass. Benchmark code and thresholds
  are unchanged, so runs stay comparable with Phase 12/13.

## Garage

Press `G` (or select **DRIVE →** in the garage to go back to the circuit). The garage has:

- a rotating studio preview with four camera angles and drag-to-rotate,
- circuit selection (all five circuits) and endless mode selection (three modes, each card shows
  the saved best score),
- car selection with real specs (power, torque, weight, distribution, drivetrain, diff, gearbox,
  top speed, 0–100 km/h, tyres, redline) read from the car config and the physics,
- paint colour and wheel style / colour,
- setup: brake bias, suspension (soft/standard/stiff), tyres (soft/medium/hard), gearbox
  (auto/manual), ABS, TC, ESC, and reset to defaults,
- weather chips, a time-of-day clock slider with Fixed / Slow cycle,
- race mode (Free practice / Single race / Sprint / Championship), AI difficulty (Easy / Normal /
  Hard / Expert), a qualifying-lap toggle and the championship round / points status,
- graphics presets (Low / Medium / High / Ultra) and an audio volume slider with a mute button.

Garage state is saved in `localStorage` under `velocity.garage.v1` (including weather, time of day /
cycle, graphics preset, audio volume and mute).

## Main menu, pause and settings

Since Phase 9 the game boots to a main menu (game logo, styled panels):

- **Quick Race** – starts the selected circuit with the current race mode and settings.
- **Championship** – round, next circuit and a new-season option; opens the championship race.
- **Circuit select** – five circuits with length, corners and saved best lap.
- **Car select** – six cars with mass, power, layout and saved paint.
- **Garage** – the full studio (setup, paint, weather, graphics, audio).
- **Endless** – Highway, Mountain and Scenic with their saved best scores.
- **Settings** – graphics preset, weather, time of day, day / night cycle, master volume, mute,
  stick dead zone, stick sensitivity, keyboard steering smoothing, vibration strength, camera
  stiffness, camera distance, camera shake, speed-based field of view, brake / throttle camera pull,
  circuit minimap, key / button hints, HUD scale, high-contrast HUD, reduce motion, rear-view
  mirrors (off / low / real) and ambient life.
- **About / Credits**.

Every menu works with the keyboard and with a gamepad; the hint line at the bottom switches between
keyboard keys and pad buttons as soon as the active device changes. `Esc` / `Start` in a drive
opens the pause menu: **Resume**, **Restart**, **Options** (the full settings list) and **Quit to
menu**. A short loading overlay (circuit, car, tip) covers the switch into a drive. The race HUD now
has a circuit minimap (cached outline, sector ticks, AI dots and player arrow), a lap / sector panel
with saved sector bests and a last-lap delta, and a GAP row in races; the results and championship
screens have podium badges, a fastest-lap marker and a round-by-round history.

Driving feel: speed-based field of view (58° base, up to +16°), a camera pull on hard braking and
acceleration, shake from kerbs, speed and impacts, and camera stiffness / distance / shake
sliders. All of it can be turned off (pull, dynamic FOV, shake = 0, or reduce motion).

All of these settings live in the same saved garage state (`velocity.garage.v1`) and are restored on
reload. Key rebinding is not implemented.

## What is in the box

```
src/
  engine/       FixedLoop (fixed timestep + interpolation), Input, Surface definitions
  vehicles/     CarConfig (types, setup tables), cars (six car configs), Drivetrain, Car, CarModel
  garage/       GarageStore (state + save), GarageScene (studio), performance (specs from physics)
  tracks/       circuits.ts (five circuit definitions + path builder), centerline.ts (samples,
                curvature, banking), Track.ts (geometry, colliders, terrain, scenery, landmarks),
                endlessModes.ts (endless definitions, palettes, best-run storage, road plan),
                EndlessRoad.ts (chunk streaming, geometry, terrain, scenery, colliders),
                TracksideDetail.ts (braking boards, distance markers, marshal posts, tyre walls,
                gravel traps, grandstands, sponsor boards)
  cameras/      ChaseCamera
  fx/           WeatherFx (rain, snow, splashes), Effects (smoke, dust, marks, sparks),
                Textures (procedural asphalt, contact shadow, cracks), Mirrors (cockpit mirrors),
                PostFx (bloom + rain-refraction composite), WindscreenFx (cockpit rain drops),
                RoadFx (rubber line, puddles, slush, spray), AmbientLife (birds, boats, foam,
                distant traffic)
  systems/      LapTimer (laps, sectors, validity, best lap per circuit),
                EndlessRun (distance, time, top speed, crashes, resets, score, best run),
                Weather (7 weather types, blending, endless random walk), TimeOfDay (sun position,
                clock formatting), Audio + EngineAudio (Web Audio synthesis, per-car engine
                voices), Damage (damage / tyre wear), Graphics (Low / Medium / High / Ultra),
                RacingLine (racing line + speed profile), AiDriver (AI control, traffic,
                recovery), RaceSession (RaceDirector: grid, lights, laps, gaps, penalties,
                results, championship save)
  ui/           Hud, GarageUI, MenuUI (main menu, settings, pause, about), Minimap
  game/         Game (orchestrator), DriveSession (drive scene, themes, weather, time of day,
                headlights, effects, audio, cameras)
  dev/          carTests.ts, trackTests.ts, raceTests.ts + autopilot.ts (headless tests, not in
                the bundle)
docs/
  CHECKLIST.md  Spec status per brief section and test results
  SHOTS.md      Screenshot harness (npm run shots) and what it captures
  shots/        Curated screenshots from the harness
```

## Physics notes

- Fixed step: 120 Hz; rendering interpolates between the last two physics states.
- Chassis: Rapier dynamic rigid body (mass and inertia from the car box).
- Ground handling: the ground normal under the car is probed and smoothed each step, and wheel
  frames and tyre impulses are resolved in the ground tangent plane, so elevation changes and
  banking work. On flat ground the behaviour is identical to Phase 3.
- Suspension: one downward raycast per wheel, spring + separate compression/rebound damping,
  bump stop, anti-roll bar per axle; soft/standard/stiff presets scale springs, dampers and bars.
- Tyres: simplified Pacejka magic formula for slip ratio and slip angle, load-sensitive friction
  coefficient, combined slip clipped to a friction circle, surface grip and rolling resistance;
  compound multiplier from the setup. Surfaces: asphalt (1.0), grass (0.55), sand (0.5), snow
  (0.45), gravel (0.40, high rolling drag), wall (0.6).
- Drivetrain: torque curve, idle, rev limiter, engine braking, 6–8 speed gearbox (auto or manual)
  with shift delay, final drive, LSD or open differential, FWD / RWD / AWD.
- Aero: drag plus speed-dependent front and rear downforce.
- Brakes: four-wheel brake torque with adjustable front bias, per-wheel wheel-spin dynamics,
  ABS, traction control and yaw-rate stability control based on real slip.

See [docs/CHECKLIST.md](docs/CHECKLIST.md) for what is done, partial and not started, and for the
per-car and per-circuit test results.

## Advanced rendering realism (Phase 15)

A look pass on the renderer, built in value order. Everything is inside existing shaders or one
full-screen post pass; no new geometry draw calls except the one composite quad on Medium and up.
Low is unchanged.

**What was added**

- **Physical sky (Rayleigh + Mie)** – the sky shader on Medium and up mixes a Rayleigh
  (blue daylight) and Mie (warm horizon / sun glow) phase model from the real sun direction and
  height, with sunset / blue-hour colours; clouds, stars and haze stay. Low keeps the old flat
  gradient. Shader only, no texture uploads.
- **Crepuscular rays + forward-scattering haze** – a 10-tap radial sun-shaft pass in the
  composite plus sky-side shafts and haze that brightens near the sun. High and Ultra only,
  hidden when the sun is behind the camera or heavily overcast.
- **Colour grading** – an ACES-style filmic tone curve with exposure, contrast, saturation, lift
  and gain inside the composite pass, with five looks: **Auto** (picked from time of day and
  weather: night → Cinematic, dusk → Warm, cloud / rain / snow → Cool, else Neutral), **Neutral**,
  **Warm**, **Cool**, **Cinematic**. Medium and up; Low keeps the old DOM tint overlay.
- **Bloom** – the existing High / Ultra emissive bloom is kept as the bloom stage of the same
  composite pass.
- **Hydraulic erosion + texture splatting** – terrain heights get a baked-once droplet erosion
  pass (up to 9,000 droplets, visual height array only; the physics collider is unchanged) and the
  terrain shader blends rock, gravel, sediment lines and micro-noise by height, slope and eroded
  sediment. Medium and up; Low restores the original smooth heights and plain material.
- **Shared procedural noise** – `src/fx/noise.ts` holds the GLSL (hash, value noise, fBm,
  ridged) and JS (value noise, fBm) used by the sky, terrain erosion, terrain detail and foliage.
- **Subsurface scattering** – cheap wrap lighting after the light loop: backlit foliage (on
  swaying trees) and car paint glow on the sun side. Medium and up.
- **Motion blur** – light camera depth-reprojection blur against the previous frame's
  view-projection, scaled by speed. Off by default in Settings; only runs on High / Ultra.

**New settings** (saved in the garage/settings card, Graphics & World group)

| Setting | Values | Default | Notes |
| --- | --- | --- | --- |
| Colour look | Auto, Neutral, Warm, Cool, Cinematic | Auto | Shader grade on Medium+; ignored (DOM tint kept) on Low |
| Motion blur | On / Off | Off | Only active on High and Ultra |

**Graphics preset contents (new fields)**

| Feature | Low | Medium | High | Ultra |
| --- | --- | --- | --- | --- |
| `rayleigh` physical sky | off | on | on | on |
| `splat` texture splatting + erosion | off | on | on | on |
| `grade` shader colour grade | off | on | on | on |
| `sss` wrap subsurface | 0 | 0.35 | 0.7 | 1.0 |
| `bloom` (existing) | 0 | 0 | 0.55 | 0.9 |
| `godRays` crepuscular rays | 0 | 0 | 0.55 | 0.9 |
| `motionBlur` (cap; needs setting on) | off | off | on | on |

**Measured cost** (profile helper, 30 frames, 11:00 clear, chase camera, test browser / software
renderer; frame ms has ±20–35 % noise)

- Low: draw calls identical to Phase 14 (Coast 2-car 85.7, 6-car 217; Forest 2-car 86.3, 6-car
  216.9), post pass 0 ms, terrain erosion and splatting off. Low did not get slower
  (Coast 2-car 1.38 ms vs 1.23 ms before; within noise).
- Medium and up: +1 draw call (the composite quad; e.g. Coast 2-car 104.7 → 105.7) and the whole
  composite (grade + bloom + rays + blur) costs **0.04–0.12 ms**; triangles within ±0.2 %.
  Coast Medium 2-car 2.43 ms, 6-car 2.48 ms; Forest Medium 2-car 1.57 ms, 6-car 2.36 ms — all
  under the 2.5 ms Medium budget.
- Boot: 252.7 ms (Phase 14: 240–269 ms), drive scene build ~235 ms — erosion adds roughly
  10–20 ms once on scene build; it runs on every preset but was not excluded from Low's boot
  time. Frame cost on Low is unchanged.
- Individual shader items (sky, splat, SSS) are inside the scene draw and their cost is below the
  profiler's noise floor in this browser; they add no draw calls. Planar reflection was skipped.


- Bundle: JS 1,316 kB (gzip 333 kB) → 1,333 kB (gzip 339 kB); wasm and CSS unchanged.

See `docs/CHECKLIST.md` Phase 15 for the full before/after matrix, harness numbers and known
issues (`RELEASE_NOTES.md` has the short player-facing summary).

## Fix stage (Phase 16): wheel steering, AI cars, cockpit view, steering profiles, fonts

### Bug fixes

- **Rear wheels steering**: the per-wheel data and the ghost already steered only the front
  wheels, but the instanced wheels added in Phase 14 baked the wheel geometry from the front-left
  wheel (flipped 180 degrees about Y) and used it for all four instances, so the right-side wheels
  were mirrored (rim faces pointing inward). Fixed: right-side wheel instances (indices 1 and 3)
  now get the opposite flip in their instance matrix so every wheel's outer face points outward.
  `CarModel.update` also now hard-guards the steering angle: only wheel indices 0 and 1 (front)
  can ever receive a steer quaternion; the rear wheels are forced straight and only roll.
- **AI cars not moving**: `CarModel.update` renders every car from an interpolated copy of the
  physics state (`Car.saveSnapshot`), and only the player car called `saveSnapshot`. The AI cars
  moved in physics and in the headless tests (which use no models), but their models stayed frozen
  on the grid in the live game. Fixed: `RaceDirector.step` saves the snapshot of every AI car
  after `world.step()`, so the AI models now follow their physics and their wheels roll/steer.
- **Cockpit view rebuilt**: new eye positions in all six car configs (seat height, 0.15 m below
  the roof, aligned with the driver seat); clear windscreen glass (opacity 0.13 instead of the
  dark 0.62 side glass); a closed cabin interior for all six cars: roof headliner, windscreen header,
  A-pillars, door cards with armrests and sills, rear bulkhead, rear-view mirror, padded dashboard
  with binnacle hood, centre screen, steering column shroud, gauge dials moved in front of the
  dash face (they were buried inside the old dash box), larger steering wheel raised to a natural
  position with 3 spokes and a hub, and seats aligned with the driver eye. All interior pieces
  use the existing interior/seat/accent materials and merge into the existing static meshes.

### Steering profiles (Settings -> Controls)

| Setting | Values | Default |
| --- | --- | --- |
| Steering profile | Auto, Keyboard, Gamepad | Auto |
| Keyboard sensitivity | 50 % .. 150 % | 100 % |
| Keyboard steering smoothing | On / Off | On |
| Gamepad dead zone | 0 .. 0.4 | 0.08 |
| Gamepad sensitivity | 50 % .. 150 % | 100 % |

Numbers:

- **Keyboard**: progressive ramp; holding a key builds from 0 to full lock in **0.32 s** (rate
  3.1 per second), releasing returns to centre in **0.20 s** (rate 5.0 per second). Keyboard
  sensitivity scales both ramp rates (0.5x .. 1.5x). Speed-dependent lock limit: full lock up to
  **12 m/s**, easing linearly to **60 %** of travel at **57 m/s** (205 km/h) and above (the car's
  own steering rack still applies its normal speed reduction on top).
- **Gamepad**: direct, no smoothing. Dead zone **0.08** (8 % of stick travel), then a gentle
  curve **18 % linear + 82 % cubic**, then gamepad sensitivity scales stick travel (0.5x .. 1.5x).
  At 50 % stick the steering output is about 0.16; at 80 % about 0.53; full lock only at 100 %
  stick.
- **Auto** switches to the gamepad as soon as the stick leaves the dead zone and back to the
  keyboard when a steering key is held, so the active profile follows the device in use.

### Fonts

- System sans stack: `"Segoe UI", "Segoe UI Variable Text", system-ui, -apple-system, "Helvetica Neue", Arial, "Noto Sans", "Liberation Sans", sans-serif` (no network fonts; offline play unchanged). Timers, speeds and the old monospace readouts use the same clean sans with `font-variant-numeric: tabular-nums` on the body, so digits stay aligned.
- All font sizes in `src/style.css` raised: +1 px for sizes up to 12 px, +1.5 px for 12.5–14 px,
  and about +8 % for larger headings; telemetry overlay canvas text +1 px.

### Checks (browser, live dev build)

- **AI race models, Coast**: started a Quick Race on Coast, stepped the live race path with car
  models on: all 5 AI cars moved off the grid (602–700 m of progress after 20 s of race time),
  model snapshot matched physics position (0.000 m difference), and their wheels now turn.
  Same check on **Forest**: all 5 AI cars moved (up to 195 m after ~11.6 s), snapshot match 0.000 m.
- **Wheels**: forced a 0.4 rad steer into the wheel snapshots of the player and all 5 AI models:
  front wheels (indices 0, 1) yaw 0.4, rear wheels (indices 2, 3) 0.000 on every car; ghost car
  (`placeGhost` with 0.35 rad) steers the front pair only; instanced wheel matrices show the same
  front-only yaw plus the right-side flip correction. Steering wheel in the model turns with the
  car steering angle (-1.56 rad at 0.3 rad road-wheel angle).
- **Cockpit**: camera sits at the configured eye for all six cars, inside the cabin (0.15 m below
  the roof line), windscreen clear, dials in front of the dash, pixel readback non-black in the
  centre, top and lower areas at Low preset. Visual polish was not reviewed by eye (no screenshot
  tool in this test browser).
- **Steering**: keyboard ramp measured 0 -> full lock in ~0.32 s and back to 0 in ~0.20 s on the
  input layer; gamepad curve measured 0.2 stick -> 0.025, 0.3 -> 0.054, 0.5 -> 0.16, 0.8 -> 0.53,
  0.95 -> 0.86, 1.0 -> 1.0; dead zone zero output at 0.05/0.08; sensitivity 1.4 on 0.5 stick
  gives 0.33; Auto picks gamepad on stick input; settings save and reach `input.config`.
- **Layout**: Settings screen at 1280x720 and at the test window: all 30 rows render, the four new
  controls are present, no horizontal overflow, no wrapped row labels; drive HUD with telemetry
  overlay on has no element outside the viewport.
- **Regression harness**: identical to Phase 12–15. Solo Coast expert seed 777 Sovereign 54.15 s
  (laps 54.15 / 54.43, 0 resets); penalty test 1 penalty +1 s at 23.4 s; qualifying order
  ai1, ai2, player, ai3, ai4, ai5; difficulty spread easy 58.817, normal 55.450, hard 54.042,
  expert 54.150 (8.6 %); 2-lap Coast race all 6 finish, 0 DNF, winner R. VEGA, player P5.
- `npx tsc --noEmit` and `npm run build` pass.


## Car models and civilian traffic (Phase 17)

- **Player cars**: all six bodies are now smooth lofted parametric shells (side profile × rounded
  cross-sections, tapered greenhouse, wheel-arch flare, shoulder line, rounded nose and tail)
  instead of extruded slabs. Wheels get tapered spokes; paints, glass tint, trim, chrome, discs,
  calipers, lights, wings, exhausts and damage dents are unchanged. Each car keeps its name and
  role: Aurelia V10 (mid-engine V10 supercar, Lamborghini Huracán / Ferrari 488 type), Kestrel R
  (rear-engine flat-six coupe, Porsche 911 type), Hikari RS (AWD turbo saloon, Mitsubishi
  Lancer Evolution / Subaru WRX type), Vanguard V8 (American muscle coupe, Ford Mustang /
  Dodge Challenger type), Zephyr S (light front-drive track car, Mazda MX-5 / Honda S660 type),
  Sovereign GT (front-engine GT, Aston Martin DB11 / BMW 8 Series type).
- **Civilian vehicles**: family hatchback, saloon, van, small lorry and bus built from the same
  loft system at low detail, one instanced mesh per kind, vertex-coloured with a few dull paint
  variations. They appear parked outside the barrier around every circuit (paddock/verge car
  parks) and the existing Coast highway traffic now uses the hatchback. Low shows 6 parked
  vehicles (4 hatchbacks, 1 saloon, 1 van); Medium/High/Ultra show 16 (6 hatchbacks, 4 saloons,
  3 vans, 2 lorries, 1 bus) plus the Coast highway traffic. They have no physics bodies and
  never sit on the racing surface.
- **Measured cost** (6-car race, dev build, software WebGL in VM; before → after):
  Coast Low 217 → 250 calls, 72,163 → 108,298 tris, 2.46 → 4.81 ms;
  Coast Medium 241 → 280, 92,613 → 152,638, 2.48 → 10.31 ms (noisy);
  Coast High 245 → 283, 92,728 → 152,644, 2.87 → 9.46 ms;
  Coast Ultra 245 → 283, 92,717 → 152,644, 3.28 → 9.61 ms;
  Forest Low 216.9 → 252.3, 94,950 → 131,603, 2.14 → 5.17 ms;
  Forest Medium 237.9 → 278.3, 141,038 → 197,003, 2.36 → 5.87 ms;
  Forest High 241.3 → 281.3, 141,118 → 197,009, 3.50 → 5.88 ms;
  Forest Ultra 281.3 calls, 197,009 tris, 6.25 ms (Phase 14 3.74 ms). Frame time is noisy on this
  software renderer; calls and triangles are the stable comparison.
- **Not regressed**: regression harness identical (solo 54.15 s, penalty +1 s at 23.4 s, grid
  ai1/ai2/player/ai3/ai4/ai5, spread 8.6 %, 6 finishers, winner R. VEGA, player P5). Damage and
  cockpit eye positions work with the new shells. `tsc --noEmit` and `npm run build` pass; JS
  bundle 1,319.85 kB (gzip 335.77 kB).
- **Rough / skipped**: no screenshot tool, so the new bodies were not reviewed by eye (checked by
  geometry counts, bounding boxes and render readback). Civilian fleet is static (no moving
  traffic added to Circuit/Endless; Endless has no ambient traffic system). Civilian glass is a
  single dark band per vehicle and wheels are simple cylinders, since they are background props.


## Cost recovery and re-tuned proportions (Phase 17b)

- **Cost**: shell reduced 44x20 -> 20x14 stations/points (644 tris, was 1,880); wheel segments
  halved; civilians use a 10x10 loft (~424 tris) and all parked vehicles merge into one
  vertex-coloured mesh per scene. New 6-car race numbers (calls / triangles):
  Coast Low 246.2 / 85,114 (Phase 16: 217 / 72,163; Phase 17: 250.2 / 108,298);
  Coast Medium 276.1 / 114,206 (241 / 92,613; 280.1 / 152,638);
  Coast High 279.1 / 114,212 (245 / 92,728; 283.1 / 152,644);
  Coast Ultra 279.1 / 114,212 (245 / 92,717; 283.1 / 152,644);
  Forest Low 248.3 / 108,419 (216.9 / 94,950; 252.3 / 131,603);
  Forest Medium 274.3 / 160,707 (237.9 / 141,038; 278.3 / 197,003);
  Forest High 277.3 / 160,713 (241.3 / 141,118; 281.3 / 197,009);
  Forest Ultra 277.3 / 160,713 (Phase 14 245.9 calls; 281.3 / 197,009). Medium/High are within
  +15 % calls and +25 % triangles of Phase 16; Low is +14 % calls / +18 % triangles on Coast
  and +14.5 % / +14.2 % on Forest. Frame ms on this VM's software renderer stays noisy and did
  not reliably drop to Phase 16; check on real hardware.
- **Proportions** (visual; physics unchanged): Aurelia 4.52 x 2.00 x 1.16 m, low mid-engine
  wedge; Kestrel 4.42 x 1.86 x 1.30 m, short round tail; Hikari 4.52 x 1.86 x 1.44 m, three-box
  saloon; Vanguard 4.86 x 1.96 x 1.35 m, long bonnet and short cabin; Zephyr 3.66 x 1.68 x 1.15
  m, tiny and narrow; Sovereign 4.74 x 1.94 x 1.26 m, long nose and cabin set back. Wheelbase,
  track, wheel diameter, centre of gravity and the collider size stay on Phase 16 values, so the
  harness is identical (solo 54.15 s, penalty +1 s at 23.4 s, grid ai1/ai2/player/ai3/ai4/ai5,
  spread 8.6 %, 6 finishers, winner R. VEGA, player P5). Full dimension and cost tables are in
  `docs/CHECKLIST.md`.
- **Skipped / rough**: no screenshot tool, so the new proportions were checked by bounds,
  arch/eye geometry and readback, not by eye. Physics wheelbase/track are unchanged; visual
  wheelbase therefore matches the old physical wheel placement. Moving civilian traffic is still
  Coast-only. Frame cost on a real GPU has not been measured.

### Rough / skipped

- No screenshot tool in this test browser: the rebuilt cockpit, wheel flip and font look were
  checked by counters, transforms and pixel readback, not by eye. Cockpit interior is simple boxes
  (no curved surfaces, no real gauges on the centre screen, rear-view mirror is cosmetic).
- Keyboard high-speed lock limit is tuned by numbers, not by a human driving test.
- The AI snapshot fix also means AI wheel spin/steer animation now runs for all opponents
  (small per-frame cost, no new draw calls).

57. Phase 16: AI cars now save a render snapshot every physics step; this adds four snapshot
    writes per AI car per 120 Hz step (negligible), and the AI models now animate.
58. Phase 16: cockpit eye heights are derived from the cabin roofline with 0.15 m headroom; if a
    car profile changes, recompute `body.cockpit.eye`. Cockpit interior geometry is still merged
    into the existing interior mesh, so draw calls do not increase.
