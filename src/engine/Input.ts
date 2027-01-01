/**
 * Keyboard + gamepad input with edge detection, analog axes, steering smoothing and rumble.
 *
 * Call `poll(dt)` once per fixed step (before reading the values) and `endFrame()` once per
 * rendered frame. Keyboard and gamepad inputs are combined (whichever gives the larger value).
 *
 * Gamepad mapping (standard layout: Xbox / PlayStation / most generic pads):
 *   left stick       steer (dead zone + sensitivity from the settings)
 *   RT / LT          throttle / brake (analog triggers)
 *   A or X           handbrake
 *   RB / LB          shift up / down
 *   Y                camera
 *   Back / Select    gearbox auto / manual
 *   Start            pause
 *   D-pad / A / B    menus
 */

export type InputDevice = 'keyboard' | 'gamepad';

export type SteerProfile = 'auto' | 'keyboard' | 'gamepad';

/** Keyboard steering ramp rates (full lock units per second, before keyboardSensitivity). */
export const KEYBOARD_RAMP = { in: 3.1, out: 5.0 };
/** Gamepad steering curve: 18 % linear + 82 % cubic. Full lock only at the edge of travel. */
export const GAMEPAD_CURVE = { linear: 0.18, cubic: 0.82 };
/** Keyboard high-speed lock limit: full lock below 12 m/s, down to 60 % at 57 m/s (205 km/h). */
export const KEYBOARD_LOCK = { startSpeed: 12, endSpeed: 57, minLock: 0.6 };

export interface InputConfig {
  /** Steering profile: auto (by active device) or fixed keyboard / gamepad */
  steerProfile: SteerProfile;
  /** Gamepad stick dead zone (0..0.4) */
  steerDeadZone: number;
  /** Gamepad stick sensitivity (0.5..1.5) */
  steerSensitivity: number;
  /** Keyboard ramp speed multiplier (0.5..1.5) */
  keyboardSensitivity: number;
  /** Keyboard steering ramps in and out instead of snapping (default true) */
  keyboardSmoothing: boolean;
  /** Rumble strength (0..1) */
  vibration: number;
}

export const DEFAULT_INPUT_CONFIG: InputConfig = {
  steerProfile: 'auto',
  steerDeadZone: 0.08,
  steerSensitivity: 1,
  keyboardSensitivity: 1,
  keyboardSmoothing: true,
  vibration: 0.7,
};

/** Pseudo key codes for gamepad buttons (used with consumePress / isDown) */
export const PAD = {
  A: 'PadA',
  B: 'PadB',
  X: 'PadX',
  Y: 'PadY',
  LB: 'PadLB',
  RB: 'PadRB',
  BACK: 'PadBack',
  START: 'PadStart',
  UP: 'PadUp',
  DOWN: 'PadDown',
  LEFT: 'PadLeft',
  RIGHT: 'PadRight',
} as const;

const PAD_BUTTON_CODES: Array<[number, string]> = [
  [0, PAD.A],
  [1, PAD.B],
  [2, PAD.X],
  [3, PAD.Y],
  [4, PAD.LB],
  [5, PAD.RB],
  [8, PAD.BACK],
  [9, PAD.START],
  [12, PAD.UP],
  [13, PAD.DOWN],
  [14, PAD.LEFT],
  [15, PAD.RIGHT],
];

const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);

function deadZone(v: number, dz: number): number {
  const a = Math.abs(v);
  if (a <= dz) return 0;
  return Math.sign(v) * Math.min(1, (a - dz) / Math.max(0.05, 1 - dz));
}

interface RumbleState {
  strong: number;
  weak: number;
  pulseS: number;
  pulseW: number;
  pulseUntil: number;
  lastSentAt: number;
  lastSentS: number;
  lastSentW: number;
  calls: number;
  supported: boolean;
}

