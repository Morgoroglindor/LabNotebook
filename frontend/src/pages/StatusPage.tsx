import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, formatDate, formatSize } from '../api'
import { useTitle } from '../identity'

interface Status {
  disk: { total: number; free: number; media: number }; database: { engine: string; size: number }; storage: string
  backups: { last: string; size: number; count: number; age_days: number | null } | null
  counts: Record<string, number>; reading: number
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
