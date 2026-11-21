import { useEffect, useRef, useState, type DragEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api, canWrite, formatDate, formatSize, type Dataset, type Project, type Sample } from '../api'
import DatasetView, { programOf } from '../components/DatasetView'
import { useTitle } from '../identity'
import SampleFamily from '../components/SampleFamily'
import { asHtml, asText, characterize, type CharLine } from '../characterize'
import { track } from '../telemetry'

export default function SamplePage() {
  const { id } = useParams()
  const [params, setParams] = useSearchParams()
  const [sample, setSample] = useState<Sample | null>(null)
  const [project, setProject] = useState<Project | null>(null)
  const [datasets, setDatasets] = useState<Dataset[]>([])
  const [error, setError] = useState('')
  const [uploads, setUploads] = useState<string[]>([])
  const [hint, setHint] = useState('auto')
  const [drag, setDrag] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const navigate = useNavigate()
  const [picked, setPicked] = useState<number[]>([])
  const selected = Number(params.get('d')) || datasets[0]?.id

  useTitle(sample && `${sample.code} ${sample.name}`)
  const loadDatasets = () => api.get<Dataset[]>(`datasets/?sample=${id}`).then(setDatasets)
  useEffect(() => {
    api.get<Sample>(`samples/${id}/`).then(async s => {
      setSample(s)
      setProject(await api.get<Project>(`projects/${s.project}/`))
    }).catch(e => setError(e.message))
    loadDatasets()
  }, [id])

  const reading = datasets.some(d => d.status === 'reading')
  useEffect(() => {
    if (!reading) return
    const t = setInterval(loadDatasets, 3000)
    return () => clearInterval(t)
  }, [reading])                                            // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <div className="page"><p className="error">{error}</p></div>
  if (!sample || !project) return <div className="page muted">Loading…</div>
  const write = canWrite(project.my_role)

  async function upload(files: FileList | File[]) {
    for (const f of Array.from(files)) {
      setUploads(u => [...u, f.name])
      try {
        const fd = new FormData()
        fd.append('sample', String(sample!.id))
        fd.append('hint', hint)
        fd.append('file', f)
        const d = await api.post<Dataset>('datasets/', fd)
        await loadDatasets()
        setParams({ d: String(d.id) })
      } catch (err) {
        setError(`${f.name}: ${(err as Error).message}`)
      } finally {
        setUploads(u => u.filter(n => n !== f.name))
      }
    }
  }

  async function saveField(field: 'name' | 'smiles' | 'notes' | 'location' | 'amount' | 'appearance', value: string) {
    if (value === sample![field]) return
    setSample(await api.patch<Sample>(`samples/${sample!.id}/`, { [field]: value }))
  }

  const onDrop = (e: DragEvent) => { e.preventDefault(); setDrag(false); if (write && e.dataTransfer.files.length) upload(e.dataTransfer.files) }

  return (
    <div className="page wide">
      <div className="crumbs">
        <Link to="/">Projects</Link> / <Link to={`/p/${project.id}`}>{project.code}</Link> /{' '}
        {sample.experiment && <><Link to={`/e/${sample.experiment}`}>{sample.experiment_code}</Link> /</>}
      </div>
      <div className="page-head">
        <span className="code big">{sample.code}</span>
        <input className="title-input" defaultValue={sample.name} placeholder="Sample name" readOnly={!write}
          onBlur={e => saveField('name', e.target.value)} />
      </div>
      <div className="sample-fields">
        <label>SMILES<input className="mono" defaultValue={sample.smiles} readOnly={!write} onBlur={e => saveField('smiles', e.target.value)} /></label>
        {sample.inchikey && <label>InChIKey<input className="mono" value={sample.inchikey} readOnly /></label>}
        <label className="grow">Notes<input defaultValue={sample.notes} readOnly={!write} placeholder="Purification, how it was made…" onBlur={e => saveField('notes', e.target.value)} /></label>
      </div>
      <div className="sample-fields">
        <label>Where it is kept<input defaultValue={sample.location} readOnly={!write} placeholder="Freezer 2, box B, position 14" onBlur={e => saveField('location', e.target.value)} /></label>
        <label>Amount left<input defaultValue={sample.amount} readOnly={!write} placeholder="120 mg" onBlur={e => saveField('amount', e.target.value)} /></label>
        <label>Appearance<input defaultValue={sample.appearance} readOnly={!write} placeholder="Red powder" onBlur={e => saveField('appearance', e.target.value)} /></label>
        <Link className="button" to={`/s/${sample.id}/label`} style={{ alignSelf: 'end' }} title="Print a vial label with a QR code to this page">🏷 Label</Link>
      </div>

      <SampleFamily sample={sample} write={write} onChanged={setSample} />

      <section className="card">
        <div className="section-head">
          <h2 className="rule-title">Instrument data</h2>
          {write && (
            <span className="upload-controls">
              <select value={hint} onChange={e => setHint(e.target.value)} title="Which program reads the file">
                <option value="auto">Read as: automatic</option>
                <option value="lc">Read as: chromatogram (LC viewer)</option>
                <option value="spectrum">Read as: spectra (Xpectra)</option>
              </select>
              <button className="primary" onClick={() => input.current?.click()}>Upload files</button>
              <input ref={input} type="file" multiple hidden onChange={e => { if (e.target.files) upload(e.target.files); e.target.value = '' }} />
            </span>
          )}
        </div>
        {write && (
          <div className={drag ? 'dropzone over' : 'dropzone'} onDragOver={e => { e.preventDefault(); setDrag(true) }}
            onDragLeave={() => setDrag(false)} onDrop={onDrop} onClick={() => input.current?.click()}>
            {uploads.length ? `Reading ${uploads.join(', ')}…` : <>Drop instrument files here — <b>LC viewer</b>: .lcd, .qgd, .cdf, mzML, Agilent .D / Waters .raw folders as .zip · <b>Xpectra</b>: .DSW, .BSW, .BSK, .FBSW, JASCO, JCAMP, SPC, OPUS, CSV…</>}
          </div>
        )}
        {picked.length >= 2 && <div className="note" style={{ display: 'flex', gap: '.6rem', alignItems: 'center' }}>{picked.length} files picked
          <button className="primary small" onClick={() => navigate(`/compare?ids=${picked.join(',')}`)}>Compare them</button>
          <button className="ghost small" onClick={() => setPicked([])}>Clear</button></div>}
        {datasets.length === 0 ? <p className="muted" style={{ marginBottom: 0 }}>No data files yet.</p> : (
          <div className="files-strip">
            {datasets.map(d => {
              const prog = programOf(d)
              return (
                <button key={d.id} className={`file-card ${d.id === selected ? 'active' : ''}`} onClick={() => setParams({ d: String(d.id) })} title={d.original_name}>
                  <div className="name"><input type="checkbox" title="Pick to compare" checked={picked.includes(d.id)} onClick={e => e.stopPropagation()}
                    onChange={e => setPicked(p => (e.target.checked ? [...p, d.id] : p.filter(x => x !== d.id)))} style={{ marginRight: '.35rem' }} />
                    <span className={`app-dot ${prog || 'none'}`} />{d.original_name}</div>
                  <div className="line">{d.status === 'failed' ? 'not read' : d.status === 'reading' ? '⏳ being read…' : d.technique_label} · {formatSize(d.size)} · {formatDate(d.uploaded_at)}</div>
                  <div className="result">{headline(d)}</div>
                </button>
              )
            })}
          </div>
        )}
      </section>
      <CharacterisationBox sample={sample} datasets={datasets} />
      {selected && <DatasetView key={selected} id={selected} write={write} onChanged={loadDatasets} />}
    </div>
  )
}

