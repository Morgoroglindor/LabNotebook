// A library procedure as a reaction for an entry: the compounds with a structure (from OPSIN) drawn by Kekulex —
// reactants and reagents before the arrow, products after it —, the others (solvents, catalysts, names OPSIN could not
// read) written above the arrow, the conditions below it; and the stoichiometry grid filled with the amounts the
// procedure gives for each (mass, moles, volume, equivalents; the product's measured mass from its yield).
import { buildReaction } from './scheme'
import { arrowConditions, hasFormula, tidy } from './arrow_text'

/** A label for the arrow: Kekulex draws a formula's digits as subscripts (H2SO4), as its desktop program does. */
const label = (text: string) => ({ text, formula: hasFormula(text) })
import { keyOf, type Grid } from './stoich'
import type { Molecule } from './api'

export interface Amounts { mass?: number; moles?: number; volume?: number; equiv?: number; measured?: number }
export interface Structure { name: string; role: string; smiles: string; inchikey: string; amounts: Amounts }

/** Whether a procedure has anything to draw (a compound with a structure). */
export const drawable = (structures?: Structure[]) => !!structures?.some(s => s.smiles)

export async function reactionFromLibrary(structures: Structure[], conditions: string, text = '') {
  const drawn = (roles: string[]) => structures.filter(s => s.smiles && roles.includes(s.role))
  const reactants = drawn(['reactant', 'reagent']), products = drawn(['product'])
  // without a structure: a product is written by its name after the arrow (not an arrow to nothing); a reactant before
  // it; reagents, catalysts and solvents above it
  const named = (role: string) => structures.filter(s => !s.smiles && s.role === role && s.name).map(s => label(tidy(s.name)))
  const above = structures.filter(s => !(s.smiles && ['reactant', 'reagent', 'product'].includes(s.role)) && !['product', 'reactant'].includes(s.role))
    .map(s => label(tidy(s.name)))
  const below = arrowConditions(conditions, text).map(label)   // a sentence as its temperature, time…
  const built = await buildReaction({ reactants: [...reactants.map(s => s.smiles), ...named('reactant')],
    products: [...products.map(s => s.smiles), ...named('product')], above: above.slice(0, 4), below })
  if (!built.sed) return null
  const grid: Grid = {}
  const byKey = (m: Molecule) => structures.find(s => s.smiles && ((s.inchikey && s.inchikey === m.inchikey) || s.smiles === m.smiles))
  const order = [...reactants, ...products]
  built.molecules.forEach((m, k) => {
    const s = byKey(m) || order[k]
    if (!s) return
    const a = s.amounts || {}
    const cell: Record<string, number | boolean> = {}
    if (m.role === 'product') {
      if (a.measured) cell.measured = a.measured
    } else {
      if (a.moles) cell.moles = a.moles
      else if (a.mass) cell.mass = a.mass
      else if (a.volume) cell.volume = a.volume
      if (a.equiv && !a.moles && !a.mass) cell.equiv = a.equiv
    }
    if (Object.keys(cell).length) grid[keyOf(m)] = cell
  })
  // the limiting reactant: the one at 1 equivalent, else the smallest amount given
  const reac = built.molecules.filter(m => m.role === 'reactant')
  const one = reac.find(m => byKey(m)?.amounts?.equiv === 1)
  const smallest = reac.filter(m => grid[keyOf(m)]?.moles).sort((p, q) => (grid[keyOf(p)].moles as number) - (grid[keyOf(q)].moles as number))[0]
  const lim = one || smallest
  if (lim) grid[keyOf(lim)] = { ...(grid[keyOf(lim)] || {}), limiting: true }
  return { sed: built.sed, molecules: built.molecules, grid, missing: built.missing }
}
