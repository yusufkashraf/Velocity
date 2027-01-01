/**
 * Full front-end: main menu, sub-screens (circuit, car, endless, settings, about), pause menu,
 * settings and device-aware key hints. One DOM tree per overlay; click + keyboard + gamepad
 * navigation share the same focus list.
 */
import { CIRCUITS } from '../tracks/circuits';
import { ENDLESS_MODES, formatScore, loadEndlessBest } from '../tracks/endlessModes';
import { CARS, getCarConfig } from '../vehicles/cars';
import { getCarSpecs } from '../garage/performance';
import { WEATHER_DEFS } from '../systems/Weather';
import { formatLapTime } from '../systems/LapTimer';
import { formatClock } from '../systems/TimeOfDay';
import { GRAPHICS_DEFS } from '../systems/Graphics';

export type MenuScreen = 'main' | 'circuit' | 'car' | 'endless' | 'settings' | 'about';

export interface MenuValues {
  carId: string;
  carName: string;
  circuitId: string;
  circuitName: string;
  bestLap: number | null;
  difficulty: string;
  qualifying: boolean;
  graphics: string;
  colourLook: string;
  motionBlur: boolean;
  weather: string;
  timeOfDay: number;
  timeCycle: boolean;
  audioVolume: number;
  audioMuted: boolean;
  steerProfile: string;
  steerDeadZone: number;
  steerSensitivity: number;
  keyboardSensitivity: number;
  keyboardSmoothing: boolean;
  vibration: number;
  cameraStiffness: number;
  cameraDistance: number;
  cameraShake: number;
  dynamicFov: boolean;
  cameraPull: boolean;
  minimap: boolean;
  hints: boolean;
  hudScale: number;
  highContrast: boolean;
  reduceMotion: boolean;
  mirrors: string;
  ambientLife: boolean;
  ghost: string;
  telemetry: boolean;
  resolutionScale: number;
  autoQuality: string;
  champRound: number;
  champRounds: number;
  champPoints: number;
  champDone: boolean;
  device: 'keyboard' | 'gamepad';
  padConnected: boolean;
  padId: string;
  sessionLine: string;
}

export interface MenuHandlers {
  action(action: string, value?: string): void;
  set(key: string, value: number | string | boolean): void;
}

type SettingValue = number | string | boolean;

interface ChipRow {
  type: 'chips';
  key: string;
  label: string;
  hint?: string;
  options: Array<{ value: string; label: string }>;
}
interface RangeRow {
  type: 'range';
  key: string;
  label: string;
  hint?: string;
  min: number;
  max: number;
  step: number;
}
interface ToggleRow {
  type: 'toggle';
  key: string;
  label: string;
  hint?: string;
}
interface InfoRow {
  type: 'info';
  key: string;
  label: string;
  text: string;
}
type Row = ChipRow | RangeRow | ToggleRow | InfoRow;
interface Group {
  title: string;
  rows: Row[];
}

const GFX_LABELS: Record<string, string> = { low: 'Low', medium: 'Medium', high: 'High', ultra: 'Ultra' };
const GFX_ORDER = ['low', 'medium', 'high', 'ultra'];

