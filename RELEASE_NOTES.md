# Velocity — Release notes (GT3 cockpits, live gauges, bodies, aero, wheels, liveries)

## Pre-start revving, launch band and analogue dial visibility (turn 27)

Scope: launch behaviour and analogue dial geometry. Engine audio, car bodies, scenery and HUD
layout are untouched. See `docs/CHECKLIST.md` section 18 and `docs/PHYSICS.md`.

- **Grid revving**: before the start the car is in first gear with the clutch open and the engine
  free-revs on its own inertia; a blip rises quickly and settles back, the existing engine audio
  (note, overrun crackle, limiter pop) follows the real rpm, throttle and limiter state. AI cars
  rev on the grid to a deterministic 64–74 % of redline. Race and qualifying (all modes with a
  countdown) use this; endless modes with no grid are unchanged.
- **Rev limiter**: fuel cut now has a short dwell, so holding full throttle at the redline gives
  an audible and visible tacho bounce (Aurelia 8185–8665 rpm, Kestrel 8970–9394 rpm, ~13 Hz).
  Holding the limiter on the grid gives no launch clutch torque, so it is punished.
- **Launch**: the clutch slips for 0.40 s and its torque grows with the revs held at lights out.
  Too few revs bog; the 60–75 % band gives the best drive; above the band the rear wheels spin
  and time is lost. TC still cuts engine torque and reduces spin and time loss. No hidden boost:
  only the engine torque curve, clutch coupling and the existing tyre/TC model act. First gear is
  held briefly so launch wheelspin cannot cause an early upshift.
- **On-screen rev display**: green 60–75 % launch band on the HUD rpm bar (highlighted during the
  countdown), green arc and `LAUNCH 60-75%` caption on the analogue tacho face, and a green band
  on the digital rpm bar.
- **Analogue dials (Kestrel, Vanguard, Sovereign)**: the dial faces and pod were moved and
  reshaped so the full sweep, the lowest number and the REDLINE label are clear of the dash pad
  edge and pod lip at the standard cockpit camera; face labels moved inward. Digital clusters are
  unchanged in layout (only the rpm-bar launch band is added).
- **Verification**: `npm run typecheck`, `npm run build`; launch table for Kestrel and Aurelia
  (best band wins 0–100 km/h and 0–100 m with TC on and off; limiter held is slower than best
  band); Coast AI harness unchanged (50.458–50.708 s best, 0 resets, 0 off-track); Coast 2-lap
  race winner R. VEGA, player P5, 0 DNF, spread 4.217 s; cockpit shots for all eight cars and
  three grid-before-start shots re-rendered and read.
- **Weak spots**: the TC-on margin between the best band and 90 % redline on the Kestrel is only
  about 0.06 s (0–100 km/h), smaller than the TC-off margin; the absolute best rev inside the
  band moves slightly with car and TC (about 65–75 %), so the band is a guide, not one exact
  number; the fuel-cut limiter bounce is slightly faster on the tacho than a real GT3 limiter.

## Polish round: wing, scenery, cockpit and chunk streaming (turn 26)

Scope: visual and streaming polish only. Physics, engine audio, car proportions, cockpit layout,
HUD layout and race logic are untouched. See `docs/CHECKLIST.md` section 17.

- **Aurelia rear wing**: old box endplates and foot plates removed; swept livery endplates and
  two slim swan-neck blades hook over the main plane from the deck with a clean underside. The
  wheel-arch cut now keeps a triangle only when all four corners are inside the arch, which
  removes the dark specks above the Aurelia arch lips.
- **Urban circuit**: near city blocks were never placed (the placement check rejected every
  candidate against its own street), so only flat skyline slabs showed. The check now skips the
  building's own street; blocks stand on both sides of the start straight with 6.4 m x 3.2 m
  facade tiles, recessed windows, sills, floor bands and grooves on every floor, ledges, interior
  silhouettes and a 62 % lit-window mask; windows glow at dusk.
- **Endless Highway/Mountain/Scenic**: traffic is now a ~200-tri low-poly car (tinted body,
  dark glazing, roof, four wheels, lamps); cliff rocks are displaced icosahedrons with rock map
  and bump; Scenic opens on a coast (first three features coastal), sea level is 4.5 m below the
  road and sailboats sit near the shore with a white hull, blue cabin, mast and two crossed sails.
  Highway gantry/service-area work is split across two stages.
- **Circuit scenery**: terrain apron blends detailed terrain into the outer ground with no tone
  seam; Alpine peaks and terrain faces show layered strata with snow only on gentler tops; forest
  crowns use six deep blue-green/olive tints; desert sand shows wind ripples and dune ridges.
- **Cockpit**: Kestrel/GT3 dash red accent band darkened and reduced; door-mirror overlays are
  anchored on the real mirror glass and face the driver (mirrors moved 0.84 m ahead of the eye so
  the left housing is inside the view); rain drops are masked away from the dashboard
  telltale/digit zone so they stay crisp in heavy rain.
- **Endless streaming**: synchronous chunk build replaced by an 8-stage job advanced one stage per
  frame inside the budget (nearest chunk first), with a 9 ms hard cap even on startup/recovery
  fills. Streaming 4.5 km per mode, per-frame chunk work median / p95 / max: Highway 2.5 / 4.5 /
  5.4 ms, Mountain 3.3 / 4.4 / 6.3 ms, Scenic 2.4 / 5.2 / 6.5 ms. Max stage 5.4 / 3.4 / 6.1 ms;
  max full chunk spread over frames 15.1 / 7.1 / 10.0 ms (old max 23.2 / 16.2 / 20.4 ms).
- **Verification**: `npm run typecheck`, `npm run build`; Coast AI harness unchanged (50.458–
  50.708 s best, 0 resets, 0 off-track); Coast 2-lap race winner R. VEGA, player P5, 0 DNF,
  spread 4.325 s; circuit, endless, night and cockpit shots re-read.
