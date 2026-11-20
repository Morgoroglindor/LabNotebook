import type { JSONContent } from '@tiptap/react'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, ApiError, canWrite, formatDate, formulaText, type Experiment, type Molecule, type Project, type Sample, type VersionItem } from '../api'
import KekulexFrame from '../components/KekulexFrame'
import RichText from '../components/RichText'
import StoichTable from '../components/StoichTable'
import type { Grid } from '../stoich'

type SaveState = 'saved' | 'unsaved' | 'saving' | 'error' | 'conflict'
const AUTOSAVE_MS = 2000

export default function ExperimentPage() {
  const { id } = useParams()
  const [exp, setExp] = useState<Experiment | null>(null)
  const [project, setProject] = useState<Project | null>(null)
  const [error, setError] = useState('')
  const [save, setSave] = useState<SaveState>('saved')
  const [saveError, setSaveError] = useState('')
  const [molecules, setMolecules] = useState<Molecule[]>([])
  const [showVersions, setShowVersions] = useState(false)
  const [newSample, setNewSample] = useState<{ name: string; molecule?: Molecule } | null>(null)
  const pending = useRef<Partial<Experiment>>({})
  const baseVersion = useRef(0)
  const timer = useRef<number | undefined>(undefined)
  const [editorKey, setEditorKey] = useState(0)          // remounts the editors after a reload from the server

  const load = useCallback(async () => {
    const e = await api.get<Experiment>(`experiments/${id}/`)
    setExp(e)
    baseVersion.current = e.version
    pending.current = {}
    setSave('saved')
    setEditorKey(k => k + 1)
    setProject(await api.get<Project>(`projects/${e.project}/`))
  }, [id])
  useEffect(() => { load().catch(e => setError(e.message)) }, [load])

  const flush = useCallback(async () => {
    clearTimeout(timer.current)
    const changes = pending.current
    if (!Object.keys(changes).length) return
    pending.current = {}
    setSave('saving')
    try {
      const e = await api.patch<Experiment>(`experiments/${id}/`, { ...changes, base_version: baseVersion.current })
      baseVersion.current = e.version
      setExp(prev => prev && { ...prev, version: e.version, updated_at: e.updated_at })
      setSave(Object.keys(pending.current).length ? 'unsaved' : 'saved')
    } catch (err) {
      pending.current = { ...changes, ...pending.current }
      if (err instanceof ApiError && err.status === 409) setSave('conflict')
      else { setSave('error'); setSaveError((err as Error).message) }
    }
  }, [id])

  const change = useCallback((fields: Partial<Experiment>) => {
    pending.current = { ...pending.current, ...fields }
    setSave('unsaved')
    clearTimeout(timer.current)
    timer.current = window.setTimeout(flush, AUTOSAVE_MS)
  }, [flush])

  useEffect(() => {                                     // save before leaving; Ctrl+S saves now
    const key = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); flush() } }
    const leave = (e: BeforeUnloadEvent) => { if (Object.keys(pending.current).length) { flush(); e.preventDefault() } }
    window.addEventListener('keydown', key)
    window.addEventListener('beforeunload', leave)
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('beforeunload', leave); flush() }
  }, [flush])

  if (error) return <div className="page"><p className="error">{error}</p></div>
  if (!exp || !project) return <div className="page muted">Loading…</div>
  const write = canWrite(project.my_role)

  async function addSample(e: FormEvent) {
    e.preventDefault()
    if (!newSample) return
    const m = newSample.molecule
    try {
      await flush()
      const s = await api.post<Sample>('samples/', { project: exp!.project, experiment: exp!.id, name: newSample.name, smiles: m?.smiles || '', inchikey: m?.inchikey || '' })
      setExp(prev => prev && { ...prev, samples: [...prev.samples, s] })
      setNewSample(null)
    } catch (err) { setError((err as Error).message) }
  }

  return (
    <div className="page wide">
      <div className="crumbs"><Link to="/">Projects</Link> / <Link to={`/p/${project.id}`}>{project.code}</Link> /</div>
      <div className="page-head">
        <span className="code big">{exp.code}</span>
        <input className="title-input" value={exp.title} readOnly={!write}
          onChange={e => { setExp({ ...exp, title: e.target.value }); change({ title: e.target.value }) }} />
        <select value={exp.status} disabled={!write} onChange={e => {
          const status = e.target.value as Experiment['status']; setExp({ ...exp, status }); change({ status })
        }}>
          <option value="draft">Draft</option><option value="ongoing">Ongoing</option><option value="done">Done</option>
        </select>
        <SaveBadge state={save} version={exp.version} error={saveError} onRetry={flush} onReload={() => load()} />
      </div>
      <div className="meta-line">
        <span>Started by {exp.created_by.name} on {formatDate(exp.created_at)}</span><span>·</span>
        <span>last change {formatDate(exp.updated_at)}</span><span>·</span>
        <button className="link" onClick={() => setShowVersions(v => !v)}>{showVersions ? 'hide' : 'show'} versions (v{exp.version})</button>
        {exp.samples.length > 0 && <><span>·</span><span>{exp.samples.length} sample{exp.samples.length > 1 ? 's' : ''}</span></>}
      </div>
      {showVersions && <Versions experimentId={exp.id} />}
      {!write && <p className="note">You can read this project but not change it.</p>}

      <section className="card">
        <div className="section-head"><h2 className="rule-title">Structures and reaction</h2>
          <span className="muted small">Kekulex · draw, paste SMILES / MOL, or look up a name from its ☰ menu</span></div>
        <KekulexFrame key={`k${editorKey}`} drawing={exp.drawing} readOnly={!write} onMolecules={setMolecules} onChange={(sed, mols) => {
          setMolecules(mols)
          change({ drawing: sed, smiles: mols.map(m => m.smiles).join('.'), inchikeys: mols.map(m => m.inchikey).filter(Boolean).join(' ') })
        }} />
        {molecules.length > 0 && (
          <table className="list compact molecules">
            <thead><tr><th>Molecule</th><th>Role</th><th style={{ textAlign: 'right' }}>MW</th><th style={{ textAlign: 'right' }}>Exact mass</th><th>SMILES</th><th /></tr></thead>
            <tbody>{molecules.map((m, i) => (
              <tr key={i}><td><b>{formulaText(m.formula)}</b></td><td className="muted">{m.role || '–'}</td><td style={{ textAlign: 'right' }}>{m.mw?.toFixed(2)}</td>
                <td style={{ textAlign: 'right' }}>{m.exact.toFixed(4)}</td><td className="mono small">{m.smiles}</td>
                <td style={{ textAlign: 'right' }}>{write && <button className="small" onClick={() => setNewSample({ name: m.formula, molecule: m })}>Make sample</button>}</td></tr>
            ))}</tbody>
          </table>
        )}
      </section>

      {molecules.length > 0 && (
        <section className="card">
          <div className="section-head"><h2 className="rule-title">Stoichiometry</h2><span className="muted small">as Kekulex's stoichiometry grid</span></div>
          <StoichTable molecules={molecules} grid={(exp.stoich || {}) as Grid} editable={write}
            onChange={stoich => { setExp({ ...exp, stoich }); change({ stoich }) }} />
        </section>
      )}

      <section className="card">
        <div className="section-head"><h2 className="rule-title">Notes</h2><span className="muted small">saved automatically · Ctrl+S saves now</span></div>
        <RichText key={`t${editorKey}`} value={exp.body} editable={write} onChange={(body: JSONContent) => change({ body })} />
      </section>

      <section className="card">
        <div className="section-head">
          <h2 className="rule-title">Samples</h2>
          {write && !newSample && <button onClick={() => setNewSample({ name: '' })}>＋ Add sample</button>}
        </div>
        {newSample && (
          <form className="row-form" onSubmit={addSample} style={{ marginTop: 0 }}>
            <label className="grow">Sample name{newSample.molecule && <> · structure {formulaText(newSample.molecule.formula)}</>}
              <input autoFocus value={newSample.name} onChange={e => setNewSample({ ...newSample, name: e.target.value })} placeholder="Crude product, fraction 3…" /></label>
            <button type="submit" className="primary">Add sample</button>
            <button type="button" className="ghost" onClick={() => setNewSample(null)}>Cancel</button>
          </form>
        )}
        {exp.samples.length === 0 ? <div className="empty small">No samples yet. Add the products and fractions you will analyse — their instrument files go on the sample's page.</div> : (
          <table className="list">
            <thead><tr><th>Code</th><th>Name</th><th>SMILES</th><th>Data files</th></tr></thead>
            <tbody>{exp.samples.map(s => (
              <tr key={s.id}><td><Link className="code" to={`/s/${s.id}`}>{s.code}</Link></td><td><Link to={`/s/${s.id}`}>{s.name || '(no name)'}</Link></td>
                <td className="mono small">{s.smiles}</td><td>{s.dataset_count ?? 0}</td></tr>
            ))}</tbody>
          </table>
        )}
      </section>
    </div>
  )
}

