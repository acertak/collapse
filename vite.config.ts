import { defineConfig } from 'vite'
export default defineConfig({
  build: { target: 'es2022', chunkSizeWarningLimit: 750 },
  server: { proxy: { '/api': { target: 'http://127.0.0.1:8794', ws: true } } },
})
