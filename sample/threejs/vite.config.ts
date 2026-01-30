import { defineConfig } from 'vite'

export default defineConfig({
  base: '/dev/threejs/',
  server: {
    host: true,
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
})
