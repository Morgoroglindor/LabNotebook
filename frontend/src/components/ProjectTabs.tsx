import type { JSONContent } from '@tiptap/react'
import { Fragment, useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, dataHref, canWrite, formatDate, formatSize, managesAccounts, type Dataset, type ExperimentListItem, type ExperimentType, type Project, type Template } from '../api'
import ResultsTable from './ResultsTable'
import { KindUpload } from './EntryData'
import TypeEditor from './TypeEditor'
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
  const [types, setTypes] = useState<ExperimentType[]>([])
  // the kind of experiment a new entry is: the last one chosen in this project (a synthesis at first)
  const [kind, setKind] = useState(() => localStorage.getItem(`nb-entry-type:${project.id}`) || 'synthesis')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    api.get<Template[]>(`templates/?project=${project.id}`).then(setTemplates)
    api.get<ExperimentType[]>(`types/?project=${project.id}`).then(ts => setTypes(ts.filter(t => !t.archived))).catch(() => setTypes([]))
  }, [project.id])
  const chosen = types.find(t => String(t.id) === kind || t.key === kind)
  async function create(template?: number) {
    setBusy(true)
    try {
      const day = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })   // the user's own date
      const t = templates.find(x => x.id === template)
      const x = await api.post<{ id: number }>('experiments/', { project: project.id, title: t ? `${t.name} · ${day}` : `Experiment of ${day}`,
        ...(template ? { template } : {}), ...(chosen ? { type: chosen.id } : {}) })
      navigate(`/e/${x.id}`)
    } catch (err) { onError((err as Error).message); setBusy(false) }
  }
  return (
    <span className="new-entry">
      {types.length > 0 && <select className="entry-type" value={chosen ? String(chosen.id) : ''} disabled={busy} aria-label="Kind of experiment"
        title="What kind of experiment the new entry is: its sections and results table"
        onChange={e => { setKind(e.target.value); localStorage.setItem(`nb-entry-type:${project.id}`, e.target.value) }}>
        {types.map(t => <option key={t.id} value={t.id}>{t.icon} {t.name}</option>)}</select>}
      <button className="primary" data-shortcut="new-entry" disabled={busy} onClick={() => create()} title="A new page dated today, with its kind's sections; give it a title there (key: n)">＋ New entry for today</button>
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
/** The project's data files: all of them, or those of the entries of one experiment type (its tab). */
function DataFiles({ project, type, reload = 0 }: { project: Project; type?: ExperimentType; reload?: number }) {
  const navigate = useNavigate()
  const [items, setItems] = useState<Dataset[] | null>(null)
  const [picked, setPicked] = useState<number[]>([])
  const [kind, setKind] = useState('')
  const [ofType, setOfType] = useState<Set<number> | null>(null)     // the entries of this kind
  useEffect(() => { api.get<Dataset[]>(`datasets/?project=${project.id}`).then(setItems) }, [project.id, reload])
  useEffect(() => {
    if (!type) { setOfType(null); return }
    api.get<ExperimentListItem[]>(`experiments/?project=${project.id}`).then(es => setOfType(new Set(es.filter(e => e.type === type.id).map(e => e.id))))
  }, [project.id, type?.id, reload])                           // eslint-disable-line react-hooks/exhaustive-deps
  const shown = (items || []).filter(d => (!kind || (kind === 'lc' ? d.technique === 'lc' : d.technique !== 'lc')) && (!ofType || ofType.has(d.experiment ?? -1)))
  return (
    <>
      {!type && <CalibrationsList project={project} />}
      <div className="filters" style={{ marginTop: '1rem' }}>
        <select value={kind} onChange={e => setKind(e.target.value)}><option value="">All files</option><option value="lc">Chromatograms (LC viewer)</option>
          <option value="xp">Spectra (Xpectra)</option></select>
        <span className="spacer" />
        {picked.length >= 2 && <button className="primary" onClick={() => navigate(`/compare?ids=${picked.join(',')}`)}>Compare {picked.length} files</button>}
        {picked.length > 0 && <button className="ghost" onClick={() => setPicked([])}>Clear</button>}
      </div>
      {items === null ? <p className="muted">Loading…</p> : shown.length === 0 ? <div className="empty">{type ? `No data files of ${type.name} entries yet: they come with the samples of its entries.` : 'No data files yet.'}</div> : (
        <table className="list">
          <thead><tr><th /><th>File</th><th>Entry · sample</th><th>Kind</th><th>Key result</th><th>Uploaded</th></tr></thead>
          <tbody>{shown.map(d => {
            const s = d.summary || {}
            const key = d.status !== 'parsed' ? (d.status === 'reading' ? '⏳ being read' : 'not read')
              : s.kind === 'chromatogram' && s.main_peak ? `${s.main_peak.rt.toFixed(2)} min · ${s.main_peak.area_pct.toFixed(1)} %`
              : s.kind === 'spectra' && s.traces?.[0]?.lambda_max ? `λmax ${s.traces[0].lambda_max.toFixed(0)} nm` : ''
            return (
              <tr key={d.id}>
                <td><input type="checkbox" checked={picked.includes(d.id)} onChange={e => setPicked(p => (e.target.checked ? [...p, d.id] : p.filter(x => x !== d.id)))} /></td>
                <td><span className={`app-dot ${programOf(d) || 'none'}`} /><Link to={dataHref(d.id, d.sample, d.experiment)}>{d.original_name}</Link></td>
                <td>{d.experiment && <Link className="code" to={`/e/${d.experiment}`}>{d.experiment_code}</Link>}{d.sample && <> · <Link className="code" to={`/s/${d.sample}`}>{d.sample_code}</Link></>}</td>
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

/** The project's Data: all its files, and a tab for each kind of experiment it does (an assay, EPR, electrochemistry …)
 *  with that type's results table and the files of its entries. Owners add tabs: one of the lab's types, or a new one. */
export function DataTab({ project }: { project: Project }) {
  const { user } = useAuth()
  const [types, setTypes] = useState<ExperimentType[] | null>(null)
  const [tab, setTab] = useState<string>(() => localStorage.getItem(`nb-data-tab:${project.id}`) || 'files')
  const [adding, setAdding] = useState(false)
  const [making, setMaking] = useState(false)
  const [editing, setEditing] = useState(false)
  const [filesKey, setFilesKey] = useState(0)
  const [error, setError] = useState('')
  const owner = project.my_role === 'owner'
  const manager = !!user && managesAccounts(user)
  const load = () => api.get<ExperimentType[]>(`types/?project=${project.id}`).then(setTypes)
  useEffect(() => { load() }, [project.id])                  // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (t: string) => { setTab(t); setEditing(false); localStorage.setItem(`nb-data-tab:${project.id}`, t) }
  const tabs = (types || []).filter(t => t.tab && !t.archived)
  const current = tabs.find(t => String(t.id) === tab)
  const offered = (types || []).filter(t => !t.tab && !t.archived)
  async function show(t: ExperimentType, on: boolean) {
    setError('')
    try { await api.post(`types/${t.id}/tab/`, { project: project.id, show: on }); await load(); if (on) pick(String(t.id)); else pick('files') }
    catch (e) { setError((e as Error).message) }
  }
  return (
    <>
      <div className="subtabs" role="tablist">
        <button role="tab" className={!current ? 'tab active' : 'tab'} onClick={() => pick('files')}>All files</button>
        {tabs.map(t => <button key={t.id} role="tab" className={current?.id === t.id ? 'tab active' : 'tab'} onClick={() => pick(String(t.id))}
          title={t.description}>{t.icon} {t.name}{t.entry_count ? <span className="muted small"> · {t.entry_count}</span> : null}</button>)}
        {owner && <button className="tab ghost" onClick={() => { setAdding(!adding); setMaking(false) }}>{adding ? 'Cancel' : '＋ Add a tab'}</button>}
      </div>
      {error && <p className="error small">{error}</p>}
      {adding && (
        <div className="card add-tab">
          {offered.length > 0 && <><p className="small"><b>The lab's kinds of experiment</b>: show one as a tab here.</p>
            <div className="row-actions">{offered.map(t => <button key={t.id} className="small" title={t.description} onClick={() => { setAdding(false); show(t, true) }}>{t.icon} {t.name}</button>)}</div></>}
          {!making ? <p className="small"><button className="small primary" onClick={() => setMaking(true)}>＋ A new kind of experiment</button>
            <span className="muted"> its sections, starting headings and results columns (EPR: g-value, linewidth …)</span></p>
            : <TypeEditor project={project.id} labWide={manager} onCancel={() => setMaking(false)}
              onDone={async t => { setMaking(false); setAdding(false); await load(); pick(String(t.id)) }} />}
        </div>
      )}
      {!current ? <DataFiles project={project} /> : (
        <>
          <div className="type-head">
            <p className="muted small">{(current.description || `The ${current.name} entries of ${project.code}: their results and files`).replace(/\.?$/, '.')}
              {current.project === null ? ' A kind of experiment of the whole lab.' : ' This project’s own kind of experiment.'}</p>
            <span className="spacer" />
            {((current.project === null && manager) || (current.project !== null && owner)) &&
              <button className="small" onClick={() => setEditing(!editing)}>{editing ? 'Cancel' : '✎ Edit this kind'}</button>}
            {owner && current.project === null && !current.entry_count && <button className="small ghost" onClick={() => show(current, false)}>Hide the tab</button>}
          </div>
          {editing && <TypeEditor project={project.id} type={current} labWide={manager} onCancel={() => setEditing(false)}
            onDone={async () => { setEditing(false); await load() }} />}
          <h3 className="rule-title">Results</h3>
          <ResultsTable key={`${current.id}-${current.columns.map(c => c.key).join()}`} project={project.id} type={current} editable={canWrite(project.my_role)} />
          <h3 className="rule-title" style={{ marginTop: '1.4rem' }}>Files of its entries</h3>
          {canWrite(project.my_role) && <KindUpload key={current.id} project={project.id} type={current} onDone={() => setFilesKey(k => k + 1)} />}
          <DataFiles project={project} type={current} reload={filesKey} />
        </>
      )}
    </>
  )
}
