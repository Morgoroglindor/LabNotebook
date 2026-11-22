import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, supervised, type Project } from '../api'
import { useTitle } from '../identity'
import { useAuth } from '../auth'
import WeekCard from '../components/WeekCard'

export default function ProjectsPage() {
  const { user } = useAuth()
  const [projects, setProjects] = useState<Project[] | null>(null)
  const [showNew, setShowNew] = useState(false)
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [demoBusy, setDemoBusy] = useState(false)
  const navigate = useNavigate()

  useTitle('Projects')
  const load = () => api.get<Project[]>('projects/').then(setProjects).catch(e => setError(e.message))
  useEffect(() => { load() }, [])

  async function create(e: FormEvent) {
    e.preventDefault()
    setError('')
    try {
      await api.post('projects/', { code, name })
      setCode(''); setName(''); setShowNew(false)
      load()
    } catch (err) { setError((err as Error).message) }
  }

  async function demo() {
    setDemoBusy(true); setError('')
    try { const p = await api.post<{ id: number }>('demo/', {}); navigate(`/p/${p.id}`) }
    catch (err) { setError((err as Error).message); setDemoBusy(false) }
  }

  return (
    <div className="page">
      <div className="page-head">
        <h1>Projects</h1>
        <Link className="button ghost small" to="/thesis" title="Your chemistry, chapter by chapter, as one Word file">🎓 Thesis</Link>
        <button className="ghost small" disabled={demoBusy} onClick={demo} title="A filled-in example project of your own (an esterification with HPLC and UV-vis data) to try things on">{demoBusy ? 'Making the demo…' : 'Try a demo project'}</button>
        {supervised(user)
          ? <span className="muted small" title="Undergraduates and visitors work in the projects others add them to">projects: made by your PI or graduate students</span>
          : <button className={showNew ? '' : 'primary'} onClick={() => setShowNew(v => !v)}>{showNew ? 'Cancel' : '＋ New project'}</button>}
      </div>
      {showNew && (
        <form className="card row-form" onSubmit={create}>
          <label>Code<input value={code} onChange={e => setCode(e.target.value.toUpperCase())} placeholder="AB" maxLength={12} /></label>
          <label className="grow">Name<input value={name} onChange={e => setName(e.target.value)} placeholder="Betalain synthesis" /></label>
          <button type="submit" className="primary" disabled={!code || !name}>Create</button>
        </form>
      )}
      {error && <p className="error">{error}</p>}
      <WeekCard />
      {projects === null ? <p className="muted">Loading…</p> : projects.length === 0 ? (
        <div className="card empty"><div className="big">⚗</div>No projects yet. Create one, ask a project owner to add you, or <button className="link" onClick={demo}>look around in a demo project</button>.</div>
      ) : (
        <div className="grid">
          {projects.map(p => (
            <Link key={p.id} to={`/p/${p.id}`} className="card project-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="code big">{p.code}</span><span className="chip">{p.my_role}</span></div>
              <div className="title">{p.name}</div>
              {p.description && <div className="muted small">{p.description}</div>}
              <div className="stats muted small"><span><b>{p.experiment_count}</b>experiments</span><span><b>{p.sample_count}</b>samples</span></div>
            </Link>
          ))}
        </div>
      )}
      <footer className="family-foot">
        <img src="/icon.svg" alt="" /> <b>Lab notebook</b> · the group's notebook, with
        <span><i className="dot lc" />LC viewer</span><span><i className="dot xp" />Xpectra</span><span><i className="dot kx" />Kekulex</span> inside
      </footer>
    </div>
  )
}