- **Weak spots**: the right door mirror housing falls outside the 66 deg cockpit view from the
  left-hand driver eye, so only the left mirror reads on screen; Urban draw calls/triangles stay
  high from turn 25; one noisy probe run on the shared VM showed a 19.6 ms stage (clean run max
  6.5 ms per frame), so a real-GPU check is still worthwhile.

## Urban and endless-mode scenery to the coast standard (turn 25)

Scope: scenery only. Physics, engine audio, car bodies, cockpit interiors, HUD layout and race
logic are untouched; the racing surface, kerbs, barriers, run-off and collider surfaces are
exactly as they were. See `docs/CHECKLIST.md` section 16 for the full tables.

- **Urban circuit rebuilt** (`src/fx/UrbanScenery.ts`, new): city blocks with four facade styles
  and window grids, floor bands, ledges, cornices, roof plant and towers; 4.2 m ground floors
  with glazed shopfronts, lit interiors, awnings and readable signs (CAFE, NOODLES, PHARMACY,
  BOOKS, MARKET, GARAGE, RAMEN, HOTEL); sidewalks with kerbs, lamp posts and light pools,
  pedestrian railings, traffic lights, road paint, crosswalks, gutters, manholes, drain covers,
  bus stops, planters, pavement trees, coned roadworks, billboards, a pedestrian overpass and a
  distant skyline. Urban now uses the Coast road builder, terrain splat and gantry; its
  verge/gravel/terrain colours were darkened for a city. Parked civilian cars (hatch, saloon,
  van, truck, bus) sit in painted kerb bays outside the barrier, never on the road, pavement or
  inside a barrier. 24 pedestrians walk the pavements away from the racing line; lamps and
  windows are on at dusk; birds remain.
- **Endless Highway**: sound barrier with posts, gantries with green signs, lighting columns,
  parallel far-lane carriageway, service areas with canopy and pumps, horizon hills.
- **Endless Mountain**: rock faces and cliff slabs, snow peaks, valley peaks, guard rails, snow
  marker posts, marshal posts, galleries and valley drops.
- **Endless Scenic**: rural lane and hedges, shore rocks, villages with lit windows and a church
  tower, coastal water and fields.
- **Endless ambient life**: per-chunk birds (6), distant low-poly traffic (4 cars on the
  parallel/far lane, never on the racing lane) and boats (2 on Scenic coastal chunks). Stored on
  `Chunk.ambient`, funnelled through `chunk.instanced` and disposed with the chunk on unload.
  `EndlessRoad.animate` runs from `DriveSession.render`; `setAmbient` follows the ambient
  setting and graphics preset.
- **Endless centre mirror**: now renders a real road-behind image in cockpit view (verified in
  `endless_highway_cockpit.png`). The chase camera has no mirror plane on screen, so there is no
  mirror to fill there.
- **Endless night sky / fog**: fixed the bright night sky (physical Rayleigh sky clamped the sun
  above the horizon) by mixing to the palette night gradient with a `nightK` uniform; endless
  night fog is tightened to near 80 / far 520. Circuit night look is unchanged.
- **Measured cost** (SwiftShader, CPU submit + exact counters): Urban High 181 draw calls /
  529,432 triangles (old Urban: 80 / 68,762; Low 152 / 283,647). Highway 244–247 calls /
  76–77 k triangles / 31–33 textures (old: 209–232 / 41 k / 11). Endless ambient adds 16 draw
  calls and 864 triangles for 8 chunks (Highway on vs off ~+1.0 to +2.6 ms CPU submit).
  Streaming over 4.5 km per mode: chunks constant 10/10/9, built/unloaded 53/43, 83/73, 59/50,
  textures flat. Chunk build became heavier: median 5.8 / 1.8 / 3.3 ms, p95 17.5 / 8.3 / 10.2 ms,
  max 23.2 / 16.2 / 20.4 ms (old baseline median 1.0–1.1 ms, max 10–11 ms); outliers above one
  60 Hz frame can hitch at a chunk boundary and deserve a real-GPU check.
- **Verification**: `npm run typecheck`, `npm run build`; Coast AI harness unchanged (50.458–
  50.708 s best per car, 0 resets, 0 off-track); Coast 2-lap race winner R. VEGA, 0 DNF, spread
  4.325 s; shots re-read for Urban, all three endless modes and night views.
- **Weak spots**: near urban facades read as dark slabs at speed; distant endless traffic boxes
  look blocky at the roadside; mountain rock faces are pale flat slabs up close; Urban tri count
  is 7× the old one at High; chunk-build outliers on the software VM; scripted endless drive
  triggers the safety-net rescue 1–3 times per 20 s (the car stays above the road, no missing
  chunks).

## GT3 physics and handling overhaul (turn 24)

Scope: vehicle physics and handling for all eight GT3 cars, plus the small supporting changes
listed below. Bodies, cockpit geometry and the `EngineAudio.ts` voices are untouched.

- **Real per-car engine and driveline** from `plans/gt3-specs.md`: torque curve, peak-power rpm,
  redline (Kestrel 9250, Hikari 7000, Sovereign 7000, Huracán/R8 8500, Mustang 7500, AMG 7800,
  McLaren 7500), 6-speed sequential ratios, final drive and 55–60 ms shift times. Turbo cars
  (Hikari, Sovereign, McLaren) get a boost-build model with lag (55 % → 100 % torque, no
  anti-lag); NA cars keep a linear top end.
- **Real mass and drivetrain**: FIA BoP minimum weights (1250–1350 kg), real weight splits,
  Hikari and Zephyr changed to rear-wheel drive.
- **Handling and aero**: slick tyre grip (1.53–1.57) and lower load sensitivity, race spring /
  damper / ARB rates, lower centre of gravity, speed-squared downforce (819–944 kg at 200 km/h)
  with front/rear balance and realistic drag. Fixed the ESC yaw cap that braked the front wheels
  in every corner above 0.95 g (main cause of understeer), and made the wheel-spin solve and ABS
  recover from lock-ups. Smoke and skid marks now appear only on real slides (~12° slip angle).
