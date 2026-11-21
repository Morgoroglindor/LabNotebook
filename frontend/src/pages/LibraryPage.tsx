import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api, formatDate, formatSize, type Project, type User } from '../api'
import { useTitle } from '../identity'
import { loadRDKit } from '../rdkit'
import { track } from '../telemetry'

interface Compound { name: string; role: string; smiles: string; inchikey?: string }
interface Procedure { title: string; text: string; conditions: string; yield: string; compounds: Compound[]; checked?: boolean }
export interface KDoc { id: number; project: number | null; project_code: string | null; title: string; kind: string; kind_label: string; authors: string
  year: number | null; doi: string; original_name: string; size: number; summary: string; extracted: { procedures?: Procedure[]; keywords?: string[] }
  status: string; error: string; analysed_by: string; analysed_at: string | null; uploaded_by: User; uploaded_at: string; has_text: boolean; ocr_pages: number }
interface Settings { ai: boolean; provider: 'local' | 'anthropic' | null; model: string | null; admin: boolean; ocr: boolean }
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
  const load = () => api.get<KDoc[]>(`knowledge/${q ? `?q=${encodeURIComponent(q)}` : ''}`).then(setDocs)
  useEffect(() => { load() }, [q])                         // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { api.get<Settings>('knowledge/settings/').then(setSettings) }, [])
  const analysing = docs?.some(d => d.status === 'analysing' || d.status === 'reading')
  useEffect(() => { if (!analysing) return; const t = setInterval(load, 5000); return () => clearInterval(t) }, [analysing])   // eslint-disable-line react-hooks/exhaustive-deps
  if (!docs || !settings) return <div className="page muted">Loading…</div>
  return (
    <div className="page">
      <div className="page-head"><h1>Library</h1><span className="muted small">the lab's past papers, theses and procedures</span>
        <span className="spacer" />{settings.admin && <button className="small primary" onClick={() => setAdding(!adding)}>＋ Add a document</button>}</div>
      {settings.ai ? (settings.provider === 'local'
        ? <p className="note small">✦ AI assistant on: {settings.model}, an open model running on the notebook's own server. Documents and questions never leave it.
          A long document takes a few minutes to read.</p>
        : <p className="note small">✦ AI assistant on ({settings.model}): documents an administrator asks it to read, and questions asked here, are sent to
          Anthropic's API to be read (billed per document and question; see the README).</p>)
        : settings.admin && <p className="muted small">The AI assistant is off: documents are searched and linked by their words. To let a model read them
          (procedures and compounds) and answer questions, set AI_ASSISTANT=on in the server's .env: it runs on the server itself (see the README).</p>}
      {adding && <AddForm ai={settings.ai} onDone={() => { setAdding(false); load() }} />}
      {settings.ai && <Ask />}
      <form className="row-form" onSubmit={e => { e.preventDefault(); const v = new FormData(e.currentTarget).get('q') as string; setParams(v ? { q: v } : {}) }}>
        <input name="q" defaultValue={q} placeholder="Search the library: a compound, a reaction, an author…" style={{ flex: 1 }} /><button>Search</button></form>
      {docs.length === 0 ? <div className="empty small">{q ? 'Nothing found.' : 'No documents yet. Administrators add the lab\'s past papers, theses and procedures here.'}</div> : (
        <ul className="library">{docs.map(d => (
          <li key={d.id} className="card">
            <button className="link lib-title" onClick={() => setOpen(open === d.id ? null : d.id)}>{d.title}</button>
            <div className="muted small">{d.kind_label}{d.year ? ` · ${d.year}` : ''}{d.authors && ` · ${d.authors}`}{d.project_code ? ` · ${d.project_code} only` : ''}
              {' · '}{d.extracted.procedures?.length ? `${d.extracted.procedures.length} procedures` : d.status === 'analysing' ? '✦ being read…' : d.status === 'reading' ? '🔍 reading the scanned pages…' : d.status === 'failed' ? <span className="error">not read: {d.error}</span> : d.has_text ? 'text searchable' : 'no text (scanned?)'}</div>
            {open === d.id && <DocDetail d={d} settings={settings} onChanged={load} />}
          </li>))}</ul>
      )}
    </div>
  )
}

function AddForm({ ai, onDone }: { ai: boolean; onDone: () => void }) {
  const file = useRef<HTMLInputElement>(null)
  const [f, setF] = useState({ title: '', kind: 'paper', authors: '', year: '', doi: '', project: '', analyse: ai })
  const [projects, setProjects] = useState<Project[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { api.get<Project[]>('projects/?all=1').then(setProjects) }, [])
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
        <option value="">the whole lab</option>{projects.map(p => <option key={p.id} value={p.id}>members of {p.code} only</option>)}</select></label>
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
        {settings.admin && settings.ai && d.status !== 'analysing' && <button className="small" onClick={async () => { track('library analyse'); await api.post(`knowledge/${d.id}/analyse/`, {}); onChanged() }}>
          ✦ {d.analysed_at ? 'Read again with the AI' : 'Let the AI read it'}</button>}
        {settings.admin && settings.ocr && d.original_name && SCANS.some(x => d.original_name.toLowerCase().endsWith(x))
          && d.status !== 'reading' && d.status !== 'analysing' && <button className="small" title="Read the pages that are pictures (scans) by OCR"
            onClick={async () => { track('library ocr'); await api.post(`knowledge/${d.id}/ocr/`, {}); onChanged() }}>
          🔍 {d.ocr_pages ? 'Read the scanned pages again' : 'Read scanned pages'}</button>}
        {settings.admin && <button className="small ghost" onClick={async () => { if (confirm(`Remove “${d.title}” from the library?`)) { await api.del(`knowledge/${d.id}/`); onChanged() } }}>Remove</button>}
        <span className="muted small">added by {d.uploaded_by.name}, {formatDate(d.uploaded_at)}{d.analysed_at && ` · read by ${d.analysed_by} ${formatDate(d.analysed_at)}`}</span>
      </div>
      {d.ocr_pages > 0 && <p className="note small">🔍 The text of {d.ocr_pages === 1 ? 'one page' : `${d.ocr_pages} pages`} was read from a scan (OCR): words are
        nearly always right, but numbers, subscripts and superscripts less so. Check amounts and yields against the original.</p>}
      {d.error && d.status !== 'failed' && <p className="error small">{d.error}</p>}
      {d.summary && <p>{d.summary}</p>}
      {d.extracted.keywords?.length ? <p className="small">{d.extracted.keywords.map(k => <span key={k} className="chip" style={{ marginRight: '.3rem' }}>{k}</span>)}</p> : null}
      {d.extracted.procedures?.map((p, i) => (
        <details key={i} className="lib-proc"><summary><b>{p.title}</b>{p.yield && <span className="muted"> · {p.yield}</span>}
          {p.checked === false && <span className="error small" title="The model listed it, but its heading was not found in the document: it may be mixed up or invented"> · ⚠ not found in the document</span>}</summary>
          {p.conditions && <p className="small"><b>Conditions:</b> {p.conditions}</p>}
          <p className="small lib-text">{p.text}</p>
          <p className="small">{p.compounds.map((c, j) => <span key={j} className="chip" title={c.smiles || 'no structure given'} style={{ marginRight: '.3rem' }}>
            {c.role}: {c.name}{c.inchikey ? ' ⌬' : ''}</span>)}</p>
        </details>))}
      {d.extracted.procedures?.length ? <p className="muted small">The text of each procedure is copied from the document, and its title and yield are read from it; the
        conditions and the list of compounds are the AI's reading: check them against the original. ⌬ = structure known.</p> : null}
    </div>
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
