import { useState, type FormEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth'
import { useTitle } from '../identity'

export default function LoginPage() {
  const { login } = useAuth()
  const navigate = useNavigate()
  const loc = useLocation()
  const next = new URLSearchParams(loc.search).get('next')                 // from the /admin site's login
  const from = (loc.state as { from?: string } | null)?.from || (next && /^\/(?![/\\])/.test(next) ? next : '/')   // a page of this site only
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [needCode, setNeedCode] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useTitle('Log in')

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      if (await login(username, password, needCode ? code : undefined) === 'code') { setNeedCode(true); return }
      if (from.startsWith('/admin')) location.href = from                      // not a page of the app
      else navigate(from, { replace: true })
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="login">
      <div className="login-hero">
        <img src="/icon.svg" alt="" className="login-icon" />
        <h1 className="wordmark">Lab notebook</h1>
        <p className="tagline">The group's chemistry notebook — every page dated, every change kept.</p>
        <div className="family">
          <span><i className="dot lc" />LC viewer</span><span><i className="dot xp" />Xpectra</span><span><i className="dot kx" />Kekulex</span>
          <span className="muted">inside</span>
        </div>
      </div>
      <form className="card login-card" onSubmit={submit}>
        <label>User name<input autoFocus value={username} onChange={e => setUsername(e.target.value)} autoComplete="username" /></label>
        <label>Password<input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" readOnly={needCode} /></label>
        {needCode && <label>Code from your authenticator app
          <input autoFocus value={code} onChange={e => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" placeholder="123 456"
            className="code-input" />
          <span className="muted small">Lost the phone? Type one of your recovery codes instead (xxxx-xxxx).</span></label>}
        {error && <p className="error">{error}</p>}
        <button type="submit" className="primary" disabled={busy || !username || !password || (needCode && !code.trim())}>{busy ? 'Logging in…' : needCode ? 'Confirm' : 'Log in'}</button>
        <p className="muted small" style={{ margin: 0 }}>Accounts are created by the lab administrator.</p>
      </form>
    </div>
  )
}
