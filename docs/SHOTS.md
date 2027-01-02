# Screenshot harness

`npm run shots` renders the **built** game (`dist/`) in headless Chromium with software WebGL
(SwiftShader) and writes PNGs to `docs/shots/`. Nothing in the game is mocked: the harness loads
the real app, drives the real menu/garage/race/endless code through `window.__velocity`, and
captures the real WebGL canvas at 1280x720.

## What it captures

| Group | Files | Views |
|---|---|---|
| Garage (all eight cars) | `garage_<car>_<view>.png` | `front34`, `side`, `rear34`, `lowfront`; UI hidden |
| Garage ortho (all eight cars) | `garage_<car>_ortho_<view>.png` | `side`, `front`, `rear34`, `top` (orthographic, for silhouette/proportion checks) |
| Chase per car (all eight cars) | `chase_<car>.png` | chase camera on the Coast grid, for livery/number readability |
| Cockpit per car (all eight cars) | `cockpit_<car>_idle.png`, `cockpit_<car>_drive.png`, `cockpit_<car>_binnacle.png` | driver eye camera: stationary idle (0 km/h, idle rpm, 1st gear); driving on the Coast start straight (full throttle, in gear, around 100-110 km/h) reached with an inline Stanley-style pilot; and a close-up of the instrument cluster/binnacle with the HUD hidden |
| Circuits (5) | `<circuit>_<view>.png` | `chase`, `close`, `cockpit`, `hood`, `orbit`, `civilians` (parked civilian close-up); Coast adds `traffic` (highway traffic from the land-side verge) |
| Endless (3) | `endless_<mode>_<view>.png` | `chase`, `cockpit`, `hood` |

Eight cars: `aurelia`, `kestrel`, `hikari`, `vanguard`, `zephyr`, `sovereign`, `amg`, `mclaren`.
Five circuits: `coast`, `alpine`, `forest`, `desert`, `urban`.
Three endless modes: `highway`, `mountain`, `scenic`.

The camera views use the same code paths as the game: `drive.cameraMode` 0 far chase, 1 close
chase, 2 cockpit (driver eye), 3 hood, 4 orbit. The civilian and traffic shots place the game
camera at a parked slot (`ambient.civPose()`) or a highway traffic car (`ambient.trafficPose()`)
and call `renderer.render` once.

## Usage

```bash
npm run shots                      # builds, then renders every group
npm run shots -- --no-build        # use the existing dist/
npm run shots -- --only=coast      # one circuit (all its views)
npm run shots -- --only=aurelia,sovereign   # one or more garage cars
npm run shots -- --only=garage,forest,endless
npm run shots -- --views=ortho,chase --only=amg,mclaren   # only ortho + chase views
npm run shots -- --no-build --views=circuit --cockpit-only --only=coast,alpine,forest,desert,urban,highway,mountain,scenic
                                    # re-render only the cockpit shot of the circuits / endless modes
```

`--views=` takes any of `garage` (the four perspective garage views), `ortho`, `chase` and
`cockpit`; the default is all four. The per-car ortho + chase run is the quick GT3 check;
`--views=cockpit --only=<car>` re-renders the three cockpit shots of one car. The first car
picked in a cockpit run also renders `cockpit_telltales.png` (TC OFF, ABS OFF, PIT LIMIT, ENGINE
55 %, HANDBRAKE, gear N), `cockpit_night.png` (22:30 clear) and `cockpit_rain.png` (10:30 heavy
rain). `--cockpit-only` limits the circuit and endless blocks to their `_cockpit.png` shot.

Each cockpit shot prints two log lines: the HUD telemetry (`g.drive.getTelemetry()`) and the
values the model last painted on the dash (`model.cockpitState()`), so the gauge numbers in the
PNG can be checked against the live state. The idle shot zeroes the car (speed 0, idle rpm,
1st gear) after `profileScene` and renders 10 frames; the drive shot steps `benchAutoStep` with
an inline pilot (the built bundle has no `/src` modules) until speed > 100 km/h with the engine
above 55 % of redline, then renders 12 frames; the binnacle shot places the chase camera 0.34 m
in front of the eye, above the wheel rim, at fov 46 and hides the HUD.

