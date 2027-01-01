# Velocity feature checklist

Status values: **Done**, **Partial**, **Not started**.
Last updated: end of the Phase 1–2 turn.

## 9. Phase 1–2 deliverable

| Item | Status | Notes |
| --- | --- | --- |
| Vite + TypeScript + Three.js + Rapier set up, modular folders | Done | `engine`, `vehicles`, `tracks`, `cameras`, `systems`, `ui`, `game` |
| Fixed-step physics loop with interpolated rendering | Done | 120 Hz physics; car pose and wheel positions are interpolated |
| Clean scene teardown | Done | `Game.dispose()` stops the loop, disposes meshes/materials/textures, removes bodies, frees the Rapier world. Called in the browser with no errors |
| Wheel-based physics: raycast suspension, springs, dampers, travel, bump stop, anti-roll bars | Done | One ray per wheel, separate compression/rebound damping, ARB per axle |
| Slip-based tyre model (Pacejka-style), load sensitivity, friction circle | Done | Simplified magic formula, combined slip clipped to a friction circle |
| Weight transfer | Done | Emerges from force points, CoG height and inertia; measured in tests |
| Engine torque curve, idle, redline, gears, shift delay, diff, engine braking | Done | 6-speed auto/manual, LSD, rev limiter; see clutch note below |
| Drag and downforce | Done | CdA drag plus speed-dependent front/rear downforce |
| Progressive braking, per-wheel dynamics | Done | 62/38 brake bias, handbrake on the rear axle |
| Basic ABS and traction control | Done | Slip-based, work in forward and reverse, shown on the HUD |
| Smooth basic test circuit with barriers | Done | 1.46 km spline circuit: asphalt, edge lines, kerbs, barriers with collision, trees, gantry, paddock |
| Chase camera | Done | Smooth follow, speed FOV, far/close modes (`C`) |
| HUD: speed, RPM, gear, lap timing | Done | Plus last/best lap, ABS/TC/gearbox indicators, control hints |
| `docs/CHECKLIST.md`, README | Done | This file and `README.md` |
| Build succeeds, no console errors | Done | `npm run build` passes; browser console has no app errors |
| Tested acceleration, braking, cornering, stability | Done | Numbers below |

## 1. Vehicle physics

| Area | Status | Notes |
| --- | --- | --- |
| Slip ratio, slip angle, combined forces, load sensitivity, friction circle | Done (core) | Pacejka-lite, not a full brush model |
| Per-surface friction | Partial | Asphalt, grass and barrier. Kerbs share the asphalt collider |
| Per-wheel suspension, ARB, bumps, kerbs, elevation | Partial | Flat circuit in Phase 1; bump stops exist, bumps and elevation need real tracks |
| Weight transfer | Done | Longitudinal and lateral, CoG, inertia, front/rear distribution |
| FR / RR / AWD layouts | Partial | All three layouts are coded; only RWD is tested |
| Torque curve, RPM, idle, redline, rev limit, gears, final drive, auto/manual, shift delay, engine braking, drivetrain losses, diff (open/LSD) | Done | |
| Clutch, turbo spool | Partial | Clutch is simplified: engine rpm follows driven-wheel speed with a floor at idle. No turbo |
| Aero: drag, downforce front/rear, balance | Done | Slipstream not started |
| Brakes: bias, temperature, fade | Partial | Bias yes; temperature and fade not started |
| ABS, TC, stability control, adjustable/switchable | Partial | ABS and TC done; ESC not started; no in-game toggles yet |
| Tyre temperature, pressure, wear, compounds | Not started | |
| Surfaces: dry/damp/wet asphalt, standing water, paint, kerbs, gravel, dirt, sand, snow/ice | Partial | Dry asphalt, grass, barrier only |
| Track evolution (rubber, rain, puddles, drying, debris) | Not started | |
| Damage (cosmetic, deformation, alignment, mechanical) | Not started | Collisions are rigid-body only |

## 2. Vehicles and garage

| Area | Status | Notes |
| --- | --- | --- |
| 6 distinct cars with original designs | Not started | One car (Stratos R), original extruded low-poly body |
| Detailed cockpit, engine and exhaust | Not started | Exterior model only |
| 3D garage, paint, wheels, setup | Not started | |
| Real specs from config | Partial | Physics and HUD read the same `CarConfig` |

## 3. Circuits

