import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, canWrite, type ExperimentListItem, type Project, type ReactionRow, type User } from '../api'
import { factsOf } from '../reactions'
import { track } from '../telemetry'

interface Axis { factor: string; levels: string[] }
interface Screen { id: number; project: number; name: string; rows: Axis; cols: Axis; metric: 'yield' | 'purity'; base: number | null
  entries: { experiment: number; row: string; col: string }[]; notes: string; created_by: User; updated_at: string }

const CONDITION_FACTORS = ['temperature', 'time', 'solvent', 'atmosphere', 'scale']
const levelsText = (a: Axis) => a.levels.join(', ')
const parseLevels = (s: string) => s.split(/[,;\n]/).map(x => x.trim()).filter(Boolean)
const same = (a: string, b: string) => a.trim().toLowerCase().replace(/\s+/g, ' ') === b.trim().toLowerCase().replace(/\s+/g, ' ')

/** Heat colour of a result 0…100 %: pale to the accent orange. */
function heat(v: number | null) {
  if (v == null) return undefined
  const t = Math.max(0, Math.min(1, v / 100))
  return { background: `color-mix(in srgb, #F06A2A ${Math.round(12 + t * 70)}%, var(--card))`, color: t > 0.6 ? '#fff' : undefined }
}

/** Screening tables: entries laid out by two factors (catalyst × solvent, temperature × time) with the yield or HPLC
 *  purity in each cell, from the entries themselves. Empty cells are the runs still to do: "Run" makes the entry. */
export default function ScreeningTab({ project }: { project: Project }) {
  const [screens, setScreens] = useState<Screen[] | null>(null)
  const [open, setOpen] = useState<number | null>(null)
  const [making, setMaking] = useState(false)
  const [entries, setEntries] = useState<ExperimentListItem[]>([])
  const [reactions, setReactions] = useState<ReactionRow[]>([])
  const write = canWrite(project.my_role)
  const load = () => api.get<Screen[]>(`screens/?project=${project.id}`).then(s => { setScreens(s); if (open === null && s.length) setOpen(s[0].id) })
  const loadEntries = () => {
    api.get<ExperimentListItem[]>(`experiments/?project=${project.id}`).then(setEntries)
    api.get<ReactionRow[]>(`projects/${project.id}/reactions/`).then(setReactions)
  }
  useEffect(() => { load(); loadEntries() }, [project.id])                                         // eslint-disable-line react-hooks/exhaustive-deps
  const screen = screens?.find(s => s.id === open) || null
  return (
    <div className="screening">
      <div className="row-actions">
        {(screens || []).map(s => <button key={s.id} className={`small ${s.id === open ? 'primary' : 'ghost'}`} onClick={() => { setOpen(s.id); setMaking(false) }}>{s.name}</button>)}
        {write && <button className="small" onClick={() => setMaking(true)}>+ New screening table</button>}
      </div>
      {screens?.length === 0 && !making && <div className="empty small">No screening tables yet. Make one to lay out an optimisation: two factors (for example catalyst × solvent),
        the levels of each, and the entry the runs repeat. Each cell shows the yield or purity of its run, coloured from low to high.</div>}
      {making && <ScreenForm project={project} entries={entries} onDone={s => { setMaking(false); if (s) { setOpen(s.id); load() } }} />}
      {screen && !making && <ScreenGrid key={screen.id} screen={screen} write={write} entries={entries} reactions={reactions} onChange={s => { setScreens(l => l && l.map(x => (x.id === s.id ? s : x))); loadEntries() }}
        onDeleted={() => { setOpen(null); load() }} />}
    </div>
  )
}

