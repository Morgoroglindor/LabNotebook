// A plate reader's plate: the wells as a heat map, which wells are what (blanks, controls, a compound at a dose), and
// the dose-response curves fitted from it (IC50, Hill slope, R²). The layout is filled from a few lines (blanks in
// column 1, controls in column 12, compound X in rows A–C, doses across columns 2–11 from 100 µM, 1:2), and a click on
// a well leaves it out (an outlier). Layout and fits are kept with the file, in its audit trail.
import { useEffect, useMemo, useState } from 'react'
import { api, type Dataset } from '../api'
import Chart from './Chart'
import { track } from '../telemetry'

const LETTERS = 'ABCDEFGHIJKLMNOP'
const COLORS = ['#F06A2A', '#1F7AE0', '#2E9E5B', '#9B59B6', '#C0392B', '#00838F', '#8D6E63', '#5C6BC0']

interface Plate { name: string; rows: string[]; cols: number; values: (number | null)[][] }
interface Well { role: 'blank' | 'control' | 'sample' | 'skip'; group?: string; conc?: number }
interface Group { name: string; rows: string }                          // rows 'A-C' (or columns '2-4' when doses go down)
interface Form { plate: number; blanks: string; controls: string; groups: Group[]; across: boolean; first: number; last: number
  top: string; dilution: string; unit: string; target: string; skip: string[]
  measure?: 'read' | 'final' | 'slope' | 'auc'; window?: [string, string] }   // kinetic plates: each well's value
interface Kept { id: number; name: string; form: Form }
interface Kinetics { times: number[]; unit: string; series: Record<string, (number | null)[]> }
interface Fit { plate: number; blank: number; control: number; unit: string; target: string
  groups: { name: string; n: number; ic50?: number | null; hill?: number; r2?: number; beyond?: string; error?: string
    points: { conc: number; mean: number; sd: number | null }[]; curve?: [number, number][] }[] }

/** Wells from 'A1-H1, B5': each item a well or a rectangle between two wells. */
export function wellsIn(text: string, plate: Plate): string[] {
  const out: string[] = []
  for (const part of text.split(/[,;\s]+/).filter(Boolean)) {
    const m = /^([A-Pa-p])(\d{1,2})(?:-([A-Pa-p])(\d{1,2}))?$/.exec(part.trim())
    if (!m) continue
    const r1 = LETTERS.indexOf(m[1].toUpperCase()), c1 = Number(m[2])
    const r2 = m[3] ? LETTERS.indexOf(m[3].toUpperCase()) : r1, c2 = m[4] ? Number(m[4]) : c1
    for (let r = Math.min(r1, r2); r <= Math.max(r1, r2) && r < plate.rows.length; r++)
      for (let c = Math.min(c1, c2); c <= Math.max(c1, c2) && c <= plate.cols; c++) out.push(`${LETTERS[r]}${c}`)
  }
  return out
}

/** The rows ('A-C', 'D, E') or columns ('2-4') a group occupies. */
function lanes(text: string, across: boolean, plate: Plate): number[] {
  const out: number[] = []
  for (const part of text.split(/[,;\s]+/).filter(Boolean)) {
    const [a, b] = part.split('-')
    const idx = (x: string) => (across ? LETTERS.indexOf(x.trim().toUpperCase()) : Number(x) - 1)
    const i = idx(a), j = b ? idx(b) : i
    if (i < 0 || j < 0) continue
    for (let k = Math.min(i, j); k <= Math.max(i, j); k++) if (k < (across ? plate.rows.length : plate.cols)) out.push(k)
  }
  return out
}

export function layoutOf(f: Form, plate: Plate) {
  const wells: Record<string, Well> = {}
  wellsIn(f.blanks, plate).forEach(w => { wells[w] = { role: 'blank' } })
  wellsIn(f.controls, plate).forEach(w => { wells[w] = { role: 'control' } })
  const top = Number(String(f.top).replace(',', '.')), dil = Number(String(f.dilution).replace(',', '.'))
  const steps = Math.abs(f.last - f.first) + 1
  for (const g of f.groups) {
    if (!g.name.trim()) continue
    for (const lane of lanes(g.rows, f.across, plate)) {
      for (let k = 0; k < steps; k++) {
        const pos = f.first <= f.last ? f.first + k : f.first - k                  // 1-based column (or row) of the dose
        const conc = top / Math.pow(dil, k)
        const well = f.across ? `${LETTERS[lane]}${pos}` : `${LETTERS[pos - 1]}${lane + 1}`
        if (!(well in wells)) wells[well] = { role: 'sample', group: g.name.trim(), conc: Number(conc.toPrecision(4)) }
      }
    }
  }
  f.skip.forEach(w => { wells[w] = { role: 'skip' } })
  return { plate: f.plate, wells, unit: f.unit, target: f.target, form: f, measure: f.measure || 'read',
    window: f.window ? f.window.map(x => (x === '' ? null : Number(String(x).replace(',', '.')))) : null }
}