| Area | Status | Notes |
| --- | --- | --- |
| 5 named circuits with scenery and atmosphere | Not started | Phase 3+; only the test circuit exists |
| Road geometry with elevation, camber, banking, bumps | Partial | Flat spline ribbon with kerbs and barriers |
| Barriers and collision, grid, start/finish, checkpoints, lap count | Partial | Barriers, start/finish and lap count done; no grid or sector checkpoints |
| Scenery and spectators | Partial | Trees, gantry, paddock; no spectators |

## 4. Endless modes

Not started (Phase 4+).

## 5. Weather, time, rendering

| Area | Status | Notes |
| --- | --- | --- |
| Weather types and rain/snow particles | Not started | |
| Day/night cycle and headlights | Not started | |
| PBR materials, directional sun, soft shadows, ACES tone mapping, sky gradient, fog | Done | Shadow frustum follows the car; environment reflections from `RoomEnvironment` |
| SSAO, bloom, reflections on wet road/water, cascaded shadows | Not started | |
| Environment detail with LOD and instancing | Partial | Instanced trees; no LODs |
| Particles (smoke, dust, spray, sparks) | Not started | |
| Cameras: chase, close chase, cockpit, hood, bumper | Partial | Far and close chase only |
| Audio | Not started | |

## 6. AI, modes, UI

| Area | Status | Notes |
| --- | --- | --- |
| AI opponents | Not started | |
| Practice, Time Trial, Race modes | Not started | Free drive with lap timing only |
| Premium UI, menus, track/car select, garage, pause, results, settings, rebinding, gamepad | Not started | In-race HUD only |
| Every button works | N/A | No buttons yet |

## 7. Performance and saves

| Area | Status | Notes |
| --- | --- | --- |
| Performance presets, render scale, performance overlay | Not started | |
| 60 FPS target on modest hardware | Not started | Not measured on real hardware. The cloud test browser uses software rendering and ran at about 6 FPS |
| Local saves (settings, cars, best laps, records) | Partial | Best test-circuit lap is saved in `localStorage` |

## 8. Rules

- No fake telemetry or specs: HUD values and physics inputs come from `CarConfig` and the live simulation.
- Surfaces that look different behave differently: asphalt (grip 1.0), grass (0.55) and barrier (0.6) differ in grip and rolling resistance.
- No dummy buttons: there are no buttons yet.

## Tests run this turn (browser, physics stepped at 120 Hz)

| Test | Result |
| --- | --- |
| Idle stability | Car rests at CoG height 0.557 m, no drift (0.1 km/h), static wheel loads 3510 N front / 3112 N rear |
| Acceleration | 0–50 km/h in about 2.2 s, 0–100 km/h in 7.5 s with traction control on. Automatic upshifts 1→2→3 near 7000 rpm. Straight-line pitch about 1°, rear wheel load rises to about 3.95 kN |
| Braking | 69 → 0 km/h in 2.0 s (about 0.9 g), ABS indicator active, front load rises to about 5.8 kN, gearbox downshifts through the gears |
| Cornering (coast, 36 km/h, full lock) | Yaw rate about 1.1 rad/s, body roll about 3°, front slip angle larger than rear (understeer balance), recovers after releasing the input |
| Cornering (power on, 30 km/h, full lock) | Stays upright, roll about 2°, inside front wheel unloads to about 0.4 kN |
| Reverse | Holding S at a stop selects R after 0.4 s; traction control limits slip; pressing W returns to 1st gear |
| Full laps (simple steering controller in the test harness) | Two laps completed: 50.2 s and 53.6 s, best lap recorded, 0 off-track samples, top speed 132 km/h. Lap counter reached 3 |
| Teardown | `dispose()` ran without errors |
| Console | No app errors; only WebGL software-rendering warnings from the test browser |

Two bugs found and fixed during these tests: low-speed tyre/wheel chatter (fixed with an implicit
wheel-spin solve) and the car flipping under power-on cornering when its collider box touched the
road (fixed with more collider ground clearance).

## Known issues and next steps

1. The car model is a low-poly exterior with no cockpit. Detail work belongs with the garage phase.
2. FWD and AWD drivetrain code paths exist but are untested.
3. Frame rate on real GPU hardware is not measured yet. On very slow machines the simulation slows
   down instead of skipping physics (the loop caps at 10 physics steps per frame).
4. Next: Phase 3 (real circuits with elevation and camera set), then more cars, tyre temperatures,
   weather, AI and the full UI.
