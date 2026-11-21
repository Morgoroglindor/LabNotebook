import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { api, formatDate, type Project } from '../api'
import { useTitle } from '../identity'
import { useAuth } from '../auth'

interface Account {
  id: number; username: string; first_name: string; last_name: string; email: string; name: string
  is_staff: boolean; is_active: boolean; is_superuser: boolean; last_login: string | null; date_joined: string; two_factor: boolean; blocked: number
  projects: { id: number; code: string; role: string }[]
}
const blank = { username: '', first_name: '', last_name: '', email: '', is_staff: false, project: '', role: 'member', demo: true }

/** For lab administrators: make accounts (with a first password to hand over), reset passwords, deactivate people who
 * left. Their entries, signatures and history stay. */
export default function AccountsPage() {
  const [accounts, setAccounts] = useState<Account[] | null>(null)
  const [projects, setProjects] = useState<Project[]>([])
  const [form, setForm] = useState(blank)
  const [handOver, setHandOver] = useState<{ account: Account; password: string; reset: boolean } | null>(null)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const { user } = useAuth()
  const meSuper = !!accounts?.find(a => a.id === user?.id)?.is_superuser
  useTitle('Accounts')
  const load = () => api.get<Account[]>('accounts/').then(setAccounts).catch(e => setError(e.message))
  useEffect(() => { load(); api.get<Project[]>('projects/?all=1').then(setProjects) }, [])

  const set = (k: keyof typeof blank, v: string | boolean) => setForm({ ...form, [k]: v })
  async function create(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('')
    try {
      const a = await api.post<Account & { password: string }>('accounts/', { ...form, username: form.username.trim(), project: form.project || null })
      setHandOver({ account: a, password: a.password, reset: false }); setCopied(false); setForm(blank); load()
    } catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }
  async function reset(a: Account) {
    if (!confirm(`Give ${a.name} a new first password? The old one stops working at once, and so do their access keys.`)) return
    let r: Account & { password: string }
    try { r = await api.post<Account & { password: string }>(`accounts/${a.id}/reset_password/`, {}) } catch (err) { alert((err as Error).message); return }
    setHandOver({ account: r, password: r.password, reset: true }); setCopied(false); scrollTo({ top: 0, behavior: 'smooth' })
  }
  async function change(a: Account, body: Partial<Account>, ask?: string) {
    if (ask && !confirm(ask)) return
    try { await api.patch(`accounts/${a.id}/`, body); load() } catch (err) { alert((err as Error).message) }
  }
  const message = handOver && `Lab notebook: ${location.origin}\nUser name: ${handOver.account.username}\nFirst password: ${handOver.password}\n` +
    'Change it after logging in: click your name (top right) › Password.'

  return (
    <div className="page">
      <div className="page-head"><h1>Accounts</h1><span className="muted small">{accounts?.filter(a => a.is_active).length ?? '…'} active</span>
        <Link className="button small ghost" to="/feedback">Feedback</Link><Link className="button small ghost" to="/status">Status</Link></div>

      {handOver && (
        <div className="note handover">
          <b>{handOver.reset ? `New first password for ${handOver.account.name}` : `Account made for ${handOver.account.name}`}</b> — send this to them
          (shown only now; they change it after logging in):
          <pre className="handover-text">{message}</pre>
          <button className="small" onClick={async () => { await navigator.clipboard.writeText(message!); setCopied(true) }}>{copied ? 'Copied' : 'Copy the message'}</button>
          <button className="small ghost" onClick={() => setHandOver(null)}>Done</button>
        </div>
      )}

      <form className="card account-form" onSubmit={create}>
        <h2 className="rule-title">New account</h2>
        <div className="account-fields">
          <label>User name<input value={form.username} onChange={e => set('username', e.target.value)} placeholder="carla.dias" autoCapitalize="none" autoCorrect="off" required /></label>
          <label>First name<input value={form.first_name} onChange={e => set('first_name', e.target.value)} placeholder="Carla" /></label>
          <label>Last name<input value={form.last_name} onChange={e => set('last_name', e.target.value)} placeholder="Dias" /></label>
          <label>E-mail<input type="email" value={form.email} onChange={e => set('email', e.target.value)} placeholder="optional" /></label>
          <label>Add to project<select value={form.project} onChange={e => set('project', e.target.value)}>
            <option value="">(none for now)</option>
            {projects.map(p => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}</select></label>
          <label>Role<select value={form.role} disabled={!form.project} onChange={e => set('role', e.target.value)}>
            <option value="member">Member (reads and writes)</option><option value="viewer">Viewer (reads only)</option><option value="owner">Owner</option></select></label>
        </div>
        <label className="inline check"><input type="checkbox" checked={form.demo} onChange={e => set('demo', e.target.checked)} /> Give them a demo project to look around in (a filled-in example entry with HPLC and UV-vis data)</label>
        <label className="inline check"><input type="checkbox" checked={form.is_staff} onChange={e => set('is_staff', e.target.checked)} /> Lab administrator (makes accounts, sees Status)</label>
        {error && <p className="error small">{error}</p>}
        <div><button className="primary" disabled={busy || !form.username.trim()}>{busy ? 'Making…' : 'Make the account'}</button>
          <span className="muted small"> It gets a first password to hand over; nothing is e-mailed.</span></div>
      </form>

      <table className="list accounts">
        <thead><tr><th>Name</th><th>User name</th><th>Projects</th><th>Last login</th><th /></tr></thead>
        <tbody>{(accounts || []).map(a => (
          <tr key={a.id} className={a.is_active ? '' : 'muted'}>
            <td><b>{a.name}</b>{a.is_superuser ? <span className="chip accent" style={{ marginLeft: '.4rem' }} title="Full rights, including the Django admin site: only another superuser can change this account">superuser</span>
              : a.is_staff && <span className="chip accent" style={{ marginLeft: '.4rem' }}>admin</span>}
              {!a.is_active && <span className="chip" style={{ marginLeft: '.4rem' }}>deactivated</span>}
              {a.two_factor && <span className="chip" style={{ marginLeft: '.4rem' }} title="Logs in with a code from an authenticator app too">🔐 two-step</span>}
              {a.blocked > 0 && <span className="chip bad" style={{ marginLeft: '.4rem' }} title="Too many wrong passwords">blocked {a.blocked} min</span>}
              {a.email && <div className="muted small">{a.email}</div>}</td>
            <td className="mono">{a.username}</td>
            <td className="small">{a.projects.map(p => `${p.code} (${p.role})`).join(', ') || <span className="muted">none</span>}</td>
            <td className="muted small">{a.last_login ? formatDate(a.last_login) : 'never'}</td>
            <td className="actions">{a.is_superuser && !meSuper && a.id !== user?.id ? <span className="muted small">changed by a superuser only</span> : <>
              {a.is_active && <button className="small ghost" onClick={() => reset(a)}>New password</button>}
              {a.blocked > 0 && <button className="small" onClick={() => api.post(`accounts/${a.id}/unblock/`, {}).then(load)}>Unblock</button>}
              {a.two_factor && <button className="small ghost" onClick={async () => {
                if (confirm(`Turn off ${a.name}'s two-step login (a lost phone)? They log in with the password alone until they set it up again.`)) { await api.post(`accounts/${a.id}/reset_two_factor/`, {}); load() }
              }}>Reset two-step</button>}
              {a.id === user?.id ? <span className="muted small">you</span> : a.is_active
                ? <button className="small ghost" onClick={() => change(a, { is_active: false }, `Deactivate ${a.name}? They can no longer log in; their entries and signatures stay.`)}>Deactivate</button>
                : <button className="small ghost" onClick={() => change(a, { is_active: true })}>Reactivate</button>}
              {a.is_active && a.id !== user?.id && <button className="small ghost" onClick={() => change(a, { is_staff: !a.is_staff }, a.is_staff ? `Remove ${a.name}'s administrator rights?` : `Make ${a.name} a lab administrator?`)}>
                {a.is_staff ? 'Remove admin' : 'Make admin'}</button>}
            </>}
            </td>
          </tr>
        ))}</tbody>
      </table>
      <p className="muted small">Accounts are never deleted: the notebook's history and signatures refer to them. The full admin site is still at <a href="/admin/">/admin/</a>.</p>
    </div>
  )
}
