import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api, type Dataset } from '../api'
import Chart, { TAB10 } from '../components/Chart'
import { useTitle } from '../identity'
import { figColors, useDark } from '../theme'

// Several instrument files on one plot: chromatograms at the same wavelength (LC viewer's look), or spectra
// (Xpectra's look), each file in its own colour, raw / normalized / stacked, with the main results side by side.
// /compare?ids=1,5,7

interface Chrom { nm: number | null; t: number[]; y: (number | null)[]; peaks: { rt: number; area_pct: number }[]; main_peak: { rt: number; area_pct: number } | null; peak_count: number }
interface Trace { name: string; blank: boolean; x: number[] | number; y: (number | null)[]; lambda_max?: number; x_label: string; y_label: string; series: string }
type Mode = 'overlay' | 'normalize' | 'stack'

export default function ComparePage() {
  const [params, setParams] = useSearchParams()
  const ids = (params.get('ids') || '').split(',').map(Number).filter(Boolean)
  const [sets, setSets] = useState<Dataset[]>([])
  const [error, setError] = useState('')
  useTitle('Compare data')
  useEffect(() => {
    Promise.all(ids.map(id => api.get<Dataset>(`datasets/${id}/`))).then(setSets).catch(e => setError(e.message))
  }, [params.get('ids')])                                          // eslint-disable-line react-hooks/exhaustive-deps

  const lc = sets.filter(d => d.status === 'parsed' && d.technique === 'lc')
  const sp = sets.filter(d => d.status === 'parsed' && d.technique !== 'lc')
  const drop = (id: number) => setParams({ ids: ids.filter(x => x !== id).join(',') })

  return (
    <div className="page wide">
      <div className="crumbs"><Link to="/">Projects</Link> / Compare data /</div>
      <div className="page-head"><h1>Compare data</h1><span className="muted small">{sets.length} file{sets.length === 1 ? '' : 's'}</span></div>
      {(() => {
        const lc = sets.filter(s => s.technique === 'lc')
        const methods = [...new Set(lc.map(s => s.method_name || '(no method given)'))]
        return lc.length > 1 && methods.length > 1 && <p className="note small">⚠ These runs used different HPLC methods ({methods.join(', ')}): retention times and
          purities are not comparable between them.</p>
      })()}
      {error && <p className="error">{error}</p>}
      {ids.length < 2 && <div className="note">Choose two or more files: tick them on a sample's page or in the project's Data tab, then “Compare”.</div>}
      {lc.length > 0 && <CompareLC sets={lc} onDrop={drop} />}
      {sp.length > 0 && <CompareSpectra sets={sp} onDrop={drop} />}
    </div>
  )
}

function Legend({ sets, onDrop }: { sets: Dataset[]; onDrop: (id: number) => void }) {
  return (
    <div className="cmp-legend">
      {sets.map((d, i) => (
        <span key={d.id} className="chip"><span className="swatch" style={{ background: TAB10[i % 10] }} />
          <Link to={`/s/${d.sample}?d=${d.id}`}><b>{d.sample_code}</b> · {d.original_name}</Link>
          <button className="link small" title="Leave out" onClick={() => onDrop(d.id)}>✕</button></span>
      ))}
    </div>
  )
}

