import type { CarConfig, CarSetup, RimStyle } from '../vehicles/CarConfig';
import { CARS, getCarConfig } from '../vehicles/cars';
import { getCarSpecs, peakPowerTorque, type CarSpecs } from '../garage/performance';
import { GARAGE_CAMERAS } from '../garage/GarageScene';
import { RIM_COLORS, RIM_STYLES, type GarageStore } from '../garage/GarageStore';
import { CIRCUITS } from '../tracks/circuits';
import { ENDLESS_MODES, formatScore, loadEndlessBest } from '../tracks/endlessModes';
import { WEATHER_DEFS } from '../systems/Weather';
import { formatClock } from '../systems/TimeOfDay';

export interface GarageUIHandlers {
  selectCar(id: string): void;
  setPaint(color: number): void;
  setWheelStyle(style: RimStyle): void;
  setWheelColor(color: number): void;
  setSetup(partial: Partial<CarSetup>): void;
  resetSetup(): void;
  setCamera(index: number): void;
  setAutoRotate(on: boolean): void;
  selectCircuit(id: string): void;
  selectEndless(id: string): void;
  setWeather(id: string): void;
  setTimeOfDay(hours: number): void;
  setTimeCycle(on: boolean): void;
  setGraphics(id: string): void;
  setAudioVolume(v: number): void;
  setAudioMuted(m: boolean): void;
  drive(): void;
}

const hex = (c: number): string => '#' + c.toString(16).padStart(6, '0');

/** DOM overlay for the garage: car selection, real specs, paint, wheels and setup. */
export class GarageUI {
  private readonly carsEl: HTMLElement;
  private readonly circuitsEl: HTMLElement;
  private readonly endlessEl: HTMLElement;
  private readonly weatherEl: HTMLElement;
  private readonly panelEl: HTMLElement;
  private readonly camsEl: HTMLElement;
  private readonly autoBtn: HTMLButtonElement;
  private readonly driveBtn: HTMLButtonElement;
  private readonly gfxWrapEl: HTMLElement;
  private readonly volSlider: HTMLInputElement | null;
  private readonly volVal: HTMLElement | null;
  private readonly muteBtn: HTMLButtonElement | null;

