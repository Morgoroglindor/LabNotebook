import type { Editor, JSONContent } from '@tiptap/react'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api, ApiError, canWrite, hasSection, supervised, type ExperimentType, formatSize, formulaText, longDay, timeOf, type AuditEvent, type Dataset, type Experiment,
  type Molecule, type Project, type Sample } from '../api'
import { useAuth } from '../auth'
import { ArchiveInfo, AskWitness, Comments, Connections, SaveTemplate } from '../components/EntrySide'
import HistoryPanel, { eventLine } from '../components/HistoryPanel'
import { renderScheme } from '../scheme'
import KekulexFrame from '../components/KekulexFrame'
import RichText from '../components/RichText'
import StoichTable from '../components/StoichTable'
import ResultsTable from '../components/ResultsTable'
import GreenMetrics from '../components/GreenMetrics'
import Monitoring from '../components/Monitoring'
import ConditionsPanel from '../components/ConditionsPanel'
import OutcomeControl from '../components/Outcome'
import SharePanel from '../components/SharePanel'
import DoneBefore from '../components/DoneBefore'
import { LibraryCard, LibraryProcedures, type ProcHit } from './LibraryPage'
import { drawable, reactionFromLibrary } from '../reaction_from_library'
import { hasStampFor, outlineOf, type OutlineItem } from '../editor/nodes'
import { useTitle } from '../identity'
import type { Grid } from '../stoich'
import EntryData from '../components/EntryData'

// One entry, laid out as a page of a lab notebook: the day it was started (fixed; the title can change), the page
// number, the author, the sections, and the signature lines at the foot. The side panel holds the outline (headings,
// dates, files), the signatures, the files of the entry, and the last changes (the full history opens from there).

type SaveState = 'saved' | 'unsaved' | 'saving' | 'error' | 'conflict' | 'offline'
const AUTOSAVE_MS = 3000

// Unsaved changes are also kept in this browser until the server has them, so a phone losing its Wi-Fi (or a closed
// tab) loses nothing: they are sent when the connection is back, or offered again when the entry is opened.
interface Draft { base: number; changes: Partial<Experiment>; at: number }
const draftKey = (id: string | undefined) => `nb-draft-${id}`
const readDraft = (id: string | undefined): Draft | null => { try { return JSON.parse(localStorage.getItem(draftKey(id)) || 'null') } catch { return null } }
const keepDraft = (id: string | undefined, d: Draft) => { try { localStorage.setItem(draftKey(id), JSON.stringify(d)) } catch { /* full: the server copy still saves */ } }
const dropDraft = (id: string | undefined) => localStorage.removeItem(draftKey(id))

function embeddedIds(doc: any, type: string) {
  const ids = new Set<number>()
  const walk = (n: any) => { if (!n) return; if (n.type === type && n.attrs?.id != null) ids.add(Number(n.attrs.id)); (n.content || []).forEach(walk) }
  walk(doc)
  return ids
}