/** One line per file in the list: what matters most for its kind. */
function headline(d: Dataset) {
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

/** The paragraph for a thesis or the SI, from this sample's data and structure: copied as text, or for Word (with
 *  sub- and superscripts and bold labels). Made again from the data each time, so it always matches it. */
function CharacterisationBox({ sample, datasets }: { sample: Sample; datasets: Dataset[] }) {
  const [lines, setLines] = useState<CharLine[] | null>(null)
  const [copied, setCopied] = useState('')
  const key = datasets.map(d => `${d.id}:${d.status}`).join(',') + sample.smiles + sample.appearance
  useEffect(() => { characterize(datasets, { smiles: sample.smiles, appearance: sample.appearance }).then(setLines).catch(() => setLines([])) }, [key])  // eslint-disable-line react-hooks/exhaustive-deps
  if (!lines?.length) return null
  async function copy(kind: 'text' | 'word') {
    if (kind === 'word' && 'ClipboardItem' in window) {
      await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([asHtml(lines!)], { type: 'text/html' }), 'text/plain': new Blob([asText(lines!)], { type: 'text/plain' }) })])
    } else await navigator.clipboard.writeText(asText(lines!))
    setCopied(kind); setTimeout(() => setCopied(''), 2000)
    track('characterisation copy')
  }
  return (
    <section className="card characterisation">
      <div className="section-head"><h2 className="rule-title">Characterisation</h2>
        <span><button className="small" onClick={() => copy('word')} title="With sub- and superscripts and bold labels, for Word or Google Docs">{copied === 'word' ? 'Copied' : 'Copy for Word'}</button>{' '}
          <button className="small ghost" onClick={() => copy('text')}>{copied === 'text' ? 'Copied' : 'Copy as text'}</button></span></div>
      <p className="char-text">{lines.map((l, i) => <span key={i}><b>{l.label}:</b> {l.text} </span>)}</p>
      <p className="muted small" style={{ margin: 0 }}>From this sample's data files{sample.smiles ? ' and structure' : ''}; check it, and add what the notebook does not hold (NMR, melting point, solvent of the UV-vis).</p>
    </section>
  )
}
