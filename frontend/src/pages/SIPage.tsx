import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, formulaText, type Project, type ReactionRow } from '../api'
import { useTitle } from '../identity'
import { loadProcedure } from '../procedure'
import { factsOf } from '../reactions'
import { track } from '../telemetry'

interface Pick { id: number; code: string; heading: string }

/** The Supporting Information of a paper or thesis chapter, from the project's entries: pick them, put them in order,
 *  number the compounds, and get one Word document with each final procedure (scheme, reagents, procedure,
 *  characterisation). An entry's saved final procedure is used as edited; otherwise its draft. */
export default function SIPage() {
  const { id } = useParams()
  const [project, setProject] = useState<Project | null>(null)
  const [rows, setRows] = useState<ReactionRow[] | null>(null)
  const [picked, setPicked] = useState<Pick[]>([])
  const [title, setTitle] = useState('Supporting Information')
  const [intro, setIntro] = useState('General information. All reagents were purchased from commercial suppliers and used as received. HPLC analyses were carried out on …')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  useTitle(project && `SI · ${project.code}`)
  useEffect(() => {
    api.get<Project>(`projects/${id}/`).then(setProject)
    api.get<ReactionRow[]>(`projects/${id}/reactions/`).then(rs => setRows(rs.filter(r => (r.molecules || []).length)))
  }, [id])
  const facts = useMemo(() => new Map((rows || []).map(r => [r.id, factsOf(r)])), [rows])
  const pickedIds = new Set(picked.map(p => p.id))
  const heading = (r: ReactionRow, n: number) => `Compound ${n}: ${facts.get(r.id)?.product || r.title}`
  const toggle = (r: ReactionRow) => setPicked(p => (pickedIds.has(r.id) ? p.filter(x => x.id !== r.id).map((x, i) => renumber(x, i))
    : [...p, { id: r.id, code: r.code, heading: heading(r, p.length + 1) }]))
  const renumber = (x: Pick, i: number) => ({ ...x, heading: x.heading.replace(/^Compound \d+:/, `Compound ${i + 1}:`) })
  const move = (i: number, d: number) => setPicked(p => { const q = [...p]; const [x] = q.splice(i, 1); q.splice(i + d, 0, x); return q.map(renumber) })

  async function make() {
    setError(''); track('si export')
    try {
      const entries = []
      for (const [i, p] of picked.entries()) {
        setBusy(`Writing ${p.code} (${i + 1} of ${picked.length})…`)
        const x = await loadProcedure(p.id)
        entries.push({ experiment: p.id, heading: p.heading, scheme: x.scheme?.png, reagents: x.reagents, body: x.doc,
          source: `${x.exp.code} (version ${x.exp.version}), ${x.exp.created_by.name}${x.saved ? '' : ' (draft from the entry)'}` })
      }
      setBusy('Making the Word file…')
      const csrf = decodeURIComponent(document.cookie.split('; ').find(c => c.startsWith('csrftoken='))?.split('=')[1] || '')
      const r = await fetch('/api/si/', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrf },
        body: JSON.stringify({ project: Number(id), title, intro, entries }) })
      if (!r.ok) throw new Error(`The Word file could not be made (${r.status})`)
      const a = document.createElement('a')
      a.href = URL.createObjectURL(await r.blob())
      a.download = `${title.replace(/[^\w\- ]+/g, '') || 'Supporting Information'}.docx`
      a.click(); URL.revokeObjectURL(a.href)
      setBusy('Downloaded.')
    } catch (e) { setError((e as Error).message); setBusy('') }
  }

  if (!project || !rows) return <div className="page muted">Loading…</div>
  return (
    <div className="page">
      <div className="crumbs"><Link to="/">Projects</Link> / <Link to={`/p/${project.id}`}>{project.code}</Link> /</div>
      <div className="page-head"><h1>Supporting Information</h1><span className="muted small">{project.name}</span></div>
      <div className="si-grid">
        <section className="card">
          <h2 className="rule-title">Entries with a reaction</h2>
          {rows.length === 0 ? <p className="muted small">No entry has a reaction drawn yet.</p> : (
            <table className="list compact"><tbody>{rows.map(r => {
              const f = facts.get(r.id)!
              return (
                <tr key={r.id} className={pickedIds.has(r.id) ? 'picked' : ''}>
                  <td><input type="checkbox" aria-label={`Use ${r.code}`} checked={pickedIds.has(r.id)} onChange={() => toggle(r)} /></td>
                  <td><Link className="code" to={`/e/${r.id}`}>{r.code}</Link></td>
                  <td>{r.title}<div className="muted small">{formulaText(f.product)}{f.yieldPct != null ? ` · ${f.yieldPct.toFixed(0)} %` : ''}{f.purity != null ? ` · HPLC ${f.purity.toFixed(1)} %` : ''}</div></td>
                  <td><Link className="small" to={`/e/${r.id}/procedure`}>final procedure</Link></td>
                </tr>)
            })}</tbody></table>
          )}
        </section>
        <section className="card">
          <h2 className="rule-title">The document</h2>
          <label className="block">Title<input value={title} onChange={e => setTitle(e.target.value)} /></label>
          <label className="block">Opening text (general methods)<textarea rows={4} value={intro} onChange={e => setIntro(e.target.value)} /></label>
          {picked.length === 0 ? <p className="muted small">Tick the entries on the left, in any order; then arrange and number them here.</p> : (
            <ol className="si-order">{picked.map((p, i) => (
              <li key={p.id}>
                <input value={p.heading} onChange={e => setPicked(l => l.map(x => (x.id === p.id ? { ...x, heading: e.target.value } : x)))} aria-label={`Heading of ${p.code}`} />
                <span className="code small">{p.code}</span>
                <button className="small ghost" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Up">↑</button>
                <button className="small ghost" disabled={i === picked.length - 1} onClick={() => move(i, 1)} aria-label="Down">↓</button>
              </li>))}</ol>
          )}
          <div><button className="primary" disabled={!picked.length || (!!busy && busy !== 'Downloaded.')} onClick={make}>⤓ Word (.docx)</button>
            {busy && <span className="muted small"> {busy}</span>}</div>
          {error && <p className="error small">{error}</p>}
          <p className="muted small">Each compound gets its scheme, reagents table and procedure with characterisation, as on its final-procedure page.
            Edit a procedure there first if needed: the saved text is used; entries without one get their draft.</p>
        </section>
      </div>
    </div>
  )
}
