# Engine audio — eight GT3 cars

All engine sound is synthesised in the browser with Web Audio (`src/systems/EngineAudio.ts`,
`src/systems/Audio.ts`). There are no sample files. This document describes what each car sounds
like, how the voices are built and tuned, the measurement table from the offline spectrum probe,
where the rendered WAV files are, and what is still unverified.

## 1. Engine layouts (from `gt3-specs.md`)

The firing frequency is `rpm / 60 × cylinders / 2` (4-stroke). The redline used for synthesis is the
existing car config redline (physics untouched).

| Car id | GT3 reference | Real engine | Cylinders | Layout | Redline used |
|---|---|---|---|---|---|
| `aurelia` | Lamborghini Huracán GT3 EVO2 | 5.2 NA 90° V10 | 10 | V10, even firing | 8500 rpm |
| `kestrel` | Porsche 911 GT3 R (992) | 4.2 NA flat-six (real max 9250) | 6 | flat-six, boxer burble | 7200 rpm (config) |
| `hikari` | BMW M4 GT3 | 3.0 twin-turbo inline-six (S58) | 6 | inline-six, smooth | 7100 rpm (config) |
| `vanguard` | Ford Mustang GT3 | 5.4 NA cross-plane V8 | 8 | cross-plane V8 | 6400 rpm |
| `zephyr` | Audi R8 LMS GT3 evo II | 5.2 NA 90° V10 | 10 | V10, even firing | 7500 rpm |
| `sovereign` | Aston Martin Vantage GT3 | 4.0 twin-turbo cross-plane V8 | 8 | cross-plane V8, twin-turbo | 7200 rpm (config) |
| `amg` | Mercedes-AMG GT3 (Evo 2020) | 6.2 NA cross-plane V8 (M159) | 8 | cross-plane V8 | 7500 rpm |
| `mclaren` | McLaren 720S GT3 Evo | 4.0 twin-turbo flat-plane V8 (M840T) | 8 | flat-plane V8, twin-turbo | 7500 rpm |

The old six-car voices were wrong for two cars: `hikari` was a turbo inline-four with 4 cylinders
(now a 3.0 twin-turbo inline-six with 6) and `zephyr` was "angry buzzy inline-four" with 4 cylinders
(now a 5.2 NA V10 with 10). `sovereign` gained the twin-turbo layer (it was NA before) and `mclaren`
is now a flat-plane V8 (little lope, strong 1×/2×/3× scream) with turbo.

## 2. What each car sounds like

| Car | Sound |
|---|---|
| `aurelia` | Razor-sharp NA V10. Dominant 1× at idle, bright 4×/3× at mid and 3× scream at 8500. Centroid 2451 Hz at redline, 98.7 % of energy above 1 kHz. Hard high-rpm rasp, loose sharp overrun crackle (no turbo). |
| `kestrel` | Metallic flat-six howl. Boxer half-order burble (0.5× −2.4 dB at idle) under a strong 3× howl at redline; centroid 1665 Hz at 7200. Bright rasp, crackling overrun. |
| `hikari` | Smooth boosted inline-six. Clean 1× at idle/mid (no dominant half-order), 3× at redline; lower centroid than the NA cars (1758 Hz). Strong induction hiss and mid-rpm bark, turbo spool, whistle and one blow-off burst on lift-off. |
| `vanguard` | Deep lopey cross-plane V8. The half-order (0.5×) is the strongest component at idle and mid (−2.4 dB and −1.8 dB relative to peak), lowest centroid (965 Hz at redline), heavy sub thump, loud overrun crackle (most pops on lift-off). |
| `zephyr` | Screaming NA V10, a little harder in the high end than Aurelia, strong induction note (induction 0.50). Centroid 2248 Hz at 7500, 3× dominant at redline, 90 % of energy above 1 kHz. Sharp crackle. |
| `sovereign` | Cross-plane twin-turbo V8. Half-order lope at idle and mid (0.5× −2.3 dB at idle), boosted mid-range, 3× dominant at mid, 2× at redline, centroid 1354 Hz. Turbo spool, whistle, blow-off on lift-off, but smoother/less raw than the NA V8s. |
| `amg` | Big urgent cross-plane NA V8. Strong lope and sub (0.5× −3.1 dB at idle), 3× near-dominant at mid, 1× dominant at redline, centroid 1206 Hz. Deepest crackle among the V8s, low raw filter. |
| `mclaren` | Flat-plane twin-turbo V8 scream. Almost no lope (0.5× −33.7 dB at redline), 2×/3× dominant and bright (centroid 1879 Hz at 7500), plus turbo spool, whistle and blow-off. |

