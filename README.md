# Velocity

A 3D browser racing simulator built with TypeScript, Three.js, Rapier 3D and Vite.

This repository currently contains **Phase 1 and Phase 2** of the brief: the project setup, a fixed-step
physics loop with interpolated rendering, one car with wheel-based physics, a 1.46 km test circuit,
a chase camera and a HUD with lap timing.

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
| C             | Toggle far / close chase camera         |
| R             | Reset the car onto the nearest track point |

The test car (Stratos R) is rear-wheel drive with a 6-speed automatic gearbox, traction control
and ABS. The best lap on the test circuit is saved in the browser.

## What is in the box

```
src/
  engine/       FixedLoop (fixed timestep + interpolation), Input, Surface definitions
  vehicles/     CarConfig (all physics values), Drivetrain (engine, gearbox, diff), Car (physics), CarMesh (3D model)
  tracks/       TestCircuit (spline, road, kerbs, barriers, scenery, colliders)
  cameras/      ChaseCamera
  systems/      LapTimer
  ui/           Hud
  game/         Game (wires everything together, scene teardown)
docs/
  CHECKLIST.md  Spec status per brief section
```

## Physics notes

- Fixed step: 120 Hz; rendering interpolates between the last two physics states.
- Chassis: Rapier dynamic rigid body (mass and inertia from the car box).
- Suspension: one downward raycast per wheel, spring + separate compression/rebound damping,
  bump stop, anti-roll bar per axle.
- Tyres: simplified Pacejka magic formula for slip ratio and slip angle, load-sensitive friction
  coefficient, combined slip clipped to a friction circle, surface grip and rolling resistance.
- Drivetrain: torque curve, idle, rev limiter, engine braking, 6-speed gearbox (auto or manual)
  with shift delay, final drive, LSD, RWD (the config also supports FWD and AWD).
- Aero: drag plus speed-dependent front and rear downforce.
- Brakes: four-wheel brake torque with front bias, per-wheel wheel-spin dynamics, ABS and
  traction control based on real slip.

See [docs/CHECKLIST.md](docs/CHECKLIST.md) for what is done, partial and not started.
