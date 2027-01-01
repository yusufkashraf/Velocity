# Velocity feature checklist

Status values: **Done**, **Partial**, **Not started**.
Last updated: end of the Phase 3 turn (vehicles and garage).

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
| 5 named circuits with scenery and atmosphere | Not started | Later phase; only the test circuit exists |
| Road geometry with elevation, camber, banking, bumps | Partial | Flat spline ribbon with kerbs and barriers |
| Barriers and collision, grid, start/finish, checkpoints, lap count | Partial | Barriers, start/finish and lap count; no sector checkpoints |
| Scenery and spectators | Partial | Trees, gantry, paddock; no spectators |

## 4. Endless modes

Not started (later phase).

## 5. Weather, time, rendering

| Area | Status | Notes |
| --- | --- | --- |
| Weather types and rain/snow particles | Not started | |
| Day/night cycle and headlights | Not started | Headlight and taillight meshes exist, no light beams yet |
| PBR materials, directional sun, soft shadows, ACES tone mapping, sky gradient, fog | Done | Shadow frustum follows the car; environment reflections from `RoomEnvironment` |
| SSAO, bloom, reflections on wet road/water, cascaded shadows | Not started | |
| Environment detail with LOD and instancing | Partial | Instanced trees; no LODs |
| Particles (smoke, dust, spray, sparks) | Not started | |
| Cameras: chase, close chase, cockpit, hood, bumper | Partial | Far chase, close chase, cockpit and hood work (`C` cycles); no bumper camera |
| Audio | Not started | |

## 6. AI, modes, UI

| Area | Status | Notes |
| --- | --- | --- |
| AI opponents | Not started | |
| Practice, Time Trial, Race modes | Not started | Free drive with lap timing only |
| Premium UI, menus, track/car select, garage, pause, results, settings, rebinding, gamepad | Partial | Garage overlay and in-race HUD are done. Menus, pause, results, settings, rebinding and gamepad are not started |
| Every button works | Done | All garage buttons, cards, sliders and toggles were clicked in the browser test and changed the state |

## 7. Performance and saves

| Area | Status | Notes |
| --- | --- | --- |
| Performance presets, render scale, performance overlay | Not started | |
| 60 FPS target on modest hardware | Not started | Not measured on real hardware. The cloud test browser uses software rendering |
| Local saves (settings, cars, best laps, records) | Partial | Garage state (`velocity.garage.v1`) and best test-circuit lap saved in `localStorage` |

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

## Known issues and next steps

1. The car models are built procedurally from a side profile. They are more detailed than the old
   low-poly model (lights, aero parts, open rims, cockpit), but they are still stylised, not
   hand-sculpted. Side panels are flat slabs.
2. Only the FWD track car has no ESC by default; its lift-off balance is lively. Switch ESC on in
   the garage to tame it.
3. ABS avoids wheel lock but its stopping distance is about 3 % longer than locked wheels in this
   tyre model.
4. Frame rate on real GPU hardware is not measured. The cloud test browser uses software rendering.
5. Not started yet (later phases): circuits, weather, time of day, audio, AI, main menu, modes,
   damage, tyre temperature and wear.
