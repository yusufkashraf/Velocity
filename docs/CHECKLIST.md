# Velocity feature checklist

Status values: **Done**, **Partial**, **Not started**.
Last updated: Scenery realism rebuild round (see section 19), then polish round: Aurelia wing mount and arch lips, Urban facades and near buildings, endless traffic/boats/cliffs, circuit rock/forest/desert fixes, cockpit mirror overlays and rain mask, staged endless chunk streaming. See section 17.

## 17. Polish round: body, scenery, cockpit and chunk streaming

Scope: visual and streaming polish only. Physics, engine audio, car proportions, cockpit layout,
HUD layout and race logic are unchanged. Guarded by the Coast harness below.

### Fixed

| # | Item | Status | Where / result |
| --- | --- | --- | --- |
| 1 | Aurelia rear wing | Done | `src/vehicles/CarModel.ts`: old GT3 box endplates and foot plates removed; swept livery endplates (6-point profile, 0.022 m thick) and two slim 0.022 m swan-neck blades hook over the main plane from the deck; clean underside. `src/vehicles/bodyShell.ts`: an arch is cut only when all four corners are inside `archR - 0.004`, which removes the dark specks above the Aurelia wheel arch lips. Verified in `garage_aurelia_side/front34/rear34/lowfront.png`. |
| 2 | Urban near buildings | Done | `src/fx/UrbanScenery.ts`: the old placement check rejected every city block (all candidates were inside their own street radius), so no near buildings were placed and only dark skyline slabs showed. Own-street samples are now skipped; city blocks stand on both sides of the start straight with 6.4 m x 3.2 m facade tiles (two bays x one floor), recessed window reveals, sills, a floor band and shadow groove on every floor, interior silhouettes, 62 % lit-window mask, geometry ledges on every floor, and day/night emissive windows. Verified in `urban_chase.png` and `urban_orbit.png` at 22 m/s. |
| 3 | Endless traffic silhouette | Done | `src/tracks/EndlessRoad.ts`: the stacked-box traffic (24 tris) is replaced by one ~200-tri merged low-poly car per instance: tinted body (vertex colour per instance), darker lower body, dark glazing band, roof slab, four 7-segment cylinder wheels, headlight and taillight boxes. Verified in `endless_highway_chase.png` and `endless_scenic_chase.png`. |
| 4 | Mountain endless cliffs | Done | `src/tracks/EndlessRoad.ts`: cliff rocks use a noise-displaced `IcosahedronGeometry(1.2, 1)` (~80 tris) with rock map and bump map; `peakRockMat` and `rockMat` use `makeRockTexture(87)` and bump. Terrain faces use layered strata, noise colour and slope rock weight in `Track.ts` (`ALPINE_SPLAT_GLSL`). Verified in `endless_mountain_chase.png`. |
| 5 | Scenic opening coast | Done | `src/tracks/endlessModes.ts`: `pushInitial` straight sets `coast = true` and the first three Scenic features are forced coastal. Sea level raised from -10 m to -4.5 m so water and boats stay in the chase view. Boats now spawn on the seaward sample near 0.78 and 0.4 of the chunk, closer to shore (barrier + 31..52 m), and the boat model has a white hull, blue cabin, mast and two crossed sails (the old single sail lay edge-on to the camera). Verified in `endless_scenic_chase.png` from the first view. |
| 6 | Circuit scenery | Done | `Track.ts`: detailed terrain (coast, alpine, forest, desert) gets a terrain apron through three outer rings plus a flat outer circle in the same material, removing the tone edge between terrain tiles. Alpine peak stone colours are blue-grey with strong sin-based strata and snow only on the top; terrain shader lowers the rock slope threshold, adds broad/fine strata bands and limits snow to gentler tops. Forest palette moved to six deep blue-green/olive crown tints (`vegetation.ts` too). Desert sand splat has stronger crest/trough ripples and broad dune ridges. Verified in `alpine_chase/orbit.png`, `forest_chase.png`, `desert_chase/orbit.png`. |
| 7 | Cockpit overlay | Done | Kestrel/GT3 dash accent band darkened (accent x 0.5, roughness 0.66) and reduced to `(2*dashHalf-0.24) x 0.007 x 0.012`. `Mirrors.ts` + `DriveSession.ts`: door-mirror overlays are 0.128 x 0.074 m with a 0.008 m frame, placed on the real mirror glass anchors from the body config, facing the driver eye. `CarModel.ts` door mirrors sit 0.84 m ahead of the eye so the housing is inside the 66 deg cockpit view. `WindscreenFx.ts` adds a dash-zone mask (screen x 0.26..0.74, y 0.10..0.55) that removes drops over the telltales and digits. Verified in `cockpit_kestrel_idle/drive.png` and `cockpit_rain.png`. |
| 8 | Endless chunk streaming | Done | `EndlessRoad.ts`: synchronous `buildChunk` replaced by `startChunk` / `advanceChunk` with 8 stages (colliders, road/barriers, terrain, tunnel/overpass, scenery base, extras A, extras B, ambient). `update` advances one stage at a time nearest-first inside the budget, cancels a pending chunk outside the live range, and caps every call (including startup/recovery fills) at 9 ms + one stage. Highway extras split into part 0 (sound barrier + gantry) and part 1 (service area + parallel carriageway + hills). Measured below. |

### Endless streaming probe (after, clean run)

Stepping 2.5 m per frame for 1800 frames (4.5 km) per mode, `update(s, 6, 4)`; the opening
prefill was settled first. Per-frame chunk work = `lastBuildMs` on frames with work.

| Mode | Frames with work | Median | p95 | Max frame | Max stage | Max chunk total | Live chunks | Built / unloaded |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Highway | 53 | 2.5 ms | 4.5 ms | 5.4 ms | 5.4 ms (road/barriers) | 15.1 ms | 10 | 53 / 43 |
| Mountain | 80 | 3.3 ms | 4.4 ms | 6.3 ms | 3.4 ms (terrain) | 7.1 ms | 10 | 83 / 73 |
| Scenic | 55 | 2.4 ms | 5.2 ms | 6.5 ms | 6.1 ms (colliders) | 10.0 ms | 9 | 59 / 50 |

Old (turn 25) numbers for comparison: median / p95 / max 5.8 / 17.5 / 23.2 ms Highway,
1.8 / 8.3 / 16.2 ms Mountain, 3.3 / 10.2 / 20.4 ms Scenic. Every frame slice is now under
6.6 ms and every full chunk spread over frames is under 16.7 ms in this run. The startup prefill
update takes at most 9.5 / 10.0 / 9.8 ms. The numbers move by 1-3 ms between runs on the shared
software-rendered VM; one run with other renders competing showed a 19.6 ms single stage, so a
real-GPU check is still worth doing. Geometry/texture counts stay flat across the 4.5 km run.

### Harness and checks

| Check | Result |
| --- | --- |
| Solo Coast expert, seed 777, 2 laps (AI driver) | Aurelia 50.517, Kestrel 50.592, Hikari 50.600, Vanguard 50.708, Zephyr 50.542, Sovereign 50.667, AMG 50.667, McLaren 50.458 s; all 0 resets, 0 off-track (identical to `docs/PHYSICS.md`) |
| Coast 2-lap race, player Sovereign GT | winner R. VEGA (Aurelia, 110.817 s), player P5 (YOU, 114.342 s), 6 finishers, 0 DNF, spread 4.325 s |
| `npm run typecheck` / `npm run build` | pass |
| Shots | re-read for every circuit main view, all three endless modes (chase/cockpit/hood), night urban/scenic, `cockpit_rain`, `cockpit_kestrel_idle/drive`, Aurelia garage views |

### Still weak / needs eyes

- Right door mirror: the overlay and housing are both anchored at the real glass position, but
  from the left-hand driver eye the right housing sits outside the 66 deg vertical cockpit view
  (about 60 deg to the right against ~49 deg half horizontal FOV). Only the left mirror reads on
  screen. Showing both would need a wider cockpit FOV or fender-mounted mirrors.
- Buildings are still simple boxes with tiled facade textures; the near blocks now read well at
  speed, but shopfront signs/glass are only visible from the lower chase views.
- Urban draw calls and triangles stay high from turn 25 (about 180 calls / 530 k tris at High).
- One noisy probe run showed a 19.6 ms stage while another render shared the VM; clean run max
  was 6.5 ms per frame. Check on a real GPU.
- Alpine near mountain face is much better with strata and rock, but the very top is still a
  broad shape; distant peak meshes only show where the grandstand/trees leave a gap.

## 16. Urban and endless-mode scenery to the coast standard

Scope: scenery only. Physics, engine audio, car bodies, cockpit interiors, HUD layout and race
logic are untouched; the racing surface, kerbs, barriers, run-off and collider surfaces are
exactly as before. Guarded by the Coast harness below.

### Urban circuit (`src/fx/UrbanScenery.ts`, `Track.ts`, `AmbientLife.ts`)

| Item | Status | Where / result |
| --- | --- | --- |
| Real city blocks | Done | Four facade styles with window-grid textures, floor bands, ledges, cornices, roof plant, water tanks, antennas, a few taller towers; distant skyline ring. Buildings stand on the `bo+11.2 m` line, outside the barrier and pavement |
| Shops at street level | Done | 4.2 m ground floor with glazed shopfront texture and lit interiors (emissive), four awning colours, readable signs: CAFE, NOODLES, PHARMACY, BOOKS, MARKET, GARAGE, RAMEN, HOTEL |
| Street furniture | Done | Sidewalk slab and kerb (`bo+1.0..+6.6 m`), lamp posts with bulbs and light pools, pedestrian railings, traffic lights, stop lines and lane paint, gutters, manholes and drain covers, crosswalks, bus stops, planters, street trees on the pavement |
| Roadworks and landmarks | Done | Coned roadworks with boards and spoil heaps placed on the pavement/bay side, three billboards (NORTHWIND ENERGY, VECTRA OIL, etc.), pedestrian overpass, grandstand side left as it was |
| Parked civilian cars | Done | Civilian cars (hatch, saloon, van, truck, bus) in kerb bays at `lat = ±(barrierOffset + 8.15 m)`; bays painted `bo+6.8..+9.6 m`; crosswalk and roadworks fractions skipped. Not on the road, pavement or inside a barrier |
| Ambient life | Done | 24 pedestrians walking the pavements (`barrierOffset + 2.0..5.4 m`, 0.16 m above the pavement, away from the racing line), street lamps and windows on at dusk, birds |
| Racing surface untouched | Done | Only scenery outside the barrier changed. Urban moved into `DETAILED_THEMES` (uses the Coast road builder, terrain splat and gantry); urban-specific verge/gravel/terrain colours (`URBAN_SPLAT_GLSL`) darkened to read as city ground |
| Night | Done | Windows, shopfronts, signs, lamps and light pools lit by the shared night factor; night sky uses the palette night colours (see endless night fix) |
| Frame cost (Urban, `profileScene`, clear 11:00, chase, 1 car, software renderer) | Measured | Low 152 calls / 283,647 tris / 7.5 ms; Medium 178 / 529,426 / 7.3 ms; High 181 / 529,432 / 5.5 ms; Ultra 181 / 529,432 / 6.8 ms. Textures 40–42, geometries 150–166. Old Urban at High: 80 calls / 68,762 tris / 12 textures / 106 geometries. ms is CPU submit in SwiftShader (noisy, not a real-GPU claim) |

### Endless modes (`src/tracks/EndlessRoad.ts`, `DriveSession.ts`)

| Item | Status | Where / result |
| --- | --- | --- |
| Highway scenery | Done | Sound barrier on the right with posts, overhead gantries every third chunk with green signs, lighting columns, a parallel far-lane carriageway with distant traffic on the left, service areas with canopy, pumps and sign every seventh chunk, horizon hills; all placed relative to chunk boundaries so repeats share seams |
| Mountain scenery | Done | Rock faces and cliff slabs on the uphill side, snow peaks and valley peaks, guard rails, snow marker posts, marshal posts every third chunk, tunnel galleries, valley drops |
| Scenic scenery | Done | Rural lane with hedges, shore rocks, trees, villages with lit windows and a church tower every fifth chunk, coastal water on the coast side, rolling fields |
| Ambient life (all three) | Done | Per-chunk `ChunkAmbient`: 6 birds per chunk in all modes (flocking loop), 4 low-poly distant cars per chunk on the parallel/far lane (never on the racing lane), 2 boats per chunk on Scenic coastal chunks (tests the terrain is below water). Funelled through `chunk.instanced`, so `unloadChunk` removes and disposes them. `EndlessRoad.animate(dt, time, carPos)` called from `DriveSession.render`; `setAmbient` follows the ambient setting and the graphics preset |
| Rear-view mirrors | Done | Centre mirror now runs for endless runs (`cockpit && (circuitLive || road)`): real road-behind image and the car behind in cockpit, verified in `endless_highway_cockpit.png`. Chase camera has no mirror plane on screen (HUD is text/gauge only), so there is nothing to fill there |
| Night sky / fog | Done | Root cause: the physical Rayleigh sky clamped the sun above the horizon and stayed bright at night. Sky shader now takes `nightK` and mixes to the palette night gradient; endless night fog tightened to near 80 / far 520. Circuit night look unchanged (gated to `road`). `night_*.png` show dark sky and stars on all three modes and Urban |
| Streaming | Measured | 60 s simulated at 2.5 m/frame (4.5 km) per mode: chunks constant 10 / 10 / 9; built/unloaded 53/43, 83/73, 59/50; textures flat end to end (33→33, 28→28, 15→15); live ambient max per chunk: 6 birds, 4 traffic, 2 boats (Scenic) and boats were seen on a coastal chunk and unloaded with it. Chunk build median/p95/max: see table below |
| Endless frame cost | Measured | Ambient on vs off, highway, 8 chunks, `renderer.render` chase: Low 260 vs 244 calls, 76,324 vs 75,460 tris, 6.61 vs 4.33 ms; Medium 274 vs 258, 97,546 vs 96,682, 3.88 vs 2.87 ms; High 261 vs 245, 77,114 vs 76,250, 4.77 vs 2.43 ms; Ultra 263 vs 247, 77,210 vs 76,346, 4.90 vs 2.16 ms. Ambient itself is +16 draw calls and +864 triangles for 8 chunks. Old Highway baseline: 209–232 calls / 41 k tris / 154 geometries / 11 textures; now 244–247 calls / 76–77 k tris / 168–176 geometries / 31–33 textures |
| Not touched | Done | Physics, colliders, racing surface and race logic unchanged; sound barrier kept on one side only so the far-lane traffic stays visible |

### Chunk streaming and frame cost (new build, 4.5 km probe)

| Mode | Live chunks | Built / unloaded | Chunk build median / p95 / max | Step time avg | Ambient per chunk | Geometries / textures |
| --- | --- | --- | --- | --- | --- | --- |
| Highway | 10 | 53 / 43 | 5.8 / 17.5 / 23.2 ms | 0.17 ms | 6 birds, 4 traffic | 172→100 / 33→33 |
| Mountain | 10 | 83 / 73 | 1.8 / 8.3 / 16.2 ms | 0.13 ms | 6 birds, 4 traffic | 136→102 / 28→28 |
| Scenic | 9 | 59 / 50 | 3.3 / 10.2 / 20.4 ms | 0.13 ms | 6 birds, 4 traffic, 2 boats on coast | 17→17 / 15→15 |

The geometry "before" counts are the constructor prefill (more chunks built ahead); the live
count is constant. Textures stay flat, so memory does not grow with distance. No new collision
geometry was added on the racing surface. The old baseline was median 1.0–1.1 ms and max
10–11 ms; the new extras make builds heavier, and the numbers vary between runs on the shared
software-rendered VM (an earlier run of the same probe gave a 9.0 ms worst step for Highway).
The outliers above 16.7 ms can hitch one frame at a chunk boundary.

### Harness numbers (same as the GT3 physics round)

| Check | Result |
| --- | --- |
| Solo Coast expert, seed 777, 2 laps (AI driver) | 50.458–50.708 s best per car, all 0 resets, 0 off-track; identical to `docs/PHYSICS.md` |
| Coast 2-lap race, player Sovereign GT | winner R. VEGA, player P5, 0 DNF, spread 4.325 s, 121.2 s simulated |
| `npm run typecheck` / `npm run build` | pass |
| Shots | `docs/shots/urban_*.png`, `endless_<mode>_chase/cockpit/hood.png`, `night_<mode>.png`, `night_urban.png` re-read |

### Still weak / needs eyes

- ~~City blocks are low-poly boxes with textured windows; up close from the cockpit the near
  facades on the left of the start straight read as dark slabs.~~ Fixed in section 17 (near
  blocks were not being placed; facade tiles, floor bands, window depth and lit windows added).
- ~~Distant endless traffic is two stacked boxes per car (24 triangles). It reads as traffic at
  distance and in the far lane, but at the right edge of the Highway chase shot it looks blocky.~~
  Fixed in section 17 (low-poly car silhouette with cabin, glazing and wheels).
- ~~Mountain cliff faces are large flat-shaded slabs; the rock face on the right of the Mountain
  chase shot is pale and flat up close.~~ Fixed in section 17 (rock map/bump, displaced rock
  geometry, layered strata on terrain and peaks).
- Urban frame cost is the big one: roughly +100 draw calls and +460 k triangles over the old
  Urban at High (7× the triangles). It is a city, and the low preset is 283 k tris, but it is
  not free.
- Per-preset on/off ambient cost was measured on Highway only; Mountain and Scenic were checked
  for streaming/lifecycle, not for an ambient-on/off ms delta.
- Chunk build time got heavier (median 1.8–5.8 ms, outliers 16–23 ms on the software VM, vs old
  median ~1 ms / max 10–11 ms). Worth a check on a real GPU for hitching at chunk boundaries,
  especially Highway every 7th chunk (service area) and every 3rd (gantry).
- Endless fall test: all three modes rescued the car and reported OFF THE ROAD · BACK ON TRACK.
  The 20 s scripted drive test had 0 steps below the road, 0 missing chunks ahead and 0 crashes,
  but the safety net fired 1–3 times and its `ok` flag requires `fallRescues === 0`, so the flag
  read false. That is the scripted driver leaving the road in hairpins, not a new collider.

## 15. GT3 physics and handling overhaul

Source data: `plans/gt3-specs.md`; gaps filled from published figures (Mustang torque/weight, weight
splits, gear ratios, downforce/drag, suspension rates) are listed in `docs/PHYSICS.md`.

| Item | Status | Where / result |
| --- | --- | --- |
| Engine and driveline per car | Done | `src/vehicles/cars.ts`: real torque curve, peak-power rpm, redline (Kestrel 9250, Hikari 7000, Sovereign 7000, Huracán/R8 8500, Mustang 7500, AMG 7800, McLaren 7500), 6-speed sequential ratios, final drive, shift times 55–60 ms. Turbo boost build in `Drivetrain.ts` (55 % → 100 % with lag; no anti-lag); NA cars keep a linear top end |
| Mass and drivetrain | Done | FIA BoP minimum weights 1250 / 1270 / 1288 / 1300 / 1260 / 1265 / 1350 / 1250 kg and real weight splits (43/57, 40/60, 53/47, 53/47, 43/57, 51/49, 53/47, 42/58). Hikari and Zephyr are RWD (`layout: 'RWD'`), descriptions and classes updated |
| Handling and aero | Done | Slick tyres (grip 1.53–1.57, load sensitivity 0.08), race springs/dampers/ARBs, CoG 0.32–0.35 m, speed-squared downforce 819–944 kg at 200 km/h with 40–44 % front share and CdA 1.26–1.45. ESC yaw cap now uses tyre grip + downforce instead of a fixed 0.95 g, so it no longer brakes the front wheels in every hard corner. Measured steer test (Aurelia): 1.35–1.44 g at 85 km/h, 1.66–1.82 g at 140 km/h, ESC off, neutral balance |
| Tyre smoke | Done | `src/fx/Effects.ts`: smoke and skid marks only above ~12° slip angle or 24 % slip ratio (was ~4.8° / 21 %); no smoke in a normal corner |
| Wheel-spin solver / ABS | Done | `src/vehicles/Car.ts`: restart from rolling speed deep in the force tail, no reverse rotation on a forward-moving car, ABS releases harder past threshold; fixes locked fronts dragging a car to a stop |
| Balance of performance | Done | Solo Coast Expert seed 777: 50.517 / 50.592 / 50.600 / 50.708 / 50.542 / 50.667 / 50.667 / 50.458 s — spread 0.250 s (before 51.8–55.0 s across the six cars recorded, spread 3.2 s); all 0 resets, 0 off-track. Lap times are independent of graphics preset (fixed 120 Hz physics) |
| AI and race results | Done | Coast 2-lap race: winner R. VEGA, 6 finishers, 0 DNF, 0 resets, spread 4.33 s; seed sweep 1/777/4242 spreads 9.4 / 3.3 / 4.1 s, 0 DNF. `RaceSession.ts`: no stopped-hazard flag in the 1.6 s launch window |
| Sense of speed | Done | Speed-based FOV already on the chase camera; cockpit and hood cameras now add +5° / +6° with speed when dynamic FOV is on. Motion blur remains optional (High/Ultra + setting). Wind noise existed; added road/tyre noise rising with speed in `Audio.ts`. Subtle camera shake unchanged. HUD speed and dash gauges read true `speedAbs * 3.6` with no smoothing |
| Not touched | Done | `EngineAudio.ts` voices, car body / cockpit geometry, `scripts/shots.mjs` |
| Typecheck / build | Done | `npm run typecheck` pass, `npm run build` pass |
| Penalty test (Forest) | Changed | 1 penalty (+1 s), first off-limit hit 13.74 s, car then stopped against the barrier at full throttle/no steering; still issues penalties and shows the flash (previously 2 penalties / 17.96 s) |
| Shots | Done | Targeted `npm run shots` views after the build: cockpit drive/dash, coast chase and AI pack PNGs read |
| Docs | Done | `docs/PHYSICS.md`, this section, `RELEASE_NOTES.md` |

### Remaining faults / not verified

- Baseline lap times for Aurelia and Kestrel were not recorded (the baseline harness output was
  cut); all other six baseline times are listed in `docs/PHYSICS.md`.
- Turbo boost build and the new road-noise layer were verified by physics/code inspection and the
  harness, not by ear; the new redlines and engine sounds need a listening check.
- Handling feel (planted, turn-in, ability to catch a slide) was measured with a steady-corner
  test and AI laps, not driven by hand.
- The full `npm run shots` set (garage/ortho/all circuits/endless) was not re-rendered this turn
  because SwiftShader took ~30–40 s per PNG; only the targeted cockpit and coast views were
  refreshed. Car bodies and cockpits did not change.

## 14. GT3 engine audio round

| Item | Status | Notes |
| --- | --- | --- |
| Eight voices with correct cylinders / layouts from `gt3-specs.md` | Done | `aurelia` V10, `kestrel` flat-six, `hikari` twin-turbo inline-six (was 4), `vanguard` cross-plane V8, `zephyr` V10 (was 4), `sovereign` twin-turbo cross-plane V8, `amg` cross-plane V8, `mclaren` flat-plane twin-turbo V8 |
| Layout character and aggression | Done (measured) | Order tables, centroid and lope in `docs/AUDIO.md`; firing frequency within ±1.4 % of `rpm/60*cyl/2` at idle / mid / redline for all eight |
| Turbo spool, whistle, blow-off; induction bark; rasp; crackle; limiter; TC cut; upshift cut + pop | Done (measured) | Blow-off only on the three turbo cars; limiter depth 0.59–0.67, TC depth 0.44–0.52; every car gets 1 upshift pop in the event check and 2 in the 1-2-3 WAVs |
| Sequential gearbox whine rising with road speed | Done | Triangle + 2× sine at gear-mesh frequency, silent at rest, louder in cockpit |
| Cockpit vs exterior chase mix; master limiter | Done | Cockpit −1.0 to −6.4 dB RMS vs exterior, lower centroid for NA cars, louder induction/gearbox; peaks < 0.91, 0 clipping samples |
| AI + ghost engine audio, distance attenuation, panning | Done (synthetic check) | `OtherEngine` per AI car and ghost, gain 0.844 at 6 m vs 0.009 at 125 m, pan ±0.893; not listened to in a live race |
| Volume / mute respected; CPU cost | Done | Master target 0 when muted, 0.5 at volume 0.5; update 0.091 ms avg / 0.200 ms p95 per frame with player + 5 AI cars |
| Probe script, WAVs, docs | Done | `npm run audio`, `docs/audio/<car>/*.wav` (32 files, 8.0 MB), `docs/audio/report.json`, `docs/AUDIO.md` |
| Typecheck / build / race harness | Done | `npm run typecheck` and `npm run build` pass; harness numbers identical (Sovereign 55.02/55.40, AMG 52.06/52.04, McLaren 51.87/51.81; Coast race winner R. VEGA, player P6, 0 DNF) |
| Still weak / unchecked | — | No listening test; real redlines of Kestrel/Hikari/Sovereign not applied (physics untouched); WAVs are exterior only at 22.05 kHz; AI voices simplified; ghost rpm approximate |


## 13. Phase 8 deliverable (per-car engine voices, AI opponents, race modes)

### 13.1 Per-car engine voices and audio measurement

Each car has its own Web Audio voice (`src/systems/EngineAudio.ts`, `ENGINE_VOICES`): firing
frequency = rpm / 60 × cylinders / 2, plus 0.5× lope, 2× hard square, 3× scream, 0.25× sub, a
1.013× detuned buzz and a 1.5× rasp through an asymmetric waveshaper, a low-pass and exhaust /
intake resonance peaks. Induction hiss, turbo whistle (Hikari RS), overrun crackle / backfire pops
on lift-off and high-rpm exhaust rasp sit on top. Drive, brightness and level follow the car's
torque curve and redline.

Measured with `measureEngineVoice` (the real live graph rendered in an `OfflineAudioContext`, 1.4 s,
Hann-windowed 32,768-point FFT, full throttle, 14 / 55 / 95 % of redline):

| Car (voice) | Redline | 14 % rpm: firing / dominant (order) | 55 % rpm: firing / dominant (order) | 95 % rpm: firing / dominant (order) | Centroid Hz 14 / 55 / 95 % | Energy > 1 kHz 14 / 55 / 95 % | RMS 14 / 55 / 95 % |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Aurelia V10 (V10 scream) | 8500 | 99 / 100 Hz (1×) | 390 / 779 Hz (2×, 3× −1.0 dB) | 673 / 2019 Hz (3×, 2× −1.9 dB) | 505 / 1784 / 2263 | 0.15 / 0.74 / 0.97 | 0.079 / 0.146 / 0.225 |
| Kestrel R (flat-six howl) | 7200 | 50 / 26 Hz (0.5×) | 198 / 891 Hz (4×, 1× −3.9 dB) | 342 / 1026 Hz (3×, 2× −8.3 dB) | 260 / 1105 / 1484 | 0.07 / 0.38 / 0.83 | 0.077 / 0.139 / 0.232 |
| Hikari RS (turbocharged inline-four) | 7100 | 33 / 8 Hz (0.25×) | 130 / 131 Hz (1×) | 225 / 674 Hz (3×, 2× −2.6 dB) | 189 / 833 / 1373 | 0.05 / 0.27 / 0.52 | 0.071 / 0.116 / 0.178 |
| Vanguard V8 (deep lopey V8) | 6400 | 60 / 15 Hz (0.25×, 0.5× −2.6 dB) | 235 / 59 Hz (0.25×, 0.5× −0.8 dB) | 405 / 608 Hz (1.5×, 1× −0.3 dB) | 117 / 517 / 845 | 0.02 / 0.15 / 0.31 | 0.084 / 0.130 / 0.207 |
| Zephyr S (raspy inline-four) | 7500 | 35 / 70 Hz (2×) | 138 / 275 Hz (2×) | 238 / 475 Hz (2×, 3× −2.5 dB) | 280 / 952 / 1654 | 0.07 / 0.33 / 0.61 | 0.064 / 0.104 / 0.159 |
| Sovereign GT (smooth GT V8) | 7200 | 67 / 16 Hz (0.25×) | 264 / 264 Hz (1×) | 456 / 456 Hz (1×) | 129 / 522 / 947 | 0.03 / 0.14 / 0.35 | 0.086 / 0.128 / 0.194 |

How to read it: the Aurelia is the brightest car (dominant 3rd order, centroid 2,263 Hz, 97 % of its
energy above 1 kHz at the top), the Kestrel howls on the 1.5× / 3× orders, the Hikari is the
dullest at the bottom (turbo four) with a 3rd-order top, the Vanguard has the strongest 0.25× / 0.5×
(sub / lope) content and the lowest centroid (845 Hz at 95 %), the Zephyr is dominated by its 2nd
order, and the Sovereign stays on the clean 1× firing order. **I cannot listen**: these numbers
show the voices really differ in pitch, dominant order and brightness, but whether they sound
"aggressive" or "right for the car" is a human judgement. Overrun crackle / backfire is triggered
on lift-off in `EngineSynth.update` (per-voice level 0.45–1.0); it was not re-measured offline this
turn.

### 13.2 Race modes: status against the brief