export default function ExperimentPage() {
  const { id } = useParams()
  const { user } = useAuth()
  const navigate = useNavigate()
  const [repeating, setRepeating] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [exp, setExp] = useState<Experiment | null>(null)
  const [project, setProject] = useState<Project | null>(null)
  const [datasets, setDatasets] = useState<Dataset[]>([])
  const [recent, setRecent] = useState<AuditEvent[]>([])
  const [error, setError] = useState('')
  const [save, setSave] = useState<SaveState>('saved')
  const [saveError, setSaveError] = useState('')
  const [molecules, setMolecules] = useState<Molecule[]>([])
  const [types, setTypes] = useState<ExperimentType[]>([])
  // Kekulex shown or hidden: the person's choice, kept in their browser for every entry
  const [drawShown, setDrawShown] = useState(() => localStorage.getItem('nb-kekulex-shown') !== '0')
  const showDrawing = (on: boolean) => { setDrawShown(on); localStorage.setItem('nb-kekulex-shown', on ? '1' : '0') }
  const [newSample, setNewSample] = useState<{ name: string; molecule?: Molecule } | null>(null)
  const [showHistory, setShowHistory] = useState(false)
  const [editor, setEditor] = useState<Editor | null>(null)
  const [body, setBody] = useState<any>(null)
  const [historyKey, setHistoryKey] = useState(0)
  const pending = useRef<Partial<Experiment>>({})
  const baseVersion = useRef(0)
  const timer = useRef<number | undefined>(undefined)
  const [editorKey, setEditorKey] = useState(0)
  const [resultsKey, setResultsKey] = useState(0)          // rows added from a data file
  const [drawingKey, setDrawingKey] = useState(0)        // a drawing put in from outside Kekulex (a library procedure)          // remounts the editors after a reload from the server
  const projectRef = useRef<number | null>(null)
  const [oldDraft, setOldDraft] = useState<(Draft & { now: number }) | null>(null)
  const [restored, setRestored] = useState(false)

  const loadSide = useCallback(() => {
    api.get<Dataset[]>(`datasets/?experiment=${id}`).then(setDatasets)
    api.get<AuditEvent[]>(`experiments/${id}/history/`).then(h => setRecent(h.slice(0, 6)))
    setHistoryKey(k => k + 1)
  }, [id])

  const load = useCallback(async () => {
    const e = await api.get<Experiment>(`experiments/${id}/`)
    const draft = readDraft(id)
    projectRef.current = e.project
    baseVersion.current = e.version
    pending.current = {}
    setSave('saved')
    setOldDraft(null)
    if (draft && Object.keys(draft.changes).length && draft.base === e.version) {       // changes never sent: send them now
      setExp({ ...e, ...draft.changes }); setBody((draft.changes.body as any) ?? e.body)
      pending.current = draft.changes
      setSave('unsaved'); setRestored(true)
      timer.current = window.setTimeout(() => flushRef.current?.(), 500)
    } else {
      setExp(e); setBody(e.body)
      if (draft && Object.keys(draft.changes).length) setOldDraft({ ...draft, now: e.version })   // someone saved meanwhile: ask
      else dropDraft(id)
    }
    setEditorKey(k => k + 1)
    setProject(await api.get<Project>(`projects/${e.project}/`))
    loadSide()
  }, [id, loadSide])
  useEffect(() => { load().catch(e => setError(e.message)) }, [load])
  useEffect(() => { if (exp?.project) api.get<ExperimentType[]>(`types/?project=${exp.project}`).then(setTypes).catch(() => setTypes([])) }, [exp?.project])

  const flush = useCallback(async () => {
    clearTimeout(timer.current)
    const changes = pending.current
    if (!Object.keys(changes).length) return
    pending.current = {}
    setSave('saving')
    try {
      const e = await api.patch<Experiment>(`experiments/${id}/`, { ...changes, base_version: baseVersion.current })
      baseVersion.current = e.version
      setExp(prev => prev && { ...prev, version: e.version, updated_at: e.updated_at, attachments: e.attachments })
      if (Object.keys(pending.current).length) { setSave('unsaved'); keepDraft(id, { base: e.version, changes: pending.current, at: Date.now() }) }
      else { setSave('saved'); dropDraft(id) }
      api.get<AuditEvent[]>(`experiments/${id}/history/`).then(h => setRecent(h.slice(0, 6)))
    } catch (err) {
      pending.current = { ...changes, ...pending.current }
      if (err instanceof ApiError && err.status === 409) setSave('conflict')
      else if (!(err instanceof ApiError)) setSave('offline')               // no connection: kept here, sent when it is back
      else { setSave('error'); setSaveError((err as Error).message) }
    }
  }, [id])

  const flushRef = useRef<() => Promise<void>>(undefined)
  flushRef.current = flush
  useEffect(() => {                                     // the connection is back: send what was kept
    const online = () => { if (Object.keys(pending.current).length) flush() }
    addEventListener('online', online)
    const retry = setInterval(() => { if (navigator.onLine && Object.keys(pending.current).length && !timer.current) flush() }, 20000)
    return () => { removeEventListener('online', online); clearInterval(retry) }
  }, [flush])

  const change = useCallback((fields: Partial<Experiment>) => {
    pending.current = { ...pending.current, ...fields }
    keepDraft(id, { base: baseVersion.current, changes: pending.current, at: Date.now() })
    setSave('unsaved')
    clearTimeout(timer.current)
    timer.current = window.setTimeout(flush, AUTOSAVE_MS)
  }, [flush, id])

  useEffect(() => {                                     // save before leaving; Ctrl+S saves now
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); flush() }
      else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {          // save and go back to the project
        e.preventDefault()
        flush().then(() => { if (!Object.keys(pending.current).length && projectRef.current) navigate(`/p/${projectRef.current}`) })
      }
    }
    const leave = (e: BeforeUnloadEvent) => { if (Object.keys(pending.current).length) { flush(); e.preventDefault() } }
    window.addEventListener('keydown', key)
    window.addEventListener('beforeunload', leave)
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('beforeunload', leave); flush() }
  }, [flush])

  useTitle(exp && `${exp.code} ${exp.title}`)
  const molKey = (ms: { inchikey: string; role: string | null; mw?: number }[] = []) => ms.map(m => `${m.inchikey}:${m.role}:${m.mw ? 1 : 0}`).sort().join(' ')
  const storeMolecules = (mols: Molecule[]) => mols.map(m => ({ inchikey: m.inchikey, smiles: m.smiles, formula: m.formula, role: m.role, mw: m.mw }))
  const outline = useMemo(() => (editor ? outlineOf(editor) : []), [editor, body])   // eslint-disable-line react-hooks/exhaustive-deps
  const inText = useMemo(() => embeddedIds(body, 'fileEmbed'), [body])

  if (error) return <div className="page"><p className="error">{error}</p></div>
  if (!exp || !project) return <div className="page muted">Loading…</div>
  const write = canWrite(project.my_role) && !exp.locked
  const started = new Date(exp.created_at)
  const today = new Date()
  const newDay = write && started.toDateString() !== today.toDateString() && body && !hasStampFor(body, today)

  async function addSample(e: FormEvent) {
    e.preventDefault()
    if (!newSample) return
    const m = newSample.molecule
    try {
      await flush()
      const s = await api.post<Sample>('samples/', { project: exp!.project, experiment: exp!.id, name: newSample.name, smiles: m?.smiles || '', inchikey: m?.inchikey || '' })
      setExp(prev => prev && { ...prev, samples: [...prev.samples, s] })
      setNewSample(null)
      loadSide()
    } catch (err) { setError((err as Error).message) }
  }

  function goTo(item: OutlineItem) {
    if (!editor) return
    editor.chain().focus().setTextSelection(item.pos + 1).run()
    const dom = editor.view.nodeDOM(item.pos) as HTMLElement | null
    dom?.scrollIntoView?.({ behavior: 'smooth', block: 'center' })
  }
  /** A library procedure into the entry: its text where the cursor is; and, when its compounds have structures, the
   *  reaction drawn in Kekulex and the stoichiometry filled with its amounts (asking before replacing a drawing). */
  async function insertProcedure(hit: ProcHit) {
    if (!editor) return
    editor.chain().focus().insertContent(hit.blocks).setMeta('userEdit', true).run()
    if (!drawable(hit.structures)) return
    if (molecules.length && !confirm('Replace the drawing and its stoichiometry with this procedure\'s reaction? (The text was inserted either way; the history keeps the old drawing.)')) return
    const rx = await reactionFromLibrary(hit.structures, hit.conditions, hit.text)
    if (!rx) { alert('Kekulex could not draw this reaction.'); return }
    setExp(prev => prev && { ...prev, drawing: rx.sed, stoich: rx.grid })
    setMolecules(rx.molecules)
    change({ drawing: rx.sed, smiles: rx.molecules.map(m => m.smiles).join('.'), inchikeys: rx.molecules.map(m => m.inchikey).filter(Boolean).join(' '),
      molecules: storeMolecules(rx.molecules), stoich: rx.grid })
    setDrawingKey(k => k + 1)                            // Kekulex shows the new drawing
  }

  function continueToday() {
    if (!editor) return
    const end = editor.state.doc.content.size
    editor.chain().focus().insertContentAt(end, [{ type: 'dateStamp', attrs: { date: new Date().toISOString(), author: user?.name || '' } }, { type: 'paragraph' }]).setMeta('userEdit', true).run()
    ;(editor.view.nodeDOM(end) as HTMLElement | null)?.scrollIntoView?.({ behavior: 'smooth', block: 'center' })
  }

  return (
    <div className="page wide">
      <div className="crumbs"><Link to="/">Projects</Link> / <Link to={`/p/${project.id}`}>{project.code} · {project.name}</Link> /</div>
      <div className="entry-grid">
        <article className="sheet">
          <header className="sheet-head">
            <div className="sheet-top">
              <span className="code">{exp.code}</span>
              <span className="muted">page {exp.number} of the {project.code} notebook</span>
              <span className="spacer" />
              <select value={exp.status} disabled={!write} onChange={e => {
                const status = e.target.value as Experiment['status']; setExp({ ...exp, status }); change({ status })
              }} className={`status-select ${exp.status}`}>
                <option value="draft">Draft</option><option value="ongoing">Ongoing</option><option value="done">Done</option>
              </select>
              <select className="type-select" value={exp.type ?? ''} disabled={!write || exp.locked} title="What kind of experiment this is: its sections and results table"
                aria-label="Experiment type" onChange={e => {
                  const t = types.find(x => x.id === Number(e.target.value))
                  if (!t) return
                  setExp({ ...exp, type: t.id, type_name: t.name, type_icon: t.icon, type_detail: t }); change({ type: t.id })
                }}>
                {!exp.type && <option value="">⚗ Synthesis</option>}
                {types.filter(t => !t.archived || t.id === exp.type).map(t => <option key={t.id} value={t.id}>{t.icon} {t.name}</option>)}
              </select>
              <OutcomeControl value={exp.conditions || {}} editable={write} onChange={conditions => { setExp({ ...exp, conditions }); change({ conditions }) }} />
              <SaveBadge state={save} version={exp.version} error={saveError} onRetry={flush} onReload={() => load()} locked={exp.locked} />
              {restored && <div className="continue-day small">Changes kept on this device (not yet saved when the connection or the page was lost) were restored and are being saved.
                <button className="link small" onClick={() => setRestored(false)}>OK</button></div>}
              {oldDraft && (
                <div className="continue-day small bad-banner">
                  <span>This device has changes from {new Date(oldDraft.at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} that
                    were never saved, made on version {oldDraft.base}; the entry is now at version {oldDraft.now} (someone saved since).</span>
                  <span>
                    <button className="small" onClick={() => { const d = oldDraft; setOldDraft(null); setExp(prev => prev && { ...prev, ...d.changes }); pending.current = d.changes; setSave('unsaved'); setEditorKey(k => k + 1); flush() }}
                      title="Your kept changes replace what is in the fields they touch (the newer version stays in the history)">Use mine</button>{' '}
                    <button className="small ghost" onClick={() => { dropDraft(id); setOldDraft(null) }}>Discard mine</button>
                  </span>
                </div>
              )}
            </div>
            <div className="sheet-day" title={`Started ${started.toLocaleString()} — the day of an entry never changes`}>
              {longDay(started)}
            </div>
            <input className="sheet-title" value={exp.title} readOnly={!write} placeholder="Title of the experiment"
              title="The title can change at any time; every change is kept in the history"
              onChange={e => { setExp({ ...exp, title: e.target.value }); change({ title: e.target.value }) }} />
            <div className="meta-line">
              <span>by <b>{exp.created_by.name}</b>, started {timeOf(exp.created_at)}</span><span>·</span>
              {exp.repeat_of_code && <><span>repeats <Link to={`/e/${exp.repeat_of}`} className="code">{exp.repeat_of_code}</Link></span><span>·</span></>}
              <span>last change {new Date(exp.updated_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</span><span>·</span>
              <button className="link" onClick={() => setShowHistory(true)}>history (v{exp.version})</button>
              <span className="spacer" />
              {canWrite(project.my_role) && <button className="small" disabled={repeating} title="A new entry of today with this drawing, amounts and plan (without its dates, files and data)"
                onClick={async () => { setRepeating(true); await flush(); const n = await api.post<Experiment>(`experiments/${exp.id}/repeat/`, {}); navigate(`/e/${n.id}`) }}>↻ Repeat</button>}
              <Link className="button small" to={`/e/${exp.id}/procedure`} title="Write up the final procedure of this synthesis and export it (Word, PDF, text)">📄 Final procedure</Link>
              <Link className="button small" to={`/e/${exp.id}/bench`} title="Big buttons for the bench, on a phone: timers, checklist, photo, a quick note">📱 Bench</Link>
              <Link className="button small" to={`/compare-entries?a=${exp.id}${exp.repeat_of ? `&b=${exp.repeat_of}` : ''}`} title="Side by side with another entry (its repeat, another run): what differs">⇄ Compare</Link>
              <button className="small" onClick={() => setSharing(true)} title="A read-only link to this entry for someone without an account">🔗 Share</button>
              {sharing && <SharePanel experimentId={exp.id} canShare={canWrite(project.my_role) && !supervised(user)} onClose={() => setSharing(false)} />}
            </div>
            {exp.locked && (
              <div className="lock-banner">✍ Signed by <b>{exp.signed_by?.name}</b> on {longDay(exp.signed_at!)} at {timeOf(exp.signed_at!)}:
                this page is closed. Later notes go in an addendum at the foot of the page.</div>
            )}
            {!canWrite(project.my_role) && !exp.locked && <div className="note">You can read this project but not write in it.</div>}
          </header>

          {newDay && (
            <div className="continue-day">
              <span>Started on {longDay(started)}. Working on it today?</span>
              <button className="primary small" onClick={continueToday}>📅 Add today's date and continue</button>
            </div>
          )}

          {hasSection(exp.type_detail, 'drawing') && !(exp.locked && !exp.drawing) && <section className="sheet-section">
            <div className="section-head"><h2 className="rule-title">Structures and reaction</h2>
              <span className="muted small">{drawShown ? 'Kekulex · draw, paste SMILES / MOL, or look up a name from its ☰ menu · drag the corner to resize' : ''}</span>
              <button className="small ghost" onClick={() => showDrawing(!drawShown)} title={drawShown ? 'Hide the drawing (it stays saved)' : 'Show the drawing'}>
                {drawShown ? '▾ Hide' : '▸ Show'}</button></div>
            {!drawShown && <div className="kekulex-hidden muted small">
              <span>Kekulex is hidden{exp.drawing ? ': the drawing is kept.' : '.'}</span>
              <button className="small" onClick={() => showDrawing(true)}>Show the drawing</button></div>}
            {drawShown && <KekulexFrame key={`k${editorKey}-${drawingKey}`} drawing={exp.drawing} readOnly={!write} height={620} sizeKey="entry"
              onMolecules={mols => {
                setMolecules(mols)
                // entries drawn before roles were kept: store them quietly (no new version) so lineage finds them
                if (write && mols.length && molKey(mols) !== molKey(exp.molecules)) change({ molecules: storeMolecules(mols) })
              }} onChange={(sed, mols) => {
                setMolecules(mols)
                change({ drawing: sed, smiles: mols.map(m => m.smiles).join('.'), inchikeys: mols.map(m => m.inchikey).filter(Boolean).join(' '),
                  molecules: storeMolecules(mols) })
              }} />}
            {(drawShown ? molecules : (exp.molecules || []) as unknown as Molecule[]).length > 0 && (
              <table className="list compact molecules">
                <thead><tr><th>Molecule</th><th>Role</th><th style={{ textAlign: 'right' }}>MW</th><th style={{ textAlign: 'right' }}>Exact mass</th><th>SMILES</th><th /></tr></thead>
                <tbody>{(drawShown ? molecules : (exp.molecules || []) as unknown as Molecule[]).map((m, i) => (
                  <tr key={i}><td><b>{formulaText(m.formula)}</b></td><td className="muted">{m.role || '–'}</td><td style={{ textAlign: 'right' }}>{m.mw?.toFixed(2)}</td>
                    <td style={{ textAlign: 'right' }}>{m.exact?.toFixed(4) ?? '–'}</td><td className="mono small">{m.smiles}</td>
                    <td style={{ textAlign: 'right' }}>{canWrite(project.my_role) && <button className="small" onClick={() => setNewSample({ name: m.formula, molecule: m })}>Make sample</button>}</td></tr>
                ))}</tbody>
              </table>
            )}
          </section>}

          {hasSection(exp.type_detail, 'conditions') && (molecules.some(m => m.role) || !hasSection(exp.type_detail, 'drawing')) && (
            <section className="sheet-section">
              <div className="section-head"><h2 className="rule-title">{hasSection(exp.type_detail, 'drawing') ? 'Reaction conditions' : 'Conditions'}</h2><span className="muted small">fields, so the project's tabs can compare them</span></div>
              <ConditionsPanel value={exp.conditions || {}} fields={exp.type_detail?.conditions} editable={write} onChange={conditions => { setExp({ ...exp, conditions }); change({ conditions }) }} />
            </section>
          )}

          {hasSection(exp.type_detail, 'stoich') && molecules.some(m => m.role) && (
            <section className="sheet-section">
              <div className="section-head"><h2 className="rule-title">Stoichiometry</h2><span className="muted small">as Kekulex's stoichiometry grid</span></div>
              <StoichTable molecules={molecules} grid={(exp.stoich || {}) as Grid} editable={write}
                onChange={stoich => { setExp({ ...exp, stoich }); change({ stoich }) }} />
              <GreenMetrics molecules={molecules} grid={(exp.stoich || {}) as Grid} />
            </section>
          )}

          <Monitoring datasets={datasets} conditions={exp.conditions || {}} editable={write}
            onChange={conditions => { setExp({ ...exp, conditions }); change({ conditions }) }} />

          {exp.type_detail && hasSection(exp.type_detail, 'results') && exp.type_detail.columns.length > 0 && (
            <section className="sheet-section">
              <div className="section-head"><h2 className="rule-title">Results</h2>
                <span className="muted small">{exp.type_detail.icon} {exp.type_detail.name}: also on the project's Data, tab “{exp.type_detail.name}”</span></div>
              <ResultsTable project={exp.project} type={exp.type_detail} experiment={{ id: exp.id, code: exp.code, locked: exp.locked }} editable={write} compact reload={resultsKey} />
            </section>
          )}

          <EntryData experimentId={exp.id} samples={exp.samples} datasets={datasets} write={write} onChanged={loadSide}
            type={exp.type_detail} onResults={() => setResultsKey(k => k + 1)} conditions={(exp.conditions || {}) as Record<string, string>} />

          <section className="sheet-section">
            <div className="section-head"><h2 className="rule-title">Notebook</h2>
              <span className="muted small">{write ? 'saved automatically · Ctrl+S saves now · paste or drop files · codes like BT-001 are links (Ctrl+click) · ' : ''}
                <SaveTemplate projectId={project.id} body={body} /></span></div>
            <RichText key={`t${editorKey}`} value={exp.body} editable={write} experimentId={exp.id} projectId={exp.project} datasets={datasets}
              author={user?.name || ''} onEditor={setEditor} minHeight={320}
              onChange={(b: JSONContent) => { setBody(b); change({ body: b }) }} />
          </section>

          {(hasSection(exp.type_detail, 'samples') || exp.samples.length > 0) && <section className="sheet-section">
            <div className="section-head">
              <h2 className="rule-title">Samples</h2>
              {canWrite(project.my_role) && !newSample && <button onClick={() => setNewSample({ name: '' })}>＋ Add sample</button>}
            </div>
            {newSample && (
              <form className="row-form" onSubmit={addSample} style={{ marginTop: 0 }}>
                <label className="grow">Sample name{newSample.molecule && <> · structure {formulaText(newSample.molecule.formula)}</>}
                  <input autoFocus value={newSample.name} onChange={e => setNewSample({ ...newSample, name: e.target.value })} placeholder="Crude product, fraction 3…" /></label>
                <button type="submit" className="primary">Add sample</button>
                <button type="button" className="ghost" onClick={() => setNewSample(null)}>Cancel</button>
              </form>
            )}
            {exp.samples.length === 0 ? <div className="empty small">No samples yet. Add the products and fractions you will analyse, if you want to say which one a data file measured.</div> : (
              <table className="list">
                <thead><tr><th>Code</th><th>Name</th><th>SMILES</th><th>Data files</th></tr></thead>
                <tbody>{exp.samples.map(s => (
                  <tr key={s.id}><td><Link className="code" to={`/s/${s.id}`}>{s.code}</Link></td><td><Link to={`/s/${s.id}`}>{s.name || '(no name)'}</Link></td>
                    <td className="mono small">{s.smiles}</td><td>{s.dataset_count ?? 0}</td></tr>
                ))}</tbody>
              </table>
            )}
          </section>}

          <Addenda exp={exp} canAdd={canWrite(project.my_role) && exp.locked} onAdded={() => load()} />

          <footer className="sheet-foot">
            <div className="sig">
              <div className="sig-line">{exp.signed_by ? <>✍ {exp.signed_by.name}</> : <span className="muted">not signed yet</span>}</div>
              <div className="sig-label">Signature of the author{exp.signed_at && <> · {longDay(exp.signed_at)}, {timeOf(exp.signed_at)}</>}</div>
            </div>
            <div className="sig">
              <div className="sig-line">{exp.witnessed_by ? <>👁 {exp.witnessed_by.name}</> : <span className="muted">not witnessed</span>}</div>
              <div className="sig-label">Witness{exp.witnessed_at && <> · {longDay(exp.witnessed_at)}, {timeOf(exp.witnessed_at)}</>}</div>
            </div>
          </footer>
        </article>

        <aside className="entry-side">
          {outline.length > 0 && (
            <div className="card side-card">
              <h3 className="rule-title">Outline</h3>
              <ul className="outline">
                {outline.map((o, i) => (
                  <li key={i} className={`o-${o.kind} lvl-${o.level}`} onClick={() => goTo(o)} title="Go there">
                    {o.kind === 'date' ? '📅 ' : o.kind === 'file' ? '📎 ' : o.kind === 'data' ? '📈 ' : o.kind === 'timer' ? '⏱ ' : ''}{o.text}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <Signatures exp={exp} me={user?.id} canAct={project.my_role !== null} onDone={e => { setExp(prev => prev && { ...prev, ...e }); loadSide() }} flush={flush}
            extra={<>{exp.locked && !exp.witnessed_by && exp.created_by.id === user?.id && <AskWitness exp={exp} projectId={project.id} />}<ArchiveInfo exp={exp} /></>} />
          <Comments experimentId={exp.id} canComment={project.my_role !== null} me={user?.id} />
          <Connections experimentId={exp.id} refreshKey={historyKey} />
          <DoneBefore experimentId={exp.id} molecules={exp.molecules || []} />
          <LibraryCard experimentId={exp.id} />
          <LibraryProcedures experimentId={exp.id} onInsert={!exp.locked && write && editor ? insertProcedure : undefined} />
          {exp.attachments.length > 0 && (
            <div className="card side-card">
              <h3 className="rule-title">Files of this entry</h3>
              <ul className="side-files">
                {exp.attachments.map(a => (
                  <li key={a.id}>
                    <a href={`/api/attachments/${a.id}/download/?download=1`}>{a.original_name}</a>
                    <span className="muted small"> · {formatSize(a.size)}{inText.has(a.id) ? '' : ' · not in the text'}</span>
                  </li>
                ))}
              </ul>
              <p className="muted small" style={{ margin: '.3rem 0 0' }}>Files are kept even when taken out of the text.</p>
            </div>
          )}
          <div className="card side-card">
            <div className="section-head" style={{ marginBottom: '.4rem' }}><h3 className="rule-title">Last changes</h3>
              <button className="link small" onClick={() => setShowHistory(true)}>full history</button></div>
            <ul className="history compact">
              {recent.map(e => (
                <li key={e.id}><span className="when">{new Date(e.at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                  <div className="what">{eventLine(e)}</div></li>
              ))}
            </ul>
          </div>
        </aside>
      </div>
      {showHistory && <HistoryPanel experimentId={exp.id} refreshKey={historyKey} onClose={() => setShowHistory(false)}
        onRestored={exp.locked || !canWrite(project.my_role) ? undefined : () => { setShowHistory(false); load() }} />}
    </div>
  )
}

function SaveBadge({ state, version, error, onRetry, onReload, locked }: { state: SaveState; version: number; error: string; onRetry: () => void; onReload: () => void; locked: boolean }) {
  if (locked) return <span className="badge saved">✍ Signed · v{version}</span>
  if (state === 'conflict') return (
    <span className="badge bad">Someone else saved meanwhile. <button className="link" onClick={onReload}>Load their version</button> (your last edits are lost)</span>
  )
  if (state === 'error') return <span className="badge bad" title={error}>Not saved. <button className="link" onClick={onRetry}>Retry</button></span>
  if (state === 'offline') return <span className="badge unsaved" title="No connection: your changes are kept in this browser and sent when the connection is back">
    Offline · kept on this device <button className="link" onClick={onRetry}>Retry</button></span>
  const text = { saved: `Saved · v${version}`, unsaved: 'Unsaved changes', saving: 'Saving…' }[state]
  return <span className={`badge ${state}`}>{text}</span>
}

function Signatures({ exp, me, canAct, onDone, flush, extra }: { exp: Experiment; me?: number; canAct: boolean; onDone: (e: Experiment) => void; flush: () => Promise<void>; extra?: React.ReactNode }) {
  const [mode, setMode] = useState<'sign' | 'witness' | null>(null)
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const { user } = useAuth()
  const author = exp.created_by.id === me
  // an undergraduate's or visitor's signed entry is done once someone not supervised approves (witnesses) it
  const approval = supervised(exp.created_by)
  const mayWitness = canAct && (!approval || !supervised(user))
  async function submit(e: FormEvent) {
    e.preventDefault()
    setError('')
    try {
      await flush()
      // the archive made at signing holds a picture of the reaction, drawn by Kekulex
      const scheme = mode === 'sign' && exp.drawing ? (await renderScheme(exp.drawing)).png : null
      onDone(await api.post<Experiment>(`experiments/${exp.id}/${mode}/`, { password, scheme }))
      setMode(null); setPassword('')
    } catch (err) { setError((err as Error).message) }
  }
  return (
    <div className="card side-card">
      <h3 className="rule-title">Signatures</h3>
      <div className="small sig-state">
        <div>{exp.signed_by ? <>✍ Signed by <b>{exp.signed_by.name}</b><br /><span className="muted">{longDay(exp.signed_at!)}, {timeOf(exp.signed_at!)}</span></> : <span className="muted">Not signed: the entry can still change.</span>}</div>
        {exp.locked && <div style={{ marginTop: '.35rem' }}>{exp.witnessed_by ? <>{approval ? '✅ Approved' : '👁 Witnessed'} by <b>{exp.witnessed_by.name}</b><br /><span className="muted">{longDay(exp.witnessed_at!)}, {timeOf(exp.witnessed_at!)}</span></>
          : approval ? <span className="chip bad" title="An undergraduate's or visitor's entry counts as done once a graduate student, postdoc, PI or administrator approves it">awaiting approval</span>
          : <span className="muted">Not witnessed yet.</span>}</div>}
      </div>
      {!mode && !exp.locked && author && <button className="primary small" style={{ marginTop: '.5rem' }} onClick={() => setMode('sign')}>✍ Sign and close the page</button>}
      {!mode && exp.locked && !exp.witnessed_by && !author && mayWitness && <button className="small" style={{ marginTop: '.5rem' }} onClick={() => setMode('witness')}>
        {approval ? '✅ Approve this entry' : '👁 Witness this entry'}</button>}
      {extra}
      {mode && (
        <form onSubmit={submit} className="sign-form">
          <p className="small" style={{ margin: '.4rem 0' }}>{mode === 'sign'
            ? 'Signing closes the page: the text, drawing and stoichiometry can no longer change. Later notes go in addenda.'
              + (supervised(user) ? ' It counts as done once a graduate student, a postdoc, a PI or an administrator of the project approves it: they are told.' : '')
            : approval ? `You approve this signed entry of ${exp.created_by.name} (${exp.created_by.category === 'visitor' ? 'a visitor' : 'an undergraduate'}): you have read it and it counts as done.` : 'You confirm you have read this signed entry.'}</p>
          <label>Your password<input type="password" autoFocus value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" /></label>
          {error && <p className="error small">{error}</p>}
          <div style={{ display: 'flex', gap: '.4rem', marginTop: '.4rem' }}>
            <button className="primary small" type="submit" disabled={!password}>{mode === 'sign' ? 'Sign' : approval ? 'Approve' : 'Witness'}</button>
            <button className="small ghost" type="button" onClick={() => { setMode(null); setError('') }}>Cancel</button>
          </div>
        </form>
      )}
    </div>
  )
}

function Addenda({ exp, canAdd, onAdded }: { exp: Experiment; canAdd: boolean; onAdded: () => void }) {
  const [draft, setDraft] = useState<JSONContent | null>(null)
  const [writing, setWriting] = useState(false)
  const [error, setError] = useState('')
  if (!exp.locked && !exp.addenda.length) return null
  async function add() {
    try { await api.post(`experiments/${exp.id}/addenda/`, { body: draft }); setWriting(false); setDraft(null); onAdded() }
    catch (err) { setError((err as Error).message) }
  }
  return (
    <section className="sheet-section">
      <div className="section-head"><h2 className="rule-title">Addenda</h2>
        {canAdd && !writing && <button onClick={() => setWriting(true)}>＋ Add an addendum</button>}</div>
      {exp.addenda.map(a => (
        <div key={a.id} className="addendum">
          <div className="addendum-head">Addendum · {longDay(a.created_at)}, {timeOf(a.created_at)} · <b>{a.author.name}</b></div>
          <RichText value={a.body} editable={false} />
        </div>
      ))}
      {!exp.addenda.length && !writing && <p className="muted small">Notes added after signing appear here, dated and signed by their author.</p>}
      {writing && (
        <div className="addendum">
          <RichText value={{}} onChange={setDraft} experimentId={exp.id} minHeight={120} />
          {error && <p className="error small">{error}</p>}
          <div style={{ display: 'flex', gap: '.4rem', marginTop: '.4rem' }}>
            <button className="primary" onClick={add} disabled={!draft}>Add (it can't be changed afterwards)</button>
            <button className="ghost" onClick={() => setWriting(false)}>Cancel</button>
          </div>
        </div>
      )}
    </section>
  )
}
