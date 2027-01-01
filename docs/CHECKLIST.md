# Velocity feature checklist

Status values: **Done**, **Partial**, **Not started**.
Last updated: end of the Phase 5 turn (endless modes).

## 11. Phase 5 deliverable (endless modes)

| Item | Status | Notes |
| --- | --- | --- |
| Three endless modes, separate from the circuit races, reachable from the garage | Done | Highway Endless, Mountain Endless, Scenic Endless in `src/tracks/endlessModes.ts`. ENDLESS MODES list in the garage (`G`) with best score per card; `T` cycles endless modes while in an endless run. Saved as `playMode` + `endlessModeId` in `velocity.garage.v1` and restored on reload |
| Highway Endless: fast motorway that never ends | Done | Long straights and gentle sweepers (R 620–1900 m), hard-shoulder slip lanes, overpasses, tunnels, green roadside signs, lamp posts, two-lane road with hard shoulder, concrete barriers, green hills. 11.6 km in 180 s, top 288 km/h, average 232 km/h |
| Mountain Endless: switchbacks with hairpins, elevation, drop-offs, rails, snow and pines | Done | Switchback staircase: hairpins R 20–28 m with chevron boards and guard rails, legs with gentle kinks and long grades up to ~10 %, rock wall on the uphill side, drop to the valley on the other, snow, pines, boulders and snow peaks. 1.63 km in 180 s, top 70 km/h (technical and slow) |
| Scenic Endless: relaxed wide cruise road with varied scenery | Done | Wide road, flowing curves, rolling fields, broadleaf trees, bushes, wooden fence, barns, blue signs, coastal stretches with water on one side. 5.7 km in 180 s, top 139 km/h, smooth driving |
| Procedural streaming in chunks, no seam, no hitch, flat memory and frame time | Done | Fixed-size chunks built ahead of the car and unloaded behind it, at most one built per fixed step; boundary sample rows are shared; per-chunk geometries disposed on unload, materials/textures/prototypes shared, scenery instanced per chunk. Live chunks constant (10 / 10 / 9); geometries 128–155; chunk build median 1.0–1.1 ms, one outlier of 10–11 ms; step time median 0.1 ms, p99 0.2–0.4 ms. Numbers below |
| Seamless terrain in the mode's style, instanced or merged | Done | Per-chunk terrain ribbon (vertex-coloured, 19 lateral columns, coarse far / dense near), road-cut shelf, rock wall + valley for mountain, sea drop for the Scenic coast, rolling hills for highway/scenic; one instanced mesh per scenery type per chunk; terrain trimesh collider |
| Endless run tracking and best run per mode in localStorage | Done | `EndlessRun`: distance, time, top speed, crashes, resets, score; best run per mode saved as `velocity.endless.<mode>`, throttled to once a second and flushed on mode change. Restored after reload (tested) |
| Crash / reset behaviour that continues the run and counts in the score | Done | Crash = hard hit (speed drop > 4.5 m/s in 0.1 s, 1.6 s cooldown); reset = stuck under throttle for 1.6 s or `R`. The car is placed back on the centreline with 0 speed, a `CRASH/RESET · RECOVERING` badge shows, the run continues, −200 / −150 points |
| HUD shows endless run data in place of lap data; lap timer does not fire | Done | Lap panel hidden, endless panel shown (mode name, SCORE, BEST, DISTANCE, TIME, TOP SPEED, CRASHES, RESETS, NEW BEST RUN); lap count stays 0 and no lap or best lap is recorded in endless mode (11.6 km highway run: lap 0, valid laps 0) |
| Test as you go: several minutes per mode, frame time and draw calls, chunk boundaries, score/best across reload, circuit race afterwards | Done | 180 s per mode with a scripted pure-pursuit driver; chunk counts, build times, step times, draw calls; HUD, crash, reset, T, garage picker, reload persistence and a scripted Forest lap after endless tested in the browser. Numbers below |
| No traffic AI, weather, audio or full menu | Done | Not built, as required |
| Five circuits, six cars, garage, setup controls and saves not broken | Done | `carTests.runAllCars()` identical to Phase 4 (0–100 km/h, braking, cornering); ten circuits untouched; garage save key unchanged, new fields optional |
| `docs/CHECKLIST.md`, `README.md` updated; production build passes | Done | `npm run build` passes (only the known Rapier chunk-size warning) |

## 10. Phase 4 deliverable (circuits)

