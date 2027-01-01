import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: {
    host: '0.0.0.0',
    port: 3001,
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 3000,
  },
});
