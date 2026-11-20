// The stoichiometry grid of Kekulex (stoich.py), ported line by line so the notebook and the desktop program agree.
// Typed values are kept per molecule (its InChIKey, else SMILES) in base units: g, mL, mol, M, g/mL, %.
//   reactants  Limiting?, Equivalents, Sample Mass, %Weight (purity), Molarity, Density, Volume, Reactant Moles;
//              Reactant Mass is calculated.
//   products   Equivalents, %Completion, Measured Mass, Purity; Expected Mass / Moles, Product Mass / Moles, %Yield.
// The limiting reactant's moles come from what was typed for it (moles; else volume x molarity; else volume x density
// x purity / MW; else mass x purity / MW); every other reactant follows from its equivalents, unless an amount was typed
// for it too (then its equivalents follow). Expected moles of a product = limiting moles x equivalents x completion.
import type { Molecule } from './api'

export type Typed = Record<string, number | boolean>
export type Grid = Record<string, Typed>
export interface Cell { value: number | boolean | string | null; typed: boolean }
export interface Column { mol: Molecule; key: string; cells: Record<string, Cell> }

export const REACTANT_ROWS: [string, string][] = [['formula', 'Formula'], ['mw', 'MW'], ['limiting', 'Limiting?'], ['equiv', 'Equivalents'],
  ['mass', 'Sample Mass'], ['pct', '%Weight'], ['molarity', 'Molarity'], ['density', 'Density'], ['volume', 'Volume'],
  ['moles', 'Reactant Moles'], ['rmass', 'Reactant Mass']]
export const PRODUCT_ROWS: [string, string][] = [['formula', 'Formula'], ['mw', 'MW'], ['equiv', 'Equivalents'], ['completion', '%Completion'],
  ['exp_mass', 'Expected Mass'], ['exp_moles', 'Expected Moles'], ['measured', 'Measured Mass'], ['purity', 'Purity'],
  ['pmass', 'Product Mass'], ['pmoles', 'Product Moles'], ['yield', '%Yield']]
export const REACTANT_INPUTS = ['equiv', 'mass', 'pct', 'molarity', 'density', 'volume', 'moles']
export const PRODUCT_INPUTS = ['equiv', 'completion', 'measured', 'purity']

const KIND: Record<string, string> = { mass: 'mass', rmass: 'mass', exp_mass: 'mass', measured: 'mass', pmass: 'mass',
  moles: 'moles', exp_moles: 'moles', pmoles: 'moles', volume: 'volume', molarity: 'molarity', density: 'density',
  pct: 'percent', completion: 'percent', purity: 'percent', yield: 'percent', mw: 'mw', equiv: 'number' }
const LADDER: Record<string, [string, number][]> = {
  mass: [['g', 1], ['mg', 1e-3], ['µg', 1e-6], ['ng', 1e-9], ['pg', 1e-12]],
  moles: [['mol', 1], ['mmol', 1e-3], ['µmol', 1e-6], ['nmol', 1e-9], ['pmol', 1e-12]],
  volume: [['mL', 1], ['µL', 1e-3], ['nL', 1e-6], ['pL', 1e-9]],
  molarity: [['M', 1], ['mM', 1e-3], ['µM', 1e-6], ['nM', 1e-9], ['pM', 1e-12]],
}
const PARSE_UNITS: Record<string, Record<string, number>> = {
  mass: { kg: 1e3, g: 1, mg: 1e-3, 'µg': 1e-6, ug: 1e-6, mcg: 1e-6, ng: 1e-9 },
  moles: { mol: 1, mmol: 1e-3, 'µmol': 1e-6, umol: 1e-6, nmol: 1e-9 },
  volume: { l: 1e3, ml: 1, 'µl': 1e-3, ul: 1e-3, nl: 1e-6 },
  molarity: { m: 1, mm: 1e-3, 'µm': 1e-6, um: 1e-6, nm: 1e-9 },
}

export const keyOf = (m: Molecule) => m.inchikey || m.smiles
export const kindOf = (row: string) => KIND[row] || 'number'

