import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { api, formulaText, type Dataset, type Experiment, type ExperimentListItem } from '../api'
import { greenMetrics } from '../components/GreenMetrics'
import { OUTCOMES } from '../components/Outcome'
import { useTitle } from '../identity'
import { asMolecule } from '../reactions'
import { compute, type Grid } from '../stoich'
import { journal } from '../procedure'

const CONDITIONS: [string, string][] = [['temperature', 'Temperature'], ['time', 'Time'], ['solvent', 'Solvent'], ['atmosphere', 'Atmosphere'],
  ['scale', 'Scale'], ['notes', 'Other']]

interface Side { e: Experiment; data: Dataset[] }

function facts(e: Experiment) {
  const mols = (e.molecules || []).map(asMolecule)
  const t = compute(mols.filter(m => m.role === 'reactant'), mols.filter(m => m.role === 'product'), (e.stoich || {}) as Grid)
  const amounts = new Map<string, string>()
  for (const c of t.reactants) {
    const name = e.samples.find(s => s.inchikey === c.mol.inchikey)?.name || c.mol.formula
    const eq = c.cells.equiv?.value
    amounts.set(name, [journal('mass', c.cells.mass?.value), journal('moles', c.cells.moles?.value), typeof eq === 'number' ? `${eq.toFixed(eq >= 10 ? 0 : 1)} equiv` : ''].filter(Boolean).join(', '))
  }
  const p = t.products[0]
  return { amounts, yieldPct: p?.cells.yield?.value as number | undefined, product: p ? (e.samples.find(s => s.inchikey === p.mol.inchikey)?.name || p.mol.formula) : '',
    green: greenMetrics(mols, (e.stoich || {}) as Grid) }
}

/** Two entries side by side (a reaction and its repeat, two conditions): what differs in conditions, amounts, yield,
 *  outcome and results is highlighted; their data files open together in one overlay. */
export default function CompareEntriesPage() {
  const [params, setParams] = useSearchParams()
  const a = params.get('a'), b = params.get('b')
  const [sides, setSides] = useState<(Side | null)[]>([null, null])
  const [choices, setChoices] = useState<ExperimentListItem[]>([])
  const navigate = useNavigate()
  useTitle('Compare entries')
  useEffect(() => {
    Promise.all([a, b].map(async id => {
      if (!id) return null
      const e = await api.get<Experiment>(`experiments/${id}/`)
      return { e, data: await api.get<Dataset[]>(`datasets/?experiment=${id}`) }
    })).then(s => {
      setSides(s)
      if (s[0]) api.get<ExperimentListItem[]>(`experiments/?project=${s[0].e.project}`).then(setChoices)
    })
  }, [a, b])
  const f = useMemo(() => sides.map(s => (s ? facts(s.e) : null)), [sides])
  const [A, B] = sides
  if (!A) return <div className="page muted">Loading…</div>
  const cell = (x: string, y: string) => <><td>{x || <span className="muted">—</span>}</td><td className={B && x !== y ? 'differs' : ''}>{B ? (y || <span className="muted">—</span>) : ''}</td></>
  const cond = (s: Side | null, k: string) => (s?.e.conditions as Record<string, string> | undefined)?.[k] || ''
  const outcome = (s: Side | null) => { const c = s?.e.conditions; return c?.outcome ? `${OUTCOMES[c.outcome as 'worked'].label}${c.outcome_reason ? ` (${c.outcome_reason})` : ''}` : '' }
  const result = (s: Side | null) => (s?.data || []).filter(d => d.status === 'parsed').map(d => d.summary.main_peak ? `HPLC ${d.summary.main_peak.rt.toFixed(2)} min, ${d.summary.main_peak.area_pct.toFixed(1)} %`
    : d.summary.traces?.[0]?.lambda_max ? `λmax ${d.summary.traces[0].lambda_max.toFixed(0)} nm` : '').filter(Boolean).join('; ')
  const reagents = [...new Set([...(f[0]?.amounts.keys() || []), ...(f[1]?.amounts.keys() || [])])]
  const allData = [...(A.data || []), ...(B?.data || [])].filter(d => d.status === 'parsed').map(d => d.id)
  const pct = (v: number | null | undefined, d = 0) => (v == null ? '' : `${v.toFixed(d)}`)
  return (
    <div className="page wide">
      <div className="page-head"><h1>Compare entries</h1>
        <select value={b || ''} onChange={e => setParams({ a: a!, ...(e.target.value ? { b: e.target.value } : {}) })} aria-label="Entry to compare with">
          <option value="">compare {A.e.code} with…</option>
          {choices.filter(c => String(c.id) !== a).map(c => <option key={c.id} value={c.id}>{c.code} · {c.title}</option>)}</select>
        {allData.length > 1 && <button className="small" onClick={() => navigate(`/compare?ids=${allData.join(',')}`)}>Overlay their data ({allData.length} files)</button>}
      </div>
      <table className="list compare-entries">
        <thead><tr><th /><th><Link className="code" to={`/e/${A.e.id}`}>{A.e.code}</Link> {A.e.title}</th>
          <th>{B && <><Link className="code" to={`/e/${B.e.id}`}>{B.e.code}</Link> {B.e.title}</>}</th></tr></thead>
        <tbody>
          <tr><th>Who, when</th>{cell(`${A.e.created_by.name}, ${new Date(A.e.created_at).toLocaleDateString()}`, B ? `${B.e.created_by.name}, ${new Date(B.e.created_at).toLocaleDateString()}` : '')}</tr>
          <tr><th>Outcome</th>{cell(outcome(A), outcome(B))}</tr>
          {CONDITIONS.map(([k, label]) => <tr key={k}><th>{label}</th>{cell(cond(A, k), cond(B, k))}</tr>)}
          {reagents.map(r => <tr key={r}><th>{formulaText(r)}</th>{cell(f[0]?.amounts.get(r) || '', f[1]?.amounts.get(r) || '')}</tr>)}
          <tr><th>Product</th>{cell(f[0]?.product || '', f[1]?.product || '')}</tr>
          <tr className="key-row"><th>Yield</th>{cell(f[0]?.yieldPct != null ? `${pct(f[0]?.yieldPct)} %` : '', f[1]?.yieldPct != null ? `${pct(f[1]?.yieldPct)} %` : '')}</tr>
          <tr><th>Atom economy · E-factor</th>{cell(f[0]?.green ? `${pct(f[0].green.atomEconomy)} % · ${pct(f[0].green.eFactor, 1)}` : '', f[1]?.green ? `${pct(f[1].green.atomEconomy)} % · ${pct(f[1].green.eFactor, 1)}` : '')}</tr>
          <tr className="key-row"><th>Results</th>{cell(result(A), result(B))}</tr>
        </tbody>
      </table>
      {!B && <p className="muted small">Choose the entry to compare with above (its repeat, or another run).</p>}
      <p className="muted small">Highlighted: what differs. Amounts and yields come from each entry's stoichiometry, results from its samples' data files.</p>
    </div>
  )
}
