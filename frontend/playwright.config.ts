// Browser tests of the notebook (npx playwright test): a throwaway backend on :8001 (e2e/start-backend.mjs) and the
// app on :5174, driven in the installed Microsoft Edge (no browser download). The test users get a new random
// password every run.
import { defineConfig } from '@playwright/test'
import { randomBytes } from 'node:crypto'

process.env.E2E_PASSWORD ??= randomBytes(18).toString('base64url')

export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  workers: 1,
  reporter: [['list']],
  // the installed Edge on the lab's PCs; Chromium on GitHub's machines (CI)
  use: { baseURL: 'http://localhost:5174', channel: process.env.CI ? undefined : 'msedge', headless: true, viewport: { width: 1440, height: 1000 }, trace: 'retain-on-failure' },
  webServer: [
    { command: 'node e2e/start-backend.mjs', url: 'http://127.0.0.1:8001/api/auth/me/', reuseExistingServer: false, timeout: 120_000,
      env: { E2E_PASSWORD: process.env.E2E_PASSWORD } },
    // the built app, as the server serves it (with the Caddyfile's Content-Security-Policy)
    { command: 'npx vite build && npx vite preview --port 5174 --strictPort', url: 'http://localhost:5174', reuseExistingServer: false, timeout: 180_000,
      env: { BACKEND_URL: 'http://127.0.0.1:8001' } },
  ],
})