const DEFAULT: Form = { plate: 0, blanks: 'A1-H1', controls: 'A12-H12', groups: [{ name: '', rows: 'A-C' }, { name: '', rows: 'D-F' }],
  across: true, first: 2, last: 11, top: '100', dilution: '2', unit: 'µM', target: '', skip: [] }

export default function PlateView({ d, write, onChanged }: { d: Dataset; write: boolean; onChanged: (d: Dataset) => void }) {
  const plates: Plate[] = d.summary.plates || []
  const saved = (d.analysis?.layout?.form || null) as Form | null
  const kin: Kinetics | null = d.summary.kinetics || null
  const [f, setF] = useState<Form>(saved || (kin ? { ...DEFAULT, measure: 'slope' } : DEFAULT))
  const [kept, setKept] = useState<Kept[]>([])
  useEffect(() => { if (d.project) api.get<Kept[]>(`plate-layouts/?project=${d.project}`).then(setKept).catch(() => setKept([])) }, [d.project])
  async function keep() {
    const name = prompt('A name for this layout (e.g. MTT, 3 compounds in triplicate)')?.trim()
    if (!name) return
    try { const k = await api.post<Kept>('plate-layouts/', { project: d.project, name, form: { ...f, skip: [] } }); setKept(x => [...x, k]) }
    catch (e) { setError((e as Error).message) }
  }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const plate = plates[f.plate] || plates[0]
  const fit: Fit | null = d.analysis?.fit || null
  const layout = useMemo(() => (plate ? layoutOf(f, plate) : null), [f, plate])
  if (!plate) return <p className="muted">No plate in this file.</p>
  const flat = plate.values.flat().filter((v): v is number => v !== null)
  const lo = Math.min(...flat), hi = Math.max(...flat)
  const shade = (v: number | null) => (v === null ? 'transparent' : `rgba(240,106,42,${0.08 + 0.8 * (hi > lo ? (v - lo) / (hi - lo) : 0)})`)
  const groups = f.groups.map(g => g.name.trim()).filter(Boolean)
  const colorOf = (g?: string) => COLORS[Math.max(0, groups.indexOf(g || '')) % COLORS.length]
  const set = (p: Partial<Form>) => setF(x => ({ ...x, ...p }))
  async function analyse() {
    setError(''); setBusy(true)
    try { track('plate fit'); onChanged(await api.post<Dataset>(`datasets/${d.id}/plate/`, { layout })) }
    catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  const toggle = (w: string) => write && set({ skip: f.skip.includes(w) ? f.skip.filter(x => x !== w) : [...f.skip, w] })
  return (
    <div className="plate-view">
      {plates.length > 1 && <label className="inline">Plate <select value={f.plate} onChange={e => set({ plate: Number(e.target.value) })}>
        {plates.map((p, i) => <option key={i} value={i}>{p.name}</option>)}</select></label>}
      <div className="plate-grid" style={{ gridTemplateColumns: `1.6rem repeat(${plate.cols}, minmax(2.6rem, 1fr))` }}>
        <span />{Array.from({ length: plate.cols }, (_, c) => <span key={c} className="plate-head">{c + 1}</span>)}
        {plate.rows.map((r, ri) => [<span key={r} className="plate-head">{r}</span>, ...plate.values[ri].map((v, ci) => {
          const w = `${r}${ci + 1}`, info = layout?.wells[w]
          return (
            <button key={w} className={`well ${info?.role || ''}`} style={{ background: shade(v), borderColor: info?.role === 'sample' ? colorOf(info.group) : undefined }}
              title={`${w}: ${v ?? '–'}${info ? ` · ${info.role}${info.group ? ` ${info.group}` : ''}${info.conc ? ` ${info.conc} ${f.unit}` : ''}` : ''}${write ? ' · click: leave out / take back' : ''}`}
              onClick={() => toggle(w)}>
              <span className="v">{v === null ? '' : v < 10 ? v.toFixed(3) : v.toPrecision(3)}</span>
              <span className="r">{info?.role === 'blank' ? 'B' : info?.role === 'control' ? 'C' : info?.role === 'skip' ? '✕' : info?.conc ? `${info.conc}` : ''}</span>
            </button>)
        })])}
      </div>
      <p className="muted small">B blank (0 %) · C control (100 %) · numbers: the dose · ✕ left out. {write && 'Click a well to leave it out.'}</p>
      {kin && <KineticChart kin={kin} layout={layout} colorOf={colorOf} />}
      {write && (
        <div className="plate-form">
          {kept.length > 0 && <label>Kept layouts <select value="" onChange={e => { const k = kept.find(x => String(x.id) === e.target.value); if (k) setF({ ...DEFAULT, ...k.form, plate: f.plate, skip: [] }) }}>
            <option value="">use one…</option>{kept.map(k => <option key={k.id} value={k.id}>{k.name}</option>)}</select></label>}
          {kin && <label>Each well's value <select value={f.measure || 'read'} onChange={e => set({ measure: e.target.value as Form['measure'] })}>
            <option value="slope">initial rate (slope)</option><option value="final">final read</option><option value="auc">area under the curve</option>
            <option value="read">the plate shown</option></select></label>}
          {kin && (f.measure === 'slope' || f.measure === 'auc') && <>
            <label>from ({kin.unit}) <input value={f.window?.[0] ?? ''} placeholder={String(kin.times[0])} onChange={e => set({ window: [e.target.value, f.window?.[1] ?? ''] })} style={{ width: '4.5rem' }} /></label>
            <label>to ({kin.unit}) <input value={f.window?.[1] ?? ''} placeholder={f.measure === 'slope' ? 'first ¼' : String(kin.times[kin.times.length - 1])} onChange={e => set({ window: [f.window?.[0] ?? '', e.target.value] })} style={{ width: '4.5rem' }} /></label></>}
          <label>Blank wells <input value={f.blanks} onChange={e => set({ blanks: e.target.value })} placeholder="A1-H1" /></label>
          <label>Control wells (100 %) <input value={f.controls} onChange={e => set({ controls: e.target.value })} placeholder="A12-H12" /></label>
          <label>Doses <select value={f.across ? 'across' : 'down'} onChange={e => set({ across: e.target.value === 'across' })}>
            <option value="across">across the columns</option><option value="down">down the rows</option></select></label>
          <label>{f.across ? 'from column' : 'from row'} <input type="number" min={1} value={f.first} onChange={e => set({ first: Number(e.target.value) })} style={{ width: '4rem' }} /></label>
          <label>to <input type="number" min={1} value={f.last} onChange={e => set({ last: Number(e.target.value) })} style={{ width: '4rem' }} /></label>
          <label>highest dose <input value={f.top} onChange={e => set({ top: e.target.value })} style={{ width: '5rem' }} /></label>
          <label>dilution 1: <input value={f.dilution} onChange={e => set({ dilution: e.target.value })} style={{ width: '3.5rem' }} /></label>
          <label>unit <input value={f.unit} onChange={e => set({ unit: e.target.value })} style={{ width: '4rem' }} /></label>
          <label>cells / target <input value={f.target} onChange={e => set({ target: e.target.value })} placeholder="HepG2" style={{ width: '8rem' }} /></label>
          <div className="plate-groups">{f.groups.map((g, i) => (
            <span key={i} className="plate-group" style={{ borderColor: COLORS[i % COLORS.length] }}>
              <input value={g.name} placeholder={`compound ${i + 1}`} aria-label={`Compound ${i + 1}`} onChange={e => set({ groups: f.groups.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
              <input value={g.rows} placeholder={f.across ? 'rows A-C' : 'columns 2-4'} aria-label={`Compound ${i + 1} ${f.across ? 'rows' : 'columns'}`} style={{ width: '5rem' }}
                onChange={e => set({ groups: f.groups.map((x, j) => (j === i ? { ...x, rows: e.target.value } : x)) })} />
              <button className="small ghost" title="Remove" onClick={() => set({ groups: f.groups.filter((_, j) => j !== i) })}>✕</button>
            </span>))}
            <button className="small" onClick={() => set({ groups: [...f.groups, { name: '', rows: '' }] })}>＋ compound</button></div>
          <div><button className="primary small" disabled={busy || !groups.length} onClick={analyse}>{busy ? 'Fitting…' : '∿ Fit the dose-response curves'}</button>
            {' '}<button className="small ghost" onClick={keep}>Keep this layout…</button></div>
        </div>
      )}
      {error && <p className="error small">{error}</p>}
      {fit && (
        <div className="plate-fit">
          <Chart height={300} grid data={fit.groups.flatMap((g, i) => [
            { x: g.points.map(p => p.conc), y: g.points.map(p => p.mean), error_y: { type: 'data', array: g.points.map(p => p.sd ?? 0), visible: true },
              type: 'scatter', mode: 'markers', name: g.name, marker: { color: COLORS[i % COLORS.length], size: 7 } },
            ...(g.curve ? [{ x: g.curve.map(c => c[0]), y: g.curve.map(c => c[1]), type: 'scatter', mode: 'lines', showlegend: false,
              line: { color: COLORS[i % COLORS.length], width: 2 }, hoverinfo: 'skip' }] : [])])}
            layout={{ margin: { l: 55, r: 10, t: 6, b: 45 }, xaxis: { type: 'log', title: { text: `concentration (${fit.unit})` } },
              yaxis: { title: { text: '% of control' } }, legend: { orientation: 'h', y: -0.25 },
              shapes: [{ type: 'line', xref: 'paper', x0: 0, x1: 1, y0: 50, y1: 50, line: { dash: 'dot', width: 1, color: '#999' } }] }} />
          <table className="list compact">
            <thead><tr><th>Compound</th><th>IC50 ({fit.unit})</th><th>Hill</th><th>R²</th><th>n</th><th /></tr></thead>
            <tbody>{fit.groups.map(g => (
              <tr key={g.name}><td>{g.name}</td>
                <td className="num">{g.ic50 != null ? Number(g.ic50.toPrecision(3)) : g.beyond === 'above' ? `> ${Math.max(...g.points.map(p => p.conc))}` : g.beyond === 'below' ? `< ${Math.min(...g.points.map(p => p.conc))}` : '–'}</td>
                <td className="num">{g.hill ?? ''}</td><td className="num">{g.r2 ?? ''}</td><td className="num">{g.n}</td>
                <td className="muted small">{g.error || ''}</td></tr>))}</tbody>
          </table>
          <p className="muted small">Blank {fit.blank} · control {fit.control}; responses are % of control after the blank, fitted with a four-parameter logistic.</p>
        </div>
      )}
    </div>
  )
}

/** A kinetic plate: each compound's wells (mean of the replicates at its highest dose) and the controls over time. */
function KineticChart({ kin, layout, colorOf }: { kin: Kinetics; layout: ReturnType<typeof layoutOf> | null; colorOf: (g?: string) => string }) {
  if (!layout) return null
  const mean = (wells: string[]) => kin.times.map((_, i) => {
    const v = wells.map(w => kin.series[w]?.[i]).filter((x): x is number => x != null)
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null
  })
  const byRole = (role: string) => Object.entries(layout.wells).filter(([, x]) => x.role === role).map(([w]) => w)
  const groups = [...new Set(Object.values(layout.wells).filter(x => x.role === 'sample' && x.group).map(x => x.group!))]
  const top = (g: string) => {
    const ws = Object.entries(layout.wells).filter(([, x]) => x.role === 'sample' && x.group === g)
    const hi = Math.max(...ws.map(([, x]) => x.conc || 0))
    return ws.filter(([, x]) => x.conc === hi).map(([w]) => w)
  }
  const data = [
    { x: kin.times, y: mean(byRole('control')), name: 'controls', type: 'scatter', mode: 'lines', line: { color: '#2E9E5B', width: 2 } },
    { x: kin.times, y: mean(byRole('blank')), name: 'blanks', type: 'scatter', mode: 'lines', line: { color: '#999', dash: 'dot' } },
    ...groups.map(g => ({ x: kin.times, y: mean(top(g)), name: `${g} (highest dose)`, type: 'scatter', mode: 'lines', line: { color: colorOf(g), width: 2 } })),
  ]
  return <Chart height={220} grid data={data} layout={{ margin: { l: 55, r: 10, t: 6, b: 40 }, xaxis: { title: { text: `time (${kin.unit})` } }, yaxis: { title: { text: 'signal' } }, legend: { orientation: 'h', y: -0.35 } }} />
}