`--only` also accepts `all`, `cars`, `circuit` and `endless` prefixes. Output goes to
`docs/shots/`; keep only a small curated set in the repository (the harness overwrites files of
the same name).

## Requirements

- `npx playwright install chromium` (Playwright 1.49.1 is a devDependency).
- A machine with the usual Chromium shared libraries. On a bare container without them, set
  `PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1` and point `LD_LIBRARY_PATH` at a folder with the
  libraries (in the build sandbox they were unpacked from Ubuntu `.deb` packages into
  `/tmp/sysroot`). Chromium needs `--use-gl=angle --use-angle=swiftshader
  --enable-unsafe-swiftshader --ignore-gpu-blocklist` for WebGL without a GPU; the harness passes
  these flags itself.
- Software rendering is slow (a few fps with six cars and high preset), so the harness runs a
  low number of frames per view. That is enough to settle the chase camera and the visual
  state; it is not a frame-rate benchmark.

## Notes

- The harness forces the high graphics preset, clear weather and mid-morning light so shots
  are comparable between runs.
- The speed and tyre HUD is DOM; in headless Chromium its text is not painted in the captured
  canvas screenshots (the panels appear as empty dark cards). The 3D scene is unaffected.
- Endless modes do not spawn AmbientLife traffic or parked civilians (that has always been off
  by design in `DriveSession`); their roadside life now comes from `EndlessRoad`'s own per-chunk
  ambient (birds, distant traffic on a parallel lane, boats on Scenic coast), which follows the
  ambient setting and graphics preset. `endless_<mode>_chase/cockpit/hood.png` show it, and the
  cockpit shots show the live centre mirror.
- Night shots added for this pass: `night_coast.png`, `night_urban.png`, `night_highway.png`,
  `night_mountain.png`, `night_scenic.png` (22:30 clear, hood camera).
- Urban shots were re-rendered in full: `urban_chase`, `urban_close`, `urban_cockpit`,
  `urban_hood`, `urban_orbit`, `urban_civilians` and `urban_civ_*` (parked cars in kerb bays).


## Scenery realism rebuild round

Re-rendered after the scenery rebuild: `coast_chase`, `coast_cockpit`, `alpine_chase`,
`forest_chase`, `desert_chase`, `urban_chase`, `endless_highway_chase`,
`endless_mountain_chase`, `endless_scenic_chase`.

Notes:
- Daytime sky is now blue with a thin horizon haze and soft clouds; the physical Rayleigh path
  only drives dusk and night.
- Trees are branching trunks with alpha-tested leaf clusters (conifers use drooping needle boughs).
- Endless terrain has a tiled detail map and bump map over vertex colours; hills are domes and
  peaks are smooth displaced meshes.
- Not re-rendered this round (still from the previous pass): close, hood, orbit and start-line
  shots, night and rain shots, per-car cockpit shots, civilian close-ups.


## Structures and close-up round

Re-rendered and read: `coast_chase`, `alpine_chase`, `forest_chase`, `desert_chase`,
`urban_chase`.

Notes: new crowd parts (torso, limbs, head, hair, caps, scarves, flags, raised arms), painted
seat blocks, stairs and handrails, entry tunnels, rebuilt pit building with canopy, shutters,
balcony and live timing screen, real torus tyre walls, denser leaf cards with LODs, darker
ridged alpine peaks, more desert scrub and warmer haze, urban balconies and shop doors.

Not re-rendered this round: close, hood, cockpit, orbit, start-line, night, rain, endless modes
and per-car cockpit shots. They still show the previous scenery.


## Cost reduction round

Re-rendered and read: `coast_chase`, `alpine_chase` (pit merge and crowd changes verified, no
visible loss). The rest of the shot set was not re-rendered this round.


## Final finish round

Re-rendered and read: `desert_chase`. Rest of the set not re-rendered.
