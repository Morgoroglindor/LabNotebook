import { useEffect, useState, type FormEvent } from 'react'
import { api, canWrite, type Project, type User } from '../api'

export interface LCMethod { id: number; project: number; name: string; column: string; eluents: string; gradient: string; flow: string; temperature: string
  detection: string; injection: string; notes: string; archived: boolean; created_by: User; created_at: string; runs: number }

const FIELDS: [keyof LCMethod, string, string][] = [['column', 'Column', 'C18, 150 × 4.6 mm, 5 µm'], ['eluents', 'Eluents', 'A: water + 0.1 % HCOOH; B: MeCN'],
  ['gradient', 'Gradient', '5 → 95 % B in 20 min, hold 5 min'], ['flow', 'Flow', '1.0 mL/min'], ['temperature', 'Column temperature', '30 °C'],
  ['detection', 'Detection', 'PDA 200–600 nm; 254 nm'], ['injection', 'Injection', '10 µL'], ['notes', 'Notes', '']]
const blank = Object.fromEntries([['name', ''], ...FIELDS.map(([k]) => [k, ''])]) as Record<string, string>

/** The project's HPLC methods, written down once and picked on each run (on its data file), so retention times and
 *  purities are only compared between runs of the same method. */
export default function LCMethodsTab({ project }: { project: Project }) {
  const [list, setList] = useState<LCMethod[] | null>(null)
  const [form, setForm] = useState<Record<string, string> | null>(null)
  const [editing, setEditing] = useState<number | null>(null)
  const [error, setError] = useState('')
  const write = canWrite(project.my_role)
  const load = () => api.get<LCMethod[]>(`lc-methods/?project=${project.id}`).then(setList)
  useEffect(() => { load() }, [project.id])                // eslint-disable-line react-hooks/exhaustive-deps
  async function save(e: FormEvent) {
    e.preventDefault(); setError('')
    try {
      if (editing) await api.patch(`lc-methods/${editing}/`, form)
      else await api.post('lc-methods/', { ...form, project: project.id })
      setForm(null); setEditing(null); load()
    } catch (err) { setError((err as Error).message) }
  }
  return (
    <div>
      {write && !form && <div className="row-actions"><button className="small" onClick={() => { setForm({ ...blank }); setEditing(null) }}>＋ New HPLC method</button></div>}
      {form && (
        <form className="card method-form" onSubmit={save}>
          <label>Name<input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="Betalains, 20 min gradient" required /></label>
          {FIELDS.map(([k, label, ph]) => <label key={k}>{label}{k === 'gradient' || k === 'notes'
            ? <textarea rows={2} value={form[k]} onChange={e => setForm({ ...form, [k]: e.target.value })} placeholder={ph} />
            : <input value={form[k]} onChange={e => setForm({ ...form, [k]: e.target.value })} placeholder={ph} />}</label>)}
          {error && <p className="error small">{error}</p>}
          <div><button className="primary">{editing ? 'Save' : 'Add the method'}</button> <button type="button" className="ghost" onClick={() => { setForm(null); setEditing(null) }}>Cancel</button></div>
        </form>
      )}
      {list === null ? <p className="muted">Loading…</p> : list.length === 0 ? <div className="empty small">No HPLC methods yet. Write each method once (column, eluents, gradient, flow,
        detection); then pick it on each run's data file, and comparisons tell you when runs used different methods.</div> : (
        <div className="methods">{list.map(m => (
          <div key={m.id} className={`card method ${m.archived ? 'muted' : ''}`}>
            <div className="section-head"><h3>{m.name}</h3><span className="muted small">{m.runs} run{m.runs === 1 ? '' : 's'}</span>
              {write && <button className="small ghost" onClick={() => { setForm(Object.fromEntries([['name', m.name], ...FIELDS.map(([k]) => [k, String(m[k] ?? '')])])); setEditing(m.id) }}>Edit</button>}</div>
            <dl className="facts">{FIELDS.filter(([k]) => m[k]).map(([k, label]) => <span key={k}><dt>{label}</dt><dd>{String(m[k])}</dd></span>)}</dl>
          </div>))}</div>
      )}
    </div>
  )
}
