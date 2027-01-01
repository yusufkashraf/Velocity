import { defineConfig } from 'vite';
import wasm from 'vite-plugin-wasm';

// The production build is served from a sub-folder on GitHub Pages (https://<user>.github.io/Velocity/),
// so every built asset URL gets the /Velocity/ base. The dev server stays at the site root.
export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/Velocity/' : '/',
  plugins: [wasm()],
  server: {
    host: '0.0.0.0',
    port: 3001,
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 3000,
  },
}));
