# GT3 physics reference

This file lists the real physics data used by the eight GT3 cars. The source is
`plans/gt3-specs.md` (researched 2027-01-01) plus the makers' and FIA BoP sheets. All cars are
rear-wheel drive, 6-speed sequential, with a mechanical limited-slip differential and slick tyres.

## Per-car table

| Car (save id) | Real GT3 car | Mass (BoP min) | Split F/R | Redline | Peak power / rpm | Peak torque / rpm | Gearbox ratios (1–6) | Final | Shift |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Aurelia V10 (`aurelia`) | Lamborghini Huracán GT3 EVO2 | 1250 kg | 43 / 57 | 8500 rpm | 565 hp / 8000 rpm | 550 N·m / 6000 rpm | 3.15, 2.25, 1.75, 1.42, 1.18, 1.00 | 3.50 | 60 ms |
| Kestrel R (`kestrel`) | Porsche 911 GT3 R (992) | 1270 kg | 40 / 60 | 9250 rpm | 565 hp / 8250 rpm | 505 N·m / 6500 rpm | 3.42, 2.42, 1.84, 1.46, 1.20, 1.00 | 3.90 | 60 ms |
| Hikari RS (`hikari`) | BMW M4 GT3 | 1288 kg | 53 / 47 | 7000 rpm | 590 hp / 6250 rpm | 705 N·m / 4000 rpm | 3.15, 2.28, 1.78, 1.45, 1.20, 1.00 | 3.08 | 55 ms |
| Vanguard V8 (`vanguard`) | Ford Mustang GT3 | 1300 kg | 53 / 47 | 7500 rpm | 550 hp / 7000 rpm | 610 N·m / 5000 rpm | 3.10, 2.25, 1.78, 1.48, 1.24, 1.02 | 3.15 | 60 ms |
| Zephyr S (`zephyr`) | Audi R8 LMS GT3 evo II | 1260 kg | 43 / 57 | 8500 rpm | 565 hp / 8000 rpm | 550 N·m / 6000 rpm | 3.45, 2.45, 1.90, 1.52, 1.25, 1.02 | 3.50 | 55 ms |
| Sovereign GT (`sovereign`) | Aston Martin Vantage GT3 (2024) | 1265 kg | 51 / 49 | 7000 rpm | 535 hp / 6250 rpm | 655 N·m / 4000 rpm | 3.25, 2.30, 1.76, 1.42, 1.18, 0.99 | 3.20 | 60 ms |
| Mercedes-AMG GT3 (`amg`) | Mercedes-AMG GT3 Evo | 1350 kg | 53 / 47 | 7800 rpm | 550 hp / 7000 rpm | 648 N·m / 5800 rpm | 3.40, 2.38, 1.82, 1.47, 1.20, 1.00 | 3.30 | 60 ms |
| McLaren 720S GT3 (`mclaren`) | McLaren 720S GT3 Evo | 1250 kg | 42 / 58 | 7500 rpm | 600 hp / 7000 rpm | 705 N·m / 4000 rpm | 3.20, 2.30, 1.76, 1.42, 1.17, 1.00 | 3.10 | 55 ms |

Engine layout and drivetrain:

| Car | Engine | Turbo | Drivetrain | Wheelbase | Track | Tyres (wheel radius) | CoG height |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Aurelia | 5.2 NA V10 | — | RWD | 2.648 m | 1.68 m | 0.345 m | 0.35 m |
| Kestrel | 4.2 NA flat six | — | RWD | 2.507 m | 1.70 m | 0.345 m | 0.34 m |
| Hikari | 3.0 twin-turbo inline six | spool 3200, threshold 1500, lag 0.22 s | RWD | 2.857 m | 1.70 m | 0.345 m | 0.35 m |
| Vanguard | 5.4 NA V8 | — | RWD | 2.720 m | 1.70 m | 0.345 m | 0.35 m |
| Zephyr | 5.2 NA V10 | — | RWD | 2.650 m | 1.665 m | 0.340 m | 0.33 m |
| Sovereign | 4.0 twin-turbo V8 | spool 3000, threshold 1400, lag 0.24 s | RWD | 2.769 m | 1.70 m | 0.345 m | 0.34 m |
| AMG | 6.2 NA V8 | — | RWD | 2.628 m | 1.725 m | 0.345 m | 0.34 m |
| McLaren | 4.0 twin-turbo V8 | spool 2800, threshold 1400, lag 0.20 s | RWD | 2.670 m | 1.73 m | 0.340 m | 0.32 m |