  constructor(
    root: HTMLElement,
    private readonly store: GarageStore,
    private readonly handlers: GarageUIHandlers,
  ) {
    root.innerHTML = `
      <div class="garage-top">
        <div class="garage-brand"><span class="brand-mark">VELOCITY</span><span class="garage-tag">GARAGE</span></div>
        <div class="garage-cams" id="garage-cams"></div>
        <div class="garage-actions">
          <button class="btn ghost" id="garage-auto" type="button">Auto-rotate</button>
          <button class="btn primary" id="garage-drive" type="button">DRIVE <span class="arrow">→</span></button>
        </div>
      </div>
      <aside class="garage-left">
        <div class="section-label">WEATHER</div>
        <div class="chip-grid" id="garage-weather"></div>
        <div class="section-label">TIME OF DAY</div>
        <div class="settings-block glass" id="garage-time">
          <div class="setup-row">
            <div class="setup-head"><span>Clock</span><span class="setup-val" id="time-val">10:30</span></div>
            <input class="slider" id="time-slider" type="range" min="0" max="23.75" step="0.25" value="10.5" />
          </div>
          <div class="seg wide" id="time-mode">
            <button type="button" class="seg-btn" data-timemode="fixed">Fixed</button>
            <button type="button" class="seg-btn" data-timemode="cycle">Slow cycle</button>
          </div>
        </div>
        <div class="section-label">GRAPHICS &amp; AUDIO</div>
        <div class="settings-block glass" id="garage-gfx">
          <div class="seg wide" id="gfx-preset">
            <button type="button" class="seg-btn" data-gfx="low" title="No shadows, 0.7x resolution, 30 % particles, short visibility">Low</button>
            <button type="button" class="seg-btn" data-gfx="medium" title="1024 shadows, 1x resolution, 60 % particles">Medium</button>
            <button type="button" class="seg-btn" data-gfx="high" title="2048 shadows, up to 1.5x resolution, full particles, vignette">High</button>
            <button type="button" class="seg-btn" data-gfx="ultra" title="4096 shadows, 2x resolution, long visibility, stronger vignette">Ultra</button>
          </div>
          <div class="setup-row">
            <div class="setup-head"><span>Volume</span><span class="setup-val" id="audio-val">70%</span></div>
            <input class="slider" id="audio-volume" type="range" min="0" max="100" step="5" value="70" />
          </div>
          <button type="button" class="seg-btn" id="audio-mute">Mute: off</button>
        </div>
        <div class="section-label">ENDLESS MODES</div>
        <div class="circuit-list" id="garage-endless"></div>
        <div class="section-label">CIRCUIT RACE</div>
        <div class="circuit-list" id="garage-circuits"></div>
        <div class="section-label">SELECT CAR</div>
        <div class="car-list" id="garage-cars"></div>
      </aside>
      <aside class="garage-right glass" id="garage-panel"></aside>
      <div class="garage-hint">Drag the car to rotate it</div>
    `;
    this.carsEl = root.querySelector('#garage-cars') as HTMLElement;
    this.circuitsEl = root.querySelector('#garage-circuits') as HTMLElement;
    this.endlessEl = root.querySelector('#garage-endless') as HTMLElement;
    this.weatherEl = root.querySelector('#garage-weather') as HTMLElement;
    this.panelEl = root.querySelector('#garage-panel') as HTMLElement;
    this.camsEl = root.querySelector('#garage-cams') as HTMLElement;
    this.autoBtn = root.querySelector('#garage-auto') as HTMLButtonElement;
    this.driveBtn = root.querySelector('#garage-drive') as HTMLButtonElement;
    this.gfxWrapEl = root.querySelector('#garage-gfx') as HTMLElement;
    this.volSlider = root.querySelector<HTMLInputElement>('#audio-volume');
    this.volVal = root.querySelector<HTMLElement>('#audio-val');
    this.muteBtn = root.querySelector<HTMLButtonElement>('#audio-mute');

    this.autoBtn.addEventListener('click', () => this.handlers.setAutoRotate(!this.store.state.autoRotate));
    this.driveBtn.addEventListener('click', () => this.handlers.drive());

    const tSlider = root.querySelector<HTMLInputElement>('#time-slider');
    const tVal = root.querySelector<HTMLElement>('#time-val');
    if (tSlider) {
      tSlider.addEventListener('input', () => {
        if (tVal) tVal.textContent = formatClock(Number(tSlider.value));
      });
      tSlider.addEventListener('change', () => this.handlers.setTimeOfDay(Number(tSlider.value)));
    }
    root.querySelectorAll<HTMLButtonElement>('#time-mode .seg-btn').forEach((b) => {
      b.addEventListener('click', () => this.handlers.setTimeCycle(b.dataset.timemode === 'cycle'));
    });

    // Graphics preset and audio controls
    root.querySelectorAll<HTMLButtonElement>('#gfx-preset .seg-btn').forEach((b) => {
      b.addEventListener('click', () => this.handlers.setGraphics(b.dataset.gfx as string));
    });
    if (this.volSlider) {
      this.volSlider.addEventListener('input', () => {
        if (this.volVal) this.volVal.textContent = `${this.volSlider!.value}%`;
      });
      this.volSlider.addEventListener('change', () => this.handlers.setAudioVolume(Number(this.volSlider!.value) / 100));
    }
    this.muteBtn?.addEventListener('click', () => this.handlers.setAudioMuted(!this.store.state.audioMuted));
  }

  dispose(): void {
    // Listeners live on elements inside the overlay; removing the markup releases them.
  }