const SETTINGS_GROUPS: Group[] = [
  {
    title: 'GRAPHICS & WORLD',
    rows: [
      {
        type: 'chips',
        key: 'graphics',
        label: 'Graphics preset',
        hint: 'Shadows, resolution, particles and view distance',
        options: GFX_ORDER.map((id) => ({ value: id, label: GFX_LABELS[id] ?? id })),
      },
      {
        type: 'chips',
        key: 'colourLook',
        label: 'Colour look',
        hint: 'Film grade: auto by time of day and weather, or fixed (shader grading on Medium and up)',
        options: [
          { value: 'auto', label: 'Auto' },
          { value: 'neutral', label: 'Neutral' },
          { value: 'warm', label: 'Warm' },
          { value: 'cool', label: 'Cool' },
          { value: 'cinematic', label: 'Cinematic' },
        ],
      },
      {
        type: 'toggle',
        key: 'motionBlur',
        label: 'Motion blur',
        hint: 'Light camera speed blur; only on High and Ultra (off by default)',
      },
      {
        type: 'chips',
        key: 'weather',
        label: 'Weather',
        hint: 'Asphalt grip and visibility change with the weather',
        options: WEATHER_DEFS.map((w) => ({ value: w.id, label: w.label })),
      },
      {
        type: 'range',
        key: 'timeOfDay',
        label: 'Time of day',
        hint: 'Fixed clock, 0:00 – 24:00',
        min: 0,
        max: 23.75,
        step: 0.25,
      },
      { type: 'toggle', key: 'timeCycle', label: 'Slow day / night cycle', hint: 'The clock moves while you drive' },
      {
        type: 'chips',
        key: 'mirrors',
        label: 'Rear-view mirrors',
        hint: 'Cockpit mirrors: off, low-res or real view. The preset can cap this',
        options: [
          { value: 'off', label: 'Off' },
          { value: 'low', label: 'Low' },
          { value: 'real', label: 'Real' },
        ],
      },
      { type: 'toggle', key: 'ambientLife', label: 'Ambient life', hint: 'Birds, boats, waves and distant traffic' },
      { type: 'chips', key: 'ghost', label: 'Ghost car', hint: 'Best lap ghost per circuit (off / best lap only)', options: [{ value: 'off', label: 'Off' }, { value: 'best', label: 'Best lap' }] },
      { type: 'range', key: 'resolutionScale', label: 'Resolution scale', hint: 'Multiplier on the preset resolution (Auto quality sets this)', min: 0.5, max: 1.5, step: 0.05 },
    ],
  },
  {
    title: 'AUDIO',
    rows: [
      { type: 'range', key: 'audioVolume', label: 'Master volume', min: 0, max: 1, step: 0.05 },
      { type: 'toggle', key: 'audioMuted', label: 'Mute all audio' },
    ],
  },
  {
    title: 'CONTROLS',
    rows: [
      { type: 'info', key: 'controller', label: 'Controller', text: '' },
      {
        type: 'chips',
        key: 'steerProfile',
        label: 'Steering profile',
        hint: 'Auto switches with the device in use; keyboard ramps smoothly, gamepad is direct',
        options: [
          { value: 'auto', label: 'Auto' },
          { value: 'keyboard', label: 'Keyboard' },
          { value: 'gamepad', label: 'Gamepad' },
        ],
      },
      { type: 'range', key: 'keyboardSensitivity', label: 'Keyboard sensitivity', hint: 'Scales the keyboard steering ramp speed (ramp in 0.32 s, out 0.20 s at 1.0)', min: 0.5, max: 1.5, step: 0.05 },
      { type: 'toggle', key: 'keyboardSmoothing', label: 'Keyboard steering smoothing', hint: 'Steering ramps in and out instead of snapping' },
      { type: 'range', key: 'steerDeadZone', label: 'Gamepad dead zone', hint: 'Stick movement below this does not steer', min: 0, max: 0.4, step: 0.01 },
      { type: 'range', key: 'steerSensitivity', label: 'Gamepad sensitivity', hint: 'Higher reaches full lock with less stick travel', min: 0.5, max: 1.5, step: 0.05 },
      { type: 'range', key: 'vibration', label: 'Vibration strength', hint: 'Rumble from tyre slip, kerbs, gravel and impacts', min: 0, max: 1, step: 0.05 },
    ],
  },
  {
    title: 'CAMERA',
    rows: [
      { type: 'range', key: 'cameraStiffness', label: 'Camera stiffness', hint: 'How tight the camera follows the car', min: 0.5, max: 1.6, step: 0.05 },
      { type: 'range', key: 'cameraDistance', label: 'Camera distance', min: 0.8, max: 1.3, step: 0.05 },
      { type: 'range', key: 'cameraShake', label: 'Camera shake', hint: 'Kerb, speed and impact shake (0 = off)', min: 0, max: 1.5, step: 0.05 },
      { type: 'toggle', key: 'dynamicFov', label: 'Speed-based field of view', hint: 'Widens the view as speed rises' },
      { type: 'toggle', key: 'cameraPull', label: 'Brake / throttle camera pull', hint: 'Small pull forward on hard braking and back on acceleration' },
    ],
  },
  {
    title: 'ACCESSIBILITY',
    rows: [
      { type: 'toggle', key: 'minimap', label: 'Circuit minimap' },
      { type: 'toggle', key: 'hints', label: 'Key / button hints' },
      { type: 'range', key: 'hudScale', label: 'HUD scale', min: 0.85, max: 1.25, step: 0.05 },
      { type: 'toggle', key: 'highContrast', label: 'High-contrast HUD', hint: 'Brighter panels, borders and text' },
      { type: 'toggle', key: 'reduceMotion', label: 'Reduce motion', hint: 'Turns off camera shake, pull and dynamic FOV' },
      { type: 'toggle', key: 'telemetry', label: 'Telemetry overlay', hint: 'Tyre slip, pedal traces and g-forces (key V in a run)' },
    ],
  },
];

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const DEVICE_HINT = {
  keyboard: '↑ ↓ Navigate · ← → Adjust · Enter Select · Esc Back',
  gamepad: 'D-pad Navigate · A Select · B Back · Start Pause',
};