function CompareLC({ sets, onDrop }: { sets: Dataset[]; onDrop: (id: number) => void }) {
  const dark = useDark()
  const [nm, setNm] = useState(254)
  const [mode, setMode] = useState<Mode>('overlay')
  const [spacing, setSpacing] = useState(0.6)
  const [data, setData] = useState<Record<number, Chrom>>({})
  useEffect(() => {
    const t = setTimeout(() => {
      Promise.all(sets.map(d => api.get<Chrom>(`datasets/${d.id}/lc/chromatogram/?nm=${nm}`).then(c => [d.id, c] as const)))
        .then(all => setData(Object.fromEntries(all)))
    }, 250)
    return () => clearTimeout(t)
  }, [sets.map(d => d.id).join(','), nm])                          // eslint-disable-line react-hooks/exhaustive-deps

  const fig = useMemo(() => {
    const tops = sets.map(d => Math.max(...((data[d.id]?.y || []).filter(v => v !== null) as number[]), 1e-9))
    const unit = mode === 'overlay' ? Math.max(...tops) : 1
    return sets.filter(d => data[d.id]).map((d, i) => {
      const c = data[d.id]
      const f = mode === 'overlay' ? 1 : 1 / tops[i]
      const off = mode === 'stack' ? i * spacing * (mode === 'stack' ? 1 : unit) : 0
      return { x: c.t, y: c.y.map(v => (v === null ? null : v * f + off)), type: 'scattergl', mode: 'lines', name: `${d.sample_code} · ${d.original_name}`,
        line: { color: TAB10[i % 10], width: 1.3 }, hovertemplate: `${d.sample_code}<br>%{x:.3f} min<extra></extra>` }
    })
  }, [data, mode, spacing, sets])

  return (
    <section className="program app-lc" style={{ marginTop: '1rem' }}>
      <div className="program-bar"><span className="program-name"><span className="program-icon">LC</span>LC viewer</span><span className="file">· chromatograms</span></div>
      <div className="program-body">
        <Legend sets={sets} onDrop={onDrop} />
        <div className="controls">
          <label className="inline">Wavelength <input type="number" value={nm} min={190} max={800} onChange={e => setNm(Number(e.target.value) || 254)} style={{ width: 70 }} /> nm</label>
          <label className="inline">Display <select value={mode} onChange={e => setMode(e.target.value as Mode)}>
            <option value="overlay">Overlay</option><option value="normalize">Normalize (tallest peak = 1)</option><option value="stack">Stack (normalized)</option></select></label>
          {mode === 'stack' && <label className="inline">Spacing <input type="number" step={0.1} min={0} value={spacing} onChange={e => setSpacing(Number(e.target.value))} style={{ width: 60 }} /></label>}
          <span className="muted small">Baseline-corrected (LC viewer's AsLS). Drag to zoom, double-click to reset.</span>
        </div>
        <div className="plot-card"><Chart data={fig} height={420} layout={{
          xaxis: { title: { text: 'Time (min)' } }, yaxis: { title: { text: mode === 'overlay' ? 'Absorbance (mAU)' : 'Normalized' } },
          showlegend: false, hovermode: 'closest', margin: { l: 60, r: 18, t: 16, b: 46 } }} /></div>
        <div className="plot-card" style={{ padding: '.7rem' }}>
          <table className="list compact numbers">
            <thead><tr><th /><th>Sample</th><th className="text">File</th><th>Peaks</th><th>Main peak (min)</th><th>Main peak area %</th></tr></thead>
            <tbody>{sets.map((d, i) => { const c = data[d.id]; return (
              <tr key={d.id}><td className="text"><span className="swatch" style={{ background: TAB10[i % 10], display: 'inline-block' }} /></td>
                <td className="text"><span className="code">{d.sample_code}</span></td><td className="text">{d.original_name}</td>
                <td>{c?.peak_count ?? ''}</td><td>{c?.main_peak?.rt.toFixed(3) ?? ''}</td><td>{c?.main_peak?.area_pct.toFixed(2) ?? ''}</td></tr>) })}</tbody>
          </table>
          <p className="muted small" style={{ marginBottom: 0 }}>At {nm} nm{dark ? '' : ''}; integration with LC viewer's defaults, as on each file's page.</p>
        </div>
      </div>
    </section>
  )
}

function CompareSpectra({ sets, onDrop }: { sets: Dataset[]; onDrop: (id: number) => void }) {
  const dark = useDark()
  const c = figColors(dark)
  const [mode, setMode] = useState<Mode>('overlay')
  const [all, setAll] = useState(false)
  const [data, setData] = useState<Record<number, Trace[]>>({})
  useEffect(() => {
    Promise.all(sets.map(d => api.get<{ traces: Trace[] }>(`datasets/${d.id}/spectra/`).then(r => {
      const ts = r.traces.map(t => ({ ...t, x: typeof t.x === 'number' ? r.traces[t.x].x as number[] : t.x }))
      return [d.id, ts.filter(t => !t.blank)] as const
    }))).then(x => setData(Object.fromEntries(x)))
  }, [sets.map(d => d.id).join(',')])                               // eslint-disable-line react-hooks/exhaustive-deps

  const fig = useMemo(() => {
    const out: any[] = []
    sets.forEach((d, i) => {
      const ts = data[d.id] || []
      const chosen = all ? ts : ts.slice(0, 1)
      chosen.forEach((t, j) => {
        const ys = t.y.filter(v => v !== null) as number[]
        const top = Math.max(...ys, 1e-12)
        const k = mode === 'overlay' ? 1 : 1 / top
        out.push({ x: t.x, y: t.y.map(v => (v === null ? null : v * k + (mode === 'stack' ? i * 1.1 : 0))), type: 'scattergl', mode: 'lines',
          name: `${d.sample_code} · ${t.name}`, line: { color: TAB10[i % 10], width: chosen.length > 1 ? 0.9 : 1.5 }, opacity: chosen.length > 1 ? 0.35 + 0.65 * (j + 1) / chosen.length : 1,
          hovertemplate: `${d.sample_code} · ${t.name}<br>%{x:.1f}, %{y:.4f}<extra></extra>` })
      })
    })
    return out
  }, [data, mode, all, sets])
  const first = Object.values(data)[0]?.[0]

  return (
    <section className="program app-xp" style={{ marginTop: '1rem' }}>
      <div className="program-bar"><span className="program-name"><span className="program-icon">X</span>Xpectra</span><span className="file">· spectra</span></div>
      <div className="program-body">
        <Legend sets={sets} onDrop={onDrop} />
        <div className="controls">
          <label className="inline">Display <select value={mode} onChange={e => setMode(e.target.value as Mode)}>
            <option value="overlay">Overlay</option><option value="normalize">Normalize</option><option value="stack">Stack (normalized)</option></select></label>
          <label className="inline"><input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)} /> every scan of each file (else the first)</label>
        </div>
        <div className="plot-card"><Chart data={fig} height={420} grid layout={{
          xaxis: { title: { text: first?.x_label || '' } }, yaxis: { title: { text: mode === 'overlay' ? first?.y_label || '' : 'Normalized' } },
          showlegend: false, hovermode: 'closest', margin: { l: 62, r: 18, t: 16, b: 46 }, paper_bgcolor: c.bg }} /></div>
        <div className="plot-card" style={{ padding: '.7rem' }}>
          <table className="list compact numbers">
            <thead><tr><th /><th>Sample</th><th className="text">File</th><th>Scans</th><th>λmax (first scan)</th></tr></thead>
            <tbody>{sets.map((d, i) => { const ts = data[d.id] || []; return (
              <tr key={d.id}><td className="text"><span className="swatch" style={{ background: TAB10[i % 10], display: 'inline-block' }} /></td>
                <td className="text"><span className="code">{d.sample_code}</span></td><td className="text">{d.original_name}</td>
                <td>{ts.length}</td><td>{ts[0]?.lambda_max?.toFixed(1) ?? ''}</td></tr>) })}</tbody>
          </table>
        </div>
      </div>
    </section>
  )
}
