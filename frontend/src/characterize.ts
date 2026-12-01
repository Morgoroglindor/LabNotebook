// The characterisation of a compound as written in a thesis or the SI of a paper, from the stored data, so it always
// matches it: "Appearance: red powder. HRMS (ESI+): m/z [M+H]⁺ calcd for C₈H₉O₂⁺ 137.0597, found 137.06. HPLC (254 nm):
// tR 9.60 min, 99.1 % area. UV-vis: λmax 229 nm." Used by the sample page and by the final procedure of an entry.
import { api, type Dataset } from './api'
import { loadRDKit } from './rdkit'

export interface CharLine { label: string; text: string }

const SUB = '₀₁₂₃₄₅₆₇₈₉'
export const subscripts = (f: string) => f.replace(/\d/g, d => SUB[Number(d)])

const MASS: Record<string, number> = { H: 1.00782503, C: 12, N: 14.00307401, O: 15.99491462, S: 31.97207117, P: 30.97376199,
  F: 18.99840322, Cl: 34.96885268, Br: 78.9183371, I: 126.904473, Si: 27.9769265, B: 11.0093054, Na: 22.98976928, K: 38.96370668 }
const PROTON = 1.00727646688, NA_ION = 22.98922070

/** Hill formula and monoisotopic mass of a SMILES (RDKit), or null. */
export async function formulaOf(smiles: string): Promise<{ formula: string; exact: number; counts: Record<string, number> } | null> {
  if (!smiles) return null
  const RD = await loadRDKit()
  const mol = RD.get_mol(smiles)
  if (!mol) return null
  try {
    const block: string = mol.add_hs ? mol.add_hs() : mol.get_molblock()
    const lines = block.split('\n')
    const n = parseInt(lines[3].slice(0, 3), 10)
    const counts: Record<string, number> = {}
    for (let i = 4; i < 4 + n; i++) {
      const sym = lines[i].slice(31, 34).trim()
      counts[sym] = (counts[sym] || 0) + 1
    }
    const order = ['C', 'H', ...Object.keys(counts).filter(k => k !== 'C' && k !== 'H').sort()]
    const formula = order.filter(k => counts[k]).map(k => k + (counts[k] > 1 ? counts[k] : '')).join('')
    const exact = Object.entries(counts).reduce((s, [k, c]) => s + (MASS[k] ?? NaN) * c, 0)
    return Number.isFinite(exact) ? { formula, exact, counts } : { formula, exact: JSON.parse(mol.get_descriptors()).exactmw, counts }
  } finally { mol.delete() }
}

function ionFormula(counts: Record<string, number>, add: Record<string, number>) {
  const c = { ...counts }
  for (const [k, v] of Object.entries(add)) c[k] = (c[k] || 0) + v
  const order = ['C', 'H', ...Object.keys(c).filter(k => k !== 'C' && k !== 'H').sort()]
  return order.filter(k => c[k] > 0).map(k => k + (c[k] > 1 ? c[k] : '')).join('')
}

/** One line per kind of data: HPLC retention time and area %, MS m/z (against the calculated mass when the
 *  structure is known), λmax (UV-vis), λem (fluorescence). Appearance first when given. */
export async function characterize(datasets: Dataset[], opts: { smiles?: string; appearance?: string } = {}): Promise<CharLine[]> {
  const out: (CharLine & { rank: number })[] = []
  const f = opts.smiles ? await formulaOf(opts.smiles).catch(() => null) : null
  if (opts.appearance) out.push({ rank: -1, label: 'Appearance', text: `${opts.appearance.trim().replace(/\.$/, '')}.` })
  let ms = false
  for (const d of datasets.filter(x => x.status === 'parsed')) {
    const s = d.summary
    if (s.kind === 'chromatogram' && s.main_peak) {
      out.push({ rank: 1, label: `HPLC (${s.channel_nm ? `${s.channel_nm} nm` : 'TIC'})`, text: `tR ${s.main_peak.rt.toFixed(2)} min, ${s.main_peak.area_pct.toFixed(1)} % area.` })
      if (s.has_ms && !ms) {
        try {
          const v = await api.get<any>(`datasets/${d.id}/lc/`)
          const top = v.ms?.labels?.[0]
          if (top) { out.push({ rank: 0, ...msLine(top.mz, v.ms.t, f) }); ms = true }
        } catch { /* no MS line */ }
      }
    } else if (s.kind === 'nmr' && s.text) {
      out.push({ rank: -0.5 + (s.nucleus === '1H' ? 0 : 0.1), label: s.label, text: s.text })
    } else if (s.kind === 'spectra' && s.traces?.length) {
      const t = s.traces[0]
      if (t.kind === 'fluorescence' && t.lambda_max) out.push({ rank: 3, label: `Fluorescence (λex ${t.excitation_nm ?? '?'} nm)`, text: `λem ${t.lambda_max.toFixed(0)} nm.` })
      else if (t.lambda_max) {
        const peaks: number[] = (t.peaks || []).map((p: number[]) => p[0]).filter((x: number) => Math.abs(x - t.lambda_max) > 5).slice(0, 2)
        const all = [t.lambda_max, ...peaks].map((x: number) => x.toFixed(0))
        out.push({ rank: 2, label: 'UV-vis', text: `λmax ${all.join(', ')} nm${s.count > 1 ? ` (${s.count} spectra)` : ''}.` })
      }
    }
  }
  if (f && !ms) out.push({ rank: 0.5, label: 'Formula', text: `${subscripts(f.formula)}, monoisotopic mass ${f.exact.toFixed(4)}.` })
  const seen = new Set<string>()
  return out.sort((a, b) => a.rank - b.rank).filter(l => { const k = l.label + l.text; if (seen.has(k)) return false; seen.add(k); return true })
    .map(({ label, text }) => ({ label, text }))
}

function msLine(found: number, t: number, f: { formula: string; exact: number; counts: Record<string, number> } | null): CharLine {
  if (f) {
    const ions: [string, number, Record<string, number>, string][] = [
      ['[M+H]⁺', f.exact + PROTON, { H: 1 }, '⁺'], ['[M+Na]⁺', f.exact + NA_ION, { Na: 1 }, '⁺'], ['[M−H]⁻', f.exact - PROTON, { H: -1 }, '⁻']]
    const hit = ions.map(i => ({ i, d: Math.abs(i[1] - found) })).sort((a, b) => a.d - b.d)[0]
    if (hit.d < 0.6) {
      const [name, calc, add, sign] = hit.i
      const digits = String(found).split('.')[1]?.length ?? 0
      return { label: `MS (ESI${sign === '⁻' ? '−' : '+'})`, text: `m/z ${name} calcd for ${subscripts(ionFormula(f.counts, add))}${sign} ${calc.toFixed(4)}, found ${found.toFixed(Math.min(4, Math.max(1, digits)))}.` }
    }
  }
  return { label: 'MS', text: `m/z ${found.toFixed(1)} (at ${t.toFixed(2)} min).` }
}

export const asText = (lines: CharLine[]) => lines.map(l => `${l.label}: ${l.text}`).join(' ')
export const asHtml = (lines: CharLine[]) => lines.map(l => `<b>${esc(l.label)}:</b> ${esc(l.text)}`).join(' ')
  .replace(/[₀-₉]+/g, m => `<sub>${[...m].map(c => SUB.indexOf(c)).join('')}</sub>`).replace(/([⁺⁻])/g, m => `<sup>${m === '⁺' ? '+' : '−'}</sup>`)
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
