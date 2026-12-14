import { defineConfig } from 'vite';

// Relative base so the built site works from any GitHub Pages project path,
// a custom domain, or a plain static file server.
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2500,
    reportCompressedSize: true,
  },
  server: { host: true },
});
