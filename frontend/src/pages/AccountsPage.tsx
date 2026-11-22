import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { api, CATEGORIES, CATEGORY_NAME, formatDate, MANAGED, type Category, type Project, type ResearchGroup } from '../api'
import { useTitle } from '../identity'
import { useAuth } from '../auth'

interface Account {
  id: number; username: string; first_name: string; last_name: string; email: string; name: string
  is_staff: boolean; is_active: boolean; is_superuser: boolean; category: Category; until: string | null; group: number | null; last_login: string | null; date_joined: string; two_factor: boolean; blocked: number
  projects: { id: number; code: string; role: string }[]
}
const blank = { username: '', first_name: '', last_name: '', email: '', category: 'graduate' as Category, until: '', group: '', project: '', role: 'member', demo: true }

/** For lab administrators: make accounts (with a first password to hand over), give each a category (Admin > PI >
 * … > Visitor), an end date for visitors, reset passwords, deactivate people who left. Their entries, signatures and
 * history stay. A PI or lab manager sees and manages the accounts of the positions below them only. */
export default function AccountsPage() {
  const [accounts, setAccounts] = useState<Account[] | null>(null)
  const [projects, setProjects] = useState<Project[]>([])
  const [groups, setGroups] = useState<ResearchGroup[]>([])
  const loadGroups = () => api.get<ResearchGroup[]>('groups/').then(setGroups)
  const [form, setForm] = useState(blank)
  const [handOver, setHandOver] = useState<{ account: Account; password: string; reset: boolean } | null>(null)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const { user } = useAuth()
  const meSuper = !!accounts?.find(a => a.id === user?.id)?.is_superuser
  const admin = !!user?.is_staff
  const giveable = CATEGORIES.filter(([c]) => admin || MANAGED.includes(c))
  useTitle('Accounts')
  const load = () => api.get<Account[]>('accounts/').then(setAccounts).catch(e => setError(e.message))
  useEffect(() => { load(); loadGroups(); api.get<Project[]>(admin ? 'projects/?all=1' : 'projects/').then(setProjects) }, [])   // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k: keyof typeof blank, v: string | boolean) => setForm({ ...form, [k]: v })
  async function create(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('')
    try {
      const a = await api.post<Account & { password: string }>('accounts/', { ...form, username: form.username.trim(), project: form.project || null, until: form.until || null, group: form.group || null })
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
        {admin && <><Link className="button small ghost" to="/feedback">Feedback</Link><Link className="button small ghost" to="/status">Status</Link></>}</div>
      {!admin && <p className="note small">You make and look after the accounts of the positions below yours (Postdoc, Graduate, Technician,
        Undergraduate, Visitor): new accounts, new passwords, two-step login, blocks and end dates. Administrators, PIs, lab managers and deactivating
        accounts are for the lab administrators.</p>}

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
          {admin && groups.length > 0 && <label>Research group<select value={form.group} onChange={e => set('group', e.target.value)}>
            <option value="">(none: the whole lab)</option>{groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>}
          <label>Add to project<select value={form.project} onChange={e => set('project', e.target.value)}>
            <option value="">(none for now)</option>
            {projects.map(p => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}</select></label>
          <label>Role<select value={form.role} disabled={!form.project} onChange={e => set('role', e.target.value)}>
            <option value="member">Member (reads and writes)</option><option value="viewer">Viewer (reads only)</option><option value="owner">Owner</option></select></label>
        </div>
        <label className="inline check"><input type="checkbox" checked={form.demo} onChange={e => set('demo', e.target.checked)} /> Give them a demo project to look around in (a filled-in example entry with HPLC and UV-vis data)</label>
        <label>Category <select value={form.category} onChange={e => set('category', e.target.value)}>
          {giveable.map(([c, l]) => <option key={c} value={c}>{l}</option>)}</select>
          <span className="muted small"> what each may do: the <Link to="/guide">Guide</Link></span></label>
        <label>Last day <input type="date" value={form.until} onChange={e => set('until', e.target.value)} />
          <span className="muted small"> optional, for visitors: the account stops logging in after it</span></label>
        {error && <p className="error small">{error}</p>}
        <div><button className="primary" disabled={busy || !form.username.trim()}>{busy ? 'Making…' : 'Make the account'}</button>
          <span className="muted small"> It gets a first password to hand over; nothing is e-mailed.</span></div>
      </form>

      <table className="list accounts">
        <thead><tr><th>Name</th><th>User name</th><th>Projects</th><th>Last login</th><th /></tr></thead>
        <tbody>{(accounts || []).map(a => (
          <tr key={a.id} className={a.is_active ? '' : 'muted'}>
            <td><b>{a.name}</b>{a.is_superuser ? <span className="chip accent" style={{ marginLeft: '.4rem' }} title="Full rights, including the Django admin site: only another superuser can change this account">superuser</span>
              : <span className={`chip${a.is_staff ? ' accent' : ''}`} style={{ marginLeft: '.4rem' }}>{CATEGORY_NAME[a.category]}</span>}
              {a.until && <span className={`chip${a.until < new Date().toISOString().slice(0, 10) ? ' bad' : ''}`} style={{ marginLeft: '.4rem' }}
                title="The last day this account may log in">until {formatDate(a.until + 'T12:00')}</span>}
              {!a.is_active && <span className="chip" style={{ marginLeft: '.4rem' }}>deactivated</span>}
              {a.two_factor && <span className="chip" style={{ marginLeft: '.4rem' }} title="Logs in with a code from an authenticator app too">🔐 two-step</span>}
              {a.blocked > 0 && <span className="chip bad" style={{ marginLeft: '.4rem' }} title="Too many wrong passwords">blocked {a.blocked} min</span>}
              {a.email && <div className="muted small">{a.email}</div>}</td>
            <td className="mono">{a.username}</td>
            <td className="small">{a.projects.map(p => `${p.code} (${p.role})`).join(', ') || <span className="muted">none</span>}
              {groups.length > 0 && (admin && !a.is_superuser
                ? <div><select className="small" aria-label={`Research group of ${a.name}`} value={a.group ?? ''} onChange={e => change(a, { group: e.target.value ? Number(e.target.value) : null })}>
                    <option value="">no group</option>{groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div>
                : a.group && <div className="muted">{groups.find(g => g.id === a.group)?.name}</div>)}</td>
            <td className="muted small">{a.last_login ? formatDate(a.last_login) : 'never'}</td>
            <td className="actions">{a.is_superuser && !meSuper && a.id !== user?.id ? <span className="muted small">changed by a superuser only</span> : <>
              {a.is_active && <button className="small ghost" onClick={() => reset(a)}>New password</button>}
              {a.blocked > 0 && <button className="small" onClick={() => api.post(`accounts/${a.id}/unblock/`, {}).then(load)}>Unblock</button>}
              {a.two_factor && <button className="small ghost" onClick={async () => {
                if (confirm(`Turn off ${a.name}'s two-step login (a lost phone)? They log in with the password alone until they set it up again.`)) { await api.post(`accounts/${a.id}/reset_two_factor/`, {}); load() }
              }}>Reset two-step</button>}
              {a.id === user?.id ? <span className="muted small">you</span> : <>
                {a.is_active && giveable.some(([c]) => c === a.category) && <select className="small" aria-label={`Category of ${a.name}`} value={a.category}
                  onChange={e => change(a, { category: e.target.value as Category }, `Make ${a.name} ${CATEGORY_NAME[e.target.value as Category]}?`)}>
                  {giveable.map(([c, l]) => <option key={c} value={c}>{l}</option>)}</select>}
                {a.is_active && giveable.some(([c]) => c === a.category) && <button className="small ghost" title="The last day the account may log in (for visitors)"
                  onClick={() => { const v = prompt(`Last day for ${a.name} (YYYY-MM-DD; empty: no end)`, a.until || ''); if (v !== null) change(a, { until: v.trim() || null }) }}>
                  {a.until ? 'Change end date' : 'End date'}</button>}
                {a.is_active && giveable.some(([c]) => c === a.category) && a.projects.some(p => p.role === 'owner') && <button className="small ghost"
                  title="Make someone else owner of the projects this person owns (when they leave)"
                  onClick={async () => {
                    const to = prompt(`Who takes over ${a.name}'s projects (${a.projects.filter(p => p.role === 'owner').map(p => p.code).join(', ')})? Their user name:`)
                    if (!to?.trim()) return
                    try { const r = await api.post<{ handed_over: string[] }>(`accounts/${a.id}/hand_over/`, { to: to.trim() }); alert(`${r.handed_over.join(', ')} now also owned by ${to.trim()}.`); load() }
                    catch (err) { alert((err as Error).message) }
                  }}>Hand over</button>}
                {admin && (a.is_active
                  ? <button className="small ghost" onClick={() => change(a, { is_active: false }, `Deactivate ${a.name}? They can no longer log in; their entries and signatures stay.`)}>Deactivate</button>
                  : <button className="small ghost" onClick={() => change(a, { is_active: true })}>Reactivate</button>)}</>}
            </>}
            </td>
          </tr>
        ))}</tbody>
      </table>
      {admin && <Groups groups={groups} projects={projects} onChanged={() => { loadGroups(); load() }} />}
      <p className="muted small">Accounts are never deleted: the notebook's history and signatures refer to them. The full admin site is still at <a href="/admin/">/admin/</a>.</p>
    </div>
  )
}

/** Research groups (administrators): when several groups share the notebook, each PI and postdoc reads their group's
 *  projects, and each PI and lab manager looks after their group's accounts. People are put in a group on their row. */
function Groups({ groups, projects, onChanged }: { groups: ResearchGroup[]; projects: Project[]; onChanged: () => void }) {
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const inGroup = new Map(groups.flatMap(g => g.projects.map(p => [p.id, g.id] as [number, number])))
  async function run(f: () => Promise<unknown>) {
    setError('')
    try { await f(); onChanged() } catch (err) { setError((err as Error).message) }
  }
  return (
    <section className="card groups-card">
      <h2 className="rule-title">Research groups</h2>
      <p className="muted small">Only when several groups share the notebook. A PI or postdoc in a group reads that group's projects (and those in no group);
        a PI or lab manager in a group looks after that group's accounts. New projects join their maker's group. With no groups, the whole lab is one.</p>
      <form className="row-form" onSubmit={e => { e.preventDefault(); run(() => api.post('groups/', { name: name.trim() })).then(() => setName('')) }}>
        <input value={name} onChange={e => setName(e.target.value)} placeholder="Lima group" aria-label="New group's name" />
        <button disabled={!name.trim()}>＋ Make a group</button></form>
      {error && <p className="error small">{error}</p>}
      {groups.map(g => (
        <div key={g.id} className="group-row">
          <b>{g.name}</b> <span className="muted small">{g.people} {g.people === 1 ? 'person' : 'people'} · {g.projects.map(p => p.code).join(', ') || 'no projects'}</span>
          <span className="spacer" />
          <button className="small ghost" onClick={() => { const v = prompt('New name', g.name); if (v && v.trim() !== g.name) run(() => api.patch(`groups/${g.id}/`, { name: v.trim() })) }}>Rename</button>
          <button className="small ghost" onClick={() => { if (confirm(`Remove ${g.name}? Its people and projects stay, in no group.`)) run(() => api.del(`groups/${g.id}/`)) }}>Remove</button>
        </div>))}
      {groups.length > 0 && <table className="list small">
        <thead><tr><th>Project</th><th>Group</th></tr></thead>
        <tbody>{projects.map(p => (
          <tr key={p.id}><td>{p.code} · {p.name}</td><td>
            <select className="small" aria-label={`Group of ${p.code}`} value={inGroup.get(p.id) ?? ''}
              onChange={e => run(() => api.post('groups/project/', { project: p.id, group: e.target.value || null }))}>
              <option value="">no group</option>{groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></td></tr>))}</tbody>
      </table>}
    </section>
  )
}
