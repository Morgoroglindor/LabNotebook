import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api, canWrite, type Calibration, type Dataset, type Project } from '../api'
import Chart from '../components/Chart'
import { useTitle } from '../identity'
import { figColors, useDark } from '../theme'

interface Result {
  fit: { slope: number; intercept: number; r2: number | null; n: number; range: [number, number] } | null
  rows: { role: 'standard' | 'unknown'; dataset: number; name: string; sample: string; sample_id?: number; conc: number | null; value: number | null; dilution?: number; note: string }[]
}

/** Calibrations of a project: the list, and a new one. */
export function CalibrationsList({ project }: { project: Project }) {
  const [items, setItems] = useState<Calibration[] | null>(null)
  const navigate = useNavigate()
  useEffect(() => { api.get<Calibration[]>(`calibrations/?project=${project.id}`).then(setItems) }, [project.id])
  async function create() {
    const c = await api.post<Calibration>('calibrations/', { project: project.id, name: 'New calibration', kind: 'lc', nm: 254, rt: 0, unit: 'mg/mL', standards: [], unknowns: [] })
    navigate(`/calibrations/${c.id}`)
  }
  return (
    <div className="card" style={{ marginTop: '1rem' }}>
      <div className="section-head"><h3 className="rule-title">Calibrations</h3>{canWrite(project.my_role) && <button className="small" onClick={create}>＋ New calibration</button>}</div>
      {items === null ? <p className="muted small">Loading…</p> : items.length === 0 ? <p className="muted small" style={{ margin: 0 }}>None yet: standards of known concentration give a line, then the
        concentration of unknown samples is read from it.</p> : (
        <ul className="refs">{items.map(c => <li key={c.id}><Link to={`/calibrations/${c.id}`}><b>{c.name}</b></Link>
          <span className="muted small"> · {c.kind === 'lc' ? `HPLC ${c.nm} nm, ${c.rt} min` : `A(${c.nm} nm)`} · {c.standards.length} standards · {c.unknowns.length} unknowns</span></li>)}</ul>
      )}
    </div>
  )
}