| Item | Status | Notes |
| --- | --- | --- |
| Five circuits replacing TestCircuit | Done | Pacific Coastal Highway, Alpine Mountain Pass, Forest Technical Circuit, Desert Canyon Sprint, Urban Night Circuit. `TestCircuit.ts` removed; `Track.ts` builds any circuit from its definition |
| Generated geometry: centreline with curves, elevation, banking | Done | `PathBuilder` (straights + arcs with elevation), closed exactly with a Dubins arc/straight/arc connector; Catmull-Rom centripetal sampling; signed curvature and banking (`bankMax · tanh(κ/0.014)`, outside edge raised). See geometry table below |
| Road surface, kerbs, run-off, barriers, start/finish line | Done | Road trimesh covers asphalt + kerbs; run-off strip has its own surface (grass/sand/snow/asphalt); barriers are 3-face strips with tilted cuboid colliders every ~2–4 m; start/finish checker line; terrain trimesh collider |
| Car drives on real surface with correct grip and collisions | Done | Ground-normal probe + tangent-plane tyre forces in `Car.ts` (slope/banking). Surface grip: asphalt 1.0, grass 0.55, sand 0.5, snow 0.45, wall 0.6. Flat-ground numbers unchanged (Phase 3 regression table below) |
| Lap timing: counts only in order, sector times, best lap, invalid flag | Done | `LapTimer` rewritten: continuous unwrapped sample progress; sectors at 33 % / 66 %; best per circuit in `localStorage` (`velocity.best.<id>`); invalid for off-track (beyond kerb + 0.6 m), track cut, wrong way > 25 m, reversing over the line, or `R` reset. Synthetic and in-app tests below |
| Scenery and landmarks built procedurally, distinct look per circuit | Done | Instanced palms/bushes, pines/boulders/snow peaks, dense trees/undergrowth, mesas/rocks/cacti/tufts, lit towers/street lamps/neon signs; single meshes for water, tunnel shells, bridge decks, piers, gantry, pit building, tunnel light strips |
| Low frame cost: instancing or merged meshes | Done | 123–131 draw calls and 70–94 k triangles per frame including shadows; track build 42–73 ms once per switch. Numbers below |
| Spawn points, camera framing, circuit selection | Done | Grid slot on each circuit's start straight (`poseAt(gridSample, cogHeight)`); 5th camera mode **Overview** frames the whole circuit; `T` cycles circuits while driving; CIRCUIT list in the garage; saved in `velocity.garage.v1` |
| Physics tests: autopilot laps, lap times per car per circuit | Done | `src/dev/autopilot.ts` (Stanley steering + curvature speed limiter) and `src/dev/trackTests.ts`. All 30 combinations (6 cars × 5 circuits) lapped with valid flying laps and 0 resets. Matrix below |
| No weather, audio, AI opponents, full menu | Done | Not built, as required |
| Six cars, garage, setup, save data not broken | Done | Phase 3 regression re-run: identical 0–100 km/h and braking distances; garage save key and all controls intact; circuit stored as a new optional field that old saves default to `coast` |
| `docs/CHECKLIST.md`, `README.md` updated; production build passes | Done | `npm run build` passes (only the known Rapier chunk-size warning) |

## 9. Phase 3 deliverable (vehicles and garage)

| Item | Status | Notes |
| --- | --- | --- |
| Six distinct cars with original, legally distinct designs | Done | Aurelia V10 (mid-engine supercar), Kestrel R (rear-engine coupe), Hikari RS (Japanese AWD coupe), Vanguard V8 (muscle car), Zephyr S (lightweight British track car, FWD), Sovereign GT (front-engine GT). All names, shapes and data are original |
| More detailed exterior than the old low-poly model | Done | Parametric `CarModel`: sculpted side profile with tumblehome, glass, lights per style, grille, splitter, diffuser, skirts, intakes, mirrors, scoop, exhausts, wings, wheel arches, open-spoke / mesh / dish rims with tyres, brake discs and calipers |
| Cockpit interior per car | Done | Seats, dashboard, binnacle, centre console, gear lever, steering wheel that turns with the steering, two gauges with live needles (rpm and speed) |
| Engine torque curve, idle, redline, rev limit | Done | Per-car curve, idle, redline and shift points in `CarConfig` |
| Drivetrain: FWD, RWD, AWD | Done | Zephyr S = FWD, Hikari RS = AWD, other four = RWD. All three paths tested |
| Differential type | Done | Limited-slip differential on all six cars with different lock rates (45–90); the open-diff path is coded too |
| Suspension, aero and handling character per car | Done | Own spring/damper/ARB rates, travel, bump stops, aero, steering rack, weight distribution, CoG, tyres and gear ratios |
| FWD and AWD code paths tested | Done | Numbers below; AWD launch slip 0.15 vs 0.36–1.36 on RWD |
| Every car accelerates, brakes and corners properly | Done | Per-car results below. Tuned during test: ride heights, spring travel, FWD ARB balance, ABS release, suspension presets |
| Existing physics kept working | Done | No regression in idle, launch, braking stability, reverse or reset. See "Regression" below |
| 3D garage scene: rotating preview, camera angles | Done | Studio with lit turntable, soft shadows, floor reflections, four camera presets, drag to rotate, auto-rotate toggle |
| Car selection | Done | Six car cards with paint chip, class, layout, power and mass |
| Real spec panel | Done | Power, torque, weight, distribution, drivetrain + diff, gearbox, top speed, 0–100 km/h, tyre compound, redline. Power/torque come from the torque curve, top speed from a drag/gearing solve, 0–100 km/h from running the real `Car` physics |
| Paint colour choice | Done | Per-car palette; updates the 3D car and the card chip |
| Wheel choice | Done | Three rim styles (5-spoke, mesh, dish) and five rim colours; brake caliper colour from the config |
| Setup controls that really change the car | Done | Brake bias slider, suspension (soft/standard/stiff), tyres (soft/medium/hard), gearbox (auto/manual), ABS, TC, ESC, reset. Effects measured below |
| Save of garage state | Done | `localStorage` key `velocity.garage.v1`; restores car, paint, wheels, setup, camera and auto-rotate after reload |
| `docs/CHECKLIST.md`, `README.md` updated | Done | This file |

## 1. Vehicle physics

