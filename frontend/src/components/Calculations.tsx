// Calculations from an entry's data files and its conditions, shown under its files when they apply:
//   - voltammograms: potentials converted to vs Fc/Fc⁺ (a ferrocene run of the entry, or its E1/2 typed) or vs SHE
//     (from the reference electrode), and a scan-rate series → ip against √v and the diffusion coefficient
//     (Randles–Ševčík, 25 °C: ip = 2.69×10⁵ n^{3/2} A D^{1/2} C v^{1/2});
//   - fluorescence: the relative quantum yield against a standard, Φ = Φref (F/Fref)(Aref/A)(n²/nref²), F the
//     integrated emission, A the absorbance at the excitation wavelength.
import { useEffect, useMemo, useState } from 'react'
import { api, type Dataset } from '../api'
import Chart from './Chart'

// E of the reference electrode vs SHE (V, 25 °C)
const REFERENCES: [string, string, number][] = [
  ['agcl3', 'Ag/AgCl (3 M KCl)', 0.210], ['agclsat', 'Ag/AgCl (sat. KCl)', 0.197], ['agcl1', 'Ag/AgCl (1 M KCl)', 0.235],
  ['sce', 'SCE (sat. calomel)', 0.241], ['hg2so4', 'Hg/Hg₂SO₄ (sat. K₂SO₄)', 0.640], ['she', 'SHE / NHE', 0],
]
const REFRACTIVE: Record<string, number> = { water: 1.333, MeOH: 1.329, EtOH: 1.361, MeCN: 1.344, DMSO: 1.479, DMF: 1.431,
  THF: 1.407, 'CH₂Cl₂': 1.424, 'CHCl₃': 1.446, toluene: 1.497, cyclohexane: 1.426, 'H₂SO₄ 0.1 M': 1.333 }
const STANDARDS: [string, number, string][] = [['Quinine sulfate (0.1 M H₂SO₄)', 0.546, 'H₂SO₄ 0.1 M'], ['Fluorescein (0.1 M NaOH)', 0.925, 'water'],
  ['Rhodamine 6G (EtOH)', 0.95, 'EtOH'], ['Rhodamine B (EtOH)', 0.70, 'EtOH'], ['Coumarin 153 (EtOH)', 0.544, 'EtOH']]

const refOf = (text = '') => {
  const t = text.toLowerCase()
  if (/sce|calomel/.test(t)) return 'sce'
  if (/sat/.test(t) && /agcl/.test(t)) return 'agclsat'
  if (/1 ?m/.test(t) && /agcl/.test(t)) return 'agcl1'
  if (/agcl|ag\/ag/.test(t)) return 'agcl3'
  if (/she|nhe/.test(t)) return 'she'
  if (/hg2so4|sulfate/.test(t)) return 'hg2so4'
  return 'agcl3'
}
/** The working electrode's area (cm²) from '3 mm', 'glassy carbon, 3 mm diameter', '0.0707 cm2'. */
export function areaOf(text = '') {
  const a = /([\d.,]+)\s*cm(?:2|²)/i.exec(text)
  if (a) return Number(a[1].replace(',', '.'))
  const d = /([\d.,]+)\s*mm/i.exec(text)
  if (d) { const r = Number(d[1].replace(',', '.')) / 20; return Math.PI * r * r }
  return null
}
const fit = (x: number[], y: number[]) => {
  const n = x.length, mx = x.reduce((a, b) => a + b, 0) / n, my = y.reduce((a, b) => a + b, 0) / n
  const sxx = x.reduce((s, v) => s + (v - mx) ** 2, 0), sxy = x.reduce((s, v, i) => s + (v - mx) * (y[i] - my), 0)
  const slope = sxy / sxx, icpt = my - slope * mx
  const ss = y.reduce((s, v) => s + (v - my) ** 2, 0), res = y.reduce((s, v, i) => s + (v - (slope * x[i] + icpt)) ** 2, 0)
  return { slope, icpt, r2: ss > 0 ? 1 - res / ss : 1 }
}
const num = (s: string) => Number(String(s).replace(',', '.'))
const fmt = (v: number | null | undefined, d = 3) => (v == null || !Number.isFinite(v) ? '–' : v.toFixed(d))

