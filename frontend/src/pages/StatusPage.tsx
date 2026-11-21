import { Fragment, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, formatDate, formatSize } from '../api'
import { useTitle } from '../identity'

interface Status {
  disk: { total: number; free: number; media: number }; database: { engine: string; size: number }; storage: string
  backups: { last: string; size: number; count: number; age_days: number | null } | null
  counts: Record<string, number>; reading: number
  addresses: { kind: 'tunnel' | 'lan' | 'domain'; url: string; label: string }[]
  logins: { failed_24h: number; blocked: string[]; recent: { at: string; username: string; ok: boolean; reason: string; ip: string; browser: string }[] }
  failed: { id: number; name: string; sample: number; sample_code: string; error: string; at: string }[]
}

/** For lab administrators: is the notebook healthy? Disk, database, backups, uploads that could not be read. */
export default function StatusPage() {
  const [s, setS] = useState<Status | null>(null)
  const [error, setError] = useState('')
  useTitle('Status')
  useEffect(() => { api.get<Status>('status/').then(setS).catch(e => setError(e.message)) }, [])
  if (error) return <div className="page"><p className="error">{error}</p></div>
  if (!s) return <div className="page muted">Loading…</div>
  const freePct = (100 * s.disk.free) / s.disk.total
  const backupOk = s.backups && (s.backups.age_days ?? 99) <= 1
  return (
    <div className="page">
      <div className="page-head"><h1>Status</h1><Link className="button small" to="/accounts">Accounts</Link><Link className="button small" to="/feedback">Feedback</Link><a className="button small ghost" href="/admin/">Admin site</a></div>
      <div className="grid">
        <div className={`card stat ${freePct < 10 ? 'bad' : ''}`}><div className="muted small">Disk free</div><div className="big-num">{formatSize(s.disk.free)}</div>
          <div className="muted small">{freePct.toFixed(0)} % of {formatSize(s.disk.total)} · files {formatSize(s.disk.media)} ({s.storage})</div></div>
        <div className="card stat"><div className="muted small">Database</div><div className="big-num">{formatSize(s.database.size)}</div><div className="muted small">{s.database.engine}</div></div>
        <div className={`card stat ${backupOk ? '' : 'bad'}`}><div className="muted small">Last backup</div>
          <div className="big-num">{s.backups ? s.backups.last : 'none found'}</div>
          <div className="muted small">{s.backups ? `${formatSize(s.backups.size)} · ${s.backups.count} kept${s.backups.age_days != null ? ` · ${s.backups.age_days} day(s) ago` : ''}` : 'Run deploy/backup.sh from cron (see the README).'}</div></div>
        <div className="card stat"><div className="muted small">Records</div><div className="big-num">{s.counts.entries} entries</div>
          <div className="muted small">{s.counts.projects} projects · {s.counts.datasets} data files · {s.counts.users} people · {s.counts.events} history events</div></div>
      </div>
      <Addresses list={s.addresses} />
      <Logins l={s.logins} />
      <Integrity />
      <BrowserErrors />
      <Usage />
      <section className="card" style={{ marginTop: '1rem' }}>
        <h2 className="rule-title">Files that could not be read {s.reading > 0 && <span className="muted small">· {s.reading} being read now</span>}</h2>
        {s.failed.length === 0 ? <p className="muted small">None.</p> : (
          <table className="list compact"><thead><tr><th>File</th><th>Sample</th><th>Why</th><th>Uploaded</th></tr></thead>
            <tbody>{s.failed.map(d => <tr key={d.id}><td><Link to={`/s/${d.sample}?d=${d.id}`}>{d.name}</Link></td><td className="code">{d.sample_code}</td>
              <td className="small">{d.error}</td><td className="muted small">{formatDate(d.at)}</td></tr>)}</tbody></table>
        )}
      </section>
    </div>
  )
}

