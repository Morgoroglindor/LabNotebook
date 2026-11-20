import { useEffect, useMemo, useRef, useState } from 'react'
import { api, type Dataset } from '../../api'
import { figColors, useDark } from '../../theme'
import Chart, { rgba, TAB10 } from '../Chart'

// The page of a chromatogram, laid out and drawn as LC viewer shows a file: the wavelength slider left of the
// chromatogram (baseline-corrected, integrated peaks filled and labelled with their times, %B on its own axis with the
// guide to the cursor), the UV-vis spectrum at the cursor beside it (maxima marked), the MS chromatogram and the mass
// spectrum at the cursor under them, the peak table below. Click a plot to move the cursor; click the spectrum to
// change the wavelength.

interface Peak { n: number; rt: number; start: number; end: number; height: number; area: number; area_pct: number; fwhm_s: number
  purity?: number | null; name?: string; match_uv?: number | null; match_mz?: number | null
  fill?: { x: number[]; y: number[]; base: number[] } }
interface Chrom { nm: number | null; bw: number; t: number[]; y: number[]; peaks: Peak[]; peak_count: number; main_peak: Peak | null }
interface Spectrum { t: number; mean_of: number; wl: number[]; y: number[]; maxima: { nm: number; value: number }[] }
interface Tic { event: number; events: number[]; max: number; t: number[]; y: number[] }
interface MS { t: number; scan: number; event: number; mz: number[]; intensity: number[]; labels: { mz: number; intensity: number }[] }
interface Initial {
  meta: { unit: string; sample_name: string; gradient: { points: number[][]; flow: number | null } | null }
  chromatogram: Chrom; spectrum: Spectrum | null; tic: Tic | null; ms: MS | null
  wavelengths: [number, number] | null; channels: number[] | null; time_range: [number, number]
}

const GRAD = { light: '#2E7D32', dark: '#66BB6A' }
const PEAK_TEXT = ['#1f5f8b', '#c25e00', '#237a23', '#a51e1f', '#6f4f96', '#6b4238', '#b04f97', '#5f5f5f', '#8d8e18', '#118a99']

function percentB(points: number[][] | undefined, t: number) {
  if (!points?.length) return null
  if (t <= points[0][0]) return points[0][1]
  for (let i = 1; i < points.length; i++) {
    const [t0, b0] = points[i - 1], [t1, b1] = points[i]
    if (t <= t1) return t1 === t0 ? b1 : b0 + (b1 - b0) * (t - t0) / (t1 - t0)
  }
  return points[points.length - 1][1]
}

/** The ions to label on a mass spectrum: the tallest first, none within 2.5 % of the m/z range of a taller one,
 *  and none under 3 % of the base peak (LC viewer keeps its labels readable the same way). */
function msLabels(ms: { mz: number[]; labels: { mz: number; intensity: number }[] }) {
  const span = (Math.max(...ms.mz) - Math.min(...ms.mz)) || 1
  const top = ms.labels[0]?.intensity || 1
  const out: { mz: number; intensity: number }[] = []
  for (const l of ms.labels) {
    if (l.intensity < 0.03 * top) continue
    if (out.every(o => Math.abs(o.mz - l.mz) > 0.025 * span)) out.push(l)
  }
  return out
}

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value)
  useEffect(() => { const h = setTimeout(() => setV(value), ms); return () => clearTimeout(h) }, [value, ms])
  return v
}

