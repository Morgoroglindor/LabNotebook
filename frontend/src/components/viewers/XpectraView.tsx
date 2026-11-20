import { useEffect, useMemo, useState } from 'react'
import { api, type Dataset } from '../../api'
import { figColors, useDark } from '../../theme'
import Chart, { TAB10 } from '../Chart'

// The page of a spectra file, laid out and drawn as Xpectra shows it: the "Spectra" tree (series with their scans,
// tick boxes and colour squares; baselines hidden), the stored details of the selected scan, the plot (Overlay /
// Normalize / Stack, the solvent cutoff shaded, a lambda cursor), the peak table, and for kinetics runs the Kinetics
// tab: the value at the cursor wavelength against time, one line per series. Colours as Xpectra gives them: each
// series of a run its own shade ramp (Blues, Reds, Greens ...), one series viridis, single scans tab10.

interface Trace {
  i: number; name: string; describe: string; kind: string; series: string; blank: boolean; time: number | null
  x: number[] | number; y: (number | null)[]; lambda_max?: number; max_value?: number; cutoff_nm?: number | null
  peaks?: number[][]; excitation_nm?: number | null; x_label: string; y_label: string; details: string[]
}
interface Column { name: string; time_header: string; x: number[]; y: (number | null)[]; details: string[] }
type Mode = 'overlay' | 'normalize' | 'stack'

// matplotlib's colour maps (ColorBrewer 9-class / viridis), sampled as Xpectra samples them.
const MAPS: Record<string, string[]> = {
  Blues: ['#f7fbff', '#deebf7', '#c6dbef', '#9ecae1', '#6baed6', '#4292c6', '#2171b5', '#08519c', '#08306b'],
  Reds: ['#fff5f0', '#fee0d2', '#fcbba1', '#fc9272', '#fb6a4a', '#ef3b2c', '#cb181d', '#a50f15', '#67000d'],
  Greens: ['#f7fcf5', '#e5f5e0', '#c7e9c0', '#a1d99b', '#74c476', '#41ab5d', '#238b45', '#006d2c', '#00441b'],
  Oranges: ['#fff5eb', '#fee6ce', '#fdd0a2', '#fdae6b', '#fd8d3c', '#f16913', '#d94801', '#a63603', '#7f2704'],
  Purples: ['#fcfbfd', '#efedf5', '#dadaeb', '#bcbddc', '#9e9ac8', '#807dba', '#6a51a3', '#54278f', '#3f007d'],
  Greys: ['#ffffff', '#f0f0f0', '#d9d9d9', '#bdbdbd', '#969696', '#737373', '#525252', '#252525', '#000000'],
  viridis: ['#440154', '#482878', '#3e4989', '#31688e', '#26828e', '#1f9e89', '#35b779', '#6ece58', '#b5de2b', '#fde725'],
}
const SERIES_MAPS = ['Blues', 'Reds', 'Greens', 'Oranges', 'Purples', 'Greys']

function sample(map: string[], pos: number) {
  const f = Math.min(Math.max(pos, 0), 1) * (map.length - 1), i = Math.min(Math.floor(f), map.length - 2), u = f - i
  const a = parseInt(map[i].slice(1), 16), b = parseInt(map[i + 1].slice(1), 16)
  const mix = (s: number) => Math.round(((a >> s) & 255) * (1 - u) + ((b >> s) & 255) * u)
  return `#${((mix(16) << 16) | (mix(8) << 8) | mix(0)).toString(16).padStart(6, '0')}`
}

function interp(x: number[], y: (number | null)[], at: number) {
  if (!x.length || at < x[0] || at > x[x.length - 1]) return null
  let lo = 0, hi = x.length - 1
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (x[m] <= at) lo = m; else hi = m }
  const a = y[lo], b = y[hi]
  if (a === null || b === null) return null
  return x[hi] === x[lo] ? a : a + (b - a) * (at - x[lo]) / (x[hi] - x[lo])
}

const fmt = (v: number | null | undefined, d = 1) => (v === null || v === undefined || Number.isNaN(v) ? '' : v.toFixed(d))