/** Where people can open the notebook: the public test link first, with a button to copy it for the testers. */
function Addresses({ list }: { list: Status['addresses'] }) {
  const [copied, setCopied] = useState('')
  const copy = (url: string) => navigator.clipboard?.writeText(url).then(() => { setCopied(url); setTimeout(() => setCopied(''), 2000) })
  const hasTunnel = list.some(a => a.kind === 'tunnel')
  return (
    <section className="card" style={{ marginTop: '1rem' }}>
      <h2 className="rule-title">Addresses</h2>
      <table className="list compact addresses"><tbody>
        {list.map(a => (
          <tr key={a.kind}><td className="small">{a.label}</td>
            <td><a href={a.url} target="_blank" rel="noreferrer" className="code">{a.url}</a></td>
            <td><button className="small ghost" onClick={() => copy(a.url)}>{copied === a.url ? 'Copied' : 'Copy'}</button></td></tr>
        ))}
      </tbody></table>
      {!hasTunnel && <p className="muted small">No public test link is open. On the notebook's PC: <code>tools\lan\tunnel.ps1</code>.</p>}
    </section>
  )
}

const REASON: Record<string, string> = { password: 'wrong password', code: 'wrong code', blocked: 'refused: too many wrong tries', unblocked: 'unblocked by an administrator' }

/** Who logged in, from where, and the tries that failed: on a notebook reachable from the internet, worth a look. */
function Logins({ l }: { l: Status['logins'] }) {
  const [all, setAll] = useState(false)
  const shown = all ? l.recent : l.recent.slice(0, 12)
  return (
    <section className="card" style={{ marginTop: '1rem' }}>
      <h2 className="rule-title">Logins <span className="muted small">· {l.failed_24h} wrong tr{l.failed_24h === 1 ? 'y' : 'ies'} in the last 24 h
        {l.blocked.length > 0 && <> · <span className="error">blocked now: {l.blocked.join(', ')}</span> (unblock on Accounts)</>}</span></h2>
      {l.recent.length === 0 ? <p className="muted small">None yet.</p> : (
        <table className="list compact"><thead><tr><th>When</th><th>User name</th><th /><th>From</th><th>Browser</th></tr></thead>
          <tbody>{shown.map((a, i) => (
            <tr key={i} className={a.ok ? '' : 'login-bad'}>
              <td className="muted small">{formatDate(a.at)}</td><td className="mono">{a.username}</td>
              <td className="small">{a.ok ? (a.reason === 'unblocked' ? REASON.unblocked : '✓ logged in') : `✗ ${REASON[a.reason] || a.reason}`}</td>
              <td className="mono small">{a.ip}</td><td className="small muted">{a.browser}</td>
            </tr>))}</tbody></table>
      )}
      {l.recent.length > 12 && <button className="link small" onClick={() => setAll(!all)}>{all ? 'Fewer' : `All ${l.recent.length}`}</button>}
      <p className="muted small">Five wrong tries for an account (or twenty from one address) within 15 minutes block it for the rest of those 15 minutes, and administrators are told.
        Two-step login (on each person's account page) keeps a guessed password from being enough.</p>
    </section>
  )
}

interface Check { at: string; by: string; checked: number; size: number; seconds: number; problems: { kind: string; id: number; name: string; code: string; problem: string }[] }

/** Every stored file hashed again and compared with the SHA-256 recorded at upload: nothing changed or went missing. */
function Integrity() {
  const [checks, setChecks] = useState<Check[] | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { api.get<Check[]>('integrity/').then(setChecks) }, [])
  const last = checks?.[0]
  async function run() { setBusy(true); try { const c = await api.post<Check>('integrity/', {}); setChecks(l => [c, ...(l || [])]) } finally { setBusy(false) } }
  return (
    <section className="card" style={{ marginTop: '1rem' }}>
      <div className="section-head"><h2 className="rule-title">Files unchanged?</h2>
        <button className="small" disabled={busy} onClick={run}>{busy ? 'Checking every file…' : 'Check all files now'}</button></div>
      {!last ? <p className="muted small">Not checked yet. The check reads every data file, entry file and signed archive and compares it with the fingerprint (SHA-256) recorded when it was stored.</p> : <>
        <p className={last.problems.length ? 'error' : 'ok'}>{last.problems.length ? `✗ ${last.problems.length} problem${last.problems.length === 1 ? '' : 's'}` : '✓ All files as stored'}
          <span className="muted small"> · {last.checked} files, {formatSize(last.size)}, checked {formatDate(last.at)} by {last.by} in {last.seconds.toFixed(1)} s</span></p>
        {last.problems.length > 0 && <table className="list compact"><tbody>{last.problems.map((p, i) => (
          <tr key={i}><td className="code">{p.code}</td><td>{p.name}</td><td className="error small">{p.problem}</td></tr>))}</tbody></table>}
      </>}
    </section>
  )
}

interface ErrorItem { id: number; message: string; stack: string; page: string; count: number; users: string[]; browser: string; first_seen: string; last_seen: string }

/** Errors in people's browsers, sent by the page itself: bugs testers may not think to report. */
function BrowserErrors() {
  const [list, setList] = useState<ErrorItem[] | null>(null)
  const [open, setOpen] = useState<number | null>(null)
  const load = () => api.get<ErrorItem[]>('errors/').then(setList)
  useEffect(() => { load() }, [])
  if (!list) return null
  return (
    <section className="card" style={{ marginTop: '1rem' }}>
      <h2 className="rule-title">Errors in browsers <span className="muted small">· sent by the page when something breaks</span></h2>
      {list.length === 0 ? <p className="muted small">None open.</p> : (
        <table className="list compact"><thead><tr><th>Error</th><th>Page</th><th>Times</th><th>Who</th><th>Last</th><th /></tr></thead>
          <tbody>{list.map(e => <Fragment key={e.id}>
            <tr><td><button className="link small" onClick={() => setOpen(open === e.id ? null : e.id)}>{e.message.slice(0, 120)}</button></td>
              <td className="mono small">{e.page}</td><td>{e.count}</td><td className="small">{e.users.join(', ')}<div className="muted">{e.browser}</div></td>
              <td className="small muted">{formatDate(e.last_seen)}</td>
              <td><button className="small ghost" onClick={async () => { await api.post(`errors/${e.id}/fixed/`, {}); load() }} title="Hide it until it happens again">Fixed</button></td></tr>
            {open === e.id && <tr><td colSpan={6}><pre className="stack">{e.stack}</pre></td></tr>}
          </Fragment>)}</tbody></table>
      )}
    </section>
  )
}

/** Which features are used, and by how many people: counts only, never what was written or opened. */
function Usage() {
  const [days, setDays] = useState(30)
  const [u, setU] = useState<{ people: number; features: { feature: string; uses: number; people: number }[] } | null>(null)
  useEffect(() => { api.get<typeof u>(`usage/?days=${days}`).then(setU) }, [days])
  if (!u) return null
  const max = Math.max(1, ...u.features.map(f => f.uses))
  return (
    <section className="card" style={{ marginTop: '1rem' }}>
      <div className="section-head"><h2 className="rule-title">What is used <span className="muted small">· {u.people} people</span></h2>
        <select value={days} onChange={e => setDays(Number(e.target.value))}>{[7, 30, 90].map(d => <option key={d} value={d}>last {d} days</option>)}</select></div>
      {u.features.length === 0 ? <p className="muted small">Nothing counted yet.</p> : (
        <table className="list compact usage"><tbody>{u.features.map(f => (
          <tr key={f.feature}><td className="small">{f.feature}</td>
            <td style={{ width: '50%' }}><span className="usage-bar" style={{ width: `${(100 * f.uses) / max}%` }} /></td>
            <td className="small">{f.uses}</td><td className="small muted">{f.people} {f.people === 1 ? 'person' : 'people'}</td></tr>))}</tbody></table>
      )}
      <p className="muted small" style={{ margin: 0 }}>Counted per person and day: which pages and tools are opened, never what is written in them.</p>
    </section>
  )
}
