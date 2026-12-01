import type { ConditionField, Conditions } from '../api'

// a synthesis's, and any kind's that says none of its own
export const SYNTHESIS_FIELDS: ConditionField[] = [
  { key: 'temperature', label: 'Temperature', placeholder: '65 °C, reflux, rt' }, { key: 'time', label: 'Time', placeholder: '4 h, overnight' },
  { key: 'solvent', label: 'Solvent', placeholder: 'MeOH (0.1 M)' }, { key: 'atmosphere', label: 'Atmosphere', placeholder: 'N₂, air, Ar' },
  { key: 'scale', label: 'Scale', placeholder: '1.28 mmol (from the table if empty)' }, { key: 'notes', label: 'Other', placeholder: 'catalyst, pH, light …' },
]

/** The conditions as fields (not only in the text), so the project's tables can sort and compare them: a synthesis's
 *  temperature, time, solvent …, or the fields of the entry's kind (an assay's cells and doses, a voltammetry's
 *  electrolyte and electrodes). */
export default function ConditionsPanel({ value, onChange, editable, scale, fields }: { value: Conditions; onChange: (c: Conditions) => void; editable: boolean; scale?: string; fields?: ConditionField[] }) {
  const v = (value || {}) as Record<string, string>
  return (
    <div className="conditions">
      {(fields?.length ? fields : SYNTHESIS_FIELDS).map(({ key, label, placeholder: ph }) => (
        <label key={key}>{label}
          <input defaultValue={v[key] || ''} readOnly={!editable} placeholder={key === 'scale' && scale ? scale : ph}
            onBlur={e => { const t = e.target.value.trim(); if (t !== (v[key] || '')) onChange({ ...value, [key]: t }) }}
            onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
        </label>
      ))}
    </div>
  )
}