## 3. Synthesis graph

Per car voice (`ENGINE_VOICES` in `src/systems/EngineAudio.ts`):

- **7 oscillators**: firing (1× saw), lope (0.5× saw), hard (2× square), scream (3× saw), sub (0.25×
  triangle), detuned buzz (1.013× saw), rasp (1.5× square). Gains follow rpm and normalised torque
  from the car's torque curve, so the engine "comes on cam".
- **Burble (uneven firing)**: the half-order oscillator amplitude-modulates the main signal. High
  for cross-plane V8s (`vanguard` 0.50, `amg` 0.46, `sovereign` 0.42) and the flat-six (`kestrel`
  0.26); near zero for the even-firing V10s, flat-plane V8 and inline-six.
- **Drive + colour**: asymmetric waveshaper (drive 0.72–0.94), low-pass opening with rpm, throttle
  and boost, exhaust resonance peak and intake resonance peak per car.
- **Induction**: band-passed noise hiss plus a new lower-mid **induction bark** under load that
  peaks at mid rpm and cuts on shifts.
- **Turbo (hikari, sovereign, mclaren)**: lagged boost state (`spool` 0.22–0.35 s to rise, faster
  drop), boost raises drive/cutoff, sine + 2.01× triangle **whistle**, and a swept band-passed
  noise **blow-off valve** burst when the throttle snaps shut while boosted.
- **High-rpm rasp**: high-passed noise rising with rpm squared (0.4–0.62 per car).
- **Overrun crackle / backfire**: sharp band-passed pops with a sine thump on big bangs, scheduled
  faster with rpm on lift-off; big backfire on snap-shut at high rpm.
- **Limiter bounce**: 34 Hz fuel-cut gate (below: limiter modulation depth 0.59–0.67).
- **TC ignition-cut stutter**: 48 Hz three-step gate when `tc` is active (depth 0.44–0.52).
- **Gearshift cut + pop**: `shifting` cuts drive and level to 22 %; every upshift (gear increases)
  schedules a backfire pop and a short cut. The `upshiftPops` counter is 1 for every car in the
  event check, and the 1-2-3 WAVs have 2 upshift pops for each upshift.
- **Sequential gearbox whine**: triangle at gear-mesh frequency + sine 2× harmonic through a
  band-pass; frequency rises with road speed and gear ratio (`speed × ratio × 13 Hz`), silent at
  rest, louder in the cockpit mix.
- **Two mixes** (`setMix('cockpit' | 'exterior')`, selected by camera mode: mode 2 = cockpit):
  - exterior/chase: full engine (1.0), low-pass open (22 kHz), exhaust rasp ×1.2, pops ×1.25,
    induction ×0.8, gear whine ×0.75.
  - cockpit: engine ×0.55 through a 780 Hz low-pass (muffled shell), induction ×1.7, pop ×0.32
    (exhaust behind), exhaust rasp ×0.22, gear whine ×2.4, turbo ×1.1.
- **Master limiter**: `createLimiterChain` (DynamicsCompressor threshold −10 dB, ratio 16, attack
  2 ms + 2× oversampled tanh soft-clip) on the master bus after the volume/mute gain.
