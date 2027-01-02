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
```

`--views=` takes any of `garage` (the four perspective garage views), `ortho` and `chase`;
the default is all three. The per-car ortho + chase run is the quick GT3 check.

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
  by design in `DriveSession`); their shots show the endless road and its own roadside scenery.
