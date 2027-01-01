/**
 * Keyboard input with edge detection.
 * Presses are recorded on keydown and cleared at the end of each rendered frame.
 */
export class Input {
  private down = new Set<string>();
  private pressed = new Set<string>();
  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly onKeyUp: (e: KeyboardEvent) => void;
  private readonly onBlur: () => void;

  constructor(private target: Window = window) {
    this.onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      this.down.add(e.code);
      this.pressed.add(e.code);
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
    target.addEventListener('keydown', this.onKeyDown);
    target.addEventListener('keyup', this.onKeyUp);
    target.addEventListener('blur', this.onBlur);
  }

  isDown(code: string): boolean {
    return this.down.has(code);
  }

  /** Returns true once per press. */
  consumePress(code: string): boolean {
    if (this.pressed.has(code)) {
      this.pressed.delete(code);
      return true;
    }
    return false;
  }

  /** Call at the end of each rendered frame. */
  endFrame(): void {
    this.pressed.clear();
  }

  get throttle(): number {
    return this.isDown('KeyW') || this.isDown('ArrowUp') ? 1 : 0;
  }

  get brake(): number {
    return this.isDown('KeyS') || this.isDown('ArrowDown') ? 1 : 0;
  }

  /** -1 = left, +1 = right. */
  get steer(): number {
    const left = this.isDown('KeyA') || this.isDown('ArrowLeft') ? 1 : 0;
    const right = this.isDown('KeyD') || this.isDown('ArrowRight') ? 1 : 0;
    return right - left;
  }

  get handbrake(): boolean {
    return this.isDown('Space');
  }

  dispose(): void {
    this.target.removeEventListener('keydown', this.onKeyDown);
    this.target.removeEventListener('keyup', this.onKeyUp);
    this.target.removeEventListener('blur', this.onBlur);
  }
}
