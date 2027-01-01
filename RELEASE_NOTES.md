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
