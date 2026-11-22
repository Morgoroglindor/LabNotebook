// The thesis builder: a student's chemistry from their entries, across their projects, as one Word document: a title
// page, chapters (each with an opening text and its compounds' procedures: scheme, reagents, procedure,
// characterisation, as on each final-procedure page) and the references cited in those entries. The plan (chapters,
// order, names) is kept in this browser while it is being worked on.
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, formulaText, type ReactionRow } from '../api'
import { useAuth } from '../auth'
import { useTitle } from '../identity'
import { loadProcedure } from '../procedure'
import { factsOf } from '../reactions'
import { track } from '../telemetry'

interface Pick { id: number; code: string; name: string }
interface Chapter { key: number; title: string; intro: string; picks: Pick[] }
interface Plan { title: string; author: string; degree: string; institution: string; year: string; numbering: 'chapter' | 'thesis'; chapters: Chapter[] }
const KEY = 'labnotebook.thesis'

export default function ThesisPage() {
  const { user } = useAuth()
  const [rows, setRows] = useState<ReactionRow[] | null>(null)
  const [mineOnly, setMineOnly] = useState(true)
  const [plan, setPlan] = useState<Plan>(() => {
    try { const p = JSON.parse(localStorage.getItem(KEY) || 'null'); if (p?.chapters) return p } catch { /* a fresh plan */ }
    return { title: '', author: user?.name || '', degree: 'PhD thesis', institution: '', year: String(new Date().getFullYear()), numbering: 'chapter',
      chapters: [{ key: 1, title: 'Results and discussion', intro: '', picks: [] }] }
  })
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  useTitle('Thesis')
  useEffect(() => { api.get<ReactionRow[]>('lab-reactions/').then(rs => setRows(rs.filter(r => (r.molecules || []).length))) }, [])
  useEffect(() => { localStorage.setItem(KEY, JSON.stringify(plan)) }, [plan])
  const facts = useMemo(() => new Map((rows || []).map(r => [r.id, factsOf(r)])), [rows])
  const shown = (rows || []).filter(r => !mineOnly || r.author.id === user?.id)
  const where = new Map(plan.chapters.flatMap((c, ci) => c.picks.map(p => [p.id, ci] as [number, number])))
  const set = (f: (p: Plan) => Plan) => setPlan(p => f(structuredClone(p)))
  const label = (ci: number, pi: number) => plan.numbering === 'chapter' ? `${ci + 1}.${pi + 1}`
    : String(plan.chapters.slice(0, ci).reduce((n, c) => n + c.picks.length, 0) + pi + 1)

  function place(r: ReactionRow, ci: number | null) {
    set(p => {
      p.chapters.forEach(c => { c.picks = c.picks.filter(x => x.id !== r.id) })
      if (ci !== null) p.chapters[ci].picks.push({ id: r.id, code: r.code, name: formulaText(facts.get(r.id)?.product || '') || r.title })
      return p
    })
  }
  const move = <T,>(list: T[], i: number, d: number) => { const [x] = list.splice(i, 1); list.splice(i + d, 0, x) }

  async function make() {
    setError(''); track('thesis export')
    try {
      const chapters = []
      const total = plan.chapters.reduce((n, c) => n + c.picks.length, 0)
      let done = 0
      for (const [ci, c] of plan.chapters.entries()) {
        const entries = []
        for (const [pi, p] of c.picks.entries()) {
          setBusy(`Writing ${p.code} (${++done} of ${total})…`)
          const x = await loadProcedure(p.id)
          entries.push({ experiment: p.id, heading: `Compound ${label(ci, pi)}: ${p.name}`, scheme: x.scheme?.png, reagents: x.reagents, body: x.doc,
            source: `${x.exp.code} (version ${x.exp.version}), ${x.exp.created_by.name}${x.saved ? '' : ' (draft from the entry)'}` })
        }
        chapters.push({ title: c.title, intro: c.intro, entries })
      }
      setBusy('Making the Word file…')
      const csrf = decodeURIComponent(document.cookie.split('; ').find(c => c.startsWith('csrftoken='))?.split('=')[1] || '')
      const r = await fetch('/api/thesis/', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrf },
        body: JSON.stringify({ ...plan, chapters }) })
      if (!r.ok) throw new Error(`The Word file could not be made (${r.status})`)
      const a = document.createElement('a')
      a.href = URL.createObjectURL(await r.blob())
      a.download = `${plan.title.replace(/[^\w\- ]+/g, '') || 'Thesis'}.docx`
      a.click(); URL.revokeObjectURL(a.href)
      setBusy('Downloaded.')
    } catch (e) { setError((e as Error).message); setBusy('') }
  }

  if (!rows) return <div className="page muted">Loading…</div>
  const total = plan.chapters.reduce((n, c) => n + c.picks.length, 0)
  return (
    <div className="page">
      <div className="page-head"><h1>🎓 Thesis</h1><span className="muted small">your chemistry, chapter by chapter, as one Word file</span></div>
      <div className="si-grid">
        <section className="card">
          <h2 className="rule-title">Entries with a reaction</h2>
          <label className="inline check small"><input type="checkbox" checked={mineOnly} onChange={e => setMineOnly(e.target.checked)} /> only my entries</label>
          {shown.length === 0 ? <p className="muted small">No entry with a reaction drawn yet{mineOnly ? ' of yours' : ''}.</p> : (
            <table className="list compact"><tbody>{shown.map(r => {
              const f = facts.get(r.id)!
              const ci = where.get(r.id)
              return (
                <tr key={r.id} className={ci !== undefined ? 'picked' : ''}>
                  <td><Link className="code" to={`/e/${r.id}`}>{r.code}</Link></td>
                  <td>{r.title}<div className="muted small">{formulaText(f.product)}{f.yieldPct != null ? ` · ${f.yieldPct.toFixed(0)} %` : ''} · {r.project}</div></td>
                  <td><select className="small" aria-label={`Chapter of ${r.code}`} value={ci ?? ''} onChange={e => place(r, e.target.value === '' ? null : Number(e.target.value))}>
                    <option value="">not used</option>{plan.chapters.map((c, i) => <option key={c.key} value={i}>{i + 1}. {c.title || 'Chapter'}</option>)}</select></td>
                </tr>)
            })}</tbody></table>
          )}
        </section>
        <section className="card">
          <h2 className="rule-title">Title page</h2>
          <label className="block">Title<input value={plan.title} onChange={e => set(p => ({ ...p, title: e.target.value }))} placeholder="Synthesis of …" /></label>
          <div className="lib-row">
            <label className="grow">Author<input value={plan.author} onChange={e => set(p => ({ ...p, author: e.target.value }))} /></label>
            <label>Degree<input value={plan.degree} onChange={e => set(p => ({ ...p, degree: e.target.value }))} /></label>
            <label>Year<input value={plan.year} onChange={e => set(p => ({ ...p, year: e.target.value }))} style={{ width: '5rem' }} /></label>
          </div>
          <label className="block">Institution<input value={plan.institution} onChange={e => set(p => ({ ...p, institution: e.target.value }))} placeholder="Institute of Chemistry, University of …" /></label>
          <label>Compound numbers <select value={plan.numbering} onChange={e => set(p => ({ ...p, numbering: e.target.value as Plan['numbering'] }))}>
            <option value="chapter">per chapter (1.1, 1.2 … 2.1)</option><option value="thesis">through the thesis (1, 2, 3 …)</option></select></label>
          <h2 className="rule-title">Chapters</h2>
          {plan.chapters.map((c, ci) => (
            <div key={c.key} className="thesis-chapter">
              <div className="row-actions">
                <b>{ci + 1}.</b><input value={c.title} aria-label={`Title of chapter ${ci + 1}`} onChange={e => set(p => { p.chapters[ci].title = e.target.value; return p })} style={{ flex: 1 }} />
                <button className="small ghost" disabled={ci === 0} onClick={() => set(p => { move(p.chapters, ci, -1); return p })} aria-label="Chapter up">↑</button>
                <button className="small ghost" disabled={ci === plan.chapters.length - 1} onClick={() => set(p => { move(p.chapters, ci, 1); return p })} aria-label="Chapter down">↓</button>
                <button className="small ghost" disabled={plan.chapters.length === 1} onClick={() => { if (!c.picks.length || confirm(`Remove chapter ${ci + 1}? Its entries go back to "not used".`)) set(p => { p.chapters.splice(ci, 1); return p }) }}>Remove</button>
              </div>
              <textarea rows={2} value={c.intro} placeholder="Opening text of the chapter (optional)" onChange={e => set(p => { p.chapters[ci].intro = e.target.value; return p })} />
              {c.picks.length === 0 ? <p className="muted small">No entries yet: choose this chapter next to an entry on the left.</p> : (
                <ol className="si-order">{c.picks.map((x, pi) => (
                  <li key={x.id}>
                    <span className="mono small">{label(ci, pi)}</span>
                    <input value={x.name} aria-label={`Compound name of ${x.code}`} onChange={e => set(p => { p.chapters[ci].picks[pi].name = e.target.value; return p })} />
                    <span className="code small">{x.code}</span>
                    <button className="small ghost" disabled={pi === 0} onClick={() => set(p => { move(p.chapters[ci].picks, pi, -1); return p })} aria-label="Up">↑</button>
                    <button className="small ghost" disabled={pi === c.picks.length - 1} onClick={() => set(p => { move(p.chapters[ci].picks, pi, 1); return p })} aria-label="Down">↓</button>
                  </li>))}</ol>)}
            </div>))}
          <button className="small" onClick={() => set(p => { p.chapters.push({ key: Date.now(), title: `Chapter ${p.chapters.length + 1}`, intro: '', picks: [] }); return p })}>＋ Chapter</button>
          <div style={{ marginTop: '.8rem' }}><button className="primary" disabled={!total || (!!busy && busy !== 'Downloaded.')} onClick={make}>⤓ Word (.docx)</button>
            {busy && <span className="muted small"> {busy}</span>}</div>
          {error && <p className="error small">{error}</p>}
          <p className="muted small">Each compound gets its scheme, reagents table and procedure with characterisation, as on its final-procedure page (edit it there
            first if needed; entries without one get their draft). The references cited in these entries come at the end. This plan is kept in this browser.</p>
        </section>
      </div>
    </div>
  )
}