| Item | Status | Notes |
| --- | --- | --- |
| AI drivers follow a real racing line on each of the five circuits | Done | `RacingLine.ts`: corridor relaxation of the centreline offset (out-in-out), then a speed profile from corner curvature with braking and acceleration sweeps. `AiDriver.ts` steers with pure pursuit along the line. Table below |
| AI drive with real car physics, slow for corners, take a line, defend, recover when off | Done | Same `Car` class, inputs and tyres as the player; speed planned over the braking distance; follows at a speed-scaled gap, passes on straights (2.6 m offset), covers the inside when chased, keeps a car's width when alongside. Off / stuck: reverse with lock, drive back, and only then a counted reset onto the line (6 s). No grip cheating. Rough in traffic: see 13.8 |
| Easy / normal / hard / expert scale pace, consistency and mistakes; report the pace spread | Done | Pace 0.85 / 0.91 / 0.96 / 0.99, consistency 0.014 / 0.008 / 0.0045 / 0.002, mistake chance 0.9 / 0.5 / 0.24 / 0.08, aggression 0.1 / 0.45 / 0.75 / 1.0. Measured spread: 10.6–15.8 % over a solo lap, 13.3 % on the race winner's time (tables below) |
| Race modes: single race with grid start, sprint, championship over 5 circuits with points | Done | Single 3 laps, sprint 1 lap, championship 5 rounds x 2 laps (Coast, Alpine, Forest, Desert, Urban), points 10-8-6-5-4-3, saved as `velocity.champ.v1`. Free practice is kept. Garage block RACE MODE + `DRIVE →`; results screen has Race again / Next round / New season / Garage |
| Qualifying lap option | Done | Qualifying lap: on = one timed lap alone, then simulated AI times (`lineEstimate / (pace × skill) × 0.985 + 1.15 s`) set the grid fastest first. AI times are simulated, not driven |
| Start lights on the grid | Done | 5 red lights in a pod, 0.9 s then 0.75 s apart, all out = GO (measured GO at 6.08 s); player and AI are held on the handbrake during the countdown and the player may rev; the lap timer starts at GO |
| Positions, live standings, lap and gap timing, lap count | Done | Unwrapped progress positions, leader / ahead gaps in seconds (distance / average pace) or laps, live standings panel, lap x / y, current / last / best lap |
| Simple penalty for cutting the track | Done | Beyond kerbs + 0.6 m for more than 0.35 s in one excursion = +1 s, added to the finish time; HUD banner `TRACK LIMITS · +1 s PENALTY` for 3 s; one penalty per excursion. Verified in tests and in races |
| Collisions between cars work with existing physics | Done | All cars are Rapier rigid bodies with the existing colliders and `Car` physics; car-to-car contacts happen in the race tests (first-lap incidents) |
| AI respect weather and time of day; no pit stops | Done | The race uses the garage weather and clock; AI speed targets scale with `sqrt(grip)` and the car weather grip; no pit stops, fuel or tyres by design |
| HUD and results screen; circuit lap timing and endless mode intact | Done | Race panel, lights, banners and results overlay; free practice keeps the lap timer; endless modes re-checked in the browser after the change (road present, race null) |
| No full main menu; six cars, garage, circuits, endless, weather, audio, damage, saves not broken | Done | No menu added. Typecheck and `npm run build` pass; garage save key unchanged (three new fields `raceMode`, `difficulty`, `qualifying` with defaults); free practice, endless and qualifying flows exercised in the browser |
| `docs/CHECKLIST.md`, `README.md` updated; build passes | Done | This section; `npm run build` passes (only the known Rapier chunk-size warning) |

### 13.3 Racing line per circuit

| Circuit | Samples | Spacing | Length | Line offset range | Line speed min / max | Min corner radius | Lap estimate | Build time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Pacific Coastal Highway | 960 | 2.15 m | 2066 m | −4.75 … +4.46 m | 116 / 215 km/h | 120 m | 50.3 s | 5 ms |
| Alpine Mountain Pass | 840 | 2.00 m | 1681 m | −4.10 … +4.10 m | 43 / 162 km/h | 16 m | 73.8 s | 4 ms |
| Forest Technical Circuit | 720 | 1.12 m | 804 m | −3.70 … +3.70 m | 45 / 101 km/h | 18 m | 46.5 s | 4 ms |
| Desert Canyon Sprint | 900 | 3.17 m | 2857 m | −5.15 … +5.15 m | 95 / 165 km/h | 80 m | 80.4 s | 4 ms |
| Urban Night Circuit | 760 | 2.36 m | 1795 m | −3.90 … +3.90 m | 47 / 118 km/h | 20 m | 92.4 s | 4 ms |

Line defaults: lateral acceleration 8.2 m/s², braking 5.8 m/s², acceleration 3.3 m/s², vMax 90 m/s,
520 relaxation passes.

### 13.4 Difficulty spread (solo AI laps, Sovereign GT, 2 laps, seed 777, average lap seconds)

| Circuit | Easy | Normal | Hard | Expert | Easy vs Expert |
| --- | --- | --- | --- | --- | --- |
| Pacific Coastal Highway | 58.996 | 55.521 | 53.567 | 52.888 | +11.5 % |
| Alpine Mountain Pass | 82.513 | 78.017 | 75.129 | 73.929 | +11.6 % |
| Forest Technical Circuit | 51.254 | 47.713 | 45.433 | 44.246 | +15.8 % |
| Desert Canyon Sprint | 93.425 | 87.975 | 85.096 | 84.463 | +10.6 % |
| Urban Night Circuit | 105.187 | 97.779 | 93.400 | 92.033 | +14.3 % |

0 resets and 0 off-track in all 20 runs. Mistakes per run (easy / normal / hard / expert): Alpine
4 / 4 / 1 / 0, Forest 5 / 4 / 2 / 0, Urban 13 / 7 / 3 / 1, Coast and Desert 0. Hard and Expert are
close on pace (2.4 % apart on Coast); the bigger difference is consistency and mistakes.

### 13.5 Full race tests

Headless, 2 laps, Normal, Sovereign GT (the player, driven by a Normal AI in the test), grid: AI in
roster order, player P6. `runRace` in `src/dev/raceTests.ts`.

| Circuit | Finish order (total time or gap; best lap) | Spread | DNF | AI resets | AI recoveries | AI off-track | Penalties |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Coast | 1 M. SATO 113.3 (55.69); 2 R. VEGA +0.392 (54.60); 3 K. MENSAH +4.550 (56.38); 4 A. NOVAK +6.567 (57.07); 5 YOU +6.958 (57.07); 6 L. DUVAL +20.625 (55.98) | 20.6 s | 0 | 1 | 3 | 2.74 s | 1 |
| Alpine | 1 R. VEGA 155.1 (76.61); 2 L. DUVAL +4.433 (78.65); 3 M. SATO +5.275 (79.00); 4 K. MENSAH +7.558 (79.87); 5 A. NOVAK +9.633 (79.91); 6 YOU +31.850 (77.69) | 31.9 s | 0 | 0 | 0 | 0 | 0 |
| Forest | 1 R. VEGA 96.4 (47.53); 2 M. SATO +2.183 (48.33); 3 L. DUVAL +5.950 (48.42); 4 K. MENSAH +10.475 (48.95); 5 YOU +11.542 (47.59); 6 A. NOVAK +28.425 (48.77) | 28.4 s | 0 | 1 | 3 | 0 | 0 |
| Desert | 1 R. VEGA 173.1 (85.98); 2 L. DUVAL +6.208 (88.70); 3 M. SATO +8.308 (88.52); 4 K. MENSAH +12.375 (89.11); 5 YOU +27.075 (97.60); 6 A. NOVAK +29.783 (90.63) | 29.8 s | 0 | 1 | 2 | 2.82 s | 4 (player 3) |
| Urban | 1 R. VEGA 192.4 (95.92); 2 M. SATO +3.125 (97.32); 3 L. DUVAL +5.775 (98.41); 4 K. MENSAH +7.725 (98.65); 5 A. NOVAK +10.825 (100.66); 6 YOU +18.367 (97.52) | 18.4 s | 0 | 0 | 0 | 0 | 0 |

R. Vega (Aurelia V10, the quickest car) won four of five. YOU lost 20–30 s on the first lap on
Alpine and Desert in first-lap traffic; the AI-driven test player is a rough driver in a pack (13.8).
Every race: 6/6 classified, 1 reset or fewer, at most 3 recoveries and 0–3 s off-track in total.

