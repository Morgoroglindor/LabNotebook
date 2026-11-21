import { readFileSync } from 'node:fs'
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

// The built app (vite preview, used by the browser tests) gets the same browser rules Caddy gives it on the server,
// read from deploy/Caddyfile, so the tests fail if the rules would break a page. (Only for preview: the Docker build
// has no deploy/ folder.)
function serverRules() {
  const caddy = readFileSync(new URL('../deploy/Caddyfile', import.meta.url), 'utf-8')
  const csp = /Content-Security-Policy "([^"]+)"/.exec(caddy)?.[1]
  if (!csp) throw new Error('No Content-Security-Policy in deploy/Caddyfile')
  return { 'Content-Security-Policy': csp, 'X-Frame-Options': 'SAMEORIGIN' }
}

const proxy = { '/api': backend, '/admin': backend, '/static/admin': backend }

export default defineConfig(({ isPreview }) => ({
  plugins: [react(), wasmType],
  server: { port: 5173, proxy },
  preview: { proxy, headers: isPreview ? serverRules() : {} },
}))