- **Balance of performance**: all eight cars within 0.250 s per lap on Coast (50.458–50.708 s,
  0 resets, 0 off-track; before 51.8–55.0 s across six recorded cars). Race: 0 DNF, 0 resets,
  close pack. Launch-hazard AI fix in `RaceSession.ts` keeps the grid together at the start.
- **Sense of speed**: speed-based FOV on chase, cockpit and hood cameras; optional motion blur
  (High/Ultra + setting); wind noise plus a new road/tyre noise layer that rises with speed;
  subtle camera shake; true-speed speedometer and dash with no smoothing.
- **Verification**: `npm run typecheck` and `npm run build` pass; race harness and targeted
  `npm run shots` PNGs checked. Full shot set was not re-rendered (SwiftShader ~30–40 s/PNG).
  See `docs/PHYSICS.md` for the per-car table and all measured numbers.
- **Open items**: Mustang torque, weight splits, gear ratios and downforce/drag are filled from
  published/typical GT3 figures (listed in `docs/PHYSICS.md`); need a listening check on the new
  redlines / turbo build and a hands-on feel check.

## GT3 engine audio round (turn 23)

Scope: engine and gearbox sound only (`src/systems/EngineAudio.ts`, `src/systems/Audio.ts`);
physics, car bodies, cockpits, scenery and race logic are untouched.

- **All eight voices rebuilt from the real GT3 specs** (`gt3-specs.md`): fixed the `hikari` (now 3.0
  twin-turbo inline-six, 6 cylinders) and `zephyr` (now 5.2 NA V10, 10 cylinders) firing
  frequencies, added the `sovereign` twin-turbo layer, and made `mclaren` a flat-plane V8 with
  turbo. Each voice has its layout harmonic mix, uneven-firing burble (cross-plane V8 / flat-six),
  drive, exhaust / intake resonance, high-rpm rasp and overrun crackle.
- **New layers**: turbo spool, whistle and blow-off valve (three turbo cars), induction bark under
  load, sequential gearbox whine rising with road speed and gear, limiter bounce, TC ignition-cut
  stutter, gearshift cut and an overrun pop on every upshift, master bus limiter.
- **Two mixes**: cockpit (muffled shell 780 Hz low-pass, louder induction and gearbox, quieter
  exhaust / pops) and exterior / chase (full exhaust, more crackle), selected by camera mode.
- **AI and ghost audio**: up to five AI opponents and the ghost get a light per-car voice with
  distance attenuation and left/right panning (`OtherEngine`). Previous AI cars were silent.
- **Probe, WAVs and docs**: `npm run audio` runs the offline spectrum probe (firing frequency vs
  `rpm/60*cyl/2`, first six orders, centroid, events, cockpit/exterior mix, per-frame cost) and
  renders 32 WAVs into `docs/audio/<car>/` (8.0 MB total). See `docs/AUDIO.md`.
- **Measured**: all firing frequencies within ±1.4 % of `rpm/60*cyl/2`; update cost 0.091 ms avg
  (0.200 ms p95) per frame with player + 5 AI cars; WAV peaks < 0.91, no clipping.
- **Harness numbers unchanged**: Sovereign Coast 55.02 / 55.40 s, AMG 52.06 / 52.04 s, McLaren
  51.87 / 51.81 s, Coast 2-lap race winner R. VEGA, player P6, 0 DNF. `npm run typecheck` and
  `npm run build` pass.
- **Unchecked**: no listening test; real-engine redlines for Kestrel / Hikari / Sovereign were
  not changed because the car configs drive physics; cockpit mix is measured statically, WAVs are
  exterior only; ghost rpm is approximate.

## GT3 cockpit closing round (turn 22)

Scope: cockpit display, rear-view mirror, cockpit HUD layout, interior shading, shots and docs only.
Exterior bodies, aero, wheels, liveries, handling, physics constants, scenery and audio are
unchanged.

- **Digital cluster fully readable from the driver eye** (`src/vehicles/CarModel.ts`). The dash top
  pad sits in front of the display plane, so from the eye only the top ~150 of the 256 canvas rows
  were visible and the rpm bar (rows 188..214) was hidden behind it on all five digital cars
  (Aurelia, Hikari, Zephyr, AMG, McLaren). The whole readout is now laid out inside rows 0..142:
  GEAR box (x 8..126, rows 10..140), speed digits (92 px, baseline row 44), KM/H and the rpm
  value + scale row at row 96, rpm bar rows 112..134 with the redline tick. The display plane, pod
  and steering wheel are unchanged, so the wheel sits where the driver's hands are. Verified from
  the eye point on all five digital cars (`cockpit_hikari_idle.png` / `cockpit_hikari_drive.png`
  show gear, speed, KM/H, rpm number, scale and the full bar).
- **Rear-view mirror reads like a mirror** (`src/fx/Mirrors.ts`, call in `src/game/DriveSession.ts`).
  The old mirror sampled 28 % of a 3:1 target through a 30 degree vertical FOV (0.8:1 of picture
  squeezed into a 3.71:1 mirror -> stretched kerbs and crowd), the camera sat at a fixed point
  that was inside the roof on the full-dash cars, and the windscreen glass pass veiled the lower
  part of the live image. New: 4:1 target (512x128 real, 256x64 low), 8 degree vertical FOV, the
  rear-view mirror samples 92 % of the width (28.9 x 8 degrees = 3.68:1) and the door mirrors
  26 % x 65 % (1.6:1); the camera sits above the roof trailing edge (`cabin.roofRear`) and above
  the car's own wing, pitched 1.5 degrees down, with up following the car so the horizon stays
  level; the mirror materials are transparent with depth test off so they draw in the transparent
  pass after the windscreen glass; the image is flipped left/right like a real mirror.
