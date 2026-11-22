// Supervision (PIs and postdocs): the people below you in your research group, each with what they did lately and
// what waits for you: entries to approve, old drafts not signed, samples without data, an end date coming.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, CATEGORY_NAME, formatDate, type Category } from '../api'
import { useTitle } from '../identity'

interface Ref { id: number; code: string; title: string; day: string }
interface Person {
  id: number; name: string; username: string; category: Category; entries_recent: number; entries: number
  waiting: Ref[]; waiting_count: number; drafts: Ref[]; drafts_count: number
  samples_without_data: { id: number; code: string }[]; samples_without_data_count: number
  last_activity: string | null; last_login: string | null; until: string | null
}
interface Data { people: Person[]; recent_days: number; stale_days: number }

export default function SupervisionPage() {
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')
  const [only, setOnly] = useState(false)
  useTitle('Supervision')
  useEffect(() => { api.get<Data>('supervision/').then(setData).catch(e => setError(e.message)) }, [])
  if (error) return <div className="page"><p className="error">{error}</p></div>
  if (!data) return <div className="page muted">Loading…</div>
  const needs = (p: Person) => p.waiting_count + p.drafts_count + p.samples_without_data_count > 0 || !!p.until
  const people = only ? data.people.filter(needs) : data.people
  const waiting = data.people.reduce((n, p) => n + p.waiting_count, 0)
  return (
    <div className="page">
      <div className="page-head"><h1>Supervision</h1>
        <span className="muted small">{data.people.length} {data.people.length === 1 ? 'person' : 'people'} below you{waiting ? ` · ${waiting} entr${waiting === 1 ? 'y' : 'ies'} to approve` : ''}</span>
        <span className="spacer" /><label className="inline check small"><input type="checkbox" checked={only} onChange={e => setOnly(e.target.checked)} /> only those with something waiting</label></div>
      {people.length === 0 ? <div className="empty small">{only ? 'Nothing waits.' : 'Nobody below you in your group yet.'}</div> : (
        <div className="supervision">{people.map(p => (
          <section key={p.id} className="card super-card">
            <div className="super-head"><b>{p.name}</b> <span className="chip">{CATEGORY_NAME[p.category]}</span>
              {p.until && <span className="chip bad" title="The account's last day">until {formatDate(p.until + 'T12:00')}</span>}
              <span className="spacer" /><span className="muted small">{p.last_activity ? `last entry change ${formatDate(p.last_activity)}` : 'no entries yet'}</span></div>
            <p className="small muted" style={{ margin: '.2rem 0 .5rem' }}>{p.entries_recent} entr{p.entries_recent === 1 ? 'y' : 'ies'} in the last {data.recent_days} days, {p.entries} in all
              {p.last_login ? ` · logged in ${formatDate(p.last_login)}` : ' · never logged in'}</p>
            {p.waiting_count > 0 && <div className="small"><b>✅ To approve ({p.waiting_count}):</b> {p.waiting.map((e, i) => <span key={e.id}>{i > 0 && ', '}<Link to={`/e/${e.id}`}>{e.code} {e.title}</Link></span>)}</div>}
            {p.drafts_count > 0 && <div className="small"><b>✍ Not signed after {data.stale_days} days ({p.drafts_count}):</b> {p.drafts.map((e, i) => <span key={e.id}>{i > 0 && ', '}<Link to={`/e/${e.id}`}>{e.code} {e.title}</Link></span>)}</div>}
            {p.samples_without_data_count > 0 && <div className="small"><b>🧪 Samples without data ({p.samples_without_data_count}):</b> {p.samples_without_data.map((s, i) => <span key={s.id}>{i > 0 && ', '}<Link to={`/s/${s.id}`}>{s.code}</Link></span>)}</div>}
            {!needs(p) && <div className="small muted">Nothing waiting.</div>}
          </section>))}</div>
      )}
      <p className="muted small">Shows the projects you can read (your research group's). Entries to approve are those of undergraduates and visitors, signed and waiting.</p>
    </div>
  )
}