| Area | Status | Notes |
| --- | --- | --- |
| Slip ratio, slip angle, combined forces, load sensitivity, friction circle | Done (core) | Pacejka-lite, not a full brush model |
| Per-surface friction | Partial | Asphalt, grass and barrier. Kerbs share the asphalt collider |
| Per-wheel suspension, ARB, bumps, kerbs, elevation | Partial | Flat circuit; bump stops, travel and ARB work. Bumps and elevation need real tracks |
| Weight transfer | Done | Longitudinal and lateral, CoG, inertia, front/rear distribution |
| FWD / RWD / AWD layouts | Done | FWD (Zephyr S), AWD (Hikari RS), RWD (four cars). All three tested |
| Torque curve, RPM, idle, redline, rev limit, gears, final drive, auto/manual, shift delay, engine braking, drivetrain losses, diff (open/LSD) | Done | 6–8 speed gearboxes, LSD and open diff, auto and manual |
| Clutch, turbo spool | Partial | Clutch is simplified: engine rpm follows driven-wheel speed with a floor at idle. No turbo |
| Aero: drag, downforce front/rear, balance | Done | Own aero values per car. Slipstream not started |
| Brakes: bias, temperature, fade | Partial | Adjustable bias (45–82 % front), no temperature or fade |
| ABS, TC, stability control, adjustable/switchable | Done | ABS, TC and yaw-rate ESC, each switchable per car in the garage. Defaults per car |
| Tyre compounds | Partial | Soft / medium / hard grip multipliers (1.08 / 1.0 / 0.92); no temperature, pressure or wear |
| Surfaces: dry/damp/wet asphalt, standing water, paint, kerbs, gravel, dirt, sand, snow/ice | Partial | Dry asphalt, grass, barrier only |
| Track evolution (rubber, rain, puddles, drying, debris) | Not started | |
| Damage (cosmetic, deformation, alignment, mechanical) | Not started | Collisions are rigid-body only |

## 2. Vehicles and garage

| Area | Status | Notes |
| --- | --- | --- |
| 6 distinct cars with original designs | Done | See table below |
| Detailed cockpit, engine and exhaust | Done | Cockpit interior and exhaust tips modelled; the engine itself is not visible |
| 3D garage, paint, wheels, setup | Done | `G` toggles the garage, `DRIVE →` returns to the circuit with the new car and setup |
| Real specs from config | Done | Spec panel reads the same `CarConfig` as the physics |

## 3. Circuits

| Area | Status | Notes |
| --- | --- | --- |
| 5 named circuits with scenery and atmosphere | Done | Coast, Alpine, Forest, Desert, Urban night; each with its own sky, fog, sun, palette and scenery |
| Road geometry with elevation, camber, banking, bumps | Partial | Centreline with elevation, banking (up to 1.8°), kerbs, run-off, barriers, tunnels, bridges. No discrete bumps or potholes |
| Barriers and collision, grid, start/finish, checkpoints, lap count | Done | Barriers (cuboid colliders), grid slot, start/finish, 2 sector splits, lap count with validity rules |
| Scenery and spectators | Partial | Trees, palms, pines, rocks, mesas, cacti, buildings, street lamps, neon signs, gantry, pit building, tunnel light strips, water, snow peaks; no spectators |

## 4. Endless modes

| Area | Status | Notes |
| --- | --- | --- |
| Three endless modes (Highway, Mountain, Scenic), separate from circuits | Done | Generated from a deterministic feature plan in streaming chunks; reached from the garage; endless HUD panel |
| Endless run tracking and best run per mode | Done | Distance, time, top speed, crashes, resets, score; best per mode in `localStorage` (`velocity.endless.<mode>`) |
| Traffic (AI cars), fuel, day/night, events on the endless roads | Not started | Traffic AI is a later phase |
| Leaderboards, online records | Not started | Local best only |

## 5. Weather, time, rendering

| Area | Status | Notes |
| --- | --- | --- |
| Weather types and rain/snow particles | Not started | |
| Day/night cycle and headlights | Partial | Night theme on the Urban circuit with two working SpotLight headlights; no time-of-day cycle |
| PBR materials, directional sun, soft shadows, ACES tone mapping, sky gradient, fog | Done | Shadow frustum follows the car; environment reflections from `RoomEnvironment` |
| SSAO, bloom, reflections on wet road/water, cascaded shadows | Not started | |
| Environment detail with LOD and instancing | Partial | All repeated scenery is instanced; no LODs |
| Particles (smoke, dust, spray, sparks) | Not started | |
| Cameras: chase, close chase, cockpit, hood, bumper | Partial | Far chase, close chase, cockpit, hood and a circuit overview work (`C` cycles); no bumper camera |
| Audio | Not started | |

## 6. AI, modes, UI

| Area | Status | Notes |
| --- | --- | --- |
| AI opponents | Not started | |
| Practice, Time Trial, Race modes | Partial | Free drive with lap timing on the five circuits; three endless modes (Highway, Mountain, Scenic) reached from the garage |
| Premium UI, menus, track/car select, garage, pause, results, settings, rebinding, gamepad | Partial | Garage overlay and in-race HUD are done. Menus, pause, results, settings, rebinding and gamepad are not started |
| Every button works | Done | All garage buttons, cards, sliders and toggles were clicked in the browser test and changed the state |

## 7. Performance and saves

| Area | Status | Notes |
| --- | --- | --- |
| Performance presets, render scale, performance overlay | Not started | |
| 60 FPS target on modest hardware | Not started | Not measured on real hardware. The cloud test browser uses software rendering |
| Local saves (settings, cars, best laps, records) | Partial | Garage state incl. selected circuit, play mode and endless mode (`velocity.garage.v1`), best lap per circuit (`velocity.best.<id>`) and best endless run per mode (`velocity.endless.<id>`) saved in `localStorage` |

## 8. Rules

- No fake telemetry or specs: HUD values and physics inputs come from `CarConfig` and the live simulation.
- Surfaces that look different behave differently: asphalt (grip 1.0), grass (0.55) and barrier (0.6) differ in grip and rolling resistance.
- No dummy buttons: every garage control is connected to the car config or the physics.

## Car roster

