import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import type { Conditions, Dataset } from '../api'
import { dataHref } from '../api'
import Chart from './Chart'
import { track } from '../telemetry'

// Reaction monitoring: several HPLC runs of one reaction at different times. Peaks are matched across the runs by
// retention time; each one's share of the area is plotted against the time of its run, so starting material falling
// and product rising show as curves, and the notebook says when the composition stopped changing. The times and the
// peak names are kept with the entry (its conditions, so versioned like any edit).

export interface MonitoringData { times?: Record<string, number>; names?: Record<string, string> }
const COLORS = ['#F06A2A', '#1F7AE0', '#2E9E5B', '#9B59B6', '#C0392B', '#00838F']
const TOL = 0.15                                              // min: the same peak in two runs

interface Group { key: string; rt: number; values: (number | null)[] }

export function groupPeaks(runs: Dataset[]): Group[] {
  const groups: { rts: number[]; byRun: Map<number, number> }[] = []
  runs.forEach((d, i) => {
    for (const p of d.summary.peaks || []) {
      const g = groups.find(x => Math.abs(x.rts.reduce((a, b) => a + b, 0) / x.rts.length - p.rt) <= TOL && !x.byRun.has(i))
      if (g) { g.rts.push(p.rt); g.byRun.set(i, (g.byRun.get(i) || 0) + p.area_pct) } else groups.push({ rts: [p.rt], byRun: new Map([[i, p.area_pct]]) })
    }
  })
  return groups.map(g => {
    const rt = g.rts.reduce((a, b) => a + b, 0) / g.rts.length
    return { key: rt.toFixed(2), rt, values: runs.map((_, i) => g.byRun.get(i) ?? 0) }
  }).sort((a, b) => Math.max(...b.values.map(v => v ?? 0)) - Math.max(...a.values.map(v => v ?? 0)))
}

export default function Monitoring({ datasets, conditions, editable, onChange }: { datasets: Dataset[]; conditions: Conditions & { monitoring?: MonitoringData }
  editable: boolean; onChange: (c: Conditions) => void }) {
  const lc = useMemo(() => datasets.filter(d => d.technique === 'lc' && d.status === 'parsed' && (d.summary.peaks || []).length)
    .sort((a, b) => a.uploaded_at.localeCompare(b.uploaded_at)), [datasets])
  const m: MonitoringData = conditions.monitoring || {}
  const first = lc.length ? new Date(lc[0].uploaded_at).getTime() : 0
  const timeOf = (d: Dataset) => m.times?.[d.id] ?? Math.round((new Date(d.uploaded_at).getTime() - first) / 60000)
  const runs = [...lc].sort((a, b) => timeOf(a) - timeOf(b))
  const groups = useMemo(() => groupPeaks(runs).slice(0, 6), [runs.map(r => r.id).join()])   // eslint-disable-line react-hooks/exhaustive-deps
  const [open, setOpen] = useState(false)
  if (lc.length < 2) return null
  const save = (next: MonitoringData) => { track('monitoring'); onChange({ ...conditions, monitoring: next } as Conditions) }
  const name = (g: Group) => m.names?.[g.key] || `tR ${g.key} min`
  const x = runs.map(timeOf)
  // stopped: no peak's share moved by more than 2 % (absolute) between the last two runs
  const last = groups.map(g => Math.abs((g.values.at(-1) ?? 0) - (g.values.at(-2) ?? 0)))
  const stopped = runs.length >= 3 && Math.max(...last) < 2
  const rising = groups.filter(g => (g.values.at(-1) ?? 0) > (g.values[0] ?? 0) + 5)
  return (
    <section className="sheet-section">
      <div className="section-head"><h2 className="rule-title">Reaction monitoring</h2>
        <span className="muted small">{runs.length} HPLC runs of this entry's samples, by time</span></div>
      <Chart height={260} grid data={groups.map((g, i) => ({ x, y: g.values, type: 'scatter', mode: 'lines+markers', name: name(g),
        line: { color: COLORS[i % COLORS.length], width: 2 }, marker: { size: 7 } }))}
        layout={{ margin: { l: 50, r: 10, t: 6, b: 40 }, xaxis: { title: { text: 'time (min)' } }, yaxis: { title: { text: 'area %' }, rangemode: 'tozero' }, legend: { orientation: 'h', y: -0.25 } }} />
      <p className={stopped ? 'ok small' : 'muted small'}>{stopped
        ? `✓ The composition stopped changing: no peak moved by more than 2 % between the last two runs (${x.at(-2)} and ${x.at(-1)} min).`
        : rising.length ? `Still changing: ${rising.map(name).join(', ')} rising.` : 'Add runs over time to follow the reaction.'}</p>
      <button className="link small" onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Times and peak names'}</button>
      {open && <div className="monitoring-edit">
        <table className="list compact"><thead><tr><th>Run</th><th>Time (min)</th></tr></thead><tbody>{runs.map(d => (
          <tr key={d.id}><td><Link to={dataHref(d.id, d.sample, d.experiment)}>{d.label} · {d.original_name}</Link></td>
            <td><input type="number" defaultValue={timeOf(d)} disabled={!editable} style={{ width: '6rem' }}
              onBlur={e => { const v = Number(e.target.value); if (Number.isFinite(v) && v !== timeOf(d)) save({ ...m, times: { ...m.times, [d.id]: v } }) }} /></td></tr>))}
        </tbody></table>
        <table className="list compact"><thead><tr><th>Peak</th><th>Name</th></tr></thead><tbody>{groups.map(g => (
          <tr key={g.key}><td className="mono small">{g.key} min</td>
            <td><input defaultValue={m.names?.[g.key] || ''} placeholder="starting material, product, impurity…" disabled={!editable}
              onBlur={e => { const v = e.target.value.trim(); if (v !== (m.names?.[g.key] || '')) save({ ...m, names: { ...m.names, [g.key]: v } }) }} /></td></tr>))}
        </tbody></table>
        <p className="muted small">Times start from the first run's upload; correct them to the sampling times. Peaks within {TOL} min are taken as the same compound.</p>
      </div>}
    </section>
  )
}
