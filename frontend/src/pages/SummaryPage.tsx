import { useEffect, useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { api, formulaText, longDay, type Project, type ReactionRow } from '../api'
import { useTitle } from '../identity'
import { factsOf } from '../reactions'

const iso = (d: Date) => d.toISOString().slice(0, 10)

/** What the group did in a period (default: the last 7 days), person by person, ready for the group meeting: each
 *  entry with its aim, conditions, yield, purity and conclusion. Prints cleanly. */
export default function SummaryPage() {
  const { id } = useParams()
  const [params, setParams] = useSearchParams()
  const to = params.get('to') || iso(new Date())
  const from = params.get('from') || iso(new Date(Date.now() - 6 * 864e5))
  const [project, setProject] = useState<Project | null>(null)
  const [rows, setRows] = useState<ReactionRow[] | null>(null)
  useTitle(project && `Summary ${from} – ${to} · ${project.code}`)
  useEffect(() => { api.get<Project>(`projects/${id}/`).then(setProject) }, [id])
  useEffect(() => { setRows(null); api.get<ReactionRow[]>(`projects/${id}/reactions/?from=${from}&to=${to}`).then(setRows) }, [id, from, to])
  const people = useMemo(() => {
    const m = new Map<string, ReactionRow[]>()
    for (const r of rows || []) m.set(r.author.name, [...(m.get(r.author.name) || []), r])
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [rows])
  if (!project) return <div className="page muted">Loading…</div>

  return (
    <div className="page summary-page">
      <div className="crumbs no-print"><Link to="/">Projects</Link> / <Link to={`/p/${project.id}`}>{project.code}</Link> /</div>
      <div className="page-head">
        <h1>{project.code} {project.name}: summary</h1>
        <span className="no-print" style={{ display: 'flex', gap: '.4rem', alignItems: 'center', flexWrap: 'wrap' }}>
          <input type="date" value={from} onChange={e => setParams({ from: e.target.value, to })} /> –
          <input type="date" value={to} onChange={e => setParams({ from, to: e.target.value })} />
          <button onClick={() => window.print()}>🖶 Print</button>
        </span>
      </div>
      <p className="muted">{longDay(from)} – {longDay(to)} · {rows?.length ?? '…'} entr{rows?.length === 1 ? 'y' : 'ies'} started or changed</p>
      {rows && rows.length === 0 && <div className="empty">Nothing in this period.</div>}
      {people.map(([who, entries]) => (
        <section key={who} className="card summary-person">
          <h2 className="rule-title">{who} <span className="muted small">· {entries.length} entr{entries.length === 1 ? 'y' : 'ies'}</span></h2>
          {entries.map(r => {
            const f = factsOf(r)
            const c = r.conditions || {}
            const cond = [c.temperature, c.time, c.solvent, c.atmosphere].filter(Boolean).join(', ')
            return (
              <div key={r.id} className="summary-entry">
                <div><Link className="code" to={`/e/${r.id}`}>{r.code}</Link> <b>{r.title}</b>
                  <span className="muted small"> · {new Date(r.created_at).toLocaleDateString()} · {r.status}{r.locked ? ' · ✍ signed' : ''}</span></div>
                {r.aim && <div className="small"><span className="muted">Aim:</span> {r.aim}</div>}
                {(cond || f.yieldPct != null || f.purity != null) && (
                  <div className="small facts-line">
                    {f.product && <span>Product <b>{formulaText(f.product)}</b></span>}
                    {cond && <span>{cond}</span>}
                    {f.scale && <span>scale {f.scale}</span>}
                    {f.yieldPct != null && <span>yield <b>{f.yieldPct.toFixed(0)} %</b></span>}
                    {f.purity != null && <span>HPLC <b>{f.purity.toFixed(1)} %</b>{f.hplcRt != null && ` (${f.hplcRt.toFixed(2)} min)`}</span>}
                    {f.lambdaMax != null && <span>λmax {f.lambdaMax.toFixed(0)} nm</span>}
                  </div>
                )}
                {r.conclusion && <div className="small"><span className="muted">Conclusion:</span> {r.conclusion}</div>}
              </div>
            )
          })}
        </section>
      ))}
    </div>
  )
}
