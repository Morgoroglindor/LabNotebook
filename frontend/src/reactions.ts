// What a reaction table or a weekly summary says about an entry: product, scale, yield and purity, computed with the
// same stoichiometry rules as the entry page (stoich.ts, from Kekulex's stoich.py).
import type { Molecule, ReactionRow, StoredMolecule } from './api'
import { compute, type Grid } from './stoich'
import { journal } from './pages/ProcedurePage'

const asMolecule = (m: StoredMolecule): Molecule => ({ smiles: m.smiles, inchikey: m.inchikey, formula: m.formula, exact: 0, mw: m.mw || 0,
  role: (m.role as Molecule['role']) || null })

export interface Facts { product: string; scale: string; yieldPct: number | null; purity: number | null; hplcRt: number | null; lambdaMax: number | null; complete: boolean }

export function factsOf(r: ReactionRow): Facts {
  const mols = (r.molecules || []).map(asMolecule)
  const reac = mols.filter(m => m.role === 'reactant'), prod = mols.filter(m => m.role === 'product')
  const out = compute(reac, prod, (r.stoich || {}) as Grid)
  const lim = out.reactants.find(c => c.cells.limiting?.value === true)
  const p = out.products[0]
  const y = p?.cells.yield?.value
  const productKey = p?.mol.inchikey
  // purity: the HPLC of the sample made from the product (its InChIKey), else of any sample of the entry
  const samples = [...r.samples].sort((a, b) => Number(b.inchikey === productKey) - Number(a.inchikey === productKey))
  const hplc = samples.flatMap(s => s.results).find(x => x.kind === 'hplc')
  const uv = samples.flatMap(s => s.results).find(x => x.lambda_max != null)
  const name = r.samples.find(s => s.inchikey === productKey)?.name
  return {
    product: name || p?.mol.formula || '',
    scale: lim && out.limitingMoles ? journal('moles', out.limitingMoles) : '',
    yieldPct: typeof y === 'number' ? y : null,
    purity: hplc?.purity ?? null, hplcRt: hplc?.rt ?? null, lambdaMax: uv?.lambda_max ?? null,
    complete: !!(typeof y === 'number' && r.conditions?.temperature && r.conditions?.time),
  }
}