export default function Calculations({ datasets, conditions }: { datasets: Dataset[]; conditions: Record<string, string> }) {
  const cvs = datasets.filter(d => d.status === 'parsed' && d.summary.kind === 'cv')
  const fl = datasets.filter(d => d.status === 'parsed' && d.technique === 'fluorescence')
  const uv = datasets.filter(d => d.status === 'parsed' && d.technique === 'uv-vis')
  if (!cvs.length && fl.length < 2) return null
  return (
    <details className="card calculations" open>
      <summary><b>∑ Calculations</b> <span className="muted small">from this entry's files and conditions</span></summary>
      {cvs.length > 0 && <Potentials cvs={cvs} conditions={conditions} />}
      {cvs.filter(d => d.summary.scan_rate_mv_s && (d.summary.ipa_ua != null || d.summary.ipc_ua != null)).length >= 2 &&
        <ScanRates cvs={cvs} conditions={conditions} />}
      {fl.length >= 2 && <QuantumYield fl={fl} uv={uv} />}
    </details>
  )
}

function Potentials({ cvs, conditions }: { cvs: Dataset[]; conditions: Record<string, string> }) {
  const guess = cvs.find(d => /fc|ferroc/i.test(d.original_name))
  const [fcFile, setFcFile] = useState<string>(guess ? String(guess.id) : '')
  const [fcTyped, setFcTyped] = useState('')
  const [ref, setRef] = useState(refOf(conditions.reference))
  const fc = fcFile ? cvs.find(d => String(d.id) === fcFile)?.summary.e12 ?? null : fcTyped ? num(fcTyped) : null
  const vsShe = REFERENCES.find(r => r[0] === ref)![2]
  return (
    <div className="calc">
      <h4>Potentials</h4>
      <div className="calc-form">
        <label>Reference electrode <select value={ref} onChange={e => setRef(e.target.value)}>{REFERENCES.map(([k, l, v]) => <option key={k} value={k}>{l} ({v >= 0 ? '+' : ''}{v.toFixed(3)} V vs SHE)</option>)}</select></label>
        <label>Ferrocene E1/2 <select value={fcFile} onChange={e => setFcFile(e.target.value)}><option value="">typed:</option>
          {cvs.map(d => <option key={d.id} value={d.id}>{d.original_name} ({fmt(d.summary.e12)} V)</option>)}</select></label>
        {!fcFile && <label>&nbsp;<input value={fcTyped} onChange={e => setFcTyped(e.target.value)} placeholder="0.45 V" style={{ width: '6rem' }} /></label>}
      </div>
      <table className="list compact">
        <thead><tr><th>File</th><th>E1/2 measured (V)</th><th>vs Fc/Fc⁺ (V)</th><th>vs SHE (V)</th><th>ΔEp (mV)</th></tr></thead>
        <tbody>{cvs.map(d => { const e = d.summary.e12 as number | null; return (
          <tr key={d.id}><td>{d.original_name}</td><td className="num">{fmt(e)}</td><td className="num">{e != null && fc != null ? fmt(e - fc) : '–'}</td>
            <td className="num">{e != null ? fmt(e + vsShe) : '–'}</td><td className="num">{d.summary.delta_ep_mv != null ? Math.round(d.summary.delta_ep_mv) : '–'}</td></tr>) })}</tbody>
      </table>
    </div>
  )
}