## Aero and handling

Downforce grows with speed squared: `F = 0.5 · rho · ClA · v²`, split between the front and rear
axle application points (`clFrontA`, `clRearA`). Drag is `0.5 · rho · CdA · v²`.

| Car | CdA (m²) | ClA front | ClA rear | Front share | Downforce at 200 km/h | L/D |
| --- | --- | --- | --- | --- | --- | --- |
| Aurelia | 1.30 | 1.85 | 2.55 | 42 % | 847 kg | 3.38 |
| Kestrel | 1.28 | 1.80 | 2.45 | 42 % | 819 kg | 3.32 |
| Hikari | 1.42 | 1.95 | 2.85 | 41 % | 925 kg | 3.38 |
| Vanguard | 1.38 | 1.75 | 2.65 | 40 % | 847 kg | 3.19 |
| Zephyr | 1.26 | 1.90 | 2.40 | 44 % | 828 kg | 3.41 |
| Sovereign | 1.36 | 1.90 | 2.70 | 41 % | 886 kg | 3.38 |
| AMG | 1.45 | 2.00 | 2.90 | 41 % | 944 kg | 3.38 |
| McLaren | 1.30 | 1.90 | 2.65 | 42 % | 876 kg | 3.50 |

- **Tyres**: GT3 slick Pacejka-lite shape (`latB 10.5, latC 1.45, latE 0.96, longB 13.5,
  longC 1.45, longE 0.96`), base grip 1.53–1.57, load sensitivity 0.08 (2–5× less understeer
  from load transfer than the old road-car values).
- **Suspension**: race spring rates (105–150 kN/m), dampers 4.8–8 kN·s/m, bump stops
  900–950 kN/m, travel 0.08 m, rear-biased anti-roll bars on the front-engine cars to balance
  the roll stiffness distribution. The strut top is placed from the static sag so the car sits
  level at its CoG height (`strutTopY = restLength + radius − cogHeight − average static sag`).
- **Running gear**: CoG height 0.32–0.35 m, LSD locking 85–95 N·m·s/rad and 650 N·m max, brake
  torque total 10.8–11.5 kN·m with ABS, speed-sensitive steering lock 0.50–0.52 rad.
- **Understeer fix**: the ESC yaw-rate cap was a fixed 0.95 g, so the ESC braked the front wheels
  on every corner above 0.95 g and made the car wash out. The cap now uses the car's real tyre
  grip on the surface plus the downforce it makes at that speed, so the ESC only corrects real
  oversteer. Measured steady cornering (Aurelia): 1.35–1.44 g at 85 km/h, 1.66–1.82 g at
  140 km/h, ESC inactive, front/rear slip balanced (neutral, planted).
- **Wheel spin / ABS**: the wheel-spin solve restarts from rolling speed when a wheel is deep in
  the oscillating tail of the force curve, clamps out reverse rotation on a forward-moving car,
  and the ABS releases brake torque much harder past its slip threshold. This stops a locked
  front wheel from dragging a car to a stop after hard braking.
- **Turbo boost build**: the torque curve is the full-boost steady-state curve. A turbo car's
  torque starts at 55 % and rises toward 100 % with the throttle/rpm target using the lag time
  constant above (no anti-lag; boost must build after a lift or a gearshift). Natural-breathing
  cars keep a linear top end to the redline.

## Gaps filled from published figures (not in the spec file)

- **Mustang GT3 torque** (not found in the spec): estimated 610 N·m at 5000 rpm for a
  GT3-restricted 5.4 Coyote V8, sized to 550 hp at 7000 rpm. Weight 1300 kg, wheelbase 2.72 m
  and weight split 53/47 are published/typical GT3 values.
