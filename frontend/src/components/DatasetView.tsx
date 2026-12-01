import { useEffect, useState } from 'react'
import { api, formatDate, formatSize, type Dataset } from '../api'
import Plot from './Plot'
import LCView from './viewers/LCView'
import XpectraView from './viewers/XpectraView'
import SimilarSpectra from './SimilarSpectra'
import PlateView from './PlateView'
import { track } from '../telemetry'

/** Which desktop program a file opens in: LC viewer for chromatograms, Xpectra for spectra and kinetics. */
export function programOf(d: Pick<Dataset, 'status' | 'technique'>): 'lc' | 'xp' | null {
  if (d.status !== 'parsed') return null
  if (d.technique === 'lc') return 'lc'
  return ['uv-vis', 'fluorescence', 'ir', 'raman', 'xrd', 'cd', 'kinetics'].includes(d.technique) ? 'xp' : null
}

const PROGRAMS = { lc: { name: 'LC viewer', icon: 'LC', cls: 'app-lc' }, xp: { name: 'Xpectra', icon: 'X', cls: 'app-xp' } }

/** One uploaded file, opened with the look of the program that reads it, inside a frame with the file's actions. */
export default function DatasetView({ id, write, onChanged }: { id: number; write: boolean; onChanged: () => void }) {
  const [d, setD] = useState<Dataset | null>(null)
  const [busy, setBusy] = useState(false)
  const [showInfo, setShowInfo] = useState(false)
  const [similar, setSimilar] = useState(false)
  const [version, setVersion] = useState(0)                 // remounts the viewer after "Read again"
  useEffect(() => { setD(null); api.get<Dataset>(`datasets/${id}/`).then(setD) }, [id])
  if (!d) return <div className="program"><div className="program-body muted">Opening…</div></div>

  async function reparse(hint: string) {
    setBusy(true)
    try { setD(await api.post<Dataset>(`datasets/${id}/reparse/`, { hint })); setVersion(v => v + 1); onChanged() } finally { setBusy(false) }
  }
  async function saveNotes(notes: string) {
    if (notes !== d!.notes) setD(await api.patch<Dataset>(`datasets/${id}/`, { notes }))
  }
  const prog = programOf(d)
  const p = prog ? PROGRAMS[prog] : null

  return (
    <div className={`program ${p?.cls || ''}`}>
      <div className="program-bar">
        <span className="program-name">
          <span className="program-icon" style={p ? undefined : { background: 'var(--muted)' }}>{p?.icon || '?'}</span>{p?.name || 'File'}
        </span>
        <span className="file" title={d.original_name}>· {d.original_name}</span>
        <span className="spacer" />
        {(d.preview?.plots || []).some(pl => /wavelength/i.test(pl.xlabel)) && <button className={`small ${similar ? '' : 'ghost'}`} onClick={() => { setSimilar(v => !v); if (!similar) track('similar spectra') }}
          title="Spectra in your projects with the same shape: a known compound or impurity">≈ Similar</button>}
        <button className="small ghost" onClick={() => setShowInfo(v => !v)}>{showInfo ? 'Hide' : 'File'} info</button>
        {prog && <a className="button small" href={`${prog === 'lc' ? 'lcviewer' : 'xpectra'}://open?server=${encodeURIComponent(location.origin)}&dataset=${d.id}`}
          title={`Open the raw file in ${p!.name} on this computer (it fetches the file with your access key; see “Access keys”)`}>↗ Open in {p!.name}</a>}
        <a className="button small" href={`/api/datasets/${d.id}/download/`}>⤓ Raw file</a>
        {write && <select className="small" disabled={busy} value="" onChange={e => e.target.value && reparse(e.target.value)} style={{ fontSize: '.8rem', padding: '.15rem .4rem' }}>
          <option value="">{busy ? 'Reading…' : '↻ Read again'}</option>
          <option value="auto">automatically</option><option value="lc">as a chromatogram (LC viewer)</option><option value="spectrum">as spectra (Xpectra)</option><option value="cv">as a voltammogram</option><option value="nmr">as an NMR spectrum (JCAMP)</option><option value="plate">as a plate reader's plate</option>
        </select>}
      </div>
      <div className="program-body">
        {showInfo && (
          <div className="card small" style={{ padding: '.6rem .8rem' }}>
            <dl className="facts" style={{ margin: 0 }}>
              <dt>Kind</dt><dd>{d.technique_label}</dd>
              <dt>Size</dt><dd>{formatSize(d.size)}</dd>
              <dt>Uploaded</dt><dd>{d.uploaded_by.name}, {formatDate(d.uploaded_at)}</dd>
              {d.reader && <><dt>Read by</dt><dd>{d.reader}</dd></>}
              <dt>SHA-256</dt><dd className="mono">{d.sha256}</dd>
            </dl>
          </div>
        )}
        {similar && <SimilarSpectra id={d.id} />}
        {d.status === 'reading' && <p className="note">⏳ This file is large and is being read in the background; this page updates when it is done.</p>}
        {d.status === 'failed' && <p className="error">Could not be read: {d.error}. The file is stored unchanged; it can be downloaded, or read again when a reader supports it.</p>}
        {prog === 'lc' && <LCView key={version} ds={d} />}
        {prog === 'xp' && <XpectraView key={version} ds={d} />}
        {!prog && d.status === 'parsed' && (d.preview?.plots || []).map(pl => <div className="plot-card" key={pl.id}><Plot plot={pl} /></div>)}
        {d.technique === 'plate' && d.status === 'parsed' && <PlateView d={d} write={write} onChanged={x => { setD(x); onChanged() }} />}
        {d.summary.kind === 'cv' && <CVFacts s={d.summary} />}
        {d.summary.kind === 'nmr' && <NMRFacts s={d.summary} />}
        {d.technique === 'lc' && <MethodPicker d={d} write={write} onChanged={setD} />}
        <label className="block" style={{ marginTop: 0 }}>Notes on this file
          <textarea defaultValue={d.notes} readOnly={!write} rows={2} onBlur={e => saveNotes(e.target.value)}
            placeholder="Method, column, solvent, dilution…" /></label>
      </div>
    </div>
  )
}