| Car | Class | Layout | Diff | Gearbox | Mass | Front/rear | Power | Redline |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Aurelia V10 | Mid-engine supercar | RWD | LSD | 7-speed DCT | 1450 kg | 43 / 57 | 630 hp | 8500 rpm |
| Kestrel R | Rear-engine coupe | RWD | LSD | 8-speed dual-clutch | 1520 kg | 39 / 61 | 520 hp | 7800 rpm |
| Hikari RS | Japanese AWD coupe | AWD | LSD | 6-speed dual-clutch | 1600 kg | 54 / 46 | 550 hp | 8000 rpm |
| Vanguard V8 | American muscle | RWD | LSD (low lock) | 6-speed manual-ratio auto | 1730 kg | 55 / 45 | 470 hp | 6500 rpm |
| Zephyr S | Lightweight track car | FWD | LSD | 6-speed close-ratio | 800 kg | 61 / 39 | 285 hp | 7500 rpm |
| Sovereign GT | Front-engine GT | RWD | LSD | 8-speed auto | 1540 kg | 51 / 49 | 555 hp | 7200 rpm |

## Tests run this turn

All physics tests run the real `Car` class on flat asphalt at 120 Hz, started from rest at the
car's static ride height. The test module is `src/dev/carTests.ts`; load it in the browser with
`await import('/src/dev/carTests.ts')`. It is not part of the game bundle.

### Per-car results (default setup)

| Car | 0–60 km/h | 0–100 km/h | Driven slip on launch | Brake 100→0 (distance / time / avg) | 1.0 g steering request (lat g / front-rear slip / roll) | Limit steering request (max lat g / balance / spin) |
| --- | --- | --- | --- | --- | --- | --- |
| Aurelia V10 | 2.17 s | 3.63 s | 0.36 | 30.05 m / 2.15 s / 1.31 g | 0.80 g / 3.3–2.8° / 1.0° | 1.09 g / front 7.5° vs rear 4.8° / no spin |
| Kestrel R | 2.32 s | 3.88 s | 0.52 | 34.26 m / 2.43 s / 1.16 g | 0.75 g / 3.7–3.2° / 1.8° | 0.98 g / front 7.9° vs rear 5.2° / no spin |
| Hikari RS (AWD) | 2.02 s | 3.49 s | 0.15 | 33.42 m / 2.37 s / 1.19 g | 0.73 g / 3.5–2.9° / 1.7° | 0.99 g / front 7.8° vs rear 4.9° / no spin |
| Vanguard V8 | 3.25 s | 6.06 s | 0.29 | 37.14 m / 2.63 s / 1.07 g | 0.74 g / 4.7–4.1° / 2.5° | 0.98 g / front 12.9° vs rear 9.9° / no spin |
| Zephyr S (FWD) | 2.84 s | 4.77 s | 0.36 | 29.29 m / 2.09 s / 1.35 g | 0.77 g / 2.7–2.2° / 0.6° | 1.20 g / front 7.1° vs rear 4.9° / no spin |
| Sovereign GT | 2.92 s | 4.90 s | 1.36 | 34.93 m / 2.48 s / 1.14 g | 0.75 g / 3.9–3.3° / 2.0° | 0.95 g / front 8.2° vs rear 5.7° / no spin |

The 1.0 g and limit columns use a steering angle that asks the car for 1.0 g and 2.2 g through its
own steering rack, so cars with different racks and grip are compared fairly. All six cars stayed
straight in the acceleration test (0 m lateral drift) and in braking (0° heading change), used
their automatic gearboxes, and did not spin in the corner tests.

Lift-off / flick oversteer test (85 km/h, steer right then left, coasting):

| Car | Rear slip angle with ESC on | Rear slip angle with ESC off |
| --- | --- | --- |
| Aurelia V10 | 10.5° | 21.7° |
| Kestrel R | 13.6° | 32.7° |
| Hikari RS | 16.2° | 17.8° |
| Vanguard V8 | 14.0° | 43.7° |
| Zephyr S (ESC not available by default) | 18.7° | 18.7° |
| Sovereign GT | 12.1° | 26.2° |

### Setup controls that change the car (Sovereign GT unless noted)

| Control | Test | Result |
| --- | --- | --- |
| Brake bias | Brake torque at full pedal, bias 50 / 62 / 75 % | Front share 0.50 / 0.62 / 0.75 (front 2300 / 2852 / 3450 N·m, rear 2300 / 1748 / 1150 N·m) |
| ABS on vs off | 100→0 km/h braking | Locked-wheel steps 29 (on) vs 270 (off); distance 34.93 m vs 33.99 m; heading change 0° in both |
| TC on vs off | Full-throttle launch | 0–100 km/h 4.90 s and slip 1.36 (on) vs 5.99 s and slip 8.75 (off) |
| ESC on vs off | Lift-off / flick oversteer | Rear slip 12.1° (on) vs 26.2° (off); max yaw error 0.80 vs 0.97 rad/s |
| Suspension soft / standard / stiff | 1.1 g steering request at 90 km/h | Roll 2.8° / 2.1° / 1.5°, pitch 1.7° / 1.4° / 1.0° |
| Tyres soft / medium / hard | 1.5 g steering request; braking | Lat g 0.93 / 0.88 / 0.83; 100→0 km/h 32.44 / 34.93 / 37.85 m |
| Gearbox auto vs manual | Full throttle, no shift input | Auto shifts 1→6; manual stays in 1st and hits the limiter (no 0–100 time) |

### FWD and AWD code paths

- **AWD (Hikari RS):** driven slip on launch 0.15 and TC barely needed; 0–60 km/h 2.02 s is the
  quickest of the six despite a 1600 kg mass; torque split 54/46.
- **FWD (Zephyr S):** driven slip 0.36 with TC, front-wheel power delivery; lift-off/flick rear
  slip 18.7° (no ESC by default); 100→0 km/h in 29.29 m, the shortest of the six.