export default function XpectraView({ ds }: { ds: Dataset }) {
  const dark = useDark()
  const c = figColors(dark)
  const accent = dark ? '#7FB8E6' : '#1B6CA8'
  const [traces, setTraces] = useState<Trace[] | null>(null)
  const [columns, setColumns] = useState<Column[]>([])
  const [error, setError] = useState('')
  const [visible, setVisible] = useState<Set<number>>(new Set())
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [selected, setSelected] = useState<number | null>(null)
  const [mode, setMode] = useState<Mode>('overlay')
  const [spacing, setSpacing] = useState(1.1)
  const [mask, setMask] = useState(true)
  const [lambda, setLambda] = useState<number | null>(null)
  const [tab, setTab] = useState<'spectra' | 'kinetics'>('spectra')

  useEffect(() => {
    api.get<{ traces: Trace[]; columns: Column[] }>(`datasets/${ds.id}/spectra/`).then(d => {
      const ts = d.traces.map(t => ({ ...t, x: typeof t.x === 'number' ? d.traces[t.x].x as number[] : t.x }))
      setTraces(ts); setColumns(d.columns)
      setVisible(new Set(ts.filter(t => !t.blank).map(t => t.i)))
      const first = ts.find(t => !t.blank)
      setSelected(first?.i ?? null)
      setLambda(first?.lambda_max != null ? Math.round(first.lambda_max * 2) / 2 : null)
      if (ts.filter(t => !t.blank).length <= 1 && d.columns.length) setTab('kinetics')
    }).catch(e => setError(e.message))
  }, [ds.id])

  // series in order, and each scan's colour
  const { series, colour } = useMemo(() => {
    const series = new Map<string, Trace[]>()
    for (const t of traces || []) { const k = t.series || t.name; series.set(k, [...(series.get(k) || []), t]) }
    const colour = new Map<number, string>()
    const runs = [...series.entries()].filter(([k]) => k !== 'Baselines')
    const allSingles = runs.every(([, ts]) => ts.length === 1)
    runs.forEach(([, ts], n) => ts.forEach((t, j) => {
      if (allSingles) colour.set(t.i, n === 0 && runs.length === 1 ? (dark ? '#e6e6ea' : '#222222') : TAB10[n % 10])
      else {
        const map = MAPS[runs.length === 1 ? 'viridis' : SERIES_MAPS[n % SERIES_MAPS.length]]
        const lo = runs.length === 1 ? 0 : 0.35
        colour.set(t.i, sample(map, ts.length === 1 ? 0.85 : lo + (1 - lo) * (runs.length === 1 ? 0.95 : 1) * j / (ts.length - 1)))
      }
    }))
    for (const t of series.get('Baselines') || []) colour.set(t.i, '#9e9e9e')
    return { series, colour }
  }, [traces, dark])

  const shown = (traces || []).filter(t => visible.has(t.i))
  const first = shown[0] || traces?.[0]
  const cutoff = mask ? Math.max(0, ...shown.map(t => t.cutoff_nm || 0)) || null : null

  const fig = useMemo(() => {
    if (!traces) return null
    const ys = shown.map(t => {
      const x = t.x as number[]
      let y = t.y
      if (mode !== 'overlay') {
        const lo = t.cutoff_nm || -Infinity
        const top = Math.max(...y.filter((v, k) => v !== null && x[k] >= lo) as number[])
        if (mode === 'normalize' && top > 0) y = y.map(v => (v === null ? null : v / top))
      }
      return y
    })
    let tallest = 1
    if (mode === 'stack') tallest = Math.max(...ys.map((y, k) => {
      const lo = shown[k].cutoff_nm || -Infinity, x = shown[k].x as number[]
      const v = y.filter((q, j) => q !== null && x[j] >= lo) as number[]
      return v.length ? Math.max(...v) - Math.min(...v) : 0
    }), 1e-12)
    const data = shown.map((t, k) => ({
      x: t.x, y: mode === 'stack' ? ys[k].map(v => (v === null ? null : v + k * spacing * tallest)) : ys[k],
      type: 'scattergl', mode: 'lines', name: t.name, line: { color: colour.get(t.i), width: shown.length > 30 ? 1 : 1.4 },
      hovertemplate: `${t.name}<br>%{x:.1f}, %{y:.4f}<extra></extra>`,
    }))
    const xs = shown.flatMap(t => { const x = t.x as number[]; return x.length ? [x[0], x[x.length - 1]] : [] })
    const shapes: any[] = []
    if (cutoff && xs.length) shapes.push({ type: 'rect', xref: 'x', yref: 'paper', x0: Math.min(...xs), x1: cutoff, y0: 0, y1: 1,
      fillcolor: dark ? 'rgba(255,255,255,.05)' : 'rgba(0,0,0,.045)', line: { width: 0 }, layer: 'below' })
    if (lambda !== null) shapes.push({ type: 'line', x0: lambda, x1: lambda, yref: 'paper', y0: 0, y1: 1, line: { color: accent, width: 1.5 } })
    // Auto Y as in Xpectra: the y range of what is drawn above the cutoff (the noisy part below it does not count)
    let ylo = Infinity, yhi = -Infinity
    data.forEach(d => (d.x as number[]).forEach((x, k) => {
      const v = d.y[k]
      if (v === null || (cutoff && x < cutoff)) return
      if (v < ylo) ylo = v
      if (v > yhi) yhi = v
    }))
    const pad = (yhi - ylo) * 0.05 || 0.05
    return {
      data, layout: {
        xaxis: { title: { text: first?.x_label || '' }, range: xs.length ? [Math.min(...xs), Math.max(...xs)] : undefined },
        yaxis: { title: { text: mode === 'normalize' ? 'Normalized' : mode === 'stack' ? `${first?.y_label || ''} (stacked)` : first?.y_label || '' },
          range: Number.isFinite(ylo) ? [ylo - pad, yhi + pad] : undefined },
        showlegend: shown.length > 1 && shown.length <= 12,
        legend: { x: 0.99, y: 0.99, xanchor: 'right', bgcolor: c.bg, bordercolor: dark ? '#3b3e48' : '#cccccc', borderwidth: 1, font: { size: 11 } },
        shapes, margin: { l: 62, r: 18, t: 16, b: 46 }, hovermode: 'closest',
      },
    }
  }, [traces, visible, mode, spacing, cutoff, lambda, dark, colour])   // eslint-disable-line react-hooks/exhaustive-deps

  // Kinetics: value at lambda against time, one line per series with times
  const kin = useMemo(() => {
    if (!traces || lambda === null) return null
    const lines: any[] = [], rows: any[] = []
    let n = 0
    for (const [k, ts] of series) {
      if (k === 'Baselines') continue
      const pts = ts.filter(t => t.time !== null && visible.has(t.i)).map(t => [t.time as number, interp(t.x as number[], t.y, lambda)])
        .filter(p => p[1] !== null).sort((a, b) => (a[0] as number) - (b[0] as number))
      if (pts.length < 2) continue
      const col = colour.get(ts[ts.length - 1].i) || TAB10[n % 10]
      lines.push({ x: pts.map(p => p[0]), y: pts.map(p => p[1]), name: k, type: 'scatter', mode: 'lines+markers',
        line: { color: col, width: 1.5 }, marker: { color: col, size: 5 }, hovertemplate: `${k}<br>%{x:.2f} min, %{y:.4f}<extra></extra>` })
      const a = pts[0][1] as number, b = pts[pts.length - 1][1] as number
      rows.push({ k, col, n: pts.length, t0: pts[0][0], t1: pts[pts.length - 1][0], a, b, change: a ? 100 * (b - a) / a : null })
      n++
    }
    return { lines, rows }
  }, [traces, series, lambda, visible, colour])
  const hasKinetics = (kin?.lines.length || 0) > 0 || columns.length > 0

  if (error) return <p className="error">{error}</p>
  if (!traces) return <p className="muted" style={{ padding: '1rem' }}>Opening in Xpectra…</p>

  const toggle = (ids: number[], on: boolean) => setVisible(v => { const s = new Set(v); ids.forEach(i => (on ? s.add(i) : s.delete(i))); return s })
  const sel = traces.find(t => t.i === selected)
  const timed = shown.some(t => t.time !== null)

  return (
    <>
      <div className="file-head">
        <h2>{ds.original_name}</h2>
        <div className="chips">
          <span className="chip">{ds.summary.technique_label}</span>
          {ds.summary.instrument && <span className="chip">{ds.summary.instrument}</span>}
          <span className="chip">{ds.summary.count} spectr{ds.summary.count === 1 ? 'um' : 'a'}</span>
          {series.size > 1 && <span className="chip accent">{[...series.keys()].filter(k => k !== 'Baselines').length} series</span>}
          {ds.summary.blanks > 0 && <span className="chip">{ds.summary.blanks} baselines</span>}
        </div>
      </div>
      <div className="xp-grid">
        <div className="xp-side">
          <div className="card" style={{ padding: '.7rem' }}>
            <div className="section-head" style={{ marginBottom: '.4rem' }}><h3 className="rule-title">Spectra</h3>
              <span style={{ display: 'flex', gap: '.25rem' }}>
                <button className="small" onClick={() => toggle(traces.filter(t => !t.blank).map(t => t.i), true)}>All</button>
                <button className="small" onClick={() => setVisible(new Set())}>None</button>
              </span></div>
            <ul className="series-tree">
              {[...series.entries()].map(([k, ts]) => {
                const on = ts.filter(t => visible.has(t.i)).length
                const times = ts.map(t => t.time).filter(v => v !== null) as number[]
                const single = ts.length === 1
                return (
                  <SeriesRows key={k} name={k} ts={ts} on={on} single={single} open={open.has(k)} colour={colour} visible={visible} selected={selected}
                    info={single ? ts[0].describe : `(${ts.length} scans${times.length > 1 ? `, ${fmt(Math.min(...times), 0)}–${fmt(Math.max(...times), 0)} min` : ''})`}
                    onOpen={() => setOpen(o => { const s = new Set(o); if (s.has(k)) s.delete(k); else s.add(k); return s })}
                    onToggle={(ids, v) => toggle(ids, v)} onSelect={setSelected} />
                )
              })}
            </ul>
          </div>
          <div className="card" style={{ padding: '.7rem' }}>
            <h3 className="rule-title" style={{ marginBottom: '.5rem' }}>Details</h3>
            {sel ? <>
              <div className="small" style={{ marginBottom: '.35rem' }}><b>{sel.name}</b> · {sel.describe} · {(sel.x as number[]).length} points{sel.time !== null ? ` · ${fmt(sel.time, 2)} min` : ''}</div>
              <pre className="details-text">{sel.details.length ? sel.details.join('\n') : 'Nothing stored with this scan.'}</pre>
            </> : <p className="muted small">Click a scan in the list.</p>}
          </div>
        </div>

        <div className="plot-card" style={{ padding: '.6rem .7rem' }}>
          <div className="tabs" style={{ margin: '0 0 .4rem' }}>
            <button className={tab === 'spectra' ? 'tab active' : 'tab'} onClick={() => setTab('spectra')}>Spectra</button>
            {hasKinetics && <button className={tab === 'kinetics' ? 'tab active' : 'tab'} onClick={() => setTab('kinetics')}>Kinetics</button>}
          </div>
          <div className="controls" style={{ marginBottom: '.3rem' }}>
            {tab === 'spectra' && <>
              <label className="inline">Display <select value={mode} onChange={e => setMode(e.target.value as Mode)}>
                <option value="overlay">Overlay</option><option value="normalize">Normalize</option><option value="stack">Stack</option></select></label>
              {mode === 'stack' && <label className="inline">Spacing <input type="number" step={0.1} min={0} value={spacing} onChange={e => setSpacing(Number(e.target.value))} style={{ width: 64 }} /></label>}
              <label className="inline"><input type="checkbox" checked={mask} onChange={e => setMask(e.target.checked)} /> Shade cutoff</label>
            </>}
            <label className="inline">λ cursor <input type="number" step={0.5} value={lambda ?? ''} onChange={e => setLambda(e.target.value === '' ? null : Number(e.target.value))} style={{ width: 80 }} /> nm</label>
            {lambda !== null && <button className="small" onClick={() => setLambda(null)}>Off</button>}
            <span className="muted small">{tab === 'spectra' ? 'Click the plot to place the λ cursor.' : 'Value at the λ cursor against time.'}</span>
          </div>
          {tab === 'spectra' && fig && (shown.length ? <Chart data={fig.data} layout={fig.layout} height={430} grid onClickX={x => setLambda(Math.round(x * 2) / 2)} />
            : <div className="empty">Tick spectra in the list to show them.</div>)}
          {tab === 'kinetics' && <Kinetics kin={kin} columns={columns} lambda={lambda} dark={dark} datasetId={ds.id} />}
        </div>
      </div>

      {tab === 'spectra' && (
        <div className="plot-card" style={{ padding: '.8rem' }}>
          <div className="section-head"><h3 className="rule-title">Peak table</h3><span className="muted small">{shown.filter(t => !t.blank).length} spectra shown</span></div>
          <div style={{ maxHeight: 420, overflow: 'auto', borderRadius: 7 }}>
          <table className="list compact numbers sticky">
            <thead><tr><th>Spectrum</th><th className="text">Type</th>{timed && <th>Time (min)</th>}<th>λmax (nm)</th><th>Value at λmax</th>
              <th>Value at cursor</th><th className="text">Peaks (nm)</th></tr></thead>
            <tbody>{shown.slice(0, 200).map(t => (
              <tr key={t.i} className={`clickable ${selected === t.i ? 'highlight' : ''}`} onClick={() => setSelected(t.i)}>
                <td className="text"><span className="swatch" style={{ background: colour.get(t.i), display: 'inline-block', marginRight: 6 }} />{t.name}</td>
                <td className="text">{t.describe}</td>{timed && <td>{fmt(t.time, 2)}</td>}
                <td>{fmt(t.lambda_max)}</td><td>{fmt(t.max_value, 4)}</td>
                <td>{lambda !== null ? fmt(interp(t.x as number[], t.y, lambda), 4) : ''}</td>
                <td className="text">{(t.peaks || []).map(p => Math.round(p[0])).join(', ')}</td></tr>
            ))}</tbody>
          </table>
          </div>
          {shown.length > 200 && <p className="muted small">First 200 of {shown.length} listed.</p>}
        </div>
      )}
      <div className="program-status" style={{ margin: '0 -0.8rem -0.8rem' }}>
        <span><b>{shown.length}</b> of {traces.length} spectra shown</span>
        {lambda !== null && <span>λ cursor <b>{lambda} nm</b></span>}
        {cutoff && <span>Cutoff <b>{Math.round(cutoff)} nm</b></span>}
        {sel && <span>Selected <b>{sel.name}</b></span>}
      </div>
    </>
  )
}