function ScanRates({ cvs, conditions }: { cvs: Dataset[]; conditions: Record<string, string> }) {
  const runs = cvs.filter(d => d.summary.scan_rate_mv_s).sort((a, b) => a.summary.scan_rate_mv_s - b.summary.scan_rate_mv_s)
  const [n, setN] = useState('1')
  const [area, setArea] = useState(() => { const a = areaOf(conditions.working); return a ? a.toPrecision(3) : '0.0707' })
  const [conc, setConc] = useState('1')                       // mM
  const sq = runs.map(d => Math.sqrt(d.summary.scan_rate_mv_s / 1000))
  const lines = (['ipa_ua', 'ipc_ua'] as const).map(k => {
    const pts = runs.map((d, i) => [sq[i], d.summary[k]] as [number, number | null]).filter((p): p is [number, number] => p[1] != null)
    if (pts.length < 2) return null
    const f = fit(pts.map(p => p[0]), pts.map(p => p[1]))
    // slope in µA per (V/s)^½ → A; C in mol cm⁻³ (mM = 1e-6 mol cm⁻³)
    const k0 = 2.69e5 * Math.pow(num(n), 1.5) * num(area) * num(conc) * 1e-6
    const D = k0 > 0 ? Math.pow(Math.abs(f.slope) * 1e-6 / k0, 2) : NaN
    return { key: k, pts, ...f, D }
  })
  return (
    <div className="calc">
      <h4>Scan-rate series (Randles–Ševčík)</h4>
      <div className="calc-form">
        <label>electrons n <input value={n} onChange={e => setN(e.target.value)} style={{ width: '3rem' }} /></label>
        <label>electrode area (cm²) <input value={area} onChange={e => setArea(e.target.value)} style={{ width: '6rem' }} /></label>
        <label>concentration (mM) <input value={conc} onChange={e => setConc(e.target.value)} style={{ width: '5rem' }} /></label>
      </div>
      <Chart height={240} grid data={lines.filter(Boolean).flatMap((l, i) => [
        { x: l!.pts.map(p => p[0]), y: l!.pts.map(p => p[1]), type: 'scatter', mode: 'markers', name: l!.key === 'ipa_ua' ? 'ipa' : 'ipc', marker: { color: i ? '#1F7AE0' : '#F06A2A', size: 8 } },
        { x: [0, Math.max(...sq)], y: [l!.icpt, l!.icpt + l!.slope * Math.max(...sq)], type: 'scatter', mode: 'lines', showlegend: false, line: { color: i ? '#1F7AE0' : '#F06A2A', dash: 'dot' } }])}
        layout={{ margin: { l: 55, r: 10, t: 6, b: 45 }, xaxis: { title: { text: 'v^½ ((V s⁻¹)^½)' } }, yaxis: { title: { text: 'ip (µA)' } }, legend: { orientation: 'h', y: -0.3 } }} />
      <table className="list compact">
        <thead><tr><th /><th>slope (µA (V s⁻¹)^-½)</th><th>R²</th><th>D (cm² s⁻¹)</th></tr></thead>
        <tbody>{lines.filter(Boolean).map(l => (
          <tr key={l!.key}><td>{l!.key === 'ipa_ua' ? 'anodic' : 'cathodic'}</td><td className="num">{l!.slope.toPrecision(3)}</td>
            <td className="num">{l!.r2.toFixed(4)}</td><td className="num">{Number.isFinite(l!.D) ? l!.D.toExponential(2) : '–'}</td></tr>))}</tbody>
      </table>
      <p className="muted small">{runs.length} runs from {runs[0].summary.scan_rate_mv_s} to {runs[runs.length - 1].summary.scan_rate_mv_s} mV s⁻¹. A straight line through the origin means a diffusion-controlled process; currents as read (no baseline correction).</p>
    </div>
  )
}

interface Trace { x: (number | null)[]; y: (number | null)[] }
const integral = (t: Trace) => {
  let s = 0
  for (let i = 1; i < t.x.length; i++) {
    const x0 = t.x[i - 1], x1 = t.x[i], y0 = t.y[i - 1], y1 = t.y[i]
    if (x0 != null && x1 != null && y0 != null && y1 != null) s += Math.abs(x1 - x0) * (y0 + y1) / 2
  }
  return s
}
const at = (t: Trace, x: number) => {
  let best: number | null = null, dist = Infinity
  t.x.forEach((v, i) => { if (v != null && t.y[i] != null && Math.abs(v - x) < dist) { dist = Math.abs(v - x); best = t.y[i] } })
  return dist < 3 ? best : null
}