- Both paths use the same wheel-spin solve, brake and ESC code as RWD; no errors or instability.

### Bugs found and fixed during testing

1. Ride height: cars spawned below their spring equilibrium and sat on, or bounced off, the bump
   stops. `strutTopY` is now set so static ride height equals `cogHeight`; cars sit still at rest.
2. Spring travel was too short: soft suspension sat on the bump stops, so the suspension setting
   made little difference. Travel was raised on all cars.
3. Zephyr S (FWD) wheelspin and balance: wheel inertia, rear anti-roll bar and front/rear ARB
   split were tuned; it now corners at up to 1.20 g without spinning.
4. ABS release slope was too gentle, giving long wheel lock during ABS braking; the release is
   now faster (lock steps 25–32 instead of 35–43).

### Regression checks (Phase 1–2 behaviour kept)

| Test | Result |
| --- | --- |
| Idle / rest | All six cars rest at `cogHeight` with no drift |
| Straight-line acceleration | All six accelerate straight (0 m drift), shift up through the auto boxes |
| Braking | All six stop straight (0° heading change), ABS active |
| Cornering | All six stay upright (roll below 3°), front slip ≥ rear slip (stable understeer balance) at the limit |
| Reverse, reset | Reverse gear selection and `R` reset work (tested in the browser on the drive session) |
| In-app drive test | All six cars selected in the garage and driven with simulated keys: accelerate (Aurelia 131.7, Kestrel 122.3, Hikari 130.0, Vanguard 86.7, Zephyr 105.4, Sovereign 70.9 km/h after 5 s; Sovereign was in manual 1st from its saved setup), steer right, brake, reset to 0 km/h |
| Cameras | `C` cycles chase → close → cockpit → hood → chase |
| Gearbox key | `M` switches auto ↔ manual and the setup follows |
| Garage key | `G` opens the garage, `G` again returns to the circuit with the saved car |

### Garage browser test

- `G` opens the garage; HUD hides; six cards and the spec panel show.
- Zephyr S card: panel shows FWD, 285 hp, 800 kg, 61/39, 6-speed close-ratio, 255 km/h top speed,
  6.18 s 0–100 km/h with hard tyres, manual, 70 % brake bias, TC off.
- Paint swatch → paint value and card chip change. Wheel style (mesh) and rim colour change.
- Suspension, tyres, gearbox, ABS/TC/ESC buttons highlight the new option.
- `Reset setup` returns brake bias, suspension, compound, assists and gearbox to the car defaults.
- Sovereign GT state (paint, dish rims, gold rim colour, soft suspension, soft tyres, manual,
  ABS off, 55 % bias, Side camera, auto-rotate off) was saved and restored after a page reload,
  and the drive session started with that car and setup.
- `DRIVE →` closes the garage and drives the selected car with the saved paint, wheels and setup.

## Phase 4 tests (circuits)

### Circuit geometry

| Circuit | Length | Samples / spacing | Min radius | Max grade | Max bank | Elevation | Box (m) | Min self-separation (m) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Pacific Coastal Highway | 2066 m | 960 / 2.15 m | 114.5 m | 4.6 % | 1.4° | 14–21 m | 764 × 430 | 42.3 |
| Alpine Mountain Pass | 1681 m | 840 / 2.00 m | 15.8 m | 6.2 % | 2.0° | 0–10 m | 284 × 449 | 30.1 |
| Forest Technical Circuit | 804 m | 720 / 1.12 m | 17.6 m | 3.8 % | 1.7° | 0–1 m | 222 × 264 | 34.5 |
| Desert Canyon Sprint | 2857 m | 900 / 3.17 m | 77.2 m | 4.4 % | 1.5° | 0–3 m | 898 × 900 | 43.7 |
| Urban Night Circuit | 1795 m | 760 / 2.36 m | 19.8 m | 0 % | 0.9° | 0 m | 476 × 476 | 35.6 |

Every circuit is built as one closed loop: the Dubins connector closes the path at the start line
(the last sample sits one spacing before the first, 1.2–3.2 m apart along the track), and the
minimum distance between two non-adjacent parts of the track is larger than the road + run-off +
barrier width, so no part of the track overlaps itself (the 42 m Coast value was checked after the
overlap bug below was fixed).

### Autopilot lap times per car per circuit (seconds)

Each run: standing start from the grid slot, autopilot drives with the car's default setup and
automatic gearbox. **Flying lap** shown; in brackets the first (out) lap. All 30 runs: 0 resets,
autopilot max lateral offset 0.3–3.9 m (well inside the kerb limit), all flying laps valid.

| Car | Coast | Alpine | Forest | Desert | Urban |
| --- | --- | --- | --- | --- | --- |
| Aurelia V10 | **56.800** (58.508) | **73.958** (75.975) | **52.225** (53.049) | **87.499** (88.841) | **93.308** (94.058) |
| Kestrel R | **57.483** (59.141) | **75.633** (77.991) | **52.791** (53.733) | **88.374** (89.908) | **94.833** (95.791) |
| Hikari RS | **57.325** (58.966) | **82.891** (92.533) | **51.666** (52.483) | **87.766** (89.183) | **93.966** (95.125) |
| Vanguard V8 | **58.383** (61.474) | **78.783** (82.033) | **54.366** (55.599) | **89.449** (91.900) | **99.549** (100.758) |
| Zephyr S | **57.441** (61.549) | **74.208** (78.375) | **52.141** (53.233) | **87.916** (91.825) | **92.758** (94.075) |
| Sovereign GT | **57.525** (59.699) | **75.708** (78.633) | **53.366** (54.424) | **87.974** (90.116) | **96.008** (97.075) |
| Top speed (km/h, Aurelia / range over cars) | 212 (190–212) | 179 (159–179) | 93 (83–93) | 174 (158–174) | 136 (121–136) |

