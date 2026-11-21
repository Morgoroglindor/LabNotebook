import type { Molecule } from '../api'
import { compute, type Grid } from '../stoich'

/** Green chemistry metrics from the stoichiometry: atom economy (from the molar masses: how much of the reactants'
 *  atoms end up in the product), E-factor and process mass intensity (from the masses used and the product obtained).
 *  Every listed reactant counts once in the atom economy; solvents and work-up are not in the table, so the
 *  E-factor and PMI shown are those of the reagents (journals' "reaction" values; complete ones add solvents). */
export function greenMetrics(molecules: Molecule[], grid: Grid) {
  const reac = molecules.filter(m => m.role === 'reactant'), prod = molecules.filter(m => m.role === 'product')
  if (!reac.length || !prod.length) return null
  const t = compute(reac, prod, grid)
  const p = t.products[0]
  const mwIn = reac.reduce((s, m) => s + (m.mw || 0), 0)
  const atomEconomy = mwIn && p.mol.mw ? (100 * p.mol.mw) / mwIn : null
  const inputs = t.reactants.map(c => c.cells.mass?.value).filter((v): v is number => typeof v === 'number' && v > 0)
  const massIn = inputs.length === t.reactants.length ? inputs.reduce((s, v) => s + v, 0) : null
  const product = p.cells.pmass?.value as number | undefined
  const eFactor = massIn && product ? (massIn - product) / product : null
  const pmi = massIn && product ? massIn / product : null
  return { atomEconomy, eFactor, pmi, missing: massIn === null ? 'masses' : !product ? 'product' : '' }
}

export default function GreenMetrics({ molecules, grid }: { molecules: Molecule[]; grid: Grid }) {
  const g = greenMetrics(molecules, grid)
  if (!g) return null
  const f = (v: number | null, d = 1) => (v == null ? '—' : v.toFixed(d))
  return (
    <div className="green" title="Atom economy: product molar mass ÷ sum of the reactants' (each counted once). E-factor: waste ÷ product mass. PMI: everything used ÷ product mass. Solvents and work-up are not in the table, so E-factor and PMI here are the reaction's (reagents only).">
      <span className="green-label">♻ Green metrics</span>
      <span><b>{f(g.atomEconomy, 0)} %</b> atom economy</span>
      <span><b>{f(g.eFactor)}</b> E-factor</span>
      <span><b>{f(g.pmi)}</b> PMI</span>
      {g.missing && <span className="muted small">{g.missing === 'masses' ? 'E-factor and PMI need the mass of every reactant' : 'E-factor and PMI need the product mass'}</span>}
      <span className="muted small">(reagents only; solvents and work-up not included)</span>
    </div>
  )
}
