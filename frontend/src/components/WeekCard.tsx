import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, dataHref } from '../api'

interface Ref { id: number; code: string; title: string; updated_at: string; created_at: string; project: string }
interface Week {
  open: Ref[]; to_sign: Ref[]; witness: (Ref & { asked_at: string })[]; days: number
  comments: { id: number; body: string; author: { name: string }; entry: Ref }[]
  failed: { id: number; name: string; sample: number | null; experiment: number | null; sample_code: string; error: string }[]
}

const when = (s: string) => new Date(s).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

/** "Your week" on the home page: what is open, what waits for a signature or a witness, comments to answer. */
export default function WeekCard() {
  const [w, setW] = useState<Week | null>(null)
  useEffect(() => { api.get<Week>('week/').then(setW) }, [])
  if (!w) return null
  const empty = !w.open.length && !w.to_sign.length && !w.witness.length && !w.comments.length && !w.failed.length
  const col = (title: string, hint: string, items: React.ReactNode[]) => items.length > 0 && (
    <div className="week-col"><div className="week-title">{title} <span className="count">{items.length}</span></div><div className="muted small week-hint">{hint}</div>
      <ul className="refs">{items}</ul></div>
  )
  return (
    <section className="card week">
      <h2 className="rule-title">Your week</h2>
      {empty ? <p className="muted small" style={{ margin: '.3rem 0 0' }}>Nothing waiting: no open entries, signatures, witness requests or comments.</p> : (
        <div className="week-grid">
          {col('To sign', `finished, or started more than ${w.days} days ago`, w.to_sign.map(e => <li key={e.id}><Link to={`/e/${e.id}`}><span className="code">{e.code}</span> {e.title}</Link> <span className="muted small">· {when(e.created_at)}</span></li>))}
          {col('Asked to witness', 'signed entries of others', w.witness.map(e => <li key={e.id}><Link to={`/e/${e.id}`}><span className="code">{e.code}</span> {e.title}</Link></li>))}
          {col('Comments on your entries', 'not resolved yet', w.comments.map(c => <li key={c.id}><Link to={`/e/${c.entry.id}`}><span className="code">{c.entry.code}</span></Link> <b>{c.author.name}</b>: <span className="muted">{c.body}</span></li>))}
          {col('Open entries', 'draft or ongoing', w.open.map(e => <li key={e.id}><Link to={`/e/${e.id}`}><span className="code">{e.code}</span> {e.title}</Link> <span className="muted small">· {when(e.updated_at)}</span></li>))}
          {col('Files not read', 'yours', w.failed.map(d => <li key={d.id}><Link to={dataHref(d.id, d.sample, d.experiment)}>{d.name}</Link> <span className="muted small">· {d.sample_code}</span></li>))}
        </div>
      )}
    </section>
  )
}