- **Cockpit HUD at the screen edges** (`src/ui/Hud.ts`, `src/style.css`). The HUD gets a
  `hud-cockpit` class while the camera is "Cockpit". The lap / race / endless panel is scaled to
  0.72 and pinned to the top-left corner; the speed / rpm / gear cluster (same elements) moves
  under the minimap in the top-right corner and is shrunk (250 px wide, 46 px speed, 40 px gear
  box). Nothing sits over the dash, switch panel, telltales, centre data screen or the door.
  Chase and hood HUD are unchanged.
- **Interior shading** (`src/vehicles/CarModel.ts`). Interior parts now receive the exterior
  shell's sun shadow (roof, pillars, wing) but do not cast shadows themselves, so the cabin is
  shaded and the under-dash and footwell areas go dark. No shadow acne stripes (those came from
  interior self-shadowing).
- **Telltale labels fit their cells**: long labels (ENGINE 55 %, HANDBRAKE) are measured and the
  font shrinks if needed, so the strip never overlaps.
- **Shots**: all 24 per-car cockpit shots re-rendered; new `cockpit_telltales.png` (TC OFF, ABS
  OFF, PIT LIMIT, ENGINE 55 %, HANDBRAKE, gear N), `cockpit_night.png` (22:30 clear) and
  `cockpit_rain.png` (10:30 heavy rain); `coast/alpine/forest/desert/urban_cockpit.png` and
  `endless_highway/mountain/scenic_cockpit.png` re-rendered with the new interior. `scripts/shots.mjs`
  has a `--cockpit-only` flag for the circuit/endless blocks.
- **Checks**: `npm run typecheck` pass, `npm run build` pass, race harness identical to turn 21
  (Sovereign 55.02 / 55.40 s, AMG 52.06 / 52.04 s, McLaren 51.87 / 51.81 s, race winner R. VEGA,
  player P6, 0 DNF, spread 5.01 s).

## GT3 cockpit interiors and live gauges (turn 21)

Scope: cockpit interior, instrument displays and the cockpit camera aim only. Exterior bodies, aero,
wheels, liveries, handling, physics constants, scenery and audio are unchanged. The only part outside
the cockpit that changed is the old road-car "roll hoop visible through the glass" (it sat in the
cabin of the mid-engine cars and blocked the driver's eye after the eye point moved); the GT3 cars
now use the FIA cage instead and the road-car hoop is kept for non-GT3 bodies only.

- **Every car gets a full stripped GT3 cockpit** (`src/vehicles/CarModel.ts`, built from `CockpitSpec`
  in `src/vehicles/CarConfig.ts` / `src/vehicles/cars.ts`): floor, front firewall and centre tunnel;
  shaped dash (low dash + tunnel for the mid-engine cars, full-width dash for the front-engine cars);
  binnacle pod on the dash in front of the driver; instrument cluster; shift-light LED strip on the
  pod lip; telltale strip (TC, ABS, PIT LIMIT, ENGINE, HANDBRAKE); centre switch panel with four
  labelled toggle switches and printed labels (IGN, LIGHTS, PIT, TC) plus 3D toggles; centre data
  screen (THR / BRK / STEER live bars); passenger-side air vents; steering column, quick-release
  collar and a racing wheel (flat-bottom or round) with three spokes, a centre marker, six buttons
  and two shift paddles that turns with the steering input; sequential shifter on the tunnel; pedals;
  one bucket seat on the driver side with head/shoulder cut-outs, padding, a 6-point harness in the
  car's accent colour and a buckle; FIA cage (main hoop + diagonal, harness bar, A-pillar bars with
  foam padding, roof side rails with foam, roof diagonal lying in the roof, rear stays, padded door
  X-bars); rear bulkhead/firewall behind the seats with trim line; door cards with carbon insert,
  window switch and pull strap; driver window safety net; headliner, A-pillar trims, sun strip,
  rear-view mirror housing aligned to the game's live rear-view mirror overlay (`fx/Mirrors.ts`),
  and a fire extinguisher in the passenger footwell.
- **Per-car variation** (dimensions come from the existing body profile; no exterior change):

  | Car | Eye (x, y, z) | Layout | Dash / cage / seat / accent | Cluster | Wheel |
  | --- | --- | --- | --- | --- | --- |
  | Aurelia V10 | -0.34, 0.96, 0.02 | low dash, mid-engine tunnel | 0x14161a / 0xb7bec6 / 0x15171a / 0xe8b81a | digital, 0-9000 rpm (redline 8500) | flat-bottom |
  | Kestrel R | -0.34, 1.03, 0.08 | full dash | 0x16171a / 0xe4e7ea / 0x1a1b1f / 0xc21f2a | analogue tach 0-8000 (redline 7200) + speed 0-320 + gear window | round |
  | Hikari RS | -0.34, 1.05, 0.48 | full dash | 0x0e1014 / 0x1f4fa8 / 0x14161a / 0xd42a1e | digital, 0-8000 rpm (redline 7100) | flat-bottom |
  | Vanguard V8 | -0.34, 1.03, 0.56 | full dash | 0x121316 / 0x30333a / 0x16171b / 0xe05a12 | analogue tach 0-7000 (redline 6400) + speed + gear window | round |
  | Zephyr S | -0.32, 0.94, 0.26 | low dash, mid-engine tunnel | 0x15171a / 0xc4c9cf / 0x141619 / 0xe8b81a | digital, 0-8000 rpm (redline 7500) | round |
  | Sovereign GT | -0.34, 1.01, 0.50 | full dash | 0x14161a / 0xc9ced4 / 0x16181c / 0xd8e04a | analogue tach 0-8000 (redline 7200) + speed + gear window | flat-bottom |
  | Mercedes-AMG GT3 | -0.35, 1.02, 0.66 | full dash | 0x101215 / 0xbfc5cb / 0x141619 / 0x12b3a6 | digital, 0-8000 rpm (redline 7500) | flat-bottom |
  | McLaren 720S GT3 | -0.34, 0.95, 0.06 | low dash, mid-engine tunnel | 0x121417 / 0x1d1f24 / 0x15171a / 0x45c4ff | digital, 0-8000 rpm (redline 7500) | round |

