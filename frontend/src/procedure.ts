// The final procedure of a synthesis, as a draft made from its notebook entry: shared by the final-procedure page and
// the SI builder (which puts several of them in one Word document).
import type { JSONContent } from '@tiptap/react'
import { api, type Dataset, type Experiment, type Molecule } from './api'
import { characterize as characterizeData } from './characterize'
import { renderScheme, type Rendered } from './scheme'
import { compute, type Column, type Grid } from './stoich'

type T = JSONContent
const SUB = '₀₁₂₃₄₅₆₇₈₉'
export const text = (t: string, marks: string[] = []): T => ({ type: 'text', text: t, ...(marks.length ? { marks: marks.map(type => ({ type })) } : {}) })
/** A formula as text nodes with subscript digits (C9H9NO4 -> C, 9, H, 9, NO, 4 with the digits as subscripts). */
export function formulaNodes(f: string, marks: string[] = []): T[] {
  if (!/^(?:[A-Z][a-z]?\d*|\(|\)\d*)+[+-]?$/.test(f)) return [text(f, marks)]
  return (f.match(/\d+|\D+/g) || []).map(p => text(p, /^\d+$/.test(p) ? [...marks, 'subscript'] : marks))
}

export interface Characterization { label: string; parts: T[] }

/** The steps of the entry: the "Procedure" section (else everything but the template's other sections), without
 *  date stamps, files, data cards and crossed-out text. */
export function procedureSteps(body: any): T[] {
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

export function amountRow(c: Column, name: string) {
  const typedVolume = c.cells.volume?.typed || (c.cells.volume && !c.cells.mass?.typed)
  return {
    name, formula: c.mol.formula, mw: c.mol.mw?.toFixed(2) || '',
    amount: typedVolume && c.cells.volume?.value ? journal('volume', c.cells.volume.value) : journal('mass', c.cells.mass?.value),
    moles: journal('moles', c.cells.moles?.value), equiv: equivText(c.cells.equiv?.value),
  }
}

/** One line per kind of instrument data of the entry's samples (characterize.ts, shared with the sample page). */
export async function characterize(datasets: Dataset[]): Promise<Characterization[]> {
  return (await characterizeData(datasets)).map(l => ({ label: l.label, parts: [text(l.text)] }))
}

export function toUnicode(f: string) { return /^(?:[A-Z][a-z]?\d*|\(|\)\d*)+$/.test(f) ? f.replace(/\d/g, d => SUB[Number(d)]) : f }
export function inlineText(n: any): string {
  if (n.type === 'text') return n.marks?.some((m: any) => m.type === 'strike') ? '' : n.marks?.some((m: any) => m.type === 'subscript') ? n.text.replace(/\d/g, (d: string) => SUB[Number(d)]) : n.text
  if (n.type === 'tableRow') return (n.content || []).map(inlineText).join('\t')
  if (n.type === 'table') return (n.content || []).map(inlineText).join('\n')
  return (n.content || []).map(inlineText).join('')
}

export type Reagent = ReturnType<typeof amountRow>

/** The draft of an entry's procedure: amounts, the steps of its text, the product's yield, the characterisation. */
export function buildDraft(exp: Experiment, molecules: Molecule[], chars: Characterization[]): { doc: T; reagents: Reagent[] } {
  const names = new Map<string, string>()
  for (const s of exp.samples || []) if (s.inchikey && s.name) names.set(s.inchikey, s.name)
  const nameOf = (m: Molecule) => names.get(m.inchikey) || m.formula
  const stoich = compute(molecules.filter(m => m.role === 'reactant'), molecules.filter(m => m.role === 'product'), (exp.stoich || {}) as Grid)
  const reagents = stoich.reactants.map(c => amountRow(c, nameOf(c.mol)))
  const parts: T[] = [text(`${exp.title}. `, ['bold'])]
  stoich.reactants.forEach((_c, i) => {
    const r = reagents[i]
    if (i) parts.push(text(i === stoich.reactants.length - 1 ? ' and ' : ', '))
    parts.push(...formulaNodes(r.name))
    const amounts = [r.amount, r.moles, r.equiv && `${r.equiv} equiv`].filter(Boolean).join(', ')
    if (amounts) parts.push(text(` (${amounts})`))
  })
  if (stoich.reactants.length) parts.push(text(' were used.'))
  const content: T[] = [{ type: 'paragraph', content: parts }, ...procedureSteps(exp.body)]
  for (const p of stoich.products) {
    const mass = p.cells.pmass?.value as number | undefined
    if (!mass) continue
    const y = p.cells.yield?.value as number | undefined
    content.push({ type: 'paragraph', content: [text('The product, '), ...formulaNodes(nameOf(p.mol)),
      text(`, was obtained (${journal('mass', mass)}, ${journal('moles', p.cells.pmoles?.value)}${y ? `, ${y.toFixed(0)} % yield` : ''}).`)] })
  }
  if (chars.length) content.push({ type: 'paragraph', content: chars.flatMap((c, i) => [...(i ? [text(' ')] : []), text(`${c.label}: `, ['bold']), ...c.parts]) })
  return { doc: { type: 'doc', content }, reagents }
}

/** Everything the Word export needs for one entry: its saved final procedure, else the draft. */
export async function loadProcedure(id: number): Promise<{ exp: Experiment; scheme: Rendered; reagents: Reagent[]; doc: T; saved: boolean }> {
  const exp = await api.get<Experiment>(`experiments/${id}/`)
  const ds = await api.get<Dataset[]>(`datasets/?experiment=${id}`)
  const scheme = await renderScheme(exp.drawing)
  const { doc, reagents } = buildDraft(exp, scheme?.molecules || [], await characterize(ds))
  const saved = !!exp.procedure?.content?.length
  return { exp, scheme, reagents, doc: saved ? exp.procedure as T : doc, saved }
}
