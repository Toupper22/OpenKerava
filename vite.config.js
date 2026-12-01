import { defineConfig } from 'vite';

// Relative base so the built site works from any path (GitHub Pages, Azure Static Web Apps, a subfolder).
export default defineConfig({
  base: './',
  build: { chunkSizeWarningLimit: 1200 },
});