function SeriesRows({ name, ts, on, single, open, colour, visible, selected, info, onOpen, onToggle, onSelect }: {
  name: string; ts: Trace[]; on: number; single: boolean; open: boolean; colour: Map<number, string>; visible: Set<number>
  selected: number | null; info: string; onOpen: () => void; onToggle: (ids: number[], on: boolean) => void; onSelect: (i: number) => void
}) {
  const ids = ts.map(t => t.i)
  const mid = ts[Math.floor(ts.length * 0.7)] || ts[0]
  return (
    <>
      <li className={single && selected === ts[0].i ? 'selected' : ''} onClick={() => single && onSelect(ts[0].i)}>
        {single ? <span style={{ width: 14 }} /> : <button className="twisty" onClick={onOpen}>{open ? '▾' : '▸'}</button>}
        <input type="checkbox" checked={on === ts.length} ref={el => { if (el) el.indeterminate = on > 0 && on < ts.length }}
          onChange={e => onToggle(ids, e.target.checked)} onClick={e => e.stopPropagation()} />
        <span className="swatch" style={{ background: colour.get(mid.i) }} />
        <span>{single ? ts[0].name : name}</span><span className="muted small">{single ? '' : info}</span>
      </li>
      {open && !single && ts.map(t => (
        <li key={t.i} className={`child ${selected === t.i ? 'selected' : ''}`} onClick={() => onSelect(t.i)}>
          <input type="checkbox" checked={visible.has(t.i)} onChange={e => onToggle([t.i], e.target.checked)} onClick={e => e.stopPropagation()} />
          <span className="swatch" style={{ background: colour.get(t.i) }} />
          <span>{t.name}</span>{t.time !== null && <span className="muted small">{fmt(t.time, 2)} min</span>}
        </li>
      ))}
    </>
  )
}

