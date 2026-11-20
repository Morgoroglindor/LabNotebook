import { useState, type FormEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth'
import { useTitle } from '../identity'

export default function LoginPage() {
  const { login } = useAuth()
  const navigate = useNavigate()
  const from = (useLocation().state as { from?: string } | null)?.from || '/'
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useTitle('Log in')

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await login(username, password)
      navigate(from, { replace: true })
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
        <label>Password<input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" /></label>
        {error && <p className="error">{error}</p>}
        <button type="submit" className="primary" disabled={busy || !username || !password}>{busy ? 'Logging in…' : 'Log in'}</button>
        <p className="muted small" style={{ margin: 0 }}>Accounts are created by the lab administrator.</p>
      </form>
    </div>
  )
}