export default function LCView({ ds }: { ds: Dataset }) {
  const dark = useDark()
  const c = figColors(dark)
  const accent = dark ? '#E58FB5' : '#8C2155'
  const grad = dark ? GRAD.dark : GRAD.light
  const [init, setInit] = useState<Initial | null>(null)
  const [error, setError] = useState('')
  const [chrom, setChrom] = useState<Chrom | null>(null)
  const [nm, setNm] = useState<number | null>(null)
  const [bw, setBw] = useState(4)
  const [cursor, setCursor] = useState<number | null>(null)
  const [spectrum, setSpectrum] = useState<Spectrum | null>(null)
  const [ms, setMs] = useState<MS | null>(null)
  const [tic, setTic] = useState<Tic | null>(null)
  const [event, setEvent] = useState<number | null>(null)
  const [showPeaks, setShowPeaks] = useState(true)
  const [showGrad, setShowGrad] = useState(true)
  const [busy, setBusy] = useState(false)
  const [naming, setNaming] = useState<{ rt: number; name: string } | null>(null)
  async function addToLibrary() {
    if (!naming || !chrom) return
    await api.post('compounds/', { dataset: ds.id, nm: chrom.nm ?? 254, rt: naming.rt, name: naming.name })
    setNaming(null)
    setChrom(await api.get<Chrom>(`datasets/${ds.id}/lc/chromatogram/?nm=${chrom.nm ?? ''}&bw=${bw}`))
  }
  const seq = useRef(0)

  useEffect(() => {
    api.get<Initial>(`datasets/${ds.id}/lc/`).then(d => {
      setInit(d); setChrom(d.chromatogram); setNm(d.chromatogram.nm); setSpectrum(d.spectrum); setMs(d.ms); setTic(d.tic)
      setEvent(d.tic?.event ?? null)
      setCursor(d.chromatogram.main_peak?.rt ?? d.spectrum?.t ?? null)
    }).catch(e => setError(e.message))
  }, [ds.id])

  const nmD = useDebounced(nm, 220), bwD = useDebounced(bw, 300)
  useEffect(() => {
    if (!init || nmD === null || (nmD === init.chromatogram.nm && bwD === 4 && chrom === init.chromatogram)) return
    const s = ++seq.current
    setBusy(true)
    api.get<Chrom>(`datasets/${ds.id}/lc/chromatogram/?nm=${nmD}&bw=${bwD}`).then(r => { if (s === seq.current) setChrom(r) })
      .finally(() => setBusy(false))
  }, [nmD, bwD])                                          // eslint-disable-line react-hooks/exhaustive-deps

  const curD = useDebounced(cursor, 90)
  const atSeq = useRef(0)
  useEffect(() => {
    if (!init || curD === null) return
    const s = ++atSeq.current
    api.get<{ spectrum: Spectrum | null; ms: MS | null }>(`datasets/${ds.id}/lc/at/?t=${curD}${event !== null ? `&event=${event}` : ''}`)
      .then(r => { if (s === atSeq.current) { setSpectrum(r.spectrum); setMs(r.ms) } })
  }, [curD, event])                                       // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!init?.tic || event === null || event === tic?.event) return
    api.get<Tic>(`datasets/${ds.id}/lc/tic/?event=${event}`).then(setTic)
  }, [event])                                             // eslint-disable-line react-hooks/exhaustive-deps

  const gpoints = init?.meta.gradient?.points
  const bAtCursor = cursor !== null ? percentB(gpoints, cursor) : null
  const tEnd = init?.time_range[1] ?? 0

  /** %B curve, the guide from the cursor to the %B axis and its label, the cursor line: shared by both chromatograms. */
  function overlays(withGrad: boolean) {
    const data: any[] = [], shapes: any[] = [], annotations: any[] = []
    if (withGrad && gpoints?.length) {
      const pts = [...gpoints]
      if (pts[pts.length - 1][0] < tEnd) pts.push([tEnd, pts[pts.length - 1][1]])
      data.push({ x: pts.map(p => p[0]), y: pts.map(p => p[1]), yaxis: 'y2', type: 'scatter', mode: 'lines',
        line: { color: grad, width: 1.4, dash: 'dash' }, hoverinfo: 'skip', name: '%B' })
      if (cursor !== null && bAtCursor !== null) {
        shapes.push({ type: 'line', xref: 'x', yref: 'y2', x0: cursor, x1: tEnd, y0: bAtCursor, y1: bAtCursor, line: { color: grad, width: 1.6 } })
        data.push({ x: [cursor], y: [bAtCursor], yaxis: 'y2', type: 'scatter', mode: 'markers', marker: { color: grad, size: 7 }, hoverinfo: 'skip' })
        annotations.push({ x: tEnd, y: bAtCursor, xref: 'x', yref: 'y2', text: `${bAtCursor.toFixed(1)}%`, showarrow: false,
          xanchor: 'right', yanchor: 'bottom', font: { color: grad, size: 12 } })
      }
    }
    if (cursor !== null) shapes.push({ type: 'line', xref: 'x', yref: 'paper', x0: cursor, x1: cursor, y0: 0, y1: 1, line: { color: accent, width: 1.6 } })
    return { data, shapes, annotations }
  }
  const y2 = (on: boolean) => on && gpoints?.length ? { yaxis2: { overlaying: 'y', side: 'right', range: [0, 100], tickmode: 'array',
    tickvals: [0, 20, 40, 60, 80, 100], title: { text: '%B', font: { color: grad } },
    tickfont: { color: grad }, linecolor: grad, tickcolor: grad, showgrid: false } } : {}

  const chromFig = useMemo(() => {
    if (!chrom || !init) return null
    const data: any[] = [], annotations: any[] = []
    if (showPeaks) chrom.peaks.forEach((p, i) => {
      if (!p.fill) return
      data.push({ x: p.fill.x, y: p.fill.base, type: 'scatter', mode: 'lines', line: { width: 0.6, color: rgba(TAB10[i % 10], 0.8), dash: 'dot' }, hoverinfo: 'skip' })
      data.push({ x: p.fill.x, y: p.fill.y, type: 'scatter', mode: 'lines', line: { width: 0 }, fill: 'tonexty',
        fillcolor: rgba(TAB10[i % 10], dark ? 0.45 : 0.35), hoverinfo: 'skip' })
      const top = Math.max(...p.fill.y.filter(v => v !== null))
      annotations.push({ x: p.rt, y: top, text: p.rt.toFixed(2), showarrow: false, yshift: 9, font: { size: 10.5, color: dark ? TAB10[i % 10] : PEAK_TEXT[i % 10] } })
    })
    const label = chrom.nm !== null ? `${chrom.nm} nm (bw ${chrom.bw}) BL` : 'TIC'
    data.push({ x: chrom.t, y: chrom.y, type: 'scattergl', mode: 'lines', line: { color: c.ink, width: 1.2 }, name: label,
      hovertemplate: '%{x:.3f} min, %{y:.2f}<extra></extra>' })
    const o = overlays(showGrad)
    annotations.push({ xref: 'paper', yref: 'paper', x: 1, y: 1.005, xanchor: 'right', yanchor: 'bottom', showarrow: false,
      text: `<span style="color:${c.ink}">━</span> ${label}`, font: { size: 11 } })
    return {
      data: [...data, ...o.data],
      layout: { title: { text: init.meta.sample_name }, xaxis: { title: { text: 'Time (min)' }, range: init.time_range },
        yaxis: { title: { text: init.meta.unit } }, ...y2(showGrad), shapes: o.shapes, annotations: [...annotations, ...o.annotations],
        margin: { l: 58, r: showGrad && gpoints?.length ? 52 : 18, t: 30, b: 44 } },
    }
  }, [chrom, init, showPeaks, showGrad, cursor, dark])     // eslint-disable-line react-hooks/exhaustive-deps

  const specFig = useMemo(() => {
    if (!spectrum) return null
    const top = Math.max(...spectrum.y.filter(v => v !== null) as number[])
    return {
      data: [{ x: spectrum.wl, y: spectrum.y, type: 'scatter', mode: 'lines', line: { color: c.ink, width: 1.5 },
        hovertemplate: '%{x:.1f} nm, %{y:.2f}<extra></extra>' }],
      layout: {
        title: { text: `${spectrum.t.toFixed(2)} min (mean of ${spectrum.mean_of})` },
        xaxis: { title: { text: 'Wavelength (nm)' } }, yaxis: { title: { text: init?.meta.unit || '' }, range: [undefined, top * 1.16] },
        shapes: chrom?.nm ? [{ type: 'line', x0: chrom.nm, x1: chrom.nm, yref: 'paper', y0: 0, y1: 1, line: { color: dark ? '#55575e' : '#c8c8c8', width: 2 } }] : [],
        annotations: spectrum.maxima.map(m => ({ x: m.nm, y: m.value, text: `${Math.round(m.nm)} nm`, showarrow: true, arrowhead: 2,
          arrowsize: 1, arrowwidth: 1.2, arrowcolor: c.fg, ax: 0, ay: -28, xanchor: 'left', font: { size: 11.5 } })),
      },
    }
  }, [spectrum, chrom?.nm, dark])                           // eslint-disable-line react-hooks/exhaustive-deps

  const ticFig = useMemo(() => {
    if (!tic || !init) return null
    const o = overlays(showGrad)
    return {
      data: [{ x: tic.t, y: tic.y, type: 'scattergl', mode: 'lines', line: { color: c.ink, width: 1.1 }, hovertemplate: '%{x:.3f} min<extra></extra>' }, ...o.data],
      layout: { title: { text: `MS chromatograms, event ${tic.event + 1}` }, xaxis: { title: { text: 'Time (min)' }, range: init.time_range },
        yaxis: { title: { text: 'Normalized intensity' } }, ...y2(showGrad), shapes: o.shapes, annotations: [
          ...o.annotations, { xref: 'paper', yref: 'paper', x: 1, y: 1.005, xanchor: 'right', yanchor: 'bottom', showarrow: false, text: '━ TIC', font: { size: 11 } }],
        margin: { l: 58, r: showGrad && gpoints?.length ? 52 : 18, t: 30, b: 44 } },
    }
  }, [tic, init, showGrad, cursor, dark])                   // eslint-disable-line react-hooks/exhaustive-deps

  const msFig = useMemo(() => {
    if (!ms) return null
    const xs: (number | null)[] = [], ys: (number | null)[] = []
    ms.mz.forEach((m, i) => { xs.push(m, m, null); ys.push(0, ms.intensity[i], null) })
    const top = Math.max(1, ...ms.intensity)
    return {
      data: [{ x: xs, y: ys, type: 'scattergl', mode: 'lines', line: { color: c.ink, width: 1.2 }, hoverinfo: 'skip' },
        { x: ms.mz, y: ms.intensity, type: 'scatter', mode: 'markers', marker: { size: 4, opacity: 0 }, hovertemplate: 'm/z %{x:.2f}<br>%{y:.3s}<extra></extra>' }],
      layout: { title: { text: `${ms.t.toFixed(2)} min, scan ${ms.scan}` }, xaxis: { title: { text: 'm/z' } },
        yaxis: { title: { text: 'Intensity (counts)' }, range: [0, top * 1.15] }, hovermode: 'closest',
        annotations: msLabels(ms).map(l => ({ x: l.mz, y: l.intensity, text: l.mz.toFixed(1), showarrow: false, yshift: 8, font: { size: 10.5 } })) },
    }
  }, [ms, dark])                                           // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <p className="error">{error}</p>
  if (!init || !chrom) return <p className="muted" style={{ padding: '1rem' }}>Opening in LC viewer…</p>
  const wlRange = init.wavelengths
  const g = init.meta.gradient

  return (
    <>
      <div className="file-head">
        <h2>{init.meta.sample_name}</h2>
        <div className="chips">
          <span className="chip">{ds.summary.file_kind}</span>
          {wlRange && <span className="chip">PDA {Math.round(wlRange[0])}–{Math.round(wlRange[1])} nm</span>}
          {init.channels && <span className="chip">{init.channels.length} detector channel{init.channels.length > 1 ? 's' : ''}</span>}
          <span className="chip">{init.time_range[1].toFixed(1)} min run</span>
          {init.tic && <span className="chip accent">MS · {init.tic.events.length} event{init.tic.events.length > 1 ? 's' : ''}</span>}
          {g?.flow && <span className="chip">{g.flow} mL/min</span>}
        </div>
      </div>
      {ds.summary.note && <p className="note">{ds.summary.note}</p>}

      <div className="plot-card">
        <div className="lc-grid">
          <div className="wl-slider" title="Wavelength of the chromatogram">
            <span>nm</span>
            {wlRange ? (
              <>
                <input type="range" min={Math.ceil(wlRange[0])} max={Math.floor(wlRange[1])} step={1} value={nm ?? 254}
                  onChange={e => setNm(Number(e.target.value))} />
                <input type="number" value={nm ?? ''} min={wlRange[0]} max={wlRange[1]} onChange={e => setNm(Number(e.target.value))} />
              </>
            ) : init.channels ? (
              <select value={nm ?? ''} onChange={e => setNm(Number(e.target.value))} style={{ width: 54, fontSize: '.75rem' }}>
                {init.channels.map(ch => <option key={ch} value={ch}>{ch}</option>)}
              </select>
            ) : <span>TIC</span>}
          </div>
          {chromFig && <Chart data={chromFig.data} layout={chromFig.layout} height={360} onClickX={setCursor} />}
          {specFig ? <Chart data={specFig.data} layout={specFig.layout} height={360} onClickX={x => wlRange && setNm(Math.round(x))} />
            : <div className="empty small">No PDA spectrum in this file.</div>}
        </div>
        {(ticFig || msFig) && (
          <div className="lc-ms">
            <div />
            {ticFig && <Chart data={ticFig.data} layout={ticFig.layout} height={300} onClickX={setCursor} />}
            {msFig && <Chart data={msFig.data} layout={msFig.layout} height={300} />}
          </div>
        )}
        <div className="controls" style={{ padding: '.3rem .5rem .2rem' }}>
          {wlRange && <label className="inline">Band width <input type="number" min={1} max={40} value={bw} onChange={e => setBw(Number(e.target.value) || 4)} style={{ width: 56 }} /> nm</label>}
          <label className="inline"><input type="checkbox" checked={showPeaks} onChange={e => setShowPeaks(e.target.checked)} /> Peaks</label>
          {g && <label className="inline"><input type="checkbox" checked={showGrad} onChange={e => setShowGrad(e.target.checked)} /> %B gradient</label>}
          {tic && tic.events.length > 1 && (
            <label className="inline">MS event
              <select value={event ?? 0} onChange={e => setEvent(Number(e.target.value))}>
                {tic.events.map(ev => <option key={ev} value={ev}>{ev + 1}</option>)}
              </select></label>
          )}
          <span className="muted small">Click a chromatogram to move the cursor, the spectrum to change the wavelength. Drag to zoom, double-click to reset.</span>
          {busy && <span className="muted small">integrating…</span>}
        </div>
      </div>

      <div className="plot-card" style={{ padding: '.8rem' }}>
        <div className="section-head"><h3 className="rule-title">Peaks at {chrom.nm !== null ? `${chrom.nm} nm` : 'TIC'}</h3>
          <span className="muted small">{chrom.peak_count} peaks · LC viewer defaults: AsLS baseline, threshold max(4σ, 2 % of max)</span></div>
        {chrom.peaks.length === 0 ? <p className="muted">No peaks found.</p> : (
          <table className="list compact numbers">
            <thead><tr><th /><th>#</th><th>RT (min)</th><th>Start</th><th>End</th><th>Height</th><th>Area (·s)</th><th>Area %</th><th>FWHM (s)</th>
              {wlRange && <th title="PDA peak purity: how alike the spectra on the up and down slopes are to the apex spectrum (1000 = the same)">Purity</th>}
              <th className="text">Compound</th></tr></thead>
            <tbody>{chrom.peaks.map((p, i) => (
              <tr key={p.n} className={`clickable ${chrom.main_peak?.n === p.n ? 'highlight' : ''}`} onClick={() => setCursor(p.rt)} title="Move the cursor here">
                <td className="text"><span className="swatch" style={{ background: rgba(TAB10[i % 10], 0.6), display: 'inline-block' }} /></td>
                <td>{p.n}</td><td>{p.rt.toFixed(3)}</td><td>{p.start.toFixed(3)}</td><td>{p.end.toFixed(3)}</td><td>{p.height.toFixed(2)}</td>
                <td>{p.area.toFixed(1)}</td><td>{p.area_pct.toFixed(2)}</td><td>{p.fwhm_s?.toFixed(1)}</td>
                {wlRange && <td className={p.purity != null && p.purity < 990 ? 'warn-cell' : ''}>{p.purity != null ? p.purity.toFixed(0) : ''}</td>}
                <td className="text" onClick={e => e.stopPropagation()}>
                  {p.name ? <span className="chip accent" title={`UV match ${p.match_uv ?? '–'}${p.match_mz ? ` · m/z ${p.match_mz}` : ''}`}>{p.name}</span>
                    : naming?.rt === p.rt ? (
                      <span className="name-peak"><input autoFocus value={naming.name} placeholder="Name" onChange={e => setNaming({ rt: p.rt, name: e.target.value })}
                        onKeyDown={e => { if (e.key === 'Enter' && naming.name.trim()) addToLibrary(); if (e.key === 'Escape') setNaming(null) }} />
                        <button className="small" disabled={!naming.name.trim()} onClick={addToLibrary}>Add</button></span>)
                    : <button className="link small" title="Add this peak (time, UV spectrum, m/z) to the project's compound library: later runs get it named" onClick={() => setNaming({ rt: p.rt, name: '' })}>＋ library</button>}
                </td></tr>
            ))}</tbody>
          </table>
        )}
      </div>

      <div className="program-status" style={{ margin: '0 -0.8rem -0.8rem' }}>
        <span>Cursor <b>{cursor !== null ? `${cursor.toFixed(3)} min` : '–'}</b></span>
        {bAtCursor !== null && <span>%B <b>{bAtCursor.toFixed(1)} %</b></span>}
        <span>Channel <b>{chrom.nm !== null ? `${chrom.nm} nm` : 'TIC'}</b></span>
        {chrom.main_peak && <span>Main peak <b>{chrom.main_peak.rt.toFixed(2)} min · {chrom.main_peak.area_pct.toFixed(1)} %</b></span>}
        {g && <span>Gradient <b>{g.points.map(p => `${p[0]}:${p[1]}`).join(', ')}</b></span>}
      </div>
    </>
  )
}
