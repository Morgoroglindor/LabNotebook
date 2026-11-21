// More blocks of an entry's text:
//   citation   "(Smith et al. 2021)" in a sentence: a paper found by its DOI (the project's References keep the details)
//   solution   ⚗ a solution or dilution worked out in the text: what to weigh or pipette, kept with its inputs
// and the photo mark-up (arrows, circles, text on an image placed in the text), which saves a new image next to
// the original (the original file stays in the entry's files and history).
import { Node, NodeViewWrapper, ReactNodeViewRenderer, mergeAttributes, type NodeViewProps } from '@tiptap/react'
import { useEffect, useRef, useState } from 'react'

/** Sets a node's attributes as a change of the user's own (so it is saved, see RichText's onUpdate). */
export function setAttrs(editor: NodeViewProps['editor'], getPos: NodeViewProps['getPos'], node: NodeViewProps['node'], attrs: Record<string, unknown>) {
  const pos = getPos()
  if (typeof pos !== 'number') return
  editor.chain().command(({ tr }) => { tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs }); tr.setMeta('userEdit', true); return true }).run()
}

// ---------------------------------------------------------------------------------------------------------- citation
function CitationView({ node }: NodeViewProps) {
  const { doi, label } = node.attrs as { doi: string; label: string }
  return (
    <NodeViewWrapper as="span" className="cite" contentEditable={false}>
      <a href={`https://doi.org/${doi}`} target="_blank" rel="noreferrer" title={`doi:${doi} (the project's References tab has the full reference)`}>({label || doi})</a>
    </NodeViewWrapper>
  )
}

export const Citation = Node.create({
  name: 'citation', group: 'inline', inline: true, atom: true, selectable: true,
  addAttributes() { return { doi: { default: '' }, label: { default: '' } } },
  parseHTML() { return [{ tag: 'span[data-type="citation"]' }] },
  renderHTML({ HTMLAttributes }) { return ['span', mergeAttributes(HTMLAttributes, { 'data-type': 'citation' })] },
  addNodeView() { return ReactNodeViewRenderer(CitationView, { as: 'span' }) },
})

// ---------------------------------------------------------------------------------------------------------- solution
const MOLAR: Record<string, number> = { M: 1, mM: 1e-3, 'µM': 1e-6, nM: 1e-9 }            // -> mol/L
const MASSC: Record<string, number> = { 'mg/mL': 1, 'µg/mL': 1e-3, 'g/L': 1, '% w/v': 10 }   // -> g/L
const VOL: Record<string, number> = { L: 1, mL: 1e-3, 'µL': 1e-6 }                           // -> L
const CONC_UNITS = [...Object.keys(MOLAR), ...Object.keys(MASSC).filter(u => u !== 'g/L')]

export interface SolutionAttrs {
  mode: 'make' | 'dilute'; solute: string; solvent: string; mw: string
  conc: string; concUnit: string; volume: string; volUnit: string
  stock: string; stockUnit: string; summary: string
}

const num = (s: string) => { const v = Number(String(s).replace(',', '.')); return Number.isFinite(v) && v > 0 ? v : null }
/** A concentration in mol/L or g/L, and which of the two. */
function conc(v: number, unit: string): { molar: number | null; mass: number | null } {
  return unit in MOLAR ? { molar: v * MOLAR[unit], mass: null } : { molar: null, mass: v * (MASSC[unit] ?? 1) }
}
const sig = (v: number) => (v >= 100 ? v.toFixed(1) : v >= 10 ? v.toFixed(2) : v.toPrecision(3)).replace(/\.0+$/, '')
export function mass(g: number) { return g >= 1 ? `${sig(g)} g` : g >= 1e-3 ? `${sig(g * 1e3)} mg` : `${sig(g * 1e6)} µg` }
export function volume(l: number) { return l >= 1 ? `${sig(l)} L` : l >= 1e-3 ? `${sig(l * 1e3)} mL` : `${sig(l * 1e6)} µL` }

