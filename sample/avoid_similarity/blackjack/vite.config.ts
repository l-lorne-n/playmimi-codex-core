import { defineConfig } from 'vite'

export default defineConfig({
  base: '/dev/blackjack/',
  server: {
    host: true,
    port: 5187,
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
})
