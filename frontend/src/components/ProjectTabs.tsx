import type { JSONContent } from '@tiptap/react'
import { Fragment, useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, canWrite, formatDate, formatSize, type Dataset, type Project, type Template } from '../api'
import { useAuth } from '../auth'
import { programOf } from './DatasetView'
import RichText from './RichText'
import { CalibrationsList } from '../pages/CalibrationPage'

/** Templates usable in this project (its own and the lab's): write new ones, see their text, retire old ones. */
export function TemplatesTab({ project }: { project: Project }) {
  const { user } = useAuth()
  const [items, setItems] = useState<Template[] | null>(null)
  const [open, setOpen] = useState<number | null>(null)
  const [draft, setDraft] = useState<{ name: string; description: string; scope: 'project' | 'lab'; body: JSONContent | null } | null>(null)
  const [error, setError] = useState('')
  const load = () => api.get<Template[]>(`templates/?project=${project.id}`).then(setItems)
  useEffect(() => { load() }, [project.id])                  // eslint-disable-line react-hooks/exhaustive-deps

  async function create(e: FormEvent) {
    e.preventDefault()
    if (!draft) return
    try {
      await api.post('templates/', { name: draft.name, description: draft.description, project: draft.scope === 'project' ? project.id : null,
        body: draft.body || { type: 'doc', content: [] } })
      setDraft(null); load()
    } catch (err) { setError((err as Error).message) }
  }

  return (
    <>
      <div className="section-head">
        <p className="muted small" style={{ margin: 0 }}>A template is the starting page of a new entry. Pick one under “New entry for today”, or save an entry as
          one from its page (“save as template”).</p>
        {canWrite(project.my_role) && !draft && <button onClick={() => setDraft({ name: '', description: '', scope: 'project', body: null })}>＋ New template</button>}
      </div>
      {draft && (
        <form className="card" onSubmit={create} style={{ marginBottom: '1rem', display: 'flex', flexDirection: 'column', gap: '.6rem' }}>
          <div className="row-form" style={{ margin: 0 }}>
            <label className="grow">Name<input autoFocus value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} placeholder="HPLC purity check" /></label>
            <label className="grow">Description<input value={draft.description} onChange={e => setDraft({ ...draft, description: e.target.value })} placeholder="What it is for" /></label>
            <label>For<select value={draft.scope} onChange={e => setDraft({ ...draft, scope: e.target.value as 'project' | 'lab' })}>
              <option value="project">this project</option><option value="lab">the whole lab</option></select></label>
          </div>
          <RichText value={{}} onChange={body => setDraft(d => d && { ...d, body })} minHeight={160} />
          {error && <p className="error">{error}</p>}
          <div style={{ display: 'flex', gap: '.5rem' }}><button className="primary" disabled={!draft.name.trim()}>Save template</button>
            <button type="button" className="ghost" onClick={() => setDraft(null)}>Cancel</button></div>
        </form>
      )}
      {items === null ? <p className="muted">Loading…</p> : items.length === 0 ? <div className="empty">No templates yet.</div> : (
        <table className="list">
          <thead><tr><th>Name</th><th>For</th><th>By</th><th>Made</th><th /></tr></thead>
          <tbody>{items.map(t => (
            <Fragment key={t.id}>
              <tr className="clickable" onClick={() => setOpen(open === t.id ? null : t.id)}>
                <td><b>{t.name}</b>{t.description && <span className="muted small"> · {t.description}</span>}</td>
                <td>{t.project ? project.code : <span className="chip accent">whole lab</span>}</td>
                <td>{t.created_by.name}</td><td className="muted">{formatDate(t.created_at)}</td>
                <td style={{ textAlign: 'right' }}>{(t.created_by.id === user?.id || user?.is_staff) &&
                  <button className="small ghost" onClick={async e => { e.stopPropagation(); if (confirm(`Retire the template “${t.name}”? (Entries made from it stay as they are.)`)) { await api.patch(`templates/${t.id}/`, { archived: true }); load() } }}>Retire</button>}</td>
              </tr>
              {open === t.id && <tr><td colSpan={5}><RichText value={t.body} editable={false} /></td></tr>}
            </Fragment>
          ))}</tbody>
        </table>
      )}
    </>
  )
}

