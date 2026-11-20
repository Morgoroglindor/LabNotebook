// Starts a backend for the browser tests on :8001 with its own throwaway database and media folder
// (backend/e2e.sqlite3, backend/e2e-media: made fresh every run), and the test users.
import { spawn, spawnSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const backend = join(dirname(dirname(dirname(fileURLToPath(import.meta.url)))), 'backend')
const python = join(backend, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
const env = { ...process.env, DATABASE_URL: `sqlite:///${join(backend, 'e2e.sqlite3').replace(/\\/g, '/')}`, MEDIA_ROOT: join(backend, 'e2e-media'),
  DJANGO_DEBUG: '1', READ_IN_BACKGROUND: '0', DJANGO_CSRF_TRUSTED_ORIGINS: 'http://localhost:5174,http://127.0.0.1:5174' }
rmSync(join(backend, 'e2e.sqlite3'), { force: true })
rmSync(join(backend, 'e2e-media'), { recursive: true, force: true })
for (const args of [['manage.py', 'migrate', '-v0'], ['manage.py', 'seed_e2e']]) {
  const r = spawnSync(python, args, { cwd: backend, env, stdio: 'inherit' })
  if (r.status !== 0) process.exit(r.status ?? 1)
}
const server = spawn(python, ['manage.py', 'runserver', '127.0.0.1:8001', '--noreload'], { cwd: backend, env, stdio: 'inherit' })
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { server.kill(); process.exit(0) })