/** Which HPLC method the run used (the project's HPLC methods tab). */
function MethodPicker({ d, write, onChanged }: { d: Dataset; write: boolean; onChanged: (d: Dataset) => void }) {
  const [methods, setMethods] = useState<{ id: number; name: string }[]>([])
  useEffect(() => { api.get<{ id: number; name: string }[]>(d.sample ? `lc-methods/?sample=${d.sample}` : `lc-methods/?project=${d.project}`).then(setMethods) }, [d.sample, d.project])
  return (
    <label className="inline small method-pick">HPLC method{' '}
      <select value={d.method || ''} disabled={!write} onChange={async e => onChanged(await api.patch<Dataset>(`datasets/${d.id}/`, { method: e.target.value ? Number(e.target.value) : null }))}>
        <option value="">{methods.length ? '(not given)' : '(none written yet: project › HPLC methods)'}</option>
        {methods.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
  )
}

/** A data file's result in one line: its main peak, its λmax, how many spectra … */
export function headline(d: Dataset) {
  const s = d.summary
  if (d.status === 'failed') return <span className="error">{d.error.slice(0, 120)}</span>
  if (s.kind === 'chromatogram') {
    const m = s.main_peak
    return m ? `${s.peak_count} peaks · main ${m.rt.toFixed(2)} min, ${m.area_pct.toFixed(1)} % area${s.channel_nm ? ` at ${s.channel_nm} nm` : ''}` : 'no peaks found'
  }
  if (s.kind === 'spectra') {
    const t = s.traces?.[0]
    if (s.count === 1 && t?.lambda_max) return `λmax ${t.lambda_max.toFixed(1)} nm${t.excitation_nm ? ` (Ex ${t.excitation_nm} nm)` : ''}`
    return `${s.count} spectra`
  }
  if (s.kind === 'kinetics') return `${s.count} kinetics columns`
  if (s.kind === 'nmr') return s.text ? `${s.label}: ${s.text.length > 90 ? s.text.slice(0, 88) + '…' : s.text}` : `${s.label}: no peaks found`
  if (s.kind === 'cv') return s.e12 != null ? `E1/2 ${s.e12.toFixed(3)} V · ΔEp ${Math.round(s.delta_ep_mv)} mV` : s.epa != null ? `Epa ${s.epa.toFixed(3)} V` : `${s.cycles} cycles, no peak`
  if (s.kind === 'plate') {
    const g = d.analysis?.fit?.groups || []
    return g.length ? g.map((x: any) => `${x.name} IC50 ${x.ic50 != null ? Number(x.ic50.toPrecision(3)) : '–'}`).join(' · ') : `${s.format}-well plate${s.count > 1 ? ` (${s.count} reads)` : ''}: lay it out to fit`
  }
  return ''
}

/** What a voltammogram's analysed cycle gave, in a line of figures. */
function CVFacts({ s }: { s: Record<string, any> }) {
  const f = (v: number | null | undefined, d = 3) => (v == null ? '–' : v.toFixed(d))
  return (
    <p className="cv-facts small">Cycle {s.analysed_cycle} of {s.cycles}: <b>Epa</b> {f(s.epa)} V · <b>Epc</b> {f(s.epc)} V · <b>E1/2</b> {f(s.e12)} V ·
      <b> ΔEp</b> {s.delta_ep_mv == null ? '–' : Math.round(s.delta_ep_mv)} mV · ipa {f(s.ipa_ua, 2)} µA · ipc {f(s.ipc_ua, 2)} µA
      {s.scan_rate_mv_s ? <> · {Math.round(s.scan_rate_mv_s)} mV s⁻¹</> : null}{s.instrument ? <span className="muted"> · {s.instrument}</span> : null}</p>
  )
}

/** An NMR spectrum's line for the SI (copied with one click) and its multiplets: shift, pattern, J, integral. */
function NMRFacts({ s }: { s: Record<string, any> }) {
  const [copied, setCopied] = useState(false)
  const line = `${s.label} ${s.text}`
  const ms: any[] = (s.multiplets || []).slice().sort((a: any, b: any) => b.ppm - a.ppm)
  return (
    <div className="nmr-facts">
      <p className="small"><b>{s.label}</b> {s.text || <span className="muted">no peaks above the noise</span>}
        {s.text && <button className="small ghost" onClick={() => { navigator.clipboard.writeText(line); setCopied(true) }}>{copied ? '✓ Copied' : '⧉ Copy for the SI'}</button>}</p>
      {ms.length > 0 && (
        <table className="list compact">
          <thead><tr><th>δ (ppm)</th><th>pattern</th><th>J (Hz)</th><th>integral (H)</th><th /></tr></thead>
          <tbody>{ms.map((m, i) => (
            <tr key={i} className={m.solvent || m.water ? 'muted' : ''}><td className="num">{m.ppm.toFixed(2)}</td><td>{m.pattern}</td>
              <td className="num">{m.j?.length ? m.j.map((j: number) => j.toFixed(1)).join(', ') : ''}</td>
              <td className="num">{m.h != null ? m.h.toFixed(2) : ''}</td>
              <td className="small">{m.solvent ? 'solvent' : m.water ? 'water' : ''}</td></tr>))}</tbody>
        </table>
      )}
      <p className="muted small">Multiplets: lines closer than 20 Hz; integrals scaled to whole protons. Check them against the structure before using the line.</p>
    </div>
  )
}
