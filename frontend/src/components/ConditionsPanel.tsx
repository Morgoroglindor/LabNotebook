import type { Conditions } from '../api'

const FIELDS: [keyof Conditions, string, string][] = [
  ['temperature', 'Temperature', '65 °C, reflux, rt'], ['time', 'Time', '4 h, overnight'], ['solvent', 'Solvent', 'MeOH (0.1 M)'],
  ['atmosphere', 'Atmosphere', 'N₂, air, Ar'], ['scale', 'Scale', '1.28 mmol (from the table if empty)'], ['notes', 'Other', 'catalyst, pH, light …'],
]

/** The reaction conditions as fields (not only in the text), so the project's reaction table can sort and compare them. */
export default function ConditionsPanel({ value, onChange, editable, scale }: { value: Conditions; onChange: (c: Conditions) => void; editable: boolean; scale?: string }) {
  return (
    <div className="conditions">
      {FIELDS.map(([key, label, ph]) => (
        <label key={key}>{label}
          <input defaultValue={value?.[key] || ''} readOnly={!editable} placeholder={key === 'scale' && scale ? scale : ph}
            onBlur={e => { const v = e.target.value.trim(); if (v !== (value?.[key] || '')) onChange({ ...value, [key]: v }) }}
            onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
        </label>
      ))}
    </div>
  )
}
