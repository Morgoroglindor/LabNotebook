import type { JSONContent } from '@tiptap/react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { api, formatDate, formatSize, type Project, type User } from '../api'
import { useAuth } from '../auth'
import { useTitle } from '../identity'
import { loadRDKit } from '../rdkit'
import { track } from '../telemetry'
import { drawable, reactionFromLibrary, type Structure } from '../reaction_from_library'
import { LibraryStructures } from './LibraryStructures'

interface Compound { name: string; role: string; smiles: string; inchikey?: string }
interface Procedure { title: string; text: string; conditions: string; yield: string; compounds: Compound[]; checked?: boolean }
export interface KDoc { id: number; can_change: boolean; project: number | null; project_code: string | null; title: string; kind: string; kind_label: string; authors: string
  group: number | null; group_name: string | null; year: number | null; doi: string; original_name: string; size: number; summary: string; extracted: { procedures?: Procedure[]; keywords?: string[]; figures?: FiguresRead }
  status: string; error: string; analysed_by: string; analysed_at: string | null; uploaded_by: User; uploaded_at: string; has_text: boolean; ocr_pages: number }
/** What reading a document's figures found (see ⌬ Structures). */
interface FiguresRead { reading?: boolean; names?: number; drawings?: number; suggested?: string[]; not_found?: Record<string, string>; error?: string }

interface Settings { ai: boolean; provider: 'local' | 'anthropic' | null; model: string | null; admin: boolean; ocr: boolean; pubchem: boolean; figures: boolean; adds: boolean }
const SCANS = ['.pdf', '.png', '.jpg', '.jpeg', '.tif', '.tiff']

const KINDS: [string, string][] = [['paper', 'Paper'], ['thesis', 'Thesis or chapter'], ['procedure', 'Procedure'], ['notes', 'Notes'], ['other', 'Other']]

/** The lab's knowledge library: past papers, theses, procedures and notes, so new work is linked to what the lab
 *  already did. Administrators add documents; the optional AI assistant reads them (procedures, compounds) and answers
 *  questions about them. */