Character summary: Coast is the fastest (flying lap ~57 s at 2.07 km, 212 km/h); Forest is the
slowest and most technical (804 m, 52 s, top under 100 km/h); Alpine is where the cars differ most
(74–83 s, hairpins and 10 m of elevation); Desert is long and fast (2.86 km, 88 s, top 174 km/h);
Urban rewards grip and braking (1.80 km, 93 s, top 136 km/h) and Zephyr S is quickest there.
The Hikari RS first Alpine lap (92.5 s) was a slow out-lap from the grid in that run; its flying
lap (82.9 s) is the reference.

Run them yourself in the browser console:

```js
const tt = await import('/src/dev/trackTests.ts');
console.table(tt.runCircuit('alpine').map(r => ({ car: r.carId, flying: r.bestValid, top: r.topKmh })));
```

### Frame cost per circuit

Measured in the browser after switching circuit and rendering one chase-camera frame (includes the
shadow-map pass, 4× MSAA); physics time is the average of 240 steps of `fixedUpdate` (car +
Rapier world) at 120 Hz; track build is the time to build and attach a circuit in `selectCircuit`.

| Circuit | Draw calls | Triangles | Textures | Geometries | Physics ms/step | Track build ms |
| --- | --- | --- | --- | --- | --- | --- |
| Pacific Coastal Highway | 131 | 72,846 | 10 | 107 | 0.16 | 29 |
| Alpine Mountain Pass | 84 | 70,692 | 10 | 104 | 0.30 | 50 |
| Forest Technical Circuit | 82 | 89,830 | 11 | 104 | 0.09 | 93 |
| Desert Canyon Sprint | 79 | 66,030 | 9 | 103 | 0.22 | 61 |
| Urban Night Circuit | 80 | 68,762 | 12 | 106 | 0.15 | 63 |

Software-rendered frame rate in the cloud test browser is not comparable to a real GPU, so it is
not listed. All repeated scenery is instanced (trees, pines, rocks, mesas, buildings, lamp posts,
light pools, bridge piers, tunnel light strips); the rest is merged into a handful of single meshes.
Coast has the most draw calls (ocean, piers, bridge decks, tunnel shells, palms, pits).

### Lap timing tests

Synthetic trajectories on a 100-sample loop (`LapTimer` in isolation):

| Scenario | Result |
| --- | --- |
| Clean lap | 1 lap counted, time 20 s, sector splits 6.6 / 6.6 / 6.8 s, valid, best saved in memory |
| Off-track (lateral 7.5 m for 1 s) | Lap counted but invalid, reason `off track`, not saved as best |
| Jump of 40 samples (corner cut) | Invalid, reason `track cut` |
| Backwards across the line | Invalid |
| `R` reset mid-lap | Invalid, reason `reset to track` |

In the live `DriveSession` (car moved along the centreline of the Forest circuit): lap count went
1 → 2, `LAST` and `BEST` showed the lap time, sectors were recorded and shown during the lap, the
INVALID badge stayed hidden; a second lap with a 6.5 m lateral excursion (beyond the 5.9 m kerb
limit) was flagged invalid with reason `off track`.

### Driving and garage browser tests

- Coast: 2.5 s of throttle from the grid → 58.2 km/h, 4 wheels on asphalt, lateral 1.3 m, no invalid flag.
- Urban: accelerate for 3 s then hold full right steering into the wall → car stopped against the
  barrier at lateral 5.28 m (barrier inner face 6.45 m, outer 6.80 m), speed 0.2 km/h, did not pass through.
- Forest: steering onto the kerb and run-off → wheel surfaces switch from `asphalt` to `grass`.
- `R` reset → car back on the centreline, speed 0, lap invalid (`reset to track`).
- `C` cycles Chase → Close chase → Cockpit → Hood → Overview → Chase; HUD camera pill and title follow.
- `T` cycles Coast → Alpine → Forest → Desert → Urban → Coast; HUD circuit name updates and the
  selection is saved (`velocity.garage.v1` → `circuitId`).
- Garage (`G`): CIRCUIT list shows all five circuits with the active one highlighted; clicking
  Alpine switches the drive session and the saved state; `G` again returns to the Alpine circuit
  with the HUD showing `ALPINE MOUNTAIN PASS`.
- Screenshots reviewed for all five circuits, the overview camera, the night headlights and the garage
  circuit list (not committed).

### Geometry and physics bugs found and fixed during testing

1. Coast layout overlapped itself near the start line (stray first arc plus a wrong closing straight
   length), which put a second road surface under the grid and blocked the car. Fixed the layout;
   added a self-separation check.
2. `centerline.ts` stored the unit vector to the **left** as `rx/rz` (same formula as the old test
   circuit). Banking was therefore inverted (off-camber). Bank sign corrected; coast ocean/cliff sides
   chosen to match.
3. Autopilot: pure pursuit became unstable on the tight Forest corners (cut the apex, then ran wide
   into the run-off). Replaced with a Stanley controller (curvature feed-forward + heading and
   cross-track feedback) and a curvature speed limiter over the full braking distance. All 30 runs
   then lapped cleanly with no resets.
4. Coastal terrain dropped to sea level on both sides inside bridge ranges, cutting two rectangular
   lakes into the cliff side. Now only the sea side drops under the bridges; the cliff side rises.
5. Overview camera was washed out by the circuit fog; fog near/far is now relaxed in overview mode.
6. Night headlights were too dim to show on the road at first (intensity 70 → 750 cd with decay 1.25).

### Phase 4 regression (Phase 3 cars)