function num(t: Typed | undefined, k: string): number | null {
  const v = t?.[k]
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

export function compute(reac: Molecule[], prod: Molecule[], grid: Grid) {
  const R = reac.map(m => grid[keyOf(m)] || {}), P = prod.map(m => grid[keyOf(m)] || {})
  const own = (c: Typed, mw: number) => {
    const w = (num(c, 'pct') ?? 100) / 100
    if (num(c, 'moles')) return num(c, 'moles')
    const vol = num(c, 'volume')
    if (vol && num(c, 'molarity')) return vol / 1000 * num(c, 'molarity')!
    if (vol && num(c, 'density') && mw) return vol * num(c, 'density')! * w / mw
    if (num(c, 'mass') && mw) return num(c, 'mass')! * w / mw
    return null
  }
  let lim = R.findIndex(c => c.limiting === true)
  if (lim < 0) lim = 0
  let limMoles: number | null = null, limEq: number | null = null
  if (reac.length) { limEq = num(R[lim], 'equiv') || 1; limMoles = own(R[lim], reac[lim].mw) }
  const reactants: Column[] = reac.map((m, k) => {
    const c = R[k], mw = m.mw, w = (num(c, 'pct') ?? 100) / 100
    const cells: Record<string, Cell> = { formula: { value: m.formula, typed: false }, mw: { value: mw, typed: false } }
    cells.limiting = { value: k === lim, typed: c.limiting === true }
    for (const key of REACTANT_INPUTS) if (num(c, key) !== null) cells[key] = { value: num(c, key), typed: true }
    let moles = own(c, mw)
    const eq = num(c, 'equiv')
    if (k !== lim && moles === null && limMoles !== null) moles = limMoles * (eq || 1) / limEq!
    if (k !== lim && moles !== null && eq === null && limMoles) cells.equiv = { value: moles / limMoles * limEq!, typed: false }
    else if (eq === null && limMoles !== null) cells.equiv = { value: k === lim ? 1 : limEq, typed: false }
    if (limMoles !== null && !cells.pct) cells.pct = { value: 100, typed: false }
    if (moles !== null) {
      cells.moles ??= { value: moles, typed: false }
      const pure = moles * mw
      cells.rmass = { value: pure, typed: false }
      cells.mass ??= { value: pure / w, typed: false }
      if (num(c, 'volume') === null) {
        if (num(c, 'molarity')) cells.volume = { value: moles / num(c, 'molarity')! * 1000, typed: false }
        else if (num(c, 'density')) cells.volume = { value: pure / w / num(c, 'density')!, typed: false }
      }
    }
    return { mol: m, key: keyOf(m), cells }
  })
  const products: Column[] = prod.map((m, k) => {
    const c = P[k], mw = m.mw
    const cells: Record<string, Cell> = { formula: { value: m.formula, typed: false }, mw: { value: mw, typed: false } }
    for (const key of PRODUCT_INPUTS) if (num(c, key) !== null) cells[key] = { value: num(c, key), typed: true }
    const eq = num(c, 'equiv') || 1, completion = num(c, 'completion')
    if (limMoles !== null) {
      cells.equiv ??= { value: 1, typed: false }
      cells.completion ??= { value: 100, typed: false }
      const exp = limMoles * eq / (limEq || 1) * (completion ?? 100) / 100
      cells.exp_moles = { value: exp, typed: false }
      cells.exp_mass = { value: exp * mw, typed: false }
    }
    const measured = num(c, 'measured')
    if (measured !== null) {
      const purity = num(c, 'purity')
      cells.purity ??= { value: 100, typed: false }
      const pmass = measured * (purity ?? 100) / 100
      cells.pmass = { value: pmass, typed: false }
      if (mw) {
        cells.pmoles = { value: pmass / mw, typed: false }
        if (limMoles) {
          const exp = cells.exp_moles?.value as number
          cells.yield = { value: exp ? pmass / mw / exp * 100 : null, typed: false }
        }
      }
    }
    return { mol: m, key: keyOf(m), cells }
  })
  return { reactants, products, limitingMoles: limMoles }
}

/** Two decimals, or three significant figures under 1 (0.00123, not 0.00), as Kekulex shows numbers. */
function number(v: number) {
  if (v === 0 || Math.abs(v) >= 1) return v.toFixed(2)
  return v.toFixed(Math.min(2 - Math.floor(Math.log10(Math.abs(v))), 12))
}

/** [number text, unit] in the largest unit that keeps the number at 1 or more (g … pg, mol … pmol, mL … pL, M … pM). */
export function display(row: string, cell: Cell | undefined): [string, string] {
  const v = cell?.value
  if (v === null || v === undefined) return ['', '']
  if (row === 'limiting') return [v ? 'Yes' : 'No', '']
  if (row === 'formula') return [String(v), '']
  const kind = kindOf(row)
  if (typeof v !== 'number') return [String(v), '']
  const ladder = LADDER[kind]
  if (ladder) {
    const step = ladder.find(([, f]) => Math.abs(v) / f >= 1) || ladder[ladder.length - 1]
    return [number(v / step[1]), step[0]]
  }
  if (kind === 'percent') return [number(v), '%']
  if (kind === 'density') return [number(v), 'g/mL']
  if (kind === 'mw') return [v.toFixed(2), 'g/mol']
  return [number(v), '']
}

/** '250 mg' -> 0.25 (g); a number alone is in the base unit (g, mL, mol, M). null when it is not a number. */
export function parse(text: string, row: string): number | null {
  const m = /^\s*([-+]?\d*[.,]?\d+(?:e[-+]?\d+)?)\s*([a-zµμ%/]*)\s*$/i.exec(text)
  if (!m) return null
  const v = parseFloat(m[1].replace(',', '.'))
  const unit = m[2].replace('μ', 'µ')
  const table = PARSE_UNITS[kindOf(row)]
  if (!unit || !table) return v
  const f = table[unit.toLowerCase()] ?? table[unit]
  return f === undefined ? null : v * f
}
