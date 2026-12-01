// An experiment type made or changed: its name and icon, the sections its entries have, the headings a new entry starts
// with, and the columns of its results table. A project's own (its owners), or the lab's (PIs, lab managers, admins).
import { useState } from 'react'
import { api, type ConditionField, type ExperimentType, type ResultColumn, type Section } from '../api'

const SECTION_LABELS: [Section, string][] = [['drawing', 'Structures and reaction (Kekulex)'], ['stoich', 'Stoichiometry'],
  ['conditions', 'Conditions (its fields below)'], ['samples', 'Samples'], ['results', 'Results table']]

export default function TypeEditor({ project, type, labWide, onDone, onCancel }: {
  project: number; type?: ExperimentType; labWide: boolean; onDone: (t: ExperimentType) => void; onCancel: () => void
}) {
  const [name, setName] = useState(type?.name || '')
  const [icon, setIcon] = useState(type?.icon || '🔬')
  const [description, setDescription] = useState(type?.description || '')
  const [sections, setSections] = useState<Section[]>(type?.sections || ['samples', 'results'])
  const [headings, setHeadings] = useState((type?.headings || ['Aim', 'Procedure', 'Results', 'Conclusion']).join('\n'))
  const [columns, setColumns] = useState<ResultColumn[]>(type?.columns || [{ key: '', label: '', unit: '', kind: 'number' }])
  const [conditions, setConditions] = useState<ConditionField[]>(type?.conditions?.length ? type.conditions : [{ key: '', label: '', placeholder: '' }])
  const [forLab, setForLab] = useState(type ? type.project === null : false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const setCol = (i: number, c: Partial<ResultColumn>) => setColumns(cs => cs.map((x, k) => (k === i ? { ...x, ...c } : x)))

  async function save() {
    setError(''); setBusy(true)
    const body = { name: name.trim(), icon: icon.trim(), description: description.trim(), sections,
      headings: headings.split('\n').map(h => h.trim()).filter(Boolean), columns: columns.filter(c => c.label.trim()),
      conditions: conditions.filter(c => c.label.trim()) }
    try {
      const t = type ? await api.patch<ExperimentType>(`types/${type.id}/`, body)
        : await api.post<ExperimentType>('types/', { ...body, project: forLab ? null : project })
      onDone(t)
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <div className="card type-editor">
      <div className="lib-row">
        <label style={{ width: '5rem' }}>Icon<input value={icon} onChange={e => setIcon(e.target.value)} maxLength={4} /></label>
        <label className="grow">Name<input value={name} onChange={e => setName(e.target.value)} placeholder="EPR, MTT assay, Zebrafish toxicity…" /></label>
      </div>
      <label>Description<input value={description} onChange={e => setDescription(e.target.value)} placeholder="What it is for (optional)" /></label>
      <fieldset><legend className="small">An entry of this type has (its text always)</legend>
        {SECTION_LABELS.map(([k, l]) => <label key={k} className="inline check"><input type="checkbox" checked={sections.includes(k)}
          onChange={e => setSections(s => (e.target.checked ? [...s, k] : s.filter(x => x !== k)))} /> {l}</label>)}
      </fieldset>
      {sections.includes('conditions') && (
        <fieldset><legend className="small">Conditions: the fields an entry notes (empty: a synthesis's temperature, time, solvent …)</legend>
          {conditions.map((c, i) => (
            <div key={i} className="row-form">
              <input value={c.label} onChange={e => setConditions(cs => cs.map((x, k) => (k === i ? { ...x, label: e.target.value } : x)))} placeholder="Field (Microwave power, Cell line …)" aria-label="Condition name" style={{ flex: 2 }} />
              <input value={c.placeholder} onChange={e => setConditions(cs => cs.map((x, k) => (k === i ? { ...x, placeholder: e.target.value } : x)))} placeholder="example (2 mW)" aria-label="Example" style={{ flex: 1 }} />
              <button className="small ghost" onClick={() => setConditions(cs => cs.filter((_x, k) => k !== i))} aria-label="Remove the field">✕</button>
            </div>))}
          <button className="small" onClick={() => setConditions(cs => [...cs, { key: '', label: '', placeholder: '' }])}>＋ A field</button>
        </fieldset>
      )}
      <label>Headings a new entry starts with (one per line)<textarea rows={4} value={headings} onChange={e => setHeadings(e.target.value)} /></label>
      <fieldset><legend className="small">Results table: its columns</legend>
        {columns.map((c, i) => (
          <div key={i} className="row-form">
            <input value={c.label} onChange={e => setCol(i, { label: e.target.value })} placeholder="Column (IC50, g-value, E1/2 …)" aria-label="Column name" style={{ flex: 2 }} />
            <input value={c.unit} onChange={e => setCol(i, { unit: e.target.value })} placeholder="unit" aria-label="Unit" style={{ width: '7rem' }} />
            <select value={c.kind} onChange={e => setCol(i, { kind: e.target.value as 'number' | 'text' })} aria-label="Kind"><option value="number">number</option><option value="text">text</option></select>
            <button className="small ghost" onClick={() => setColumns(cs => cs.filter((_x, k) => k !== i))} aria-label="Remove the column">✕</button>
          </div>))}
        <button className="small" onClick={() => setColumns(cs => [...cs, { key: '', label: '', unit: '', kind: 'number' }])}>＋ A column</button>
        {type && <p className="muted small">Renaming a column keeps its values; removing one hides them (the audit trail keeps them).</p>}
      </fieldset>
      {!type && labWide && <label className="inline check"><input type="checkbox" checked={forLab} onChange={e => setForLab(e.target.checked)} /> For the whole lab (every project can show it)</label>}
      {error && <p className="error small">{error}</p>}
      <div className="row-actions">
        <button className="primary" disabled={busy || !name.trim()} onClick={save}>{busy ? 'Saving…' : type ? 'Save' : 'Add the type'}</button>
        <button className="ghost" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  )
}