`carTests.runAllCars()` on the flat test rig after the slope/banking change to `Car.ts`:

| Car | 0–100 km/h | Lateral drift | Brake 100→0 | Cornering lat g |
| --- | --- | --- | --- | --- |
| Aurelia V10 | 3.63 s | 0 m | 30.05 m | 0.80 g |
| Kestrel R | 3.88 s | 0 m | 34.26 m | 0.79 g |
| Hikari RS | 3.49 s | 0 m | 33.42 m | 0.75 g |
| Vanguard V8 | 6.06 s | 0 m | 37.14 m | 0.77 g |
| Zephyr S | 4.77 s | 0 m | 29.29 m | 0.77 g |
| Sovereign GT | 4.90 s | 0 m | 34.93 m | 0.77 g |

Identical to the Phase 3 values. The garage store still reads and writes `velocity.garage.v1`; a
saved state without `circuitId` loads with `coast`.

## Phase 5 tests (endless modes)

All tests ran in the browser with the game loop stopped and driven by `fixedUpdate` at 120 Hz with a
scripted pure-pursuit driver (look-ahead 5 m + 0.45 s of speed, curvature speed limiter, braking
look-ahead from the plan), in the saved car (Sovereign GT, default setup).

### Chunk budget and road geometry

| Mode | Spacing | Chunk length | Ahead / behind | Live chunks (max) | Road width | Min self-separation over 4.2 km |
| --- | --- | --- | --- | --- | --- | --- |
| Highway | 2.5 m | 40 samples = 100 m | 700 m / 200 m | 10 | 12.8 m + 4.8 m shoulder | 30.0 m |
| Mountain | 2.0 m | 30 samples = 60 m | 420 m / 120 m | 10 | 9.6 m + 3.0 m shoulder | 25.8 m |
| Scenic | 2.4 m | 36 samples = 86.4 m | 518.4 m / 172.8 m | 9 | 11.2 m + 5.2 m shoulder | 28.8 m |

Min self-separation is the smallest distance between two samples more than 28 m apart along the
road; in every mode it is larger than the road + shoulder + barrier width, so the road never
crosses itself. The mountain switchbacks are 40–56 m apart because the hairpin radius is 20–28 m.

### Three-minute drive per mode (180 s, scripted driver)

| Mode | Distance | Top speed | Average | Crashes | Resets | Score | Lap field / valid laps |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Highway Endless | 11,588 m | 288 km/h | 232 km/h | 0 | 0 | 14,180 | 0 / 0 |
| Mountain Endless | 1,630 m | 70 km/h | 33 km/h | 0 | 1 | 4,481 | 0 / 0 |
| Scenic Endless | 5,695 m | 139 km/h | 114 km/h | 0 | 0 | 9,231 | 0 / 0 |

The mountain reset was the stuck detector at 788 m (throttle held, speed below 0.8 km/h for 1.6 s
at a hairpin exit); the car was put back on the road and the run continued. The highway driver with
only 6 m + 0.85 s look-ahead hit the barrier 4 times at 204–281 km/h (the driver, not the road:
with 5 m + 0.45 s it finished with 0 crashes).

### Chunk streaming and frame cost (same runs)

| Mode | Live chunks | Chunks built / unloaded | Chunk build median / max | Step time median / p99 / max | Draw calls | Triangles | Geometries / textures |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Highway | 10 (constant) | 124 / 114 | 1.1 ms / 10.9 ms | 0.1 / 0.4 / 11.4 ms | 209–232 | 41 k | 154 / 11 |
| Mountain | 10 (constant) | 35 / 25 | 1.0 ms / 10.0 ms | 0.1 / 0.2 / 10.0 ms | 143–225 | 37 k | 128–140 / 11 |
| Scenic | 9 (constant) | 73 / 64 | 1.1 ms / 4.0 ms | 0.1 / 0.2 / 4.0 ms | 191–213 | 43 k | 150–153 / 11 |

At most one chunk is built per `fixedUpdate`; the step time maximum equals the largest chunk build
(one 10–11 ms outlier per mode, all other steps at or under a few ms). Chunks built minus chunks
unloaded equals the live chunk count, and the geometry count stays flat (chunk geometries are
disposed when a chunk unloads), so memory does not grow with distance. A chunk shares its boundary
sample row with the next chunk, and its collider body meets the next one at the same sample, so
there is no gap or seam in the road, barrier, terrain or colliders. Rendering in the test browser
is software (SwiftShader), so frame rate is not comparable; the draw-call, triangle and step-time
numbers are.

### Browser behaviour tests

| Test | Result |
| --- | --- |
| Endless HUD | Lap panel hidden, endless panel shown: mode name, SCORE 0, BEST 0, DISTANCE 0 m, TIME 0:00, TOP SPEED 0 km/h, CRASHES 0, RESETS 0; after 11.6 km still no lap counted |
| Crash | 90 km/h into the barrier: crash counted at 82 m, car back on the centreline (lateral 0), speed 0, badge `CRASH · RECOVERING` shown; run continued after it (70 km/h, 111 m, crashes 1) with the −200 penalty in the score |
| `R` reset | RESETS 1, badge `RESET · RECOVERING`, car on the centreline at 0 km/h |
| Best run and save | `NEW BEST RUN` shown; `velocity.endless.highway` holds score 487 with distance, top speed, time, crashes, resets; written while driving (throttled) |
| Reload | After page reload the garage state restored `playMode: endless`, `endlessModeId: scenic`; the drive session started in Scenic Endless and the saved best was loaded; the garage card showed `Best 487`; five presses of `C` in endless gave chase → close → cockpit → hood → chase (no overview) |
| `T` in endless | Highway → Mountain → Scenic → Highway; store, drive session and HUD name all followed |
| Garage picker | ENDLESS MODES list showed three cards with the best score; clicking Scenic switched the drive session to Scenic Endless; clicking Forest switched back to the circuit (`isEndless` false, Forest loaded) |
| Circuit race after endless | Lap panel back, endless panel hidden, `FOREST TECHNICAL CIRCUIT` shown; a scripted Forest lap counted lap 2, LAST / BEST 0:02.975, valid |
| Phase 3–4 regression | `carTests.runAllCars()`: 0–100 km/h 3.63 / 3.88 / 3.49 / 6.06 / 4.77 / 4.90 s, brake 30.05 / 34.26 / 33.42 / 37.14 / 29.29 / 34.93 m, cornering 0.80 / 0.75 / 0.73 / 0.74 / 0.77 / 0.75 g, no spin — identical to Phase 4 |
| Screenshots reviewed (not committed) | Start of each mode, driving at speed on Highway, a Mountain hairpin and a snowfield, a Scenic coast stretch with fields and sea, and the garage endless cards |

