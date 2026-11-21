import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, canWrite, type ExperimentListItem, type Project, type User } from '../api'
import { useAuth } from '../auth'
import { useTitle } from '../identity'
import { track } from '../telemetry'

interface Card { id: number; project: number; project_code: string; owner: User; title: string; plan: string; day: string | null; position: number
  template: number | null; repeat_of: number | null; repeat_of_code: string | null; entry: number | null; entry_code: string | null; done_at: string | null }

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const monday = (d: Date) => { const x = new Date(d); x.setHours(12, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x }

/** The plan board: experiments planned for the week as cards, per person. Ideas wait on the left; a card dragged to a
 *  day is planned for it; "Start" (or dropping it on today) makes the entry, with the plan written in. */
export default function PlanPage() {
  const { user } = useAuth()
  const [cards, setCards] = useState<Card[] | null>(null)
  const [projects, setProjects] = useState<Project[]>([])
  const [who, setWho] = useState<'me' | 'all'>('me')
  const [week, setWeek] = useState(() => monday(new Date()))
  const [adding, setAdding] = useState<string | null>(null)                 // the column a new card goes to ('' = ideas)
  const [drag, setDrag] = useState<number | null>(null)
  const navigate = useNavigate()
  useTitle('Plan')
  const load = () => api.get<Card[]>(`plan/?who=${who}`).then(setCards)
  useEffect(() => { load() }, [who])                       // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { api.get<Project[]>('projects/').then(ps => setProjects(ps.filter(p => canWrite(p.my_role) && !p.archived))) }, [])

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => { const d = new Date(week); d.setDate(d.getDate() + i); return ymd(d) }), [week])
  const today = ymd(new Date())
  const columns: { key: string; label: string; sub?: string }[] = [{ key: '', label: 'Ideas', sub: 'not planned yet' },
    ...days.slice(0, 5).map(d => ({ key: d, label: new Date(d + 'T12:00').toLocaleDateString(undefined, { weekday: 'long' }), sub: new Date(d + 'T12:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) })),
    { key: 'weekend', label: 'Weekend', sub: `${new Date(days[5] + 'T12:00').getDate()}–${new Date(days[6] + 'T12:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` }]
  const weekendDay = today === days[6] ? days[6] : days[5]               // a card put on the weekend: today if it is the weekend
  const isToday = (key: string) => key === today || (key === 'weekend' && (today === days[5] || today === days[6]))
  const inColumn = (key: string) => (cards || []).filter(c => (key === '' ? !c.day : key === 'weekend' ? c.day === days[5] || c.day === days[6] : c.day === key))
  const earlier = (cards || []).filter(c => c.day && c.day < days[0] && !c.entry)

  async function moveTo(card: Card, key: string) {
    const day = key === '' ? null : key === 'weekend' ? weekendDay : key
    setCards(l => l && l.map(c => (c.id === card.id ? { ...c, day } : c)))
    await api.patch(`plan/${card.id}/`, { day })
    if (day === today && !card.entry && card.owner.id === user?.id && confirm(`Start “${card.title}” now? It becomes an entry of today with the plan written in.`)) start(card)
  }
  async function start(card: Card) {
    track('plan start')
    const r = await api.post<{ entry: number }>(`plan/${card.id}/start/`, {})
    navigate(`/e/${r.entry}`)
  }
  return (
    <div className="page wide plan-page">
      <div className="page-head"><h1>Plan</h1>
        <button className="small ghost" onClick={() => setWeek(w => { const x = new Date(w); x.setDate(x.getDate() - 7); return x })} aria-label="Previous week">‹</button>
        <button className="small ghost" onClick={() => setWeek(monday(new Date()))}>This week</button>
        <button className="small ghost" onClick={() => setWeek(w => { const x = new Date(w); x.setDate(x.getDate() + 7); return x })} aria-label="Next week">›</button>
        <span className="spacer" />
        <button className={`small ${who === 'me' ? 'primary' : 'ghost'}`} onClick={() => setWho('me')}>Mine</button>
        <button className={`small ${who === 'all' ? 'primary' : 'ghost'}`} onClick={() => setWho('all')}>Everyone</button>
      </div>
      {earlier.length > 0 && <p className="note small">{earlier.length} card{earlier.length === 1 ? '' : 's'} from earlier weeks not started:{' '}
        {earlier.map(c => <button key={c.id} className="link small" onClick={() => moveTo(c, today >= days[0] && today <= days[6] ? today : '')}>{c.title}</button>)} (click to bring to today)</p>}
      <div className="plan-board">
        {columns.map(col => (
          <div key={col.key} className={`plan-col ${isToday(col.key) ? 'today' : ''} ${col.key === '' ? 'ideas' : ''}`}
            onDragOver={e => e.preventDefault()} onDrop={() => { const c = cards?.find(x => x.id === drag); if (c) moveTo(c, col.key); setDrag(null) }}>
            <div className="plan-col-head"><b>{col.label}</b> <span className="muted small">{col.sub}</span></div>
            {inColumn(col.key).map(c => (
              <div key={c.id} className={`plan-card ${c.entry ? 'started' : ''}`} draggable={!c.entry} onDragStart={() => setDrag(c.id)}>
                <div className="plan-title">{c.title}</div>
                <div className="muted small">{c.project_code}{who === 'all' && ` · ${c.owner.name}`}{c.repeat_of_code && ` · repeat of ${c.repeat_of_code}`}</div>
                {c.plan && <div className="plan-text small">{c.plan.slice(0, 160)}{c.plan.length > 160 ? '…' : ''}</div>}
                <div className="plan-actions">
                  {c.entry ? <Link className="small" to={`/e/${c.entry}`}>→ {c.entry_code}</Link>
                    : c.owner.id === user?.id && <button className="small" onClick={() => start(c)}>Start</button>}
                  {!c.entry && <select className="small" value="" aria-label="Move to" onChange={e => e.target.value && moveTo(c, e.target.value === 'ideas' ? '' : e.target.value)}>
                    <option value="">move…</option><option value="ideas">Ideas</option>{days.map(d => <option key={d} value={d}>{new Date(d + 'T12:00').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })}</option>)}</select>}
                  {!c.entry && c.owner.id === user?.id && <button className="link small" onClick={async () => { if (confirm(`Delete the card “${c.title}”?`)) { await api.del(`plan/${c.id}/`); load() } }}>×</button>}
                </div>
              </div>
            ))}
            {projects.length > 0 && (adding === col.key
              ? <NewCard projects={projects} day={col.key === '' ? null : col.key === 'weekend' ? weekendDay : col.key} onDone={() => { setAdding(null); load() }} />
              : <button className="link small plan-add" onClick={() => setAdding(col.key)}>＋ card</button>)}
          </div>
        ))}
      </div>
      {cards?.length === 0 && <p className="muted small">Plan the week's experiments here: ＋ card in a day (or in Ideas), drag cards between days on a computer
        (or "move…" on a phone), and Start one when you begin: it becomes the day's entry with the plan written in.</p>}
    </div>
  )
}

function NewCard({ projects, day, onDone }: { projects: Project[]; day: string | null; onDone: () => void }) {
  const [project, setProject] = useState(String(projects[0]?.id || ''))
  const [title, setTitle] = useState('')
  const [plan, setPlan] = useState('')
  const [repeatOf, setRepeatOf] = useState('')
  const [entries, setEntries] = useState<ExperimentListItem[]>([])
  const [error, setError] = useState('')
  useEffect(() => { if (project) api.get<ExperimentListItem[]>(`experiments/?project=${project}`).then(setEntries) }, [project])
  async function save(e: FormEvent) {
    e.preventDefault(); setError('')
    try { await api.post('plan/', { project: Number(project), title, plan, day, repeat_of: repeatOf ? Number(repeatOf) : null }); onDone() }
    catch (err) { setError((err as Error).message) }
  }
  return (
    <form className="plan-card new" onSubmit={save}>
      <input autoFocus value={title} onChange={e => setTitle(e.target.value)} placeholder="What: Suzuki coupling, 5 g scale" required />
      <select value={project} onChange={e => setProject(e.target.value)} aria-label="Project">{projects.map(p => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}</select>
      <select value={repeatOf} onChange={e => setRepeatOf(e.target.value)} aria-label="Repeat of"><option value="">a new entry</option>
        {entries.map(x => <option key={x.id} value={x.id}>repeat {x.code} {x.title.slice(0, 40)}</option>)}</select>
      <textarea rows={3} value={plan} onChange={e => setPlan(e.target.value)} placeholder="The plan: amounts, conditions, what to check…" />
      {error && <p className="error small">{error}</p>}
      <div><button className="small primary">Add</button> <button type="button" className="small ghost" onClick={onDone}>Cancel</button></div>
    </form>
  )
}
