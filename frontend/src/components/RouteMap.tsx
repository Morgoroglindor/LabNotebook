import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, formulaText, type Project, type ReactionRow } from '../api'
import { depict, loadRDKit } from '../rdkit'
import { factsOf } from '../reactions'
import { figColors, useDark } from '../theme'

interface Node { key: string; smiles: string; formula: string; name: string; depth: number; row: number; cum: number | null; steps: number }
interface Edge { from: string; to: string; entries: { id: number; code: string; yield: number | null }[]; best: number | null }

const W = 190, H = 150, GX = 120, GY = 36

/** How the project's compounds connect through its entries: A → B → C, each arrow an entry (the best yield of its
 *  runs), and for each end product the overall yield along its longest route. Built from the structures drawn in the
 *  entries (Kekulex), matched by InChIKey: nothing to enter. */
export default function RouteMap({ project }: { project: Project }) {
  const [rows, setRows] = useState<ReactionRow[] | null>(null)
  const [pics, setPics] = useState<Record<string, string>>({})
  const [hideSmall, setHideSmall] = useState(true)
  const dark = useDark()
  const ink = figColors(dark).ink
  useEffect(() => { api.get<ReactionRow[]>(`projects/${project.id}/reactions/`).then(setRows) }, [project.id])

  const graph = useMemo(() => {
    if (!rows) return null
    const nodes = new Map<string, Node>()
    const edges = new Map<string, Edge>()
    const names = new Map<string, string>()
    for (const r of rows) for (const s of r.samples) if (s.inchikey && s.name) names.set(s.inchikey, s.name)
    for (const r of rows) {
      const mols = r.molecules || []
      const reac = mols.filter(m => m.role === 'reactant' && m.inchikey), prod = mols.filter(m => m.role === 'product' && m.inchikey)
      if (!reac.length || !prod.length) continue
      const y = factsOf(r).yieldPct
      for (const m of [...reac, ...prod]) if (!nodes.has(m.inchikey))
        nodes.set(m.inchikey, { key: m.inchikey, smiles: m.smiles, formula: m.formula, name: names.get(m.inchikey) || '', depth: 0, row: 0, cum: null, steps: 0 })
      for (const p of prod) for (const q of reac) {
        const k = `${q.inchikey}>${p.inchikey}`
        const e = edges.get(k) || { from: q.inchikey, to: p.inchikey, entries: [], best: null }
        e.entries.push({ id: r.id, code: r.code, yield: y })
        if (y != null) e.best = Math.max(e.best ?? 0, y)
        edges.set(k, e)
      }
    }
    // small co-reactants (MeOH, water, acetic acid …: fewer than 4 carbons, unnamed) clutter the map: optional
    const small = (n: Node) => (n.formula.match(/C\d*/g) || []).reduce((s, c) => s + (Number(c.slice(1)) || 1), 0) < 4 && !n.name
    const isProduct = new Set([...edges.values()].map(e => e.to))
    const shownEdges = [...edges.values()].filter(e => !hideSmall || isProduct.has(e.from) || !small(nodes.get(e.from)!))
    const used = new Set(shownEdges.flatMap(e => [e.from, e.to]))
    // depth: the longest chain of steps before a compound; cumulative yield: the best product of yields along it
    const incoming = (k: string) => shownEdges.filter(e => e.to === k)
    const seen = new Set<string>()
    const visit = (k: string): Node => {
      const n = nodes.get(k)!
      if (seen.has(k)) return n
      seen.add(k)
      let depth = 0
      let chosen: { steps: number; cum: number | null } | null = null
      for (const e of incoming(k)) {
        const src = visit(e.from)
        depth = Math.max(depth, src.depth + 1)
        const known = e.best != null && (src.steps === 0 || src.cum != null)
        const cand = { steps: src.steps + 1, cum: known ? (src.steps ? src.cum! : 1) * (e.best! / 100) : null }
        if (!chosen || cand.steps > chosen.steps || (cand.steps === chosen.steps && (cand.cum ?? -1) > (chosen.cum ?? -1))) chosen = cand
      }
      n.depth = depth; n.cum = chosen?.cum ?? null; n.steps = chosen?.steps ?? 0
      return n
    }
    for (const k of used) visit(k)
    const list = [...used].map(k => nodes.get(k)!)
    const cols = new Map<number, Node[]>()
    for (const n of list.sort((a, b) => a.name.localeCompare(b.name))) cols.set(n.depth, [...(cols.get(n.depth) || []), n])
    for (const col of cols.values()) col.forEach((n, i) => { n.row = i })
    const ends = list.filter(n => !shownEdges.some(e => e.from === n.key) && n.depth > 0)
    return { nodes: list, edges: shownEdges, cols, ends, hidden: edges.size - shownEdges.length }
  }, [rows, hideSmall])

  useEffect(() => {
    if (!graph) return
    loadRDKit().then(RD => {
      const out: Record<string, string> = {}
      for (const n of graph.nodes) if (n.smiles) out[n.key] = 'data:image/svg+xml;utf8,' + encodeURIComponent(depict(RD, n.smiles, W - 16, 96))
      setPics(out)
    }).catch(() => undefined)
  }, [graph])

  if (!graph) return <p className="muted">Loading…</p>
  if (!graph.edges.length) return <div className="empty small">No route yet: it is drawn from entries whose reaction (Kekulex) has reactants and products.
    Each product used as a reactant in a later entry links the steps.</div>
  const depthMax = Math.max(...graph.nodes.map(n => n.depth))
  const rowsMax = Math.max(...[...graph.cols.values()].map(c => c.length))
  const pos = (n: Node) => ({ x: 10 + n.depth * (W + GX), y: 10 + n.row * (H + GY) })
  const byKey = new Map(graph.nodes.map(n => [n.key, n]))
  const label = (n: Node) => n.name || formulaText(n.formula)
  return (
    <div className="route">
      <div className="row-actions">
        {graph.ends.map(n => <span key={n.key} className="chip accent" title="Along its longest route">{label(n)}: {n.steps} step{n.steps === 1 ? '' : 's'}
          {n.cum != null ? `, overall ${(n.cum * 100).toFixed(0)} %` : ', overall yield not known yet'}</span>)}
        <label className="inline check small"><input type="checkbox" checked={hideSmall} onChange={e => setHideSmall(e.target.checked)} /> hide small co-reactants{graph.hidden ? ` (${graph.hidden})` : ''}</label>
      </div>
      <div className="route-scroll">
        <svg width={20 + (depthMax + 1) * (W + GX) - GX} height={20 + rowsMax * (H + GY) - GY} className="route-svg">
          <defs><marker id="route-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill={ink} /></marker></defs>
          {graph.edges.map(e => {
            const a = pos(byKey.get(e.from)!), b = pos(byKey.get(e.to)!)
            const x1 = a.x + W, y1 = a.y + H / 2, x2 = b.x - 4, y2 = b.y + H / 2, mx = (x1 + x2) / 2
            return (
              <g key={`${e.from}>${e.to}`}>
                <path d={`M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`} fill="none" stroke={ink} strokeWidth={1.4} markerEnd="url(#route-arrow)" opacity={0.8} />
                <foreignObject x={mx - 55} y={(y1 + y2) / 2 - 22} width={110} height={44}>
                  <div className="route-step">{e.entries.slice(0, 3).map(x => <Link key={x.id} to={`/e/${x.id}`} className="code">{x.code}</Link>)}
                    {e.entries.length > 3 && <span className="muted"> +{e.entries.length - 3}</span>}
                    <b>{e.best != null ? `${e.best.toFixed(0)} %` : '—'}</b></div>
                </foreignObject>
              </g>
            )
          })}
          {graph.nodes.map(n => {
            const p = pos(n)
            return (
              <foreignObject key={n.key} x={p.x} y={p.y} width={W} height={H}>
                <div className="route-node" title={n.smiles}>
                  {pics[n.key] ? <img src={pics[n.key]} alt="" /> : <div className="route-pic" />}
                  <div className="route-name">{label(n)}</div>
                  {n.cum != null && <div className="muted small">{(n.cum * 100).toFixed(0)} % overall</div>}
                </div>
              </foreignObject>
            )
          })}
        </svg>
      </div>
      <p className="muted small">Each arrow is a step: its entries and their best yield. Compounds are matched by structure (InChIKey), so a product
        used as a reactant in a later entry links the two steps.</p>
    </div>
  )
}