function fmtSetting(key: string, v: SettingValue): string {
  if (typeof v === 'boolean') return v ? 'On' : 'Off';
  if (typeof v === 'string') {
    if (key === 'weather') return WEATHER_DEFS.find((w) => w.id === v)?.label ?? v;
    if (key === 'graphics') return GFX_LABELS[v] ?? v;
    if (key === 'mirrors') return v === 'off' ? 'Off' : v === 'low' ? 'Low' : 'Real';
    if (key === 'ghost') return v === 'off' ? 'Off' : 'Best lap';
    return v;
  }
  switch (key) {
    case 'timeOfDay':
      return formatClock(v);
    case 'audioVolume':
    case 'vibration':
    case 'hudScale':
    case 'highContrast':
    case 'resolutionScale':
      return `${Math.round(v * 100)}%`;
    case 'keyboardSensitivity':
      return `${Math.round(Number(v) * 100)} %`;
    case 'steerSensitivity':
      return `${v.toFixed(2)}×`;
    case 'cameraDistance':
      return `${v.toFixed(2)}×`;
    case 'steerDeadZone':
    case 'cameraStiffness':
    case 'cameraShake':
      return v.toFixed(2);
    default:
      return String(v);
  }
}

export class MenuUI {
  private readonly menuRoot: HTMLElement;
  private readonly pauseRoot: HTMLElement;
  private vals!: MenuValues;
  screen: MenuScreen = 'main';
  menuOpen = false;
  pauseOpen = false;
  /** Pause menu shows the settings panel instead of the pause list */
  private pauseSettings = false;
  private focusId = '';
  private toastText = '';
  private toastTimer = 0;

  constructor(
    menuRoot: HTMLElement,
    pauseRoot: HTMLElement,
    private readonly handlers: MenuHandlers,
  ) {
    this.menuRoot = menuRoot;
    this.pauseRoot = pauseRoot;
    for (const root of [menuRoot, pauseRoot]) {
      root.addEventListener('click', this.onClick);
      root.addEventListener('input', this.onInput);
      root.addEventListener('mouseover', this.onHover);
      root.addEventListener('focusin', this.onHover);
    }
  }

  dispose(): void {
    for (const root of [this.menuRoot, this.pauseRoot]) {
      root.removeEventListener('click', this.onClick);
      root.removeEventListener('input', this.onInput);
      root.removeEventListener('mouseover', this.onHover);
      root.removeEventListener('focusin', this.onHover);
    }
  }