export class Input {
  device: InputDevice = 'keyboard';
  /** Steering profile actually used on the last poll ('keyboard' or 'gamepad') */
  activeProfile: 'keyboard' | 'gamepad' = 'keyboard';
  padConnected = false;
  padId = '';
  padMapping = '';
  config: InputConfig = { ...DEFAULT_INPUT_CONFIG };

  private down = new Set<string>();
  private pressed = new Set<string>();
  private padDown = new Map<string, boolean>();
  private steerValue = 0;
  private throttleValue = 0;
  private brakeValue = 0;
  private handbrakeValue = false;
  private padSteerRaw = 0;
  private padThrottleRaw = 0;
  private padBrakeRaw = 0;
  private padHandbrake = false;
  private lastNow = 0;
  private readonly rumble: RumbleState = {
    strong: 0,
    weak: 0,
    pulseS: 0,
    pulseW: 0,
    pulseUntil: 0,
    lastSentAt: 0,
    lastSentS: 0,
    lastSentW: 0,
    calls: 0,
    supported: false,
  };
  private padProbed = false;
  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly onKeyUp: (e: KeyboardEvent) => void;
  private readonly onBlur: () => void;
  private readonly onPadConnect: () => void;

  constructor(private readonly target: Window = window) {
    this.onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      this.down.add(e.code);
      this.pressed.add(e.code);
      this.device = 'keyboard';
      // Stop the page from scrolling on arrows / space.
      if (
        e.code === 'ArrowUp' ||
        e.code === 'ArrowDown' ||
        e.code === 'ArrowLeft' ||
        e.code === 'ArrowRight' ||
        e.code === 'Space'
      ) {
        e.preventDefault();
      }
    };
    this.onKeyUp = (e: KeyboardEvent) => {
      this.down.delete(e.code);
    };
    this.onBlur = () => {
      this.down.clear();
    };
    this.onPadConnect = () => {
      this.padProbed = false;
    };
    target.addEventListener('keydown', this.onKeyDown);
    target.addEventListener('keyup', this.onKeyUp);
    target.addEventListener('blur', this.onBlur);
    target.addEventListener('gamepadconnected', this.onPadConnect);
    target.addEventListener('gamepaddisconnected', this.onPadConnect);
  }

  /** Settings from the store (dead zone, sensitivity, keyboard smoothing, vibration). */
  setConfig(partial: Partial<InputConfig>): void {
    const c = this.config;
    if (partial.steerProfile === 'auto' || partial.steerProfile === 'keyboard' || partial.steerProfile === 'gamepad') {
      c.steerProfile = partial.steerProfile;
    }
    if (typeof partial.steerDeadZone === 'number' && isFinite(partial.steerDeadZone)) {
      c.steerDeadZone = clamp(partial.steerDeadZone, 0, 0.4);
    }
    if (typeof partial.steerSensitivity === 'number' && isFinite(partial.steerSensitivity)) {
      c.steerSensitivity = clamp(partial.steerSensitivity, 0.5, 1.5);
    }
    if (typeof partial.keyboardSensitivity === 'number' && isFinite(partial.keyboardSensitivity)) {
      c.keyboardSensitivity = clamp(partial.keyboardSensitivity, 0.5, 1.5);
    }
    if (typeof partial.keyboardSmoothing === 'boolean') c.keyboardSmoothing = partial.keyboardSmoothing;
    if (typeof partial.vibration === 'number' && isFinite(partial.vibration)) {
      c.vibration = clamp(partial.vibration, 0, 1);
    }
  }

  private findPad(): Gamepad | null {
    const nav = navigator as Navigator & { getGamepads?: () => ArrayLike<Gamepad | null> };
    if (!nav.getGamepads) return null;
    let pads: ArrayLike<Gamepad | null>;
    try {
      pads = nav.getGamepads();
    } catch {
      return null;
    }
    let fallback: Gamepad | null = null;
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      if (!p || !p.connected) continue;
      if (p.mapping === 'standard') return p;
      if (!fallback) fallback = p;
    }
    return fallback;
  }

  /** Read the pad and update the analog values and steering smoothing. Call once per fixed step. */
  poll(dt: number): void {
    this.lastNow = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const pad = this.findPad();
    const wasConnected = this.padConnected;
    this.padConnected = !!pad;
    this.padId = pad?.id ?? '';
    this.padMapping = pad?.mapping ?? '';
    if (pad && !wasConnected) {
      this.padProbed = false;
      // A controller that just connected becomes the active device (hints switch)
      this.device = 'gamepad';
    }

    // ---- Gamepad ----
    this.padSteerRaw = 0;
    this.padThrottleRaw = 0;
    this.padBrakeRaw = 0;
    this.padHandbrake = false;
    let anyPadActivity = false;
    if (pad) {
      const axes = pad.axes;
      const buttons = pad.buttons;
      const bv = (i: number): number => (buttons[i] ? buttons[i].value ?? (buttons[i].pressed ? 1 : 0) : 0);
      const bp = (i: number): boolean => !!(buttons[i] && (buttons[i].pressed || (buttons[i].value ?? 0) > 0.5));
      // Left stick steer with dead zone then sensitivity (curve)
      const rawSteer = axes.length > 0 ? axes[0] : 0;
      const dz = this.config.steerDeadZone;
      let st = deadZone(rawSteer, dz);
      const sens = this.config.steerSensitivity;
      // Sensitivity scales the steering travel: >1 reaches full lock earlier, <1 later
      st = clamp(st * sens, -1, 1);
      this.padSteerRaw = st;

      // Triggers: standard pads expose RT / LT as buttons 7 / 6; some pads put them on axes
      let rt = bv(7);
      let lt = bv(6);
      if (rt < 0.01 && axes.length > 5 && axes[5] !== undefined) rt = clamp((1 - axes[5]) / 2, 0, 1);
      if (lt < 0.01 && axes.length > 4 && axes[2] !== undefined) lt = clamp((axes[2] + 1) / 2, 0, 1);
      const trigDz = 0.05;
      this.padThrottleRaw = clamp((rt - trigDz) / (1 - trigDz), 0, 1);
      this.padBrakeRaw = clamp((lt - trigDz) / (1 - trigDz), 0, 1);
      this.padHandbrake = bp(0) || bp(2);

      // D-pad and left stick as menu directions (edge detected)
      const digit = (i: number): boolean => bp(i);
      const stickX = axes.length > 0 ? axes[0] : 0;
      const stickY = axes.length > 1 ? axes[1] : 0;
      const dirs: Array<[string, boolean]> = [
        [PAD.UP, digit(12) || stickY < -0.6],
        [PAD.DOWN, digit(13) || stickY > 0.6],
        [PAD.LEFT, digit(14) || stickX < -0.6],
        [PAD.RIGHT, digit(15) || stickX > 0.6],
      ];
      for (const [code, down] of dirs) {
        const prev = this.padDown.get(code) ?? false;
        if (down && !prev) this.pressed.add(code);
        this.padDown.set(code, down);
      }
      for (const [idx, code] of PAD_BUTTON_CODES) {
        if (idx >= 12 && idx <= 15) continue; // d-pad handled above
        const down = bp(idx);
        const prev = this.padDown.get(code) ?? false;
        if (down && !prev) this.pressed.add(code);
        this.padDown.set(code, down);
      }
      if (
        Math.abs(st) > 0.25 ||
        this.padThrottleRaw > 0.12 ||
        this.padBrakeRaw > 0.12 ||
        this.padHandbrake ||
        PAD_BUTTON_CODES.some(([idx]) => bp(idx))
      ) {
        anyPadActivity = true;
      }
      if (anyPadActivity) this.device = 'gamepad';
    }

    // ---- Keyboard ----
    const left = this.isDown('KeyA') || this.isDown('ArrowLeft') ? 1 : 0;
    const right = this.isDown('KeyD') || this.isDown('ArrowRight') ? 1 : 0;
    const kbSteer = right - left;
    const kbThrottle = this.isDown('KeyW') || this.isDown('ArrowUp') ? 1 : 0;
    const kbBrake = this.isDown('KeyS') || this.isDown('ArrowDown') ? 1 : 0;
    const kbHand = this.isDown('Space');

    // Combined raw values (whichever input asks for more)
    this.throttleValue = Math.max(kbThrottle, this.padThrottleRaw);
    this.brakeValue = Math.max(kbBrake, this.padBrakeRaw);
    this.handbrakeValue = kbHand || this.padHandbrake;

    // ---- Steering profiles ----
    // auto: keyboard while keys are used, gamepad as soon as the pad is used / connected active.
    let profile: 'keyboard' | 'gamepad';
    if (this.config.steerProfile === 'auto') {
      profile = this.padConnected && Math.abs(this.padSteerRaw) > 0.001 ? 'gamepad' : kbSteer !== 0 ? 'keyboard' : this.device === 'gamepad' && this.padConnected ? 'gamepad' : 'keyboard';
    } else {
      profile = this.config.steerProfile;
    }
    if (profile === 'gamepad' && !this.padConnected) profile = 'keyboard';
    this.activeProfile = profile;

    const cur = this.steerValue;
    if (profile === 'gamepad') {
      // Direct, raw stick: dead zone -> gentle curve (18 % linear + 82 % cubic) -> sensitivity travel.
      // No smoothing, so small stick movements give small, immediate steering and full lock sits at
      // the edge of stick travel.
      const a = this.padSteerRaw;
      const mag = Math.abs(a);
      const shaped = GAMEPAD_CURVE.linear * mag + GAMEPAD_CURVE.cubic * mag * mag * mag;
      this.steerValue = Math.sign(a) * shaped;
    } else if (!this.config.keyboardSmoothing) {
      // Keyboard smoothing off: steering snaps to the key state.
      this.steerValue = kbSteer;
    } else {
      // Keyboard: progressive ramp. Holding a key builds lock over ~0.32 s, releasing returns to
      // centre in ~0.20 s; keyboardSensitivity scales both ramp rates.
      const target = kbSteer;
      const towardZero = target === 0 || Math.sign(target) !== Math.sign(cur);
      const base = Math.abs(target) < Math.abs(cur) || towardZero ? KEYBOARD_RAMP.out : KEYBOARD_RAMP.in;
      const rate = base * this.config.keyboardSensitivity;
      const d = target - cur;
      const step = rate * dt;
      this.steerValue = Math.abs(d) <= step ? target : cur + Math.sign(d) * step;
    }
    this.steerValue = clamp(this.steerValue, -1, 1);

    // ---- Rumble ----
    if (pad) {
      const act = (pad as Gamepad & { vibrationActuator?: { playEffect?: (type: string, params: unknown) => Promise<unknown>; type?: string } }).vibrationActuator;
      if (!this.padProbed) {
        this.padProbed = true;
        this.rumble.supported = !!(act && typeof act.playEffect === 'function');
      }
      const now = this.lastNow;
      let s = this.rumble.strong;
      let w = this.rumble.weak;
      if (now < this.rumble.pulseUntil) {
        s = Math.max(s, this.rumble.pulseS);
        w = Math.max(w, this.rumble.pulseW);
      }
      const vis = this.config.vibration;
      s = clamp(s * vis, 0, 1);
      w = clamp(w * vis, 0, 1);
      if (act && typeof act.playEffect === 'function' && (s > 0.015 || w > 0.015)) {
        // Re-issue the effect before the previous one runs out (duration 140 ms, interval 90 ms)
        if (now - this.rumble.lastSentAt > 90 || Math.abs(s - this.rumble.lastSentS) > 0.25 || Math.abs(w - this.rumble.lastSentW) > 0.25) {
          this.rumble.lastSentAt = now;
          this.rumble.lastSentS = s;
          this.rumble.lastSentW = w;
          this.rumble.calls++;
          try {
            const res = act.playEffect('dual-rumble', {
              startDelay: 0,
              duration: 140,
              weakMagnitude: w,
              strongMagnitude: s,
            });
            if (res && typeof (res as Promise<unknown>).catch === 'function') {
              (res as Promise<unknown>).catch(() => {
                this.rumble.supported = false;
              });
            }
          } catch {
            this.rumble.supported = false;
          }
        }
      } else if (this.rumble.lastSentAt > 0 && now - this.rumble.lastSentAt > 500) {
        this.rumble.lastSentAt = 0;
      }
    }
  }

  isDown(code: string): boolean {
    return this.down.has(code);
  }

  /** Pad RB held (shift up). */
  isPadShiftUp(): boolean {
    return this.padDown.get(PAD.RB) ?? false;
  }

  /** Pad LB held (shift down). */
  isPadShiftDown(): boolean {
    return this.padDown.get(PAD.LB) ?? false;
  }

  /** Returns true once per press (keyboard key code or PAD.* pseudo code). */
  consumePress(code: string): boolean {
    if (this.pressed.has(code)) {
      this.pressed.delete(code);
      return true;
    }
    return false;
  }

  /** Drop all pending edge presses (e.g. when switching screens). */
  clearPresses(): void {
    this.pressed.clear();
  }

  /** Call at the end of each rendered frame. */
  endFrame(): void {
    this.pressed.clear();
  }

  /** Analog steering, -1 (left) .. +1 (right). Smoothed. */
  get steer(): number {
    return this.steerValue;
  }

  /** Throttle 0..1 (analog on pad triggers, 0/1 on keys). */
  get throttle(): number {
    return this.throttleValue;
  }

  /** Brake 0..1 (analog on pad triggers, 0/1 on keys). */
  get brake(): number {
    return this.brakeValue;
  }

  get handbrake(): boolean {
    return this.handbrakeValue;
  }

  // ---- Rumble API ----

  /** Continuous rumble levels 0..1 (tyre slip, kerbs, gravel). Call every step; 0 stops it. */
  setRumble(strong: number, weak: number): void {
    this.rumble.strong = clamp(strong, 0, 1);
    this.rumble.weak = clamp(weak, 0, 1);
  }

  /** Short rumble burst (impacts). */
  pulseRumble(strong: number, weak: number, ms = 180): void {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.rumble.pulseS = clamp(strong, 0, 1);
    this.rumble.pulseW = clamp(weak, 0, 1);
    this.rumble.pulseUntil = now + ms;
    // Send the pulse right away (do not wait for the next poll interval)
    this.rumble.lastSentAt = 0;
  }

  getRumbleState() {
    const r = this.rumble;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      connected: this.padConnected,
      supported: r.supported,
      continuous: { strong: r.strong, weak: r.weak },
      pulseActive: now < r.pulseUntil,
      lastSent: { strong: r.lastSentS, weak: r.lastSentW },
      calls: r.calls,
      vibrationSetting: this.config.vibration,
    };
  }

  /** Input state for tests and hints. */
  getState() {
    return {
      device: this.device,
      padConnected: this.padConnected,
      padId: this.padId,
      padMapping: this.padMapping,
      steer: this.steerValue,
      throttle: this.throttleValue,
      brake: this.brakeValue,
      handbrake: this.handbrakeValue,
      padThrottleRaw: this.padThrottleRaw,
      padBrakeRaw: this.padBrakeRaw,
      padSteerRaw: this.padSteerRaw,
      config: { ...this.config },
    };
  }

  dispose(): void {
    this.target.removeEventListener('keydown', this.onKeyDown);
    this.target.removeEventListener('keyup', this.onKeyUp);
    this.target.removeEventListener('blur', this.onBlur);
    this.target.removeEventListener('gamepadconnected', this.onPadConnect);
    this.target.removeEventListener('gamepaddisconnected', this.onPadConnect);
  }
}