/** What to do, as a sentence (also what search and the signed archive keep). */
export function solutionResult(a: SolutionAttrs): { result: string; summary: string } | { error: string } {
  const c = num(a.conc), v = num(a.volume), mw = num(a.mw)
  const what = `${a.conc} ${a.concUnit} ${a.solute || 'solution'}${a.solvent ? ` in ${a.solvent}` : ''}, ${a.volume} ${a.volUnit}`
  if (c === null || v === null) return { error: 'Fill in the concentration and the volume.' }
  const V = v * VOL[a.volUnit], target = conc(c, a.concUnit)
  if (a.mode === 'make') {
    let g: number
    if (target.molar !== null) {
      if (mw === null) return { error: 'A molar concentration needs the molar mass (g/mol).' }
      g = target.molar * V * mw
    } else g = target.mass! * V
    const result = `weigh ${mass(g)}${target.molar !== null ? ` (${sig(target.molar * V * 1e3)} mmol, M ${a.mw} g/mol)` : ''} and make up to ${a.volume} ${a.volUnit}${a.solvent ? ` with ${a.solvent}` : ''}`
    return { result, summary: `${what}: ${result}` }
  }
  const s = num(a.stock)
  if (s === null) return { error: 'Fill in the stock concentration.' }
  const stock = conc(s, a.stockUnit)
  let ratio: number                                       // target / stock
  if ((target.molar !== null) === (stock.molar !== null)) ratio = (target.molar ?? target.mass!) / (stock.molar ?? stock.mass!)
  else if (mw === null) return { error: 'Mixing molar and mass concentrations needs the molar mass (g/mol).' }
  else ratio = (target.molar ?? target.mass! / mw) / (stock.molar ?? stock.mass! / mw)
  if (ratio > 1) return { error: 'The stock is weaker than the solution you want.' }
  const V1 = ratio * V
  const result = `take ${volume(V1)} of the ${a.stock} ${a.stockUnit} stock and add ${volume(V - V1)}${a.solvent ? ` of ${a.solvent}` : ' of solvent'} (${sig(1 / ratio)}× dilution)`
  return { result, summary: `${what}: ${result}` }
}

function SolutionView({ node, getPos, editor }: NodeViewProps) {
  const a = node.attrs as SolutionAttrs
  const [d, setState] = useState<SolutionAttrs>(a)
  const latest = useRef(a)                              // what was typed, even before React drew it (blur right after typing)
  const setD = (n: SolutionAttrs) => { latest.current = n; setState(n) }
  useEffect(() => setD(a), [node.attrs])                // eslint-disable-line react-hooks/exhaustive-deps
  const editable = editor.isEditable
  const out = solutionResult(d)
  const commit = (next: SolutionAttrs) => {
    const r = solutionResult(next)
    setAttrs(editor, getPos, node, { ...next, summary: 'summary' in r ? r.summary : '' })
  }
  const field = (k: keyof SolutionAttrs, label: string, props: Record<string, unknown> = {}) => (
    <label>{label}<input value={d[k]} disabled={!editable} onChange={e => setD({ ...latest.current, [k]: e.target.value })} onBlur={() => commit(latest.current)} {...props} /></label>
  )
  const unit = (k: keyof SolutionAttrs, units: string[]) => (
    <select value={d[k]} disabled={!editable} onChange={e => { const n = { ...latest.current, [k]: e.target.value }; setD(n); commit(n) }}>
      {units.map(u => <option key={u}>{u}</option>)}</select>
  )
  return (
    <NodeViewWrapper className="solution-block" contentEditable={false} data-drag-handle>
      <div className="solution-head"><span className="timer-icon">⚗</span>
        <select value={d.mode} disabled={!editable} onChange={e => { const n = { ...latest.current, mode: e.target.value as SolutionAttrs['mode'] }; setD(n); commit(n) }}>
          <option value="make">Make a solution</option><option value="dilute">Dilute a stock</option></select>
      </div>
      <div className="solution-fields">
        {field('solute', 'Compound', { placeholder: 'benzoic acid', style: { width: '11rem' } })}
        {field('mw', 'M (g/mol)', { inputMode: 'decimal', style: { width: '6rem' } })}
        <span className="pair">{field('conc', 'Concentration', { inputMode: 'decimal', style: { width: '6rem' } })}{unit('concUnit', CONC_UNITS)}</span>
        <span className="pair">{field('volume', 'Volume', { inputMode: 'decimal', style: { width: '5rem' } })}{unit('volUnit', Object.keys(VOL))}</span>
        {d.mode === 'dilute' && <span className="pair">{field('stock', 'Stock', { inputMode: 'decimal', style: { width: '6rem' } })}{unit('stockUnit', CONC_UNITS)}</span>}
        {field('solvent', 'Solvent', { placeholder: 'MeCN', style: { width: '7rem' } })}
      </div>
      <div className={'error' in out ? 'muted small' : 'solution-result'}>{'error' in out ? out.error : <>→ <b>{out.result}</b></>}</div>
    </NodeViewWrapper>
  )
}