  setValues(v: MenuValues): void {
    const prev = this.vals;
    this.vals = v;
    if (!prev || prev.device !== v.device || prev.padConnected !== v.padConnected) {
      if (this.menuOpen || this.pauseOpen) this.render();
    } else if (this.menuOpen || this.pauseOpen) {
      this.sync();
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Open / close / navigation
  // ---------------------------------------------------------------------------------------------

  showMain(): void {
    this.screen = 'main';
    this.menuOpen = true;
    this.pauseOpen = false;
    this.focusId = 'm-quick';
    this.menuRoot.classList.remove('hidden');
    this.pauseRoot.classList.add('hidden');
    this.render();
  }

  showScreen(screen: MenuScreen): void {
    this.screen = screen;
    this.menuOpen = true;
    this.focusId = screen === 'settings' ? 'set-graphics-2' : screen === 'circuit' ? `circ-${this.vals.circuitId}` : screen === 'car' ? `car-${this.vals.carId}` : 'menu-back';
    this.render();
  }

  hideMenu(): void {
    this.menuOpen = false;
    this.menuRoot.classList.add('hidden');
  }

  showPause(): void {
    this.pauseOpen = true;
    this.pauseSettings = false;
    this.menuOpen = false;
    this.menuRoot.classList.add('hidden');
    this.pauseRoot.classList.remove('hidden');
    this.focusId = 'p-resume';
    this.render();
  }

  hidePause(): void {
    this.pauseOpen = false;
    this.pauseRoot.classList.add('hidden');
  }

  /** Settings shown from the pause menu (back returns to the pause list). */
  openPauseSettings(): void {
    this.pauseSettings = true;
    this.focusId = 'set-graphics-2';
    this.render();
  }

  closePauseSettings(): void {
    this.pauseSettings = false;
    this.focusId = 'p-options';
    this.render();
  }

  get showingSettings(): boolean {
    return (this.menuOpen && this.screen === 'settings') || (this.pauseOpen && this.pauseSettings);
  }

  private get activeRoot(): HTMLElement {
    return this.pauseOpen ? this.pauseRoot : this.menuRoot;
  }

  private focusables(): HTMLElement[] {
    const root = this.activeRoot;
    return Array.from(root.querySelectorAll<HTMLElement>('[data-nav]')).filter((el) => el.offsetParent !== null && !el.hasAttribute('disabled'));
  }

  private focusEl(id?: string): void {
    const list = this.focusables();
    if (list.length === 0) {
      this.focusId = '';
      return;
    }
    const target = list.find((el) => el.dataset.nav === id) ?? list[0];
    this.focusId = target.dataset.nav ?? '';
    for (const el of list) el.classList.toggle('focused', el === target);
    target.scrollIntoView({ block: 'nearest' });
  }

  /** Focus a nav element by id (after a re-render). */
  focusNav(id: string): void {
    this.focusEl(id);
  }

  /** Re-render the open screen with the current values. */
  rerender(): void {
    this.focusId = '';
    this.render();
  }

  /** Move focus up / down (wraps). */
  navDir(dir: -1 | 1): boolean {
    const list = this.focusables();
    if (list.length === 0) return false;
    let i = list.findIndex((el) => el.dataset.nav === this.focusId);
    if (i < 0) i = dir > 0 ? -1 : 0;
    const next = (i + dir + list.length) % list.length;
    this.focusEl(list[next].dataset.nav);
    return true;
  }

  /** Left / right: adjust a slider, toggle a switch, or move along a chip group. */
  navLateral(dir: -1 | 1): boolean {
    const list = this.focusables();
    const el = list.find((e) => e.dataset.nav === this.focusId);
    if (!el) return false;
    if (el instanceof HTMLInputElement && el.dataset.range) {
      const min = Number(el.min);
      const max = Number(el.max);
      const step = Number(el.step) || 0.05;
      const next = Math.max(min, Math.min(max, Number(el.value) + dir * step));
      el.value = String(next);
      this.handlers.set(el.dataset.range, next);
      return true;
    }
    if (el.dataset.set && el.dataset.group) {
      const group = el.dataset.group;
      const siblings = list.filter((e) => e.dataset.set === group);
      const idx = siblings.indexOf(el);
      const next = siblings[(idx + dir + siblings.length) % siblings.length];
      if (next) {
        this.focusId = next.dataset.nav ?? this.focusId;
        next.click();
      }
      return true;
    }
    if (el.dataset.toggle) {
      el.click();
      return true;
    }
    return false;
  }

  /** Enter / A: click the focused control. */
  activate(): boolean {
    const el = this.focusables().find((e) => e.dataset.nav === this.focusId);
    if (!el) return false;
    if (el instanceof HTMLInputElement && el.dataset.range) {
      // Sliders: confirm does nothing special (left / right adjust them)
      return true;
    }
    el.click();
    return true;
  }

  // ---------------------------------------------------------------------------------------------
  // Event delegation
  // ---------------------------------------------------------------------------------------------

  private onClick = (e: Event): void => {
    const t = e.target as HTMLElement | null;
    if (!t) return;
    const actionEl = t.closest<HTMLElement>('[data-action]');
    if (actionEl) {
      this.focusId = actionEl.dataset.nav ?? this.focusId;
      this.handlers.action(actionEl.dataset.action!, actionEl.dataset.val);
      return;
    }
    const chip = t.closest<HTMLElement>('[data-set]');
    if (chip && !(chip instanceof HTMLInputElement)) {
      this.focusId = chip.dataset.nav ?? this.focusId;
      this.handlers.set(chip.dataset.set!, chip.dataset.val!);
      return;
    }
    const tog = t.closest<HTMLElement>('[data-toggle]');
    if (tog) {
      this.focusId = tog.dataset.nav ?? this.focusId;
      const key = tog.dataset.toggle!;
      const cur = (this.vals as unknown as Record<string, SettingValue>)[key];
      this.handlers.set(key, !cur);
    }
  };

  private onInput = (e: Event): void => {
    const t = e.target as HTMLElement | null;
    if (!(t instanceof HTMLInputElement) || !t.dataset.range) return;
    this.focusId = t.dataset.nav ?? this.focusId;
    this.handlers.set(t.dataset.range, Number(t.value));
  };

  private onHover = (e: Event): void => {
    const t = e.target as HTMLElement | null;
    const el = t?.closest<HTMLElement>('[data-nav]');
    if (!el || el.dataset.nav === this.focusId) return;
    if (el.closest('.hidden')) return;
    this.focusId = el.dataset.nav ?? '';
    for (const f of this.focusables()) f.classList.toggle('focused', f === el);
  };

  // ---------------------------------------------------------------------------------------------
  // Sync live values without re-rendering (keeps focus while sliders move)
  // ---------------------------------------------------------------------------------------------

  private v(key: string): SettingValue {
    return (this.vals as unknown as Record<string, SettingValue>)[key];
  }

  sync(): void {
    if (!this.vals) return;
    const root = this.activeRoot;
    for (const out of Array.from(root.querySelectorAll<HTMLElement>('[data-out]'))) {
      const key = out.dataset.out!;
      out.textContent = fmtSetting(key, this.v(key));
    }
    for (const inp of Array.from(root.querySelectorAll<HTMLInputElement>('input[data-range]'))) {
      const key = inp.dataset.range!;
      const target = String(this.v(key));
      if (inp.value !== target) inp.value = target;
    }
    for (const el of Array.from(root.querySelectorAll<HTMLElement>('[data-set][data-val]'))) {
      el.classList.toggle('on', String(this.v(el.dataset.set!)) === el.dataset.val);
    }
    for (const el of Array.from(root.querySelectorAll<HTMLElement>('[data-toggle]'))) {
      const on = this.v(el.dataset.toggle!) === true;
      el.classList.toggle('on', on);
      el.setAttribute('aria-checked', String(on));
    }
    const info = root.querySelector<HTMLElement>('[data-info="controller"]');
    if (info) info.textContent = this.controllerText();
    const hint = root.querySelector<HTMLElement>('[data-device-hint]');
    if (hint) hint.textContent = DEVICE_HINT[this.vals.device];
  }

  private controllerText(): string {
    if (!this.vals.padConnected) return 'Keyboard · no controller detected (connect one and press a button)';
    const name = (this.vals.padId || 'Controller').replace(/\s*\(.*?\)\s*/g, ' ').trim();
    return `Controller connected: ${name}`;
  }

  private toast(): string {
    return this.toastText ? `<div class="menu-toast">${esc(this.toastText)}</div>` : '';
  }

  /** Show a short status line inside the menu (e.g. after a save or error). */
  flash(text: string): void {
    this.toastText = text;
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastText = '';
      if (this.menuOpen || this.pauseOpen) this.render();
    }, 2200);
    if (this.menuOpen || this.pauseOpen) this.render();
  }