function ScreenForm({ project, entries, onDone, screen }: { project: Project; entries: ExperimentListItem[]; onDone: (s: Screen | null) => void; screen?: Screen }) {
  const [name, setName] = useState(screen?.name || '')
  const [rf, setRf] = useState(screen?.rows.factor || 'catalyst')
  const [rl, setRl] = useState(screen ? levelsText(screen.rows) : '')
  const [cf, setCf] = useState(screen?.cols.factor || 'solvent')
  const [cl, setCl] = useState(screen ? levelsText(screen.cols) : '')
  const [metric, setMetric] = useState<Screen['metric']>(screen?.metric || 'yield')
  const [base, setBase] = useState<string>(screen?.base ? String(screen.base) : '')
  const [error, setError] = useState('')
  async function save(e: FormEvent) {
    e.preventDefault(); setError('')
    const body = { project: project.id, name, metric, base: base ? Number(base) : null, rows: { factor: rf, levels: parseLevels(rl) }, cols: { factor: cf, levels: parseLevels(cl) } }
    try { onDone(screen ? await api.patch<Screen>(`screens/${screen.id}/`, body) : await api.post<Screen>('screens/', body)) } catch (err) { setError((err as Error).message) }
  }
  const factor = (v: string, set: (s: string) => void) => (
    <><input list="screen-factors" value={v} onChange={e => set(e.target.value)} placeholder="catalyst" style={{ width: '9rem' }} /></>
  )
  return (
    <form className="card screen-form" onSubmit={save}>
      <datalist id="screen-factors">{[...CONDITION_FACTORS, 'catalyst', 'ligand', 'base', 'additive', 'equivalents'].map(f => <option key={f} value={f} />)}</datalist>
      <label>Name<input value={name} onChange={e => setName(e.target.value)} placeholder="Catalyst × solvent screen" required /></label>
      <div className="screen-axes">
        <label>Rows: factor {factor(rf, setRf)}</label><label className="grow">levels (comma separated)<input value={rl} onChange={e => setRl(e.target.value)} placeholder="Pd(PPh3)4, Pd(OAc)2, PdCl2(dppf)" /></label>
      </div>
      <div className="screen-axes">
        <label>Columns: factor {factor(cf, setCf)}</label><label className="grow">levels<input value={cl} onChange={e => setCl(e.target.value)} placeholder="THF, DMF, toluene" /></label>
      </div>
      <div className="screen-axes">
        <label>Result in each cell<select value={metric} onChange={e => setMetric(e.target.value as Screen['metric'])}>
          <option value="yield">Yield (stoichiometry)</option><option value="purity">HPLC purity (area %)</option></select></label>
        <label className="grow">New runs repeat the entry<select value={base} onChange={e => setBase(e.target.value)}>
          <option value="">(choose later)</option>{entries.map(e => <option key={e.id} value={e.id}>{e.code} · {e.title}</option>)}</select></label>
      </div>
      <p className="muted small" style={{ margin: 0 }}>A factor named like a condition ({CONDITION_FACTORS.join(', ')}) is written into the new entry's conditions; any other (catalyst …) goes into its "Other" conditions and its title.</p>
      {error && <p className="error small">{error}</p>}
      <div><button className="primary">{screen ? 'Save' : 'Make the table'}</button> <button type="button" className="ghost" onClick={() => onDone(null)}>Cancel</button></div>
    </form>
  )
}

