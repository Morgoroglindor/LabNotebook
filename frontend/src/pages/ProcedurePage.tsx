import type { JSONContent } from '@tiptap/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, ApiError, canWrite, formulaText, longDay, type Dataset, type Experiment, type Molecule, type Project } from '../api'
import RichText from '../components/RichText'
import { useTitle } from '../identity'
import { renderScheme, type Rendered } from '../scheme'
import { compute, type Column, type Grid } from '../stoich'

// The final procedure of a synthesis, written from its notebook entry for a thesis, a paper or its SI: the reaction
// scheme (drawn by Kekulex), the reagents table (from the stoichiometry), and the procedure text, which starts as a
// draft made from the entry (amounts, the steps without what was crossed out, the yield, the characterization from
// the instrument files) and is then edited here. Saved and versioned with the entry; exported to Word, PDF or text.

type T = JSONContent
const SUB = '₀₁₂₃₄₅₆₇₈₉'
const text = (t: string, marks: string[] = []): T => ({ type: 'text', text: t, ...(marks.length ? { marks: marks.map(type => ({ type })) } : {}) })
/** A formula as text nodes with subscript digits (C9H9NO4 -> C, 9, H, 9, NO, 4 with the digits as subscripts). */
function formulaNodes(f: string, marks: string[] = []): T[] {
  if (!/^(?:[A-Z][a-z]?\d*|\(|\)\d*)+[+-]?$/.test(f)) return [text(f, marks)]
  return (f.match(/\d+|\D+/g) || []).map(p => text(p, /^\d+$/.test(p) ? [...marks, 'subscript'] : marks))
}

interface Characterization { label: string; parts: T[] }

/** The steps of the entry: the "Procedure" section (else everything but the template's other sections), without
 *  date stamps, files, data cards and crossed-out text. */
function procedureSteps(body: any): T[] {
  const nodes: T[] = body?.content || []
  const isHeading = (n: T) => n.type === 'heading'
  const name = (n: T) => (n.content || []).map((c: any) => c.text || '').join('').toLowerCase()
  let start = nodes.findIndex(n => isHeading(n) && /procedure|procedimento|experimental/.test(name(n)))
  let picked: T[]
  if (start >= 0) {
    const level = nodes[start].attrs?.level || 2
    const end = nodes.findIndex((n, i) => i > start && isHeading(n) && (n.attrs?.level || 2) <= level)
    picked = nodes.slice(start + 1, end < 0 ? undefined : end)
  } else {
    const skip = /^(aim|objective|results|conclusions?|materials and methods)$/
    picked = []
    let skipping = false
    for (const n of nodes) {
      if (isHeading(n)) { skipping = skip.test(name(n)); continue }
      if (!skipping) picked.push(n)
    }
  }
  // a sentence that only led into a dropped table / file / data card ("TLC after 20 min:") goes with it
  picked = picked.filter((n, i) => {
    const next = picked[i + 1]
    const lead = n.type === 'paragraph' && /:\s*$/.test((n.content || []).map((c: any) => c.text || '').join(''))
    return !(lead && (!next || ['table', 'fileEmbed', 'datasetEmbed'].includes(next.type || '')))
  })
  const clean = (n: T): T | null => {
    if (['dateStamp', 'fileEmbed', 'datasetEmbed', 'table'].includes(n.type || '')) return null
    if (n.type === 'text') return n.marks?.some(m => m.type === 'strike') ? null : n
    if (!n.content) return n
    const content = n.content.map(clean).filter(Boolean) as T[]
    if (['paragraph', 'listItem', 'heading'].includes(n.type || '') && !content.length) return null
    return { ...n, content }
  }
  // lists become running text, as in a published procedure
  const out: T[] = []
  for (const n of picked.map(clean).filter(Boolean) as T[]) {
    if (n.type === 'orderedList' || n.type === 'bulletList') {
      const sentences = (n.content || []).flatMap(li => (li.content || []).flatMap(p => [...(p.content || []), text(' ')]))
      out.push({ type: 'paragraph', content: sentences })
    } else if (n.type === 'paragraph') out.push(n)
  }
  // crossed-out words leave double spaces behind
  const tidy = (n: T): T => {
    if (n.type === 'text') return { ...n, text: (n.text || '').replace(/ {2,}/g, ' ') }
    if (!n.content) return n
    const content = n.content.map(tidy)
    for (let i = 1; i < content.length; i++) {                   // "methanol; " + " colourless": one space
      const a = content[i - 1], b = content[i]
      if (a.type === 'text' && b.type === 'text' && a.text?.endsWith(' ') && b.text?.startsWith(' ')) content[i] = { ...b, text: b.text.slice(1) }
    }
    return { ...n, content }
  }
  return out.map(tidy)
}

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

