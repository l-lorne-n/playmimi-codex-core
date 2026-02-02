import { defineConfig } from 'vite';

export default defineConfig({
  base: '/dev/mrdonald/',
  server: {
    port: 5175,
    strictPort: true,
    host: true,
  },
  publicDir: 'assets',
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
});
