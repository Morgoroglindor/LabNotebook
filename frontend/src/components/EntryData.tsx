// Instrument data where the experiment is: dropped on an entry (a fluorescence spectrum, a voltammogram, a plate
// reader export, a chromatogram …) or on a kind's tab of the project's Data. A data file belongs to its entry; which
// sample was measured can be said too, but need not be. The entry shows its files as cards and opens one in the viewer
// right there.
import { useEffect, useRef, useState, type DragEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { api, formatDate, formatSize, type Dataset, type ExperimentListItem, type ExperimentType, type ResultRow, type Sample } from '../api'
import DatasetView, { headline, programOf } from './DatasetView'
import Calculations from './Calculations'
import { track } from '../telemetry'

const FORMATS = 'LC viewer: .lcd, .qgd, .cdf, mzML, Agilent .D / Waters .raw folders as .zip · Xpectra: UV-vis, fluorescence, IR (.DSW, .BSW, JASCO, JCAMP, SPC, OPUS, CSV …)'
const stem = (name: string) => name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 80) || 'Data'

/** Upload files to an entry, saying the sample measured when one is chosen. */
async function uploadTo(experiment: number, sample: number | null, hint: string, files: File[]) {
  const made: Dataset[] = []
  for (const f of files) {
    const fd = new FormData()
    fd.append('experiment', String(experiment))
    if (sample) fd.append('sample', String(sample))
    fd.append('hint', hint); fd.append('file', f)
    made.push(await api.post<Dataset>('datasets/', fd))
  }
  return made
}

