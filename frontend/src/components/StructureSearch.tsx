import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api'
import { depict, loadRDKit } from '../rdkit'

interface Hit { kind: 'experiment' | 'sample'; id: number; code: string; title: string; smiles: string; svg?: string }

/** Find experiments and samples by structure: the same molecule (InChIKey-level identity, ignoring how it was drawn),
 *  or every structure that contains a substructure (SMILES or SMARTS), with the match highlighted. */
export default function StructureSearch({ projectId }: { projectId: number }) {
  const [query, setQuery] = useState('')
  const [mode, setMode] = useState<'sub' | 'exact'>('sub')
  const [all, setAll] = useState<Hit[] | null>(null)
  const [hits, setHits] = useState<Hit[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => { api.get<Hit[]>(`projects/${projectId}/structures/`).then(setAll) }, [projectId])

  async function search(e?: FormEvent) {
    e?.preventDefault()
    if (!query.trim() || !all) return
    setBusy(true); setError('')
    try {
      const RD = await loadRDKit()
      const q = mode === 'sub' ? (RD.get_qmol(query.trim()) || RD.get_mol(query.trim())) : RD.get_mol(query.trim())
      if (!q) { setError('RDKit cannot read this SMILES / SMARTS.'); setHits(null); return }
      const qkey = mode === 'exact' ? RD.get_inchikey_for_inchi(q.get_inchi()) : ''
      const found: Hit[] = []
      for (const h of all) {
        const m = RD.get_mol(h.smiles)
        if (!m) continue
        try {
          if (mode === 'exact') {
            if (RD.get_inchikey_for_inchi(m.get_inchi()) === qkey) found.push({ ...h, svg: depict(RD, h.smiles) })
          } else {
            const match = JSON.parse(m.get_substruct_match(q) || '{}')
            if (match.atoms?.length) found.push({ ...h, svg: depict(RD, h.smiles, 180, 120, { atoms: match.atoms, bonds: match.bonds || [] }) })
          }
        } finally { m.delete() }
      }
      q.delete()
      setHits(found)
    } catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }

  return (
    <div>
      <form className="row-form" onSubmit={search} style={{ marginTop: 0 }}>
        <label className="grow">Structure (SMILES, or SMARTS for a substructure)
          <input className="mono" value={query} onChange={e => setQuery(e.target.value)} placeholder="c1ccc2[nH]ccc2c1  ·  C(=O)O  ·  [#6]1:[#6]:[#6]:[#6]:[#6]:[#6]:1" /></label>
        <label>Find
          <select value={mode} onChange={e => setMode(e.target.value as 'sub' | 'exact')}>
            <option value="sub">Contains it (substructure)</option><option value="exact">The same molecule</option>
          </select></label>
        <button className="primary" type="submit" disabled={busy || !query.trim() || !all}>{busy ? 'Searching…' : 'Search'}</button>
      </form>
      <p className="muted small" style={{ marginTop: 0 }}>{all ? `${all.length} structures in this project (drawn in experiments, or a sample's SMILES).` : 'Loading structures…'}
        {' '}Tip: draw it in an experiment's Kekulex and copy its SMILES from the molecule list.</p>
      {error && <p className="error">{error}</p>}
      {hits && (hits.length === 0 ? <div className="empty">No structure matches.</div> : (
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))' }}>
          {hits.map((h, i) => (
            <Link key={i} to={h.kind === 'experiment' ? `/e/${h.id}` : `/s/${h.id}`} className="card project-card" style={{ padding: '.6rem' }}>
              <div style={{ background: '#fff', borderRadius: 6, display: 'grid', placeItems: 'center' }} dangerouslySetInnerHTML={{ __html: h.svg || '' }} />
              <div><span className="code">{h.code}</span> <span className="chip">{h.kind}</span></div>
              <div className="small" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{h.title || <span className="muted">(no name)</span>}</div>
            </Link>
          ))}
        </div>
      ))}
    </div>
  )
}