/** The "New entry" button with its template menu. */
export function NewEntryButton({ project, onError }: { project: Project; onError: (m: string) => void }) {
  const navigate = useNavigate()
  const [templates, setTemplates] = useState<Template[]>([])
  const [busy, setBusy] = useState(false)
  useEffect(() => { api.get<Template[]>(`templates/?project=${project.id}`).then(setTemplates) }, [project.id])
  async function create(template?: number) {
    setBusy(true)
    try {
      const day = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })   // the user's own date
      const t = templates.find(x => x.id === template)
      const x = await api.post<{ id: number }>('experiments/', { project: project.id, title: t ? `${t.name} · ${day}` : `Experiment of ${day}`,
        ...(template ? { template } : {}) })
      navigate(`/e/${x.id}`)
    } catch (err) { onError((err as Error).message); setBusy(false) }
  }
  return (
    <span className="new-entry">
      <button className="primary" data-shortcut="new-entry" disabled={busy} onClick={() => create()} title="A new page dated today with the usual sections; give it a title there (key: n)">＋ New entry for today</button>
      {templates.length > 0 && (
        <select className="from-template" value="" disabled={busy} onChange={e => e.target.value && create(Number(e.target.value))} title="Start from a template">
          <option value="">from a template…</option>
          {templates.map(t => <option key={t.id} value={t.id}>{t.name}{t.project ? '' : ' (lab)'}</option>)}
        </select>
      )}
    </span>
  )
}

/** Every instrument file of the project, to open or to pick for comparing. */
export function DataTab({ project }: { project: Project }) {
  const navigate = useNavigate()
  const [items, setItems] = useState<Dataset[] | null>(null)
  const [picked, setPicked] = useState<number[]>([])
  const [kind, setKind] = useState('')
  useEffect(() => { api.get<Dataset[]>(`datasets/?project=${project.id}`).then(setItems) }, [project.id])
  const shown = (items || []).filter(d => !kind || (kind === 'lc' ? d.technique === 'lc' : d.technique !== 'lc'))
  return (
    <>
      <CalibrationsList project={project} />
      <div className="filters" style={{ marginTop: '1rem' }}>
        <select value={kind} onChange={e => setKind(e.target.value)}><option value="">All files</option><option value="lc">Chromatograms (LC viewer)</option>
          <option value="xp">Spectra (Xpectra)</option></select>
        <span className="spacer" />
        {picked.length >= 2 && <button className="primary" onClick={() => navigate(`/compare?ids=${picked.join(',')}`)}>Compare {picked.length} files</button>}
        {picked.length > 0 && <button className="ghost" onClick={() => setPicked([])}>Clear</button>}
      </div>
      {items === null ? <p className="muted">Loading…</p> : shown.length === 0 ? <div className="empty">No data files yet.</div> : (
        <table className="list">
          <thead><tr><th /><th>File</th><th>Sample</th><th>Kind</th><th>Key result</th><th>Uploaded</th></tr></thead>
          <tbody>{shown.map(d => {
            const s = d.summary || {}
            const key = d.status !== 'parsed' ? (d.status === 'reading' ? '⏳ being read' : 'not read')
              : s.kind === 'chromatogram' && s.main_peak ? `${s.main_peak.rt.toFixed(2)} min · ${s.main_peak.area_pct.toFixed(1)} %`
              : s.kind === 'spectra' && s.traces?.[0]?.lambda_max ? `λmax ${s.traces[0].lambda_max.toFixed(0)} nm` : ''
            return (
              <tr key={d.id}>
                <td><input type="checkbox" checked={picked.includes(d.id)} onChange={e => setPicked(p => (e.target.checked ? [...p, d.id] : p.filter(x => x !== d.id)))} /></td>
                <td><span className={`app-dot ${programOf(d) || 'none'}`} /><Link to={`/s/${d.sample}?d=${d.id}`}>{d.original_name}</Link></td>
                <td><Link className="code" to={`/s/${d.sample}`}>{d.sample_code}</Link></td>
                <td className="muted">{d.technique_label}</td><td>{key}</td>
                <td className="muted small">{formatSize(d.size)} · {formatDate(d.uploaded_at)}</td>
              </tr>
            )
          })}</tbody>
        </table>
      )}
    </>
  )
}