  // ---------------------------------------------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------------------------------------------

  private render(): void {
    if (!this.vals) return;
    const root = this.activeRoot;
    const focusedId = this.focusId;
    if (this.pauseOpen) {
      root.innerHTML = this.pauseSettings ? this.settingsHtml('PAUSE · SETTINGS') : this.pauseHtml();
    } else {
      root.innerHTML = this.menuHtml();
    }
    root.classList.remove('hidden');
    this.focusEl(focusedId || undefined);
  }

  private footerHtml(back = true): string {
    const isPad = this.vals.device === 'gamepad';
    return `
      <div class="menu-foot">
        <span class="device-tag ${isPad ? 'pad' : 'kb'}">${isPad ? 'CONTROLLER' : 'KEYBOARD'}</span>
        <span class="device-hint" data-device-hint>${DEVICE_HINT[this.vals.device]}</span>
        ${back ? `<button type="button" class="btn ghost small" data-nav="menu-back" data-action="back">BACK</button>` : ''}
      </div>`;
  }

  private logoHtml(small = false): string {
    return `
      <div class="menu-logo${small ? ' small' : ''}">
        <div class="logo-stripe"></div>
        <div class="logo-word">VELOCITY</div>
        <div class="logo-sub">RACING SIMULATOR</div>
      </div>`;
  }

  private menuHtml(): string {
    switch (this.screen) {
      case 'circuit':
        return this.circuitHtml();
      case 'car':
        return this.carHtml();
      case 'endless':
        return this.endlessHtml();
      case 'settings':
        return this.settingsHtml('SETTINGS');
      case 'about':
        return this.aboutHtml();
      default:
        return this.mainHtml();
    }
  }

