# Velocity — Release notes (Phase 17b, cost recovery and proportions)

## Phase 17b changes

- **Frame cost brought back near Phase 16**: player shells use 20 x 14 loft tessellation (644
  triangles instead of 1,880) with the same smooth look; wheel mesh segments are halved; civilian
  vehicles use a cheaper loft and all parked civilians are merged into one vertex-coloured mesh
  per scene (5 kinds, 12 vehicles; Low uses a 6-vehicle merged mesh in one draw call). In a 6-car
  race: Coast Low 217 -> 246 calls and 72,163 -> 85,114 triangles; Coast Medium 241 -> 276 and
  92,613 -> 114,206; Coast High 245 -> 279 and 92,728 -> 114,212; Forest Low 216.9 -> 248.3 and
  94,950 -> 108,419; Forest High 241.3 -> 277.3 and 141,118 -> 160,713. Medium/High are within
  +15 % calls and +25 % triangles of Phase 16. Frame ms on the test VM's software renderer stays
  noisy; check on real hardware.
- **New body proportions**: Aurelia 4.52 x 2.00 x 1.16 m (low wide mid-engine wedge), Kestrel
  4.42 x 1.86 x 1.30 m (short round-tailed coupe), Hikari 4.52 x 1.86 x 1.44 m (three-box AWD
  saloon), Vanguard 4.86 x 1.96 x 1.35 m (long-bonnet muscle coupe), Zephyr 3.66 x 1.68 x 1.15 m
  (tiny narrow track car), Sovereign 4.74 x 1.94 x 1.26 m (long-nosed GT, cabin set back). New
  profiles, roof lines and cockpit eye positions; wheel arches still follow the wheel radius.
  Physics (wheelbase, track, wheel diameter, centre of gravity, collider) is unchanged, and the
  regression harness is identical: solo 54.15 s, penalty +1 s at 23.4 s, grid ai1/ai2/player/
  ai3/ai4/ai5, spread 8.6 %, 6 finishers, winner R. VEGA, player P5.
- **Docs**: full cost and dimension tables are in `docs/CHECKLIST.md` and `README.md`.

# Velocity — Release notes (Phase 17, car models and civilian traffic)

## Overview

Velocity is a browser racing sim (Circuit, Race, Endless, Garage, PWA, benchmark, ghost, delta,
telemetry, mirrors, weather, damage, AI opponents, autopilot, time trial) on Rapier physics and a
Three.js renderer.

Phase 17 rebuilds the cars and adds background civilian traffic:

- **Player cars**: all six player bodies are now smooth lofted shells (side profile × rounded
  cross-sections, tapered greenhouse, wheel arches that follow the wheel radius, shoulder line,
  rounded nose and tail) instead of extruded boxes. Proportions follow each archetype: Aurelia V10
  mid-engine supercar, Kestrel R rear-engine flat-six coupe, Hikari RS AWD turbo saloon, Vanguard
  V8 American muscle coupe, Zephyr S light front-drive track car, Sovereign GT front-engine GT.
  Rims get tapered spokes; lights, grille, splitter, diffuser, wing, mirrors, exhausts, discs and
  calipers remain, and paint/clear-coat, glass tint, trim, chrome, rubber and SSS lighting are
  unchanged. Damage dents still hit the shell, and cockpit eye positions are unchanged.
- **Civilian vehicles**: new family (hatchback, saloon, van, small lorry, bus) from the same
  parametric loft at low detail, one instanced vertex-coloured mesh per kind with dull colour
  variations. Parked outside the barrier around every circuit; Low shows 6, Medium and above show
  16, and the Coast highway traffic now uses the hatchback model. No physics bodies, never on the
  racing surface.
- **Cost** (6-car race, before → after): Coast Low 217 → 250 draws, 72,163 → 108,298 triangles;
  Coast High 245 → 283, 92,728 → 152,644; Forest Low 216.9 → 252.3, 94,950 → 131,603;
  Forest High 241.3 → 281.3, 141,118 → 197,009. Low preset keeps ambient life cheap (6 parked
  civilians, reduced housekeeping traffic hidden as before). Full table in `README.md` and
  `docs/CHECKLIST.md`.
