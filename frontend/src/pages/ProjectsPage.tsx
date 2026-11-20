import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { api, type Project } from '../api'
import { useTitle } from '../identity'
import WeekCard from '../components/WeekCard'

export default function ProjectsPage() {
  const [projects, setProjects] = useState<Project[] | null>(null)
  const [showNew, setShowNew] = useState(false)
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [error, setError] = useState('')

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

  return (
    <div className="page">
      <div className="page-head">
        <h1>Projects</h1>
        <button className={showNew ? '' : 'primary'} onClick={() => setShowNew(v => !v)}>{showNew ? 'Cancel' : '＋ New project'}</button>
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
        <div className="card empty"><div className="big">⚗</div>No projects yet. Create one, or ask a project owner to add you.</div>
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
