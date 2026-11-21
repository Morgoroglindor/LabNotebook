import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, formulaText, type Project, type ReactionRow } from '../api'
import { factsOf, type Facts } from '../reactions'
import { OutcomeBadge } from './Outcome'

type Key = 'code' | 'product' | 'temperature' | 'time' | 'solvent' | 'scale' | 'yield' | 'purity' | 'author'

/** Every reaction of the project side by side: conditions, scale, yield, purity. Click a column to sort by it. */
export default function ReactionsTab({ project }: { project: Project }) {
  const [rows, setRows] = useState<(ReactionRow & { f: Facts })[] | null>(null)
  const [sort, setSort] = useState<{ key: Key; dir: 1 | -1 }>({ key: 'code', dir: -1 })
  const [q, setQ] = useState('')
  useEffect(() => {
    api.get<ReactionRow[]>(`projects/${project.id}/reactions/`).then(rs => setRows(rs.filter(r => (r.molecules || []).length).map(r => ({ ...r, f: factsOf(r) }))))
  }, [project.id])
  const val = (r: ReactionRow & { f: Facts }, k: Key): string | number => ({
    code: r.code, product: r.f.product, temperature: r.conditions?.temperature || '', time: r.conditions?.time || '',
    solvent: r.conditions?.solvent || '', scale: r.f.scale, yield: r.f.yieldPct ?? -1, purity: r.f.purity ?? -1, author: r.author.name,
  }[k])
  const shown = useMemo(() => (rows || []).filter(r => !q || JSON.stringify([r.title, r.f.product, r.conditions]).toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => { const x = val(a, sort.key), y = val(b, sort.key); return (x < y ? -1 : x > y ? 1 : 0) * sort.dir }), [rows, sort, q])   // eslint-disable-line react-hooks/exhaustive-deps
  const th = (k: Key, label: string, num = false) => (
    <th className={`sortable ${num ? '' : 'text'}`} onClick={() => setSort(s => ({ key: k, dir: s.key === k ? (-s.dir as 1 | -1) : (num ? -1 : 1) }))}>
      {label}{sort.key === k ? (sort.dir > 0 ? ' ▲' : ' ▼') : ''}</th>
  )
  return (
    <>
      <div className="filters">
        <input className="search" placeholder="Filter by title, product, solvent…" value={q} onChange={e => setQ(e.target.value)} />
        <Link className="button" to={`/p/${project.id}/summary`}>📋 Weekly summary</Link>
      </div>
      {rows === null ? <p className="muted">Loading…</p> : rows.length === 0 ? <div className="empty">No reactions yet: entries appear here once their drawing has a reaction arrow.</div> : (
        <table className="list compact numbers">
          <thead><tr>{th('code', 'Entry')}<th className="text">Title</th>{th('product', 'Product')}{th('temperature', 'T')}{th('time', 'Time')}
            {th('solvent', 'Solvent')}{th('scale', 'Scale')}{th('yield', 'Yield %', true)}{th('purity', 'HPLC area %', true)}{th('author', 'By')}</tr></thead>
          <tbody>{shown.map(r => (
            <tr key={r.id}>
              <td className="text"><Link className="code" to={`/e/${r.id}`}>{r.code}</Link>{r.locked && <span title="signed"> ✍</span>}</td>
              <td className="text"><Link to={`/e/${r.id}`}>{r.title}</Link> <OutcomeBadge c={r.conditions} small /></td>
              <td className="text">{formulaText(r.f.product)}</td>
              <td className="text">{r.conditions?.temperature}</td><td className="text">{r.conditions?.time}</td><td className="text">{r.conditions?.solvent}</td>
              <td className="text">{r.conditions?.scale || r.f.scale}</td>
              <td>{r.f.yieldPct != null ? r.f.yieldPct.toFixed(0) : ''}</td>
              <td>{r.f.purity != null ? r.f.purity.toFixed(1) : ''}</td>
              <td className="text muted">{r.author.name}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      <p className="muted small">Yields come from each entry's stoichiometry; HPLC area % from the main peak of the product's sample (or the entry's first HPLC run).
        Conditions are the fields under each entry's drawing.</p>
    </>
  )
}