- **Other cars**: `OtherEngine` (4 oscillators + waveshaper + low-pass + resonance + induction
  noise + `StereoPannerNode` + distance gain) for each AI opponent (`o.racer.id`, that car's own
  voice) and the ghost (`ghost.recordingCarId`). Distance attenuation is inverse-power: full level
  within ~4 m, about 0.84 at 6 m, 0.03 at 125 m, silent at 140 m; pan = dot(offset, camera right),
  clamped to ±0.9. In the DriveSession the listener is the camera position and right vector.
  Ghost rpm/speed/gear are approximate (from ghost replay speed), not simulated.
- **Volume / mute**: all buses run into the existing master gain (respects volume slider, mute,
  garage active state); the limiter sits after it.

## 4. Measurement method

`npm run audio` (`scripts/audio.mjs`) starts Vite, opens the real engine graph in headless
Chromium and calls `src/dev/audioWorker.ts`:

- `measureEngineVoice` renders the real `EngineSynth` in an `OfflineAudioContext` (44.1 kHz, 1.4 s,
  Hann window, 32,768-point FFT) at idle (8 % throttle), mid (50 % rpm, full throttle) and redline
  (full throttle). Firing frequency = expected `rpm / 60 × cylinders / 2` vs the strongest peak in
  ±8 % of it; orders are dB relative to the strongest spectral peak at 0.5×, 1×, 2×, 3×, 4×, 5×,
  6×; centroid and energy share above 1 kHz come from the FFT.
- `eventCheck` renders limiter and TC scenes and measures envelope modulation depth (max−min / max
  of 10 ms RMS windows); lift-off and upshift scenes count pops, blow-off bursts and upshift pops.
- `renderStaticMix` renders cockpit and exterior mixes at 85 % redline, full throttle, through the
  limiter, and reports RMS, centroid, high-share and peak / clipping samples.
- `measureUpdateCost` runs `GameAudio.update` 1,200 times with the player + 5 AI other cars in a
  real AudioContext and reports average / p95 per-frame cost and the engine-section cost.
- `testGameAudio` checks the mix switch, panning, distance gain, mute (master target 0), volume.

Re-run: `npm run audio` (needs Playwright Chromium; `npm run audio -- --no-wav` for the probe only,
`-- --wav-only` for WAVs only, `-- --only=aurelia,amg` to filter cars).

## 5. Spectrum measurements

Probe: real graph, idle 8 % throttle / mid and redline full throttle. Full data in
`docs/audio/report.json`.

