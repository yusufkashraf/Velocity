# Velocity

A 3D browser racing simulator built with TypeScript, Three.js, Rapier 3D and Vite.

This repository currently contains **Phase 1, Phase 2, Phase 3 and Phase 4** of the brief: the
project setup, a fixed-step physics loop with interpolated rendering, six distinct cars with their
own models, cockpits, engines, drivetrains and handling, a 3D garage with paint, wheels and setup
controls, five circuits with full scenery, drive cameras, and a HUD with lap, sector and invalid-lap
timing.

## Run

Requires Node.js 20 or newer.

```bash
npm install
npm run dev       # starts Vite on http://localhost:3001
npm run build     # typecheck + production build into dist/
npm run preview   # serve the production build
npm run typecheck # TypeScript only
```

Open the URL, wait for the loading screen to fade, then drive. Click the page once if the keyboard
does not respond.

## Controls

| Key           | Action                                  |
| ------------- | --------------------------------------- |
| W / Arrow Up  | Throttle                                |
| S / Arrow Down| Brake (keep holding at a stop for reverse) |
| A / D (or arrows) | Steer                              |
| Space         | Handbrake (locks the rear wheels)       |
| E / Q         | Upshift / downshift (manual mode)       |
| M             | Toggle automatic / manual gearbox       |
| C             | Cycle camera: chase, close chase, cockpit, hood, circuit overview |
| T             | Next circuit                            |
| R             | Reset the car onto the nearest track point |
| G             | Open / close the garage (car and circuit selection) |

## Cars

| Car | Class | Layout | Diff | Gearbox | Mass | Power |
| --- | --- | --- | --- | --- | --- | --- |
| Aurelia V10 | Mid-engine supercar | RWD | LSD | 7-speed DCT | 1450 kg | 630 hp |
| Kestrel R | Rear-engine coupe | RWD | LSD | 8-speed DCT | 1520 kg | 520 hp |
| Hikari RS | Japanese AWD coupe | AWD | LSD | 6-speed DCT | 1600 kg | 550 hp |
| Vanguard V8 | American muscle | RWD | LSD (low lock) | 6-speed manual-ratio auto | 1730 kg | 470 hp |
| Zephyr S | Lightweight track car | FWD | LSD | 6-speed close-ratio | 800 kg | 285 hp |
| Sovereign GT | Front-engine GT | RWD | LSD | 8-speed auto | 1540 kg | 555 hp |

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

## Garage

Press `G` (or select **DRIVE →** in the garage to go back to the circuit). The garage has:

- a rotating studio preview with four camera angles and drag-to-rotate,
- circuit selection (all five circuits),
- car selection with real specs (power, torque, weight, distribution, drivetrain, diff, gearbox,
  top speed, 0–100 km/h, tyres, redline) read from the car config and the physics,
- paint colour and wheel style / colour,
- setup: brake bias, suspension (soft/standard/stiff), tyres (soft/medium/hard), gearbox
  (auto/manual), ABS, TC, ESC, and reset to defaults.

Garage state is saved in `localStorage` under `velocity.garage.v1`.

## What is in the box

```
src/
  engine/       FixedLoop (fixed timestep + interpolation), Input, Surface definitions
  vehicles/     CarConfig (types, setup tables), cars (six car configs), Drivetrain, Car, CarModel
  garage/       GarageStore (state + save), GarageScene (studio), performance (specs from physics)
  tracks/       circuits.ts (five circuit definitions + path builder), centerline.ts (samples,
                curvature, banking), Track.ts (geometry, colliders, terrain, scenery, landmarks)
  cameras/      ChaseCamera
  systems/      LapTimer (laps, sectors, validity, best lap per circuit)
  ui/           Hud, GarageUI
  game/         Game (orchestrator), DriveSession (drive scene, themes, headlights, cameras)
  dev/          carTests.ts and trackTests.ts + autopilot.ts (headless tests, not in the bundle)
docs/
  CHECKLIST.md  Spec status per brief section and test results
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
  (0.45), wall (0.6).
- Drivetrain: torque curve, idle, rev limiter, engine braking, 6–8 speed gearbox (auto or manual)
  with shift delay, final drive, LSD or open differential, FWD / RWD / AWD.
- Aero: drag plus speed-dependent front and rear downforce.
- Brakes: four-wheel brake torque with adjustable front bias, per-wheel wheel-spin dynamics,
  ABS, traction control and yaw-rate stability control based on real slip.

See [docs/CHECKLIST.md](docs/CHECKLIST.md) for what is done, partial and not started, and for the
per-car and per-circuit test results.
