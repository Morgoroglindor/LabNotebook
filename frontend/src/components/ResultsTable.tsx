// A results table of an experiment type (an assay's IC50s, a measurement's λmax, a voltammogram's E1/2 …): its rows for
// one entry (on the entry's page) or for the whole project (on the type's tab of the project's Data), added and corrected
// in place, sortable, exported as CSV. Rows of a signed entry are locked with it.
import { Fragment, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, type ExperimentListItem, type ExperimentType, type ResultRow, type Sample } from '../api'

const cell = (v: number | string | undefined) => (v === undefined || v === '' ? '' : typeof v === 'number' ? String(Number(v.toPrecision(6))) : v)

export default function ResultsTable({ project, type, experiment, editable, compact = false, reload = 0 }: {
  project: number; type: ExperimentType; experiment?: { id: number; code: string; locked: boolean }; editable: boolean; compact?: boolean; reload?: number
}) {
  const [rows, setRows] = useState<ResultRow[] | null>(null)
  const [samples, setSamples] = useState<Sample[]>([])
  const [entries, setEntries] = useState<ExperimentListItem[]>([])
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [where, setWhere] = useState({ experiment: '', sample: '', note: '' })
  const [editing, setEditing] = useState<number | null>(null)
  const [edit, setEdit] = useState<Record<string, string>>({})
  const [sort, setSort] = useState<{ key: string; up: boolean } | null>(null)
  const [error, setError] = useState('')
  const load = () => api.get<ResultRow[]>(`results/?project=${project}&type=${type.id}${experiment ? `&experiment=${experiment.id}` : ''}`).then(setRows)
  useEffect(() => {
    load()
    api.get<Sample[]>(`samples/?project=${project}`).then(setSamples).catch(() => setSamples([]))
    if (!experiment) api.get<ExperimentListItem[]>(`experiments/?project=${project}`).then(es => setEntries(es.filter(e => e.type === type.id && !e.locked))).catch(() => setEntries([]))
  }, [project, type.id, experiment?.id, reload])            // eslint-disable-line react-hooks/exhaustive-deps

  const canAdd = editable && !(experiment && experiment.locked)
  const mySamples = experiment ? samples.filter(s => s.experiment === experiment.id) : samples
  const shown = useMemo(() => {
    if (!rows || !sort) return rows || []
    const val = (r: ResultRow) => sort.key === '_entry' ? r.experiment_code || '' : sort.key === '_sample' ? r.sample_code || '' : r.values[sort.key] ?? ''
    return [...rows].sort((a, b) => { const x = val(a), y = val(b); const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true }); return sort.up ? c : -c })
  }, [rows, sort])

  async function add() {
    setError('')
    try {
      await api.post('results/', { project, type: type.id, experiment: experiment ? experiment.id : where.experiment ? Number(where.experiment) : null,
        sample: where.sample ? Number(where.sample) : null, values: draft, note: where.note })
      setDraft({}); setWhere({ experiment: where.experiment, sample: '', note: '' }); load()
    } catch (e) { setError((e as Error).message) }
  }
  async function save(r: ResultRow) {
    setError('')
    try { await api.patch(`results/${r.id}/`, { values: edit, note: edit._note ?? r.note }); setEditing(null); load() }
    catch (e) { setError((e as Error).message) }
  }
  async function remove(r: ResultRow) {
    if (!confirm('Remove this row? (The audit trail keeps what it said.)')) return
    try { await api.del(`results/${r.id}/`); load() } catch (e) { setError((e as Error).message) }
  }
  const head = (key: string, label: string) => (
    <th key={key} className="sortable" onClick={() => setSort(s => ({ key, up: s?.key === key ? !s.up : true }))}>
      {label}{sort?.key === key ? (sort.up ? ' ▲' : ' ▼') : ''}</th>)
  const unit = (c: { unit: string }) => (c.unit ? ` (${c.unit})` : '')
  if (!type.columns.length) return <p className="muted small">This type has no results columns{editable ? ': add some with “Edit this type”.' : '.'}</p>

  return (
    <div className="results-table">
      {rows === null ? <p className="muted small">Loading…</p> : (
        <table className={`list ${compact ? 'compact' : ''}`}>
          <thead><tr>
            {!experiment && head('_entry', 'Entry')}{head('_sample', 'Sample')}
            {type.columns.map(c => head(c.key, c.label + unit(c)))}<th>Note</th>{canAdd && <th />}
          </tr></thead>
          <tbody>
            {shown.map(r => (
              <Fragment key={r.id}>{editing === r.id ? (
                <tr className="editing">
                  {!experiment && <td>{r.experiment_code}</td>}<td>{r.sample_code}</td>
                  {type.columns.map(c => <td key={c.key}><input value={edit[c.key] ?? ''} inputMode={c.kind === 'number' ? 'decimal' : undefined}
                    onChange={e => setEdit({ ...edit, [c.key]: e.target.value })} aria-label={c.label} /></td>)}
                  <td><input value={edit._note ?? r.note} onChange={e => setEdit({ ...edit, _note: e.target.value })} aria-label="Note" /></td>
                  <td className="row-actions"><button className="small primary" onClick={() => save(r)}>Save</button><button className="small ghost" onClick={() => setEditing(null)}>Cancel</button></td>
                </tr>
              ) : (
                <tr>
                  {!experiment && <td>{r.experiment ? <Link className="code" to={`/e/${r.experiment}`}>{r.experiment_code}</Link> : '–'}</td>}
                  <td>{r.sample ? <Link className="code" to={`/s/${r.sample}`}>{r.sample_code}</Link> : '–'}</td>
                  {type.columns.map(c => <td key={c.key} className={c.kind === 'number' ? 'num' : ''}>{cell(r.values[c.key])}</td>)}
                  <td className="muted small">{r.note}</td>
                  {canAdd && <td className="row-actions">{r.locked ? <span className="muted small" title="Its entry is signed">🔒</span> : <>
                    <button className="small ghost" onClick={() => { setEditing(r.id); setEdit(Object.fromEntries(Object.entries(r.values).map(([k, v]) => [k, String(v)]))) }}>Edit</button>
                    <button className="small ghost" onClick={() => remove(r)}>✕</button></>}</td>}
                </tr>
              )}</Fragment>
            ))}
            {canAdd && (
              <tr className="add-row">
                {!experiment && <td><select value={where.experiment} onChange={e => setWhere({ ...where, experiment: e.target.value })} aria-label="Entry">
                  <option value="">–</option>{entries.map(e => <option key={e.id} value={e.id}>{e.code}</option>)}</select></td>}
                <td><select value={where.sample} onChange={e => setWhere({ ...where, sample: e.target.value })} aria-label="Sample">
                  <option value="">–</option>{mySamples.map(s => <option key={s.id} value={s.id}>{s.code} {s.name}</option>)}</select></td>
                {type.columns.map(c => <td key={c.key}><input value={draft[c.key] ?? ''} placeholder={c.label} inputMode={c.kind === 'number' ? 'decimal' : undefined}
                  onChange={e => setDraft({ ...draft, [c.key]: e.target.value })} aria-label={`New ${c.label}`} onKeyDown={e => { if (e.key === 'Enter') add() }} /></td>)}
                <td><input value={where.note} placeholder="note" onChange={e => setWhere({ ...where, note: e.target.value })} aria-label="New note" /></td>
                <td><button className="small primary" onClick={add} disabled={!Object.values(draft).some(v => v.trim())}>＋ Add</button></td>
              </tr>
            )}
          </tbody>
        </table>
      )}
      {rows && rows.length === 0 && !canAdd && <p className="muted small">No results yet.</p>}
      {error && <p className="error small">{error}</p>}
      {!experiment && rows && rows.length > 0 && <a className="button small ghost" href={`/api/results/export/?project=${project}&type=${type.id}`}>⤓ Export as CSV</a>}
    </div>
  )
}
