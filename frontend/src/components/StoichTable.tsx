import { useId, useMemo } from 'react'
import { formulaText, type Molecule } from '../api'
import { compute, display, kindOf, PRODUCT_INPUTS, PRODUCT_ROWS, REACTANT_INPUTS, REACTANT_ROWS, parse, type Column, type Grid } from '../stoich'

/** Kekulex's stoichiometry grid for the drawn reaction: a column per compound, typed values bold, calculated ones grey.
 *  Type with units (250 mg, 1.2 mmol, 0.5 mL, 2 M); empty a cell to calculate it again. */
export default function StoichTable({ molecules, grid, onChange, editable }: {
  molecules: Molecule[]; grid: Grid; onChange: (g: Grid) => void; editable: boolean
}) {
  const reac = molecules.filter(m => m.role === 'reactant'), prod = molecules.filter(m => m.role === 'product')
  const out = useMemo(() => compute(reac, prod, grid), [molecules, grid])   // eslint-disable-line react-hooks/exhaustive-deps
  const group = useId()                                    // radio group of this table only
  const lim = out.reactants.find(c => c.cells.limiting?.value === true)
  if (!molecules.some(m => m.role)) return (
    <p className="muted small">Draw a reaction arrow in the structure editor: the structures before it (and above / below it) become
      reactants, those after it products, and their table appears here.</p>
  )

  function set(key: string, row: string, value: number | boolean | null) {
    const g: Grid = { ...grid, [key]: { ...(grid[key] || {}) } }
    if (value === null) delete g[key][row]
    else g[key][row] = value
    if (row === 'limiting' && value === true) for (const m of reac) if ((m.inchikey || m.smiles) !== key && g[m.inchikey || m.smiles]) {
      g[m.inchikey || m.smiles] = { ...g[m.inchikey || m.smiles] }
      delete g[m.inchikey || m.smiles].limiting
    }
    onChange(g)
  }

  const table = (title: string, cols: Column[], rows: [string, string][], inputs: string[]) => cols.length > 0 && (
    <div style={{ overflowX: 'auto' }}>
      <table className="list compact numbers stoich">
        <thead><tr><th>{title}</th>{cols.map(c => <th key={c.key} style={{ textAlign: 'right' }}>{formulaText(c.mol.formula)}</th>)}</tr></thead>
        <tbody>{rows.filter(([r]) => r !== 'formula').map(([row, label]) => (
          <tr key={row}><td className="text">{label}{kindOf(row) !== 'number' && kindOf(row) !== 'mw' && <span className="muted"> </span>}</td>
            {cols.map(c => {
              const cell = c.cells[row]
              const [text, unit] = display(row, cell)
              if (row === 'limiting') return (
                <td key={c.key}><input type="radio" name={`limiting-${group}`} checked={cell?.value === true} disabled={!editable}
                  onChange={() => set(c.key, 'limiting', true)} style={{ width: 'auto' }} /></td>)
              if (!inputs.includes(row) || !editable) return <td key={c.key} className="calc">{text} {unit}</td>
              return (
                <td key={c.key} className={cell?.typed ? 'typed' : 'calc'}>
                  <input key={`${text}${unit}${cell?.typed}`} defaultValue={cell?.typed ? `${text} ${unit}`.trim() : ''}
                    placeholder={`${text} ${unit}`.trim()} title="Type a value with its unit; empty to calculate it"
                    onBlur={e => {
                      const t = e.target.value.trim()
                      if (!t) { if (cell?.typed) set(c.key, row, null); return }
                      const v = parse(t, row)
                      if (v === null) { e.target.value = cell?.typed ? `${text} ${unit}`.trim() : ''; return }
                      set(c.key, row, v)
                    }}
                    onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
                </td>)
            })}</tr>
        ))}</tbody>
      </table>
    </div>
  )

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '.7rem' }}>
      {lim && out.limitingMoles === null && (
        <p className="note small" style={{ margin: 0 }}>The limiting reagent ({formulaText(lim.mol.formula)}) has no amount yet: type its mass, volume
          (with molarity or density) or moles, and everything else is calculated from it.</p>
      )}
      {table('Reactants', out.reactants, REACTANT_ROWS, REACTANT_INPUTS)}
      {table('Products', out.products, PRODUCT_ROWS, PRODUCT_INPUTS)}
      <p className="muted small" style={{ margin: 0 }}>Bold: typed · grey: calculated, as in Kekulex. Type with units (250 mg, 1.2 mmol, 0.5 mL, 2 M, 98 %); empty a cell to calculate it again.</p>
    </div>
  )
}
