// Results of every project one sees, by column: "every IC50 below 10 µM", "E1/2 between 0.2 and 0.4 V", "λmax of the
// Bx compounds" — with the project, kind, entry and sample of each row, sorted by the value, exported as CSV.
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../api'
import { track } from '../telemetry'

interface Column { label: string; unit: string; kind: string; kinds: string[]; count: number }
interface Found { id: number; value: number | string; unit: string; others: Record<string, number | string>; note: string
  project: string; project_id: number; kind: string; kind_icon: string; entry: number | null; entry_code: string | null
  entry_title: string; sample: number | null; sample_code: string | null; dataset: number | null; at: string }

const show = (v: number | string) => (typeof v === 'number' ? String(Number(v.toPrecision(5))) : v)

export default function ResultsSearchPage() {
  const [params, setParams] = useSearchParams()
  const [columns, setColumns] = useState<Column[] | null>(null)
  const [col, setCol] = useState(params.get('column') || '')
  const [min, setMin] = useState(params.get('min') || '')
  const [max, setMax] = useState(params.get('max') || '')
  const [q, setQ] = useState(params.get('q') || '')
  const [found, setFound] = useState<Found[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => { api.get<Column[]>('results/columns/').then(cs => { setColumns(cs); if (!col && cs.length) setCol(`${cs[0].label}|${cs[0].unit}`) }) }, [])  // eslint-disable-line react-hooks/exhaustive-deps
  const chosen = columns?.find(c => `${c.label}|${c.unit}` === col)
  async function search() {
    if (!chosen) return
    setError('')
    const p = new URLSearchParams({ label: chosen.label, unit: chosen.unit })
    if (min) p.set('min', min); if (max) p.set('max', max); if (q) p.set('q', q)
    setParams({ column: col, ...(min ? { min } : {}), ...(max ? { max } : {}), ...(q ? { q } : {}) }, { replace: true })
    try { track('results search'); setFound(await api.get<Found[]>(`results/find/?${p}`)) } catch (e) { setError((e as Error).message) }
  }
  useEffect(() => { if (chosen && params.get('column')) search() }, [chosen?.label])  // eslint-disable-line react-hooks/exhaustive-deps
  function csv() {
    if (!found || !chosen) return
    const keys = [...new Set(found.flatMap(f => Object.keys(f.others)))]
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
    const lines = [[`${chosen.label}${chosen.unit ? ` (${chosen.unit})` : ''}`, ...keys, 'Project', 'Kind', 'Entry', 'Sample', 'Note'].map(esc).join(','),
      ...found.map(f => [f.value, ...keys.map(k => f.others[k]), f.project, f.kind, f.entry_code, f.sample_code, f.note].map(esc).join(','))]
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob(['﻿' + lines.join('\n')], { type: 'text/csv' }))
    a.download = `results-${chosen.label}.csv`; a.click()
  }
  const numeric = chosen?.kind !== 'text'
  return (
    <div className="page">
      <h1>Results across projects</h1>
      <p className="muted">Every results table of the projects you can see, searched by one column: names and units that match are the same column, whatever kind of experiment they come from.</p>
      {columns === null ? <p className="muted">Loading…</p> : columns.length === 0 ? <p className="muted">No results yet: they are added in the entries' Results tables.</p> : (
        <form className="row-form" onSubmit={e => { e.preventDefault(); search() }}>
          <label>Column <select value={col} onChange={e => { setCol(e.target.value); setFound(null) }}>
            {columns.map(c => <option key={`${c.label}|${c.unit}`} value={`${c.label}|${c.unit}`}>{c.label}{c.unit ? ` (${c.unit})` : ''} · {c.count} · {c.kinds.join(', ')}</option>)}</select></label>
          {numeric && <><label>from <input value={min} onChange={e => setMin(e.target.value)} placeholder="min" style={{ width: '6rem' }} inputMode="decimal" /></label>
            <label>to <input value={max} onChange={e => setMax(e.target.value)} placeholder="max" style={{ width: '6rem' }} inputMode="decimal" /></label></>}
          <label className="grow">containing <input value={q} onChange={e => setQ(e.target.value)} placeholder="a compound, cell line, sample …" /></label>
          <button className="primary" type="submit">Search</button>
        </form>
      )}
      {error && <p className="error">{error}</p>}
      {found && (
        <>
          <p className="small">{found.length} row{found.length === 1 ? '' : 's'}{found.length ? <> · <button className="link" onClick={csv}>⤓ Export as CSV</button></> : null}</p>
          {found.length > 0 && (
            <table className="list">
              <thead><tr><th>{chosen?.label}{chosen?.unit ? ` (${chosen.unit})` : ''}</th><th>Also in the row</th><th>Project</th><th>Kind</th><th>Entry</th><th>Sample</th></tr></thead>
              <tbody>{found.map(f => (
                <tr key={f.id}>
                  <td className="num"><b>{show(f.value)}</b></td>
                  <td className="small">{Object.entries(f.others).map(([k, v]) => `${k} ${show(v)}`).join(' · ')}{f.note ? <span className="muted"> · {f.note}</span> : null}</td>
                  <td><Link to={`/p/${f.project_id}`} className="code">{f.project}</Link></td>
                  <td>{f.kind_icon} {f.kind}</td>
                  <td>{f.entry ? <Link to={`/e/${f.entry}${f.dataset ? `?d=${f.dataset}` : ''}`} className="code" title={f.entry_title}>{f.entry_code}</Link> : '–'}</td>
                  <td>{f.sample ? <Link to={`/s/${f.sample}`} className="code">{f.sample_code}</Link> : '–'}</td>
                </tr>))}</tbody>
            </table>
          )}
        </>
      )}
    </div>
  )
}