export default function LibraryPage() {
  const [params, setParams] = useSearchParams()
  const q = params.get('q') || ''
  const [docs, setDocs] = useState<KDoc[] | null>(null)
  const [settings, setSettings] = useState<Settings | null>(null)
  const [open, setOpen] = useState<number | null>(Number(params.get('d')) || null)
  const [adding, setAdding] = useState(false)
  useTitle('Library')
  const [version, setVersion] = useState(0)            // the structures panel reloads with the documents
  const load = () => api.get<KDoc[]>(`knowledge/${q ? `?q=${encodeURIComponent(q)}` : ''}`).then(d => { setDocs(d); setVersion(v => v + 1) })
  useEffect(() => { load() }, [q])                         // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { api.get<Settings>('knowledge/settings/').then(setSettings) }, [])
  const analysing = docs?.some(d => d.status === 'analysing' || d.status === 'reading')
  useEffect(() => { if (!analysing) return; const t = setInterval(load, 5000); return () => clearInterval(t) }, [analysing])   // eslint-disable-line react-hooks/exhaustive-deps
  if (!docs || !settings) return <div className="page muted">Loading…</div>
  return (
    <div className="page">
      <div className="page-head"><h1>Library</h1><span className="muted small">the lab's past papers, theses and procedures</span>
        <span className="spacer" />{(settings.admin || settings.adds) && <button className="small primary" onClick={() => setAdding(!adding)}>＋ Add a document</button>}</div>
      {settings.ai ? (settings.provider === 'local'
        ? <p className="note small">✦ AI assistant on: {settings.model}, an open model running on the notebook's own server. Documents and questions never leave it.
          A long document takes a few minutes to read.</p>
        : <p className="note small">✦ AI assistant on ({settings.model}): documents an administrator asks it to read, and questions asked here, are sent to
          Anthropic's API to be read (billed per document and question; see the README).</p>)
        : settings.admin && <p className="muted small">The AI assistant is off: documents are searched and linked by their words. To let a model read them
          (procedures and compounds) and answer questions, set AI_ASSISTANT=on in the server's .env: it runs on the server itself (see the README).</p>}
      {adding && <AddForm ai={settings.ai} keeper={settings.admin} onDone={() => { setAdding(false); load() }} />}
      {settings.ai && <Ask />}
      <LibraryStructures admin={settings.admin} version={version} />
      <form className="row-form" onSubmit={e => { e.preventDefault(); const v = new FormData(e.currentTarget).get('q') as string; setParams(v ? { q: v } : {}) }}>
        <input name="q" defaultValue={q} placeholder="Search the library: a compound, a reaction, an author…" style={{ flex: 1 }} /><button>Search</button></form>
      {docs.length === 0 ? <div className="empty small">{q ? 'Nothing found.' : 'No documents yet. Administrators add the lab\'s past papers, theses and procedures here.'}</div> : (
        <ul className="library">{docs.map(d => (
          <li key={d.id} className="card">
            <button className="link lib-title" onClick={() => setOpen(open === d.id ? null : d.id)}>{d.title}</button>
            <div className="muted small">{d.kind_label}{d.year ? ` · ${d.year}` : ''}{d.authors && ` · ${d.authors}`}{d.project_code ? ` · ${d.project_code} only` : d.group_name ? ` · ${d.group_name}` : ''}
              {' · '}{d.extracted.procedures?.length ? `${d.extracted.procedures.length} procedures` : d.status === 'analysing' ? '✦ being read…' : d.status === 'reading' ? '🔍 reading the scanned pages…' : d.status === 'failed' ? <span className="error">not read: {d.error}</span> : d.has_text ? 'text searchable' : 'no text (scanned?)'}</div>
            {open === d.id && <DocDetail d={d} settings={settings} onChanged={load} />}
          </li>))}</ul>
      )}
    </div>
  )
}

/** A document added to the library. Those who keep it (PIs, lab managers, administrators) add for the whole lab, a
 *  group or a project; anyone else who writes in a project adds to that project's library only. */
function AddForm({ ai, keeper, onDone }: { ai: boolean; keeper: boolean; onDone: () => void }) {
  const { user } = useAuth()
  const file = useRef<HTMLInputElement>(null)
  const [f, setF] = useState({ title: '', kind: 'paper', authors: '', year: '', doi: '', project: '', analyse: ai })
  const [projects, setProjects] = useState<Project[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    api.get<Project[]>(keeper ? 'projects/?all=1' : 'projects/').then(ps => {
      const mine = keeper ? ps : ps.filter(p => p.my_role === 'owner' || p.my_role === 'member')
      setProjects(mine)
      if (!keeper && mine[0]) setF(prev => ({ ...prev, project: String(mine[0].id) }))
    })
  }, [keeper])
  async function save(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('')
    try {
      const fd = new FormData()
      const up = file.current?.files?.[0]
      if (up) fd.append('file', up)
      Object.entries(f).forEach(([k, v]) => fd.append(k, String(v)))
      await api.post('knowledge/', fd)
      if (f.analyse) track('library analyse')
      onDone()
    } catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }
  const set = (k: string, v: string | boolean) => setF({ ...f, [k]: v })
  return (
    <form className="card lib-add" onSubmit={save}>
      <label>File (PDF, Word, text, or a scan or photo of pages)<input ref={file} type="file" accept=".pdf,.docx,.txt,.md,.png,.jpg,.jpeg,.tif,.tiff" required /></label>
      <label>Title<input value={f.title} onChange={e => set('title', e.target.value)} placeholder="(the file name if empty)" /></label>
      <div className="lib-row">
        <label>Kind<select value={f.kind} onChange={e => set('kind', e.target.value)}>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label>Year<input value={f.year} onChange={e => set('year', e.target.value)} inputMode="numeric" style={{ width: '6rem' }} /></label>
        <label className="grow">Authors<input value={f.authors} onChange={e => set('authors', e.target.value)} /></label>
        <label>DOI<input value={f.doi} onChange={e => set('doi', e.target.value)} /></label>
      </div>
      <label>Who may see it<select value={f.project} onChange={e => set('project', e.target.value)}>
        {keeper && <><option value="">the whole lab</option>{user?.group_name && <option value="group">the {user.group_name} (its library)</option>}</>}
        {projects.map(p => <option key={p.id} value={p.id}>members of {p.code} only</option>)}</select></label>
      {!keeper && <p className="muted small">You add to the library of a project you write in; its members see it. The whole lab’s library is kept by PIs and lab managers.</p>}
      {ai && <label className="inline check"><input type="checkbox" checked={f.analyse} onChange={e => set('analyse', e.target.checked)} /> Let the AI read it
        (lists its procedures and compounds)</label>}
      {error && <p className="error small">{error}</p>}
      <div><button className="primary" disabled={busy}>{busy ? 'Adding…' : 'Add to the library'}</button> <button type="button" className="ghost" onClick={onDone}>Cancel</button></div>
    </form>
  )
}

function DocDetail({ d, settings, onChanged }: { d: KDoc; settings: Settings; onChanged: () => void }) {
  // InChIKeys of the compounds the AI gave a structure for, made here (RDKit) and saved: they link entries to the document
  useEffect(() => {
    const missing: [string, string][] = []
    d.extracted.procedures?.forEach((p, i) => p.compounds.forEach((c, j) => { if (c.smiles && !c.inchikey) missing.push([`${i}.${j}`, c.smiles]) }))
    if (!missing.length) return
    loadRDKit().then(RD => {
      const keys: Record<string, string> = {}
      for (const [ref, smi] of missing) {
        const m = RD.get_mol(smi)
        if (!m) continue
        try { const k = RD.get_inchikey_for_inchi(m.get_inchi()); if (k) keys[ref] = k } finally { m.delete() }
      }
      if (Object.keys(keys).length) api.post(`knowledge/${d.id}/compounds/`, { keys }).then(onChanged)
    })
  }, [d.id, d.analysed_at])                                  // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="lib-detail">
      <div className="row-actions">
        {d.original_name && <a className="button small" href={`/api/knowledge/${d.id}/file/`}>⤓ {d.original_name} ({formatSize(d.size)})</a>}
        {d.doi && <a className="button small ghost" href={`https://doi.org/${d.doi}`} target="_blank" rel="noreferrer">doi:{d.doi}</a>}
        {d.can_change && settings.ai && d.status !== 'analysing' && <button className="small" onClick={async () => { track('library analyse'); await api.post(`knowledge/${d.id}/analyse/`, {}); onChanged() }}>
          ✦ {d.analysed_at ? 'Read again with the AI' : 'Let the AI read it'}</button>}
        {d.can_change && settings.ocr && d.original_name && SCANS.some(x => d.original_name.toLowerCase().endsWith(x))
          && d.status !== 'reading' && d.status !== 'analysing' && <button className="small" title="Read the pages that are pictures (scans) by OCR"
            onClick={async () => { track('library ocr'); await api.post(`knowledge/${d.id}/ocr/`, {}); onChanged() }}>
          🔍 {d.ocr_pages ? 'Read the scanned pages again' : 'Read scanned pages'}</button>}
        {settings.admin && settings.figures && d.original_name.toLowerCase().endsWith('.pdf') && d.extracted.procedures?.length ? <button className="small"
          title="Read the structures drawn in its figures, for its compounds without one: suggestions to check, under ⌬ Structures"
          onClick={async () => { track('library read figures'); await api.post(`knowledge/structures/figures/${d.id}/`, {}); alert('Reading its figures: the structures found appear under ⌬ Structures as suggestions, in a few minutes.') }}>
          ⌬ Read structures from its figures</button> : null}
        {d.can_change && <button className="small ghost" onClick={async () => { if (confirm(`Remove “${d.title}” from the library?`)) { await api.del(`knowledge/${d.id}/`); onChanged() } }}>Remove</button>}
        <span className="muted small">added by {d.uploaded_by.name}, {formatDate(d.uploaded_at)}{d.analysed_at && ` · read by ${d.analysed_by} ${formatDate(d.analysed_at)}`}</span>
      </div>
      {d.ocr_pages > 0 && <p className="note small">🔍 The text of {d.ocr_pages === 1 ? 'one page' : `${d.ocr_pages} pages`} was read from a scan (OCR): words are
        nearly always right, but numbers, subscripts and superscripts less so. Check amounts and yields against the original.</p>}
      {d.error && d.status !== 'failed' && <p className="error small">{d.error}</p>}
      {d.summary && <p>{d.summary}</p>}
      {d.extracted.figures && <FiguresNote f={d.extracted.figures} />}
      {d.extracted.keywords?.length ? <p className="small">{d.extracted.keywords.map(k => <span key={k} className="chip" style={{ marginRight: '.3rem' }}>{k}</span>)}</p> : null}
      {d.extracted.procedures?.map((p, i) => (
        <details key={i} className="lib-proc"><summary><b>{p.title}</b>{p.yield && <span className="muted"> · {p.yield}</span>}
          {p.checked === false && <span className="error small" title="The model listed it, but its heading was not found in the document: it may be mixed up or invented"> · ⚠ not found in the document</span>}</summary>
          {p.conditions && <p className="small"><b>Conditions:</b> {p.conditions}</p>}
          <p className="small lib-text">{p.text}</p>
          <p className="small">{p.compounds.map((c, j) => <span key={j} className="chip" title={c.smiles || 'no structure given'} style={{ marginRight: '.3rem' }}>
            {c.role}: {c.name}{c.inchikey ? ' ⌬' : ''}</span>)}</p>
          <StartEntry docId={d.id} index={i} />
        </details>))}
      {d.extracted.procedures?.length ? <p className="muted small">The text of each procedure is copied from the document, and its title and yield are read from it; the
        conditions and the list of compounds are the AI's reading: check them against the original. ⌬ = structure known.</p> : null}
    </div>
  )
}

function FiguresNote({ f }: { f: FiguresRead }) {
  if (f.reading) return <p className="muted small">⌬ Reading its figures… the structures found appear under ⌬ Structures, to be checked.</p>
  if (f.error) return <p className="error small">⌬ Its figures could not be read: {f.error}</p>
  const missed = Object.keys(f.not_found || {})
  return (
    <p className="muted small">⌬ Figures read{f.drawings !== undefined && `: ${f.drawings} drawing${f.drawings === 1 ? '' : 's'}`}.
      {f.suggested?.length ? <> Suggested (under ⌬ Structures, to be checked): <b>{f.suggested.join(', ')}</b>.</> : ' Nothing to suggest.'}
      {missed.length > 0 && <span title={missed.map(n => `${n}: ${f.not_found![n]}`).join('\n')}> Not found: {missed.slice(0, 6).join(', ')}{missed.length > 6 ? '…' : ''}.</span>}</p>
  )
}

function Ask() {
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [a, setA] = useState<{ answer: string; sources: { id: number; title: string; year: number | null; cited: boolean }[] } | null>(null)
  const [error, setError] = useState('')
  async function ask(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError(''); setA(null); track('library ask')
    try { setA(await api.post('knowledge/ask/', { question: q })) } catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }
  return (
    <section className="card lib-ask">
      <form className="row-form" onSubmit={ask}><input value={q} onChange={e => setQ(e.target.value)} placeholder="Ask the library: how did we make betanin derivatives? Which conditions worked for the esterification?" style={{ flex: 1 }} />
        <button className="primary" disabled={busy || q.trim().length < 5}>{busy ? 'Reading…' : '✦ Ask'}</button></form>
      {error && <p className="error small">{error}</p>}
      {a && <div className="lib-answer"><p style={{ whiteSpace: 'pre-wrap' }}>{a.answer}</p>
        {a.sources.length > 0 && <p className="muted small">From: {a.sources.map((s, i) => <span key={s.id}>{i ? '; ' : ''}<Link to={`/library?d=${s.id}`}>[{i + 1}] {s.title}{s.year ? ` (${s.year})` : ''}</Link>{s.cited ? '' : ' (not cited)'}</span>)}</p>}
        <p className="muted small">An AI's answer from the documents above: check it against them.</p></div>}
    </section>
  )
}

/** "From the lab's library" on an entry: the documents it relates to (same compounds, or its words). */
/** ＋ New entry from this: a page of today in a project one writes in, the procedure quoted in its Procedure section. */
function StartEntry({ docId, index }: { docId: number; index: number }) {
  const [projects, setProjects] = useState<Project[] | null>(null)
  const [project, setProject] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const navigate = useNavigate()
  if (!projects) return <button className="small" onClick={() => api.get<Project[]>('projects/').then(ps => {
    const mine = ps.filter(p => p.my_role === 'owner' || p.my_role === 'member'); setProjects(mine); setProject(mine[0] ? String(mine[0].id) : '')
  })}>＋ New entry from this</button>
  return (
    <div className="row-actions">
      {projects.length === 0 ? <span className="muted small">You write in no project yet.</span> : <>
        <select className="small" value={project} onChange={e => setProject(e.target.value)} aria-label="Project of the new entry">
          {projects.map(p => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}</select>
        <button className="small primary" disabled={busy} onClick={async () => {
          setError(''); setBusy(true)
          try {
            track('library start entry')
            const r = await api.post<{ entry: number; version: number; structures: Structure[]; conditions: string; text: string }>(`knowledge/${docId}/start/`, { procedure: index, project: Number(project) })
            if (drawable(r.structures)) {                        // the reaction and its table, saved with the entry
              const rx = await reactionFromLibrary(r.structures, r.conditions, r.text)
              if (rx) await api.patch(`experiments/${r.entry}/`, { base_version: r.version, drawing: rx.sed, molecules: rx.molecules.map(m => ({ inchikey: m.inchikey, smiles: m.smiles, formula: m.formula, role: m.role, mw: m.mw })),
                smiles: rx.molecules.map(m => m.smiles).join('.'), inchikeys: rx.molecules.map(m => m.inchikey).filter(Boolean).join(' '), stoich: rx.grid })
            }
            navigate(`/e/${r.entry}`)
          } catch (e) { setError((e as Error).message); setBusy(false) }
        }}>{busy ? 'Starting…' : 'Start the entry'}</button></>}
      <button className="small ghost" onClick={() => setProjects(null)}>Cancel</button>
      {error && <span className="error small">{error}</span>}
    </div>
  )
}

export interface ProcHit { doc: { id: number; title: string; year: number | null; why: string }; index: number; title: string; yield_: string; conditions: string
  checked: boolean; text: string; compounds: string[]; structures: Structure[]; blocks: JSONContent[] }

/** 📚 From the library, on an entry: the library's procedures about its compounds, or found by words; one is inserted
 *  into the text where the cursor is (quoted, with where it comes from). */
export function LibraryProcedures({ experimentId, onInsert }: { experimentId: number; onInsert?: (hit: ProcHit) => Promise<void> | void }) {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<ProcHit[] | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [done, setDone] = useState('')
  const search = (words: string) => api.get<ProcHit[]>(words ? `knowledge/procedures/?q=${encodeURIComponent(words)}` : `knowledge/procedures/?experiment=${experimentId}`)
    .then(setHits).catch(() => setHits([]))
  useEffect(() => { search('') }, [experimentId])   // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="card side-card">
      <h3 className="rule-title">📚 Procedures from the library</h3>
      <form className="row-form" onSubmit={e => { e.preventDefault(); search(q.trim()) }}>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="a compound, a reaction…" aria-label="Find a procedure in the library" style={{ flex: 1 }} />
        <button className="small">Find</button></form>
      {hits === null ? <p className="muted small">…</p> : hits.length === 0
        ? <p className="muted small">{q ? 'No procedure found.' : 'None about this entry\'s compounds yet: search by words.'}</p> : (
        <ul className="refs">{hits.map(h => {
          const key = `${h.doc.id}.${h.index}`
          return (
            <li key={key}>
              <button className="link" onClick={() => setOpen(open === key ? null : key)}>{h.title}</button>{h.yield_ && <span className="muted small"> · {h.yield_}</span>}
              {!h.checked && <span className="error small"> · ⚠ check it</span>}
              <div className="muted small"><Link to={`/library?d=${h.doc.id}`}>{h.doc.title}</Link>{h.doc.year ? ` (${h.doc.year})` : ''}{h.doc.why && ` · ${h.doc.why}`}</div>
              {open === key && <>
                {h.conditions && <p className="small"><b>Conditions:</b> {h.conditions}</p>}
                <p className="small lib-text">{h.text}</p>
                {onInsert ? <button className="small primary" onClick={async () => { await onInsert(h); setDone(key); track('library insert procedure') }}>
                  {done === key ? '✓ Inserted' : drawable(h.structures) ? 'Insert, with the reaction and its table' : 'Insert into the text'}</button>
                  : <span className="muted small">The entry is signed: add it in an addendum.</span>}
                {onInsert && !drawable(h.structures) && <p className="muted small">No structure is known for its compounds (OPSIN reads systematic names only): the text alone goes in.</p>}
              </>}
            </li>)
        })}</ul>)}
    </div>
  )
}

export function LibraryCard({ experimentId }: { experimentId: number }) {
  const [docs, setDocs] = useState<{ id: number; title: string; kind: string; year: number | null; why: string; procedure?: string }[]>([])
  useEffect(() => { api.get<typeof docs>(`knowledge/related/?experiment=${experimentId}`).then(setDocs).catch(() => setDocs([])) }, [experimentId])
  if (!docs.length) return null
  return (
    <div className="card side-card">
      <h3 className="rule-title">From the lab's library</h3>
      <ul className="refs">{docs.map(d => (
        <li key={d.id}><Link to={`/library?d=${d.id}`}>{d.title}</Link>{d.year && <span className="muted small"> ({d.year})</span>}
          <div className="muted small">{d.kind} · {d.why}{d.procedure && ` · ${d.procedure}`}</div></li>))}</ul>
    </div>
  )
}