  private mainHtml(): string {
    const v = this.vals;
    const champSub = v.champDone
      ? `Season complete · ${v.champPoints} pts`
      : `Round ${Math.min(v.champRound + 1, v.champRounds)}/${v.champRounds} · ${v.champPoints} pts`;
    const items: Array<{ id: string; action: string; title: string; sub: string; primary?: boolean }> = [
      { id: 'quick', action: 'quick', title: 'QUICK RACE', sub: `${v.circuitName} · 3 laps vs 5 AI`, primary: true },
      { id: 'championship', action: 'championship', title: 'CHAMPIONSHIP', sub: `${champSub} · ${v.difficulty.toUpperCase()}` },
      { id: 'circuit', action: 'screen:circuit', title: 'CIRCUIT SELECT', sub: `${v.circuitName} · best ${formatLapTime(v.bestLap)}` },
      { id: 'car', action: 'screen:car', title: 'CAR SELECT', sub: v.carName },
      { id: 'garage', action: 'garage', title: 'GARAGE', sub: 'Paint, wheels and setup' },
      { id: 'endless', action: 'screen:endless', title: 'ENDLESS MODES', sub: 'Highway · Mountain · Scenic' },
      { id: 'settings', action: 'screen:settings', title: 'SETTINGS', sub: 'Graphics · audio · controls · camera · accessibility' },
      { id: 'about', action: 'screen:about', title: 'ABOUT / CREDITS', sub: 'Version, controls and credits' },
    ];
    return `
      <div class="menu-shade"></div>
      <div class="menu-wrap main">
        <header class="menu-head">
          ${this.logoHtml()}
          <div class="menu-session">
            <span class="menu-session-kicker">SELECTED</span>
            <span class="menu-session-main">${esc(v.carName)}</span>
            <span class="menu-session-sub">${esc(v.circuitName)} · ${formatClock(v.timeOfDay)} · ${esc(WEATHER_DEFS.find((w) => w.id === v.weather)?.label ?? v.weather)}</span>
          </div>
        </header>
        <nav class="menu-list glass">
          ${items
            .map(
              (it) =>
                `<button type="button" class="menu-item${it.primary ? ' primary' : ''}" data-nav="m-${it.id}" data-action="${it.action}">
                  <span class="mi-text"><b>${it.title}</b><span>${esc(it.sub)}</span></span>
                  <span class="mi-arrow">→</span>
                </button>`,
            )
            .join('')}
        </nav>
        ${this.footerHtml(false)}
        ${this.toast()}
      </div>`;
  }

  private subHead(kicker: string, title: string, sub = ''): string {
    return `
      <header class="menu-head sub">
        <div class="sub-title">
          <span class="kicker">${esc(kicker)}</span>
          <h1>${esc(title)}</h1>
          ${sub ? `<p>${esc(sub)}</p>` : ''}
        </div>
      </header>`;
  }

  private circuitHtml(): string {
    const v = this.vals;
    const cards = CIRCUITS.map((c) => {
      let best: number | null = null;
      try {
        const raw = localStorage.getItem(`velocity.best.${c.id}`);
        if (raw) best = Number(raw);
      } catch {
        best = null;
      }
      return `<button type="button" class="card menu-card${c.id === v.circuitId ? ' on' : ''}" data-nav="circ-${c.id}" data-action="pick-circuit" data-val="${c.id}">
        <span class="card-kicker">${esc(c.region.toUpperCase())}</span>
        <b>${esc(c.name)}</b>
        <span class="card-desc">${esc(c.description)}</span>
        <span class="card-meta mono">BEST ${formatLapTime(best)}</span>
      </button>`;
    }).join('');
    return `
      <div class="menu-shade"></div>
      <div class="menu-wrap screen">
        ${this.subHead('CIRCUIT SELECT', 'CHOOSE A CIRCUIT', 'Pick a circuit, then start a free practice or a quick race. The weather, time and best lap apply to it.')}
        <div class="menu-grid circuits">${cards}</div>
        <div class="menu-actions">
          <button type="button" class="btn" data-nav="circ-practice" data-action="practice">FREE PRACTICE</button>
          <button type="button" class="btn primary" data-nav="circ-race" data-action="quick">QUICK RACE <span class="arrow">→</span></button>
        </div>
        ${this.footerHtml(true)}
        ${this.toast()}
      </div>`;
  }

  private carHtml(): string {
    const v = this.vals;
    const cards = CARS.map((c) => {
      const cfg = getCarConfig(c.id);
      const sp = getCarSpecs(cfg, cfg.tires.compound);
      return `<button type="button" class="card menu-card car${c.id === v.carId ? ' on' : ''}" data-nav="car-${c.id}" data-action="pick-car" data-val="${c.id}">
        <b>${esc(cfg.name)}</b>
        <span class="card-meta mono">${sp.powerHp} HP · ${sp.massKg} KG · ${sp.layout.toUpperCase()}</span>
        <span class="card-meta mono">0–100 ${sp.accel0to100.toFixed(1)} s · ${sp.topSpeedKmh} km/h · ${sp.distribution}</span>
      </button>`;
    }).join('');
    const cfg = getCarConfig(v.carId);
    return `
      <div class="menu-shade"></div>
      <div class="menu-wrap screen">
        ${this.subHead('CAR SELECT', 'CHOOSE YOUR CAR', `${cfg.name} — six cars, each with its own engine, layout and handling.`)}
        <div class="menu-grid cars">${cards}</div>
        <div class="menu-actions">
          <button type="button" class="btn" data-nav="car-garage" data-action="garage">GARAGE</button>
          <button type="button" class="btn primary" data-nav="car-race" data-action="quick">QUICK RACE <span class="arrow">→</span></button>
        </div>
        ${this.footerHtml(true)}
        ${this.toast()}
      </div>`;
  }

