/**
 * Fixed-timestep loop with interpolated rendering.
 * `fixedUpdate(dt)` runs at a constant rate; `render(alpha, frameDt)` runs once per frame,
 * where alpha is the fraction (0..1) of a fixed step already elapsed.
 */
export class FixedLoop {
  private rafId = 0;
  private last = 0;
  private accumulator = 0;
  private running = false;

  constructor(
    private readonly fixedDt: number,
    private readonly fixedUpdate: (dt: number) => void,
    private readonly render: (alpha: number, frameDt: number) => void,
    private readonly maxSubSteps = 10,
    /** Optional frame hooks (used by the profiler to bracket one whole frame) */
    private readonly frameStart?: () => void,
    private readonly frameEnd?: (frameDt: number) => void,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    const tick = (now: number) => {
      if (!this.running) return;
      this.rafId = requestAnimationFrame(tick);
      let frameDt = (now - this.last) / 1000;
      this.last = now;
      if (frameDt > 0.1) frameDt = 0.1; // clamp after tab switches / hitches
      this.accumulator += frameDt;
      this.frameStart?.();

      let steps = 0;
      while (this.accumulator >= this.fixedDt && steps < this.maxSubSteps) {
        this.fixedUpdate(this.fixedDt);
        this.accumulator -= this.fixedDt;
        steps++;
      }
      if (steps === this.maxSubSteps) {
        // Avoid spiralling when the machine cannot keep up.
        this.accumulator = Math.min(this.accumulator, this.fixedDt);
      }
      const alpha = this.accumulator / this.fixedDt;
      this.render(alpha, frameDt);
      this.frameEnd?.(frameDt);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
  }
}