- **Gauges read the same live telemetry as the HUD.** `CarModel.update()` (called from
  `DriveSession`) reads, from the car object the HUD also reads: speed `car.speedAbs * 3.6` (km/h),
  rpm `car.drivetrain.rpm`, gear `car.drivetrain.gear` (drawn as `R`, `N` or the number the gearbox
  is actually in - the existing gearboxes keep 7-8 ratios on the old cars), limiter
  `car.drivetrain.limiter`, TC `car.setup.tc` + `car.tcActive`, ABS `car.setup.abs` + `car.absActive`,
  handbrake `car.handbrakeOn`, engine damage `condition.engine` (now passed through
  `setDamage(damage, engine)`; the telltale shows `ENGINE nn%` above 2 % and turns red above 40 %),
  and throttle/brake/steer for the centre data screen.
  Tach scale = `ceil((redline + 200) / 1000) * 1000` so the redline always sits on the dial; the red
  zone is drawn from `cfg.engine.redlineRpm`; needle angle = f(rpm or speed) clamped to the scale;
  shift LEDs start at 68 % of redline and step green (5) / amber (3) / red (2), all red when the
  limiter is active. Displays repaint only while the cockpit camera is active
  (`setCockpitLive(cameraMode === 2 && !road)`; AI cars are set to false) with a ~60 ms signature
  throttle. `model.cockpitState()` returns the last painted values for checks.
- **Cockpit camera**: stays at `cfg.body.cockpit.eye` with fov 66, now aimed 0.2 below horizontal
  (was 0.12) so the cluster and the top of the wheel are in frame; `cockpitLightBase` 2.6 / 1.6 ->
  1.7 / 1.0 because the interior is now detailed and shadowless.
- **Shot harness** (`scripts/shots.mjs`): new `cockpit` view group (default included):
  `cockpit_<car>_idle.png` (0 km/h, idle rpm, 1st gear), `cockpit_<car>_drive.png` (autopilot drive
  on the Coast start straight, ~96-111 km/h in gear 2-4) and `cockpit_<car>_binnacle.png` (cluster
  close-up, HUD hidden). Each shot logs HUD telemetry and `cockpitState()`.
- **Verification**: `npm run typecheck` pass, `npm run build` pass; harness numbers unchanged from
  turn 20 (see table below). Logged values: every car's dash state equals the HUD telemetry in the
  idle and drive shots, e.g. Sovereign idle 0 km/h / 900 rpm / gear 1 / redline 7200 / scale 8000 /
  TC on / ABS on; Sovereign drive 100 km/h (telemetry 100.1), 6258 rpm, gear 3, TC ACT;
  Kestrel 103 km/h (103.2), 5293 rpm, gear 4; Hikari 109 (108.5), 5117 rpm, gear 3; Vanguard 103
  (103.5), 4227 rpm, gear 3, TC on not active; Zephyr 96 (96.5), 5801 rpm, gear 3; AMG 100 (100.2),
  6488 rpm, gear 2; McLaren 100 (100.1), 6322 rpm, gear 2; Aurelia 111 (110.7), 6138 rpm, gear 3.
- **Faults found in the shot rounds and fixed**:
  1. Sun-shadow acne stripes on dashes, mirror and headliner -> interior meshes no longer cast or
     receive sun shadows.
  2. Steering column/quick-release and cage tubes looked overexposed white -> cockpit light lowered,
     cage/button materials made matte.
  3. The steering wheel sat too high: its rim covered the lower half of the cluster -> wheel lowered
     (`eyeY - 0.365`, then `-0.375`) and the cluster dials enlarged (tach r 0.072, speed 0.058).
  4. Analogue dial numbers overlapped and labels were hidden -> speed labels every 80 (0-320), tach
     labels 1..8, larger fonts, "RPM x1000" / "KM/H" captions moved up into the open centre of the dial.
  5. Telltale labels overflowed their cells ("HANDBRAKE") -> font size per label length; centre stack
     re-laid out (tell bar, switch panel, data screen and vents no longer overlap or sit behind the wheel).
  6. Binnacle pod side walls and bottom lip were 1.1 m deep slabs reaching back to the seat -> pod
     housing reduced to 0.13 m.
  7. A bright accent stripe across the whole view at the top of the windscreen -> removed the accent
     bar from the sun strip.
  8. A road-car roll hoop inside the glass cut across the driver's view on Aurelia / Kestrel / Zephyr /
     McLaren -> removed for GT3 bodies; the new roof diagonal lies in the roof plane.
  9. Rear-view mirror: the 3D housing did not line up with the live mirror overlay -> housing now sits
     exactly on the overlay plane (eye + (0, 0.105, -0.5)) and the live rear view fills it; dark matte
     glass when mirrors are off. Window-net texture density reduced to avoid moire.
  10. First drive shots left the track (straight-line pilot) -> inline Stanley-style pilot keeps the
      car on the Coast straight; all 8 drive shots are on track.
- **Still imperfect / not verified**: see `docs/CHECKLIST.md` (turn 21 section): on the Hikari the lower
  part of the digital display (rpm bar) is hidden behind the top of the steering wheel rim in the
  fixed cockpit view; the "REDLINE nnnn" caption on the analogue dials is partly covered by the pod
  lip in the close-ups (red redline ticks are visible); the binnacle close-up camera sits above the
  wheel so the pod lip crosses the bottom of the dials; the game's live door-mirror overlays
  (`fx/Mirrors.ts`) still float at the screen edges on some cars; circuit cockpit shots other than
  Coast were not re-rendered; TC OFF / ABS OFF / pit limiter / handbrake / engine damage telltale
  states are implemented but were not captured in a screenshot; night and rain cockpit views were
  not checked.