function SaveBadge({ state, version, error, onRetry, onReload }: { state: SaveState; version: number; error: string; onRetry: () => void; onReload: () => void }) {
  if (state === 'conflict') return (
    <span className="badge bad">Someone else saved meanwhile. <button className="link" onClick={onReload}>Load their version</button> (your last edits are lost)</span>
  )
  if (state === 'error') return <span className="badge bad" title={error}>Not saved. <button className="link" onClick={onRetry}>Retry</button></span>
  const text = { saved: `Saved · v${version}`, unsaved: 'Unsaved changes', saving: 'Saving…' }[state]
  return <span className={`badge ${state}`}>{text}</span>
}

function Versions({ experimentId }: { experimentId: number }) {
  const [items, setItems] = useState<VersionItem[]>([])
  const [open, setOpen] = useState<{ version: number; title: string; body: JSONContent } | null>(null)
  useEffect(() => { api.get<VersionItem[]>(`experiments/${experimentId}/versions/`).then(setItems) }, [experimentId])
  return (
    <div className="card versions">
      <table className="list compact">
        <tbody>{items.map(v => (
          <tr key={v.version}><td>v{v.version}</td><td>{v.title}</td><td>{v.saved_by?.name}</td><td className="muted">{formatDate(v.saved_at)}</td>
            <td><button className="ghost small" onClick={async () => setOpen(await api.get(`experiments/${experimentId}/versions/?version=${v.version}`))}>View</button></td></tr>
        ))}</tbody>
      </table>
      {open && (
        <div className="old-version">
          <div className="section-head"><h3>v{open.version}: {open.title}</h3><button className="ghost small" onClick={() => setOpen(null)}>Close</button></div>
          <RichText key={open.version} value={open.body} editable={false} />
        </div>
      )}
      <p className="muted small">Saves by the same person within 10 minutes are one version. Versions cannot be changed or deleted.</p>
    </div>
  )
}