export const Solution = Node.create({
  name: 'solution', group: 'block', atom: true, draggable: true, selectable: true,
  addAttributes() {
    const defaults: SolutionAttrs = { mode: 'make', solute: '', solvent: '', mw: '', conc: '', concUnit: 'mM', volume: '', volUnit: 'mL',
      stock: '', stockUnit: 'mM', summary: '' }
    return Object.fromEntries(Object.entries(defaults).map(([k, v]) => [k, { default: v }]))
  },
  parseHTML() { return [{ tag: 'div[data-type="solution"]' }] },
  renderHTML({ HTMLAttributes }) { return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'solution' })] },
  addNodeView() { return ReactNodeViewRenderer(SolutionView) },
})

// ------------------------------------------------------------------------------------------------------- photo mark-up
type Shape = { kind: 'arrow' | 'circle' | 'pen'; color: string; pts: [number, number][] } | { kind: 'text'; color: string; pts: [number, number][]; text: string }
const COLORS = ['#E5322D', '#FFD400', '#FFFFFF', '#111111', '#1F7AE0']

/** Draw on a photo: arrows, circles, free lines, text. Saving gives a new image (the original stays untouched). */
export function MarkupDialog({ src, onSave, onClose }: { src: string; onSave: (blob: Blob) => Promise<void>; onClose: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const img = useRef<HTMLImageElement | null>(null)
  const [shapes, setShapes] = useState<Shape[]>([])
  const [draft, setDraftState] = useState<Shape | null>(null)
  const draftRef = useRef<Shape | null>(null)              // the shape being drawn, without waiting for React to redraw
  const setDraft = (d: Shape | null) => { draftRef.current = d; setDraftState(d) }
  const [tool, setTool] = useState<Shape['kind']>('arrow')
  const [color, setColor] = useState(COLORS[0])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const i = new Image()
    i.onload = () => {
      img.current = i
      const c = canvas.current!
      const scale = Math.min(1, 1800 / Math.max(i.naturalWidth, i.naturalHeight))
      c.width = Math.round(i.naturalWidth * scale); c.height = Math.round(i.naturalHeight * scale)
      redraw([])
    }
    i.onerror = () => setError('The image could not be opened.')
    i.src = src
  }, [src])                                                // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { redraw(draft ? [...shapes, draft] : shapes) }, [shapes, draft])   // eslint-disable-line react-hooks/exhaustive-deps

  function redraw(list: Shape[]) {
    const c = canvas.current, i = img.current
    if (!c || !i) return
    const g = c.getContext('2d')!
    g.drawImage(i, 0, 0, c.width, c.height)
    const w = Math.max(3, c.width / 250)
    for (const s of list) {
      g.strokeStyle = g.fillStyle = s.color
      g.lineWidth = w; g.lineCap = 'round'; g.lineJoin = 'round'
      g.shadowColor = s.color === '#111111' ? 'rgba(255,255,255,.7)' : 'rgba(0,0,0,.55)'; g.shadowBlur = w
      const [a, b] = [s.pts[0], s.pts[s.pts.length - 1]]
      if (s.kind === 'pen') { g.beginPath(); s.pts.forEach(([x, y], k) => (k ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke() }
      else if (s.kind === 'circle') { g.beginPath(); g.ellipse((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.abs(b[0] - a[0]) / 2 || 1, Math.abs(b[1] - a[1]) / 2 || 1, 0, 0, 2 * Math.PI); g.stroke() }
      else if (s.kind === 'arrow') {
        const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), head = w * 5
        g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke()
        g.beginPath(); g.moveTo(b[0], b[1])
        g.lineTo(b[0] - head * Math.cos(ang - 0.45), b[1] - head * Math.sin(ang - 0.45))
        g.lineTo(b[0] - head * Math.cos(ang + 0.45), b[1] - head * Math.sin(ang + 0.45)); g.closePath(); g.fill()
      } else if (s.kind === 'text') {
        g.font = `600 ${Math.round(c.width / 28)}px system-ui, sans-serif`; g.textBaseline = 'middle'
        g.fillText(s.text, a[0], a[1])
      }
      g.shadowBlur = 0
    }
  }
  const at = (e: React.PointerEvent): [number, number] => {
    const c = canvas.current!, r = c.getBoundingClientRect()
    return [((e.clientX - r.left) / r.width) * c.width, ((e.clientY - r.top) / r.height) * c.height]
  }
  function down(e: React.PointerEvent) {
    e.preventDefault()
    if (tool === 'text') {
      const text = prompt('Text to place:')
      if (text) setShapes(s => [...s, { kind: 'text', color, pts: [at(e)], text }])
      return
    }
    ;(e.target as Element).setPointerCapture(e.pointerId)
    setDraft({ kind: tool, color, pts: [at(e), at(e)] } as Shape)
  }
  function move(e: React.PointerEvent) {
    const d = draftRef.current
    if (!d) return
    setDraft({ ...d, pts: d.kind === 'pen' ? [...d.pts, at(e)] : [d.pts[0], at(e)] } as Shape)
  }
  function up() { const d = draftRef.current; if (d) { setShapes(s => [...s, d]); setDraft(null) } }
  async function save() {
    setBusy(true); setError('')
    try {
      const blob = await new Promise<Blob | null>(res => canvas.current!.toBlob(res, 'image/jpeg', 0.9))
      if (!blob) throw new Error('The image could not be made.')
      await onSave(blob)
    } catch (e) { setError((e as Error).message); setBusy(false) }
  }
  const t = (k: Shape['kind'], label: string) => <button type="button" className={tool === k ? 'small active' : 'small'} onClick={() => setTool(k)}>{label}</button>
  return (
    <div className="overlay" onClick={onClose}>
      <div className="card overlay-box markup" onClick={e => e.stopPropagation()}>
        <div className="markup-tools">
          {t('arrow', '➜ Arrow')}{t('circle', '◯ Circle')}{t('pen', '✎ Line')}{t('text', 'T Text')}
          <span className="sep" />
          {COLORS.map(c => <button type="button" key={c} className={`swatch ${c === color ? 'active' : ''}`} style={{ background: c }} onClick={() => setColor(c)} aria-label={`colour ${c}`} />)}
          <span className="sep" />
          <button type="button" className="small ghost" disabled={!shapes.length} onClick={() => setShapes(s => s.slice(0, -1))}>↶ Undo</button>
          <span className="spacer" />
          <button type="button" className="small ghost" onClick={onClose}>Cancel</button>
          <button type="button" className="small primary" disabled={busy || !shapes.length} onClick={save}>{busy ? 'Saving…' : 'Save as a new image'}</button>
        </div>
        {error && <p className="error small">{error}</p>}
        <canvas ref={canvas} className="markup-canvas" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
        <p className="muted small" style={{ margin: '.4rem 0 0' }}>The marked image replaces this one in the text; the original stays in the entry's files and history.</p>
      </div>
    </div>
  )
}
