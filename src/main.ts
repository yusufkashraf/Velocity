import './style.css';
import { Game } from './game/Game';

declare global {
  interface Window {
    __velocity?: Game;
  }
}

async function boot(): Promise<void> {
  const canvas = document.getElementById('viewport') as HTMLCanvasElement;
  const loading = document.getElementById('loading');
  const loadingText = document.getElementById('loading-text');

  try {
    const game = new Game(canvas);
    await game.init();
    game.start();
    window.__velocity = game;
    loading?.classList.add('hidden');
  } catch (err) {
    console.error('Velocity failed to start', err);
    if (loadingText) {
      loadingText.textContent = 'Failed to start: ' + (err instanceof Error ? err.message : String(err));
    }
  }
}

void boot();