interface FitOut { series: string; error?: string; label?: string; equation?: string; params?: Record<string, [number, number]>; derived?: Record<string, [number, number]>
  r2?: number; n?: number; summary?: string; curve?: { x: number[]; y: number[] } }

function Kinetics({ kin, columns, lambda, dark, datasetId }: { kin: { lines: any[]; rows: any[] } | null; columns: Column[]; lambda: number | null; dark: boolean; datasetId: number }) {
  const colData = columns.map((c, n) => ({ x: c.x, y: c.y, name: c.name, type: 'scatter', mode: 'lines', line: { color: TAB10[n % 10], width: 1.5 } }))
  const [model, setModel] = useState('exp1')
  const [fits, setFits] = useState<FitOut[] | null>(null)
  const [fitError, setFitError] = useState('')
  const [fitting, setFitting] = useState(false)
  useEffect(() => { setFits(null) }, [lambda])
  async function runFit() {
    setFitting(true); setFitError('')
    try { setFits((await api.post<{ results: FitOut[] }>(`datasets/${datasetId}/fit/`, { model, nm: lambda })).results) }
    catch (e) { setFitError((e as Error).message) } finally { setFitting(false) }
  }
  const curves = (fits || []).filter(f => f.curve).map(f => {
    const line = kin?.lines.find(l => l.name === f.series)
    return { x: f.curve!.x, y: f.curve!.y, name: `${f.series} fit`, type: 'scatter', mode: 'lines', line: { color: line?.line?.color || '#888', width: 1.6, dash: 'dash' }, hoverinfo: 'skip' }
  })
  return (
    <>
      {lambda === null ? <div className="empty">Set the λ cursor to follow a wavelength in time.</div>
        : kin && kin.lines.length ? <>
          <div className="controls" style={{ margin: '.2rem 0 .3rem' }}>
            <label className="inline">Fit <select value={model} onChange={e => setModel(e.target.value)}>
              <option value="exp1">First order (exponential)</option><option value="exp1_0">First order, no offset</option>
              <option value="exp2">Two exponentials</option><option value="second">Second order</option><option value="linear">Linear (zero order)</option>
              <option value="abc">Consecutive (A → B → C)</option></select></label>
            <button className="small primary" disabled={fitting} onClick={runFit}>{fitting ? 'Fitting…' : `Fit at ${lambda} nm`}</button>
            <span className="muted small">Xpectra's fitting: the same models, starting values and errors.</span>
          </div>
          <Chart data={[...kin.lines, ...curves]} height={360} grid layout={{
            xaxis: { title: { text: 'Time (min)' } }, yaxis: { title: { text: `Value at ${lambda} nm` } }, showlegend: kin.lines.length > 1,
            legend: { x: 0.99, y: 0.99, xanchor: 'right', bgcolor: dark ? '#1B1C21' : '#fff', borderwidth: 1, bordercolor: dark ? '#3b3e48' : '#ccc' },
            margin: { l: 62, r: 18, t: 16, b: 46 }, hovermode: 'closest' }} />
          <table className="list compact numbers" style={{ marginTop: '.5rem' }}>
            <thead><tr><th>Series</th><th>Points</th><th>From (min)</th><th>To (min)</th><th>First value</th><th>Last value</th><th>Change</th></tr></thead>
            <tbody>{kin.rows.map(r => (
              <tr key={r.k}><td className="text"><span className="swatch" style={{ background: r.col, display: 'inline-block', marginRight: 6 }} />{r.k}</td>
                <td>{r.n}</td><td>{fmt(r.t0, 2)}</td><td>{fmt(r.t1, 2)}</td><td>{fmt(r.a, 4)}</td><td>{fmt(r.b, 4)}</td><td>{r.change === null ? '' : `${fmt(r.change, 1)} %`}</td></tr>
            ))}</tbody>
          </table>
          {fitError && <p className="error small">{fitError}</p>}
          {fits && (
            <table className="list compact numbers" style={{ marginTop: '.5rem' }}>
              <thead><tr><th>Series</th><th className="text">Model</th><th className="text">Parameters (± standard error)</th><th className="text">Half-life</th><th>R²</th><th>n</th></tr></thead>
              <tbody>{fits.map(f => (
                <tr key={f.series}><td className="text">{f.series}</td><td className="text">{f.error ? <span className="error">{f.error}</span> : f.label}</td>
                  <td className="text mono small">{f.params && Object.entries(f.params).map(([k, [v, e]]) => `${k} = ${fmtSig(v)} ± ${fmtSig(e)}`).join('  ·  ')}</td>
                  <td className="text">{f.derived && Object.entries(f.derived).filter(([k]) => k.startsWith('t½')).map(([k, [v, e]]) => `${k} = ${fmtSig(v)} ± ${fmtSig(e)} min`).join(', ')}</td>
                  <td>{f.r2 != null ? f.r2.toFixed(4) : ''}</td><td>{f.n ?? ''}</td></tr>
              ))}</tbody>
            </table>
          )}
        </> : <div className="empty small">No series with scan times to follow.</div>}
      {columns.length > 0 && <>
        <h3 className="rule-title" style={{ margin: '1rem 0 .4rem' }}>Time traces stored with the run</h3>
        <Chart data={colData} height={300} grid layout={{ xaxis: { title: { text: columns[0].time_header } }, yaxis: { title: { text: 'Value' } },
          showlegend: columns.length > 1, margin: { l: 62, r: 18, t: 16, b: 46 } }} />
      </>}
      <p className="muted small">More (global fits, Arrhenius, pKa) in Xpectra's Analysis tab: open the raw file there.</p>
    </>
  )
}

const fmtSig = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? '?' : Math.abs(v) >= 1e4 || (Math.abs(v) < 1e-3 && v !== 0) ? v.toExponential(2) : Number(v.toPrecision(3)).toString())
