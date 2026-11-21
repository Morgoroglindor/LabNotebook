import type { JSONContent } from '@tiptap/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, ApiError, canWrite, formulaText, longDay, type Dataset, type Experiment, type Molecule, type Project } from '../api'
import RichText from '../components/RichText'
import { useTitle } from '../identity'
import { renderScheme, type Rendered } from '../scheme'
import { compute, type Grid } from '../stoich'
import { amountRow, characterize, formulaNodes, inlineText, journal, procedureSteps, text, toUnicode, type Characterization } from '../procedure'

type T = JSONContent

// The final procedure of a synthesis, written from its notebook entry for a thesis, a paper or its SI: the reaction
// scheme (drawn by Kekulex), the reagents table (from the stoichiometry), and the procedure text, which starts as a
// draft made from the entry (amounts, the steps without what was crossed out, the yield, the characterization from
// the instrument files) and is then edited here. Saved and versioned with the entry; exported to Word, PDF or text.

export default function ProcedurePage() {
  const { id } = useParams()
  const [exp, setExp] = useState<Experiment | null>(null)
  const [project, setProject] = useState<Project | null>(null)
  const [scheme, setScheme] = useState<Rendered | null>(null)
  const [chars, setChars] = useState<Characterization[] | null>(null)
  const [doc, setDoc] = useState<T | null>(null)
  const [editorKey, setEditorKey] = useState(0)
  const [save, setSave] = useState<'saved' | 'unsaved' | 'saving' | 'error'>('saved')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const base = useRef(0)
  const timer = useRef<number | undefined>(undefined)
  const pending = useRef<T | null>(null)

  useEffect(() => {
    (async () => {
      const e = await api.get<Experiment>(`experiments/${id}/`)
      base.current = e.version
      setExp(e)
      setProject(await api.get<Project>(`projects/${e.project}/`))
      const ds = await api.get<Dataset[]>(`datasets/?experiment=${id}`)
      setScheme(await renderScheme(e.drawing))
      setChars(await characterize(ds))
    })().catch(err => setError(err.message))
  }, [id])

  useTitle(exp && `Procedure · ${exp.code} ${exp.title}`)
  const molecules: Molecule[] = scheme?.molecules || []
  const names = useMemo(() => {
    const byKey = new Map<string, string>()
    for (const s of exp?.samples || []) if (s.inchikey && s.name) byKey.set(s.inchikey, s.name)
    return byKey
  }, [exp])
  const nameOf = (m: Molecule) => names.get(m.inchikey) || m.formula
  const stoich = useMemo(() => compute(molecules.filter(m => m.role === 'reactant'), molecules.filter(m => m.role === 'product'), (exp?.stoich || {}) as Grid),
    [molecules, exp])

  const reagents = useMemo(() => stoich.reactants.map(c => amountRow(c, nameOf(c.mol))), [stoich])   // eslint-disable-line react-hooks/exhaustive-deps

  const draft = useCallback((): T => {
    if (!exp) return { type: 'doc', content: [] }
    const parts: T[] = [text(`${exp.title}. `, ['bold'])]
    const reac = stoich.reactants
    if (reac.length) {
      reac.forEach((c, i) => {
        const r = amountRow(c, nameOf(c.mol))
        if (i) parts.push(text(i === reac.length - 1 ? ' and ' : ', '))
        parts.push(...formulaNodes(r.name))
        const amounts = [r.amount, r.moles, r.equiv && `${r.equiv} equiv`].filter(Boolean).join(', ')
        if (amounts) parts.push(text(` (${amounts})`))
      })
      parts.push(text(' were used.'))
    }
    const content: T[] = [{ type: 'paragraph', content: parts }, ...procedureSteps(exp.body)]
    for (const p of stoich.products) {
      const mass = p.cells.pmass?.value as number | undefined
      if (!mass) continue
      const y = p.cells.yield?.value as number | undefined
      content.push({ type: 'paragraph', content: [text('The product, '), ...formulaNodes(nameOf(p.mol)),
        text(`, was obtained (${journal('mass', mass)}, ${journal('moles', p.cells.pmoles?.value)}${y ? `, ${y.toFixed(0)} % yield` : ''}).`)] })
    }
    if (chars?.length) content.push({ type: 'paragraph', content: chars.flatMap((c, i) => [...(i ? [text(' ')] : []), text(`${c.label}: `, ['bold']), ...c.parts]) })
    return { type: 'doc', content }
  }, [exp, stoich, chars])                                    // eslint-disable-line react-hooks/exhaustive-deps

  // the saved procedure, else a draft from the entry (once the scheme and data are in)
  useEffect(() => {
    if (!exp || !scheme || chars === null || doc) return
    setDoc(exp.procedure?.content?.length ? exp.procedure as T : draft())
    setEditorKey(k => k + 1)
  }, [exp, scheme, chars, doc, draft])

  const write = !!exp && !!project && canWrite(project.my_role) && !exp.locked
  const flush = useCallback(async () => {
    clearTimeout(timer.current)
    if (!pending.current || !write) return
    const body = pending.current
    pending.current = null
    setSave('saving')
    try {
      const e = await api.patch<Experiment>(`experiments/${id}/`, { procedure: body, base_version: base.current })
      base.current = e.version
      setSave(pending.current ? 'unsaved' : 'saved')
    } catch (err) {
      pending.current = body
      setSave('error'); setMessage(err instanceof ApiError && err.status === 409 ? 'Someone else saved the entry meanwhile: reload the page.' : (err as Error).message)
    }
  }, [id, write])
  useEffect(() => () => { flush() }, [flush])

  if (error) return <div className="page"><p className="error">{error}</p></div>
  if (!exp || !project) return <div className="page muted">Loading…</div>
  const source = `From the lab notebook: ${exp.code} (version ${exp.version}), ${exp.created_by.name}, ${longDay(exp.created_at)}.`

  async function exportWord() {
    await flush()
    setMessage('Making the Word file…')
    try {
      const r = await fetch(`/api/experiments/${exp!.id}/export/`, {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRFToken': decodeURIComponent(document.cookie.split('; ').find(c => c.startsWith('csrftoken='))?.split('=')[1] || '') },
        body: JSON.stringify({ title: exp!.title, scheme: scheme?.png, reagents, body: doc, source }),
      })
      if (!r.ok) throw new Error(`Export failed (${r.status})`)
      const blob = await r.blob()
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = (r.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/)?.[1] || `${exp!.code}.docx`
      a.click(); URL.revokeObjectURL(a.href)
      setMessage('Word file downloaded.')
    } catch (err) { setMessage((err as Error).message) }
  }
  async function exportPdf() {
    await flush()
    api.post(`experiments/${exp!.id}/note_export/`, { format: 'pdf' }).catch(() => {})
    window.print()
  }
  async function copyText() {
    const lines = [exp!.title, '', ...reagents.map(r => `${toUnicode(r.name)}: ${[r.amount, r.moles, r.equiv && `${r.equiv} equiv`].filter(Boolean).join(', ')}`), '',
      ...(doc?.content || []).map(n => inlineText(n)), '', source]
    await navigator.clipboard.writeText(lines.join('\n'))
    api.post(`experiments/${exp!.id}/note_export/`, { format: 'text' }).catch(() => {})
    setMessage('Copied as text (formulas with subscript digits).')
  }

  return (
    <div className="page procedure-page">
      <div className="crumbs no-print"><Link to="/">Projects</Link> / <Link to={`/p/${project.id}`}>{project.code}</Link> / <Link to={`/e/${exp.id}`}>{exp.code}</Link> /</div>
      <div className="page-head no-print">
        <h1>Final procedure</h1>
        <span className={`badge ${exp.locked ? 'saved' : save}`}>{exp.locked ? '✍ entry signed: read only' : { saved: 'Saved with the entry', unsaved: 'Unsaved changes', saving: 'Saving…', error: 'Not saved' }[save]}</span>
      </div>
      <div className="procedure-actions no-print">
        <button className="primary" onClick={exportWord} disabled={!doc}>⤓ Word (.docx)</button>
        <button onClick={exportPdf} disabled={!doc}>🖶 PDF / print</button>
        <button onClick={copyText} disabled={!doc}>⧉ Copy as text</button>
        {write && <button className="ghost" disabled={!doc} onClick={() => {
          if (doc && exp.procedure?.content?.length && !confirm('Replace the text with a new draft made from the entry? (The current text stays in the history.)')) return
          const d = draft(); setDoc(d); setEditorKey(k => k + 1); pending.current = d; setSave('unsaved'); flush()
        }}>↻ Make the draft again from the entry</button>}
        {message && <span className="muted small">{message}</span>}
      </div>

      <article className="procedure-doc">
        <h1 className="proc-title">{exp.title}</h1>
        {scheme?.png ? <img className="proc-scheme" src={scheme.png} alt="Reaction scheme" /> : scheme ? null : <p className="muted no-print">Drawing the scheme…</p>}
        {reagents.length > 0 && (
          <table className="proc-table">
            <thead><tr><th>Compound</th><th>MW (g/mol)</th><th>Amount</th><th>n</th><th>Equiv.</th></tr></thead>
            <tbody>{reagents.map((r, i) => (
              <tr key={i}><td>{formulaText(r.name)}</td><td>{r.mw}</td><td>{r.amount}</td><td>{r.moles}</td><td>{r.equiv}</td></tr>
            ))}</tbody>
          </table>
        )}
        {doc ? (
          <RichText key={editorKey} value={doc} editable={write} experimentId={exp.id} minHeight={160}
            onChange={d => { setDoc(d); pending.current = d; setSave('unsaved'); clearTimeout(timer.current); timer.current = window.setTimeout(flush, 2500) }} />
        ) : <p className="muted">Writing the draft from the entry…</p>}
        <p className="proc-source">{source}</p>
      </article>
      <p className="muted small no-print">The draft takes the amounts from the stoichiometry, the steps from the entry's “Procedure” section (crossed-out
        text, dates and data cards left out), the yield, and the characterization from the instrument files of its samples. Edit it freely: it is saved
        with the entry and every change is in its history. Names come from the samples made from each molecule; otherwise formulas are used.</p>
    </div>
  )
}