export default function CalibrationPage() {
  const { id } = useParams()
  const dark = useDark()
  const fc = figColors(dark)
  const [cal, setCal] = useState<Calibration | null>(null)
  const [project, setProject] = useState<Project | null>(null)
  const [files, setFiles] = useState<Dataset[]>([])
  const [res, setRes] = useState<Result | null>(null)
  const [error, setError] = useState('')
  useTitle(cal && `Calibration · ${cal.name}`)
  useEffect(() => {
    api.get<Calibration>(`calibrations/${id}/`).then(async c => {
      setCal(c)
      setProject(await api.get<Project>(`projects/${c.project}/`))
      setFiles((await api.get<Dataset[]>(`datasets/?project=${c.project}`)).filter(d => d.status === 'parsed'))
    })
  }, [id])
  const refresh = () => api.get<Result>(`calibrations/${id}/result/`).then(setRes).catch(e => setError(e.message))
  useEffect(() => { if (cal) refresh() }, [cal?.id])                     // eslint-disable-line react-hooks/exhaustive-deps
  if (!cal || !project) return <div className="page muted">Loading…</div>
  const write = canWrite(project.my_role)
  async function save(patch: Partial<Calibration>) {
    setError('')
    try { setCal(await api.patch<Calibration>(`calibrations/${cal!.id}/`, patch)); await refresh() } catch (err) { setError((err as Error).message) }
  }
  const usable = files.filter(d => (cal.kind === 'lc' ? d.technique === 'lc' : d.technique !== 'lc'))
  const label = (d?: Dataset) => (d ? `${d.sample_code} · ${d.original_name}` : '?')
  const byId = new Map(files.map(d => [d.id, d]))
  const std = res?.rows.filter(r => r.role === 'standard') || []
  const unk = res?.rows.filter(r => r.role === 'unknown') || []
  const f = res?.fit
  const xs = std.filter(r => r.conc != null && r.value != null)
  const xmax = Math.max(...xs.map(r => r.conc!), ...unk.filter(u => u.conc != null).map(u => u.conc! / (u.dilution || 1)), 0) * 1.08 || 1

  return (
    <div className="page">
      <div className="crumbs"><Link to="/">Projects</Link> / <Link to={`/p/${project.id}`}>{project.code}</Link> / calibration</div>
      <div className="page-head">
        <input className="title-input" defaultValue={cal.name} readOnly={!write} onBlur={e => e.target.value.trim() && e.target.value !== cal.name && save({ name: e.target.value.trim() })} />
      </div>
      <div className="card calib-setup">
        <label>Measured as<select value={cal.kind} disabled={!write} onChange={e => save({ kind: e.target.value as 'lc' | 'uv', standards: [], unknowns: [] })}>
          <option value="lc">HPLC peak area (LC viewer's integration)</option><option value="uv">Absorbance (Xpectra)</option></select></label>
        <label>Wavelength (nm)<input type="number" defaultValue={cal.nm} readOnly={!write} onBlur={e => Number(e.target.value) !== cal.nm && save({ nm: Number(e.target.value) })} /></label>
        {cal.kind === 'lc' && <>
          <label>Peak at (min)<input type="number" step="0.01" defaultValue={cal.rt ?? ''} readOnly={!write} onBlur={e => Number(e.target.value) !== cal.rt && save({ rt: Number(e.target.value) })} /></label>
          <label>± (min)<input type="number" step="0.05" defaultValue={cal.rt_tol} readOnly={!write} onBlur={e => Number(e.target.value) !== cal.rt_tol && save({ rt_tol: Number(e.target.value) })} /></label>
        </>}
        <label>Unit<input defaultValue={cal.unit} readOnly={!write} onBlur={e => e.target.value !== cal.unit && save({ unit: e.target.value })} /></label>
        <label className="inline" style={{ alignSelf: 'end' }}><input type="checkbox" checked={cal.through_zero} disabled={!write} onChange={e => save({ through_zero: e.target.checked })} /> through zero</label>
      </div>
      {error && <p className="error">{error}</p>}

      <div className="calib-grid">
        <section className="card">
          <h3 className="rule-title">Standards</h3>
          <table className="list compact numbers"><thead><tr><th className="text">File</th><th>Conc. ({cal.unit})</th><th>{cal.kind === 'lc' ? 'Area' : 'Abs'}</th><th /></tr></thead>
            <tbody>{cal.standards.map((s, i) => { const r = std[i]; return (
              <tr key={i}><td className="text">{label(byId.get(s.dataset))}<div className="muted small">{r?.note}</div></td><td>{s.conc}</td>
                <td>{r?.value != null ? r.value.toPrecision(4) : '—'}</td>
                <td>{write && <button className="link small" onClick={() => save({ standards: cal.standards.filter((_x, j) => j !== i) })}>✕</button>}</td></tr>) })}</tbody></table>
          {write && <AddRow files={usable} label="Add a standard" valueLabel={`conc. (${cal.unit})`} onAdd={(dataset, v) => save({ standards: [...cal.standards, { dataset, conc: v }] })} />}
        </section>
        <section className="card">
          <h3 className="rule-title">Line</h3>
          {f ? <>
            <Chart height={260} data={[
              { x: xs.map(r => r.conc), y: xs.map(r => r.value), type: 'scatter', mode: 'markers', marker: { size: 8, color: '#1F6F78' }, name: 'standards' },
              { x: [0, xmax], y: [f.intercept, f.intercept + f.slope * xmax], type: 'scatter', mode: 'lines', line: { color: fc.ink, width: 1.2 }, name: 'fit' },
              { x: unk.filter(u => u.conc != null).map(u => u.conc! / (u.dilution || 1)), y: unk.filter(u => u.conc != null).map(u => u.value), type: 'scatter', mode: 'markers',
                marker: { size: 9, symbol: 'diamond', color: '#F06A2A' }, name: 'unknowns' },
            ]} layout={{ xaxis: { title: { text: `Concentration (${cal.unit})` } }, yaxis: { title: { text: cal.kind === 'lc' ? 'Peak area (mAU·s)' : `A(${cal.nm} nm)` } },
              margin: { l: 60, r: 14, t: 10, b: 44 }, hovermode: 'closest' }} grid />
            <p className="small" style={{ margin: '.3rem 0 0' }}>y = {f.slope.toPrecision(4)}·c {f.intercept >= 0 ? '+' : '−'} {Math.abs(f.intercept).toPrecision(3)} · R² = {f.r2?.toFixed(4)} · {f.n} standards ({f.range[0]}–{f.range[1]} {cal.unit})</p>
          </> : <p className="muted small">Two standards or more make the line.</p>}
        </section>
      </div>
      <section className="card" style={{ marginTop: '1rem' }}>
        <h3 className="rule-title">Unknowns</h3>
        <table className="list compact numbers"><thead><tr><th className="text">File</th><th className="text">Sample</th><th>Dilution</th><th>{cal.kind === 'lc' ? 'Area' : 'Abs'}</th><th>Conc. ({cal.unit})</th><th /></tr></thead>
          <tbody>{cal.unknowns.map((u, i) => { const r = unk[i]; return (
            <tr key={i}><td className="text">{label(byId.get(u.dataset))}<div className="muted small">{r?.note}</div></td>
              <td className="text">{r?.sample_id ? <Link className="code" to={`/s/${r.sample_id}`}>{r.sample}</Link> : ''}</td><td>× {u.dilution}</td>
              <td>{r?.value != null ? r.value.toPrecision(4) : '—'}</td><td><b>{r?.conc != null ? r.conc.toPrecision(3) : '—'}</b></td>
              <td>{write && <button className="link small" onClick={() => save({ unknowns: cal.unknowns.filter((_x, j) => j !== i) })}>✕</button>}</td></tr>) })}</tbody></table>
        {write && <AddRow files={usable} label="Add an unknown" valueLabel="dilution factor" initial={1} onAdd={(dataset, v) => save({ unknowns: [...cal.unknowns, { dataset, dilution: v || 1 }] })} />}
      </section>
    </div>
  )
}

function AddRow({ files, label, valueLabel, initial, onAdd }: { files: Dataset[]; label: string; valueLabel: string; initial?: number; onAdd: (dataset: number, v: number) => void }) {
  const [d, setD] = useState('')
  const [v, setV] = useState(initial != null ? String(initial) : '')
  const submit = (e: FormEvent) => { e.preventDefault(); if (d && v !== '') { onAdd(Number(d), Number(v.replace(',', '.'))); setD(''); setV(initial != null ? String(initial) : '') } }
  return (
    <form onSubmit={submit} className="row-form" style={{ marginBottom: 0 }}>
      <label className="grow">{label}<select value={d} onChange={e => setD(e.target.value)}><option value="">Choose a file…</option>
        {files.map(f => <option key={f.id} value={f.id}>{f.sample_code} · {f.original_name}</option>)}</select></label>
      <label>{valueLabel}<input value={v} onChange={e => setV(e.target.value)} style={{ width: 110 }} /></label>
      <button className="small" disabled={!d || v === ''}>Add</button>
    </form>
  )
}