- **No regressions**: regression harness numbers are identical to Phase 16 (solo 54.15 s, spread
  8.6 %, race winner R. VEGA, player P5); `tsc` and build pass; JS bundle 1,319.85 kB
  (gzip 335.77 kB).
- **Skipped / rough**: no screenshot tool, so the new shapes were not reviewed by eye; the
  civilian fleet is static, and moving civilian traffic was not added to Circuit or Endless
  (Coast highway is the only moving ambient traffic). Civilian glass and wheels are simplified
  background detail.

# Velocity — Release notes (Phase 15, rendering realism)

## What the game is now

Velocity is a browser racing sim (Circuit, Race, Endless, Garage, PWA, benchmark, ghost, delta,
telemetry, mirrors, weather, damage, AI opponents, autopilot, time trial). It runs on Rapier
physics, a Three.js renderer and a small settings card.

Phase 15 improves the look on Medium, High and Ultra while Low stays as it was:

- **New sky**: physical Rayleigh/Mie sky from the real sun position — soft dawn, warm dusk,
  real blue hour, with the existing clouds, stars and haze.
- **Light**: crepuscular sun shafts and haze that glows near the sun (High / Ultra).
- **Colour**: filmic tone curve and five looks (Auto, Neutral, Warm, Cool, Cinematic) in two new
  Settings entries. Auto picks a look from time of day and weather.
- **Bloom**: the existing emissive bloom is now part of the same post pass.
- **Ground**: terrain gets one-time hydraulic erosion (gullies and sediment lines) and shader
  texture splatting (rock, gravel, sediment, grass, snow tones by height, slope, erosion).
- **Foliage and paint**: cheap wrap subsurface glow when backlit.
- **Motion blur**: light camera speed blur, off by default, High / Ultra only.
- **New shared procedural noise library** behind sky, terrain and foliage.

## What the presets cost

- **Low**: no new frame cost and no new draw calls. Same draw calls as before (Coast 85.7 for
  2 cars, 216.9–217 for 6 a race). Old sky, old grade overlay, old terrain.
- **Medium**: +1 draw call (composite quad) and 0.04–0.07 ms for the new post pass. Coast 2-car
  2.43 ms, 6-car 2.48 ms; Forest 2-car 1.57 ms, 6-car 2.36 ms — under the 2.5 ms budget.
- **High / Ultra**: same post pass plus rays, bloom and optional motion blur; 0.05–0.12 ms in
  the measured run. 6-car Coast Ultra 3.28 ms (before 4.00 ms, within noise).
- **Startup**: boot 252.7 ms (was 240–269 ms). Erosion adds roughly 10–20 ms once during scene
  build on every preset.

Full numbers: `docs/CHECKLIST.md` Phase 15. Short summary: `README.md` Phase 15.

## What is still rough

- No screenshot tool in the test browser: the new visuals were checked by shader compile,
  counters, pixel readback and state tests, **not by eye**. Sky brightness, grade strength and
  ray intensity may need tuning on a real GPU and monitor.
- Erosion is baked for all presets at scene build (only shown on Medium+); Low is not slower in
  frames, but its load includes that ~10–20 ms bake.
- Per-item shader cost (sky, splatting, SSS) is below the profiler noise floor here; only the
  composite pass is timed separately.
- Auto colour look switches in one frame when time or weather changes (no blend).
- Motion blur is camera-only; it is off by default and can smear screen edges on fast slides.
- Forest Ultra 6-car profile was not captured.

## Skipped

- **Planar reflection** for wet tarmac and sea: needs an extra half-res scene pass, mirrored
  camera and road/sea material work; did not fit the frame budget on Medium and was not finished
  in this pass. Wet tarmac keeps its existing puddle gloss look.