### Harness numbers (this build)

| Check | Result |
| --- | --- |
| Solo Coast expert, Sovereign GT, 2 laps, seed 777 | 55.02 s / 55.40 s, best 55.02 s, avg 55.21 s, top 208 km/h, 0 resets, 0 off-track |
| Solo Coast expert, Mercedes-AMG GT3, 2 laps, seed 777 | 52.06 s / 52.04 s, best 52.04 s, avg 52.05 s, top 207 km/h, 0 resets, 0 off-track |
| Solo Coast expert, McLaren 720S GT3, 2 laps, seed 777 | 51.87 s / 51.81 s, best 51.81 s, avg 51.84 s, top 208 km/h, 0 resets, 0 off-track |
| Coast 2-lap race, player Sovereign GT | winner R. VEGA (Aurelia, 112.18 s), player P6 (117.19 s), 6 finishers, 0 DNF, spread 5.01 s, top 192 km/h |
| Penalty test (Forest) | 2 penalties, +1 s each, flash shown, hit at 13.99 s, 21.07 s run, max lateral 6.38 m, final 5 km/h |
| Qualifying + points | order ai1, ai2, player, ai3, ai4, ai5 (player P3); points 10/8/6/5/4/3; race 2 order ai1..ai5, player P6 |
| Typecheck / build | `npm run typecheck` pass, `npm run build` pass |

The numbers are identical to turn 20, so handling and physics are unchanged.


## GT3 conversion (turn 20)

- **Six road cars rebuilt as GT3 racers; two new GT3 cars added**: Mercedes-AMG GT3 (`amg`, save id
  `amg`) and McLaren 720S GT3 (`mclaren`, save id `mclaren`). Save ids, names, classes, garage slots
  and all physics of the six existing cars are unchanged; visual dimensions come from the new
  `body.visualWidth` / `visualTrackFront` / `visualTrackRear` / `archPad` / `archFlare` / `gt3`
  overrides, so handling is not touched. `RaceSession.CAR_IDS` and `EngineAudio` know the two new
  cars; each has a distinct garage colour (white/teal AMG, orange/black McLaren).
- **Mapping and dimensions actually used** (body profile length, `visualWidth`, track overrides,
  modelled roof height):

  | Car (id) | Real GT3 reference | Length | Width | Height | Track F / R | Wheelbase (physics) | Mass (physics) | Layout |
  | --- | --- | --- | --- | --- | --- | --- | --- | --- |
  | Aurelia V10 (`aurelia`) | Lamborghini Huracán GT3 EVO2 | 4.55 m | 2.02 m | 1.15 m | 1.70 / 1.66 | 2.70 (real 2.648) | 1505 kg (real dry 1230) | mid-engine RWD |
  | Kestrel R (`kestrel`) | Porsche 911 GT3 R (992) | 4.62 m | 2.04 m | 1.24 m | 1.72 / 1.68 | 2.45 (real 2.507) | 1460 kg | rear-engine RWD |
  | Hikari RS (`hikari`) | BMW M4 GT3 | 4.79 m | 2.02 m | 1.30 m | 1.72 / 1.68 | 2.70 (real 2.857) | 1520 kg (BoP 1288) | RWD body (drivetrain code still AWD) |
  | Vanguard V8 (`vanguard`) | Ford Mustang GT3 | 4.80 m | 2.03 m | 1.28 m | 1.72 / 1.68 | 2.82 | 1560 kg (BoP ~1300) | front-engine RWD |
  | Zephyr S (`zephyr`) | Audi R8 LMS GT3 evo II | 4.60 m | 1.997 m | 1.16 m | 1.68 / 1.65 | 2.35 | 860 kg (real dry 1235) | front-mid layout kept (drivetrain code still FWD) |
  | Sovereign GT (`sovereign`) | Aston Martin Vantage GT3 (2024) | 4.55 m | 2.03 m | 1.22 m | 1.72 / 1.68 | 2.75 (real 2.769) | 1480 kg (real dry 1265) | front-engine RWD |
  | Mercedes-AMG GT3 (`amg`) | Mercedes-AMG GT3 Evo | 4.75 m | 2.049 m | 1.238 m | 1.74 / 1.71 | 2.628 | 1285 kg | front-engine RWD, 54/46, CoG 0.45 m |
  | McLaren 720S GT3 (`mclaren`) | McLaren 720S GT3 Evo | 4.59 m | 2.04 m | 1.196 m | 1.745 / 1.716 | 2.67 | 1250 kg | mid-engine RWD, 43/57, CoG 0.42 m |

  The six existing cars keep their original physics wheelbase, mass, weight distribution and
  drivetrain; body profiles are placed relative to the existing physics layout (the Zephyr body
  sits rear-shifted on its 2.35 m physics wheelbase). Only the visual track and width are new.
- **GT3 aero on every car (`src/vehicles/CarModel.ts`)**: swan-neck rear wing (carbon main plane,
  two curved extruded pylons that mount on the top surface of the wing, endplates painted in the
  livery trim colour), front splitter with end fences and lip, dive planes/canards, wide low grille
  with mesh (AMG gets the big three-pointed star panel, Hikari a split kidney grille), vented bonnet
  with louvres (flush with the smoothed shell top), extended side skirts with a trim blade, roof
  scoop on the Huracán / 911 / R8 / McLaren, thin-stalk mirrors, rear diffuser with vertical
  strakes, rain light, quick-release bonnet and boot pins, front and rear tow straps, twin exhausts.
