import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, dataHref } from '../api'
import Chart from './Chart'
import { figColors, useDark } from '../theme'

interface Match { dataset: number; name: string; sample: number | null; experiment: number | null; sample_code: string; sample_name: string; technique: string; score: number; lambda_max: number; x: number[]; y: number[] }
interface Result { spectrum: { x: number[]; y: number[]; lambda_max: number } | null; matches: Match[]; compared?: number; note?: string }

const norm = (y: number[]) => { const m = Math.max(...y.map(Math.abs)) || 1; return y.map(v => v / m) }
const COLORS = ['#F06A2A', '#1F7AE0', '#2E9E5B', '#9B59B6', '#C0392B']

/** The spectra in the lab's data most like this one (same shape, whatever the concentration): UV-vis files and the
 *  PDA spectra of HPLC main peaks, or fluorescence with fluorescence. Helps to recognise a known compound or impurity. */
export default function SimilarSpectra({ id }: { id: number }) {
  const [r, setR] = useState<Result | null>(null)
  const [error, setError] = useState('')
  const [shown, setShown] = useState<number[]>([])
  const ink = figColors(useDark()).ink
  useEffect(() => {
    api.get<Result>(`datasets/${id}/similar/`).then(x => { setR(x); setShown(x.matches.slice(0, 3).map(m => m.dataset)) }).catch(e => setError(e.message))
  }, [id])
  if (error) return <p className="error small">{error}</p>
  if (!r) return <p className="muted small">Comparing with the lab's spectra…</p>
  if (!r.spectrum) return <p className="muted small">{r.note}</p>
  const traces = [
    { x: r.spectrum.x, y: norm(r.spectrum.y), type: 'scatter', mode: 'lines', name: 'this file', line: { width: 2.4, color: ink } },
    ...r.matches.filter(m => shown.includes(m.dataset)).map((m, i) => ({ x: m.x, y: norm(m.y), type: 'scatter', mode: 'lines', name: `${m.sample_code} (${(m.score * 100).toFixed(1)} %)`,
      line: { width: 1.4, dash: 'dot', color: COLORS[i % COLORS.length] } })),
  ]
  return (
    <div className="similar card">
      <h3 className="rule-title">Similar spectra <span className="muted small">· compared with {r.compared} files of your projects; 100 % = the same shape</span></h3>
      {r.matches.length === 0 ? <p className="muted small">No spectrum in your projects is close to this one (above 80 %).</p> : <>
        <Chart height={240} grid data={traces as any} layout={{ margin: { l: 44, r: 10, t: 6, b: 36 }, xaxis: { title: { text: 'Wavelength (nm)' } },
          yaxis: { title: { text: 'normalised' } }, legend: { orientation: 'h', y: -0.25 } }} />
        <table className="list compact">
          <thead><tr><th /><th>Sample</th><th>File</th><th>λmax</th><th>Match</th></tr></thead>
          <tbody>{r.matches.map(m => (
            <tr key={m.dataset}>
              <td><input type="checkbox" aria-label="Show in the plot" checked={shown.includes(m.dataset)} onChange={e => setShown(s => (e.target.checked ? [...s, m.dataset] : s.filter(x => x !== m.dataset)))} /></td>
              <td><Link className="code" to={dataHref(m.dataset, m.sample, m.experiment)}>{m.sample_code}</Link> {m.sample_name}</td>
              <td className="small">{m.name}{m.technique === 'lc' && <span className="muted"> (PDA, main peak)</span>}</td>
              <td>{m.lambda_max.toFixed(0)} nm</td>
              <td><span className={`match ${m.score > 0.99 ? 'high' : m.score > 0.95 ? 'mid' : ''}`}>{(m.score * 100).toFixed(1)} %</span></td>
            </tr>))}</tbody>
        </table>
      </>}
    </div>
  )
}