  private endlessHtml(): string {
    const cards = ENDLESS_MODES.map((m) => {
      const best = loadEndlessBest(m.id);
      return `<button type="button" class="card menu-card" data-nav="endless-${m.id}" data-action="endless" data-val="${m.id}">
        <span class="card-kicker">${esc(m.region.toUpperCase())}</span>
        <b>${esc(m.name.toUpperCase())}</b>
        <span class="card-desc">${esc(m.description)}</span>
        <span class="card-meta mono">BEST SCORE ${formatScore(best.score)} · ${Math.round(best.distanceM)} M</span>
      </button>`;
    }).join('');
    return `
      <div class="menu-shade"></div>
      <div class="menu-wrap screen">
        ${this.subHead('ENDLESS MODES', 'DRIVE FOREVER', 'Procedural roads with traffic, weather and a score. The run ends when you crash out.')}
        <div class="menu-grid endless">${cards}</div>
        ${this.footerHtml(true)}
        ${this.toast()}
      </div>`;
  }

  private aboutHtml(): string {
    return `
      <div class="menu-shade"></div>
      <div class="menu-wrap screen">
        ${this.subHead('ABOUT / CREDITS', 'VELOCITY', 'A racing simulator built in the browser: real vehicle physics, procedural circuits and synthesised engine audio.')}
        <div class="about-grid">
          <section class="glass about-card">
            <h3>THE GAME</h3>
            <p>Six cars with unique engines and drivetrains. Five closed circuits and three endless roads. Weather, time of day, damage, tyre wear, a championship with five rounds, and full gamepad support with analog steering, triggers and rumble.</p>
            <p class="mono">PHASE 9 · FULL UI · GAMEPAD · DRIVING FEEL</p>
          </section>
          <section class="glass about-card">
            <h3>KEYBOARD</h3>
            <ul class="about-keys">
              <li><kbd>W</kbd><kbd>S</kbd><span>Throttle / brake</span></li>
              <li><kbd>A</kbd><kbd>D</kbd><span>Steer (smoothed)</span></li>
              <li><kbd>Space</kbd><span>Handbrake</span></li>
              <li><kbd>Q</kbd><kbd>E</kbd><span>Gear down / up</span></li>
              <li><kbd>M</kbd><span>Auto / manual gearbox</span></li>
              <li><kbd>C</kbd><span>Camera</span></li>
              <li><kbd>T</kbd><span>Next circuit / mode</span></li>
              <li><kbd>R</kbd><span>Reset to track (practice)</span></li>
              <li><kbd>G</kbd><span>Garage</span></li>
              <li><kbd>Esc</kbd><span>Pause</span></li>
            </ul>
          </section>
          <section class="glass about-card">
            <h3>CONTROLLER</h3>
            <ul class="about-keys">
              <li><kbd>Left stick</kbd><span>Steer (analog)</span></li>
              <li><kbd>RT</kbd><span>Throttle (analog)</span></li>
              <li><kbd>LT</kbd><span>Brake (analog)</span></li>
              <li><kbd>A</kbd><kbd>X</kbd><span>Handbrake</span></li>
              <li><kbd>RB</kbd><kbd>LB</kbd><span>Gear up / down</span></li>
              <li><kbd>Y</kbd><span>Camera</span></li>
              <li><kbd>Back</kbd><span>Auto / manual gearbox</span></li>
              <li><kbd>Start</kbd><span>Pause</span></li>
              <li><kbd>D-pad</kbd><span>Menus</span></li>
            </ul>
            <p class="about-small">Rumble: tyre slip (weak), kerbs and gravel, hard impacts (pulse). Adjust strength, dead zone and sensitivity in Settings → Controls.</p>
          </section>
          <section class="glass about-card">
            <h3>CREDITS</h3>
            <ul class="about-credits">
              <li><b>Rendering</b> three.js</li>
              <li><b>Physics</b> Rapier 3D</li>
              <li><b>Audio</b> Web Audio synthesis (no samples)</li>
              <li><b>Circuits, cars, models</b> procedural, generated in code</li>
              <li><b>Design &amp; code</b> Velocity project</li>
            </ul>
          </section>
        </div>
        ${this.footerHtml(true)}
        ${this.toast()}
      </div>`;
  }

