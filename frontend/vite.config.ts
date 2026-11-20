import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// In development the Django backend runs on :8000; the browser only talks to Vite (:5173), which passes /api and
// /admin on, so the app and the API share one origin (session cookie + CSRF work as on the server).
const backend = process.env.BACKEND_URL || 'http://127.0.0.1:8000'

// RDKit.js (public/kekulex/rdkit) compiles fastest when its .wasm comes as application/wasm, which Vite's dev server
// does not set for public files. (Caddy on the server does.)
const wasmType = {
  name: 'wasm-content-type',
  configureServer(server: { middlewares: { use: (fn: (req: any, res: any, next: () => void) => void) => void } }) {
    server.middlewares.use((req, res, next) => {
      if (req.url?.split('?')[0].endsWith('.wasm')) res.setHeader('Content-Type', 'application/wasm')
      next()
    })
  },
}

export default defineConfig({
  plugins: [react(), wasmType],
  server: {
    port: 5173,
    proxy: {
      '/api': backend,
      '/admin': backend,
      '/static/admin': backend,
    },
  },
})