- **Wheels (`src/vehicles/wheel.ts`)**: existing lathe/instancing architecture extended with a
  `slick` mode: flat tread with square shoulders, 18 in rim (rimR = 0.64 R), one big centre-lock
  nut, canvas sidewall lettering (`VELOCITY`), no grooves. Designs: centreLock (Aurelia), multi
  (Kestrel), turbine (Hikari), five (Vanguard), mesh (Zephyr), dish (Sovereign), new `split` (AMG)
  and new `aero` (McLaren).
- **Liveries (`src/vehicles/cars.ts`, canvas decals in `CarModel.ts`)**: original team-style colours
  with a big number panel on both doors, bonnet and rear deck (plus roof panel on cars without a
  scoop), roof and nose stripes, coloured mirrors, calipers and wing endplates. Numbers: Aurelia
  63, Kestrel 91, Hikari 46, Vanguard 64, Zephyr 32, Sovereign 77, AMG 88, McLaren 59; all verified
  readable in the chase-camera shots.
- **Screenshot harness (`scripts/shots.mjs`, `GarageScene.setOrtho`)**: orthographic
  `side`, `front`, `rear34` and `top` views for all eight cars, plus a per-car chase shot
  (`chase_<id>.png`) on the Coast circuit; `--views=garage,ortho,chase` filters groups, `--only`
  still selects cars/circuits.
- **Docs**: `docs/CHECKLIST.md` gets the GT3 mapping table, shot review notes and harness results;
  `docs/SHOTS.md` and the README car table are updated.
- **Unchanged**: physics, AI, handling, cockpit interior, scenery, UI. Hikari and Zephyr keep their
  AWD / FWD drivetrain code for now; only the look and body are GT3. Cars are not equal yet (AMG
  52.0 s, McLaren 51.8 s, Sovereign 55.0 s solo Coast expert).

# Velocity — Release notes (Pacific Coastal scenery rebuild)

## Pacific Coastal scenery (shared systems, coast switched on)

- **Ground materials (`src/fx/procTextures.ts`, `src/tracks/Track.ts`)**: procedural asphalt (fine grain + bump, repair patches, tar seams, racing-line rubber, slight road crown), and a sampled ground splat for the coast terrain: grass, dirt, sand, gravel and banded cliff rock, blended by slope, height above the sea and noise (textures tile at two scales). Medium+ preset; Low keeps the plain material.
- **Kerbs and edges**: raised chamfered kerb blocks with worn red/white paint, worn painted edge lines, gravel run-off strip and grass verge with their own materials. Collider layout is unchanged.
- **Trackside furniture (`src/tracks/TracksideDetail.ts`)**: W-beam Armco with posts and bolts, concrete retaining wall with panel joints and stains, catch fencing, modelled marshal posts, braking and distance boards and sponsor boards with readable text at real scale, and a lattice start gantry with light pods and a banner.
- **Grandstands and crowd**: modelled tiers, bucket seats, roof, trusses and back wall, plus an instanced seated crowd (shirt / skin colours). The old crowd texture is removed for every circuit.
- **Coast (`src/fx/CoastScenery.ts`, `Track.coastProfile`)**: cliff-top highway with a terrace, cliff, beach and rock shore; a sea shader with moving waves, depth colour, shore foam and sun glint driven by the existing time of day and weather; distant headlands and haze.
- **Vegetation (`src/tracks/vegetation.ts`)**: modelled palms, cypress, coastal pines and oaks (trunk, branches, leaf crowns), bushes, grass tufts and rocks, instanced and swaying in the wind.
- **Unchanged**: physics, AI, car handling, HUD, car models, other four circuits and the endless modes. Race harness: solo Coast expert 54.15 / 54.43 s, 0 resets; penalty test 2 penalties at 23.41 s; Coast 2-lap race winner R. VEGA, player P6, 0 DNF.

# Velocity — Release notes (Stage 1 of the realism overhaul: wheels, car bodies, civilians)

## Stage 1 changes

- **Screenshot harness (`npm run shots`)**: renders the built game at 1280x720 in headless
  Chromium with SwiftShader WebGL and writes PNGs to `docs/shots/`. Garage shots for all six
  cars (front 3/4, side, rear 3/4, low front), every circuit (chase, close, cockpit, hood,
  orbit, parked civilians; Coast adds highway traffic) and the three endless modes. The PNGs
  were read and judged; see `docs/SHOTS.md`.
- **Wheels (`src/vehicles/wheel.ts`)**: each wheel is a procedural mesh — lathed tyre with
  rounded shoulders and grooves, sidewall, rim barrel and lip, 3D prism spokes, hub with centre
  cap and lug nuts (or a centre-lock hex), brake disc and caliper behind the spokes. Six designs
  by car: centre-lock (Aurelia), multi-spoke (Kestrel), turbine (Hikari), five-spoke (Vanguard),
  mesh (Zephyr), dish (Sovereign), garage mesh/dish override kept. The brake disc and caliper are
  a separate static instanced mesh, so they steer and camber with the wheel but do not spin.
  Wheels are instanced per axle (front/rear widths), mirrored on the left (Y flip), cambered
  (0.022 rad), and step with the physics. Front wheels steer; rear wheels spin only.
- **Car bodies (`src/vehicles/carBody.ts`, `CarModel.ts`, `cars.ts`)**: the single loft was
  replaced by a lower body shell (loft with wheel-arch cut-outs, shoulder crease, flared lips,
  sills, rounded nose/tail caps, open top deck over the cockpit for player cars), a separate
  greenhouse (roof panel, windscreen, side glass with B-pillars, rear glass, A/C pillars and
  roof rails, cowl trim), and separate parts: bonnet top patch with scoop (detachable), engine
  bay plate, splitter, diffuser, grille/intake meshes, headlights (lens + reflector + housing),
  tail lights (lens + housing), bumpers, mirrors (housing + stalk + glass + indicator), wings
  with end plates, exhaust tips, side intakes, shut lines, handles, fuel cap, wipers. Damage
  dents, detachable parts and mirror/cockpit eye hooks were updated for the new part list.
