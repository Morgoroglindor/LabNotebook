import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, type ExperimentListItem, type Project, type ReactionRow, type Sample } from '../api'
import { factsOf } from '../reactions'
import Chart from './Chart'

const DAY = 86400000
const weekStart = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x }
const ago = (iso: string) => { const d = Math.floor((Date.now() - new Date(iso).getTime()) / DAY); return d === 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days` }

/** The project at a glance: how much is going on, what is still open, and how the reactions turned out over time. */
export default function DashboardTab({ project }: { project: Project }) {
  const [entries, setEntries] = useState<ExperimentListItem[] | null>(null)
  const [samples, setSamples] = useState<Sample[]>([])
  const [reactions, setReactions] = useState<ReactionRow[]>([])
  useEffect(() => {
    api.get<ExperimentListItem[]>(`experiments/?project=${project.id}`).then(setEntries)
    api.get<Sample[]>(`samples/?project=${project.id}`).then(setSamples)
    api.get<ReactionRow[]>(`projects/${project.id}/reactions/`).then(setReactions)
  }, [project.id])

  const weeks = useMemo(() => {
    const now = weekStart(new Date())
    const keys = Array.from({ length: 16 }, (_, i) => new Date(now.getTime() - (15 - i) * 7 * DAY))
    const people = [...new Set((entries || []).map(e => e.created_by.name))]
    return { keys, people, counts: people.map(p => keys.map(k => (entries || []).filter(e => e.created_by.name === p && weekStart(new Date(e.created_at)).getTime() === k.getTime()).length)) }
  }, [entries])
  const yields = useMemo(() => reactions.map(r => ({ r, f: factsOf(r) })).filter(x => x.f.yieldPct != null), [reactions])

  if (entries === null) return <p className="muted">Loading…</p>
  const open = entries.filter(e => e.status !== 'done').sort((a, b) => a.updated_at.localeCompare(b.updated_at))
  const unsigned = entries.filter(e => e.status === 'done' && !e.signed_at)
  const noData = samples.filter(s => !s.dataset_count)
  const month = Date.now() - 30 * DAY
  const active = new Set(entries.filter(e => new Date(e.updated_at).getTime() > month).map(e => e.created_by.name))
  const avgYield = yields.length ? yields.reduce((s, x) => s + x.f.yieldPct!, 0) / yields.length : null

  return (
    <div className="dashboard">
      <div className="grid stats4">
        <div className="card stat"><div className="muted small">Entries</div><div className="big-num">{entries.length}</div>
          <div className="muted small">{open.length} open · {entries.filter(e => e.signed_at).length} signed</div></div>
        <div className="card stat"><div className="muted small">Samples</div><div className="big-num">{samples.length}</div>
          <div className="muted small">{noData.length} without data</div></div>
        <div className="card stat"><div className="muted small">Average yield</div><div className="big-num">{avgYield == null ? '–' : `${avgYield.toFixed(0)} %`}</div>
          <div className="muted small">over {yields.length} reaction{yields.length === 1 ? '' : 's'}</div></div>
        <div className="card stat"><div className="muted small">People active</div><div className="big-num">{active.size}</div>
          <div className="muted small">in the last 30 days</div></div>
      </div>

      <div className="calib-grid">
        <section className="card">
          <h2 className="rule-title">Entries per week</h2>
          <Chart height={260} grid data={weeks.people.map(p => ({ type: 'bar', name: p, x: weeks.keys.map(k => k.toISOString().slice(0, 10)), y: weeks.counts[weeks.people.indexOf(p)] }))}
            layout={{ barmode: 'stack', showlegend: weeks.people.length > 1, legend: { orientation: 'h', y: -0.25 }, xaxis: { type: 'date', tickformat: '%d %b' }, yaxis: { title: { text: 'entries' }, dtick: 1 } }} />
        </section>
        <section className="card">
          <h2 className="rule-title">Yields over time</h2>
          {yields.length ? (
            <Chart height={260} grid data={[{ type: 'scatter', mode: 'markers', x: yields.map(x => x.r.created_at), y: yields.map(x => x.f.yieldPct),
              text: yields.map(x => `${x.r.code} ${x.f.product}<br>${x.f.scale}${x.f.purity != null ? ` · HPLC ${x.f.purity.toFixed(1)} %` : ''}`),
              hovertemplate: '%{text}<br>yield %{y:.0f} %<extra></extra>', marker: { size: 9, color: '#F06A2A' } }]}
              layout={{ xaxis: { type: 'date', tickformat: '%d %b' }, yaxis: { title: { text: 'yield (%)' }, rangemode: 'tozero' } }} />
          ) : <div className="empty small">No yields yet: they come from the stoichiometry (product mass measured).</div>}
        </section>
      </div>

      <div className="calib-grid">
        <section className="card">
          <h2 className="rule-title">Still open</h2>
          {open.length === 0 ? <p className="muted small">Nothing open.</p> : (
            <table className="list compact"><tbody>{open.slice(0, 12).map(e => (
              <tr key={e.id}><td><Link to={`/e/${e.id}`} className="code">{e.code}</Link></td><td className="text">{e.title}</td>
                <td className="muted small">{e.created_by.name}</td><td className="muted small" title="since the last change">{ago(e.updated_at)}</td></tr>
            ))}</tbody></table>
          )}
          {unsigned.length > 0 && <p className="muted small" style={{ marginTop: '.5rem' }}>Done but not signed: {unsigned.map(e => <Link key={e.id} to={`/e/${e.id}`} className="code" style={{ marginRight: '.4rem' }}>{e.code}</Link>)}</p>}
        </section>
        <section className="card">
          <h2 className="rule-title">Samples without data</h2>
          {noData.length === 0 ? <p className="muted small">Every sample has an instrument file.</p> : (
            <table className="list compact"><tbody>{noData.slice(0, 12).map(s => (
              <tr key={s.id}><td><Link to={`/s/${s.id}`} className="code">{s.code}</Link></td><td className="text">{s.name}</td><td className="muted small">{ago(s.created_at)}</td></tr>
            ))}</tbody></table>
          )}
        </section>
      </div>
    </div>
  )
}