  private settingsHtml(kicker: string): string {
    const groups = SETTINGS_GROUPS.map((g) => {
      const rows = g.rows
        .map((r) => {
          if (r.type === 'info') {
            return `<div class="set-row info"><div class="set-head"><span class="set-name">${esc(r.label)}</span></div><div class="set-info" data-info="${r.key}">${esc(this.controllerText())}</div></div>`;
          }
          if (r.type === 'range') {
            const val = this.v(r.key) as number;
            return `<div class="set-row">
              <div class="set-head"><span class="set-name">${esc(r.label)}</span><span class="set-val mono" data-out="${r.key}">${fmtSetting(r.key, val)}</span></div>
              <input class="slider" type="range" data-nav="set-${r.key}" data-range="${r.key}" min="${r.min}" max="${r.max}" step="${r.step}" value="${val}" aria-label="${esc(r.label)}" />
              ${r.hint ? `<div class="set-hint">${esc(r.hint)}</div>` : ''}
            </div>`;
          }
          if (r.type === 'toggle') {
            const on = this.v(r.key) === true;
            return `<div class="set-row">
              <div class="set-head">
                <span class="set-name">${esc(r.label)}</span>
                <button type="button" class="toggle${on ? ' on' : ''}" data-nav="set-${r.key}" data-toggle="${r.key}" role="switch" aria-checked="${on}"><span class="tog-dot"></span><span data-out="${r.key}">${on ? 'On' : 'Off'}</span></button>
              </div>
              ${r.hint ? `<div class="set-hint">${esc(r.hint)}</div>` : ''}
            </div>`;
          }
          // chips
          const cur = String(this.v(r.key));
          return `<div class="set-row">
            <div class="set-head"><span class="set-name">${esc(r.label)}</span><span class="set-val mono" data-out="${r.key}">${esc(fmtSetting(r.key, cur))}</span></div>
            <div class="chip-row" data-group="${r.key}">
              ${r.options
                .map(
                  (o, i) =>
                    `<button type="button" class="chip${o.value === cur ? ' on' : ''}" data-nav="set-${r.key}-${i + 1}" data-set="${r.key}" data-group="${r.key}" data-val="${esc(o.value)}">${esc(o.label)}</button>`,
                )
                .join('')}
            </div>
            ${r.hint ? `<div class="set-hint">${esc(r.hint)}</div>` : ''}
          </div>`;
        })
        .join('');
      return `<section class="set-group glass"><h3>${esc(g.title)}</h3>${rows}</section>`;
    }).join('');
    const graphics = GRAPHICS_DEFS[this.vals.graphics as keyof typeof GRAPHICS_DEFS];
    return `
      <div class="menu-shade strong"></div>
      <div class="menu-wrap screen settings">
        ${this.subHead(kicker, 'SETTINGS', `Every option saves automatically. Graphics preset: ${graphics ? graphics.pixelRatio + '× resolution, ' + (graphics.shadows ? graphics.shadowMapSize + ' px shadows' : 'no shadows') : ''}.`)}
        <section class="set-group glass auto-quality">
          <h3>AUTO QUALITY</h3>
          <div class="auto-row">
            <div class="auto-text"><b>Benchmark this device</b><span id="auto-quality-result">${esc(String(this.v('autoQuality')))}</span></div>
            <button type="button" class="btn" data-nav="set-auto" data-action="auto-quality">RUN AUTO QUALITY</button>
          </div>
          <div class="set-hint">Runs a fixed 150-frame lap scene (Coast, clear, 11:00, chase camera) and picks a graphics preset and resolution scale for this machine.</div>
        </section>
        <div class="settings-grid">${groups}</div>
        <div class="menu-actions">
          <button type="button" class="btn" data-nav="set-reset" data-action="reset-settings">RESET TO DEFAULTS</button>
        </div>
        ${this.footerHtml(true)}
        ${this.toast()}
      </div>`;
  }

  private pauseHtml(): string {
    return `
      <div class="menu-shade strong"></div>
      <div class="menu-wrap pause">
        <div class="pause-card glass">
          <span class="kicker">PAUSED</span>
          <h1>SESSION PAUSED</h1>
          <p class="pause-sub">${esc(this.vals.sessionLine)}</p>
          <nav class="menu-list">
            <button type="button" class="menu-item primary" data-nav="p-resume" data-action="resume"><span class="mi-text"><b>RESUME</b><span>Back to the car</span></span><span class="mi-arrow">→</span></button>
            <button type="button" class="menu-item" data-nav="p-restart" data-action="restart"><span class="mi-text"><b>RESTART</b><span>Start this session again from the grid</span></span><span class="mi-arrow">→</span></button>
            <button type="button" class="menu-item" data-nav="p-options" data-action="options"><span class="mi-text"><b>OPTIONS</b><span>Graphics · audio · controls · camera · accessibility</span></span><span class="mi-arrow">→</span></button>
            <button type="button" class="menu-item" data-nav="p-quit" data-action="quit"><span class="mi-text"><b>QUIT TO MENU</b><span>Return to the main menu</span></span><span class="mi-arrow">→</span></button>
          </nav>
          ${this.footerHtml(false)}
        </div>
      </div>`;
  }
}
