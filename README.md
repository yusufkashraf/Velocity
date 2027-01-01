# Velocity

A 3D browser racing simulator built with TypeScript, Three.js, Rapier 3D and Vite.

This repository currently contains **Phase 1, Phase 2 and Phase 3** of the brief: the project setup, a
fixed-step physics loop with interpolated rendering, six distinct cars with their own models,
cockpits, engines, drivetrains and handling, a 3D garage with paint, wheels and setup controls, a
1.46 km test circuit, drive cameras and a HUD with lap timing.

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
| C             | Cycle camera: chase, close chase, cockpit, hood |
| R             | Reset the car onto the nearest track point |
| G             | Open / close the garage                 |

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

## Garage

Press `G` (or select **DRIVE →** in the garage to go back to the circuit). The garage has:

- a rotating studio preview with four camera angles and drag-to-rotate,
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
  tracks/       TestCircuit (spline, road, kerbs, barriers, scenery, colliders)
  cameras/      ChaseCamera
  systems/      LapTimer
  ui/           Hud, GarageUI
  game/         Game (orchestrator), DriveSession (drive scene)
  dev/          carTests.ts (headless physics tests, not part of the game bundle)
docs/
  CHECKLIST.md  Spec status per brief section and test results
```

## Physics notes

- Fixed step: 120 Hz; rendering interpolates between the last two physics states.
- Chassis: Rapier dynamic rigid body (mass and inertia from the car box).
- Suspension: one downward raycast per wheel, spring + separate compression/rebound damping,
  bump stop, anti-roll bar per axle; soft/standard/stiff presets scale springs, dampers and bars.
- Tyres: simplified Pacejka magic formula for slip ratio and slip angle, load-sensitive friction
  coefficient, combined slip clipped to a friction circle, surface grip and rolling resistance;
  compound multiplier from the setup.
- Drivetrain: torque curve, idle, rev limiter, engine braking, 6–8 speed gearbox (auto or manual)
  with shift delay, final drive, LSD or open differential, FWD / RWD / AWD.
- Aero: drag plus speed-dependent front and rear downforce.
- Brakes: four-wheel brake torque with adjustable front bias, per-wheel wheel-spin dynamics,
  ABS, traction control and yaw-rate stability control based on real slip.

See [docs/CHECKLIST.md](docs/CHECKLIST.md) for what is done, partial and not started, and for the
per-car test results.