function QuantumYield({ fl, uv }: { fl: Dataset[]; uv: Dataset[] }) {
  const [sample, setSample] = useState(String(fl[0].id))
  const [ref, setRef] = useState(String(fl.find(d => /quinine|fluoresc|rhodamin|coumarin|std|ref/i.test(d.original_name))?.id ?? fl[1].id))
  const [std, setStd] = useState(0)
  const [phiRef, setPhiRef] = useState(String(STANDARDS[0][1]))
  const [solS, setSolS] = useState('water'), [solR, setSolR] = useState(STANDARDS[0][2])
  const [aS, setAS] = useState(''), [aR, setAR] = useState('')
  const [uvS, setUvS] = useState(''), [uvR, setUvR] = useState('')
  const [traces, setTraces] = useState<Record<number, Trace>>({})
  const need = useMemo(() => [sample, ref, uvS, uvR].filter(Boolean).map(Number), [sample, ref, uvS, uvR])
  useEffect(() => {
    need.filter(id => !traces[id]).forEach(id => api.get<Dataset>(`datasets/${id}/`).then(d => {
      const t = d.preview?.plots?.[0]?.traces?.[0]
      if (t) setTraces(x => ({ ...x, [id]: t }))
    }))
  }, [need.join()])                                         // eslint-disable-line react-hooks/exhaustive-deps
  const exNm = (id: string) => fl.find(d => String(d.id) === id)?.summary.traces?.[0]?.excitation_nm as number | undefined
  const absAt = (uvId: string, typed: string, ex?: number) => (uvId && ex && traces[Number(uvId)] ? at(traces[Number(uvId)], ex) : typed ? num(typed) : null)
  const A = absAt(uvS, aS, exNm(sample)), Ar = absAt(uvR, aR, exNm(ref))
  const F = traces[Number(sample)] ? integral(traces[Number(sample)]) : null, Fr = traces[Number(ref)] ? integral(traces[Number(ref)]) : null
  const nS = REFRACTIVE[solS] ?? 1.333, nR = REFRACTIVE[solR] ?? 1.333
  const phi = A && Ar && F && Fr ? num(phiRef) * (F / Fr) * (Ar / A) * (nS * nS) / (nR * nR) : null
  const pick = (v: string, set: (s: string) => void, list: Dataset[], none: string) => (
    <select value={v} onChange={e => set(e.target.value)}><option value="">{none}</option>{list.map(d => <option key={d.id} value={d.id}>{d.original_name}</option>)}</select>)
  return (
    <div className="calc">
      <h4>Relative quantum yield</h4>
      <div className="calc-form">
        <label>Sample emission {pick(sample, setSample, fl, '–')}</label>
        <label>Standard emission {pick(ref, setRef, fl, '–')}</label>
        <label>Standard <select value={std} onChange={e => { const k = Number(e.target.value); setStd(k); if (k >= 0) { setPhiRef(String(STANDARDS[k][1])); setSolR(STANDARDS[k][2]) } }}>
          {STANDARDS.map(([l], k) => <option key={k} value={k}>{l}</option>)}<option value={-1}>other</option></select></label>
        <label>Φ standard <input value={phiRef} onChange={e => setPhiRef(e.target.value)} style={{ width: '5rem' }} /></label>
        <label>sample solvent <select value={solS} onChange={e => setSolS(e.target.value)}>{Object.keys(REFRACTIVE).map(s => <option key={s}>{s}</option>)}</select></label>
        <label>standard solvent <select value={solR} onChange={e => setSolR(e.target.value)}>{Object.keys(REFRACTIVE).map(s => <option key={s}>{s}</option>)}</select></label>
        <label>A sample at λex {pick(uvS, setUvS, uv, 'typed:')}{!uvS && <input value={aS} onChange={e => setAS(e.target.value)} placeholder="0.050" style={{ width: '5rem' }} />}</label>
        <label>A standard at λex {pick(uvR, setUvR, uv, 'typed:')}{!uvR && <input value={aR} onChange={e => setAR(e.target.value)} placeholder="0.048" style={{ width: '5rem' }} />}</label>
      </div>
      <p>{phi != null ? <>Φ = <b>{phi.toFixed(3)}</b> <span className="muted small">(F/Fref {(F! / Fr!).toFixed(3)}, Aref/A {(Ar! / A!).toFixed(3)}, n²/nref² {((nS * nS) / (nR * nR)).toFixed(3)})</span></>
        : <span className="muted small">Choose both emissions and give both absorbances at the excitation wavelength{exNm(sample) ? ` (${exNm(sample)} nm)` : ''}.</span>}</p>
      {phi != null && (A! > 0.1 || Ar! > 0.1) && <p className="error small">An absorbance above 0.1 at λex: inner-filter effects make Φ unreliable; dilute.</p>}
    </div>
  )
}