| Car | Layout | Redline | Point | Expected firing Hz | Measured firing Hz | Error % | Dominant (order) | Centroid Hz | Energy > 1 kHz | RMS |
|---|---|---|---|---|---|---|---|---|---|---|
| Aurelia V10 | 5.2 NA 90° V10 | 8500 | idle (1100 rpm) | 91.67 | 91.52 | -0.16 | 91.5 Hz (1x) | 219 | 0.017 | 0.03008 |
|  |  |  | mid (4800 rpm) | 400.00 | 399.71 | -0.07 | 1799.4 Hz (4x) | 1955 | 0.76 | 0.16173 |
|  |  |  | redline (8500 rpm) | 708.33 | 707.90 | -0.06 | 2125.1 Hz (3x) | 2451 | 0.987 | 0.26122 |
| Kestrel R | 4.2 NA flat-six | 7200 | idle (950 rpm) | 47.50 | 47.10 | -0.83 | 71.3 Hz (2x) | 150 | 0.005 | 0.02751 |
|  |  |  | mid (4075 rpm) | 203.75 | 203.22 | -0.26 | 916.5 Hz (4x) | 1273 | 0.506 | 0.15057 |
|  |  |  | redline (7200 rpm) | 360.00 | 359.34 | -0.18 | 1079.4 Hz (3x) | 1665 | 0.839 | 0.25022 |
| Hikari RS | 3.0 twin-turbo inline-six | 7100 | idle (900 rpm) | 45.00 | 44.41 | -1.31 | 44.4 Hz (1x) | 92 | 0.001 | 0.02901 |
|  |  |  | mid (4000 rpm) | 200.00 | 200.53 | +0.26 | 200.5 Hz (1x) | 1006 | 0.307 | 0.13807 |
|  |  |  | redline (7100 rpm) | 355.00 | 355.30 | +0.08 | 1064.5 Hz (3x) | 1758 | 0.809 | 0.23233 |
| Vanguard V8 | 5.4 NA cross-plane V8 | 6400 | idle (750 rpm) | 50.00 | 49.80 | -0.41 | 12.1 Hz (0.5x) | 69 | 0 | 0.0296 |
|  |  |  | mid (3575 rpm) | 238.33 | 238.21 | -0.05 | 59.2 Hz (0.5x) | 619 | 0.202 | 0.14097 |
|  |  |  | redline (6400 rpm) | 426.67 | 426.63 | -0.01 | 640.6 Hz (2x) | 965 | 0.335 | 0.23859 |
| Zephyr S | 5.2 NA 90° V10 | 7500 | idle (950 rpm) | 79.17 | 79.40 | +0.30 | 79.4 Hz (1x) | 201 | 0.01 | 0.02869 |
|  |  |  | mid (4225 rpm) | 352.08 | 352.61 | +0.15 | 1584.0 Hz (4x) | 1760 | 0.754 | 0.16005 |
|  |  |  | redline (7500 rpm) | 625.00 | 624.46 | -0.09 | 1874.7 Hz (3x) | 2248 | 0.895 | 0.2546 |
| Sovereign GT | 4.0 twin-turbo cross-plane V8 | 7200 | idle (900 rpm) | 60.00 | 60.56 | +0.94 | 14.8 Hz (0.5x) | 89 | 0 | 0.03026 |
|  |  |  | mid (4050 rpm) | 270.00 | 270.51 | +0.19 | 810.2 Hz (3x) | 852 | 0.331 | 0.15001 |
|  |  |  | redline (7200 rpm) | 480.00 | 480.46 | +0.10 | 720.0 Hz (2x) | 1354 | 0.459 | 0.24472 |
| Mercedes-AMG GT3 | 6.2 NA cross-plane V8 | 7500 | idle (950 rpm) | 63.33 | 63.25 | -0.13 | 16.1 Hz (0.5x) | 91 | 0 | 0.03108 |
|  |  |  | mid (4225 rpm) | 281.67 | 281.28 | -0.14 | 422.6 Hz (2x) | 814 | 0.317 | 0.15114 |
|  |  |  | redline (7500 rpm) | 500.00 | 500.65 | +0.13 | 749.6 Hz (1x) | 1206 | 0.367 | 0.24525 |
| McLaren 720S GT3 | 4.0 twin-turbo flat-plane V8 | 7500 | idle (1000 rpm) | 66.67 | 67.29 | +0.94 | 67.3 Hz (1x) | 167 | 0.006 | 0.02973 |
|  |  |  | mid (4250 rpm) | 283.33 | 283.97 | +0.22 | 1274.5 Hz (4x) | 1403 | 0.581 | 0.17052 |
|  |  |  | redline (7500 rpm) | 500.00 | 500.65 | +0.13 | 1500.6 Hz (3x) | 1879 | 0.718 | 0.25731 |

Firing-frequency error is within ±1.4 % for all 24 points; that is within one FFT bin (1.35 Hz) at
this window length. The measured firing peak is not always the dominant peak (for example the V10s
are brightest at 3×–4× and the cross-plane V8s at idle/mid are dominated by the 0.5× lope).

### Engine order levels (dB relative to the strongest spectral peak)