- **Cockpit**: dashboard with binnacle, two round dials with moving needles, centre screen,
  steering wheel with rim, three spokes and hub that turns with the steering, centre console
  with lever, seats with fitted headrests, door cards, headliner, A-pillar trims, rear-view
  mirror, footwell strip. The shell has no painted lid over the cabin now, so the interior is
  visible from the driver eye.
- **Civilian vehicles**: hatchback, saloon, van, small lorry and bus are built from the new
  body builder (lower shell with arches, pillars/roof, glass, bumpers, lights, mirrors, wheels
  with rims, truck cargo box) and merged into one vertex-coloured mesh per scene.
- **Civilian placement**: fixed the Coast side bug (sea is positive lateral) — traffic and
  parked cars now use the land side. A real two-lane coastal highway is built on the flat land
  shelf outside the barrier with edge lines and a dashed centre line; traffic drives on the
  tarmac in the correct lanes and direction. Parked cars sit on the terrain height
  (`Track.groundYAt`) outside the barrier/highway, rejected if over water or far from road
  level; the land shelf is widened 5.5 m for the highway and parking strip, and the land-side
  grandstand, marshal posts, street lamps and palms were moved off the carriageway. Other
  circuits park civilians in two rows behind the barrier on the ground, never on the road.
- **Regression harness**: solo Coast expert laps 54.15 / 54.43 s, 0 resets (unchanged);
  difficulty spread 58.817 / 55.450 / 54.042 / 54.150 s (8.6 %, unchanged); qualifying order
  ai1, ai2, player, ai3, ai4, ai5 (unchanged); `testPenalty('forest')` 2 penalties, +2 s, first
  at 23.41 s; Coast 2-lap race: 6 finishers, 0 DNF, winner R. VEGA, player P6 (previously
  recorded P5; solo pace, spread and grid are identical, the 2-lap pack race is chaotic).
- **Known gaps**: bodies still read as low-poly kit cars (thin pillars/roof frame, pointed
  nose, simple surfaces, flat paint); civilian shapes are crude; endless modes still have no
  AmbientLife traffic; HUD text does not appear in headless screenshots. See
  `docs/CHECKLIST.md` Stage 1.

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

## Stage 2 - Car bodies, civilians, cockpit and screenshot text

- Screenshot HUD text: the headless Chromium in the build VM had no fonts at all, so DOM and
  canvas text rendered empty. Barlow Semi Condensed (SIL OFL) is now bundled in
  `src/assets/fonts/`, wired through `@font-face`, preloaded before the game starts, and the
  screenshot harness sets `FONTCONFIG_FILE=scripts/fonts.conf`. HUD, minimap and dashboard
  readouts show text in `docs/shots`.
- Player cars: closed cabin shell (roof, A/B/C pillars, quarter panels, waistline) replaces the
  tube roll cage; glass sits in rubber seals; front end is flush with tucked splitter and
  recessed grille/intakes; tail has wraparound lamps, diffuser fins, integrated bumper and
  exhausts; wings are aerofoils with end plates and deck pylons; wider tyres with taller
  sidewalls and rim lip; shut lines are thin grooves; fuel flaps, wipers, plate recess, tow
  hooks, vents, badge and roll hoops added. All six profiles retuned.
- Wheels, steering, mirrors, damage/detachable parts and the cockpit camera still use the same
  part registry and part names.
- Cockpit: printed canvas gauge faces with ticks/numbers and red zones on 3D bezels.
- Civilian cars: closed cabin, framed glass, larger wheels flush in the arches, tucked
  bumpers, tail lamps with housings and corner wrap, neutral rim colour so the traffic tint
  only affects paint. Harness now takes side and 3/4 close-ups of all five kinds per circuit.
- Physics, AI and race logic are untouched.

## Stage 2b - One-piece body builder (new technique)

- New `src/vehicles/bodyShell.ts`: one continuous closed lofted body from nose to tail, cabin
  included. 20-point half cross-sections along the length (floor, sill, door, shoulder, glass
  zone, roof), mirrored and capped with rounded nose/tail surfaces; roofline smoothed and
  Catmull-Rom upsampled.
- Glass is cut out of that shell: windscreen, rear glass/hatch and side panes are holes in the
  surface. Glass panes sit 3.4 cm inside the openings with rubber seals. No separate cabin
  canopy, no painted frame tubes.
- Wheel arches are cut out of the same shell; the lip is a thick painted torus on the cut edge
  that grows out of the surface (no flare slabs).
- Player cars and all five civilian kinds use this builder. Civilian saloon/hatch boot lines
  flattened.
- Visual tyres are 5% larger with a sidewall bulge mesh at the contact patch (physics untouched).
- Harness adds orthographic side and front shots per car: `garage_<car>_ortho_side.png`,
  `garage_<car>_ortho_front.png` (UI hidden).
- Front/tail/detail parts moved to the rounded nose/tail, splitter tucked, bonnet patch lifted,
  wipers laid on the windscreen, side skirts tucked.
- Race harness re-run: solo Coast expert 54.15 / 54.36 s; difficulty spread 8.3 %; penalty test
  2 penalties @ 23.41 s; Coast 2-lap race winner R. VEGA, player P6; qualifying order unchanged.

## Stage 2c - Floating parts pass 1

- Glass seals are 8 mm and flush inside the cut; A/C pillars 32-40 cm, B pillar 13 cm.
- Shallow rounded nose/tail caps with full-width ends (no beak).
- Wheel arches cut with the centre test under a thicker lip (no black notches); smaller wells.
- Front splitter is a thin lip under the nose; slab bumper cover removed (part id kept).
- Tail lamps pulled inboard and flush, diffuser tucked under the floor, rear bumper strip flush.
- Wing: thicker aerofoil, slim pylons rooted in the deck, no T foot.
- Civilian bumpers and lamps pulled into the body.
- Re-shot: six garage sets (36 shots), coast set (17 shots), 0 page errors.
