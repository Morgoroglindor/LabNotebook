import { useEffect, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import StructureSearch from '../components/StructureSearch'
import { CATEGORY_NAME, api, canWrite, formatDate, longDay, timeOf, type AuditEvent, type ExperimentListItem, type ExperimentType, type Member, type Project, type Role, type Sample,
  type User } from '../api'
import { eventLine } from '../components/HistoryPanel'
import { useTitle } from '../identity'
import { DataTab, NewEntryButton, TemplatesTab } from '../components/ProjectTabs'
import ReactionsTab from '../components/ReactionsTab'
import DashboardTab from '../components/DashboardTab'
import ScreeningTab from '../components/ScreeningTab'
import ReferencesTab from '../components/ReferencesTab'
import RouteMap from '../components/RouteMap'
import LCMethodsTab from '../components/LCMethodsTab'

type Tab = 'experiments' | 'dashboard' | 'reactions' | 'screening' | 'route' | 'references' | 'samples' | 'data' | 'methods' | 'structures' | 'templates' | 'history' | 'members'

export default function ProjectPage() {
  const { id } = useParams()
  const [project, setProject] = useState<Project | null>(null)
  const [tab, setTab] = useState<Tab>('experiments')
  // the tabs about reactions (Reactions, Route, Structure search) only where the project makes things: a synthesis entry
  const [synthesis, setSynthesis] = useState(true)
  useEffect(() => {
    if (!project) return
    api.get<ExperimentType[]>(`types/?project=${project.id}`).then(ts => setSynthesis(ts.some(t => t.key === 'synthesis' && (t.entry_count || 0) > 0)))
      .catch(() => setSynthesis(true))
  }, [project?.id])                                           // eslint-disable-line react-hooks/exhaustive-deps
  const [error, setError] = useState('')

  useEffect(() => { api.get<Project>(`projects/${id}/`).then(setProject).catch(e => setError(e.message)) }, [id])
  useTitle(project && `${project.code} ${project.name}`)
  if (error) return <div className="page"><p className="error">{error}</p></div>
  if (!project) return <div className="page muted">Loading…</div>
  const write = canWrite(project.my_role)

  async function rename(field: 'name' | 'description', value: string) {
    value = value.trim()
    if ((field === 'name' && !value) || value === project![field]) return
    try { setProject(await api.patch<Project>(`projects/${project!.id}/`, { [field]: value })) }
    catch (err) { setError((err as Error).message) }
  }

  return (
    <div className="page">
      <div className="crumbs"><Link to="/">Projects</Link> /</div>
      <div className="page-head">
        <h1 className="project-title"><span className="code" style={{ marginRight: '.5rem' }}>{project.code}</span>
          {project.my_role === 'owner' ? (
            <input className="title-input inline" defaultValue={project.name} key={project.name} aria-label="Project name"
              title="Click to rename the project (the code stays: it is in every entry and sample code)"
              onBlur={e => rename('name', e.target.value)} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
          ) : project.name}
        </h1>
        <span className="chip">{project.my_role}</span>{project.group_name && <span className="chip" title="The research group this project belongs to">{project.group_name}</span>}
        <Link className="button small ghost" to={`/p/${project.id}/si`} title="The Supporting Information of a paper or chapter, as one Word file">📑 SI</Link>
        {write && <NewEntryButton project={project} onError={setError} />}
      </div>
      {project.my_role === 'owner' ? (
        <input className="desc-input" defaultValue={project.description} key={`d${project.description}`} placeholder="Add a description of the project…"
          onBlur={e => rename('description', e.target.value)} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
      ) : project.description && <p className="muted" style={{ marginTop: 0 }}>{project.description}</p>}
      <nav className="tabs">
        {([['experiments', `Notebook (${project.experiment_count})`], ['dashboard', 'Dashboard'], ['reactions', 'Reactions'], ['screening', 'Screening'], ['route', 'Route'], ['samples', `Samples (${project.sample_count})`], ['data', 'Data'], ['methods', 'HPLC methods'],
          ['structures', 'Structure search'], ['references', 'References'], ['templates', 'Templates'], ['history', 'History'], ['members', 'Members']] as [Tab, string][])
          .filter(([t]) => synthesis || !['reactions', 'route', 'structures'].includes(t) || tab === t).map(([t, label]) => (
          <button key={t} className={tab === t ? 'tab active' : 'tab'} onClick={() => setTab(t)}>{label}</button>
        ))}
      </nav>
      {tab === 'experiments' && <Notebook project={project} />}
      {tab === 'samples' && <Samples project={project} write={write} />}
      {tab === 'dashboard' && <DashboardTab project={project} />}
      {tab === 'reactions' && <ReactionsTab project={project} />}
      {tab === 'screening' && <ScreeningTab project={project} />}
      {tab === 'route' && <RouteMap project={project} />}
      {tab === 'references' && <ReferencesTab project={project} />}
      {tab === 'data' && <DataTab project={project} />}
      {tab === 'methods' && <LCMethodsTab project={project} />}
      {tab === 'structures' && <StructureSearch projectId={project.id} />}
      {tab === 'templates' && <TemplatesTab project={project} />}
      {tab === 'history' && <ProjectHistory project={project} />}
      {tab === 'members' && <Members project={project} />}
    </div>
  )
}

/** The project's entries as the pages of a notebook: grouped by month and by the day each was started, newest first. */
function Notebook({ project }: { project: Project }) {
  const [items, setItems] = useState<ExperimentListItem[] | null>(null)
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const [who, setWho] = useState('')
  useEffect(() => {
    const t = setTimeout(() => {
      api.get<ExperimentListItem[]>(`experiments/?project=${project.id}&q=${encodeURIComponent(q)}`).then(setItems)
    }, 250)
    return () => clearTimeout(t)
  }, [project.id, q])

  const people = [...new Map((items || []).map(e => [e.created_by.id, e.created_by])).values()]
  const shown = (items || []).filter(e => (!status || (status === 'signed' ? e.locked : e.status === status && !e.locked)) && (!who || String(e.created_by.id) === who))
  const months = new Map<string, Map<string, ExperimentListItem[]>>()
  // days newest first; the pages of one day in their order, as in the notebook
  const ordered = [...shown].sort((a, b) => new Date(b.created_at).toDateString() === new Date(a.created_at).toDateString()
    ? a.number - b.number : +new Date(b.created_at) - +new Date(a.created_at))
  for (const e of ordered) {
    const d = new Date(e.created_at)
    const m = d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
    const day = d.toDateString()
    if (!months.has(m)) months.set(m, new Map())
    const days = months.get(m)!
    days.set(day, [...(days.get(day) || []), e])
  }
  const todayKey = new Date().toDateString()
  const yesterdayKey = new Date(Date.now() - 864e5).toDateString()

  return (
    <>
      <div className="filters">
        <input className="search" placeholder="Search titles, SMILES or InChIKeys…" value={q} onChange={e => setQ(e.target.value)} />
        <select value={status} onChange={e => setStatus(e.target.value)}>
          <option value="">Any status</option><option value="draft">Draft</option><option value="ongoing">Ongoing</option>
          <option value="done">Done (not signed)</option><option value="signed">Signed</option>
        </select>
        <select value={who} onChange={e => setWho(e.target.value)}>
          <option value="">Anyone</option>{people.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
      </div>
      {items === null ? <p className="muted">Loading…</p> : shown.length === 0 ? <div className="empty"><div className="big">📓</div>No entries{q || status || who ? ' match' : ' yet: start one with “New entry for today”'}.</div> : (
        [...months.entries()].map(([month, days]) => (
          <div key={month} className="tl-month">
            <h3 className="tl-month-title">{month}</h3>
            {[...days.entries()].map(([day, entries]) => {
              const d = new Date(entries[0].created_at)
              return (
                <div key={day} className="tl-day">
                  <div className="tl-date">
                    <div className="tl-dnum">{d.getDate()}</div>
                    <div className="tl-dname">{day === todayKey ? 'Today' : day === yesterdayKey ? 'Yesterday' : d.toLocaleDateString(undefined, { weekday: 'short' })}</div>
                  </div>
                  <div className="tl-entries">
                    {entries.map(e => (
                      <Link key={e.id} to={`/e/${e.id}`} className="tl-entry">
                        <div className="tl-line1"><span className="code">{e.code}</span><span className="tl-title">{e.title}</span></div>
                        <div className="tl-line2">
                          <span>{e.created_by.name}</span>
                          <span className={`status ${e.status}`}>{e.status}</span>
                          {e.locked && <span className="chip accent">✍ signed{e.witnessed_by ? ' · witnessed' : ''}</span>}
                          {e.sample_count > 0 && <span>🧪 {e.sample_count}</span>}
                          {e.attachment_count > 0 && <span>📎 {e.attachment_count}</span>}
                          <span className="muted">v{e.version} · changed {formatDate(e.updated_at)}</span>
                        </div>
                      </Link>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
        ))
      )}
    </>
  )
}

/** Everything that happened in the project, by day. */
function ProjectHistory({ project }: { project: Project }) {
  const [events, setEvents] = useState<AuditEvent[] | null>(null)
  useEffect(() => { api.get<AuditEvent[]>(`projects/${project.id}/history/`).then(setEvents) }, [project.id])
  if (!events) return <p className="muted">Loading…</p>
  const days = new Map<string, AuditEvent[]>()
  events.forEach(e => { const k = new Date(e.at).toDateString(); days.set(k, [...(days.get(k) || []), e]) })
  return (
    <div className="card">
      <p className="muted small" style={{ marginTop: 0 }}>Every action in the project, newest first (the last 200). Nothing here can be edited or deleted.</p>
      {[...days.entries()].map(([day, evs]) => (
        <div key={day} className="history-day">
          <div className="history-date">{longDay(evs[0].at)}</div>
          <ul className="history">
            {evs.map(e => (
              <li key={e.id}>
                <span className="when">{timeOf(e.at)}</span><span className="dot">•</span>
                <div className="what">{eventLine(e, true)}{e.experiment && <> · <Link to={`/e/${e.experiment}`}>open</Link></>}</div>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}

function Samples({ project, write }: { project: Project; write: boolean }) {
  const [items, setItems] = useState<Sample[] | null>(null)
  const [name, setName] = useState('')
  const [smiles, setSmiles] = useState('')
  const [error, setError] = useState('')
  const [picked, setPicked] = useState<number[]>([])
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
      {!!items?.length && <div className="row-actions">
        <Link className={`button small ${picked.length ? 'primary' : ''}`} to={`/labels?ids=${(picked.length ? picked : items.map(s => s.id)).join(',')}`}
          title="A sheet of vial labels with QR codes">🏷 Print labels ({picked.length || 'all'})</Link>
        {picked.length > 0 && <button className="small ghost" onClick={() => setPicked([])}>Clear</button>}</div>}
      {items === null ? <p className="muted">Loading…</p> : items.length === 0 ? <p className="muted">No samples yet.</p> : (
        <table className="list">
          <thead><tr><th style={{ width: '1.6rem' }}><input type="checkbox" aria-label="Pick all" checked={picked.length === items.length}
            onChange={e => setPicked(e.target.checked ? items.map(s => s.id) : [])} /></th><th>Code</th><th>Name</th><th>From</th><th>Data files</th></tr></thead>
          <tbody>
            {items.map(s => (
              <tr key={s.id}>
                <td><input type="checkbox" aria-label={`Pick ${s.code}`} checked={picked.includes(s.id)}
                  onChange={e => setPicked(p => (e.target.checked ? [...p, s.id] : p.filter(x => x !== s.id)))} /></td>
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
            <tr key={m.id}><td>{m.user.name} {m.user.category && <span className="chip">{CATEGORY_NAME[m.user.category]}</span>}</td><td className="muted">{m.user.username}</td><td>{m.role}</td>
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
