import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, formulaText, type ReactionRow, type StoredMolecule } from '../api'
import { loadRDKit } from '../rdkit'
import { factsOf } from '../reactions'
import { OutcomeBadge } from './Outcome'

interface Hit { r: ReactionRow; score: number; why: string }

/** Morgan fingerprint (radius 2) of a SMILES as a set of on-bits, or null. */
function fingerprint(RD: any, smiles: string): Set<number> | null {
  const m = RD.get_mol(smiles)
  if (!m) return null
  try {
    const bits: string = m.get_morgan_fp(JSON.stringify({ radius: 2, nBits: 2048 }))
    const on = new Set<number>()
    for (let i = 0; i < bits.length; i++) if (bits[i] === '1') on.add(i)
    return on
  } finally { m.delete() }
}
const tanimoto = (a: Set<number>, b: Set<number>) => { let n = 0; for (const x of a) if (b.has(x)) n++; return n / (a.size + b.size - n || 1) }
const block = (k: string) => k.split('-')[0]                  // the InChIKey's skeleton: the same molecule, any stereo or charge

/** "The lab has done this before": earlier entries of your projects with the same or a similar reaction (same
 *  product, or products and reactants alike by structure), with their conditions, yield and outcome. */
export default function DoneBefore({ experimentId, molecules }: { experimentId: number; molecules: StoredMolecule[] }) {
  const [hits, setHits] = useState<Hit[] | null>(null)
  const key = molecules.map(m => `${m.role}:${m.inchikey}`).join()
  useEffect(() => {
    const prod = molecules.filter(m => m.role === 'product'), reac = molecules.filter(m => m.role === 'reactant')
    if (!prod.length) { setHits([]); return }
    let alive = true
    ;(async () => {
      const [rows, RD] = await Promise.all([api.get<ReactionRow[]>(`lab-reactions/?exclude=${experimentId}`), loadRDKit()])
      const fp = new Map<string, Set<number> | null>()
      const fpOf = (m: StoredMolecule) => { if (!fp.has(m.smiles)) fp.set(m.smiles, m.smiles ? fingerprint(RD, m.smiles) : null); return fp.get(m.smiles)! }
      const best = (mine: StoredMolecule[], theirs: StoredMolecule[]) => {
        let s = 0
        for (const a of mine) for (const b of theirs) {
          if (a.inchikey && b.inchikey && block(a.inchikey) === block(b.inchikey)) { s = 1; continue }
          const fa = fpOf(a), fb = fpOf(b)
          if (fa && fb) s = Math.max(s, tanimoto(fa, fb))
        }
        return s
      }
      const out: Hit[] = []
      for (const r of rows) {
        const rp = (r.molecules || []).filter(m => m.role === 'product'), rr = (r.molecules || []).filter(m => m.role === 'reactant')
        if (!rp.length) continue
        const sp = best(prod, rp), sr = reac.length && rr.length ? best(reac, rr) : 0
        const score = 0.65 * sp + 0.35 * sr
        if (sp >= 0.999 || score >= 0.55) out.push({ r, score, why: sp >= 0.999 ? (sr >= 0.999 ? 'same reaction' : 'same product') : `${Math.round(score * 100)} % alike` })
      }
      if (alive) setHits(out.sort((a, b) => b.score - a.score).slice(0, 8))
    })().catch(() => alive && setHits([]))
    return () => { alive = false }
  }, [experimentId, key])                                      // eslint-disable-line react-hooks/exhaustive-deps
  if (!hits?.length) return null
  return (
    <div className="card side-card">
      <h3 className="rule-title">The lab has done this before</h3>
      <ul className="refs done-before">{hits.map(({ r, why }) => {
        const f = factsOf(r)
        const c = r.conditions || {}
        return (
          <li key={r.id}>
            <Link to={`/e/${r.id}`}><span className="code">{r.code}</span> {r.title}</Link> <OutcomeBadge c={c} small />
            <div className="muted small">{why} · {r.author.name}, {new Date(r.created_at).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}
              {f.yieldPct != null && <> · <b>{f.yieldPct.toFixed(0)} %</b></>}{f.purity != null && ` · HPLC ${f.purity.toFixed(1)} %`}</div>
            <div className="small">{[c.temperature, c.time, c.solvent, c.notes].filter(Boolean).join(' · ') || <span className="muted">no conditions written</span>}
              {f.product && <span className="muted"> → {formulaText(f.product)}</span>}</div>
            <Link className="small" to={`/compare-entries?a=${experimentId}&b=${r.id}`}>compare with this entry</Link>
          </li>)
      })}</ul>
    </div>
  )
}
