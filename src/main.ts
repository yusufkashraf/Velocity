import './style.css';
import { Game } from './game/Game';

declare global {
  interface Window {
    __velocity?: Game;
  }
}

/** Register the offline service worker (production builds only; it lives at <base>sw.js). */
async function registerServiceWorker(): Promise<void> {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return;
  try {
    const base = import.meta.env.BASE_URL || './';
    await navigator.serviceWorker.register(`${base}sw.js`, { scope: base });
  } catch (err) {
    console.warn('Velocity: service worker registration failed', err);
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
    void registerServiceWorker();
  } catch (err) {
    console.error('Velocity failed to start', err);
    if (loadingText) {
      loadingText.textContent = 'Failed to start: ' + (err instanceof Error ? err.message : String(err));
    }
  }
}

void boot();
