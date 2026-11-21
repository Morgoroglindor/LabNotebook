import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, type Sample } from '../api'

interface Node { id: number; code: string; name: string; amount: string; appearance: string; children?: Node[] }

/** Where a sample came from and what was made from it: crude → column fractions → recrystallised, as a tree. */
export default function SampleFamily({ sample, write, onChanged }: { sample: Sample & { parent?: number | null; parent_code?: string | null }; write: boolean; onChanged: (s: Sample) => void }) {
  const [fam, setFam] = useState<{ ancestors: Node[]; tree: Node } | null>(null)
  const [others, setOthers] = useState<Sample[]>([])
  const [error, setError] = useState('')
  const navigate = useNavigate()
  const load = () => api.get<{ ancestors: Node[]; tree: Node }>(`samples/${sample.id}/family/`).then(setFam)
  useEffect(() => { load(); if (write) api.get<Sample[]>(`samples/?project=${sample.project}`).then(setOthers) }, [sample.id, sample.parent])   // eslint-disable-line react-hooks/exhaustive-deps
  async function setParent(v: string) {
    setError('')
    try { onChanged(await api.patch<Sample>(`samples/${sample.id}/`, { parent: v ? Number(v) : null })) } catch (e) { setError((e as Error).message) }
  }
  async function makeChild() {
    const name = prompt(`A sample made from ${sample.code} (a fraction, the recrystallised product …): its name`, `${sample.name || sample.code}, `)
    if (!name?.trim()) return
    try {
      const s = await api.post<Sample>('samples/', { project: sample.project, experiment: sample.experiment, name: name.trim(), smiles: sample.smiles, parent: sample.id })
      navigate(`/s/${s.id}`)
    } catch (e) { setError((e as Error).message) }
  }
  if (!fam) return null
  const lonely = !fam.ancestors.length && !fam.tree.children?.length
  const item = (n: Node, here = false) => (
    <span className={here ? 'fam-here' : ''}>{here ? <b className="code">{n.code}</b> : <Link className="code" to={`/s/${n.id}`}>{n.code}</Link>} {n.name}
      {(n.amount || n.appearance) && <span className="muted small"> · {[n.amount, n.appearance].filter(Boolean).join(', ')}</span>}</span>
  )
  const tree = (n: Node, top = false): React.ReactNode => (
    <li key={n.id}>{item(n, top)}{n.children?.length ? <ul>{n.children.map(c => tree(c))}</ul> : null}</li>
  )
  return (
    <section className="card family">
      <div className="section-head"><h2 className="rule-title">Made from · made into</h2>
        {write && <span>
          <label className="inline small">Made from <select value={sample.parent || ''} onChange={e => setParent(e.target.value)}>
            <option value="">(nothing: the first sample)</option>
            {others.filter(o => o.id !== sample.id).map(o => <option key={o.id} value={o.id}>{o.code} {o.name}</option>)}</select></label>{' '}
          <button className="small" onClick={makeChild}>＋ Sample made from this</button></span>}</div>
      {error && <p className="error small">{error}</p>}
      {lonely ? <p className="muted small" style={{ margin: 0 }}>Not linked to other samples. A crude product's fractions, a recrystallisation, a salt made from it: make them with ＋ so each knows where it came from.</p> : (
        <ul className="family-tree">
          {fam.ancestors.length > 0
            ? fam.ancestors.reduceRight<React.ReactNode>((inner, a) => <li key={a.id}>{item(a)}<ul>{inner}</ul></li>, tree(fam.tree, true))
            : tree(fam.tree, true)}
        </ul>
      )}
    </section>
  )
}