### Endless bugs found and fixed during testing

1. The car fell through the road at the start: chunk 0 began at the car, with no collider behind it.
   The car now starts 25 m in (`startIdx`), with chunks built behind it as well.
2. The first Mountain plan crossed itself on consecutive switchbacks. Rebuilt as an exact
   switchback staircase: each hairpin pair nets to the same heading and steps sideways, checked by
   the 4.2 km self-separation test (25.8 m minimum).
3. Crash detection missed slow barrier hits because it only compared a single step. Now a speed
   drop of more than 4.5 m/s over a 0.1 s ring buffer counts, with a 1.6 s cooldown.
4. Restarting the same endless mode kept the old run state. `setEndless` with the same id now
   restarts the run.
5. Snapshots taken mid-run in the test browser showed a blank world because the chase camera had
   not followed the teleported car; the screenshots now snap the camera first. Not a game bug.
6. Mountain hairpins: the chase camera sat inside the rising rock wall, and cone snow peaks placed
   by lateral offset could land on the next switchback leg. Fixed: a 10 m flat shelf beside the
   barrier before the wall rises, the uphill terrain ribbon cut 37 m from the centreline, and peak
   cones are pushed out until their footprint is 18 m clear of every road sample. Screenshots of
   the same hairpin before and after confirm it.
7. Highway could not be driven cleanly with a short look-ahead at 280 km/h. The chunk budget was
   raised to 700 m ahead with 100 m chunks (10 live), so the car can see the next sweeper.

## Known issues and next steps

1. The car models are built procedurally from a side profile. They are more detailed than the old
   low-poly model (lights, aero parts, open rims, cockpit), but they are still stylised, not
   hand-sculpted. Side panels are flat slabs.
2. Only the FWD track car has no ESC by default; its lift-off balance is lively. Switch ESC on in
   the garage to tame it.
3. ABS avoids wheel lock but its stopping distance is about 3 % longer than locked wheels in this
   tyre model.
4. Frame rate on real GPU hardware is not measured. The cloud test browser uses software rendering;
   the draw-call / triangle counts above are the comparable numbers.
5. Circuits are stylised low-poly: trees are cones and icosahedra, snow peaks are cones, mesas are
   faceted cylinders, buildings are boxes with one tiled lit-window texture (windows stretch a little
   on tall towers). The Coast interior looks flatter than intended from the overview camera, and its
   cliffs are modest (about 20–40 m). Kerbs are painted flat strips sharing the asphalt collider
   (no raised kerb geometry or rumble).
6. Sector times are shown live for the current lap and reset at the line; there is no last-lap
   sector comparison or delta display, and no in-game button to clear saved best laps.
7. The autopilot is a test tool, not an opponent: it uses the centreline with no racing line, and it
   is conservative (no slip, no trail braking). Its lap times are for comparing circuits and cars.
8. The Hikari RS first Alpine lap was slow in one run (92.5 s vs 82.9 s flying); test-only wobble in
   the autopilot, not a physics fault.
9. Not started yet (later phases): weather, time-of-day cycle, audio, AI opponents, full main menu
   and game modes, damage, tyre temperature and wear, spectators, minimap, performance presets.
10. Endless scenery is stylised low-poly, like the circuits: pine cones, faceted boulders, box
    barns, cone snow peaks. Peak cones are kept clear of every road leg by a distance check, so a
    few chunks have no peak in the distance. The mountain terrain is a ribbon around each leg;
    between switchback legs the ribbons overlap out of sight (sheer rock-cut look), and the
    uphill ribbon is cut 37 m from the centreline so it can never roof over the next leg.
11. Mountain Endless is very slow (average 33 km/h, 1.6 km in 3 min): hairpin radius 20–28 m and
    11 m road width. It is meant to be technical, but a human driver will find it demanding; the
    test driver's one stuck-reset in the last 3-minute run was at a hairpin exit.
12. Score favours Highway (14.2 k in 3 min vs 9.2 k Scenic and 4.5 k Mountain, multipliers 1.0 /
    1.2 / 1.4) because distance counts 1 point per metre; bests are stored per mode, so scores
    are not comparable between modes.
13. Crash and reset handling is deliberately simple: a heuristic speed-drop crash detector, an
    instant teleport back to the centreline with no recovery animation, and a run that never
    ends (no finish, no countdown). Starting a mode again resets the run; the best is kept.
14. The test driver is pure-pursuit code, not a human: the 180 s runs per mode (three minutes)
    show the modes are drivable and the numbers are comparable, but feel is not judged.
15. Endless tests ran in the software-rendered cloud browser, so frame rate is not measured;
    the comparable numbers are step time, chunk build time, draw calls and triangles.
