import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import StructureSearch from '../components/StructureSearch'
import { api, canWrite, formatDate, type ExperimentListItem, type Member, type Project, type Role, type Sample, type User } from '../api'

type Tab = 'experiments' | 'samples' | 'structures' | 'members'

export default function ProjectPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [project, setProject] = useState<Project | null>(null)
  const [tab, setTab] = useState<Tab>('experiments')
  const [error, setError] = useState('')
  const [newTitle, setNewTitle] = useState<string | null>(null)

  useEffect(() => { api.get<Project>(`projects/${id}/`).then(setProject).catch(e => setError(e.message)) }, [id])
  if (error) return <div className="page"><p className="error">{error}</p></div>
  if (!project) return <div className="page muted">Loading…</div>
  const write = canWrite(project.my_role)

  async function newExperiment(e: FormEvent) {
    e.preventDefault()
    try {
      const x = await api.post<{ id: number }>('experiments/', { project: project!.id, title: newTitle })
      navigate(`/e/${x.id}`)
    } catch (err) { setError((err as Error).message) }
  }

  return (
    <div className="page">
      <div className="crumbs"><Link to="/">Projects</Link> /</div>
      <div className="page-head">
        <h1><span className="code" style={{ marginRight: '.5rem' }}>{project.code}</span>{project.name}</h1>
        <span className="chip">{project.my_role}</span>
        {write && tab === 'experiments' && newTitle === null && <button className="primary" onClick={() => setNewTitle('')}>＋ New experiment</button>}
      </div>
      {newTitle !== null && tab === 'experiments' && (
        <form className="card row-form" onSubmit={newExperiment}>
          <label className="grow">Title of the new experiment
            <input autoFocus value={newTitle} onChange={e => setNewTitle(e.target.value)} placeholder="Synthesis of betanin methyl ester" /></label>
          <button type="submit" className="primary" disabled={!newTitle.trim()}>Create</button>
          <button type="button" className="ghost" onClick={() => setNewTitle(null)}>Cancel</button>
        </form>
      )}
      <nav className="tabs">
        {([['experiments', `Experiments (${project.experiment_count})`], ['samples', `Samples (${project.sample_count})`],
          ['structures', 'Structure search'], ['members', 'Members']] as [Tab, string][]).map(([t, label]) => (
          <button key={t} className={tab === t ? 'tab active' : 'tab'} onClick={() => setTab(t)}>{label}</button>
        ))}
      </nav>
      {tab === 'experiments' && <Experiments project={project} />}
      {tab === 'samples' && <Samples project={project} write={write} />}
      {tab === 'structures' && <StructureSearch projectId={project.id} />}
      {tab === 'members' && <Members project={project} />}
    </div>
  )
}