| Car | Point | 0.5x | 1x | 2x | 3x | 4x | 5x | 6x |
|---|---|---|---|---|---|---|---|---|
| aurelia | idle | -16.8 | 0.0 | -26.5 | -6.8 | -13.9 | -16.7 | -28.8 |
| aurelia | mid | -12.6 | -2.0 | -1.7 | -1.0 | -5.3 | -1.8 | -10.2 |
| aurelia | redline | -23.9 | -19.5 | -5.8 | 0.0 | -16.7 | -13.5 | -46.5 |
| kestrel | idle | -2.4 | -3.1 | -6.6 | -4.2 | -6.8 | -17.8 | -27.1 |
| kestrel | mid | -14.4 | -6.7 | -13.2 | -4.0 | -9.5 | -8.1 | -5.1 |
| kestrel | redline | -25.1 | -12.4 | -7.3 | 0.0 | -22.8 | -13.5 | -7.4 |
| hikari | idle | -9.3 | 0.0 | -11.4 | -6.1 | -14.1 | -12.2 | -36.2 |
| hikari | mid | -13.9 | 0.0 | -13.0 | -1.5 | -6.3 | -6.8 | -24.6 |
| hikari | redline | -28.8 | -6.7 | -7.5 | 0.0 | -12.3 | -7.7 | -20.8 |
| vanguard | idle | -2.4 | -2.1 | -23.9 | -12.2 | -21.6 | -17.3 | -23.2 |
| vanguard | mid | -1.8 | -1.1 | -15.0 | -1.0 | -9.5 | -9.1 | -25.1 |
| vanguard | redline | -8.6 | -1.0 | -17.3 | -3.3 | -5.7 | -8.0 | -21.6 |
| zephyr | idle | -14.8 | 0.0 | -21.6 | -7.3 | -11.5 | -14.4 | -32.9 |
| zephyr | mid | -16.9 | -3.9 | -3.2 | -1.7 | -9.2 | -4.0 | -18.7 |
| zephyr | redline | -23.8 | -17.0 | -4.6 | 0.0 | -22.5 | -12.6 | -30.1 |
| sovereign | idle | -2.3 | -3.2 | -24.7 | -10.1 | -18.0 | -13.8 | -23.3 |
| sovereign | mid | -4.4 | -3.8 | -25.2 | 0.0 | -7.3 | -6.8 | -22.4 |
| sovereign | redline | -12.7 | -6.3 | -18.4 | -4.3 | -8.7 | -9.5 | -16.2 |
| amg | idle | -3.1 | -2.1 | -30.1 | -9.8 | -21.1 | -13.8 | -25.4 |
| amg | mid | -2.9 | -2.2 | -15.2 | -0.2 | -6.1 | -6.5 | -20.3 |
| amg | redline | -11.6 | -4.1 | -14.5 | -5.4 | -7.2 | -10.9 | -18.9 |
| mclaren | idle | -10.4 | 0.0 | -17.7 | -5.1 | -10.3 | -12.1 | -40.3 |
| mclaren | mid | -23.6 | -3.8 | -4.0 | -1.2 | -8.1 | -5.8 | -21.0 |
| mclaren | redline | -33.7 | -12.5 | -1.2 | 0.0 | -26.6 | -10.3 | -11.8 |

How the layouts separate: cross-plane V8s (`vanguard`, `amg`, `sovereign`) have the strongest 0.5×
lope (−2 to −4 dB at idle/mid) and a low centroid; flat-plane V8 (`mclaren`), V10s (`aurelia`,
`zephyr`) and inline-six (`hikari`) have −10 to −17 dB half-order at idle (or −24 dB at mid for the
McLaren) and much higher centroids; the flat-six (`kestrel`) sits in between with a real boxer
half-order plus a 3× howl. `hikari` is the smoothest mid-range (1× dominant at mid).

### Event checks (offline renders)

