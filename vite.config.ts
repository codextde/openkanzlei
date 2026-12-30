import tailwind from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const api = process.env.API ?? 'http://localhost:4100'

export default defineConfig({
  root: 'src/web',
  plugins: [react(), tailwind()],
  resolve: { alias: { '~': fileURLToPath(new URL('./src', import.meta.url)) } },
  build: { outDir: '../../dist', emptyOutDir: true, /** Read by the service worker. */ manifest: 'assets.json', target: 'es2023', chunkSizeWarningLimit: 900 },
  server: { port: Number(process.env.PORT ?? 4101), strictPort: true, proxy: { '/api': api } },
})