- **McLaren 720S torque** (~700 N·m "to verify"): used 705 N·m at 4000 rpm, redline 7500 rpm
  (inside the stated 7500–7800 range), 600 hp at 7000 rpm.
- **Weight splits** (not in the spec): published/typical GT3 distribution used — Huracán 43/57,
  911 GT3 R 40/60, M4 GT3 53/47, Mustang GT3 53/47, R8 LMS 43/57, Vantage GT3 51/49, AMG GT3
  53/47, 720S GT3 42/58.
- **Gear ratios, final drives and shift times** (spec gives "6-speed sequential" only): chosen
  ratios sized for 267–283 km/h at the redline in 6th and GT3 paddle-shift times 55–60 ms.
- **Downforce and drag** (spec gives ranges): set per car inside L/D 3.2–3.5 and
  820–945 kg downforce at 200 km/h.
- **Torque values at intermediate rpm**, spring/damper/ARB rates, CoG heights and tyre radii
  (680/705 mm tyres) are modelled from GT3 race-car ranges.
- **Mass** uses the FIA BoP minimum weights from the Macau 2026 sheet (AMG 1350 kg BoP minimum,
  not the 1285 kg homologation figure; Mustang 1300 kg estimated).

## Changes to shared systems

- `src/vehicles/Drivetrain.ts`: turbo boost state (above).
- `src/vehicles/Car.ts`: ESC grip/downforce-aware yaw cap, robust wheel-spin solve, stronger ABS
  release.
- `src/fx/Effects.ts`: tyre smoke and skid marks only above ~12° slip angle / 24 % slip ratio
  (was ~4.8° / 21 %); no smoke or marks in a normal corner.
- `src/systems/Audio.ts`: added a road/tyre noise layer that rises with speed (next to the
  existing wind layer). Engine voices in `src/systems/EngineAudio.ts` are untouched.
- `src/game/DriveSession.ts`: cockpit and hood cameras get a small speed-based field-of-view
  increase when dynamic FOV is on (the chase camera already had it).
- `src/systems/RaceSession.ts`: cars are not treated as "stopped hazards" during the 1.6 s launch
  phase after the lights go out, so the grid launches together.
- Speedometer, digital cluster and analogue needles read `car.speedAbs * 3.6` directly (true
  speed, no smoothing or lag).
- Motion blur stays optional behind High/Ultra presets and the motion-blur setting.

## Verification

Headless harness (`src/dev/raceTests.ts`, Chromium + SwiftShader, dev server on 3111), solo
Coast, Expert, 2 laps, seed 777, identical driver model:

| Car | Before best (s) | After best (s) | After avg (s) | After top (km/h) | Resets / off-track |
| --- | --- | --- | --- | --- | --- |
| Aurelia | not recorded in baseline run | 50.517 | 50.567 | 207 | 0 / 0 |
| Kestrel | not recorded in baseline run | 50.592 | 50.596 | 205 | 0 / 0 |
| Hikari | 54.550 | 50.600 | 50.679 | 206 | 0 / 0 |
| Vanguard | 54.242 | 50.708 | 50.813 | 205 | 0 / 0 |
| Zephyr | 53.158 | 50.542 | 50.550 | 206 | 0 / 0 |
| Sovereign | 55.017 | 50.667 | 50.738 | 205 | 0 / 0 |
| AMG | 52.042 | 50.667 | 50.721 | 204 | 0 / 0 |
| McLaren | 51.808 | 50.458 | 50.467 | 207 | 0 / 0 |

After spread: **0.250 s** (was 3.209 s across the six cars recorded before). Forest solo
(Aurelia 43.600, AMG 43.475, McLaren 43.600, 1 lap, 0 resets, 0 off-track). Coast 2-lap race
(Sovereign player, Normal): winner R. VEGA (Aurelia), 6 finishers, 0 DNF, 0 resets, spread
4.33 s; seed sweep 1 / 777 / 4242 gives spreads 9.4 / 3.3 / 4.1 s with 0 DNF and 0 resets.
Lap times do not depend on the graphics preset: the physics step is fixed at 120 Hz and has no
rendering input.