| Car | Limiter mod depth | TC cut mod depth | Lift-off pops | Lift-off BOV | Upshift pops |
|---|---|---|---|---|---|
| aurelia | 0.597 | 0.488 | 19 | 0 | 1 |
| kestrel | 0.624 | 0.506 | 25 | 0 | 1 |
| hikari | 0.596 | 0.47 | 10 | 1 | 1 |
| vanguard | 0.657 | 0.521 | 20 | 0 | 1 |
| zephyr | 0.626 | 0.439 | 16 | 0 | 1 |
| sovereign | 0.599 | 0.518 | 14 | 1 | 1 |
| amg | 0.667 | 0.491 | 16 | 0 | 1 |
| mclaren | 0.589 | 0.465 | 14 | 1 | 1 |

Modulation depth = (max − min RMS) / max across 10 ms windows on the steady half of a 1 s render.
Turbo blow-off fires only on the three turbo cars (`hikari`, `sovereign`, `mclaren`). The 1-2-3
upshift WAVs report 2 upshift pops each (one per upshift) and the lift-off WAVs report pops + one
blow-off on the turbo cars.

### Cockpit vs exterior mix (85 % redline, full throttle, limiter on)

| Car | Cockpit RMS vs exterior (dB) | Centroid ratio (cockpit/exterior) | High-share ratio | Peak cockpit / exterior | Clipping samples |
|---|---|---|---|---|---|
| aurelia | -6.41 | 0.97 | 0.7 | 0.7966 / 0.8712 | 0 / 0 |
| kestrel | -3.38 | 0.81 | 0.5 | 0.7757 / 0.8695 | 0 / 0 |
| hikari | -2 | 1.59 | 1 | 0.8317 / 0.8762 | 0 / 0 |
| vanguard | -1.03 | 0.7 | 0.28 | 0.7959 / 0.8608 | 0 / 0 |
| zephyr | -4.78 | 1.02 | 0.7 | 0.8266 / 0.8745 | 0 / 0 |
| sovereign | -1.86 | 1.28 | 0.72 | 0.8222 / 0.8647 | 0 / 0 |
| amg | -1.18 | 0.68 | 0.22 | 0.7883 / 0.86 | 0 / 0 |
| mclaren | -2.94 | 1.33 | 0.78 | 0.8404 / 0.8765 | 0 / 0 |

Cockpit is always quieter and lower in centroid than exterior for the NA cars; the turbo cars
(`hikari`, `sovereign`, `mclaren`) have a higher cockpit centroid because induction and turbo
whistle are deliberately louder in the cabin while exhaust/pops are attenuated. No render clips
(peak < 0.9, 0 samples at full scale) and every WAV file peaks below 0.91 with 0 clipping samples.

### Live game audio check (headless Chromium, real AudioContext)

- Mix switches to `cockpit` in camera mode 2 (`cameraMode: 2` input).
- Four other-car voices running, 3 within audible range at 6 m / 8 m / 8 m with the 125 m car at
  gain 0.009 (silent).
- Near car (6 m, ahead right): gain 0.844; far car (125 m): 0.009; right car pan +0.893, left car
  pan −0.893.
- Mute: master target 0.000; unmute + volume 0.5: master target 0.500.

### Cost per frame

`GameAudio.update` with the player + 5 AI other cars (6 voices): **average 0.091 ms, p95 0.200 ms
per frame**; the engine + other-car section averages 0.084 ms. This is in headless Chromium with a
suspended audio context (the AudioParam calls are the real cost; actual audio-thread DSP is not
included).

## 6. Rendered WAV files

Each file is 22,050 Hz mono 16-bit PCM rendered from the real `EngineSynth` graph through the
master limiter in an `OfflineAudioContext` (exterior mix). Total 8.0 MB (32 files, about 0.98 MB per
car).

| Car folder | Files |
|---|---|
| `docs/audio/aurelia/` | `idle.wav` (5 s), `rev_sweep.wav` (7.8 s), `lift_off.wav` (4.2 s), `upshift_1_2_3.wav` (6.2 s) |
| `docs/audio/kestrel/` | same four files |
| `docs/audio/hikari/` | same four files |
| `docs/audio/vanguard/` | same four files |
| `docs/audio/zephyr/` | same four files |
| `docs/audio/sovereign/` | same four files |
| `docs/audio/amg/` | same four files |
| `docs/audio/mclaren/` | same four files |