function ScreenGrid({ screen, write, entries, reactions, onChange, onDeleted }: { screen: Screen; write: boolean; entries: ExperimentListItem[]; reactions: ReactionRow[]
  onChange: (s: Screen) => void; onDeleted: () => void }) {
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState('')
  const [place, setPlace] = useState<{ row: string; col: string } | null>(null)
  const navigate = useNavigate()
  const facts = useMemo(() => new Map(reactions.map(r => [r.id, { r, f: factsOf(r) }])), [reactions])
  const byId = useMemo(() => new Map(entries.map(e => [e.id, e])), [entries])
  const value = (id: number) => { const x = facts.get(id); return x ? (screen.metric === 'yield' ? x.f.yieldPct : x.f.purity) : null }
  const inCell = (row: string, col: string) => screen.entries.filter(e => same(e.row, row) && same(e.col, col))
  const save = async (body: Partial<Screen>) => onChange(await api.patch<Screen>(`screens/${screen.id}/`, body))

  async function run(row: string, col: string) {
    setBusy(`${row}/${col}`)
    track('screening run')
    try {
      const r = await api.post<{ screen: Screen; experiment: { id: number; code: string } }>(`screens/${screen.id}/run/`, { row, col })
      onChange(r.screen)
      if (confirm(`${r.experiment.code} made for ${row} × ${col}. Open it now?`)) navigate(`/e/${r.experiment.id}`)
    } catch (e) { alert((e as Error).message) } finally { setBusy('') }
  }
  /** Entries already run whose conditions name both levels (only for factors that are conditions). */
  function fromConditions() {
    const add: Screen['entries'] = []
    for (const r of reactions) {
      if (screen.entries.some(e => e.experiment === r.id)) continue
      const cond = (r.conditions || {}) as Record<string, string>
      const val = (factor: string) => (CONDITION_FACTORS.includes(factor.toLowerCase()) ? cond[factor.toLowerCase()] || '' : (cond.notes || '').match(new RegExp(`${factor}\\s*:\\s*([^;]+)`, 'i'))?.[1] || '')
      const row = screen.rows.levels.find(l => same(l, val(screen.rows.factor))), col = screen.cols.levels.find(l => same(l, val(screen.cols.factor)))
      if (row && col) add.push({ experiment: r.id, row, col })
    }
    if (!add.length) { alert('No other entry has conditions matching a row and a column.'); return }
    save({ entries: [...screen.entries, ...add] })
  }
  const filled = screen.entries.map(e => value(e.experiment)).filter((v): v is number => v != null)
  const best = filled.length ? Math.max(...filled) : null

  if (editing) return <ScreenForm project={{ id: screen.project } as Project} entries={entries} screen={screen} onDone={s => { setEditing(false); if (s) onChange(s) }} />
  return (
    <section className="card">
      <div className="section-head">
        <h2 className="rule-title">{screen.name} <span className="muted small">· {screen.metric === 'yield' ? 'yield' : 'HPLC purity'} in each cell
          {screen.base && byId.get(screen.base) && <> · runs repeat <Link className="code" to={`/e/${screen.base}`}>{byId.get(screen.base)!.code}</Link></>}</span></h2>
        {write && <span>
          <button className="small ghost" onClick={fromConditions} title="Place entries whose conditions match a row and a column">Fill from conditions</button>{' '}
          <button className="small ghost" onClick={() => setEditing(true)}>Edit</button>{' '}
          <button className="small ghost" onClick={async () => { if (confirm(`Delete the screening table “${screen.name}”? Its entries stay.`)) { await api.del(`screens/${screen.id}/`); onDeleted() } }}>Delete</button>
        </span>}
      </div>
      <div className="screen-scroll">
        <table className="screen-grid">
          <thead><tr><th className="corner">{screen.rows.factor} ↓ · {screen.cols.factor} →</th>{screen.cols.levels.map(c => <th key={c}>{c}</th>)}</tr></thead>
          <tbody>{screen.rows.levels.map(row => (
            <tr key={row}><th>{row}</th>
              {screen.cols.levels.map(col => {
                const here = inCell(row, col)
                const vals = here.map(e => value(e.experiment)).filter((v): v is number => v != null)
                const v = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null
                return (
                  <td key={col} style={heat(v)} className={v != null && v === best ? 'best' : ''}>
                    {v != null && <div className="cell-value">{v.toFixed(0)} %{vals.length > 1 && <span className="small"> (mean of {vals.length})</span>}</div>}
                    {here.map(e => <div key={e.experiment} className="cell-entry">
                      <Link to={`/e/${e.experiment}`} className="code">{byId.get(e.experiment)?.code || `#${e.experiment}`}</Link>
                      {value(e.experiment) == null && <span className="small"> {byId.get(e.experiment)?.status === 'done' ? 'no result' : 'running'}</span>}
                      {write && <button className="link small" title="Take out of this cell (the entry stays)" onClick={() => save({ entries: screen.entries.filter(x => x !== e) })}>×</button>}
                    </div>)}
                    {write && !here.length && <div className="cell-actions">
                      {screen.base && <button className="small" disabled={!!busy} onClick={() => run(row, col)}>{busy === `${row}/${col}` ? '…' : 'Run'}</button>}
                      <button className="link small" onClick={() => setPlace({ row, col })}>place…</button>
                    </div>}
                    {place && place.row === row && place.col === col && (
                      <select autoFocus className="small" defaultValue="" onBlur={() => setPlace(null)} onChange={e => {
                        if (e.target.value) save({ entries: [...screen.entries, { experiment: Number(e.target.value), row, col }] }); setPlace(null)
                      }}><option value="">an entry…</option>{entries.map(x => <option key={x.id} value={x.id}>{x.code} · {x.title}</option>)}</select>
                    )}
                  </td>
                )
              })}
            </tr>))}</tbody>
        </table>
      </div>
      <p className="muted small" style={{ margin: '.5rem 0 0' }}>{screen.entries.length} run{screen.entries.length === 1 ? '' : 's'} of {screen.rows.levels.length * screen.cols.levels.length} cells
        {best != null && <> · best {best.toFixed(0)} %</>}. Results come from the entries (yield from the stoichiometry, purity from the HPLC of the product), so they update as the entries do.</p>
    </section>
  )
}