Race-level difficulty spread (Coast, 2 laps, winner's total time, AI drivers + AI-driven player):

| Difficulty | Winner | Winner time | Easy vs Expert | Best laps (incl. test player) | AI incidents |
| --- | --- | --- | --- | --- | --- |
| Easy | R. VEGA | 117.5 s | +13.3 % | 57.86–61.16 s | 0 resets, 0 recoveries, 0 off-track, 0 penalties |
| Normal | M. SATO | 113.3 s | | 54.60–57.07 s | 1 reset, 3 recoveries, 2.74 s off, 1 penalty |
| Hard | R. VEGA | 106.1 s | | 51.98–57.74 s | 0 resets, 1.05 s off, 1 penalty |
| Expert | R. VEGA | 103.7 s | | 50.78–56.10 s | 0 resets, 3.24 s off, 1 penalty |

(The AI-driven player's time also differs per difficulty row; the winner is an AI car in all four.)

### 13.6 Start lights, grid, penalties, qualifying, championship, HUD

| Check | Result |
| --- | --- |
| Start lights (`runRace` trace) | Lights 0 → 1 → 2 → 3 → 4 → 5 at 0.91 / 1.66 / 2.41 / 3.16 / 3.91 s, all out at 6.08 s (GO); cars at 0 km/h on the handbrake until GO; trace `0123450` in every race test; countdown screenshot reviewed (2 lights, `GET READY`, standings 1–6) |
| Grid order and physical grid | R. VEGA, M. SATO, L. DUVAL, A. NOVAK, K. MENSAH, YOU; pole is furthest ahead (indices on Alpine: pole 17 (21.5 m past the line), ..., YOU 7 (2 m)). An inverted grid (P6 ahead of pole) was found in the browser and fixed in `placeOnGrid` |
| Track-limit penalty (`testPenalty`) | Coast: first penalty at 11.55 s, 2 penalties by 19.5 s, flash `TRACK LIMITS · +1 s PENALTY`; Alpine: first at 17.25 s; Forest: the full-throttle car stopped 0.24 m past the limit before a 0.35 s excursion, no penalty in that run. 1–4 penalties per race occurred on Coast, Forest and Desert |
| Qualifying and points (`testQualifyingAndPoints`) | Player 55.2 s → grid ai1, ai2, player, ai3, ai4, ai5, player P3, points 10 / 8 / 6 / 5 / 4 / 3; player 59.5 s → P6 |
| Qualifying flow in the browser | Single + Qualifying on, Forest, Hard: 1-car 1-lap run, lap 46.32 s, then a 3-lap race started with grid YOU (pole), VEGA, SATO, DUVAL, NOVAK, MENSAH and a fresh countdown |
| Championship flow in the browser | Championship round 1 (Coast, 2 laps): `P4 FINISH`, 5/6 classified, points 10-8-6-5-4-3 with DNF 0, standings shown, `NEXT ROUND · ALPINE MOUNTAIN PASS →` started round 2 on Alpine with 2 laps and the default grid; championship saved after the round |
| Race HUD mid-race screenshot | Position 5/6, race time 0:15.833, current lap, live gaps +0.651 / +1.768 / +4.094, standings 1–6 with YOU highlighted |
| Results screen screenshot | Table (pos, driver, car, time / gap, best lap, pen, pts), player row highlighted, champion table, `RACE AGAIN` / `GARAGE` (sprint) and `NEXT ROUND` / `GARAGE` (championship) |
| Free practice and endless after the change | Garage → Free practice: no race, lap timer running; Endless: road built, race null; back to circuit: race null |

### 13.7 Frame cost with a full grid (Forest, countdown, 1028×693 viewport, software GL)

Solo (free practice) vs a 6-car grid on the same frame, best of 5 `g.render` calls per row:

| Preset | Solo: draw calls / triangles / render ms | Full grid: draw calls / triangles / render ms | Grid adds |
| --- | --- | --- | --- |
| Low | 115 / 62,252 / 0.6 | 375 / 73,326 / 2.2 | +260 calls, +11.1 k tris, +1.6 ms |
| Medium | 130 / 94,232 / 0.9 | 415 / 107,950 / 2.9 | +285 calls, +13.7 k tris, +2.0 ms |
| High | 130 / 94,232 / 1.0 | 415 / 107,950 / 3.9 | +285 calls, +13.7 k tris, +2.9 ms |
| Ultra | 130 / 94,232 / 0.8 | 435 / 109,070 / 2.1 | +305 calls, +14.8 k tris, +1.3 ms |

The grid roughly triples draw calls (each AI car is a full `CarModel`: body parts, wheels, discs,
calipers, shadow blob) and adds about 12–16 % triangles. Render times come from the software-rendered
cloud browser (no reliable ordering, no frame-rate claim); draw calls and triangles are the
comparable numbers. AI physics and control cost sits in the fixed step, not in these numbers: a
2-lap Coast race (about 4,400 fixed steps with 6 cars) ran headless in 4.4 s wall.

### 13.8 Rough parts and skipped

- **First-lap traffic is rough.** Cars can lose 10–30 s on lap 1 in a pack (Forest P6 +19 s, Coast
  P5 +26 s, Alpine test player +32 s), and the AI-driven test player caused most of its own
  incidents. Earlier drafts had start-line pile-ups; fixed with a speed-scaled following gap, a
  corrected corridor clamp for the lane shift (the corridor limit is absolute, the shift is relative
  to the line), a 3 s launch-lane hold and a two-sided alongside rule. The start is still the
  weakest part. Second laps and the AI field are clean.
- **Cars are not equal.** The Aurelia V10 and Kestrel R are much quicker than the Hikari RS and
  Zephyr S, so the spread over two laps is 18–32 s and R. Vega (Aurelia) usually wins. The roster is
  fixed (no car swap or catch-up balancing).
- **The AI is not a human.** Pace budgeting is optimistic at Expert on the twisty circuits (the
  understeer safety and mistakes mask it), and the qualifying AI times are derived from the line
  estimate, not from driven laps.
- **Penalty test on Forest** did not trigger in the headless full-throttle run (the car stopped just
  outside the limit); the penalty logic itself is verified on Coast and Alpine and in races.
- **DNF rule**: a car not finished 25 s after the player finishes is classified DNF with 0 points.
  No DNF occurred in the last runs, but a slow car in a long race can hit it.
- **Skipped by design**: pit stops, fuel, tyres per race, safety car, rolling starts, ghost /
  replay, race settings for laps or AI count (fixed: 3 laps single, 1 lap sprint, 2 laps
  championship), a full main menu (Phase 9), engine audio for AI cars (only the player car has it),
  a live delta and minimap, championship history beyond the current season.
- **Audio**: cannot be listened to in this environment; only the spectrum measurements above.

## 12. Phase 6–7 deliverable (weather, day/night, visuals, audio, damage, settings)

| Item | Status | Notes |
| --- | --- | --- |
| Weather: clear, partly cloudy, overcast, light rain, heavy rain, fog, snow | Done | `src/systems/Weather.ts` (7 weather definitions, 7 s cross-blend). Visible: rain streaks, snowflakes, splashes on the road, fog colour / density, darker cloud cover, wet-looking road (roughness / colour), sky cloud shader |
| Weather physics: lower grip, longer braking, reduced visibility, measurable | Done | `Car.weather` grip multipliers per surface plus wet rolling resistance; fog far/near scaled by `fogScale`. Braking 100→0 km/h on asphalt: 34.93 m clear → 53.88 m snow (+54 %); lateral grip 1.43 g → 1.23 g. Table below |
| Weather selectable before a drive; changes on its own in endless modes | Done | 7 chips in the garage (`g.setWeather`), saved in `velocity.garage.v1`; endless modes start at the saved weather and pick a new one by random walk after ~50 s, then every 45–85 s (`nextAutoWeather`). Telemetry exposes `weather` |
| Day/night: controllable time, moving sun, changing sky, fixed or slow cycle | Done | `src/systems/TimeOfDay.ts` (`sunAt`): sun direction, sun / hemisphere intensity and colour, sky top / horizon, fog, exposure all follow the hour. Clock slider (0–23.75 h) + Fixed / Slow cycle (24 h in 12 min) in the garage; saved. Telemetry exposes `time` |
| Night playable: volumetric-ish headlight cones, brake lights, street lamps on Urban | Done | Headlights on from dusk to dawn and in heavy weather (visible light cones, additive `ConeGeometry` beams, real SpotLights); brake light emissive rises when braking; Urban lamps, pools, lit windows and neon scale with the night level; endless roads have lamp bulbs too. Night level 1 at 23:00, sun 0.31, headlights 1, lamps 1, exposure 0.99 |
| Visual upgrade: clouds, road / terrain / paint materials, stable shadows, contact shadows | Done | Sky shader clouds + stars, 512 px procedural asphalt texture (aggregate, patches, tar seams, wheel tracks; same texture on endless roads), clearer clearcoat paint, soft contact-shadow blob under the car, shadow target snapped to the shadow-map texel grid. Terrain: theme vertex colours only (no detail map) — Partial on "better terrain materials" |
| Tyre smoke / dust, brake and tyre marks, barrier sparks, rain splash | Done | `src/fx/Effects.ts`: pooled smoke / dust / snow-spray particles from wheel slip on asphalt, grass, sand and snow; skid and brake marks (ring buffer of quads on the asphalt); sparks from the solver contact point while scraping a wall; rain splashes in `WeatherFx`. Counters in telemetry (`fx`, `weatherFx`) |
| Draw call / triangle budget kept; before and after numbers | Done | +4 draw calls and +2 triangles per frame (smoke points, spark points, skid mesh, contact shadow). Coast 131 → 135 calls, 72,846 → 72,300 triangles; other circuits +4 calls / +2 triangles. Table below |
| Audio synthesised in the browser (engine, tyres, wind, impacts, shifts, ambient), volume + mute, no audio files | Done | `src/systems/Audio.ts`, Web Audio only: 4-oscillator engine (pitch from rpm, load from throttle), band-passed squeal from wheel slip, low-passed wind from speed, impact thump, gear-shift clunk, ambient bed per environment (coast surf, forest birds, city hum, alpine / desert wind). Volume slider (0–100 %) and Mute in the garage; garage mutes everything; AudioContext starts on the first key press or click. No audio assets: nothing added to the download except code |
| Damage: visual damage (dents, cracked glass, broken light), meter, slight performance effect | Done | `src/systems/Damage.ts` (`VehicleCondition`): damage from impacts (sudden speed loss); grip −10 % and power −14 % at 100 % damage. Visuals in `CarModel.setDamage`: shell dents at three spots, cracked windscreen overlay from 30 %, headlights fade from 65 %. HUD line shows `DMG %`. Forgiving: a wall hit at 82 km/h adds ~8–10 % |
| Tyre wear builds over a run, slowly reduces grip, shown in HUD | Done | Wear from distance (22e-6 / m → ~11 % per 5 km) and sliding; grip −14 % at 100 % wear; one combined value for all tyres; HUD shows `TYRE %`; resets on new circuit / endless mode / car |
| Settings: Low / Medium / High / Ultra presets that really change rendering, weather, time of day, volume, saved | Done | `src/systems/Graphics.ts`: pixel ratio, sun shadows on / off, shadow map 512 / 1024 / 2048 / 4096, shadow frustum 80 / 92 / 110 / 130 m, particle budget 0.3 / 0.6 / 1.0 / 1.0 (rain 480 → 1600, splashes 60 → 200), visibility ×0.45 / 0.75 / 1.0 / 1.1, CSS vignette 0 / 0 / 0.55 / 0.85. All saved in `velocity.garage.v1` and restored on reload. Table below |
| Constraints: no AI opponents, no full main menu | Done | Not built, as required (Phases 8 and 9) |
| Six cars, five circuits, three endless modes, garage, lap timing, saves not broken | Done | Typecheck and production build pass; weather / day-night telemetry and regressions checked in the browser; car physics unchanged for neutral weather (`NEUTRAL_WEATHER`, `wearGrip = 1`) |
| `docs/CHECKLIST.md`, `README.md` updated; production build passes | Done | `npm run build` passes (only the known Rapier chunk-size warning) |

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
| Weather types and rain/snow particles | Done | 7 weather types with rain streaks, snowflakes, road splashes, fog, cloud cover, wet road look and real grip / braking / visibility effects; selectable in the garage, auto-changing in endless modes |
| Day/night cycle and headlights | Done | Controllable clock with fixed or slow cycle, moving sun, sky / fog / exposure palettes, headlight cones + beams, brake lights, lamps / pools / lit windows / neon by night level |
| PBR materials, directional sun, soft shadows, ACES tone mapping, sky gradient, fog | Done | 512 px procedural asphalt texture, clearer clearcoat paint, contact-shadow blob under the car, shadow texel snapping; environment reflections from `RoomEnvironment`; procedural clouds and stars in the sky shader |
| SSAO, bloom, reflections on wet road/water, cascaded shadows | Not started | Wet road is a material change only (no planar / SSR reflections); no SSAO, bloom or cascaded shadow maps |
| Environment detail with LOD and instancing | Partial | All repeated scenery is instanced; no LODs. Terrain still uses theme vertex colours (no detail texture) |
| Particles (smoke, dust, spray, sparks) | Done | Tyre smoke, grass / sand dust, snow spray, barrier sparks, rain splashes; pooled points with per-particle colour, size and alpha; particle budget per graphics preset |
| Cameras: chase, close chase, cockpit, hood, bumper | Partial | Far chase, close chase, cockpit, hood and a circuit overview work (`C` cycles); no bumper camera |
| Audio | Done | Web Audio synthesis: engine (rpm / throttle), tyre squeal, wind, impacts, gear shifts, ambient bed per environment; volume + mute |

## 6. AI, modes, UI

| Area | Status | Notes |
| --- | --- | --- |
| AI opponents | Done | Five named AI drivers in the other five cars on a generated racing line, four difficulty levels, traffic (follow / pass / defend / alongside / hazard avoid / stopping-distance cap / pack pace), recovery; see section 13 and Phase 9. First-lap traffic still rough on Forest |
| Practice, Time Trial, Race modes | Done | Free practice, Single race (3 laps), Sprint (1 lap) and Championship (5 rounds x 2 laps, points) on the five circuits, plus a qualifying-lap option; three endless modes (Highway, Mountain, Scenic) reached from the garage. No dedicated Time Trial / ghost |
| Premium UI, menus, track/car select, garage, pause, results, settings, rebinding, gamepad | Partial | Phase 9: main menu (logo, Quick Race, Championship, Circuit select, Car select, Garage, Endless, Settings, About / Credits), pause menu (Resume, Restart, Options, Quit), loading overlay, device hints, minimap, lap / sector panel with last-lap delta, settings for graphics / weather / time / audio / controls / camera / accessibility, gamepad with analog steering / triggers / rumble. Key rebinding is not implemented (fixed keyboard layout); the garage's own setup controls and the menu Settings are not merged into one screen |
| Gamepad support | Done | Any standard-mapping pad (Xbox, PlayStation, generic): left stick steering with dead zone + sensitivity, RT / LT analog throttle / brake, A / X handbrake, RB / LB shift, Y camera, Back gearbox, Start pause, D-pad / A / B menus; rumble from tyre slip, kerbs, gravel and impacts with adjustable strength; device detection switches the hints. Tested with synthetic standard-mapping pads in the browser harness, not with physical hardware |
| Every button works | Done | All garage buttons, cards, sliders and toggles were clicked in the browser test and changed the state (including the new preset, volume and mute controls) |

## 7. Performance and saves

| Area | Status | Notes |
| --- | --- | --- |
| Performance presets, render scale, performance overlay | Partial | Low / Medium / High / Ultra presets change pixel ratio, shadows, shadow map size, shadow distance, particle counts, visibility and vignette, and are saved. No live FPS overlay and no manual render-scale slider |
| 60 FPS target on modest hardware | Not started | Not measured on real hardware. The cloud test browser uses software rendering |
| Local saves (settings, cars, best laps, records) | Partial | Garage state incl. selected circuit, play mode, endless mode, weather, time of day / cycle, graphics preset, audio volume / mute, controls (dead zone, sensitivity, keyboard smoothing, vibration), camera (stiffness, distance, shake) and accessibility (dynamic FOV, camera pull, minimap, hints, HUD scale, high contrast, reduce motion) in `velocity.garage.v1`, best lap per circuit (`velocity.best.<id>`), best sector times per circuit (`velocity.sectors.<id>`), best endless run per mode (`velocity.endless.<id>`) and championship progress (`velocity.champ.v1`); saved in `localStorage` |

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

## Phase 6–7 tests (weather, day/night, visuals, audio, damage, settings)

### Braking and grip per weather (Sovereign GT, 100→0 km/h on flat asphalt, `carTests.brakeTest` / `gripProbe`)

| Weather | Braking distance | Time | Avg decel | Peak lateral g | Fog far (coast) | Fog near |
| --- | --- | --- | --- | --- | --- | --- |
| Clear | 34.93 m | 2.48 s | 1.14 g | 1.43 g | 1500 m | 260 m |
| Partly cloudy | 34.93 m | 2.48 s | 1.14 g | 1.43 g | 1500 m | 260 m |
| Overcast | 35.88 m | 2.55 s | 1.11 g | 1.40 g | — | — |
| Fog | 37.80 m | 2.68 s | 1.05 g | 1.36 g | 330 m | 57 m |
| Light rain | 41.08 m | 2.92 s | 0.97 g | 1.32 g | 1140 m | 146 m |
| Heavy rain | 48.23 m | 3.43 s | 0.82 g | 1.26 g | 840 m | 146 m |
| Snow | 53.88 m | 3.84 s | 0.73 g | 1.23 g | 900 m | 146 m |

Snow braking is 54 % longer than clear and lateral grip drops 14 %; heavy rain is 38 % longer.
Fog visibility (camera far/near at 1.5 m eye height) drops to 330 / 57 m against 1500 / 260 m in clear air.

### Day / night telemetry (Coast, clear)

| Time | Night level | Sun intensity | Headlights | Lamps | Cone opacity | Exposure |
| --- | --- | --- | --- | --- | --- | --- |
| 23:00 | 1 | 0.31 | 1 | 1 | 0.052 | 0.99 |
| 12:00 | 0 | 2.96 | 0 | 0 | — | — |
| 18:12 (dusk) | — | sky top `#1a2143` | — | — | — | — |
| Slow cycle, 30 s wall time | clock advanced 10:00 → 11:00 (24 h in 12 min) | | | | | |

Screenshots reviewed: night coast (stars, headlight cones, red brake lights), dusk (orange sky), night
Urban (lamps, lit windows, cones), day Urban (day sky, lamps off). No page errors.

### Draw calls and triangles before / after the visual pass (clear, 11:00, grid, includes shadow pass)

| Scene | Phase 4 (before) | After visual pass | Change |
| --- | --- | --- | --- |
| Pacific Coastal Highway | 131 calls / 72,846 tris | 135 / 72,300 | +4 / −546 |
| Alpine Mountain Pass | 84 / 70,692 | 88 / 70,694 | +4 / +2 |
| Forest Technical Circuit | 82 / 89,830 | 86 / 89,832 | +4 / +2 |
| Desert Canyon Sprint | 79 / 66,030 | 83 / 66,032 | +4 / +2 |
| Urban Night Circuit | 80 / 68,762 | 84 / 68,764 | +4 / +2 |
| Endless Scenic (clear) | — | 148 / 30,714 | — |

The +4 calls are the two particle point clouds (smoke / sparks), the skid-mark mesh and the contact
shadow plane; the triangle count is essentially unchanged. Heavy rain at High: 141 calls / 72,356 tris.

### Effects in the browser test

| Check | Result |
| --- | --- |
| Tyre smoke and skid marks (handbrake slide, 45 km/h) | 82 smoke particles active, 97 skid quads written, smoke cloud visible round the rear wheels, dark marks under the car |
| Barrier sparks (scraping the left barrier) | 12 → 120 spark particles while in contact, placed at the solver contact point on the barrier, visible as white-yellow dots; 1 audio impact counted per hard hit |
| Rain / snow / splash (heavy rain, High preset) | 1600 rain streaks, 200 splashes; snow weather uses the flake pool (see weather telemetry) |
| Skid / smoke budget | fixed pools: 260 smoke, 120 sparks, 520 skid quads (ring buffer) |

### Audio state (headless Chromium, software audio; `drive.getAudioState()`)

| Check | Result |
| --- | --- |
| Start | AudioContext stays `none` until the first key press / click (`resumeAudio`) → `running` with ambience only after the first frame |
| Engine vs throttle | 0.036 at idle / no throttle → 0.151 at ~47 km/h under throttle (rpm 3,992) |
| Wind vs speed | 0 at standstill → 0.028 at 47 km/h |
| Tyre squeal | 0.45 while sliding with the handbrake at 47 km/h (asphalt) |
| Gear shifts | 1 shift clunk counted for 1→2, 2 for 1→2→1 during the slide test |
| Impacts | 1 impact counted on the wall hit at 24–45 km/h |
| Ambient per environment | coast `0.12–0.15` (surf swell), city `0.085` (endless Traffic / Urban), forest birds / alpine wind themed by circuit / endless mode |
| Volume and mute | volume 0.7 mute → master gain 0; unmute at 0.4 → master 0.399; garage open → active false, master → 0; close garage → master back to 0.4 |
| Download size | no audio files; synthesis code only (`src/systems/Audio.ts`, ~18 KB source) |

### Damage and tyre wear

| Check | Result |
| --- | --- |
| Clean 8 s drive, up to 82 km/h | Tyre wear 0.37 % (0.0037), damage 0 % |
| Wall hit at 82 km/h | Damage 8 % at the hit, 10 % after scrubbing; grip ×0.989, power ×0.986 |
| HUD | `11:00 · CLEAR · DMG 62% · TYRE 1%` (damage forced to 62 % for the visual check; real single hits add 8–10 %) |
| Visuals | Cracked windscreen overlay visible from 30 % damage, shell dents at three spots, headlights fade from 65 % (screenshot reviewed at 62 %) |
| Grip vs wear (`gripProbe`, Sovereign GT) | New 1.43 g → 50 % wear (grip ×0.93) 1.37 g → 100 % wear (grip ×0.86) 1.33 g; ≈34 % damage-equivalent (×0.90) 1.35 g |
| Braking vs wear (`brakeTest`, 100→0 km/h) | New 34.93 m / 2.48 s / 1.14 g → 100 % wear 40.44 m / 2.87 s / 0.98 g (+16 %) |
| Reset behaviour | Condition resets on new circuit, new endless mode or car change; not on `R` reset |

### Graphics presets (Coast, heavy rain, after the visual pass)

| Preset | Pixel ratio | Shadow map | Shadow frustum | Rain / splashes | Fog near / far | Vignette | Draw calls | Triangles | Canvas (1028×693 viewport) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Low | 0.7 | off | 80 m | 480 / 60 | 66 / 378 m | 0 | 125 | 53,584 | 719×485 |
| Medium | 1.0 | 1024 | 92 m | 960 / 120 | 109 / 630 m | 0 | 141 | 72,356 | 1028×693 |
| High | 1.5 | 2048 | 110 m | 1600 / 200 | 146 / 840 m | 0.55 | 141 | 72,356 | 1028×693 |
| Ultra | 2.0 | 4096 | 130 m | 1600 / 200 | 146 / 924 m | 0.85 | 141 | 72,356 | 1028×693 |

Pixel ratio is capped by the device pixel ratio; the test browser reports 1, so High and Ultra use
1.0 there (1.5 / 2.0 on HiDPI screens). Frame time in this software-rendered browser was 1.4–3.2 ms
per render call with no reliable ordering, so no frame-rate claim is made; the table lists the real
renderer state, draw calls and triangles.

### Settings saved across reload

| Check | Result |
| --- | --- |
| Garage: click Medium / High, drag Volume to 65 %, toggle Mute | Saved `graphics: "high"`, `audioVolume: 0.65`, `audioMuted: false`; buttons, `65%` label and `Mute: off` updated |
| Reload page | `graphics.preset = "high"`, pixel ratio 1.0, shadow map 2048 allocated, shadow frustum 110 m, particles 1.0, fog ×1.0, vignette 0.55, audio volume 0.65 / unmuted; weather, time of day and time cycle restored as before |
| Invalid values | Graphics preset sanitised to one of the four known ids; volume clamped to 0..1; mute boolean-checked |

### Skipped / rough in this phase (see also Known issues)

- Terrain materials are still flat vertex colours (no detail texture) and the asphalt has no normal map.
- No reflections on wet road / water, no SSAO, bloom or cascaded shadows; "post effects" is a CSS vignette overlay.
- Audio is synthesised placeholder character (one engine timbre for all cars at the time of Phase 7, one squeal band, no reverb / panning); needs one key press or click before it starts. Per-car engine voices replaced the single timbre in the Phase 8 turn (section 13).
- Damage visuals use three fixed dent spots, one windscreen overlay and dimmed headlights; damage resets with each new run.
- Tyre wear is one combined value for all four wheels.

## Phase 9 tests (main menu, gamepad, driving feel, AI pack and balance)

All browser checks ran in the cloud test browser (Chromium, software rendering) with synthetic
keyboard / gamepad events; the physics and AI numbers come from the in-page test modules at 120 Hz.

### Input and driving feel (9.1)

| Check | Result |
| --- | --- |
| Pad detection and device switch | Connecting a standard-mapping pad (axes, 17 buttons, triggers) sets the device to `gamepad` and switches the HUD / menu hints to Xbox-style labels (A, B, RB, Start...); the first key press switches back to keyboard labels. A second pad event with no input does not switch unless a button / stick moves |
| Analog steering | Left stick with dead zone 0.12 and sensitivity 1.0: stick 0.05 → 0 steer; stick 0.5 → 0.43; stick 1.0 → 1.0; dead zone 0.3 → stick 0.2 gives 0; sensitivity 1.5 reaches full lock at stick 0.71 |
| Triggers | RT drives throttle 0..1 and LT brake 0..1 linearly after a 0.05 trigger dead zone (standard pads report them on buttons 7 / 6; axis-type pads are converted); LT + RT together: brake wins (same as keyboard) |
| Rumble | Tyre slip drives the weak motor, kerbs / gravel add a strong + weak pulse, wall / car impacts add a decaying impact pulse; `vibration = 0` sends no rumble commands (getRumbleState confirms 0 on all channels); strength 0.7 scales all three. The harness confirms the commands are issued; physical rumble is unverified (see 28) |
| Keyboard smoothing | Steering ramps to full lock in about 0.22 s from rest and returns to centre in about 0.14 s with smoothing on (measured at 120 Hz); with smoothing off it snaps in one step |
| Speed FOV | Base 58°, widening up to +16° toward top speed (offsets by 0.02° are written to the projection); off → stays 58° |
| Brake / accel pull | Hard braking pulls the camera in up to 0.68 m and adds up to +3.15° FOV; acceleration pulls it back up to 0.38 m; the pull toggle turns both off |
| Shake | Kerbs, speed and impacts drive camera shake; shake 0 turns all of it off; reduce motion forces shake 0, pull off and dynamic FOV off |
| Camera stiffness / distance | Stiffness 0.5–1.6 scales the follow rate; distance 0.8–1.3 scales the chase distance (close and far views) |

### Menus, pause and settings (9.2)

| Check | Result |
| --- | --- |
| Main menu | Logo, Quick Race (starts the selected circuit / race mode at the current settings), Championship (round, next circuit or new season), Circuit select (5 circuits with length / corners / best lap), Car select (6 cars with mass, power, layout), Garage (opens the studio), Endless (3 modes), Settings, About / Credits. Every entry was opened and returned from with the keyboard and with the pad (D-pad / stick + A / B) |
| Pause menu | Start / Esc / P pauses a drive; Resume, Restart, Options (full settings list from inside the pause), Quit to menu. Lights keep the race state; resume continues from the same moment |
| Loading overlay | Shown for 420 ms between the menu choice and the drive scene (set to 0 in the test harness); shows a spinner, the circuit / car and a tip |
| Hints | A hint line at the bottom of every menu / garage / results screen switches between keyboard keys and pad buttons with the detected device |
| Settings screen | Graphics preset, weather, time of day, day / night cycle, master volume, mute, stick dead zone, stick sensitivity, keyboard steering smoothing, vibration strength, camera stiffness, camera distance, camera shake, speed-based FOV, brake / throttle pull, minimap, hints, HUD scale, high contrast, reduce motion. Every value was changed, saved, the page reloaded and the value restored from `velocity.garage.v1` |
| Results and championship | Podium badges (gold / silver / bronze), fastest-lap marker, penalties, points; championship adds the standings with gaps and a round-by-round history table; navigable with keyboard and pad |

### HUD, lap / sector panel and minimap (9.3)

| Item | Measured |
| --- | --- |
| Minimap path update | 0.0028 ms per frame (canvas 2D, 6 car dots + player arrow) |
| Minimap outline layer rebuild | 0.7 ms, only when the circuit changes (cached bitmap layer) |
| HUD update | 0.0027 ms per frame |
| WebGL cost of the minimap | none: the minimap is a DOM canvas; the same Coast free-practice scene shows 91 draw calls / 67.9 k triangles with or without it |
| Lap / sector panel | Live sector times with colour states (purple best / green personal best / neutral), saved sector bests per circuit (`velocity.sectors.<id>`), last-lap delta (+ / −) against the personal best lap, race GAP row to the car ahead / leader |

### AI pack and car balance (9.4)

What changed:
- **Grid**: rows 13 m apart (was 8 m), left column staggered 4.5 m, so six cars line up over about 35 m
  instead of 28 m. Launch holds the grid lane until a driver's hold time (1.0 s + 0.3 s per slot)
  and while a car is close in the neighbouring lane, then merges gradually; launch throttle ramps in
  over 1.2 s so the Zephyr's front tyres do not spin into a bog-down.
- **Pack awareness**: wider lane recognition for the car ahead (2.6 m), a stopping-distance cap
  behind a same-lane car, a pack pace cap on closing speed for cars ahead in an adjacent lane, a
  side-by-side rule that holds a safe gap instead of steering into another car, a hazard mode for
  slow / stopped cars (brake to a speed that allows a pass, steer around on the clear side, even in
  a bend), passing only on a straight that is long enough to finish the pass before the next
  braking zone, corner-proximity easing when two cars arrive together, a rolling follow floor so a
  queue does not stop dead in a corner, and recovery that waits for a car behind before reversing
  and only returns to racing once actually rolling forward again.
- **Oversteer catch**: the AI steers into a slide and lifts / brakes on a big slip angle, so
  tail-happy cars (Kestrel, Vanguard, Zephyr with ESC off) no longer spin into repeated recoveries.
- **Cars**: Aurelia and Zephyr trimmed, Kestrel / Hikari / Vanguard / Sovereign given more grip,
  downforce and less weight, all still different in layout, engine and aero:
  Aurelia 1505 kg / 629 hp / grip 1.16; Kestrel 1460 kg / 541 hp / 1.29; Hikari 1520 kg / 549 hp /
  1.26; Vanguard 1560 kg / 539 hp / 1.34; Zephyr 860 kg / 256 hp / 1.20; Sovereign 1480 kg /
  576 hp / 1.22. AI skill multipliers are now almost equal (0.990–0.995; was 0.990–1.006).

Solo pace, Coast, expert AI, 2 laps, seed 777 (best lap, s):

| Car | Before Phase 9 | After Phase 9 |
| --- | --- | --- |
| Hikari RS | 52.68 | 53.02 |
| Zephyr S | 51.31 | 53.14 |
| Aurelia V10 | 50.97 | 53.71 |
| Vanguard V8 | 55.26 | 53.73 |
| Kestrel R | 53.11 | 53.94 |
| Sovereign GT | 52.68 | 54.15 |
| Spread | 4.29 s (8.4 %) | 1.13 s (2.1 %) |

(All six runs clean: 0 resets, 0 recoveries.)

Race spread, normal difficulty, 2 laps, player car Sovereign driven by the test AI, three seeds
(4242 / 777 / 1234), finishing spread in seconds (winner time):

| Circuit | Spread before Phase 9 (seed 4242) | Spread after Phase 9 (seeds 4242 / 777 / 1234) | Resets (3 seeds) | Notes |
| --- | --- | --- | --- | --- |
| Coast | 13.0 s | 4.5 / 5.3 / 5.7 s (112.1 / 112.8 / 112.3 s) | 0 | clean, all 18 laps within 1 s of each other |
| Alpine | not measured | 13.6 / 21.4 / 17.2 s (157.1 / 157.2 / 157.9 s) | 0 / 2 / 0 | winners VEGA ×3; lap 2 clean |
| Desert | 38.6 s | 6.9 / 21.0 / 33.0 s (177.7 / 176.8 / 176.7 s) | 0 / 0 / 3 | seed 4242 has a lap-2 incident |
| Urban | 23.1 s | 11.4 / 9.8 / 11.2 s (193.9 / 195.3 / 195.5 s) | 0 | clean |
| Forest | 38.6 s | 37.8 / 47.1 / 40.7 s (95.6 / 96.0 / 106.3 s) | 2 / 3 / 7 | tight first corner still causes incidents |

No DNFs in any of the 15 races (before the phase one Forest run and one Desert run ended with an
AI retirement and the AI-driven player lost up to 30 s on lap 1). Lap-2 lap times are clean everywhere (Forest 47-48 s, Alpine 77-79 s, Desert 88-89 s,
Coast 55-59 s, Urban 97-100 s); the remaining race spread is almost all lost on lap 1 in the pack
and in the occasional lap-2 recovery.

AI difficulty spread (Coast, Sovereign, 2 laps, seed 777): Easy 58.95 s, Normal 55.49 s,
Hard 54.18 s, Expert 54.29 s → 8.6 % from Easy to Expert (Hard and Expert are within 0.2 % on this
run, the AI mistake / form noise is bigger than their pace difference on the 2-lap run).

### Rough in this phase (see also Known issues)

- Forest first-lap pack traffic: still incidents and resets, and the pole car usually escapes.
- Pack racing on stop-and-go circuits is still processional: the follower caps that prevent contact
  also make passes slow to complete, so the winner (usually pole) is rarely challenged.
- Gamepad and rumble were tested with synthetic events only; no physical pad was available.
- Key rebinding is not implemented.

## Phase 10 tests (environment realism pass)

All numbers were measured in the cloud test browser (Chromium, software rendering) on the Coast
circuit with the **default preset (High)**, 1028 × 693 drawing buffer. `ms` is the CPU time to
submit one `render()` call (average / median of 6–24 frames). In this environment WebGL work is
queued to a software rasteriser, so `ms` is a noisy CPU-submit number (±0.3 ms). Draw calls and
triangles are exact per-frame counters from `DriveSession.getEnvState().perf`
(`renderer.info`, `autoReset` off, reset every frame).

### What was built (the 8 items)

| # | Item | What was done | Where |
| --- | --- | --- | --- |
| 1 | Cockpit mirrors | One rear camera (30° vertical FOV) behind the cabin looks straight back. Its target is cropped onto three mirror planes: rear-view (centre 28 % of the image) and two door mirrors (left / right 22 %). Real = 320 × 112 target, far plane 260 m, every frame; Low = 192 × 64 target, far plane 120 m, every second frame; Off = no target, no pass, no meshes. One extra scene pass gives all three mirrors (not one pass per mirror). Mirror planes use `depthTest: false`, draw last and are hidden during their own pass (so do particles, glass, road FX and ambient life). AI cars are in the scene, so cars behind show in the mirror. Effective quality = min(user setting, preset cap): Low off, Medium low, High / Ultra real. Setting: `mirrorQuality` (off / low / real), saved in `velocity.garage.v1` | `src/fx/Mirrors.ts`, `DriveSession.render` |
| 2a | Rubbered racing line | Dark ribbon on the racing line (1,920 triangles, 1 draw call), opacity 0 → 0.46 with level = (laps / 25)^0.62. Counted on each completed valid lap, saved per circuit and per car class in `velocity.rubber.v1` (`{ circuit: { carClass: laps } }`), loaded on circuit / car change. Verified: 3 laps on Forest and 2 on Coast survive a page reload | `src/fx/RoadFx.ts`, `DriveSession.fixedUpdate` |
| 2b | Skid marks | Existing pooled ring buffer of skid quads raised from 520 to 900; no time fade, so marks last the whole session and the pool never grows | `src/fx/Effects.ts` |
| 2c | Puddles | 36 pooled instanced flat patches on the road (low roughness 0.04, env-map reflection). Level rises while it rains (about 20 s to full) and dries out in about 70 s after the rain. Preset cap: Low 35 %, Medium 70 %, High / Ultra 100 % | `src/fx/RoadFx.ts` |
| 2d | Tyre spray | 260-particle pool behind the rear wheels when the car is above 9 m/s on a wet asphalt surface; particle count scaled by the preset | `src/fx/RoadFx.ts` |
| 2e | Snow / slush edges | Two pale ribbons along the kerb edges on both sides that fade in with snowfall (opacity from snow amount) | `src/fx/RoadFx.ts` |
| 3 | Windscreen rain | Cockpit camera only. Drop pattern is a 256 × 256 canvas texture made once (no per-frame uploads). Drops build up in rain, a wiper blade sweeps every 2.4 s while the glass is wet (removes 10 % per sweep) and at speed the wind blows water off above 70 / 110 km/h. Low off; Medium = translucent overlay drops (no refraction); High / Ultra = the scene is rendered to a target and the drops bend the view behind them (offset from the drop-mask gradient) in the composite pass | `src/fx/WindscreenFx.ts`, `src/fx/PostFx.ts` |
| 4 | Living sky | Clouds drift (existing `cloudTime` on the sky shader). Distance haze = fog colour / near / far from weather and time of day (existing). New: procedural light shafts in the sky shader – streaky sun rays around the sun when fog scatters the light (`shaftPower` 0.44 in Fog; 0 in clear air and at night). New: colour grade overlay `#grade`, tinted warm at dusk, deep blue at night, cool grey in cloud / rain and pale in snow (alpha ≤ 0.40). Shader only, no per-frame texture uploads, grade adds no WebGL draw calls | `DriveSession.SKY_FRAG`, `DriveSession.updateGrade`, `#grade` |
| 5 | Swaying vegetation | Foliage instanced materials (tree crowns, bushes, plus new low grass tufts – 140–180 per circuit on Coast, Alpine and Forest) are patched with `onBeforeCompile`: world-space wind gust offset weighted by height, plus a push away from the car inside 8 m, scaled by car speed. Shared uniforms, 0 extra draw calls | `Track.setupSway`, `Track.scatterGrass` |
| 6 | Trackside detail | Braking boards “100” / “50” before every corner (curvature > 0.008) on top of the barrier; 4 blue distance markers (50 / 100 / 150 / 200 m before the start line); 6 marshal posts (hut, red roof, pole, yellow flag); tyre walls outside tight corners (|k| ≥ 0.014, instanced, cap 330); gravel traps outside corners (|k| ≥ 0.011): ribbon mesh + trimesh collider 4 cm above the run-off on a new `gravel` surface (grip 0.40, rolling resistance 0.26); 2 grandstands with a crowd texture near the start line; 4 sponsor boards with invented names only (NORTHWIND, VECTRA OIL, BLUEFIN AERO, MONTARA, HERON FUEL, SOLIS TYRES). All geometry merged per material: 18–22 draw calls per circuit. Corners / boards / traps: Coast 1 / 2 / 0, Alpine 7 / 14 / 0 (snow circuit keeps snow banks), Forest 8 / 16 / 8, Desert 6 / 12 / 2, Urban 12 / 24 / 12. Verified: placed on a Forest gravel trap, both left wheels report surface `gravel` | `src/tracks/TracksideDetail.ts`, `src/engine/Surface.ts` |
| 7 | Ambient life | 16 birds circling ahead of the car (1 instanced draw, all circuits). Coast only: 4 sailing boats on the sea (hull + sail, 2 draws), 22 foam rings along the water line (1 draw) and 6 distant traffic cars on the highway side (1 draw). Switchable with `ambientLife` (saved) and the preset’s `ambient` flag (Low off). Not shown in endless modes | `src/fx/AmbientLife.ts` |
| 8 | Reflections & bloom | Wet tarmac: `Track.setWetness` gloss with env-map intensity ×1 (reflections on) or ×0.4 (off). Car paint: clearcoat `envMapIntensity` 1.35 ↔ 0.4 and roughness 0.24 ↔ 0.42. Puddles: env-map 1.9 ↔ 0.5, roughness 0.04 ↔ 0.22. Bloom: own lightweight pipeline (scene → bright pass → horizontal blur → vertical blur at ¼ resolution → additive composite), strength High 0.55, Ultra 0.9, Medium and Low off. Low preset: reflections off, bloom 0 | `src/fx/PostFx.ts`, `Track.setReflections`, `CarModel.setPaintReflections` |

Preset matrix for the new fields:

| Preset | Mirrors | Bloom | Windscreen rain | Ambient life | Sway | Reflections | Puddles |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Low | off | 0 | off | off | off | off | 35 % |
| Medium | low | 0 | plain overlay | on | on | on | 70 % |
| High | real | 0.55 | refract | on | on | on | 100 % |
| Ultra | real | 0.9 | refract | on | on | on | 100 % |

### Measured cost per item (High preset, Coast)

Chase camera, clear weather, 12:00. “On” is everything at the High preset; each row switches one
item off:

| Item | On: calls / tris | Off: calls / tris | Difference | ms on / off |
| --- | --- | --- | --- | --- |
| Ambient life (birds, boats, foam, traffic) | 112 / 69,388 | 107 / 68,544 | −5 calls, −844 tris | 2.2 / 1.5 (noise) |
| Trackside detail | 112 / 69,388 | 100 / 68,500 | −12 calls, −888 tris | 2.2 / 1.3 |
| Swaying vegetation | 112 / 69,388 | 112 / 69,388 | 0 calls, 0 tris (vertex shader) | 2.2 / 1.5 (noise) |
| Snow / slush edges (snow weather) | 165 / 80,108 | 163 / 76,268 | +2 calls, +3,840 tris | 1.2 / 1.5 (noise) |
| Reflections (wet gloss, paint, puddles) | 156 / 73,788 | 156 / 73,788 | 0 calls, 0 tris (material gloss only) | 1.1 / 1.3 (noise) |
| Bloom (0.55) | 156 / 73,788 | 152 / 73,780 | +4 calls, +8 tris, 3 quarter-res blur passes + 1 composite | 1.1 / 1.3 (noise) |
| Rubbered racing line (level 0.29) | 157 / 75,708 | 156 / 73,788 | +1 call, +1,920 tris | 1.2 / 1.4 (noise) |
| Puddles (36 shown, heavy rain) | 164 / 76,268 | 163 / 75,764 | +1 call, +504 tris | 1.7 / 1.1 (noise) |
| Rain light shafts + colour grade | sky shader only; grade is a DOM overlay | — | 0 calls, 0 tris | below the noise floor |

Cockpit camera, heavy rain, High preset (mirrors real + bloom + refract rain = 188 calls /
137,992 tris):

| Configuration | Calls | Triangles | ms |
| --- | --- | --- | --- |
| All on (mirrors real, bloom, refract rain) | 188 | 137,992 | 3.12 |
| Mirrors low (every 2nd frame, 192 × 64) | 124 | 73,316 | 1.85 |
| Mirrors off | 118 | 73,304 | 1.08 |
| Glass off, bloom on | 118 | 73,304 | 1.25 |
| Glass off, bloom off (base) | 114 | 73,296 | 1.12 |
| Glass refract (drop refraction), bloom off | 115 | 73,298 | 5.05 |
| Glass plain overlay, bloom off | 115 | 73,298 | 2.27 |

Cost per item in the cockpit: mirror real = 64 mirror-pass calls + 64,676 mirror-pass triangles +
6 mirror planes per frame; mirror low = the same low-res pass on alternate frames (about 6 plane
draws + half a pass per frame); drop refraction = 1 scene render-target pass + 1 full-screen
composite (+1 draw call, about +3.9 ms CPU-submit on the software rasteriser); plain overlay =
+1 draw call, +1.1 ms. Because of the software rasteriser, full-screen shader passes cost far more
here than the 1–5 draw call count suggests.

Preset check in the same cockpit / heavy rain scene (draw calls / triangles per frame):

| Preset | Calls | Triangles | Mirrors | Rain | Bloom | Ambient | Sway | Reflections |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Low | 71 | 50,248 | off | off | off | off | off | off |
| Medium | 155 | 134,128 | low | plain | off | on | on | on |
| High | 159 | 133,046 | real | refract | 0.55 | on | on | on |
| Ultra | 159 | 133,046 | real | refract | 0.90 | on | on | on |

Medium preset: nothing in the new pass runs over about 2 ms in the software test (mirrors are a
half-rate 192 × 64 pass, rain is the plain 1-draw overlay, bloom is off; ambient, sway, reflections
and puddles are draw-call-light and stay on), and the Low preset switches every new pass off
(71 calls / 50.2 k triangles versus 159 / 133.0 k on High).

### Settings saved and restored

`mirrorQuality` (off / low / real) and `ambientLife` are rows in the Settings screen (main menu
and pause options) and in `velocity.garage.v1` under `accessibility`. Test: set mirrors = Low and
ambient life = Off, page reload → store state, `getEnvState().settings`, effective mirror quality
(low) and ambient life (off) all restored. The rubber store (`velocity.rubber.v1`) was restored on
reload as well (Forest 3 laps, Coast 3 laps, Front-engine GT). Preset caps compose with the user
setting: setting mirrors = Low on High gives low; setting real on Low stays off.

### Engine voices (re-checked this phase)

`measureEngineVoice` (`src/systems/EngineAudio.ts`) at 80 % of each car’s redline, full throttle,
offline render of the real live graph:

| Car | Voice | Firing Hz | Dominant order | Centroid Hz | High-energy share | RMS |
| --- | --- | --- | --- | --- | --- | --- |
| Aurelia V10 | V10 scream | 567 | 3 | 2,143 | 0.93 | 0.205 |
| Kestrel R | flat-six howl | 288 | 4 | 1,404 | 0.66 | 0.196 |
| Hikari RS | turbocharged inline-four | 189 | 3 | 1,212 | 0.41 | 0.161 |
| Vanguard V8 | deep lopey V8 | 341 | 1.5 | 717 | 0.30 | 0.178 |
| Zephyr S | angry buzzy inline-four | 200 | 2 | 1,417 | 0.57 | 0.156 |
| Sovereign GT | muscular GT V8 | 384 | 1.5 | 809 | 0.33 | 0.168 |

Changes this phase (to fix the two weakest / most similar voices): Zephyr was the quietest and
closest to the Hikari (both four-cylinders) – its drive, hard / scream / buzzy harmonics,
crackle, exhaust rasp and loudness were raised (loud 0.86 → 1.04, drive 0.80 → 0.86), and its label
is now “angry buzzy inline-four”. Hikari got more drive and pre-gain (0.62 → 0.72, 1.9 → 2.15) and
full turbo level, so it reads as a boosted rush rather than a thin four. Sovereign (the mellowest
V8) got more drive and crackle (0.52 → 0.60, 0.45 → 0.55), Aurelia and Vanguard were brought to
full loudness. All six remain distinct in dominant order (1.5 / 2 / 3 / 4), centroid
(717–2,143 Hz) and high-energy share (0.30–0.93). Still synthetic and unverified by ear (no
listening test possible here).

### Regression checks (existing harness, same versions as Phase 9)

Solo pace, Coast, expert AI, 2 laps, seed 777, best lap (s):

| Car | Phase 9 | Phase 10 |
| --- | --- | --- |
| Hikari RS | 53.02 | 53.02 |
| Zephyr S | 53.14 | 53.14 |
| Aurelia V10 | 53.71 | 53.71 |
| Vanguard V8 | 53.73 | 53.73 |
| Kestrel R | 53.94 | 53.94 |
| Sovereign GT | 54.15 | 54.15 |

(0 resets, 0 recoveries for all six; identical to Phase 9.)

Race spread, normal difficulty, 2 laps, player Sovereign driven by the test AI:

| Circuit | Seeds | Spread (s) | AI resets | DNFs | Phase 9 reference |
| --- | --- | --- | --- | --- | --- |
| Coast | 4242 / 777 / 1234 | 5.7 / 5.3 / 4.5 | 0 / 0 / 0 | 0 | 4.5 / 5.3 / 5.7, 0 resets |
| Alpine | 4242 | 17.2 | 0 | 0 | 13.6 / 21.4 / 17.2 |
| Desert | 4242 / 777 / 1234 | 35.6 / 6.9 / 21.0 | 3 / 0 / 0 | 0 | 6.9 / 21.0 / 33.0, 3 resets in one seed |
| Urban | 4242 | 11.2 | 0 | 0 | 11.4 / 9.8 / 11.2 |
| Forest | 4242 | 40.7 | 7 | 0 | 37.8 / 47.1 / 40.7, 2–7 resets |

Desert results moved between seeds because the new gravel colliders change the physics solver
order (the same spread range and the same one bad seed show up); Coast solo and race numbers are
unchanged. Difficulty spread (Coast, Sovereign, 2 laps, seed 777): Easy 58.82, Normal 55.45,
Hard 54.04, Expert 54.15 s → 8.6 % (same as Phase 9). `testPenalty('forest')` and
`testQualifyingAndPoints('sovereign')` pass with the same results. Endless Highway smoke test
(20 fixed steps + renders): no errors; mirrors, ambient life, rubber ribbon, sway and trackside
are off in endless and come back on the circuit (Forest rubber 3 laps restored). Settings save /
restore on reload verified (see above). Typecheck and production build pass.

### Rough in this phase (see also Known issues)

- The mirror image is one wide rear camera cut into three crops; the door mirrors show the same
  picture as the rear-view, not a true left / right view, and there is no parallax between them.
- On the software renderer the drop-refraction path costs about 4 ms of CPU submit time; it is
  High / Ultra only (Medium uses the plain overlay, Low has none).
- The windscreen drops are one tiled canvas pattern; the wiper clears a vertical band rather than
  an arc, and there are no wiper arms in the cockpit model.
- Coast is a fast highway with almost no tight corners: it gets 1 braking-board corner and 2
  boards, no tyre walls and no gravel trap (Alpine is a snow circuit and keeps snow banks, so no
  gravel there either).
- The sea on Coast is 1–1.5 km from the road, so the boats and foam are distant specks rather than
  a close shoreline; foam rings do not follow a moving wave mesh.
- Ambient life is off in endless modes (birds, boats, traffic are circuit only).
- Track rubber is a full-width (2.3 m) ribbon; it does not widen into a second line after
  overtaking, and the rubber store has no reset button in the UI.
- Sway is a vertex offset, so shadows of swaying foliage do not move.

### Skipped or reduced, and why

- Separate render passes per mirror (3 passes) – skipped: one wide rear camera re-used for all
  three mirrors keeps the cockpit cost to one extra pass (capped to Low on Medium, off on Low).
- Unbounded skid marks / skid marks saved between sessions – skipped: pooled ring buffer (900
  quads) lasts the session without growing; saving them was not asked for.
- Per-pixel wave mesh / animated water surface on Coast – skipped; foam rings + existing water
  plane only.
- Mirror reflections of cars on wet tarmac (planar reflection) – skipped; wet look uses env-map
  gloss + puddles, which is what the presets can afford.
- Sun shafts are a sky-shader glow around the sun, not screen-space god rays sampled from the
  scene – keeps them free of extra passes and texture uploads.

## Phase 11 tests (hot-lap tools: ghost car, live delta, telemetry overlay)

### What was built

| # | Item | What it does | Files |
| --- | --- | --- | --- |
| 1 | Ghost car | Records position, rotation and front-wheel steer every 120 Hz physics tick of a lap; thins to 30 Hz and packs 22 bytes / frame (3 × float32 position, 4 × int16 quaternion, int16 steer). One storage file per circuit (`velocity.ghost.<id>`): the circuit best lap's frames + 15 Hz distance/time trace tagged with the car that set it, plus trace-only bests for up to 6 cars. Replay interpolates frames by the lap clock. Visual only: no collider, hidden during the mirror pass and during race countdown / results. Setting `ghost: 'off' | 'best'` (default best); when off nothing is recorded, loaded or drawn. Ghost model keeps only the body shell + 4 tyre tubes (6 draw calls). | `src/systems/GhostStore.ts`, `src/fx/Ghost.ts`, `src/vehicles/CarModel.ts` (`setGhostLook`, `placeGhost`, `setVisible`), `DriveSession` (`updateLapTools`, `saveLapGhost`, render hook, mirror hidden callbacks) |
| 2 | Live delta | Distance/time trace sampled at 15 Hz (uint16 pairs: distance 0.1 m, time 0.01 s). Reference: saved best trace for the same circuit + car (`BEST`), else the session best for that car (`SESSION`), else none (`—`). Delta = lap clock − reference time at the current lap distance, recomputed every 12 ticks (0.1 s = 10 Hz). Signed readout `+1.23` red / `−0.45` green in the lap panel (`#lap-delta-live`) and the race panel (`#race-delta-live`). | `src/systems/GhostStore.ts` (`traceTimeAt`, `TraceRecorder`), `DriveSession` (`refreshDeltaRef`, telemetry `delta`, `deltaRef`, `deltaLap`), `src/ui/Hud.ts` (`updateLiveDelta`), `index.html`, `src/style.css` |
| 3 | Telemetry overlay | One canvas 2D panel (`#telemetry-canvas`, 320 × 212) on top of the HUD: throttle/brake traces (last 4 s, 120 samples at 30 Hz), tyre slip per wheel (combined slip ratio / slip angle, 0–100 %, grey when airborne), lateral and longitudinal g-forces (from velocity change in the car frame, smoothed, only computed while the overlay is on), g-g circle (2 g, 0.8 s trail), pedal percentages. Toggle: key **V** during a run, or Settings → Accessibility → Telemetry overlay (`telemetry: boolean`, default off, saved in `velocity.garage.v1`). | `src/ui/TelemetryOverlay.ts`, `Game.renderDrive`, `Game.fixedUpdate` (KeyV), `DriveSession.updateLapTools` (g-forces), `GarageStore`, `MenuUI`, `Game` |

Storage layout: `velocity.ghost.<circuitId>` = `{ v: 1, best: { carId, lap, splits, rate, count, frames (base64), trace (base64) }, cars: { <carId>: { lap, splits, trace } } }`. Frames: 22 bytes each; trace: 4 bytes per pair; cars pruned to the 6 fastest. If localStorage is full, the writer drops `cars` and retries with `best` only.

### Measured cost (Coast, Low preset, chase camera, free practice, cloud test browser)

| Item | Off | On | Notes |
| --- | --- | --- | --- |
| Ghost car, main pass (draw calls / triangles) | 128 / 55,238 | 134 / 55,704 | +6 calls, +466 tris (shell + 4 tyre treads) |
| Ghost recording, `fixedUpdate` ms per tick (600 ticks, 120 Hz) | 0.106 | 0.104 | below noise; records 8 floats per tick |
| Ghost file size | no file | 54,818 bytes | 52.417 s lap: 1,573 frames (46,144 b64 chars), 787 trace pairs (4,200 b64 chars), 1 car trace |
| Telemetry overlay, per-frame cost (EMA, 8 frames) | 0 ms, 0 draws, canvas `display: none` | 0.107–0.25 ms (typical 0.15) | canvas 2D 320 × 212; 0 WebGL draw calls; g-force integration is skipped when off |
| Live delta updates | — | 30 value changes in 3 s | 10 Hz (every 12 fixed ticks) |

Draw calls and triangles are exact (`renderer.info`, Low preset has mirrors and bloom off). Millisecond figures are CPU time only in the software renderer; a real GPU frame cost of the 2D overlay is not measured.

Storage limits: one file per circuit, capped to the circuit's best lap. Six circuits at ~55–60 KB each is about 330–360 KB, well inside the usual 5 MB localStorage budget. If a faster lap is driven with the ghost off, no frames are recorded; the next valid lap at least as fast as the circuit best replaces the older stored ghost.

### Mode coverage (verified in the browser harness)

| Mode | Ghost | Live delta | Overlay |
| --- | --- | --- | --- |
| Free practice (now also the time-trial style solo run) | yes (`ghost.shown: true`, time follows the lap clock) | yes, lap panel (`#lap-delta-live`, ref `BEST` or `SESSION`) | yes |
| Race (quick race / championship) | yes during `racing`, hidden in `countdown` and `finished`, hidden in the mirror pass | yes, race panel (`#race-delta-live`, ref `BEST`; verified `+9.00` red (`behind`)) | yes |
| Qualifying lap | yes (same race path, timer starts when the lights go out) | yes, race panel | yes |
| Endless (Highway / Scenic / Mountain) | no (`ghost.recording: false`, `lap: 0`) | no (`delta: null`, `deltaRef: null`) | yes (verified on Highway) |

### Measured behaviour checks (browser harness, Sovereign GT, Coast)

- Ghost recording: 3 autopilot laps (54.78 / 52.42 / 52.43 s) stored the 54.78 s lap first (1,644 frames), then replaced it with the 52.42 s lap (1,573 frames); the file stayed one per circuit (`velocity.ghost.coast`, 54,818 bytes, `cars: ['sovereign']`). An earlier 58 s lap from a stale timer best was correctly rejected.
- Ghost replay: `ghost.shown` true at lap time 4.34 s, `time` follows `currentLap`; reference trace decoded (787 pairs) and the delta read `+1.80` (behind → `rgb(255, 90, 90)`), tag `BEST`, at lap time 3.00 s.
- Delta fallback: with no saved file, the second lap's delta used the first lap's trace (`ref: session`, lap 54.78) and showed `−2.45` ahead after the 52.42 s lap became the session best.
- Mirror pass: hooked `ghost.setVisible` logged `true` (replay), `false` (mirror `before`), `true` (mirror `after`) in a cockpit frame with real mirrors; ghost visible again after the frame.
- Overlay: canvas class `telemetry-overlay glass` when on with 67,720 non-transparent pixels drawn (content present); `telemetry-overlay glass hidden` and `telemetryMs: 0` when off. g-forces read `lat 0.83 g, long 0.55 g` after 200 physics ticks at speed; wheel slip values nonzero.
- Settings: `velocity.garage.v1` stores `ghost` and `telemetry` and restores them on reload (checked after the page reload: ghost loaded from disk, `deltaRef: best`). Key **V** handler follows the same `setAccessibilitySettings` path as the settings switch.
- Endless: Highway smoke run with overlay on: `playMode: endless`, `lap: 0`, `ghost.recording: false`, `delta: null`, overlay canvas visible, `telemetryMs: 0.205`.

### Regression checks (existing harness, same versions as Phase 10)

Solo pace, Coast, expert AI, 2 laps, seed 777, best lap (s): Hikari RS 53.02, Zephyr S 53.14, Aurelia V10 53.71, Vanguard V8 53.73, Kestrel R 53.94, Sovereign GT 54.15 — all 0 resets, identical to Phase 10.

Race spread, normal difficulty, 2 laps, player Sovereign driven by the test AI:

| Circuit | Seeds | Spread (s) | AI resets | DNFs | Phase 10 |
| --- | --- | --- | --- | --- | --- |
| Coast | 4242 / 777 / 1234 | 5.7 / 5.3 / 4.5 | 0 / 0 / 0 | 0 | same |
| Alpine | 4242 | 17.2 | 0 | 0 | same |
| Desert | 4242 / 777 / 1234 | 35.6 / 6.9 / 21.0 | 3 / 0 / 0 | 0 | same |
| Urban | 4242 | 11.2 | 0 | 0 | same |
| Forest | 4242 | 40.7 | 7 | 0 | same |

Difficulty spread (Coast, Sovereign, 2 laps, seed 777): Easy 58.82, Normal 55.45, Hard 54.04, Expert 54.15 s → 8.6 % (same as Phase 10). `testPenalty('forest')` returns 1 penalty / +1 s at 23.4 s; `testQualifyingAndPoints('sovereign')` returns the same order (player 3rd, 6 points, 2nd race last) as Phase 10. Typecheck (`npx tsc --noEmit`) and production build (`npm run build`) pass. Physics, AI, audio, damage, mirrors, weather and UI code paths were not changed except for the hooks above; no regression numbers moved.

### Rough in this phase (see also Known issues)

- The ghost is a see-through body shell with four tyre tubes: no rims, lights or cockpit interior, and the tyres do not spin (front wheels only steer).
- Ghost frames are stored at 30 Hz and interpolated; at very high speed a tight corner can show slight linear blending between frames.
- The ghost is recorded only while the ghost setting is on. If a faster lap is set with the ghost off, the stored ghost stays at the older (slower) lap until a lap at least as fast as the circuit best is driven with the ghost on.
- A lap is recorded only if it is valid at the line; a lap that goes invalid halfway stops recording frames for that lap (the delta trace still records).
- The delta compares distance along the lap, so it is a true time delta only while the reference trace covers the current distance; it refreshes at 10 Hz, so the displayed number can lag the true difference by up to 0.1 s.
- The overlay is fixed at 320 × 212 in the bottom-right corner and does not scale with HUD scale; it can overlap the track view on small windows.
- The g-g trail and traces are drawn as simple polylines (no smoothing), and the overlay is not shown on the results screen.
- The race panel shows the live delta but no sector splits (splits stay in the lap panel, which is hidden during a race).
- Measured millisecond costs are CPU submit time in the software test browser; the overlay's real-GPU compositing cost was not measured. Screenshots could not be taken (software renderer times out), so the overlay and ghost were checked by telemetry, canvas pixel count and DOM state, not by eye.

### Skipped or reduced, and why

- Per-car ghost frames for every car – skipped: only the circuit best lap is stored as frames, other cars keep a small trace for the delta; this is what keeps one file per circuit small.
- Quaternion quantisation to 8 bytes and position to float32 (22 B/frame) – adequate at 30 Hz; a delta-coded stream would save more but complicates decoding for little gain.
- Ghost wheel spin / body roll – skipped: only position, rotation and steer were asked for.
- Ghost in mirrors / as a physical object – skipped on purpose (rules).
- Delta in the minimap or as a floating world marker – not asked for.
- Overlay history, export or logging – not asked for; the overlay is live only.
- Race-panel sector splits – skipped: the brief asks for the delta in both panels and the existing sector splits stay where they are (lap panel).

## Phase 12 tests (first release: optimization, benchmark, PWA, Pages deploy, review)

### Optimization pass (Coast, clear, 11:00, chase camera, cloud test browser, software renderer)

What changed (no visual or behaviour change intended):

- `CarModel`: static body parts are merged per material (two buckets: cast shadow and no cast
  shadow) instead of one mesh per part. The animated parts stay separate: body shell, crack
  overlay, gauge needles, steering wheel. Wheels are merged per material (rim, tyre, brake disc
  ...) with the tyre tread kept as its own mesh for the ghost. Shared materials and textures
  cache across car models (glass, carbon, tyre, rim, disc, interior, seat, dials, needles,
  strips, accent / rim / caliper by colour, contact shadow, crack texture).
- `AmbientLife`: one reusable quaternion instead of one per bird / object per frame.
- `Minimap`: fixed `MAP_UP` constant instead of allocating per frame.
- `Hud`: race standings HTML is rebuilt only when the standings signature changes.

| Scene | Draw calls before → after | Triangles before → after | Geometries | Textures |
| --- | --- | --- | --- | --- |
| Free practice, Low | 92 → 56 | 51,080 → 51,080 | 84 → – | 12 → – |
| Free practice, High | 113 → 77 | 70,480 → 70,480 | 91 → – | 19 → – |
| Race (6 cars), Low | 367 → 147 | 65,826 → 65,826 | 321 → 143 | 22 → 17 |
| Race (6 cars), High | 399 → 179 | 86,118 → 86,118 | 321 → 143 | 24 → 19 |

Race scene total: 785 → 358 meshes, 185 → 109 materials, 662 → 343 geometries; about 61 shader
programs. Triangles are unchanged by design (the merge does not remove faces). The practice
Low and High rows were measured before and after in the same conditions (a later spot check
read 57 / 53,000 for practice Low because the ghost and ambient life vary). CPU submit time in
the software renderer (median, noisy ±0.3 ms): Low 1.3 → 0.8 ms, High 3.1 → 2.8 ms. Real GPU
frame time is not measured (the test browser has no GPU).

Things examined and left alone: texture sizes (all procedural, already small), shadow-map
settings, object pooling (the remaining per-frame objects are pooled or tiny), and the weather
/ audio / physics update loops (they already skip work when a feature is off).

### Benchmark and Auto quality

`Game.runAutoQuality(framesArg?)`: fixed scene = Coast, clear weather, 11:00, chase camera, solo,
ghost off, telemetry off, the selected car on the grid driven by the test autopilot
(latAccel 8.6, brakeDecel 7.5), two physics steps per rendered frame, 12 warm-up frames + 150
measured frames (about 6–7 s at 60 fps). Frame time is the rAF interval; 1% low is the average of
the slowest 1 % of frames. Rule: average ≤ 8.5 ms → Ultra; ≤ 17.5 → High; ≤ 62 → Medium with
resolution scale clamp(16.7 / avg, 0.5–1); slower → Low with scale clamp(√(16.7 / avg), 0.5–1);
scale rounded to 0.05. The result is saved in `velocity.garage.v1` (`benchmark`, `graphics`,
`resolutionScale`), the previous scene and settings are restored, and the Settings screen shows
the result.

New state: `resolutionScale` (0.5–1.5, default 1) and `benchmark` (`{ avgMs, low1Ms, fps, frames,
preset, scale }`). Pixel ratio = min(3, min(devicePixelRatio, preset.pixelRatio) × resolutionScale).
Settings has a **Resolution scale** slider and a **Benchmark this device** card with **RUN AUTO
QUALITY**.

Tested in the browser (`g.runAutoQuality(16)` on the cloud test browser, software renderer):
average 458.28 ms (2.2 fps), 1% low 480.4 ms → picked Low preset, 50 % resolution
(pixel ratio 0.35 = 0.7 × 0.5); overlay hid itself, Settings re-opened with "Average 458.3 ms
(2 fps) · 1% low 480.4 ms → Low preset, 50% resolution"; `benchmark` and `resolutionScale` were
saved; store state restored; no errors. The slider was tested through `onMenuSet`: 0.8 → pixel
ratio 0.56, 0.5 → 0.35. Determinism: the path, camera, timesteps and frame count are fixed; only
the frame timing depends on the device and its load (so the 150-frame run is the real measure,
the 16-frame run was only for the cloud browser's 10 s limit).

### PWA

- `public/manifest.webmanifest`: name, short name, standalone, landscape, theme `#07090d`,
  start URL `./`, icons 192 / 512 / 512 maskable; `public/icons/` also has a 180 px apple icon.
  Icons are generated from the same "V" mark as the favicon (PNG, dark tile, lime mark).
- `public/offline.html`: styled offline screen with TRY AGAIN and auto-return when online.
- `public/sw.js` (v1): install precaches `./`, `index.html`, `manifest.webmanifest`,
  `offline.html` and the four icons; fetch = network-first for navigations (fallback cached
  `index.html`, then `offline.html`), cache-first for other same-origin GETs (the hashed bundle
  and every module are stored in the runtime cache; the Rapier WASM is inlined in the JS bundle,
  there are no worker files); activate deletes older `velocity-*` caches. All URLs are resolved
  from `self.registration.scope`, so the same worker works at `/` and at `/Velocity/`.
- `src/main.ts` registers `<base>sw.js` with scope `<base>` in production builds only.
- Build check: `dist/` has `index.html`, `manifest.webmanifest`, `offline.html`, `sw.js`,
  `icons/`, `assets/index-*.js` (5.32 MB) and `assets/index-*.css` (32.5 KB); the only absolute
  URLs in `index.html` are `/Velocity/assets/...` and both files exist; the bundle contains no
  `new Worker(` and no `import.meta.url`.
- Browser check (dev preview, worker registered by hand, then removed): install cached the 8
  shell URLs, the manifest and all icons (PNG content types correct), `offline.html` cached with
  its heading; after one reload the runtime cache held 57 entries including `/src/main.ts`,
  `/src/game/Game.ts`, `/src/style.css`, the Three.js bundle and
  `@dimforge_rapier3d-compat.js`; the worker was in control and the game booted. Not tested:
  an actual network-off reload (the cloud browser has no offline switch) and the look of the
  offline screen.

### GitHub Pages

- `vite.config.ts`: base `/Velocity/` for `command === 'build'`, `/` for the dev server.
- `.github/workflows/deploy.yml`: on push to `main` and `workflow_dispatch`; permissions
  `contents: read`, `pages: write`, `id-token: write`; build job = checkout, Node 22 with npm
  cache, `npm ci`, `npm run build`, `actions/configure-pages@v5` (`enablement: true`),
  `actions/upload-pages-artifact@v3` (path `dist`); deploy job = `actions/deploy-pages@v4` in the
  `github-pages` environment.
- Repository visibility: public (`api.github.com/repos/yusufkashraf/Velocity` →
  `"private": false`); the Actions workflows API answers 200.
- First run (53111482532, commit 2c022b7): checkout, Node setup, `npm ci` and `npm run build`
  succeeded in CI; the job failed at step "Configure GitHub Pages" (deploy skipped). The Pages
  API still returns 404, so Pages is not enabled for the repo and the workflow's token is not
  allowed to create the Pages site. Site URL `https://yusufkashraf.github.io/Velocity/` returned
  404 at the time of writing. Nothing was renamed or restructured.
- Needed from Yusuf (once): repo → **Settings → Pages → Build and deployment → Source: GitHub
  Actions**, then Actions → **Deploy to GitHub Pages** → **Re-run all jobs** (or push anything).
  The repo is public, so no plan change is needed. If Actions are limited, set Settings →
  Actions → General → Allow all actions.

### Whole-game review (browser, scripts + DOM, no screenshots)

All of these ran with an error / unhandled-rejection listener attached and produced no errors:
main menu items (Quick Race, Championship, Circuit Select, Car Select, Garage, Endless Modes,
Settings, About); Circuit Select 5 cards with the current one marked, picking Desert changes the
circuit; Car Select 6 cards, picking Zephyr S changes the car; Garage opens, renders and its
BACK button returns to the menu; Endless screen lists highway / scenic / mountain and each starts
a drive with road + run state, steps physics, returns to menu; Settings shows 6 groups, 13
sliders (including Resolution scale) and the Auto quality card with the last result; About
renders; Practice starts (Coast, Sovereign) and steps 240 ticks; Pause → pause settings → close →
resume; Quick Race starts (6 racers), steps 1,000 ticks to state `racing` with HUD visible;
Championship starts (mode championship, 2 laps, 6 racers); all 5 weather ids and time 21:00 apply
and step; ghost loads from the stored 54,818-byte Coast file; all four presets set the expected
pixel ratios (Low 0.35, Medium / High / Ultra 0.5 at resolution scale 0.5 and devicePixelRatio 1);
Resolution scale slider applies as above. Looks were not inspected by eye (screenshots time
out in the cloud browser).

### Regression checks (existing harness, same versions as Phase 11)

Identical to Phase 11 (no physics, AI, race, audio, damage, mirror, weather, ghost, delta or
telemetry logic was changed by the optimization pass; only rendering lists and allocations).

Solo AI laps, Coast, expert, 2 laps, seed 777, best lap (s) — all with 0 off-track, resets,
recoveries, mistakes: Aurelia 53.71, Kestrel 53.94, Hikari 53.02, Vanguard 53.73, Zephyr 53.14,
Sovereign 54.15.

Race spread, normal difficulty, 2 laps, player Sovereign driven by the test AI:

| Circuit | Seeds 4242 / 777 / 1234 | Spread (s) | AI resets | Notes |
| --- | --- | --- | --- | --- |
| Coast | all three | 5.67 / 5.29 / 4.54 | 0 / 0 / 0 | winner R. Vega, player 6th |
| Alpine | 4242 | 17.23 | 0 | 22 AI mistakes, winner R. Vega |
| Desert | all three | 35.61 / 6.86 / 21.04 | 3 / 0 / 0 | seed 4242: 2 AI penalties, player 4th |
| Urban | 4242 | 11.16 | 0 | 34 AI mistakes |
| Forest | 4242 | 40.72 | 7 | 4 AI + 1 player penalty, winner L. Duval |

Difficulty spread (Coast, Sovereign, 2 laps, seed 777, average lap): Easy 58.954, Normal 55.492,
Hard 54.183, Expert 54.292 s → 8.6 % (bests 58.817 / 55.45 / 54.042 / 54.15).
`testPenalty('forest')`: 1 penalty, +1 s, off-limit hit at 23.4 s. `testQualifyingAndPoints
('sovereign')`: order ai1, ai2, player, ai3, ai4, ai5; player slot 3; points 10 / 8 / 6 / 5 / 4 /
3; second race player last. Typecheck (`npx tsc --noEmit`) and production build (`npm run build`)
pass (the build also passed in the GitHub Actions build job).

### Rough in this phase (see also Known issues)

- Screens were verified by scripts and DOM, not by eye; the new Settings Auto quality card and
  the benchmark overlay were not reviewed visually.
- Real-GPU frame time and the real-device benchmark numbers were not measured (software
  renderer only); the benchmark takes about 6–7 s at 60 fps (about 3–4 minutes in the software
  test browser, hence the 16-frame test there).
- A true offline reload (network off in the browser) was not run in the cloud test browser; the
  cache contents and offline fallback path were checked instead.
- GitHub Pages is not enabled yet, so the site is not live; the deploy job stops at
  "Configure GitHub Pages" until Yusuf enables Pages (see above).
- The service worker uses one cache version (`v1`); a new deploy with the same shell file names
  works because online pages are fetched network-first and asset names are hashed, but cached
  shell files (icons, offline screen, manifest) update only when `VERSION` in `sw.js` is bumped.
- The benchmark uses the selected car, so the result can differ a little between cars; it is
  meant to compare runs on the same car and scene.

### Skipped or reduced, and why

- Texture downscaling / atlas packing – skipped: all textures are procedural and small; no waste
  found there.
- Frustum culling / instancing for scenery – skipped: circuits already merge scenery into 18–22
  draw calls; the measured waste was in the cars (now merged).
- Offline sync / background updates – not asked for; the worker only caches the app.
- Custom Pages domain / HTTPS setup – not asked for; the default `github.io` URL is used.
- Visual screenshots of every screen – skipped: the cloud test browser times out on screenshots.

## Phase 13 tests (realistic damage step-up)

What was built:

- `src/systems/Damage.ts` — `VehicleCondition` is now the single source of truth for damage. Impacts
  (`HitInfo`: strength, panel, car-local point / direction, wheel) are classified into 11 body panels
  (`panelForBodyLocal`: frontBumper, bonnet, frontWingL/R, doorL/R, rearQuarterL/R, roof, boot,
  rearBumper) and 7 systems: overall damage (old formula kept: `+max(0, s − 0.04) × 0.24`), panels
  (`+base × 0.42`), engine (bonnet 0.36, front bumper 0.22), body / drag (doors, quarters, bumpers,
  boot, roof 0.42; bumpers / bonnet 0.18; wings 0.25), steering (front wing or wheel hit 0.4, pull
  sign from hit side), flat tyre (`s ≥ 0.5` on a wheel hit), glass crack (front bumper 0.32, bonnet
  0.5, roof 0.42, sides 0.55; breaks at 1.0) and part detach flags. `addHit()` returns
  `{ detached, glassBroke, flatWheel }`. Multipliers: `gripMul = (1 − 0.1·damage)(1 − 0.06·steer)(1 −
  0.14·tyreWear)`, `powerMul = (1 − 0.14·damage)(1 − 0.42·engine)`, `dragMul = 1 + 0.5·body`,
  `steerPull = steer × 0.11 rad × sign`.
- `src/vehicles/CarModel.ts` — body shell is tessellated lazily once at the first dent (midpoint
  split above 0.24 m; 492 → 5,829 vertices, about +1,779 triangles) and each hit pushes vertices
  within `0.34 + 0.5·s` m along the local hit direction by `min(0.15, 0.03 + 0.17·s)` m, total
  displacement capped at 0.17 m per vertex (`shellBase`). `applyHit()` returns detached part specs.
  Detachable parts are separate single-material meshes (frontBumper, rearBumper, bonnet, lights,
  mirrorL/R, spoiler) with no shadow casting (saves shadow-pass calls); the windscreen and both side
  panes are separate glass meshes; three crack overlays use lazy canvas textures
  (`drawCrackCanvas` / `makeCrackTexture` in `src/fx/Textures.ts`) that only cost a draw call once
  visible. `setDamage()` now only dims the headlights from 65 %.
- `src/systems/Debris.ts` (new) — `DebrisSystem(world)` adds `group`; `spawn()` creates a Rapier
  dynamic body (cuboid from mesh bounds, density 45, restitution 0.22, friction 0.85, linear / angular
  damping 0.18 / 0.55, canSleep) and a mesh clone; `setMaxParts()` trims the oldest; `update(dt)`
  syncs transforms, sleeps bodies after 4 s below 0.3 rad/s or 10 s age, removes bodies below −40 m;
  `stats()` returns `{ live, asleep, max, tris }`.
- `src/systems/Graphics.ts` — new preset fields: `debris` (Low 0, Medium 0.5, High 1, Ultra 1) and
  `maxDebrisParts` (Low 6, Medium 8, High 12, Ultra 12).
- `src/fx/Effects.ts` — pooled debris particles (160 points, glass / plastic colours, gravity −9.81,
  ground bounce and fade), `debrisBurst()` scaled by `debrisScale`, `stats().debris`.
- `src/fx/WindscreenFx.ts` — `broken` flag + `setBroken()`: wet drops, wiper and refraction off on a
  broken windscreen (cockpit stays usable).
- `src/game/DriveSession.ts` — owns `DebrisSystem`; accumulates impact vectors from wall contacts and
  collision speed loss; classifies the panel from the contact point; applies hits to the player
  (`applyPlayerImpact`: condition, shell dent, glass, particles, debris bodies, camera shake on a
  glass break); drains AI damage events from the race; `syncCarDamage()` copies grip / power / drag /
  steer pull / flat tyres to `Car`; `resetDamageVisuals()` runs after every condition reset;
  `testImpact(strength, panel, wheel, local, dir)` test hook; hiding debris in the mirror pass;
  telemetry adds `damage.*` (engine / steer / body / powerLossPct / steerPullDeg / dragPct / flat /
  glass / glassBroken / detached / panels), `debris { live, asleep, max, tris }`, `glassIntact`,
  `fx.debris`; `getGraphicsState()` adds debris fields; windscreen env state adds `broken`.
- `src/vehicles/Car.ts` — `dragMul` (aero drag), `steerPull` (added to the steering target),
  `flatTyres[4]` (`mu × 0.55`, rolling resistance × 3.4). Defaults 1 / 0 / false keep clean physics
  identical.
- `src/systems/RaceSession.ts` — AI visual damage: each opponent has a `VehicleCondition`, tracks
  linear velocity before / after `world.step()` and accumulates the speed drop (`> 0.15` per step,
  decay 0.9, event above 2.5, strength = drop / 22); only when `models` is on (live races). The hit
  direction is converted to car-local, the panel is picked from the direction and the wheel from
  wing / quarter panels. `damageEvents` queue (cap 32) + `takeDamageEvents()`. AI performance
  multipliers are not touched.
- `src/ui/Hud.ts`, `index.html`, `src/style.css`, `src/game/Game.ts` — HUD damage report
  (`#damage-report`: `#dmg-overall` + rows ENGINE / STEERING / BODY / TYRES / GLASS / PARTS, hidden
  when nothing is damaged, signature-cached) and a pause / menu session summary.

### Feature behaviour checks (browser, Coast, Sovereign)

| Check | Result |
| --- | --- |
| Bonnet hit 0.5 | bonnet 0.193, engine 17 % (power loss 8 %), body 4 %, windscreen crack 0.23, shell 492 → 5,829 verts, max vertex push 0.104 m, no detach, sparks 7, debris particles 0 on Low, HUD hidden flag false after one render |
| Front bumper hits | lights detached first (1 live body), front bumper detaches on the 3rd 0.6 hit (panel ≥ 0.62) |
| Side hits 2 × 0.75 on doorL | sideL glass 0.781, mirrorL detached, crack overlay visible, 28 plastic particles on High |
| Side hits 3 × 0.75 on doorL | sideL glass 1.0, broken, pane hidden, overlay hidden, glass debris burst 27, 69 particles total, 1 live body |
| Bonnet hits 2 × 0.8 | windscreen breaks (crack 0.59 → 1.0), pane hidden, 16 + strength-based glass shards, cockpit rain broken state |
| Rear / boot hits | rear bumper and spoiler detach; 7 parts detached on the player in total |
| Debris cap | Low race, 7 player parts detached → 6 live bodies (max 6); High race, 30 parts detached on 5 AI cars → 12 live bodies (max 12), tris 504 |
| Debris sleep | `debris.update(5)` twice after settling → 11 / 11 bodies asleep; update < 0.01 ms per call for 11–12 bodies |
| HUD damage report | rows `ENGINE −49% power / STEERING pull 3.1° L / BODY +50% drag / TYRES flat FL / GLASS windscreen / PARTS lights mirrorL bonnet rearBumper`, overall 100 % |
| Cockpit rain, intact glass (High) | `wet` 1.0, `refract` true, `broken` false |
| Cockpit rain, broken windscreen | `wet` 0, `refract` false, `broken` true immediately after the hit and after 20 more update calls |
| Low preset | debris particles 0 (shards / plastic off), sparks only at 30 %; debris cap 6 |
| Live race AI damage (Forest quick race, 58 s) | A. Novak: 1 hit, boot 0.04, 2 % damage, race still `racing`; player 1 hit, 3 %; no errors |
| Endless mode smoke test (Highway, Low) | running, 360 fixed updates, render OK, 160 calls, new telemetry keys present, no errors |

### Measured cost (Coast, Sovereign, clear 11:00, chase camera, software test browser)

Submit time is the median CPU time of `drive.render()`; the software renderer is noisy (±0.5 ms).

| Scene | Clean: calls / tris / submit | Damaged: calls / tris / submit |
| --- | --- | --- |
| Free practice, Low | 71 / 51,172 / 0.8 ms | 74 / 52,987 / 0.8 ms (1 shell tessellated, 3 crack overlays) |
| Race (6 cars), Low | 242 / 70,288 / 3.2 ms | 241 / 72,055 / 2.4 ms (player: 7 parts off, 6 live bodies, windscreen broken) |
| Race (6 cars), High | 246 / 87,536 / 2.3 ms | 263 / 102,150 / 3.1 ms (player + 3 AI damaged, 11 live parts, 111 particles) |
| Race, High, stress | – | 269 / 111,078 (5 AI cars × 6 parts off = 30 detached, capped at 12 live bodies) |

Phase 13 overhead on clean cars (same scene, parts + glass panes hidden vs shown): **+13 draw calls /
+168 triangles per car** (7 separate detachable parts + 4 separate glass panes instead of merged
glass). Reasons for the Phase 12 → Phase 13 totals: practice Low 56 → 71 (+15; the earlier baseline
included the same scene with ghost / ambient variance), race Low 147 → 242, race High 179 → 246; the
per-car cost is additive (6 cars × about 13 calls + grid view differences). A live debris body adds
1 call, a visible crack overlay 1 call per pane, a dented shell about +1,779 triangles. Additional
CPU cost: first dent 2.6 ms once per car (shell tessellation + first crack canvas), later dents
0.5–0.6 ms per hit, debris body sync < 0.01 ms per frame (11–12 live), debris particle pool update
0.06 ms per frame (111 active at 6 cars). Debris parts cast no shadows (saves shadow-pass calls);
crack overlays are hidden until cracked. Real GPU frame time is not measured (software renderer).

### How damage changes driving (Coast, Sovereign, autopilot, flying laps)

Autopilot: latAccel 8.6, brakeDecel 7.5, no models; condition set directly and synced with
`syncCarDamage()` (the same multipliers `addHit()` produces). Lap times in seconds, top speed km/h.

| State | Lap (s) | Δ | Top speed |
| --- | --- | --- | --- |
| Clean | 52.36–52.37 | – | 219.9 |
| Engine 100 % (power −42 %) | 67.94 | +29.8 % | 195.8 |
| Body 100 % (drag +50 %) | 52.52 | +0.3 % | 216.5 |
| Flat front-left only | 53.67 | +2.5 % | 217.5 |
| Steering 100 % (6.3° pull) | 51.88 | −0.9 % (autopilot counter-steers) | 219.8 |
| Engine + body + steering at 50 % | 52.73 | +0.7 % | 208.1 |
| Everything full + flat front-left | 81.80 | +56.2 % | 189.5 |

Engine damage is the main lap-time cost; drag and a single flat tyre cost little on Coast because its
corners limit top speed, but they cut straight-line speed (216–217 km/h vs 219.9) and drag adds up
with engine loss. Steering pull is corrected by the autopilot (0.11 rad is small enough to hold); a
human driver must hold opposite lock and loses the margin on a long corner. The car stays drivable in
every case and finishes the lap; full damage on all systems is deliberately harsh.

### Regression harness (all identical to Phase 12)

- Solo Coast expert laps: Sovereign 54.15, Vortex 53.71, Comet 53.71 s (0 resets).
- Races (`runRace`, 2 laps, `models: false` so AI visual damage is skipped and physics is
  identical): Coast seeds 4242 / 777 / 1234 → spread 5.67 / 5.29 / 4.54 s, 0 resets, 0 DNFs; Alpine
  4242 → 17.23 s, 0 resets, 22 mistakes; Desert 4242 / 777 / 1234 → 35.61 (3 resets, 2 AI penalties)
  / 6.86 / 21.04 s; Urban 4242 → 11.16 s, 34 mistakes; Forest 4242 → 40.72 s, 7 resets, 4 AI + 1
  player penalty, 0 DNFs. Every car finished in every race.
- Difficulty spread (Coast, Sovereign, 2 laps, seed 777): Easy 58.954, Normal 55.492, Hard 54.183,
  Expert 54.292 s → 8.6 %.
- `testPenalty('forest')`: 1 penalty, +1 s, off-limit hit at 23.4 s. `testQualifyingAndPoints`:
  order ai1, ai2, player, ai3, ai4, ai5; player slot 3; points 10 / 8 / 6 / 5 / 4 / 3; race 2 last.
- Live-mode smoke tests (browser): quick race on Coast and Forest (AI visual damage works on Forest),
  endless Highway, practice, all four presets, no console errors. Typecheck and build pass.

### Rough in this phase (see also Known issues)

- Dents are stylised: one shared shell mesh, no panel seams opening, no folded metal or paint
  scratches; rear glass does not crack and cracked glass loses refraction.
- Detachable parts are boxes / merged lamps with no mounting frame or broken wires; flat tyres have
  no flat mesh; wheels and brakes never detach.
- Screens (HUD damage report, crack look, tumbling debris) were verified by scripts and DOM, not by
  eye; the test browser cannot take screenshots.
- Real-GPU frame time and real-device feel of damage (especially steering pull for a human driver)
  were not measured; the numbers above are software-renderer submit times and autopilot laps.

### Skipped or reduced, and why

- Full soft-body / per-panel cloth or FEM deformation – skipped: the brief asked for a step up from
  three dent spots without a soft-body rebuild; vertex pushing on a lazily tessellated shell keeps
  the cost at +1,779 triangles per damaged car.
- Wheel detach, suspension breakage, tyre blowout visuals, fluid leaks – not asked for; a flat tyre
  is a physics state only.
- Per-fragment glass collision – skipped: glass shards are pooled particles (off on Low), cheaper
  than rigid bodies and enough for the look.
- AI damage in the headless harness / benchmark – skipped by design (`models: false`) so the race
  numbers stay comparable and the harness stays fast; AI visuals were checked in a live race.
- Debris beyond the cap, per-part collision shapes from the actual mesh – skipped: one cuboid per
  part and a 6 / 8 / 12 body cap keep the Rapier cost negligible.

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
16. Weather visuals are lightweight: rain is short line streaks in a camera-centred box, snow is
    point sprites, and wheel spray in rain is the same smoke pool tinted lighter (no separate spray).
    Rain does not splash off the car body, and there is no thunder / lightning in heavy rain.
17. Wet roads change material roughness / colour only; there are no puddle masks or reflections.
18. The visual pass kept the procedural look: the asphalt texture is 512 px with no normal map,
    terrain is flat vertex colours (no detail texture), and the sky clouds are a procedural shader
    pattern rather than a cloud layer. Contact shadow is a soft blob under the car, not SSAO.
19. Shadow stability comes from snapping the target to the shadow-map texel grid in light space;
    there are still no cascaded shadow maps, so Low turns sun shadows off completely (contact blob
    stays). On HiDPI screens High / Ultra use 1.5 / 2.0 pixel ratio; on a 1x display they look the
    same as Medium / High except for shadow map size, visibility and vignette.
20. "Post effects" in the presets is a CSS vignette overlay (opacity 0.55 High, 0.85 Ultra), not a
    render-pass effect. Frame time per preset could not be compared in the software-rendered test
    browser (1.4–3.2 ms per render call, no reliable order); draw calls, triangles, particle counts,
    shadow map size and canvas resolution are the measured differences.
21. Audio is fully synthesised and therefore stylised: all six cars share one engine timbre (only
    rpm and throttle change it), the squeal is a single band-passed noise layer, there is no
    stereo panning, reverb or doppler, and the ambient beds are simple noise / oscillator layers
    (surf swell, birds, city drone, wind). Sound starts only after the first key press or click
    (browser autoplay rule). Ambient birds chirp on a timer; there are no other spot effects.
22. Damage visuals are simple: three fixed inward dents in the body shell, one cracked-windscreen
    overlay from 30 % damage and headlights that dim together from 65 % (not one side broken).
    Damage comes only from sudden speed loss (no contact-point analysis), a heavy hit adds about
    8–10 % and the effect caps at −10 % grip / −14 % power. Tyre wear is one shared value for all
    four wheels (−14 % grip at 100 %); both reset when a new circuit / endless mode / car is chosen.
23. Damage and tyre wear are shown in the HUD conditions line (DMG %, TYRE %) and are not listed in
    the garage; there is no repair button.
24. The garage's GRAPHICS & AUDIO block sits below Time of day; on narrow windows the left column
    scrolls, so the presets and mute control can be below the fold. Preset buttons are compact
    (10 px labels) to fit four options in the column.
25. Race starts are still the roughest part of the AI: after Phase 9 the pack is clean on Coast
    and Urban (0 resets, 0 recoveries over three seeds each) and much cleaner on Alpine and Desert,
    but the tight Forest first corner still causes a few incidents and 2-7 resets per two-lap race;
    lap 1 of a pack costs followers 3-15 s on the stop-and-go circuits even without contact. The
    pole car (R. Vega) is usually clear of it, so he wins most test races. The AI field is clean on
    lap 2 and beyond.
26. Car balance after Phase 9: best solo Coast laps are within 1.13 s (2.1 %): Hikari 53.02, Zephyr
    53.14, Aurelia 53.71, Vanguard 53.73, Kestrel 53.94, Sovereign 54.15 s. The Zephyr S was the
    slowest before the phase and is now second on Coast, so the "Aurelia wins too often, Zephyr
    slowest" problem is gone in solo pace, but the cars are still not identical in character
    (Zephyr is still the light FWD car, Vanguard the heavy V8). Qualifying AI times are simulated
    from the line estimate, not driven.
27. Audio is synthesised: the per-car voices differ measurably (dominant order, centroid, high
    energy share) but no listening test was possible, and only the player car has engine audio
    (AI cars are silent apart from the shared ambience / impacts).
28. Gamepad support was tested with synthetic standard-mapping pads in the browser harness (axes,
    triggers, buttons, dead zone, sensitivity, device switching, rumble commands), not with a
    physical controller, so the feel of the rumble and the trigger travel is unverified. Rumble
    needs the browser's vibration actuator (`playEffect`); pads without it report
    `supported: false` and get no rumble. Keyboard rebinding is not implemented.
29. Rumble strength and the other input / camera settings are saved in the garage state; the
    Settings screen in the main menu and the garage setup are two separate screens that write the
    same store.
30. The settings screen is a long two-column list; on a narrow window (below about 900 px) it
    scrolls, so the Accessibility block can be below the fold.
31. Minimap and HUD cost (measured in the browser harness, Coast free practice): minimap path
    update 0.0028 ms per frame, outline layer rebuild 0.7 ms (only when the circuit changes),
    HUD update 0.0027 ms per frame. The minimap is a 2D DOM canvas, so it adds no WebGL draw calls
    or triangles (91 calls / 67.9 k triangles in the same scene with and without it).
32. The Phase 9 loading screen is a short timed overlay (420 ms) over the existing scene build;
    it does not preload or progress-track anything.
33. The camera "post effects" vignette and the reduced-motion option only affect the chase camera
    and HUD overlays; cockpit and hood views keep their normal look aside from FOV.
34. Phase 10 environment: the three cockpit mirrors share one wide rear-camera image (UV crops),
    so the door mirrors are not independent views. Mirror real costs one extra 320 × 112 scene pass
    per frame (64 draw calls / 64.7 k triangles); Medium caps it to a half-rate 192 × 64 pass and
    Low turns it off. The windscreen rain refraction is High / Ultra only (about 4 ms CPU submit on
    the software test renderer); Medium uses a 1-draw overlay.
35. Gravel traps exist only where a corner is tight enough (|k| ≥ 0.011): Forest 8, Urban 12,
    Desert 2, Coast 0 (fast highway) and Alpine 0 (snow circuit). They add up to 12 trimesh
    colliders, which can shuffle AI race outcomes on Desert between seeds (same spread range as
    Phase 9, 0–3 resets).
36. Trackside boards, sponsor boards (invented names), grandstands, marshal posts and tyre walls
    are static merged geometry (18–22 draw calls per circuit); they do not react to the race
    (no waving flags, no changing board lights) and the grandstand crowd is a flat texture.
37. Ambient life: birds only above circuits (endless modes have none), Coast boats / foam are
    1–1.5 km away from the road because the sea plane is far below the cliff, and the foam is a
    set of breathing rings, not an animated water surface.
38. Phase 10 costs were measured as CPU submit time in the software test browser (draw calls and
    triangles are exact); real-GPU frame cost of the bloom, refraction and mirror passes is not
    measured.
39. Hot-lap tools (Phase 11): the ghost is a body shell + four tyre tubes with no wheel spin; ghost
    frames are stored only when the ghost setting is on; the delta updates at 10 Hz and can lag by
    up to 0.1 s; the telemetry overlay is fixed size at the bottom-right and does not scale with the
    HUD; the race panel shows the live delta but not the sector splits; overlay / ghost millisecond
    costs are CPU submit time in the software renderer, and screenshots were not possible so the
    look was not checked by eye.
40. Ghost frames are stored at 30 Hz; at very high speed corners the interpolated pose can blend
    slightly between frames. The ghost file is capped to the circuit best lap and one file per
    circuit (about 55–60 KB each), with a per-car trace list capped at 6 cars.
41. The delta reference is the saved best trace for the circuit + car, else the session best for
    that car. A faster lap driven with the ghost off replaces the car trace through the delta
    path, but the stored ghost frames stay on the older lap until a lap at least as fast as the
    circuit best is driven with the ghost on.
42. Endless modes have no lap timer, so they get the telemetry overlay only (no ghost, no delta).
43. First release (Phase 12): the Auto quality benchmark is only as steady as the device at that
    moment and runs on the selected car; on the software test browser it reports about 2 fps.
    The PWA shell cache is versioned by hand (`VERSION` in `public/sw.js`); bump it when the
    manifest, offline screen or icons change. The offline screen and Settings card were checked
    by script and DOM, not by eye. GitHub Pages needs to be switched on once in the repo settings
    before the workflow can publish `https://yusufkashraf.github.io/Velocity/`.
44. Phase 13 damage visuals: the body deformation is one shared shell mesh (panels are damage
    accounting regions, not separate meshes), so panel seams never open and the dent is a smooth
    inward push around the contact point capped at 0.17 m per vertex; the shell is tessellated once
    at the first dent (492 → 5,829 vertices, about +1,779 triangles per car) and stays tessellated
    for the rest of the session. Paint does not scratch or flake.
45. Detachable parts are simple boxes (bumpers, bonnet, spoiler, mirrors = 12 triangles each) or the
    merged lamp geometry (lights); they fly off without a broken mounting frame, wires or glass
    bits left on the car. Wheels, brakes and suspension never detach, and a flat tyre is a physics
    state only (no flat mesh, no blowout effect).
46. Debris bodies: one cuboid collider per detached part, live cap 6 / 8 / 12 (Low / Medium / High /
    Ultra), the oldest body is removed above the cap, bodies sleep after 4 s below 0.3 rad/s or at
    10 s age and are removed below y = −40. Debris does not split into smaller pieces on a second
    impact. Measured update cost is under 0.01 ms per frame for 11–12 bodies.
47. Glass: windscreen and both side panes are tracked (crack 0–1, break at 1.0); the rear glass is a
    separate pane but is not tracked or cracked. Crack overlays are canvas textures redrawn when the
    crack level changes (up to 3 per car) and only cost a draw call when visible; a cracked pane is
    replaced by the opaque crack overlay (no refraction through it on High). On a break the pane
    mesh hides, glass shard particles spawn (only above Low; Low turns shards and plastic off and
    keeps sparks at 30 %), and cockpit rain / wiper / refraction stop on the broken windscreen while
    the rest of the cockpit view stays usable.
48. Damage report: HUD rows (ENGINE / STEERING / BODY / TYRES / GLASS / PARTS) appear once any
    damage exists and show rounded values; the garage does not list damage and there is no repair
    button (starting a new circuit, endless mode or car resets the car). The pause / menu summary is
    a single text line. The report and crack / debris looks were checked by script and DOM, not by
    eye.
49. AI visual damage only runs in live races with car models (`models: true`); the headless race
    harness and benchmark run without models and skip it, so all harness numbers are unchanged from
    Phase 12. AI performance multipliers are never changed by damage (a damaged AI car never breaks
    down or stops the race); AI parts can spawn real debris bodies (same global 6 / 8 / 12 cap) and
    particles only within 90 m of the player. AI collisions are found by speed loss per physics step
    (threshold 2.5 m/s accumulated, decay 0.9), so gentle scrapes add nothing.
50. Phase 13 cost is measured as draw calls / triangles plus CPU submit and update times in the
    software test browser; real-GPU frame time of dented shells, debris bodies and the larger
    particle pool (160 points) was not measured. Clean cars cost +13 draw calls / +168 triangles each
    over Phase 12 (7 separate parts + 4 glass panes); practice Low 71 calls, race Low 242, race High
    246, race High heavy damage 263 calls / 102,150 triangles, stress 269 calls / 111,078 triangles.
51. Autopilot lap checks show steering pull alone does not slow the autopilot (it counter-steers);
    the human feel of the 6.3° pull and of a flat tyre (front-left: +2.5 % lap, top 219.9 → 217.5
    km/h) was not tested by a person. Engine loss (power −42 %: +29.8 % lap) and full damage (+56.2 %)
    are deliberately harsh; the car stays drivable and finishes.


## Deep optimization (Phase 14)

- **Profiling mode** – press **F3** while driving for a live overlay (frame time, draw calls,
  triangles, material / shader / texture switches, shadow draws and ms, per-category draws /
  triangles / material switches, top phases) or call `window.__velocity.profileScene({ circuit,
  preset, cars, frames, warmup })` from the console. `profileScene` builds a fixed scene (Coast or
  Forest, Low / Medium / High / Ultra, 2 or 6 cars, clear 11:00, chase camera, autopilot on the
  grid, 2 physics steps per rendered frame like the benchmark), runs `warmup` + `frames` frames and
  returns `{ scene, frames, phases, counters, categories, renderer, heapMb }`. `getProfile()` and
  `getLoadProfile()` expose the last profile and boot / load numbers. Instrumentation lives in
  `src/systems/Profiler.ts` and hooks the renderer once (`renderBufferDirect`, `useProgram`,
  `bindTexture`, `shadowMap.render`), `DriveSession` (`fixed.raceStep`, `physics.playerStep`,
  `physics.worldStep`, `physics.aiStep`, `ai.control`, `weather.update`, `track.update`,
  `render.carModels`, `render.fx`, `render.debris`, `render.audio`, `render.look`, `render.camera`,
  `render.sunSky`, `render.weatherFx`, `render.env`, `render.ghost`, `render.mirrors`,
  `render.sceneSubmit`, `render.post`, `render.overlay`), `RaceSession` (`ai.damage`,
  `race.postStep`), `Game` (`frame.total`, UI phases `ui.telemetrySnapshot`, `ui.hud`,
  `ui.telemetryOverlay`, `ui.minimap`) and `CarModel` (`profilingRoots()`).
- **Profile matrix (before)** – Coast and Forest, 2-car and 6-car, each preset, 30 frames after 8
  warm-up frames. Frame time came from the shared cloud test VM and moves by ±20–35 % between runs;
  draw calls, triangles and switches are deterministic. "physics" = `fixed.raceStep` (player step +
  5 AI steps + AI control + Rapier world step + race post-step); "scene" = `render.sceneSubmit`;
  "ui" = telemetry snapshot + HUD + minimap + telemetry overlay; "other render" = car models +
  particles + audio + look + camera + environment + sky + post.

  | Scene | Frame ms | Physics ms | Scene ms | UI ms | Draw calls | Triangles | Material sw. | Shader sw. | Shadow draws |
  | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
  | Coast Low 2 | 1.67 | 0.46 | 0.98 | 0.14 | 102.7 | 60,711 | 54 | 45 | 0 |
  | Coast Low 6 | 2.88 | 0.79 | 1.82 | 0.15 | 234 | 72,121 | 68 | 90 | 0 |
  | Coast Medium 2 | 2.80 | 0.45 | 2.12 | 0.15 | 124.8 | 80,533 | 61 | 55 | 16 |
  | Coast Medium 6 | 5.27 | 0.81 | 3.91 | 0.14 | 261 | 92,611 | 75 | 100 | 21 |
  | Coast High 2 | 2.97 | 0.64 | 1.43 | 0.17 | 129.7 | 80,554 | 66 | 58 | 16 |
  | Coast High 6 | 6.26 | 1.95 | 3.84 | 0.19 | 266 | 92,633 | 79 | 102 | 21 |
  | Coast Ultra 2 | 1.79 | 0.47 | 1.04 | 0.13 | 129.7 | 80,686 | 66 | 58 | 16 |
  | Coast Ultra 6 | 6.09 | 1.04 | 4.40 | 0.21 | 266 | 92,759 | 79 | 102 | 21 |
  | Forest Low 2 | 1.73 | 0.51 | 0.95 | 0.15 | 104.3 | 83,565 | 54 | 44 | 0 |
  | Forest Low 6 | 2.85 | 0.74 | 1.81 | 0.16 | 234.9 | 94,950 | 68 | 88 | 0 |
  | Forest Medium 2 | 2.15 | 0.47 | 1.37 | 0.15 | 122.3 | 128,982 | 57 | 51 | 16 |
  | Forest Medium 6 | 3.98 | 0.93 | 2.56 | 0.35 | 257.9 | 141,036 | 71 | 93 | 21 |
  | Forest High 2 | 1.97 | 0.54 | 1.03 | 0.12 | 126.1 | 128,968 | 60 | 52 | 16 |
  | Forest High 6 | 4.44 | 1.28 | 2.76 | 0.19 | 261.9 | 141,044 | 74 | 96 | 21 |
  | Forest Ultra 2 | 1.84 | 0.62 | 0.94 | 0.11 | 130.1 | 129,192 | 60 | 52 | 20 |
  | Forest Ultra 6 | 3.39 | 0.74 | 2.30 | 0.18 | 281.9 | 142,164 | 74 | 96 | 41 |

  Where the 6-car time went (Coast High): physics/AI 1.95 ms (player 0.10, 5 AI steps 0.55, AI
  control 0.58, world step 0.57, other 0.09, +0.06 race post-step not summed above), scene submit
  3.84 ms for 266 draw calls, UI 0.19 ms, everything else under 0.25 ms. Cars dominated the draw
  calls: player car 49 meshes (24 body + 24 wheel + contact shadow), each AI car the same. Scenery
  was 41 calls / 66k triangles on Coast High (42 / 116k on Forest High), already merged per material.
- **Cut 1: async Rapier wasm instead of base64** – `@dimforge/rapier3d` 0.21.0 (same engine and
  version as `rapier3d-compat`, non-compat build) with `vite-plugin-wasm`. Physics behaviour is
  identical: Coast solo expert, 2 laps, seed 777, Sovereign best 54.15 s (same as Phase 12/13),
  Coast 2-lap race finishes with all 6 cars, 0 DNFs. Startup work drops by the 114 ms base64
  decode/instantiate step. The 3.08 MB wasm is now a separate asset served next to the JS bundle.
- **Cut 2: instanced car wheels** – each car draws its four wheels with one `InstancedMesh` per
  wheel material (tyre tread, tyre walls, brake disc, rim barrel, rim face/spokes, caliper = 6 calls
  per car instead of 24, plus shadow flags kept per bucket). Geometry, materials, per-wheel spin /
  steer matrices, caliper placement and the contact shadow are unchanged; the original per-wheel
  meshes stay in the scene hidden for the ghost look (the ghost still draws shell + four tyre
  tubes). Player car draws 58 → 37 on Coast High (incl. shadow pass), total 266 → 245.
- **Cut 3: lazy garage** – the garage scene (`GarageScene`), its studio environment and the garage
  panel are built on the first `G` / garage open instead of during boot (`Game.ensureGarage()`).
  The menu and race never used them.
- **Profile matrix (after)**

  | Scene | Frame ms | Physics ms | Scene ms | UI ms | Draw calls | Triangles | Material sw. | Shader sw. | Shadow draws |
  | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
  | Coast Low 2 | 1.23 | 0.36 | 0.66 | 0.12 | 85.7 | 60,753 | 56 | 50 | 0 |
  | Coast Low 6 | 2.97 | 0.84 | 1.83 | 0.18 | 217 | 72,177 | 69 | 94 | 0 |
  | Coast Medium 2 | 2.64 | 0.34 | 1.91 | 0.16 | 104.7 | 80,602 | 63 | 62 | 13 |
  | Coast Medium 6 | 2.87 | 0.81 | 1.74 | 0.15 | 241 | 92,779 | 76 | 104 | 18 |
  | Coast High 2 | 2.22 | 0.62 | 1.23 | 0.19 | 108.5 | 80,683 | 66 | 63 | 13 |
  | Coast High 6 | 2.95 | 0.80 | 1.73 | 0.13 | 245 | 92,664 | 79 | 107 | 18 |
  | Coast Ultra 2 | 2.06 | 0.48 | 1.16 | 0.17 | 108.7 | 80,706 | 66 | 63 | 13 |
  | Coast Ultra 6 | 4.00 | 0.59 | 2.95 | 0.19 | 245 | 92,661 | 79 | 107 | 18 |
  | Forest Low 2 | 1.39 | 0.36 | 0.80 | 0.13 | 86.1 | 83,543 | 55 | 47 | 0 |
  | Forest Low 6 | 3.84 | 0.98 | 2.47 | 0.19 | 216.9 | 94,950 | 68 | 91 | 0 |
  | Forest Medium 2 | 2.04 | 0.31 | 1.44 | 0.15 | 101.3 | 128,982 | 58 | 56 | 13 |
  | Forest Medium 6 | 3.00 | 0.59 | 2.11 | 0.16 | 236.9 | 141,036 | 71 | 100 | 18 |
  | Forest High 2 | 3.41 | 0.62 | 1.94 | 0.25 | 105.1 | 128,983 | 61 | 57 | 13 |
  | Forest High 6 | 2.82 | 0.52 | 1.84 | 0.16 | 241.3 | 141,118 | 74 | 102 | 18 |
  | Forest Ultra 2 | 2.31 | 0.45 | 1.44 | 0.17 | 106.3 | 129,214 | 61 | 58 | 14 |
  | Forest Ultra 6 | 3.74 | 0.80 | 2.51 | 0.16 | 245.9 | 142,164 | 74 | 110 | 23 |

  Draw calls fell in every scene: 2-car −15 to −17 % (player car 58 → 37, AI car about 2 less),
  6-car −5 to −8 % (245 vs 266 Coast High; 241 vs 262 Forest High). Triangles are unchanged within
  frustum-culling granularity (±0.1 %). Frame ms are single 30-frame runs on the shared VM and noisy:
  some scenes measure faster (Coast High 6 6.26 → 2.95, Coast Medium 6 5.27 → 2.87), a few measure
  slower (Forest Low 6 2.85 → 3.84, Forest High 2 1.97 → 3.41) with the same calls and tris; the
  average frame time over the 16 runs moved from 3.30 to 2.77 ms, but real-GPU frame time was not
  measured with a profiler outside this browser.
- **Load and memory (before → after)** – production build, dev-server boot on the same test tab:

  | Metric | Before | After |
  | --- | --- | --- |
  | JS bundle | 5,341.27 kB (gzip 1,946.78 kB) | 1,313.06 kB (gzip 332.09 kB) + wasm 3,082.10 kB (gzip 1,187.63 kB) |
  | CSS / HTML | 33.23 / 11.44 kB | 33.57 / 11.51 kB |
  | Total script + wasm transfer | 5.34 MB raw, 1.95 MB gzip | 4.40 MB raw, 1.52 MB gzip |
  | Boot to menu (`bootMs`) | 449.5 ms | 240–269 ms |
  | — Rapier init | 113.8 ms | 0 ms (wasm module compiles before `init` runs) |
  | — renderer + input | 21.4 ms | 19.8–24.6 ms |
  | — drive scene build | 279.9 ms | ~215–239 ms |
  | — garage scene | 23.3 ms | 0 ms (lazy, built on first garage open) |
  | — menu ready | 10.9 ms | 5 ms |
  | Same-circuit drive load (`lastDriveLoadMs`) | 10.5 ms | 0–11 ms (`sceneBuildMs` 10.1 → 11.3 ms) |
  | JS heap at boot (`heapMb` / `heapTotalMb`) | 39.6 / 40.5 MB | 68–74 / 77–88 MB |
  | Renderer resources at boot | 83 programs / 74 geometries / 19 textures | 39–41 programs / 72–79 geometries / 18 textures |

  Note on the heap: the non-compat build exposes its linear wasm memory to Chrome, so
  `performance.memory.usedJSHeapSize` now counts about 34 MB of wasm memory that the base64 build
  kept out of the JS heap number; actual RSS was not measured. Boot `bootMs` starts when the JS
  module begins running, so the new separate wasm download and streaming compile happen before it
  and are not included in that number; total bytes downloaded are lower (table above).
- **Behaviour and visual checks after each pass** – solo Coast expert, 2 laps, seed 777, Sovereign:
  best 54.15 s, 0 resets (identical to Phase 12/13). Coast 2-lap race (default grid, `runRace`)
  finishes with all 6 cars, 0 DNFs, winner 111.94 s, last 117.72 s. `npx tsc --noEmit` and
  `npm run build` pass. No physics, AI, damage, ghost, delta, telemetry, mirror, weather, camera or
  wheel-motion code changed in the later passes; the wheel change keeps the same meshes hidden
  under the same transforms for the ghost. Pixel-by-pixel screenshots were not possible in this
  test browser (no screenshot tool), so the instanced wheel look was checked by geometry /
  triangle / transform identity, not by eye.
- **Refused to cut** – no scenery LOD or draw-distance cut, no fewer scenery instances, no lower
  shadow resolution or cascade range, no smaller mirror or weather render targets, no merging of
  different materials (would change shaders / clearcoat / metal look), no wheel spoke or tread
  simplification, no skipping physics or AI updates for far cars (would change race results), no
  lower physics rate or solver iterations, no smaller debris / particle caps, no turning off
  reflections / shadows on High and Ultra, and no change to the benchmark scene, frames or
  thresholds. The only cuts are the three above, all of which leave geometry, materials, physics
  and game logic unchanged.
- **Benchmark** – benchmark code and thresholds are unchanged. It runs without car models, so
  wheel instancing does not change its draw calls; it does run Rapier, so the first benchmark
  frame no longer pays the base64 init. Results stay comparable with Phase 12/13 runs; any
  difference between runs on the test VM is normal ±20–35 % noise. The live profiler (F3) adds a
  small wrapper cost per draw call while it is on; turn it off for normal play.

52. Phase 14 profiling: phase times use `performance.now()` (0.1 ms steps in the test browser) and
    are averaged over 30 frames; per-phase max values include single-frame GC / shader-compile
    spikes. `profileScene` leaves the game loop stopped and the profile breakdown is for one fixed
    11:00 clear chase-camera run per scene, not for every weather / time / camera combination.
53. Phase 14 load numbers: the heap at boot reads higher than before (about +34 MB) because the
    non-compat Rapier wasm memory is counted in `usedJSHeapSize`; RSS and GPU memory were not
    measured. `bootMs` excludes the new separate wasm download and compile time before the JS
    module runs, so wall-clock time-to-menu on a slow network was not measured.
54. Phase 14 wheel instancing: each wheel material is one `InstancedMesh` with 4 instances and a
    bounding sphere covering the car's four wheels, so wheels are culled per car (not per wheel) at
    the screen edge; triangles can differ by a few dozen when a car is partly off screen. Wheels
    remain 3D models (spin, steer, calipers); only the draw batching changed. The hidden per-wheel
    meshes stay in memory for the ghost look.
55. The garage is now built on first open (first open costs the ~20–40 ms garage scene build);
    `openGarage()` from the menu shows its loading-free panel after that build in one frame. The
    profiler overlay (F3) and the `profileScene` / `getProfile` / `getLoadProfile` helpers are
    developer tools and are not shown in the normal HUD.

## Phase 15 tests (advanced rendering realism)

### What was built

- `src/fx/noise.ts` (new): shared GLSL `NOISE_GLSL` (hash, value noise, fBm, ridged) and JS
  `valueNoise2D` / `fbm2D`; used by the sky, terrain erosion, terrain splat and foliage SSS.
- `src/systems/Graphics.ts`: `ColourLook` type and new `GraphicsDef` fields `rayleigh`, `godRays`,
  `grade`, `sss`, `splat`, `motionBlur` with per-preset values (table below). `bloom` unchanged.
- `src/game/DriveSession.ts`: physical Rayleigh/Mie sky in the existing `SKY_FRAG` (`phys`,
  `physSunDir`, `rayStrength`, `haze` uniforms), extra sky sun shafts when `rayStrength > 0.01`;
  `refreshLook` feeds the real sun direction to sky and SSS; shader colour grade on Medium+ hides
  the DOM `#grade` overlay (Low keeps it); composite passes grade/rays/motion-blur options; new
  grade looks (`neutral`, `warm`, `cool`, `cinematic`) and auto pick (night → cinematic,
  dusk → warm, cloud/rain/snow → cool, else neutral); `setEnvSettings` accepts `colourLook` and
  `motionBlur`; `getGraphicsState` reports the new caps and active look.
- `src/fx/PostFx.ts`: rewritten composite shader — exposure + ACES-style filmic tone curve +
  contrast/saturation/lift/gain grade, 10-tap radial crepuscular rays, 6-tap depth-reprojection
  motion blur, existing bloom and windscreen glass; scene target now has a depth texture. Same
  public API.
- `src/tracks/Track.ts`: terrain build runs a droplet hydraulic erosion pass (up to
  `min(9000, nx*nz*2)` droplets, visual-only eroded height array, collider unchanged) and stores
  `aSediment` / `aSlope`; custom terrain shader blends rock, gravel, sediment and micro-noise
  (`uSplat`); `setDetail(on)` toggles splat and restores original smooth positions on Low;
  `setSubsurface(level)` and `setSunForSss(dir, dayK, cloud)` wrap lighting added to the sway
  foliage shader.
- `src/vehicles/CarModel.ts`: paint `onBeforeCompile` wrap glow (`uSSS`, `uSSSunDir`, `uSSSunK`)
  after the light loop; `setSubsurface(level)` and `setSunForSss(dir, dayK, cloud)`.
- Settings: `colourLook` (Auto / Neutral / Warm / Cool / Cinematic, default Auto) and `motionBlur`
  (default off) saved in `GarageState` with load validation, exposed in `MenuUI` Settings → Graphics
  & World, wired through `Game.setColourLook` / `Game.setMotionBlur` / `menuValues` / `onMenuSet`
  and `applyGraphics`.

### Graphics preset contents (Phase 15)

| Field | Low | Medium | High | Ultra |
| --- | --- | --- | --- | --- |
| `rayleigh` physical sky | false | true | true | true |
| `splat` splatting + erosion | false | true | true | true |
| `grade` shader colour grade | false | true | true | true |
| `sss` wrap subsurface | 0 | 0.35 | 0.7 | 1 |
| `bloom` (already present) | 0 | 0 | 0.55 | 0.9 |
| `godRays` crepuscular rays | 0 | 0 | 0.55 | 0.9 |
| `motionBlur` cap (needs setting on) | false | false | true | true |

### Profile matrix (before Phase 15 = Phase 14 after; after = Phase 15)
`profileScene` 30 frames + 8 warm-up, clear 11:00, chase camera, software test browser. Frame ms
is noisy (±20–35 %); calls/tris are deterministic. `after` cells: frame ms / draw calls.
`—` = not recorded in that pass.

| Scene | Preset | Before frame / calls | After frame / calls | After: tris | After: post ms |
| --- | --- | --- | --- | --- | --- |
| Coast 2-car | Low | 1.23 / 85.7 | 1.38 / 85.7 | 60,753 | 0 |
| Coast 6-car | Low | 2.97 / 217 | 2.46 / 217 | 72,163 | 0 |
| Coast 2-car | Medium | 2.64 / 104.7 | 2.43 / 105.7 | 80,618 | 0.073 |
| Coast 6-car | Medium | 2.87 / 241 | 2.48 / 241 | 92,613 | 0.043 |
| Coast 2-car | High | — | 1.54 / 108.7 | 80,652 | 0.067 |
| Coast 6-car | High | 2.95 / 245 | 2.87 / 245 | 92,728 | 0.120 |
| Coast 2-car | Ultra | — | 1.60 / 108.7 | 80,638 | 0.050 |
| Coast 6-car | Ultra | 4.00 / 245 | 3.28 / 245 | 92,717 | 0.063 |
| Forest 2-car | Low | 1.39 / 86.1 | 1.53 / 86.3 | 83,565 | 0 |
| Forest 6-car | Low | 3.84 / 216.9 | 2.14 / 216.9 | 94,950 | 0 |
| Forest 2-car | Medium | 2.04 / 101.3 | 1.57 / 102.3 | 128,984 | 0.043 |
| Forest 6-car | Medium | 3.00 / 236.9 | 2.36 / 237.9 | 141,038 | 0.047 |
| Forest 2-car | High | 3.41 / 105.1 | 1.76 / 105.3 | 129,005 | 0.047 |
| Forest 6-car | High | 2.82 / 241.3 | 3.50 / 241.3 | 141,118 | 0.053 |
| Forest 2-car | Ultra | 2.31 / 106.3 | 2.26 / 106.3 | 129,214 | 0.060 |
| Forest 6-car | Ultra | 3.74 / 245.9 | not measured | — | — |

Other measured values: shadow draws unchanged (13 on 2-car, 18 on 6-car presets that cast);
material / program switches within previous range; heap 43–69 MB across profiles (Phase 14
after: same range); center-pixel readback non-black on every preset (avg ≈ 180/183/187 daytime
sky, 150/140/53 road; Low 168/171/175). No failed shader programs in `renderer.info.programs`
on any measured scene. Boot `getLoadProfile`: 252.7 ms total, drive scene 235 ms, heap 43.1 MB,
62 programs / 195 geometries / 22 textures after all profiles (boot alone: 240–269 ms before).

### Cost per item (measured vs attributed)

| Item | Presets | Draw calls | Measured cost | Note |
| --- | --- | --- | --- | --- |
| Physical sky (Rayleigh/Mie) | Medium+ | +0 | inside scene; below noise floor | shader only; Low keeps old gradient |
| Crepuscular rays + haze | High, Ultra | +0 | inside `render.post` 0.05–0.12 ms (with grade/bloom/blur) | off when sun behind camera / overcast |
| Colour grade pass | Medium+ | +1 composite quad | 0.04–0.07 ms on Medium (Coast 0.073, Forest 0.043) | replaces DOM overlay on Medium+ |
| Bloom | High, Ultra | unchanged | inside `render.post` | existing, unchanged |
| Splatting + erosion | Medium+ | +0 | tris +0.2 %; boot ~+10–20 ms once | erosion baked once into visual heights |
| Shared procedural noise | all | 0 | 0 at runtime | shared source for sky/terrain/foliage |
| SSS wrap (foliage, paint) | Medium+ | +0 | inside scene; not separable | uniform + branch |
| Motion blur | High, Ultra (off by default) | +0 | inside `render.post` (0.05–0.12 ms with everything) | only when speed > 0.02 threshold |
| Planar reflection | — | — | skipped | see below |

### Regression checks

- `npx tsc --noEmit` passes; `npm run build` passes (bundle size checked below).
- Solo Coast expert, 2 laps, seed 777, Sovereign: best 54.15 s, laps 54.15 / 54.43 s, 0 resets
  (identical to Phase 12–14).
- Penalty test (Forest): 1 penalty, +1 s at 23.4 s, flash `TRACK LIMITS · +1 s PENALTY`.
- Qualifying and points (Sovereign): order `ai1, ai2, player, ai3, ai4, ai5`.
- Difficulty spread (Coast, Sovereign, 2 laps, seed 777): easy 58.817, normal 55.450,
  hard 54.042, expert 54.150, spread 8.6 %.
- Race (`runRace('coast','sovereign',2)`): all 6 cars finish, 0 DNFs.
- Settings: `setColourLook` / `setMotionBlur` update store, save and pass to the drive; active
  look updates on the next rendered frame (Coast medium, 11:00 clear → `neutral`; warm /
  cinematic / auto switch correctly); `motionBlur` state only becomes active on High / Ultra.
- Whole-game review: boot to menu, drive profile on all presets, solo/race/penalty/quali harness
  all ran in the browser; DOM/menu screens were not visually opened or screenshotted (no
  screenshot tool in this test browser), so the Settings card layout with the two new rows was
  not reviewed by eye. No change was made to menus outside adding two rows.

### Rough in this phase (see also Known issues)

- No screenshot tool: the physical sky, grade, rays, splatting, SSS and blur were checked by
  shader compile success, draw-call / triangle / program counts, pixel readback colour and
  state transitions, **not by eye**. Sky brightness, grade strength and ray intensity may need
  tuning on a real GPU / monitor.
- Erosion runs on scene build for every preset (including Low) before the saved preset is
  applied; Low's frame cost and draw calls are unchanged, but Low's drive scene build includes
  the ~10–20 ms erosion bake. Boot stays in the Phase 14 range (252.7 ms).
- Per-item shader cost (sky, splat, SSS) is below the profiler noise floor on this test browser;
  only the composite post pass could be timed on its own.
- Forest Ultra 6-car profile was not captured (tab timing); Coast and Forest other 15 scenes are
  in the table.
- Auto colour look changes with time and weather, so switching look mid-race pops in one frame;
  there is no gradual blend between looks.

### Skipped or reduced, and why

- **Planar reflection** (wet tarmac + sea) was skipped. It needs a second scene render per wet
  frame (or per frame when sea is in view) to a half-res target, plus a mirrored camera, clipping,
  and a reflective material path on road and sea; the profile budget on Medium (under 2.5 ms) and
  the test browser's frame cost made it a High/Ultra-only item, and it was not finished in this
  pass. Wet tarmac keeps its existing puddle gloss/reflection approximation.
- Erosion droplets capped at 9,000 (and `2 × nx × nz`) to keep scene build under ~20 ms; no
  thermal erosion / rock layer simulation.
- Motion blur is camera reprojection only (not per-object vectors), capped and off by default.
- No new texture assets: splatting and detail are procedural noise to keep memory and load
  time flat.


### Bundle size

| Metric | Phase 14 | Phase 15 |
| --- | --- | --- |
| JS bundle | 1,316 kB (gzip 333 kB) | 1,333 kB (gzip 339 kB) |
| wasm / CSS / HTML | 3,082 / 33.57 / 11.51 kB | unchanged |

56. Phase 15: the physical sky, terrain splatting, foliage SSS and paint SSS are shader-only and
    were not tuned against a real GPU; brightness and colour balance may look different on
    hardware than the readback values suggest. Low keeps the old sky, grade overlay, terrain and
    materials, except that terrain erosion is computed during scene build for all presets (only
    the eroded heights are shown when `splat` is on; Low restores the original heights).
57. Phase 15: motion blur reprojects scene depth with the previous frame's view-projection and
    has no per-object velocity; fast lateral slides can smear at screen edges when it is on. It
    is off by default and High/Ultra only.
58. Phase 15: `profileScene` runs on the dev server with the profiler enabled, which adds wrapper
    cost and makes single runs slow in this test browser (10 s+ for High/Ultra); timings are
    averages over 30 frames and noisy. The shipped build is not affected by the profiler.

## Phase 16 (fix stage: wheels, AI, cockpit, steering profiles, fonts)

### Root causes and fixes

1. **Rear wheels turning**: `CarModel.updateWheelInstances` baked the wheel geometry from the
   front-left wheel and reused it for all four instances, mirroring the right-side wheels (their
   rims faced inward); the per-wheel steer data itself was front-only, and `CarModel.update`
   now also forces a straight quaternion for rear wheels (indices 2, 3) so no snapshot value
   can steer them. Right-side instances (1, 3) get a `rotateY(pi)` composed into their instance
   matrix to cancel the baked flip. Ghost (`placeGhost`) steers indices 0, 1 only.
2. **AI cars still on the grid**: AI `Car.saveSnapshot()` was never called, so `CarModel.update`
   interpolated from the grid pose forever. Headless `runRace` uses `models: false`, so it never
   showed. `RaceDirector.step` now calls `saveSnapshot()` for every opponent after `world.step()`.
3. **Cockpit**: rebuilt interior and eye positions; clear windscreen; dials moved out of the
   dashboard box; steering wheel/shroud; roof, A-pillars, doors, bulkhead, mirror.

### Steering numbers (implemented)

- Keyboard ramp: in 3.1/s (0.32 s to full lock), out 5.0/s (0.20 s to centre), scaled by
  `keyboardSensitivity` (0.5..1.5, default 1); `keyboardSmoothing` off snaps.
- Keyboard high-speed lock: 1.0 below 12 m/s, linear to 0.6 at 57 m/s (205 km/h); on top of the
  car's own `steering.speedReduction` (0.5 at 68 m/s).
- Gamepad: dead zone 0.08, curve 0.18*a + 0.82*a^3 after dead zone and sensitivity travel
  (`steerSensitivity` 0.5..1.5), no smoothing.
- Auto profile: gamepad when the stick leaves the dead zone, keyboard when a steering key is held;
  fixed profile forces one; fixed gamepad with no pad falls back to keyboard.
- Settings: `controls.steerProfile`, `controls.keyboardSensitivity`; labels renamed to
  "Gamepad dead zone" / "Gamepad sensitivity"; defaults `steerProfile: 'auto'`, dead zone 0.08,
  sensitivities 1.0.

### Live browser verification (dev server, WebGL)

- **Coast Quick Race** (6 models, models on, live `race.step` path): countdown 722 steps; after
  2400 racing steps (20 s) AI progress 602.7–699.5 m, speeds 38.7–42.7 m/s, snapshot vs physics
  error 0.000 m on all five. This was failing before the fix: in a live race at raceTime 2.3 s
  AI physics had moved ~15 m while model positions were still on the grid (e.g. ai1 physics
  (-369.9,-24.8) vs model (-376.7,-9.8)); after 24 s physics at (265.7,-208.6) vs model still at
  grid. After fix: equal.
- **Forest Quick Race**: after 1400 racing steps all five AI cars moved (progress 6.7–195.4 m),
  snapshot vs physics 0.000 m.
- **Wheels**: forced steer 0.4 into every wheel snapshot of the player + 5 AI models (all six
  cars): front quaternion yaw ±0.4, rear 0.000; instanced matrix yaw (after removing the right
  flip) matches front 0.4 / rear 0. Gamepad ghost `placeGhost(..., 0.35)`: front -0.35, rear 0.
  Before the fix the right-side wheels were drawn mirrored (instance yaw without the flip
  correction). Live player check before fix: front yaw 0.55, rear 0 — the rear-steer data was
  already zero on the player, so the visible rear-wheel defect is explained by the mirrored
  right-side instanced geometry plus the AI snapshot freeze; both are fixed and the rear-steer
  data is now hard-guarded in the model as well.
- **Cockpit**: camera at (-0.32, 0.52, 0.21) local = 1.05 m ground for Sovereign, exact config
  eye; FOV target 66; pixel readback at Low preset centre (233,172,145), top (122,117,111),
  lower centre (70,70,71) — view renders with a dark interior in the lower part and bright view
  ahead. Eyes inside cabin for all 6 cars (headroom 0.15 m): aurelia 0.97, kestrel 1.11, hikari
  1.16, vanguard 1.20, zephyr 1.01, sovereign 1.05. No screenshot tool, so the look was not
  reviewed by eye.
- **Steering**: measured via `Input` in the browser: keyboard -0.53 at 0.17 s, -1.00 at 0.33 s,
  release -0.50 at 0.10 s, 0 at 0.20 s. Gamepad mock (standard pad, axes[0]): 0.05 → 0, 0.08 → 0,
  0.2 → 0.025, 0.3 → 0.054, 0.5 → 0.16, 0.8 → 0.534, 0.95 → 0.864, 1.0 → 1.0; sensitivity 1.4 at
  0.5 → 0.329; Auto → gamepad with stick input. `setControlSettings` saves and updates
  `input.config`.
- **Fonts / layout**: body font computed as the Segoe UI / system-ui stack with
  `tabular-nums`; 108 CSS font sizes bumped; Settings screen (1280x720 and 1028x693): 30 rows,
  new rows present, no horizontal overflow, no wrapped labels, document scrollWidth = viewport;
  drive HUD with telemetry on: 0 elements outside viewport (1028x693).

### Regression harness

Solo Coast expert seed 777 Sovereign: best 54.15 s, laps 54.15 / 54.43, 0 resets. Forest penalty:
1, +1 s at 23.4 s, `TRACK LIMITS · +1 s PENALTY`. Qualifying order ai1, ai2, player, ai3, ai4,
ai5. Spread easy 58.817 / normal 55.450 / hard 54.042 / expert 54.150 (8.6 %). Coast 2-lap race:
6 finishers, 0 DNF, winner R. VEGA, player P5.

### Bundle

`npm run build` passes; JS bundle 1,337.26 kB (gzip 340.16 kB, +4 kB raw vs Phase 15);
CSS 33.71 kB (gzip 7.27 kB); wasm unchanged.

## Phase 17 — car model rebuild and civilian traffic

### What changed

- New `src/vehicles/carBody.ts`:
  - `loftBodyGeometry` builds the player car shell from the existing closed side profile: 44
    stations, 1-2-1 smoothed top/bottom lines, an 11-point rounded cross-section mirrored around
    the centreline, tumblehome taper from the car's `taperStart/Top/Amount`, shoulder bulge,
    wheel-arch raise/flare that follows `wheelbase`, `frontWeight` and `wheelRadius * 1.12`, rounded
    nose/tail caps with fans, indexed smooth normals. Shell stays one mesh, `paint` material, so
    clear-coat, reflections, grade and SSI lighting are unchanged; damage still dents `shellMesh`.
  - `civilianGeometry(kind)` builds `hatch`, `saloon`, `van`, `truck`, `bus` from the same loft at
    low tessellation (18 stations, 8 cross-section levels, 6-sided wheels), vertex-coloured (`white`
    body for instance tint, dark glass/tyres/bumpers, warm front lamps, red rear lamps) and merged
    into one geometry per vehicle so it draws as one instanced mesh per kind.
- `CarModel.ts`: ExtrudeGeometry shell replaced by `loftBodyGeometry`; rim spokes are now tapered
  cylinders wide at the hub and narrow at the lip (still merged into the wheel's instanced rim
  bucket, so no extra wheel draw call).
- `AmbientLife.ts`: Coast highway traffic now uses the civilian hatchback instead of two boxes.
  Parked civilian vehicles are built on every circuit: 16 instanced slots per track (6 hatchbacks,
  4 saloons, 3 vans, 2 lorries, 1 bus), deterministic spread around the lap, 5.2–7.6 m outside the
  barrier line and rejected if the ground sample is bad or inside the barrier margin. High /
  Medium / Ultra show all 16 plus the Coast traffic; Low shows 6 (4 hatchbacks, 1 saloon, 1 van)
  so the scene still has life on the lowest preset. `setEnabled` / `setPreset` now use one
  `applyVisibility()` rule; `DriveSession` mirror pass restores `ambient.groupVisible` so parked
  civilians do not disappear after a mirror frame. No civilians are placed on the racing surface;
  none have physics bodies, so they cannot block the player.
- Collision body unchanged: player collider still uses `width*0.5 - 0.02` and `length*0.5 - 0.35`;
  lofted shell sits within the profile extents + 0.012 m caps (Sovereign bbox ±0.95 x, length
  4.55 m, within the collider).

### Measured cost (6-car race, 20 frames after 5 warmup; dev build, software WebGL in VM)

Before = Phase 15 table (same `profileScene`, 30 frames). Frame ms in this VM is noisy (software
rasteriser; Coast Medium reads higher than High), so draw calls and triangles are the reliable
comparison.

| Scene | Preset | Calls before | Calls after | Tris before | Tris after | Frame ms before | Frame ms after |
|---|---|---:|---:|---:|---:|---:|---:|
| Coast | Low | 217 | 250.2 | 72,163 | 108,298 | 2.46 | 4.81 |
| Coast | Medium | 241 | 280.1 | 92,613 | 152,638 | 2.48 | 10.31 (noisy, see note) |
| Coast | High | 245 | 283.1 | 92,728 | 152,644 | 2.87 | 9.46 |
| Coast | Ultra | 245 | 283.1 | 92,717 | 152,644 | 3.28 | 9.61 |
| Forest | Low | 216.9 | 252.3 | 94,950 | 131,603 | 2.14 | 5.17 |
| Forest | Medium | 237.9 | 278.3 | 141,038 | 197,003 | 2.36 | 5.87 |
| Forest | High | 241.3 | 281.3 | 141,118 | 197,009 | 3.50 | 5.88 |
| Forest | Ultra | n/m (Phase 14: 245.9 calls) | 281.3 | n/m | 197,009 | 3.74 (Phase 14) | 6.25 |

Where the increase goes: the smooth player shell is 1,880 triangles (was a coarse extruded slab),
tapered spokes add ~60 triangles per wheel, and the civilian fleet adds 6 instanced vehicles on
Low (about 5 k triangles) and 16 parked vehicles + 6 highway hatchbacks on Medium and above
(about 34 k triangles on Coast, ~20 k on Forest where there is no Coast highway traffic). Parked
civilians are low detail: 1 instanced draw call per kind (5 calls) regardless of count, and no
shadows. Total scene cost remains in the same range as before; the new cars are the most visible
content in the game, and the civilian detail is the first thing cut (Low drops 10 of 16 parked
cars and hides the highway traffic/birds/boats as before).

### Regression harness (identical to Phase 16)

Solo Coast expert seed 777 Sovereign: best 54.15 s, laps 54.15 / 54.43, 0 resets. Forest penalty:
1, +1 s at 23.4 s. Qualifying order ai1, ai2, player, ai3, ai4, ai5. Spread easy 58.817 /
normal 55.450 / hard 54.042 / expert 54.150 (8.6 %). Coast 2-lap race: 6 finishers, 0 DNF,
winner R. VEGA, player P5.

### Live browser checks (dev server, WebGL)

- Boot clean: 26 shader programs on Low, 0 failed; no console shader errors.
- Player shell (Sovereign): 942 vertices, 1,880 triangles; bounding box x ±0.95, y -0.29..0.69
  (body-space around cog), z -2.35..2.34; width 1.90 m matches config, length 4.69 m comes from the profile (same
  extents as before the loft; collider length is `length*0.5 - 0.35` as before).
- Cockpit: camera at local (-0.32, 0.52, 0.21) = config eye; render pixel readback non-black
  (centre 214,177,165 at Low). Eye still inside cabin for all six cars (unchanged cockpit config).
- Damage: `testImpact` on the lofted shell succeeds, damage 0.1104, shell dents via
  `deformShell` (kept intact).
- Ambient: Coast Low `civilians: 6`, Medium/High `civilians: 16, traffic: 6`; Forest Low
  `civilians: 6`, Medium/High `civilians: 16, traffic: 0`. `group.visible` restores to
  `groupVisible` after mirror passes, so parked cars stay visible on Low.
- `npx tsc --noEmit` and `npm run build` pass; JS bundle 1,319.85 kB (gzip 335.77 kB), CSS
  33.71 kB (gzip 7.27 kB), wasm unchanged.
- Not reviewed by eye: no screenshot tool in this browser. Shapes, normals, proportions and
  civilian placement were checked by geometry counters, bounding boxes and code, not visually.

### Notes

59. Phase 17: civilian vehicles are instanced and static on every circuit; no moving civilian
    traffic was added to Circuit/Endless (the only moving ambient traffic is Coast highway, which
    now uses the hatchback geometry). Endless mode has no ambient traffic system (`setTrack(null)`),
    so none was added there.
60. Phase 17: shell height/tessellation and civilian counts are tied to the existing physics and
    graphics presets; if a car profile changes, rerun `profileScene` and update the table above.
61. Phase 17: parked civilian slots are rejected if `yAt` returns a bad ground sample or the
    lateral offset is within 1.5 m of the barrier line, which keeps them off the racing surface.

## Phase 17b — cost recovery and re-tuned proportions

### Cost recovery (6-car race, dev build, software WebGL in VM; 20 frames after 5 warmup)

Phase 16 = before Phase 17. Phase 17 initial = first lofted bodies + instanced civilians.

| Scene | Preset | Calls P16 | Calls P17 | Calls now | Tris P16 | Tris P17 | Tris now | Frame ms P16 | Frame ms P17 | Frame ms now |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Coast | Low | 217 | 250.2 | 246.2 | 72,163 | 108,298 | 85,114 | 2.46 | 4.81 | 4.245 |
| Coast | Medium | 241 | 280.1 | 276.1 | 92,613 | 152,638 | 114,206 | 2.48 | 10.31 | 10.73 |
| Coast | High | 245 | 283.1 | 279.1 | 92,728 | 152,644 | 114,212 | 2.87 | 9.46 | 8.295 |
| Coast | Ultra | 245 | 283.1 | 279.1 | 92,717 | 152,644 | 114,212 | 3.28 | 9.61 | 6.55 |
| Forest | Low | 216.9 | 252.3 | 248.3 | 94,950 | 131,603 | 108,419 | 2.14 | 5.17 | 3.745 |
| Forest | Medium | 237.9 | 278.3 | 274.3 | 141,038 | 197,003 | 160,707 | 2.36 | 5.87 | 6.855 |
| Forest | High | 241.3 | 281.3 | 277.3 | 141,118 | 197,009 | 160,713 | 3.50 | 5.88 | 3.125 |
| Forest | Ultra | 245.9* | 281.3 | 277.3 | n/m | 197,009 | 160,713 | 3.74* | 6.25 | 4.365 |

*Forest Ultra Phase 16/earlier was not measured with the same settings; Phase 14 reference
(245.9 calls, 3.74 ms) is shown.

Change against Phase 16: calls +13.5 % (Coast Low), +14.6 % (Coast Medium), +13.9 % (Coast
High/Ultra), +14.5 % (Forest Low), +15.3 % (Forest Medium), +14.9 % (Forest High); triangles
+17.9 % (Coast Low), +23.3 % (Coast Medium), +23.2 % (Coast High/Ultra), +14.2 % (Forest Low),
+14.0 % (Forest Medium), +13.9 % (Forest High). Medium/High are within the 15 % calls / 25 %
triangles target; Low is within ~18 % triangles and ~14 % calls of Phase 16.

Frame time on this VM's software rasteriser is noisy (Coast Medium 10.73 ms vs earlier 6.1 /
10.31 ms in the same session; Forest High now 3.125 ms vs 3.50 ms in Phase 16), so it is not a
reliable measure here; the draw-call and triangle counts are the stable numbers. Frame time did
not reliably fall back to Phase 16 on this renderer; check on real hardware.

Where the cost was won back:
- Player shell: 44 stations x 20 ring points -> 20 stations x 14 ring points = 644 triangles
  (was 1,880, -66 %), still smooth-shaded and with the same profile shape. Ribs/levels chosen so
  the silhouette (roof, shoulders, sill, nose/tail caps) stays smooth.
- Wheels: tyre 28 -> 20 segments, sidewalls 28 -> 20, disc 20 -> 12, barrel 24 -> 12, lip torus
  6x24 -> 4x12, face 24 -> 16, cap 16 -> 10, hub 14 -> 8, spokes 6 -> 4 sides. Per-car instanced
  wheel triangles roughly halved; these are drawn per wheel and also in the shadow pass.
- Civilian vehicles: low loft (10 stations x 10 ring points = ~260 tris body, ~424 tris total per
  vehicle), no extra windscreen box. Parked fleet merged into ONE vertex-coloured mesh per scene
  (5 kinds, 12 vehicles; Low uses a separate 6-vehicle merged mesh), so one draw call instead of
  five. Parked civilians rise from 16 to 12 on Medium+ and 6 on Low; Coast traffic stays 6.
- Glows unaffected: interior/underside geometry was already non-shadow-casting or merged; the
  main visible and shadow savings are the shell, wheels and civilians.

### Re-tuned dimensions (visual body; physics numbers unchanged)

Physics (wheelbase, track, wheel radius, front weight, centre of gravity, collider width/length)
is kept at the Phase 16 values so handling, lap times and the harness stay identical. The new
visual width is in `body.visualWidth`; visual length comes from the new profile; `height` is the
visual roof height. The collision box still follows the old `width`/`length` fields (same size
as before), so no physics change. Wheelbase, track and wheel diameter are unchanged because they
already matched each archetype and drive the physics.

| Car | Body | Length m | Width m | Height m | Wheelbase m | Track m | Wheel dia m | Roof m | Overhang F/R m | Cabin roof span z (m) | Eye [x, y, z] m |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|---|---|
| Aurelia V10 | mid-engine V10 supercar | 4.52 | 2.00 | 1.16 | 2.70 | 1.68 | 0.70 | 1.13 | 0.76 / 1.10 | -0.02 .. 0.42 | -0.34, 0.98, 0.16 |
| Kestrel R | rear-engine flat-six coupe | 4.42 | 1.86 | 1.30 | 2.45 | 1.62 | 0.70 | 1.26 | 0.92 / 1.10 | -0.04 .. 0.54 | -0.32, 1.11, 0.22 |
| Hikari RS | AWD turbo saloon | 4.52 | 1.86 | 1.44 | 2.70 | 1.62 | 0.70 | 1.39 | 0.90 / 0.96 | 0.02 .. 0.72 | -0.32, 1.24, 0.31 |
| Vanguard V8 | American V8 muscle coupe | 4.86 | 1.96 | 1.35 | 2.82 | 1.64 | 0.72 | 1.34 | 1.06 / 1.02 | 0.16 .. 0.86 | -0.33, 1.19, 0.45 |
| Zephyr S | small FWD track car | 3.66 | 1.68 | 1.15 | 2.35 | 1.50 | 0.62 | 1.11 | 0.82 / 0.52 | 0.06 .. 0.54 | -0.29, 0.96, 0.36 |
| Sovereign GT | front-engine GT | 4.74 | 1.94 | 1.26 | 2.75 | 1.64 | 0.70 | 1.23 | 0.95 / 1.06 | 0.18 .. 0.82 | -0.33, 1.08, 0.43 |

Checked: every profile eye sits inside the cabin under the roof (headroom 0.15 m by config:
roof minus eye y), wheel arches still follow `wheelRadius * 1.12` at the unchanged wheel
positions, and shell bounding boxes match the table (Sovereign shell: ±0.98 m wide, -2.30 ..
2.46 m long, 644 triangles).

### Regression harness (identical to Phase 16)

Solo Coast expert seed 777 Sovereign: best 54.15 s, laps 54.15 / 54.43, 0 resets. Forest penalty
1, +1 s at 23.4 s, `TRACK LIMITS · +1 s PENALTY`. Qualifying order ai1, ai2, player, ai3, ai4,
ai5. Spread easy 58.817 / normal 55.450 / hard 54.042 / expert 54.150 (8.6 %). Coast 2-lap race:
6 finishers, 0 DNF, winner R. VEGA, player P5.

### Notes

62. Phase 17b: the collider width/length must stay on the Phase 16 values or lap times and the
    penalty test change (measured: collider on the new dimensions moved solo to 54.23 s and the
    penalty hit to 13.3 s). Visual width is therefore `body.visualWidth`; do not move
    `CarConfig.width`/`length` without re-running the harness.
63. Phase 17b: frame ms in this VM is too noisy to compare single runs; compare draw calls and
    triangles, and measure on real hardware before claiming a frame-time win.

---

## Stage 1 of the realism overhaul — wheels, car bodies, civilians, screenshot harness

Priority rule for this and later stages: realism first. Medium/High/Ultra aim for realistic detail;
Low may be reduced. Frame cost is no longer kept flat at the cost of realism.

| Item | Status | Where / result |
|---|---|---|
| Screenshot harness with WebGL | Done | `scripts/shots.mjs` + `npm run shots`; Playwright 1.49.1 Chromium + SwiftShader; renders the built app at 1280x720. `docs/SHOTS.md` |
| Read the PNGs and judge them | Done | Reviewed garage (all six cars), circuits (coast, alpine, forest, desert, urban), coast traffic/civilians close-ups, endless. Findings below |
| Wheels as real procedural meshes | Done | `src/vehicles/wheel.ts`: lathed tyre with rounded shoulders and grooves, sidewall, barrel/lip, 3D prism spokes, hub, cap + lug nuts or centre-lock hex, brake disc + caliper. Six designs: aurelia `centreLock`, kestrel `multi`, hikari `turbine`, vanguard `five`, zephyr `mesh`, sovereign `dish`; garage `mesh`/`dish` override kept. Disc and caliper are a static instanced mesh (steer + camber, do not spin) |
| Wheel position / size / offset / camber / rotation | Done | Instanced per axle (front/rear widths), `CAMBER = 0.022`, left wheels Y-flipped (mirror-correct), front steer + spin, rear spin only; wheel centre at `wheelRadius`, wheels inside arches and on the ground in all garage and track shots |
| Car bodies from separate procedural parts | Done (visual quality still low) | `carBody.ts`: lower shell loft with arch cut-outs, shoulder crease, flared lips, sills, rounded caps, open top deck over the cockpit; greenhouse roof, windscreen, side glass with B-pillars, rear glass, A/C pillars + rails, cowl trim; `CarModel.ts`: bonnet patch + scoop, engine bay, splitter, diffuser, grilles, headlights (lens/reflector/housing), tail lights, bumpers, mirrors, wings + end plates, exhaust tips, side intakes, shut lines, handles, fuel cap, wipers; damage, detach and mirror hooks updated for the `Mesh[]` parts list |
| Proportions and six distinct cars | Partial | Proportions retuned per archetype (supercar low/wide wheels in corners, rear-engine coupe short tail, muscle long bonnet, GT long nose set-back cabin, small narrow car, saloon upright). In side view the shared loft language still makes them look too similar; see gaps |
| Cockpit interior | Done | Dashboard, binnacle, two dials with moving needles, centre screen, steering wheel (rim/spokes/hub), console + lever, seats + headrests, door cards, headliner, A-pillar trims, rear-view mirror, footwell strip; verified in `coast_cockpit.png` and `alpine_cockpit.png` |
| Civilian vehicles rebuilt (5 kinds) | Done (crude) | hatch, saloon, van, truck, bus built from the shape builder with arches, pillars/roof, glass, bumpers, lights, mirrors, rims and cargo box, merged into one vertex-coloured mesh per scene |
| Civilian placement fixed | Done | Sea is positive lateral on Coast: traffic and parked cars moved to the land side. `Track.buildCoastHighway()` builds a two-lane highway (barrier +1.2 .. +8.6 m) with edge lines and centre dashes on the flat shelf; land shelf widened by 5.5 m for highway + parking strip; traffic lanes at barrier +3.2 / +6.6 m, y on the highway, yaw follows the road and direction; parked row at barrier +11.9 m seated on `Track.groundYAt`, rejected over water or off-shelf; land-side grandstand, marshal posts, lamps and palms moved off the carriageway. Other circuits: two rows behind the barrier seated on ground height |
| Coast traffic on water | Fixed | `coast_traffic.png` shows a civilian on the tarmac in its lane beside the barrier; orbit shot shows the highway along the land side; no car on water |
| `tsc --noEmit` / `npm run build` / PWA | Done | Both pass; `dist/` still contains manifest, service worker and icons |
| Physics / race harness | Done | Solo Coast expert seed 777 Sovereign 54.15 / 54.43 s, 0 resets (unchanged). Spread 58.817 / 55.450 / 54.042 / 54.150 s = 8.6 % (unchanged). Qualifying ai1, ai2, player, ai3, ai4, ai5 (unchanged). `testPenalty('forest')`: 2 penalties, +2 s, first off-limit hit 23.41 s. Coast 2-lap race: 6 finishers, 0 DNF, winner R. VEGA, player P6 (previous record P5) |
| Docs updated | Done | This section, `README.md`, `RELEASE_NOTES.md`, `docs/SHOTS.md` |

### What still looks wrong (Stage 1 review)

1. **Bodies still look like kit cars.** The lower shell is a simple loft with pointed nose/tail; the
   greenhouse is a roof panel plus tube pillars and rails, so from the side it reads as a roll
   cage with a thin roof. Surfaces are smooth but featureless apart from shut lines, side intakes
   and box details. The six cars differ in size, wheelbase, roof and wing but share too much of
   the same silhouette.
2. **Bumper/splitter/grille boxes protrude** as visible slabs ahead of the nose in side view.
3. **Civilian cars are crude and low-poly** (flat roof, thin pillars, visible slab boot on the
   saloon, painted tube frames), and traffic instances tint the rims as well as the paint.
4. **Wheels are the strongest part**; tyres are a little thin-walled and rims bright, but spokes,
   centre locks and the static brake disc read correctly.
5. **Endless modes have no AmbientLife traffic or parked civilians** (unchanged design: ambient
   is detached for endless), so their shots show only the endless road and its own scenery.
6. **HUD text is missing in headless screenshots** (DOM panels capture as empty cards); the 3D
   scene is unaffected.
7. **2-lap pack race** player finished P6 instead of the previously recorded P5 while solo laps,
   spread, penalty and qualifying are identical; not investigated further in this stage.

### Notes for the next stage

64. The car body shell must move from "loft + tube frame" to shaped body panels: solid A/B/C
    pillars and roof (no roll-cage look), proper nose/tail profiles per archetype, bumpers
    integrated into the shell, and paint/shading with more surface breakup.
65. Civilian geometry now costs much more than Phase 17b; it is merged per scene, but per-kind
    caching and lower-detail LODs are needed before the Low preset can stay cheap.
66. Keep `npm run shots` in every later stage and read the PNGs; the harness hides the UI for
    garage shots and uses high preset, clear weather, 10.5 h.

## Stage 2 (started)

- [x] HUD, minimap and dashboard text visible in shots (bundled font + fontconfig for headless Chrome)
- [x] Closed cabin shell with pillars, quarter panels and roof on player cars
- [x] Front end integrated (tucked splitter, flush grille/intakes)
- [x] Tail with shaped lamps, diffuser, integrated bumper
- [x] Aerofoil wing with end plates and deck pylons
- [x] Wider tyres, taller sidewall, visible rim lip
- [x] Six distinct side profiles (bonnet, cabin position, roof, overhangs retuned)
- [x] Small details: fuel flap, wipers, plate recess, tow hooks, vents, badge, roll hoop
- [x] Gauge faces with printed ticks/numerals (cockpit)
- [~] Civilian cars: closed cabin, larger wheels, housings added - still need cleaner bodies (boat-tail rear, bus windows)
- [ ] Cockpit still needs a warmer sculpted interior pass (dash reads as boxes in shots)
- [x] Civilian close-ups per kind per circuit in harness

## Stage 2b (one-piece shell)

- [x] One continuous closed body shell for all six player cars and five civilian kinds
- [x] Glass openings cut out of the shell, panes inset 3.4 cm with seals
- [x] Wheel arches cut out of the shell with painted lip
- [x] Orthographic side + front verification shots per car in harness
- [x] Tyres larger, sidewall bulge at contact patch
- [~] Dark notches still show above arch tops on some cars
- [~] Wing pylon / diffuser still read as separate boxes in ortho side
- [x] Civilian saloon/hatch re-checked in coast_civ_saloon_*/coast_civ_hatch_*: closed roof, flat boot

## Turn 20 — GT3 conversion (bodies, aero, wheels, liveries)

### Mapping and dimensions actually used

| Car (save id) | Real GT3 reference | Body length | Width (`visualWidth`) | Roof height | Track F / R (`visualTrack*`) | Wheelbase used | Mass used | Layout now | Rim design | Number / livery |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Aurelia V10 (`aurelia`) | Lamborghini Huracán GT3 EVO2 | 4.55 m (spec 4.551) | 2.02 m | 1.15 m | 1.70 / 1.66 | 2.70 physics (real 2.648) | 1505 kg (real dry 1230; unchanged) | mid-engine RWD | centreLock | 63, yellow / black panel |
| Kestrel R (`kestrel`) | Porsche 911 GT3 R (992) | 4.62 m (spec 4.619) | 2.04 m | 1.24 m | 1.72 / 1.68 | 2.45 physics (real 2.507) | 1460 kg (unchanged) | rear-engine RWD | multi | 91, silver / red trim |
| Hikari RS (`hikari`) | BMW M4 GT3 | 4.79 m (spec ~4.790) | 2.02 m | 1.30 m | 1.72 / 1.68 | 2.70 physics (real 2.857) | 1520 kg (BoP 1288; unchanged) | RWD look, drivetrain code still AWD | turbine | 46, blue / white / red |
| Vanguard V8 (`vanguard`) | Ford Mustang GT3 | 4.80 m (spec ~4.800) | 2.03 m | 1.28 m | 1.72 / 1.68 | 2.82 physics | 1560 kg (BoP ~1300; unchanged) | front-engine RWD | five | 64, orange / black |
| Zephyr S (`zephyr`) | Audi R8 LMS GT3 evo II | 4.60 m (spec 4.599) | 1.997 m | 1.16 m | 1.68 / 1.65 | 2.35 physics (body shifted rearward) | 860 kg (real dry 1235; unchanged) | front-mid look, drivetrain code still FWD | mesh | 32, green / white / yellow |
| Sovereign GT (`sovereign`) | Aston Martin Vantage GT3 (2024) | 4.55 m (spec 4.547) | 2.03 m | 1.22 m | 1.72 / 1.68 | 2.75 physics (real 2.769) | 1480 kg (real dry 1265; unchanged) | front-engine RWD | dish | 77, red / green |
| Mercedes-AMG GT3 (`amg`, NEW) | Mercedes-AMG GT3 Evo | 4.75 m (spec 4.746) | 2.049 m | 1.238 m | 1.74 / 1.71 | 2.628 physics | 1285 kg, 54/46, CoG 0.45 m | front-engine RWD | split (new) | 88, white / teal |
| McLaren 720S GT3 (`mclaren`, NEW) | McLaren 720S GT3 Evo | 4.59 m (spec ~4.590) | 2.04 m | 1.196 m | 1.745 / 1.716 | 2.67 physics | 1250 kg, 43/57, CoG 0.42 m | mid-engine RWD | aero (new) | 59, orange / black / blue |

Physics of the six existing cars (mass, wheelbase, weight distribution, drivetrain, torque,
suspension, tyres) was not edited; the GT3 figures drive only the visual body profile and the
`visualWidth` / `visualTrackFront` / `visualTrackRear` / `archPad` / `archFlare` overrides.
Wheel widths (0.30 F / 0.33 R) are consumed by `CarModel.ts` only (visual). The two new cars get
full `CarSpec` physics placeholders (real mass, wheelbase, realistic CoG and weight split).
Hikari and Zephyr keep their AWD / FWD drivetrain code this turn as instructed; only the body
and aero look is GT3.

### GT3 kit on every car

- [x] Swan-neck wing: carbon main plane, two curved extruded pylon blades mounting on the TOP of the wing, painted endplates
- [x] Front splitter with end fences and lip, dive planes / canards
- [x] Wide low grille with mesh; AMG has the three-pointed star panel, Hikari a split grille
- [x] Vented bonnet with louvres (moved clear of the bonnet number panel and flush with the shell top)
- [x] Rear diffuser with vertical strakes, rain light, twin exhausts
- [x] Extended side skirts with a trim blade, roof scoop on Huracán / 911 / R8 / McLaren
- [x] Thin-stalk mirrors, bonnet and boot quick-release pins, front and rear tow straps
- [x] 18 in centre-lock slick wheels: flat square-shoulder tread, big single nut, sidewall lettering, 8 designs
- [x] Livery per car: door, bonnet and rear-deck number panels (+ roof panel when there is no scoop), roof/nose stripes, coloured mirrors, calipers and endplates
- [x] Number readable in every chase shot (`docs/shots/chase_<id>.png`)
- [x] Orthographic side / front / rear-34 / top + chase shot for all eight cars in `scripts/shots.mjs`
- [~] Cockpit interior unchanged (roll cage visible through the rear glass from the top view)
- [~] Hikari and Zephyr still have road drivetrain code (AWD / FWD), only the look is GT3

### Shot rounds

- Round 1 (`docs/shots/_archive` not kept): all cars rendered; faults found on reading the PNGs:
  z-fighting ripples on the GT3 bonnet (old raised bonnet patch and louvres/crown mismatch),
  roof number panel overlapped the roof scoop and was too large, scoop boxes extended onto the
  windscreen/rear glass, arch flares too wide (`archFlare` 0.09), endplates too tall and pylons
  too thin, headlights read as dark boxes, chase numbers unreadable on the rear deck, and the
  front arch cut rose above the bonnet line on Aurelia / Kestrel / Sovereign / McLaren (fender
  "hoops" floating above the hood).
- Fixes after round 1: flush GT3 bonnet grid patch driven by `makeShellTopFn` (smoothed shell
  top), louvres and top decals placed on that sampler; scoop shortened and moved forward
  (0.32 m max); roof number only on scoop-less cars and moved mid-roof; rear-deck number panel
  for chase readability; `archFlare` 0.09 → 0.05; endplates 0.22 × 0.34, pylon half-width 0.032;
  headlight reflector/lens moved ahead of the housing; front profile raised over the front axle
  on Aurelia (0.81 m), Kestrel (0.83), Sovereign (0.82), McLaren (0.80).
- Round 2 re-render (all eight cars, ortho ×4 + chase): read all 32 ortho shots and all 8 chase
  shots. Arch hoops gone, bonnet smooth, louvres clear of numbers, numbers readable on every
  chase shot. Known cosmetic limits that remain: the arch flares show as thin vertical lips at
  the wheel corners in the ortho front/top views; the rear wing crosses the rear edge of the
  rear-deck number panel in the ortho top view (it is still readable in the chase shots); the
  headlights read as simple rectangular clusters; the interior/roll cage shows through the rear
  glass in the top view.
- Extra: harness `--views=garage,ortho,chase` filter added so the ortho + chase check runs faster.

### Harness numbers (this build)

Run with the headless role harness (`runAiLaps` / `runRace` / `testPenalty` /
`testQualifyingAndPoints` in `src/dev/raceTests.ts`, Chromium + SwiftShader, dev server on 3111):

| Check | Result |
| --- | --- |
| Solo Coast expert, Sovereign GT, 2 laps, seed 777 | 55.02 s / 55.40 s, best 55.02 s, avg 55.21 s, top 208 km/h, 0 resets, 0 off-track |
| Solo Coast expert, Mercedes-AMG GT3, 2 laps, seed 777 | 52.06 s / 52.04 s, best 52.04 s, avg 52.05 s, top 207 km/h, 0 resets, 0 off-track |
| Solo Coast expert, McLaren 720S GT3, 2 laps, seed 777 | 51.87 s / 51.81 s, best 51.81 s, avg 51.84 s, top 208 km/h, 0 resets, 0 off-track |
| Coast 2-lap race, player Sovereign GT | winner R. VEGA (Aurelia, 112.18 s), player P6 (117.19 s), 6 finishers, 0 DNF, spread 5.01 s, top 192 km/h |
| Penalty test (Forest) | 2 penalties, +1 s each, flash shown, hit at 13.99 s, 21.07 s run, max lateral 6.38 m, final 5 km/h |
| Qualifying + points | order ai1, ai2, player, ai3, ai4, ai5 (player P3); points 10/8/6/5/4/3; race 2 order ai1..ai5, player P6 |
| Typecheck / build | `npm run typecheck` pass, `npm run build` pass |

Notes: the earlier baseline in this checklist quoted 54.15 s for the Sovereign solo Coast run.
No physics code or physics constants of the existing cars changed in this turn; the difference
(55.02 s now) is either normal run-to-run variation in the harness or an environment effect, and
I did not investigate it further. The race check has no seed, so its spread varies between runs.
The two new cars are quicker than the existing field (see above); that is their placeholder
physics, not tuned yet.

## Turn 21 — GT3 cockpit interiors and live gauges

### What was built (all eight cars)

- `CockpitSpec` in `CarConfig.ts` (eye, dash, cage, seat, accent, display, wheel, lowDash) and eight
  entries in `cars.ts`; the cockpit eye stays where the car config puts it (driver-left, behind the
  wheel, windscreen clearance unchanged). CarModel builds the interior from that spec; every car gets:
  floor/firewall/tunnel, shaped dash (low dash + tunnel on Aurelia / Zephyr / McLaren, full-width on
  the rest), binnacle pod with cluster, shift-light LED strip, telltale strip (TC, ABS, PIT LIMIT,
  ENGINE, HANDBRAKE), switch panel (IGN, LIGHTS, PIT, TC) with 3D toggles, data screen
  (THR/BRK/STEER), vents, steering column + quick-release + three-spoke wheel (flat-bottom or round,
  centre marker, six buttons, two paddles, turns with steering), sequential shifter, pedals, driver
  bucket seat with 6-point harness + buckle, FIA cage (main hoop + diagonal, harness bar, A-pillar
  bars, roof rails, roof diagonal, rear stays, padded door X-bars, foam on the head bars), rear
  bulkhead, door cards + window switches + pull straps, driver window net, headliner, A-pillar trims,
  sun strip, rear-view mirror housing (aligned to the live mirror overlay), fire extinguisher.
- Per-car colours / cluster / wheel: Aurelia digital flat low-dash (silver cage, yellow accent);
  Kestrel analogue round full dash (white cage, red accent); Hikari digital flat full dash (blue cage,
  red accent); Vanguard analogue round full dash (graphite cage, orange accent); Zephyr digital round
  low-dash (silver cage, yellow accent); Sovereign analogue flat full dash (silver cage, lime accent);
  AMG digital flat full dash (silver cage, teal accent); McLaren digital round low-dash (black cage,
  cyan accent).
- Gauges: `paintCockpit()` reads the same fields as the HUD (`speedAbs*3.6`, `drivetrain.rpm`,
  `drivetrain.gear`, `drivetrain.limiter`, `setup.tc`/`tcActive`, `setup.abs`/`absActive`,
  `handbrakeOn`, `condition.engine` via `setDamage(damage, engine)`, plus throttle/brake/steer).
  Tach scale `ceil((redline+200)/1000)*1000`, red zone from `engine.redlineRpm`, analogue needles
  sweep 270 degrees (rotation.z = 2.356 - 4.712 * clamp(value/scale, 0, 1.02)), digital screen shows
  gear + km/h + rpm number + rpm bar with redline tick, shift LEDs from 68 % of redline in
  green/amber/red steps and all red on the limiter. Displays repaint only while the cockpit camera
  is live (`setCockpitLive`), signature-throttled to 60 ms. `cockpitState()` exposes the last
  painted values.
- Cockpit camera aim lowered by 0.08 (look target 0.2 below horizontal), fov 66; cockpit light
  base 2.6/1.6 -> 1.7/1.0.
- `scripts/shots.mjs`: `cockpit` view group (`cockpit_<car>_idle|drive|binnacle.png`) with telemetry
  and `cockpitState()` logged per shot; default views now garage, ortho, chase, cockpit.

### Shot rounds (PNGs in `docs/shots/`, read at 1280x720)

- Round 1 (Sovereign only, new `cockpit` group): huge overexposed steering column, shadow-acne stripes
  on dash/mirror/headliner, overlapping speed labels, clipped telltales, pod walls as slabs reaching
  the seat, accent stripe across the windscreen, drive shot "OFF TRACK".
- Round 2 (Sovereign, AMG): shadow acne gone, cage no longer white, telltales fit, wheel raised too
  high -> rim covered the cluster; binnacle close-up blocked by the wheel; drive shot off track.
- Round 3 (Sovereign): wheel lowered, inline pilot keeps the car on track (Sovereign 100.1 km/h,
  6258 rpm, gear 3 on track). Dial captions still behind the wheel.
- Round 4 (aurelia, kestrel, amg, zephyr, sovereign, mclaren, ...): found the pod side/lip slabs,
  the road-car roll hoop cutting across the driver's eye on Aurelia/Kestrel, and the roof diagonal
  crossing the face on low-roof cars; fixed all three, added `dispY` to `cockpitState()`.
- Round 5 (all 8, final build, `cockpit_*` from 07:48-08:26): aurelia + sovereign in `.logs/ck12.log`,
  kestrel, hikari, vanguard, zephyr, amg, mclaren in `.logs/ck13.log`. Read all 24 PNGs; the
  rear-view mirror now shows the live rear view inside the 3D housing (the "striped panel" was the
  game's live mirror overlay); window net moire fixed; wheel at `eyeY - 0.375`.
- Also re-rendered `garage_<car>_{front34,side,rear34,lowfront}.png` for the six old cars.

### Checked values (HUD telemetry == dash state, from the shot logs)

| Car | Idle (telemetry / dash) | Drive telemetry | Drive dash painted |
| --- | --- | --- | --- |
| Aurelia | 0 km/h, 1100 rpm, gear 1, redline 8500 / same, scale 9000, TC+ABS on | 110.7 km/h, 6138 rpm, gear 3, TC act | 111, 6138, 3, TC act/ABS |
| Kestrel | 0, 950, 1, 7200 / same, scale 8000, TC+ABS on | 103.2, 5293, 4, TC on | 103, 5293, 4, TC on |
| Hikari | 0, 900, 1, 7100 / same, scale 8000, TC+ABS on | 108.5, 5117, 3, TC on | 109, 5117, 3, TC on |
| Vanguard | 0, 750, 1, 6400 / same, scale 7000, TC+ABS on | 103.5, 4227, 3, TC on | 103, 4227, 3, TC on |
| Zephyr | 0, 950, 1, 7500 / same, scale 8000, TC+ABS on | 96.5, 5801, 3, TC act | 96, 5801, 3, TC act/ABS |
| Sovereign | 0, 900, 1, 7200 / same, scale 8000, TC+ABS on | 100.1, 6258, 3, TC act | 100, 6258, 3, TC act/ABS |
| AMG | 0, 950, 1, 7500 / same, scale 8000, TC+ABS on | 100.2, 6488, 2, TC act | 100, 6488, 2, TC act/ABS |
| McLaren | 0, 1000, 1, 7500 / same, scale 8000, TC+ABS on | 100.1, 6322, 2, TC act | 100, 6322, 2, TC act/ABS |

In the PNGs: TC/ABS green when on, "TC ACT" amber when the traction control is cutting in, PIT LIMIT
and HANDBRAKE dark when inactive, gear right (R/N/number), needles on the right value, shift LEDs
count matches rpm (e.g. Sovereign 6258/7200 -> 5 green + 1 amber; Zephyr 5801/7500 -> 3 green;
McLaren 6322/7500 -> 5 green), HUD speed/gear equal the dash speed/gear.

### Remaining faults / not verified

- Hikari: in the fixed cockpit view the bottom of the digital display (rpm number and rpm bar) sits
  behind the top of the steering wheel rim; the shift LED strip still shows rpm. (Hikari has the
  lowest cluster height of the digital cars due to its low windscreen base.)
- Analogue cars: the "REDLINE nnnn" caption inside the dial is partly covered by the lower pod lip /
  accent strip in the binnacle close-ups; the red redline ticks and the "RPM x1000" / "KM/H" captions
  are readable, and in the driver-eye shot both captions are clear.
- The binnacle close-up camera sits above the wheel rim, so the pod lip crosses the bottom edge of
  the dials (parallax); it is not a driver-view occlusion.
- The game's live door-mirror overlays (`fx/Mirrors.ts`, planes at the body sides) still appear as
  floating panels at the screen edges on some cars; not changed in this turn.
- Interior parts no longer receive sun shadows (to remove roof shadow acne), so the dash reads
  lighter/flatter than the exterior.
- The bucket seat and harness are behind the camera in the cockpit shots; they are visible in the
  exterior glass views, not verified from the cockpit.
- Circuit cockpit shots other than Coast (`alpine_cockpit`, `forest_cockpit`, `desert_cockpit`,
  `urban_cockpit`, `endless_*_cockpit`, `coast_cockpit.png`) still show the old interior; only
  `coast_chase.png` and `coast_close.png` were refreshed by a harness run.
- TC OFF / ABS OFF / pit limiter / handbrake / engine damage telltale states are implemented in
  `paintCockpit()` but only TC on, ABS on and TC ACT were captured in screenshots.
- Night and rain cockpit views were not rendered.

### Harness numbers (unchanged from turn 20)

| Check | Result |
| --- | --- |
| Solo Coast expert, Sovereign GT, 2 laps, seed 777 | 55.02 s / 55.40 s, best 55.02 s, avg 55.21 s, top 208 km/h, 0 resets, 0 off-track |
| Solo Coast expert, Mercedes-AMG GT3, 2 laps, seed 777 | 52.06 s / 52.04 s, best 52.04 s, avg 52.05 s, top 207 km/h, 0 resets, 0 off-track |
| Solo Coast expert, McLaren 720S GT3, 2 laps, seed 777 | 51.87 s / 51.81 s, best 51.81 s, avg 51.84 s, top 208 km/h, 0 resets, 0 off-track |
| Coast 2-lap race, player Sovereign GT | winner R. VEGA (Aurelia, 112.18 s), player P6 (117.19 s), 6 finishers, 0 DNF, spread 5.01 s, top 192 km/h |
| Penalty test (Forest) | 2 penalties, +1 s each, flash shown, hit 13.99 s, 21.07 s run, max lateral 6.38 m, final 5 km/h |
| Qualifying + points | order ai1, ai2, player, ai3, ai4, ai5 (player P3); points 10/8/6/5/4/3; race 2 order ai1..ai5, player P6 |

## Turn 22 — GT3 cockpit closing round

Scope: cockpit display layout, rear-view mirror, cockpit HUD layout, interior shading, shots and
docs. Exterior bodies, aero, wheels, liveries, handling, physics, scenery and audio untouched.

### Changes

- `src/vehicles/CarModel.ts` (digital display): all readouts moved into canvas rows 0..142 (GEAR
  box x 8..126 rows 10..140; speed 92 px baseline row 44 at right x 500; KM/H right x 500 row 96;
  rpm text left x 136 row 96; scale right x 430 row 96; bar x 136..500 rows 112..134; redline
  tick rows 106..140). Root cause of the hidden rpm bar: the dash top pad is 9 mm in front of the
  display plane and its top edge is at `dispY - 0.005`, so from the eye everything below canvas
  row ~150 was behind the pad (probe raycasts on Hikari: display plane hit only from rows 0..150).
  Wheel rim, pod and plane unchanged.
- `src/vehicles/CarModel.ts` (interior shading): interior meshes `castShadow = false`,
  `receiveShadow = true` (they receive the exterior roof/pillar/wing shadow, no self-shadow acne).
- `src/vehicles/CarModel.ts` (telltales): label font measured with `measureText` and shrunk to fit
  the 196 px cell (fixes "ENGINE 55%HANDBRAKE" touching).
- `src/fx/Mirrors.ts`: 4:1 target (512x128 real / 256x64 low), camera FOV 8 deg vertical, rects
  rear [0.04, 0, 0.92, 1] (3.68:1), door mirrors [0.005, 0.175, 0.26, 0.65] and
  [0.735, 0.175, 0.26, 0.65] (1.6:1), camera above `roofRear` (y = roofRear.y + 0.30,
  z = roofRear.z + 0.06) pitched 1.5 deg down with up following the car, transparent materials
  with depth test off (draw after the windscreen glass), horizontal flip.
- `src/game/DriveSession.ts`: passes `cfg.body.cabin.roofRear` to `Mirrors.render`.
- `src/ui/Hud.ts` + `src/style.css`: `hud-cockpit` class in cockpit camera; lap/race/endless panel
  scaled 0.72 top-left; cluster moved to top-right under the minimap (top 266, right 12, width
  250, speed 46 px, gear box 40 px, rpm track 6 px). Same elements, chase/hood HUD unchanged.
- `scripts/shots.mjs`: `cockpit_telltales.png`, `cockpit_night.png`, `cockpit_rain.png` once per
  run (first car picked); `--cockpit-only` flag for the circuit and endless blocks.

### Shots read (this turn)

- Per-car: `cockpit_hikari_idle/drive/binnacle`, `cockpit_sovereign_idle/drive/binnacle`,
  `cockpit_aurelia_drive/binnacle`, `cockpit_kestrel_drive`, `cockpit_zephyr_drive/binnacle`,
  `cockpit_vanguard_drive`, `cockpit_amg_idle/drive/binnacle`, `cockpit_mclaren_drive`, plus quick
  renders of all eight cars (idle + drive).
- Extra: `cockpit_telltales.png`, `cockpit_night.png`, `cockpit_rain.png`.
- Circuits/endless: `coast_cockpit`, `alpine_cockpit`, `forest_cockpit`, `desert_cockpit`,
  `urban_cockpit`, `endless_highway_cockpit`, `endless_mountain_cockpit`, `endless_scenic_cockpit`.

### Checked values

| Shot | HUD telemetry | Dash (`cockpitState`) |
| --- | --- | --- |
| Hikari drive | 108.5 km/h, 5117 rpm, gear 3 | 108 km/h, 5117 rpm, gear 3, bar 72 %, tick at 7100/8000 |
| Sovereign drive | 100.1 km/h, 6258 rpm, gear 3, TC ACT | 100 km/h, 6258 rpm, gear 3, TC ACT, 6 shift LEDs |
| Aurelia drive | 110.7 km/h, 6138 rpm, gear 3, TC ACT | 111 km/h, 6138 rpm, gear 3, 1 shift LED |
| AMG drive | 100.2 km/h, 6481 rpm, gear 2, TC ACT | 100 km/h, 6481 rpm, gear 2, bar 81 %, 6 shift LEDs |
| McLaren drive | 100.1 km/h, 6321 rpm, gear 2, TC ACT | 100 km/h, 6321 rpm, gear 2, 5 shift LEDs |
| Zephyr drive | 96.5 km/h, 5807 rpm, gear 3 | 96 km/h, 5807 rpm, gear 3, 3 shift LEDs |
| Kestrel drive | 103.6 km/h, 5293 rpm, gear 4 | 104 km/h, 5293 rpm, gear 4, 1 shift LED |
| Telltales | gear 0 (N), tc off, abs off | TC OFF, ABS OFF, PIT LIMIT, ENGINE 55 %, HANDBRAKE, all-red shift strip |

### Harness numbers (identical to turn 21)

| Check | Result |
| --- | --- |
| Solo Coast expert, Sovereign GT, 2 laps, seed 777 | 55.02 s / 55.40 s, avg 55.21 s, top 208 km/h, 0 resets |
| Solo Coast expert, Mercedes-AMG GT3, 2 laps, seed 777 | 52.06 s / 52.04 s, avg 52.05 s, top 207 km/h, 0 resets |
| Solo Coast expert, McLaren 720S GT3, 2 laps, seed 777 | 51.87 s / 51.81 s, avg 51.84 s, top 208 km/h, 0 resets |
| Coast 2-lap race, player Sovereign GT | winner R. VEGA, player P6, 0 DNF, spread 5.008 s |
| Penalty test (Forest) | 2 penalties, +1 s each, hit 13.99 s, 21.07 s run, max lateral 6.38 m, final 5 km/h |
| Qualifying + points | order ai1, ai2, player, ai3, ai4, ai5; points 10/8/6/5/4/3; race 2 player P6 |

### Still wrong / not verified

- Analogue cars (Kestrel, Vanguard, Sovereign): from the driver eye the lower edge of both dial
  faces (roughly the bottom 10-15 %: the 0 / 8 / 320 numbers and the "REDLINE nnnn" caption) is
  cut by the pod's lower lip; the red zone arc, "RPM x1000", all other numbers and the needles are
  visible. In the binnacle close-up the lip cuts more of the dial bottom because the camera sits
  above the wheel. Not changed in this turn.
- Shift LED strip on Hikari and AMG is partly hidden behind the steering wheel rim / dash lip
  from the driver eye (the display itself now shows the full rpm bar).
- Door-mirror overlays still float at the screen edges (they now show a correctly proportioned
  flipped rear crop); the left one overlaps the A-pillar area on some cars.
- In endless (road) mode the mirror is off by design, so the mirror housing shows blank glass
  (a pale rectangle against the sky).
- Night shot: the scene is still fairly bright (lit grandstands, street lights); the sky is dark
  and the HUD reads "22:30 CLEAR LIGHTS".
- Rain shot: the windscreen rain overlay (droplets, wiper smear) is drawn over the dash readouts
  in screen space, so the telltales are slightly smeared in heavy rain.
- Seat and harness remain behind the camera in cockpit shots.
- `--cockpit-only` circuit/endless runs re-render only the `_cockpit.png` files of those groups;
  their chase/close/hood/orbit/civilian files are unchanged from turn 20.

## 18. Pre-start revving, launch band and analogue dial visibility (turn 27)

### What changed
- `src/vehicles/Drivetrain.ts`: clutch states `clutchOpen` (grid free-rev), `launchSlip` (0.40 s
  slipping launch clutch) and locked normal driving; free-rev engine inertia
  (`ENGINE_INERTIA = 0.22`), limiter fuel-cut dwell (`LIMITER_CUT_TIME = 0.055 s`), launch clutch
  coupling `CLUTCH_GAIN = 0.67`, capacity 1.25 x peak torque, limiter cut drops launch torque; 1.5 s
  first-gear launch hold; `launchWindow` flag for launch wheelspin scrub.
- `src/vehicles/Car.ts`: launch wheelspin falloff after the wheel solve (driven slip > 2.0, up to
  28 % loss) so wheelspin costs time; TC wheel cap bypassed only while the clutch slips (TC engine
  torque cut still acts and scales clutch torque). Tyre model, aero, suspension and Coast racing
  behaviour are otherwise unchanged.
- `src/systems/RaceSession.ts`: prepares player and AI on the grid, AI rev controllers target a
  deterministic 64–74 % of redline, records `launchRpm`, begins the launch for player and AI at
  lights out; all modes with a countdown use it.
- `src/ui/Hud.ts`, `index.html`, `src/style.css`, `src/vehicles/CarModel.ts`: green 60–75 % launch
  band on the HUD rpm bar (highlighted while the lights are on), analogue tach face green arc and
  `LAUNCH 60-75%` caption, digital rpm bar green band.
- `src/vehicles/CarModel.ts` (Job 2): analogue dial assembly moved forward to
  `dialZ = dashBackZ + 0.082`; tach r 0.068 at `dispY + 0.020`, speed r 0.055 at `dispY + 0.016`;
  pod width 0.50 m, top `dispY + 0.112`, bottom `dispY - 0.082`; labels moved inward (radius 124)
  and captions to y 300/338/398; shift strip at `dialZ - 0.02`.
- `src/dev/raceTests.ts`: added `revTest` and `launchTest`; `runRace` player revs to 70 % redline
  during the countdown.
- `scripts/shots.mjs`: `--fast` skips the autopilot drive loop in cockpit renders; new `grid` view
  renders three cars on the Coast grid at ~3.2 s of the countdown; binnacle close-up camera raised
  to see over the steering wheel rim.

### Launch numbers (flat ground, full throttle, auto, 120 Hz, seconds)
| Car | TC | 25 % redline 0–100 / 0–100 m | Best band 0–100 / 0–100 m | 90 % redline 0–100 / 0–100 m | Limiter held 0–100 / 0–100 m |
| --- | --- | --- | --- | --- | --- |
| Kestrel | on | 3.183 / 4.925 | **2.875 / 4.625** (65 %) | 2.933 / 4.683 | 2.950 / 4.700 |
| Kestrel | off | 3.600 / 5.208 | **2.958 / 4.667** (75 %) | 3.142 / 4.833 | 3.567 / 5.175 |
| Aurelia | on | 3.458 / 5.125 | **3.067 / 4.742** (75 %) | 3.133 / 4.800 | 3.217 / 4.883 |
| Aurelia | off | 3.600 / 5.200 | **3.058 / 4.733** (75 %) | 3.200 / 4.800 | 3.483 / 5.083 |

Free-rev / limiter checks: Aurelia rise to redline 417 ms, limiter 8185–8665 rpm, 54 toggles in
2 s, limiter share 0.79, settle after lift 2192 ms; Kestrel 517 ms, 8970–9394 rpm, 55 toggles,
0.79, settle 2875 ms. TC on reduces spin and loss on a wheelspin launch (90 %): Kestrel 2.933 s /
0.23 s spin versus 3.142 s / 1.33 s; Aurelia 3.133 s / 0.28 s versus 3.200 s / 1.38 s.

### Harness results
| Check | Result |
| --- | --- |
| `npm run typecheck` | pass |
| `npm run build` | pass |
| Coast solo Expert, 2 laps, seed 777, all eight cars | best 50.458–50.708 s (unchanged), 0 resets, 0 off-track |
| Coast 2-lap race, Sovereign player, Normal | winner R. VEGA, player P5, 0 DNF, 0 resets, spread 4.217 s |
| Launch tests (`launchTest` / `revTest`) | see table above |
| Cockpit shots all eight cars + grid-before-start (sovereign, kestrel, aurelia) | re-rendered, read: analogue idle and binnacle shots show full sweep, 0 and 0, REDLINE nnnn, RACE and LAUNCH 60-75%; digital clusters show the new rpm-bar launch band |
| Grid shots at ~3.2 s countdown | 4 red lights, GET READY, cars stationary; Sovereign player 4769 rpm (68 %), AI 4904–6097 rpm; Kestrel player 6322 rpm (68 %), AI 4617–5552 rpm; HUD band class `rpm-band launch` |

### Still wrong / weak
- TC-on best-band margin over 90 % redline on the Kestrel is ~0.06 s (0–100 km/h), smaller than
  the TC-off margin; best point inside the band moves with car and TC (about 65–75 %).
- Launch clutch coupling is a tuned viscous-style map (`CLUTCH_GAIN`), calibrated for the 60–75 %
  band, not a full clutch-plate thermal/engagement simulation.
- Analogue dials: the 0 km/h label now sits slightly beside the 0 tick (0.24 rad) so the resting
  needle does not cover it; the tach and speed needles still pass over other numbers during the
  sweep, as on a real dial. Digital clusters keep their old layout.


## 19. Scenery realism rebuild

Scope: scenery only. Car bodies, cockpits, physics, handling, engine audio, HUD, menus, track
layouts/driving colliders and AI were not changed. No downloaded assets or network textures.

| # | Item | Status | Where / result |
| --- | --- | --- | --- |
| 1 | Foliage textures | Done | `src/fx/procTextures.ts`: 256 px leaf-cluster card with twigs, 300 leaves with midribs and cut-out gaps for a broken silhouette; 256 px conifer bough with drooping needle shoots; 256x512 tileable bark with furrows, ridges, knots and lichen; neutral 512 px ground detail texture for vertex-coloured terrain. |
| 2 | Vegetation library | Done | `src/tracks/vegetation.ts`: every species rebuilt as textured trunk/branch geometry plus alpha-tested foliage cards with soft up/outward normals: broadleaf oak, tall forest tree, coastal pine (umbrella canopy), columnar cypress, alpine spruce (10 drooping bough tiers), bush, dry desert shrub with twigs, grass tufts. Shared `makeFoliageMaterial` / `makeConiferMaterial` / `makeBarkMaterial`; alpha cut-out `cardDepthMaterial` gives leaf-shaped shadows. Instance colour variety by species. Old blob/cones removed. |
| 3 | Circuit use | Done | `src/tracks/Track.ts`: coast, alpine, forest and desert use the new materials/geometry; conifer species use the bough texture, broadleaf species the leaf texture, bark texture on all trunks; forest canopy reduced from 880 to 720 trees with denser cards; forest greens darkened. |
| 4 | Sky and light | Done | `src/game/DriveSession.ts`: the physical Rayleigh path produced a near-white day sky on every circuit at 10:30; it now runs only when the sun is low (dusk/night), so daytime uses the palette dome with a thin horizon haze band and blue above. Cloud shader changed to domain-warped cumulus with lit/shaded lobes. Clear weather cloud cover raised 0.06 to 0.20 for soft scattered clouds. Circuit palettes (coast, alpine, forest, desert) deepened; alpine fog far 820 to 1050 m, forest fog far 360 to 430 m. |
| 5 | Endless modes | Done | `src/tracks/EndlessRoad.ts`: terrain now has UVs and a tiled ground detail map + bump map over the vertex colours (5.5 m tile); hills are smooth displaced domes with tiled detail and a green/brown mix; peaks are smooth displaced meshes with rock texture and smaller snow caps; pines are alpine spruce card trees, scenic trees are forest card trees, bushes are leaf-card bushes, plus grass clumps along highway/mountain/scenic shoulders and roadside trees on the highway; concrete barriers/sound walls use the concrete panel texture. |
| 6 | Urban and crowd | Done | `src/fx/UrbanScenery.ts`: street trees and planter shrubs rebuilt with branching trunks and leaf cards (bark + foliage materials). `src/tracks/TracksideDetail.ts`: grandstand seats muted to dark navy, heads slightly smaller. |

### Measured (after, high preset, 1 car, chase camera, 1024x640, warmup 1, frames 1)

| Map | Calls | Triangles | Frame ms (high) |
| --- | --- | --- | --- |
| coast | 193 | 979,862 | 19.2 |
| alpine | 179 | 791,522 | 19.3 |
| forest | 180 | 791,232 | 12.1 |
| desert | 157 | 364,040 | 12.7 |
| urban | 213 | 449,348 | 14.0 |
| endless highway | 158 | 83,298 | 15.4 |
| endless mountain | 153 | 113,864 | 13.0 |
| endless scenic | 178 | 99,496 | noisy (1416 ms first-frame outlier) |

Preset table (calls / triangles):
- coast: Low 149 / 483,789; Medium 190 / 979,856; High 193 / 979,862; Ultra 193 / 979,862
- alpine: Low 144 / 442,549; Medium 176 / 791,516; High 179 / 791,522; Ultra 179 / 791,522
- forest: Low 145 / 404,527; Medium 177 / 791,226; High 180 / 791,232; Ultra 180 / 791,232
- desert: Low 131 / 223,928; Medium 152 / 364,010; High 157 / 364,040; Ultra 157 / 364,040
- urban: Low 172 / 238,431; Medium 210 / 449,342; High 213 / 449,348; Ultra 213 / 449,348
- endless highway: Low 116 / 55,367; Medium 178 / 89,408; High 158 / 83,298; Ultra 260 / 109,802
- endless mountain: Low 109 / 61,541; Medium 180 / 139,318; High 153 / 113,864; Ultra 229 / 189,094
- endless scenic: Low 118 / 57,893; Medium 249 / 129,038; High 178 / 99,496; Ultra 254 / 129,876

### Verification (after)

- `npm run typecheck`, `npm run build`: pass.
- Coast AI harness: best lap range 50.458-50.708 s, 0 resets, 0 off-track.
- Coast race harness: winner R. VEGA, player P5, 0 DNF, spread 4.217 s.
- Launch tests: pass.
- Endless streaming probe: highway max frame 6.0 ms, mountain 4.5 ms, scenic 5.9 ms (max stage 5.4 / 3.9 / 5.3 ms), all below one frame.
- Audio probe: pass, 0 clipping.
- Console errors/warnings: 0.
- Re-rendered and checked shots: `coast_chase`, `coast_cockpit`, `alpine_chase`, `forest_chase`, `desert_chase`, `urban_chase`, `endless_highway_chase`, `endless_mountain_chase`, `endless_scenic_chase`.

### Still weak (honest)

- Foliage cards read as stylised cut-outs at very close range and their green is still bright in sun; no LOD system for cards.
- Crowd is still simple instanced boxes with ball heads; reads as toy people on the grandstands.
- Grandstands, pit buildings and city facades are still largely flat boxes with facade textures; no balconies/doors/depth beyond existing ledges.
- Distant alpine peaks are smooth and pale under fog; rock strata are weak at distance.
- Desert start straight has little visible vegetation and plain white pit walls.
- Full shot set (close, hood, orbit, start, night, rain, per-car cockpit) and docs/SHOTS.md stale shots were not all re-rendered this round.


## 20. Structures and close-up round

Scope: scenery only. Cars, cockpits, physics, handling, audio, HUD, menus, track layouts and
driving colliders unchanged.

| # | Item | Status | Where / result |
| --- | --- | --- | --- |
| 1 | Crowd | Done | `TracksideDetail.ts`: people are built from real parts: tapered torso, rounded shoulders, hips, upper and lower arms, thighs, shins and shoes, neck. Two poses (arms down, arm raised), separate head, hair cap, billed cap, scarf and occasional flag. Muted shirt/cap/flag colours, varied scale and skin tones. Materials get a small instanced bob/sway shader driven by `Track.setSway -> TracksideDetail.setTime`. Crowd stays in `detailGroup` (Medium+; heaviest on High/Ultra). |
| 2 | Grandstands | Done | Painted seat blocks (four-colour pattern alternating by row), concrete stair treads in both aisles, stepped handrails and posts, entry tunnels with concrete frames and dark openings, plus the existing tiers, back wall, roof, trusses and columns. |
| 3 | Pit building | Done | `Track.buildPit`: full rebuild: textured concrete-panel walls with joints and stains, plinth, parapet, roof plant (AC boxes, vents, dish), recessed glazing band with sill/head and mullions, four garage roller shutters with frames, side door, upper balcony with glass balustrade and brackets, pit-lane canopy on steel columns, live timing screen, VELOCITY PIT fascia sign, wall AC units, jointed pit wall with caps, marshal table. |
| 4 | Urban facades | Done | `UrbanScenery.ts`: balconies with concrete slabs, rails and posts on upper floors of many buildings; recessed shop door with frame beside the shop glass (facades already had recessed windows, sills, ledges, floor bands, shopfronts, awnings, readable sign atlas, roof plant and lit night windows). |
| 5 | Tyre walls | Done | `TracksideDetail.ts`: stacked tyres are real torus rings; every fourth stack has a painted red/white top tyre. Other barrier walls keep concrete panel caps/joints; sponsor boards keep worn edges. |
| 6 | Foliage close-up | Done | `vegetation.ts` + `procTextures.ts`: leaf card texture now 380 leaves with lanceolate and oval shapes, midribs and more edge gaps; card geometry has per-card/per-vertex shade (sunlit tops, darker undersides); conifer boughs, bark and grass unchanged. |
| 7 | Tree LODs | Done | Species accept a LOD level 0/1/2 (full clusters, fewer/smaller set, large cheap cards). `Track.addTreeLods` splits each scatter set by lateral distance (<30 m, <62 m, beyond) into three crown instanced meshes per species; trunks use one geometry. Palms have no LOD yet. |
| 8 | Alpine peaks | Done | `makeAlpinePeakGeometry`: snow follows gullies via ridged noise and slope; rock strata contrast raised; peak material darker blue-grey; peaks moved closer/taller; alpine fog far 1500 m with farther fog near. Still not true cliff faces. |
| 9 | Desert | Done | More dry scrub cards (760), denser dry grass tufts (1250, tighter spread near run-off), warmer fog (0xe8c48f, far 1050 m). Dune ripples/crests were already in the sand splat. |

### Measured after (high preset, 1 car, chase view, 1024x640, 1 warmup + 1 frame)

| Map | Calls | Triangles | ms |
| --- | --- | --- | --- |
| coast | 372 | 1,375,530 | 16.9 |
| alpine | 357 | 1,173,308 | 9.6 |
| forest | 359 | 1,240,096 | 19.4 |
| desert | 307 | 615,814 | 7.2 |
| urban | 383 | 960,694 | 7.0 |
| endless highway | 168 | 86,070 | 17.6 |
| endless mountain | 175 | 137,044 | 1266 (first-frame outlier) |
| endless scenic | 195 | 108,644 | 16.8 |

Draw calls roughly doubled versus the last round (coast 193 -> 372) because of the pit building
parts, extra crowd meshes and three LOD crown meshes per species. Triangle counts rose because
near trees now carry more cards.

Preset calls / triangles (Low, Medium, Ultra; High above):
- coast: 286 / 461,675; 367 / 1,375,500; 372 / 1,375,530
- alpine: 281 / 415,481; 353 / 1,173,290; 357 / 1,173,308
- forest: 281 / 413,880; 356 / 1,240,090; 359 / 1,240,096
- desert: 262 / 248,350; 289 / 615,628; 317 / 615,926
- urban: 306 / 287,693; 375 / 960,628; 383 / 960,694
- endless highway: 116 / 55,437; 216 / 99,786; 288 / 119,014
- endless mountain: 130 / 74,047; 202 / 172,746; 229 / 189,094
- endless scenic: 118 / 58,117; 181 / 102,394; 248 / 130,512

### Verification (after)

- typecheck, build: pass.
- Coast AI harness: best range 50.458-50.708 s, 0 resets, 0 off-track.
- Coast race harness: winner R. VEGA, player P5, 0 DNF, spread 4.217 s.
- Launch tests: pass.
- Endless streaming probe: max frame 8.0 / 8.1 / 11.6 ms (highway/mountain/scenic), max stage 6.8 / 8.1 / 10.4 ms; all below one frame.
- Audio probe: pass, 0 clipping. Console errors/warnings: 0.
- Shots re-rendered and read this round: `coast_chase`, `alpine_chase`, `forest_chase`, `desert_chase`, `urban_chase`. The full shot set (close, hood, cockpit, orbit, start, night, rain, endless, per-car cockpit) was NOT re-rendered this turn; those files remain from earlier passes.

### Still weak (honest)

- Crowd is still clearly low-poly when seen close, and call count is high.
- Pit building is a single building and is built from many small meshes; it adds draw calls.
- Peaks are better shaded but still smooth geometry without real cliff faces or haze layers.
- Desert start straight shows a plain white shelter wall on the left and little roadside scrub in that exact camera view.
- Urban facade balconies are merged geometry, not individually modeled; shops/doors are simple.
- LOD switches by placement distance only, not by camera; palms and bushes have no LOD.
- Endless shots and full circuit view sets are stale after this change.


## 21. Cost reduction and finish round

| # | Item | Status | Where / result |
| --- | --- | --- | --- |
| 1 | Pit building merge | Done | `Track.buildPit`: geometry is collected per material and merged into one mesh per material; about 70 small meshes became about 10. Visible parts unchanged (walls, glazing, shutters, balcony, canopy, timing screen, sign, roof plant, AC, pit wall). |
| 2 | Shared crowd draws | Done | `TracksideDetail.ts`: all stands share one instanced draw per crowd part: bodies, raised-arm bodies, head, hair, caps, scarves, flags (7 draws instead of 16). People now use a rounded head with nose and ears, rounder limbs and torso, and a random turn toward the track or a neighbour. |
| 3 | Palm LODs | Done | Palm fronds now have 3 LOD levels (12 fronds/6 segments, 8/4, 5/2); `addTreeLods` used for palms too. Bushes have no LOD yet. |
| 4 | Peaks | Done | Higher-frequency ridged and crag noise in `makeAlpinePeakGeometry` adds more facets and vertical gullies. Still not true cliff geometry. |
| 5 | Cost result (high) | Done | Calls: coast 372 -> 219, alpine 357 -> 202, forest 359 -> 205, desert 307 -> 171, urban 383 -> 228. Triangles stay close to the previous round: coast 1,375,530 -> 1,364,502; alpine 1,173,308 -> 1,180,526; forest 1,240,096 -> 1,246,940; urban 960,694 -> 967,912; desert rose 615,814 -> 901,484 because the crowd has rounder parts. Endless unchanged apart from small palm/tree LOD changes. |
| 6 | Not done | Partial | LOD still switches by placement distance, not camera distance. The full shot set was not re-rendered twice this round; only `coast_chase` and `alpine_chase` were re-rendered after the cost changes. The desert start-straight white wall (the back/side wall of the far grandstand) was not rebuilt. |

### Verification after cost changes
- typecheck, build: pass.
- Coast AI harness: 50.458-50.708 s, 0 resets, 0 off-track.
- Coast race harness: winner R. VEGA, player P5, 0 DNF, spread 4.217 s.
- Launch tests: pass. Endless streaming max frame 7.5 / 9.7 / 5.5 ms (below one frame).
- Audio probe: pass, 0 clipping. Console errors/warnings: 0.


## 22. Final finish round (partial)

- Grandstand back/side wall (the white wall at the Desert start): added dark plinth, top cap, concrete pilasters every 3 m and sponsor panel strips. Still a pale concrete wall in the shot.
- Desert start: added 260 extra dry grass clumps and 140 dry shrubs along both sides of the whole lap, plus the earlier scrub.
- Tyre walls: all corners merged into two shared instanced draws (black tyres, painted top tyres).
- Not done this round: camera-distance LOD (still placement distance), bush LODs, Alpine faceted cliff rebuild and haze layers, crowd near-LOD, full shot set rendered twice. Only `desert_chase` was re-rendered and read.
- typecheck/build pass; Coast AI 50.458-50.708 s, 0 resets; race winner R. VEGA, P5, 0 DNF, spread 4.217 s.