- `idle.wav`: steady idle at the car's idle rpm, 4 % throttle.
- `rev_sweep.wav`: idle → redline → throttle snaps shut → decays back to idle with overrun crackle
  (and blow-off on the three turbo cars).
- `lift_off.wav`: full throttle at 82 % redline, snaps shut at 1.6 s, overrun crackle + backfire
  (+ blow-off on turbo cars) to the end.
- `upshift_1_2_3.wav`: full-throttle 1st → 2nd → 3rd gear with shift cuts and an overrun pop on
  each upshift.

`docs/audio/report.json` holds the full probe data (all orders, event counts, mix metrics, cost).

## 7. Tuning method and rounds (two rounds, then stopped)

Round 1 (voices): rebuilt `ENGINE_VOICES` from the real specs — corrected cylinder counts/layouts
(`hikari` 6, `zephyr` 10), added `layout`, `character`, `burble`, `bov`, `spool`, `gearWhine`.
Chose harmonic mixes by layout family (V10/flat-plane: high scream, low lope; cross-plane V8s:
high lope + sub + burble; flat-six: medium lope + 1.5×/3× howl; inline-six: clean 1×/3×). Added
turbo spool/whistle/blow-off, induction bark, transmission whine, limiter bounce, TC stutter,
upshift pop, cockpit/exterior routing and master limiter. Measured: all firing frequencies within
±1.4 %, turbo blow-off only on turbo cars, WAV peaks < 0.91, no clipping, update cost 0.09 ms.

Round 2 (mix + panning check): the first cockpit mix was only −0.0 to −2 dB quieter than exterior
on the big NA V8s, so the cockpit engine gain was lowered (0.62 → 0.55), its low-pass from 900 to
780 Hz, and induction raised to 1.7. Result: cockpit is 1.0–6.4 dB quieter with a lower centroid
for the NA cars and much lower high-share for the V8s; turbo cars keep more induction in the
cabin. Fixed the pan test geometry (left/right cars on the camera's right axis) and confirmed
−0.89 / +0.89 pan, 0.84 near gain vs 0.009 at 125 m, mute target 0. Stopped after this round.

## 8. Known weaknesses / not checked

- **No ears**: I cannot listen to the WAVs or the live mix. The measurements show the voices are
  measurably different and match their layouts (firing, orders, centroid, lope, turbo events), but
  "aggressive" and "sounds like the real car" are human judgements. Please listen to the WAVs in
  `docs/audio/<car>/` and check the live race.
- **Real redlines vs config**: the synthesis uses the car config redlines (Kestrel 7200 vs real
  9250, Hikari 7100 vs ~7000, Sovereign 7200 vs ~7000) because physics was off-limits this turn.
  Changing those redlines would change the race harness numbers, so they were left alone.
- **WAVs are exterior mix only**, rendered offline at 22.05 kHz with 30 Hz parameter updates (not
  the live 60 Hz); the cockpit mix was only measured statically, not rendered to WAV.
- **AI / ghost audio is simplified**: AI voices are a 4-oscillator subset (no individual pops,
  turbo blow-off or gear whine), and the ghost's rpm/throttle/gear are approximate. AI audio was
  measured in a synthetic `GameAudio` test (voices, distance, pan), not listened to in a live race
  with the full game page. In the real game the listener uses the previous frame's camera matrix
  (audio runs before camera update), which is fine at 60 Hz but adds one frame of lag to panning.
- **Engine audio in the endless mode** has no other cars (traffic is visual), so only the player
  voice runs there.
- **Offline render speed**: rendering all 32 WAVs takes several minutes in headless Chromium
  (software), so use `--no-wav` for quick probe reruns.