/** Amounts as journals write them: three significant figures, mg / g, µL / mL, mmol (250 mg, 518 µL, 1.28 mmol). */
function sig3(v: number) {
  if (!Number.isFinite(v) || v === 0) return '0'
  const d = Math.max(0, 2 - Math.floor(Math.log10(Math.abs(v))))
  return Number(v.toFixed(d)).toString()
}
export function journal(kind: 'mass' | 'volume' | 'moles', v: unknown) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return ''
  if (kind === 'mass') return v >= 1 ? `${sig3(v)} g` : `${sig3(v * 1e3)} mg`
  if (kind === 'volume') return v >= 1 ? `${sig3(v)} mL` : `${sig3(v * 1e3)} µL`
  return `${sig3(v * 1e3)} mmol`
}
const equivText = (v: unknown) => (typeof v === 'number' ? (v >= 10 ? v.toFixed(0) : v.toFixed(1)) : '')

function amountRow(c: Column, name: string) {
  const typedVolume = c.cells.volume?.typed || (c.cells.volume && !c.cells.mass?.typed)
  return {
    name, formula: c.mol.formula, mw: c.mol.mw?.toFixed(2) || '',
    amount: typedVolume && c.cells.volume?.value ? journal('volume', c.cells.volume.value) : journal('mass', c.cells.mass?.value),
    moles: journal('moles', c.cells.moles?.value), equiv: equivText(c.cells.equiv?.value),
  }
}

/** One line per instrument file of the entry's samples: HPLC retention time and area %, MS m/z, lambda max. */
async function characterize(datasets: Dataset[]): Promise<Characterization[]> {
  const out: Characterization[] = []
  for (const d of datasets.filter(x => x.status === 'parsed')) {
    const s = d.summary
    if (s.kind === 'chromatogram' && s.main_peak) {
      out.push({ label: `HPLC (${s.channel_nm ? `${s.channel_nm} nm` : 'TIC'})`, parts: [text(`tR ${s.main_peak.rt.toFixed(2)} min, ${s.main_peak.area_pct.toFixed(1)} % area.`)] })
      if (s.has_ms) {
        try {
          const v = await api.get<any>(`datasets/${d.id}/lc/`)
          const top = v.ms?.labels?.[0]
          if (top) out.push({ label: 'MS', parts: [text(`m/z ${top.mz.toFixed(1)} (at ${v.ms.t.toFixed(2)} min).`)] })
        } catch { /* no MS line */ }
      }
    } else if (s.kind === 'spectra' && s.traces?.length) {
      const t = s.traces[0]
      if (t.kind === 'fluorescence' && t.lambda_max) out.push({ label: `Fluorescence (λex ${t.excitation_nm ?? '?'} nm)`, parts: [text(`λem ${t.lambda_max.toFixed(0)} nm.`)] })
      else if (t.lambda_max) out.push({ label: 'UV-vis', parts: [text(`λmax ${t.lambda_max.toFixed(0)} nm${s.count > 1 ? ` (${s.count} spectra)` : ''}.`)] })
    }
  }
  const rank = (c: Characterization) => (/HPLC/.test(c.label) ? 0 : c.label === 'MS' ? 1 : /UV/.test(c.label) ? 2 : 3)
  return out.sort((a, b) => rank(a) - rank(b))
}

function toUnicode(f: string) { return /^(?:[A-Z][a-z]?\d*|\(|\)\d*)+$/.test(f) ? f.replace(/\d/g, d => SUB[Number(d)]) : f }
function inlineText(n: any): string {
  if (n.type === 'text') return n.marks?.some((m: any) => m.type === 'strike') ? '' : n.marks?.some((m: any) => m.type === 'subscript') ? n.text.replace(/\d/g, (d: string) => SUB[Number(d)]) : n.text
  if (n.type === 'tableRow') return (n.content || []).map(inlineText).join('\t')
  if (n.type === 'table') return (n.content || []).map(inlineText).join('\n')
  return (n.content || []).map(inlineText).join('')
}
