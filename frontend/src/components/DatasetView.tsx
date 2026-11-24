import { useEffect, useState } from 'react'
import { api, formatDate, formatSize, type Dataset } from '../api'
import Plot from './Plot'
import LCView from './viewers/LCView'
import XpectraView from './viewers/XpectraView'
import SimilarSpectra from './SimilarSpectra'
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
          <option value="auto">automatically</option><option value="lc">as a chromatogram (LC viewer)</option><option value="spectrum">as spectra (Xpectra)</option>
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
  return ''
}