  /** Rebuild all dynamic content from the store. */
  refresh(): void {
    const s = this.store.state;
    const cfg = getCarConfig(s.selectedCarId);
    const custom = this.store.get(cfg.id);

    // Camera presets
    this.camsEl.innerHTML = GARAGE_CAMERAS.map(
      (c, i) => `<button type="button" class="seg-btn ${i === s.cameraAngle ? 'on' : ''}" data-cam="${i}">${c.name}</button>`,
    ).join('');
    this.camsEl.querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
      b.addEventListener('click', () => this.handlers.setCamera(Number(b.dataset.cam)));
    });
    this.autoBtn.classList.toggle('on', s.autoRotate);
    this.autoBtn.textContent = s.autoRotate ? 'Auto-rotate: on' : 'Auto-rotate: off';

    // Weather chips
    this.weatherEl.innerHTML = WEATHER_DEFS.map(
      (w) => `<button type="button" class="chip ${w.id === s.weather ? 'on' : ''}" data-weather="${w.id}" title="Grip ${Math.round(w.asphaltGrip * 100)} % · visibility ${Math.round(w.fogScale * 100)} %">${w.label}</button>`,
    ).join('');
    this.weatherEl.querySelectorAll<HTMLButtonElement>('.chip').forEach((b) => {
      b.addEventListener('click', () => this.handlers.setWeather(b.dataset.weather as string));
    });

    // Time of day
    const tSlider = this.weatherEl.parentElement?.querySelector<HTMLInputElement>('#time-slider') ?? null;
    if (tSlider) {
      tSlider.value = String(s.timeOfDay);
      const val = this.weatherEl.parentElement?.querySelector<HTMLElement>('#time-val');
      if (val) val.textContent = formatClock(s.timeOfDay);
    }
    this.weatherEl.parentElement?.querySelectorAll<HTMLButtonElement>('#time-mode .seg-btn').forEach((b) => {
      b.classList.toggle('on', (b.dataset.timemode === 'cycle') === s.timeCycle);
    });

    // Graphics preset + audio
    this.gfxWrapEl.querySelectorAll<HTMLButtonElement>('#gfx-preset .seg-btn').forEach((b) => {
      b.classList.toggle('on', b.dataset.gfx === s.graphics);
    });
    if (this.volSlider) this.volSlider.value = String(Math.round(s.audioVolume * 100));
    if (this.volVal) this.volVal.textContent = `${Math.round(s.audioVolume * 100)}%`;
    if (this.muteBtn) {
      this.muteBtn.classList.toggle('on', s.audioMuted);
      this.muteBtn.textContent = s.audioMuted ? 'Mute: on' : 'Mute: off';
    }

    // Endless modes (with best score)
    this.endlessEl.innerHTML = ENDLESS_MODES.map((m) => {
      const active = s.playMode === 'endless' && s.endlessModeId === m.id;
      const best = loadEndlessBest(m.id);
      const bestLine = best.score > 0 ? ` · <b>Best ${formatScore(best.score)}</b>` : '';
      return `
        <button type="button" class="circuit-card endless-card ${active ? 'active' : ''}" data-endless="${m.id}" title="${m.description}">
          <span class="circuit-name">${m.name}</span>
          <span class="circuit-region">${m.region}${bestLine}</span>
        </button>`;
    }).join('');
    this.endlessEl.querySelectorAll<HTMLButtonElement>('.circuit-card').forEach((b) => {
      b.addEventListener('click', () => this.handlers.selectEndless(b.dataset.endless as string));
    });

    // Circuit list
    this.circuitsEl.innerHTML = CIRCUITS.map((c) => {
      const active = s.playMode === 'circuit' && c.id === s.circuitId;
      return `
        <button type="button" class="circuit-card ${active ? 'active' : ''}" data-circuit="${c.id}" title="${c.description}">
          <span class="circuit-name">${c.name}</span>
          <span class="circuit-region">${c.region}</span>
        </button>`;
    }).join('');
    this.circuitsEl.querySelectorAll<HTMLButtonElement>('.circuit-card').forEach((b) => {
      b.addEventListener('click', () => this.handlers.selectCircuit(b.dataset.circuit as string));
    });

    // Car list
    this.carsEl.innerHTML = CARS.map((c) => {
      const pt = peakPowerTorque(c);
      const hp = Math.round((pt.powerKw * 1.34102) / 5) * 5;
      const active = c.id === cfg.id;
      return `
        <button type="button" class="car-card ${active ? 'active' : ''}" data-car="${c.id}">
          <span class="car-swatch" style="background:${hex(this.store.get(c.id).paint)}"></span>
          <span class="car-info">
            <span class="car-name">${c.name}</span>
            <span class="car-class">${c.carClass}</span>
            <span class="car-meta"><b>${c.drivetrain.layout}</b> · ${hp} hp · ${c.mass} kg</span>
          </span>
        </button>`;
    }).join('');
    this.carsEl.querySelectorAll<HTMLButtonElement>('.car-card').forEach((b) => {
      b.addEventListener('click', () => this.handlers.selectCar(b.dataset.car as string));
    });

    this.renderPanel(cfg, custom.paint, custom.wheelStyle, custom.wheelColor, custom.setup);
  }

  private renderPanel(cfg: CarConfig, paint: number, wheelStyle: RimStyle, wheelColor: number, setup: CarSetup): void {
    let specs: CarSpecs;
    try {
      specs = getCarSpecs(cfg, setup.compound);
    } catch {
      specs = getCarSpecs(cfg, setup.compound);
    }

    const specRow = (label: string, value: string): string => `
      <div class="spec-row"><span class="spec-label">${label}</span><span class="spec-value">${value}</span></div>`;

    const segButtons = (group: string, options: Array<{ value: string; label: string }>, current: string): string =>
      options
        .map((o) => `<button type="button" class="seg-btn ${o.value === current ? 'on' : ''}" data-${group}="${o.value}">${o.label}</button>`)
        .join('');

    this.panelEl.innerHTML = `
      <div class="panel-head">
        <div class="panel-class">${cfg.carClass}</div>
        <h2 class="panel-name">${cfg.name}</h2>
        <p class="panel-desc">${cfg.description}</p>
      </div>

      <div class="section-label">SPECIFICATIONS</div>
      <div class="spec-grid">
        ${specRow('Power', `<b>${specs.powerHp} hp</b> <small>${specs.powerKw} kW @ ${specs.powerRpm.toLocaleString('en-US')} rpm</small>`)}
        ${specRow('Torque', `<b>${specs.torqueNm} N·m</b> <small>@ ${specs.torqueRpm.toLocaleString('en-US')} rpm</small>`)}
        ${specRow('Weight', `<b>${specs.massKg} kg</b>`)}
        ${specRow('Distribution', `<b>${specs.distribution}</b> <small>front / rear</small>`)}
        ${specRow('Drivetrain', `<b>${specs.layout}</b> <small>${specs.diff} differential</small>`)}
        ${specRow('Gearbox', `<b>${specs.gearbox}</b>`)}
        ${specRow('Top speed', `<b>${specs.topSpeedKmh} km/h</b>`)}
        ${specRow('0–100 km/h', `<b>${isFinite(specs.accel0to100) ? specs.accel0to100.toFixed(2) + ' s' : '—'}</b>`)}
        ${specRow('Tyres', `<b>${specs.compound}</b>`)}
        ${specRow('Redline', `<b>${specs.redlineRpm.toLocaleString('en-US')} rpm</b>`)}
      </div>

      <div class="section-label">PAINT</div>
      <div class="swatches">
        ${cfg.visuals.paintOptions
          .map(
            (c) =>
              `<button type="button" class="swatch ${c === paint ? 'on' : ''}" data-paint="${c}" style="background:${hex(c)}" aria-label="Paint ${hex(c)}" title="${hex(c)}"></button>`,
          )
          .join('')}
      </div>

      <div class="section-label">WHEELS</div>
      <div class="seg wide">
        ${segButtons('wheelstyle', RIM_STYLES.map((r) => ({ value: r.id, label: r.name })), wheelStyle)}
      </div>
      <div class="swatches small">
        ${RIM_COLORS.map(
          (c) =>
            `<button type="button" class="swatch ${c.value === wheelColor ? 'on' : ''}" data-rim="${c.value}" style="background:${hex(c.value)}" aria-label="Rim ${c.name}" title="${c.name}"></button>`,
        ).join('')}
      </div>

      <div class="section-label">SETUP</div>
      <div class="setup-row">
        <div class="setup-head"><span>Brake bias</span><span class="setup-val" id="bias-val">${Math.round(setup.brakeBias * 100)}% front</span></div>
        <input class="slider" id="bias-slider" type="range" min="45" max="82" step="1" value="${Math.round(setup.brakeBias * 100)}" />
      </div>
      <div class="setup-row">
        <div class="setup-head"><span>Suspension</span></div>
        <div class="seg wide">${segButtons(
          'suspension',
          [
            { value: 'soft', label: 'Soft' },
            { value: 'standard', label: 'Standard' },
            { value: 'stiff', label: 'Stiff' },
          ],
          setup.suspension,
        )}</div>
      </div>
      <div class="setup-row">
        <div class="setup-head"><span>Tyres</span></div>
        <div class="seg wide">${segButtons(
          'compound',
          [
            { value: 'soft', label: 'Soft' },
            { value: 'medium', label: 'Medium' },
            { value: 'hard', label: 'Hard' },
          ],
          setup.compound,
        )}</div>
      </div>
      <div class="setup-row">
        <div class="setup-head"><span>Gearbox</span></div>
        <div class="seg wide">${segButtons(
          'transmission',
          [
            { value: 'auto', label: 'Auto' },
            { value: 'manual', label: 'Manual' },
          ],
          setup.transmission,
        )}</div>
      </div>
      <div class="setup-row">
        <div class="setup-head"><span>Assists</span></div>
        <div class="seg wide">
          <button type="button" class="seg-btn ${setup.abs ? 'on' : ''}" data-toggle="abs">ABS ${setup.abs ? 'on' : 'off'}</button>
          <button type="button" class="seg-btn ${setup.tc ? 'on' : ''}" data-toggle="tc">TC ${setup.tc ? 'on' : 'off'}</button>
          <button type="button" class="seg-btn ${setup.esc ? 'on' : ''}" data-toggle="esc">ESC ${setup.esc ? 'on' : 'off'}</button>
        </div>
      </div>
      <div class="setup-foot">
        <button type="button" class="btn ghost small" id="reset-setup">Reset setup</button>
      </div>
    `;

    const qa = <T extends HTMLElement>(sel: string): NodeListOf<T> => this.panelEl.querySelectorAll<T>(sel);
    qa<HTMLButtonElement>('[data-paint]').forEach((b) =>
      b.addEventListener('click', () => this.handlers.setPaint(Number(b.dataset.paint))),
    );
    qa<HTMLButtonElement>('[data-wheelstyle]').forEach((b) =>
      b.addEventListener('click', () => this.handlers.setWheelStyle(b.dataset.wheelstyle as RimStyle)),
    );
    qa<HTMLButtonElement>('[data-rim]').forEach((b) =>
      b.addEventListener('click', () => this.handlers.setWheelColor(Number(b.dataset.rim))),
    );
    qa<HTMLButtonElement>('[data-suspension]').forEach((b) =>
      b.addEventListener('click', () => this.handlers.setSetup({ suspension: b.dataset.suspension as CarSetup['suspension'] })),
    );
    qa<HTMLButtonElement>('[data-compound]').forEach((b) =>
      b.addEventListener('click', () => this.handlers.setSetup({ compound: b.dataset.compound as CarSetup['compound'] })),
    );
    qa<HTMLButtonElement>('[data-transmission]').forEach((b) =>
      b.addEventListener('click', () => this.handlers.setSetup({ transmission: b.dataset.transmission as CarSetup['transmission'] })),
    );
    qa<HTMLButtonElement>('[data-toggle]').forEach((b) =>
      b.addEventListener('click', () => {
        const key = b.dataset.toggle as 'abs' | 'tc' | 'esc';
        if (key === 'abs') this.handlers.setSetup({ abs: !setup.abs });
        else if (key === 'tc') this.handlers.setSetup({ tc: !setup.tc });
        else this.handlers.setSetup({ esc: !setup.esc });
      }),
    );

    const slider = this.panelEl.querySelector<HTMLInputElement>('#bias-slider');
    const biasVal = this.panelEl.querySelector<HTMLElement>('#bias-val');
    if (slider && biasVal) {
      slider.addEventListener('input', () => {
        biasVal.textContent = `${slider.value}% front`;
      });
      slider.addEventListener('change', () => {
        this.handlers.setSetup({ brakeBias: Number(slider.value) / 100 });
      });
    }

    const reset = this.panelEl.querySelector<HTMLButtonElement>('#reset-setup');
    reset?.addEventListener('click', () => this.handlers.resetSetup());
  }
}