function Uploader({ busy, onFiles, children }: { busy: string; onFiles: (f: File[]) => void; children?: React.ReactNode }) {
  const input = useRef<HTMLInputElement>(null)
  const [drag, setDrag] = useState(false)
  const onDrop = (e: DragEvent) => { e.preventDefault(); setDrag(false); if (e.dataTransfer.files.length) onFiles([...e.dataTransfer.files]) }
  return (
    <>
      <div className="upload-controls">{children}
        <button className="primary small" disabled={!!busy} onClick={() => input.current?.click()}>⤒ Upload files</button>
        <input ref={input} type="file" multiple hidden onChange={e => { if (e.target.files) onFiles([...e.target.files]); e.target.value = '' }} /></div>
      <div className={drag ? 'dropzone over' : 'dropzone'} onDragOver={e => { e.preventDefault(); setDrag(true) }}
        onDragLeave={() => setDrag(false)} onDrop={onDrop} onClick={() => input.current?.click()}>
        {busy || <>Drop data files here — {FORMATS}. Other files (a plate reader's Excel, images, PDFs) are kept as they are.</>}
      </div>
    </>
  )
}

const HINTS = <><option value="auto">Read as: automatic</option><option value="lc">Read as: chromatogram</option><option value="spectrum">Read as: spectra</option>
  <option value="cv">Read as: voltammogram</option><option value="nmr">Read as: NMR (JCAMP)</option><option value="plate">Read as: plate reader</option></>

/** The Data section of an entry: drop files on it, its files as cards, and the one open in the viewer. */
export default function EntryData({ experimentId, samples, datasets, write, onChanged, type, onResults, conditions }: {
  experimentId: number; samples: Sample[]; datasets: Dataset[]; write: boolean; onChanged: () => void
  type?: ExperimentType | null; onResults?: () => void; conditions?: Record<string, string>
}) {
  const [tick, setTick] = useState(0)                      // a file read again or a plate fitted: its results again
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [sample, setSample] = useState('')
  const [hint, setHint] = useState('auto')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [open, setOpenState] = useState<number | null>(params.get('d') ? Number(params.get('d')) : null)
  const [picked, setPicked] = useState<number[]>([])
  const view = useRef<HTMLDivElement>(null)
  const setOpen = (id: number | null) => {
    setOpenState(id)
    const p = new URLSearchParams(params)
    if (id) p.set('d', String(id)); else p.delete('d')
    setParams(p, { replace: true })
  }
  useEffect(() => {                                    // a link to a file of this entry (…/e/12?d=34) opens it here
    const d = params.get('d')
    if (d && Number(d) !== open) setOpenState(Number(d))
    if (d && datasets.some(x => x.id === Number(d))) setTimeout(() => view.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100)
  }, [params, datasets.length])                       // eslint-disable-line react-hooks/exhaustive-deps
  async function onFiles(files: File[]) {
    setError(''); setBusy(`Reading ${files.map(f => f.name).join(', ')}…`)
    try {
      track('entry data upload')
      const made = await uploadTo(experimentId, sample ? Number(sample) : null, hint, files)
      onChanged()
      if (made.length) setOpen(made[made.length - 1].id)
    } catch (e) { setError((e as Error).message) } finally { setBusy('') }
  }
  const opened = datasets.find(d => d.id === open)
  return (
    <section className="sheet-section entry-data">
      <div className="section-head"><h2 className="rule-title">Data</h2>
        <span className="muted small">the instrument files of this entry · put one in the text with the editor's 📈 Data</span></div>
      {write && (
        <Uploader busy={busy} onFiles={onFiles}>
          {samples.length > 0 && <select value={sample} onChange={e => setSample(e.target.value)} aria-label="Sample measured">
            <option value="">Sample measured: not a particular one</option>
            {samples.map(s => <option key={s.id} value={s.id}>Sample measured: {s.code} · {s.name}</option>)}</select>}
          <select value={hint} onChange={e => setHint(e.target.value)} aria-label="Read as">{HINTS}</select>
        </Uploader>
      )}
      {error && <p className="error small">{error}</p>}
      {picked.length >= 2 && <div className="note" style={{ display: 'flex', gap: '.6rem', alignItems: 'center' }}>{picked.length} files picked
        <button className="primary small" onClick={() => navigate(`/compare?ids=${picked.join(',')}`)}>Compare them</button>
        <button className="ghost small" onClick={() => setPicked([])}>Clear</button></div>}
      {datasets.length === 0 ? <p className="muted small">No data files yet{write ? ': drop them above.' : '.'}</p> : (
        <div className="files-strip">
          {datasets.map(d => (
            <button key={d.id} className={`file-card ${d.id === open ? 'active' : ''}`} onClick={() => setOpen(open === d.id ? null : d.id)} title={d.original_name}>
              <div className="name"><input type="checkbox" title="Pick to compare" checked={picked.includes(d.id)} onClick={e => e.stopPropagation()}
                onChange={e => setPicked(p => (e.target.checked ? [...p, d.id] : p.filter(x => x !== d.id)))} style={{ marginRight: '.35rem' }} />
                <span className={`app-dot ${programOf(d) || 'none'}`} />{d.original_name}</div>
              {d.sample && <div className="line">sample {d.sample_code}{samples.find(s => s.id === d.sample) ? ` · ${samples.find(s => s.id === d.sample)!.name}` : ''}</div>}
              <div className="line">{d.status === 'failed' ? 'not read' : d.status === 'reading' ? '⏳ being read…' : d.technique_label} · {formatSize(d.size)} · {formatDate(d.uploaded_at)}</div>
              <div className="result">{headline(d)}</div>
            </button>
          ))}
        </div>
      )}
      <Calculations datasets={datasets} conditions={conditions || {}} />
      {opened && (
        <div className="entry-data-view" ref={view}>
          <div className="row-actions"><b>{opened.original_name}</b>
            {opened.sample && <span className="muted small">· sample <Link to={`/s/${opened.sample}?d=${opened.id}`}>{opened.sample_code}</Link></span>}
            <span className="spacer" /><button className="small ghost" onClick={() => setOpen(null)}>Close</button></div>
          {type && type.columns.length > 0 && opened.status === 'parsed' &&
            <ResultsFromFile d={opened} type={type} experimentId={experimentId} write={write} tick={tick} onAdded={() => onResults?.()} />}
          <DatasetView key={opened.id} id={opened.id} write={write} onChanged={() => { setTick(t => t + 1); onChanged() }} />
        </div>
      )}
    </section>
  )
}

/** Upload on a kind's tab of the project's Data: to an entry of that kind, or a new one made for the files. */
export function KindUpload({ project, type, onDone }: { project: number; type: ExperimentType; onDone: () => void }) {
  const [entries, setEntries] = useState<ExperimentListItem[] | null>(null)
  const [entry, setEntry] = useState('new')
  const [hint, setHint] = useState('auto')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [made, setMade] = useState<{ id: number; code: string; files: number } | null>(null)
  const [shown, setShown] = useState(false)
  async function start() {
    setShown(true)
    const es = await api.get<ExperimentListItem[]>(`experiments/?project=${project}`)
    setEntries(es.filter(e => e.type === type.id && !e.locked))
  }
  async function onFiles(files: File[]) {
    setError(''); setBusy(`Reading ${files.map(f => f.name).join(', ')}…`)
    try {
      let eid = Number(entry), code = entries?.find(e => e.id === eid)?.code || ''
      if (entry === 'new') {
        const e = await api.post<{ id: number; code: string }>('experiments/', { project, type: type.id, title: `${type.name}: ${stem(files[0].name)}` })
        eid = e.id; code = e.code
      }
      track('kind data upload')
      await uploadTo(eid, null, hint, files)
      setMade({ id: eid, code, files: files.length }); setEntry(String(eid)); onDone(); start()
    } catch (e) { setError((e as Error).message) } finally { setBusy('') }
  }
  if (!shown) return <div className="kind-upload-open"><button className="small primary" onClick={start}>⤒ Upload {type.name.toLowerCase()} data</button></div>
  return (
    <div className="card kind-upload">
      <Uploader busy={busy} onFiles={onFiles}>
        <label className="inline">to <select value={entry} onChange={e => setEntry(e.target.value)} aria-label="Entry the data belongs to">
          <option value="new">＋ a new {type.name} entry (today)</option>
          {(entries || []).map(e => <option key={e.id} value={e.id}>{e.code} · {e.title}</option>)}</select></label>
        <select value={hint} onChange={e => setHint(e.target.value)} aria-label="Read as">{HINTS}</select>
        <button className="small ghost" onClick={() => setShown(false)}>Close</button>
      </Uploader>
      {made && <p className="small">{made.files === 1 ? 'The file is' : `${made.files} files are`} in <Link to={`/e/${made.id}`}>{made.code}</Link>: open the entry to see {made.files === 1 ? 'it' : 'them'} and write it up.</p>}
      {error && <p className="error small">{error}</p>}
    </div>
  )
}

interface Proposal { values: Record<string, number | string>; sample: number | null; label: string; note: string }

/** What the open file gives for the entry's results table (λmax, E1/2, a plate's IC50s …), added with one click. */
function ResultsFromFile({ d, type, experimentId, write, tick, onAdded }: {
  d: Dataset; type: ExperimentType; experimentId: number; write: boolean; tick: number; onAdded: () => void
}) {
  const [rows, setRows] = useState<Proposal[] | null>(null)
  const [had, setHad] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const load = () => {
    api.get<Proposal[]>(`datasets/${d.id}/results/?type=${type.id}`).then(setRows).catch(() => setRows([]))
    api.get<ResultRow[]>(`results/?project=${d.project}&type=${type.id}&experiment=${experimentId}`)
      .then(rs => setHad(rs.filter(r => r.dataset === d.id).length)).catch(() => setHad(0))
  }
  useEffect(load, [d.id, type.id, tick])                     // eslint-disable-line react-hooks/exhaustive-deps
  if (!rows || !rows.length) return null
  const label = (k: string) => type.columns.find(c => c.key === k)
  const show = (p: Proposal) => Object.entries(p.values).map(([k, v]) => {
    const c = label(k)
    return `${c?.label || k} ${typeof v === 'number' ? Number(v.toPrecision(5)) : v}${c?.unit && typeof v === 'number' ? ` ${c.unit}` : ''}`
  }).join(' · ') + (p.note ? ` (${p.note})` : '')
  async function add(ps: Proposal[]) {
    setError(''); setBusy(true)
    try {
      for (const p of ps) await api.post('results/', { project: d.project, type: type.id, experiment: experimentId, sample: p.sample, dataset: d.id, values: p.values, note: p.note })
      track('results from data'); load(); onAdded()
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <div className="note results-from-file">
      <b>For the results{rows.length > 1 ? ` (${rows.length} rows)` : ''}:</b>
      {rows.length === 1 ? <span> {show(rows[0])}</span> : <ul>{rows.map((p, i) => <li key={i}>{show(p)}</li>)}</ul>}
      {write && <button className="small primary" disabled={busy} onClick={() => add(rows)}>{had ? '＋ Add again' : rows.length > 1 ? '＋ Add them to the results' : '＋ Add to the results'}</button>}
      {had > 0 && <span className="muted small"> · already in the results ({had} row{had > 1 ? 's' : ''} from this file)</span>}
      {error && <span className="error small"> {error}</span>}
    </div>
  )
}