function Experiments({ project }: { project: Project }) {
  const [items, setItems] = useState<ExperimentListItem[] | null>(null)
  const [q, setQ] = useState('')
  useEffect(() => {
    const t = setTimeout(() => {
      api.get<ExperimentListItem[]>(`experiments/?project=${project.id}&q=${encodeURIComponent(q)}`).then(setItems)
    }, 250)
    return () => clearTimeout(t)
  }, [project.id, q])

  return (
    <>
      <input className="search" placeholder="Search titles, SMILES or InChIKeys…" value={q} onChange={e => setQ(e.target.value)} />
      {items === null ? <p className="muted">Loading…</p> : items.length === 0 ? <div className="empty"><div className="big">🧪</div>No experiments{q ? ' match' : ' yet'}.</div> : (
        <table className="list">
          <thead><tr><th>Code</th><th>Title</th><th>Status</th><th>By</th><th>Last change</th></tr></thead>
          <tbody>
            {items.map(e => (
              <tr key={e.id}>
                <td><Link to={`/e/${e.id}`} className="code">{e.code}</Link></td>
                <td><Link to={`/e/${e.id}`}>{e.title}</Link></td>
                <td><span className={`status ${e.status}`}>{e.status}</span></td>
                <td>{e.created_by.name}</td>
                <td className="muted">{formatDate(e.updated_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  )
}

function Samples({ project, write }: { project: Project; write: boolean }) {
  const [items, setItems] = useState<Sample[] | null>(null)
  const [name, setName] = useState('')
  const [smiles, setSmiles] = useState('')
  const [error, setError] = useState('')
  const load = () => api.get<Sample[]>(`samples/?project=${project.id}`).then(setItems)
  useEffect(() => { load() }, [project.id])

  async function add(e: FormEvent) {
    e.preventDefault()
    try {
      await api.post('samples/', { project: project.id, name, smiles })
      setName(''); setSmiles(''); load()
    } catch (err) { setError((err as Error).message) }
  }

  return (
    <>
      {write && (
        <form className="card row-form" onSubmit={add}>
          <label className="grow">New sample not made in an experiment (bought, isolated, a standard)
            <input value={name} onChange={e => setName(e.target.value)} placeholder="Betanin standard (Sigma, lot 123)" /></label>
          <label>SMILES (optional)<input value={smiles} onChange={e => setSmiles(e.target.value)} /></label>
          <button type="submit" disabled={!name}>Add</button>
        </form>
      )}
      {error && <p className="error">{error}</p>}
      {items === null ? <p className="muted">Loading…</p> : items.length === 0 ? <p className="muted">No samples yet.</p> : (
        <table className="list">
          <thead><tr><th>Code</th><th>Name</th><th>From</th><th>Data files</th></tr></thead>
          <tbody>
            {items.map(s => (
              <tr key={s.id}>
                <td><Link to={`/s/${s.id}`} className="code">{s.code}</Link></td>
                <td><Link to={`/s/${s.id}`}>{s.name || <span className="muted">(no name)</span>}</Link></td>
                <td>{s.experiment ? <Link to={`/e/${s.experiment}`}>{s.experiment_code}</Link> : <span className="muted">project</span>}</td>
                <td>{s.dataset_count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  )
}

function Members({ project }: { project: Project }) {
  const [members, setMembers] = useState<Member[]>([])
  const [users, setUsers] = useState<User[]>([])
  const [username, setUsername] = useState('')
  const [role, setRole] = useState<Role>('member')
  const [error, setError] = useState('')
  const owner = project.my_role === 'owner'
  const load = () => api.get<Member[]>(`projects/${project.id}/members/`).then(setMembers)
  useEffect(() => { load(); if (owner) api.get<User[]>('users/').then(setUsers) }, [project.id])

  async function add(e: FormEvent) {
    e.preventDefault()
    setError('')
    try { await api.post(`projects/${project.id}/members/`, { username, role }); setUsername(''); load() }
    catch (err) { setError((err as Error).message) }
  }
  async function remove(m: Member) {
    if (!confirm(`Remove ${m.user.name} from ${project.code}?`)) return
    await api.del(`projects/${project.id}/members/`, { id: m.id }); load()
  }

  const outside = users.filter(u => !members.some(m => m.user.id === u.id))
  return (
    <>
      <table className="list">
        <thead><tr><th>Name</th><th>User</th><th>Role</th>{owner && <th />}</tr></thead>
        <tbody>
          {members.map(m => (
            <tr key={m.id}><td>{m.user.name}</td><td className="muted">{m.user.username}</td><td>{m.role}</td>
              {owner && <td><button className="ghost small" onClick={() => remove(m)}>Remove</button></td>}</tr>
          ))}
        </tbody>
      </table>
      {owner && (
        <form className="card row-form" onSubmit={add}>
          <label className="grow">Add a person
            <select value={username} onChange={e => setUsername(e.target.value)}>
              <option value="">Choose…</option>
              {outside.map(u => <option key={u.id} value={u.username}>{u.name} ({u.username})</option>)}
            </select></label>
          <label>Role
            <select value={role} onChange={e => setRole(e.target.value as Role)}>
              <option value="member">Member (reads and writes)</option>
              <option value="viewer">Viewer (reads only)</option>
              <option value="owner">Owner (also manages members)</option>
            </select></label>
          <button type="submit" disabled={!username}>Add</button>
        </form>
      )}
      {error && <p className="error">{error}</p>}
      <p className="muted small">New accounts are made by a lab administrator on the Admin page.</p>
    </>
  )
}
