import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { api, formulaText, longDay, timeOf, type Comment, type EntryRef, type Experiment, type Member, type Related, type Template } from '../api'

// Cards of the entry page's side panel: how the entry connects to others, the comments on it, asking a witness,
// the signed archive, and saving the page as a template.

const Ref = ({ e }: { e: EntryRef }) => (
  <li><Link to={`/e/${e.id}`}><span className="code">{e.code}</span> {e.title}</Link>
    <span className="muted small"> · {new Date(e.created_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}{e.locked ? ' · ✍' : ''}</span></li>
)

export function Connections({ experimentId, refreshKey }: { experimentId: number; refreshKey: number }) {
  const [r, setR] = useState<Related | null>(null)
  useEffect(() => { api.get<Related>(`experiments/${experimentId}/related/`).then(setR) }, [experimentId, refreshKey])
  if (!r) return null
  const comps = r.compounds.filter(c => c.made_in.length || c.used_in.length || c.samples.length)
  const empty = !r.repeat_of && !r.repeats.length && !r.links_out.length && !r.links_in.length && !comps.length
  return (
    <div className="card side-card">
      <h3 className="rule-title">Connections</h3>
      {empty && <p className="muted small" style={{ margin: 0 }}>None yet. Write another entry's or sample's code in the text (BT-001, BT-001-1) to link it;
        compounds drawn here show where else they were made or used.</p>}
      {r.repeat_of && <><div className="side-label">Repeats</div><ul className="refs"><Ref e={r.repeat_of} /></ul></>}
      {r.repeats.length > 0 && <><div className="side-label">Repeated in</div><ul className="refs">{r.repeats.map(e => <Ref key={e.id} e={e} />)}</ul></>}
      {r.links_out.length > 0 && <><div className="side-label">Mentions</div><ul className="refs">{r.links_out.map(l => (
        l.entry ? <Ref key={l.code} e={l.entry} /> : l.sample ? <li key={l.code}><Link to={`/s/${l.sample.id}`}><span className="code">{l.sample.code}</span> {l.sample.name}</Link></li>
          : <li key={l.code} className="muted"><span className="code">{l.code}</span> (not found)</li>))}</ul></>}
      {r.links_in.length > 0 && <><div className="side-label">Mentioned in</div><ul className="refs">{r.links_in.map(e => <Ref key={e.id} e={e} />)}</ul></>}
      {comps.map(c => (
        <div key={c.inchikey} className="lineage">
          <div className="side-label"><b>{formulaText(c.formula)}</b> {c.role ? `(${c.role} here)` : ''}</div>
          {c.made_in.length > 0 && <div className="small">made in {c.made_in.map((e, i) => <span key={e.id}>{i ? ', ' : ''}<Link to={`/e/${e.id}`} className="code">{e.code}</Link></span>)}</div>}
          {c.used_in.length > 0 && <div className="small">used in {c.used_in.map((e, i) => <span key={e.id}>{i ? ', ' : ''}<Link to={`/e/${e.id}`} className="code">{e.code}</Link></span>)}</div>}
          {c.samples.length > 0 && <div className="small">samples {c.samples.map((s, i) => <span key={s.id}>{i ? ', ' : ''}<Link to={`/s/${s.id}`} className="code">{s.code}</Link></span>)}</div>}
        </div>
      ))}
    </div>
  )
}

export function Comments({ experimentId, canComment, me }: { experimentId: number; canComment: boolean; me?: number }) {
  const [items, setItems] = useState<Comment[]>([])
  const [text, setText] = useState('')
  const [showResolved, setShowResolved] = useState(false)
  const load = () => api.get<Comment[]>(`experiments/${experimentId}/comments/`).then(setItems)
  useEffect(() => { load() }, [experimentId])               // eslint-disable-line react-hooks/exhaustive-deps
  async function add(e: FormEvent) {
    e.preventDefault()
    if (!text.trim()) return
    await api.post(`experiments/${experimentId}/comments/`, { body: text }); setText(''); load()
  }
  const open = items.filter(c => !c.resolved_at), done = items.filter(c => c.resolved_at)
  return (
    <div className="card side-card">
      <div className="section-head" style={{ marginBottom: '.4rem' }}><h3 className="rule-title">Comments{open.length ? ` (${open.length})` : ''}</h3>
        {done.length > 0 && <button className="link small" onClick={() => setShowResolved(v => !v)}>{showResolved ? 'hide' : 'show'} resolved ({done.length})</button>}</div>
      <ul className="comments">
        {[...open, ...(showResolved ? done : [])].map(c => (
          <li key={c.id} className={c.resolved_at ? 'resolved' : ''}>
            <div className="small"><b>{c.author.name}</b> <span className="muted">· {new Date(c.created_at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span></div>
            <div className="comment-body">{c.body}</div>
            {c.resolved_at ? <div className="muted small">resolved by {c.resolved_by?.name}</div>
              : canComment && <button className="link small" onClick={async () => { await api.post(`experiments/${experimentId}/comments/`, { resolve: c.id }); load() }}>✓ resolve</button>}
          </li>
        ))}
      </ul>
      {canComment && (
        <form onSubmit={add} className="comment-form">
          <textarea rows={2} value={text} onChange={e => setText(e.target.value)} placeholder="A remark or question (not part of the entry). @name tells someone." />
          <button className="small" disabled={!text.trim()}>Comment</button>
        </form>
      )}
      {me === undefined && null}
    </div>
  )
}

export function AskWitness({ exp, projectId }: { exp: Experiment; projectId: number }) {
  const [members, setMembers] = useState<Member[]>([])
  const [who, setWho] = useState('')
  const [sent, setSent] = useState('')
  useEffect(() => { api.get<Member[]>(`projects/${projectId}/members/`).then(setMembers) }, [projectId])
  const others = members.filter(m => m.user.id !== exp.created_by.id)
  if (!others.length) return null
  return (
    <div className="ask-witness">
      <select value={who} onChange={e => setWho(e.target.value)} className="small"><option value="">Ask someone to witness…</option>
        {others.map(m => <option key={m.id} value={m.user.username}>{m.user.name}</option>)}</select>
      <button className="small" disabled={!who} onClick={async () => { await api.post(`experiments/${exp.id}/request_witness/`, { username: who }); setSent(who); setWho('') }}>Ask</button>
      {sent && <span className="muted small">asked {sent}</span>}
    </div>
  )
}

export function ArchiveInfo({ exp }: { exp: Experiment }) {
  if (!exp.archive_sha256) return null
  return (
    <div className="archive-info small">
      <div><b>Signed archive</b> · <a href={`/api/experiments/${exp.id}/archive/`}>download (.zip)</a></div>
      <div className="muted">The page, its files and raw data as they were when signed. Its SHA-256 (check any copy with
        <code> Get-FileHash</code> or <code>sha256sum</code>):</div>
      <code className="hash" title="SHA-256 of the archive">{exp.archive_sha256}</code>
    </div>
  )
}

export function SaveTemplate({ projectId, body }: { projectId: number; body: unknown }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [scope, setScope] = useState<'project' | 'lab'>('project')
  const [done, setDone] = useState('')
  async function save(e: FormEvent) {
    e.preventDefault()
    const t = await api.post<Template>('templates/', { name, project: scope === 'project' ? projectId : null, body: templateOf(body) })
    setDone(t.name); setOpen(false); setName('')
  }
  if (!open) return <>{done && <span className="muted small">Saved as template “{done}”. </span>}<button className="link small" onClick={() => setOpen(true)}>save as template</button></>
  return (
    <form onSubmit={save} className="template-form">
      <input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="Template name (e.g. HPLC purity check)" />
      <select value={scope} onChange={e => setScope(e.target.value as 'project' | 'lab')}><option value="project">this project</option><option value="lab">the whole lab</option></select>
      <button className="small primary" disabled={!name.trim()}>Save</button><button type="button" className="small ghost" onClick={() => setOpen(false)}>Cancel</button>
    </form>
  )
}

/** The page as a template: its structure and words, without dates, files, data and crossed-out text. */
function templateOf(doc: any): any {
  const clean = (n: any): any => {
    if (['dateStamp', 'fileEmbed', 'datasetEmbed'].includes(n.type)) return null
    if (n.type === 'text') return n.marks?.some((m: any) => m.type === 'strike') ? null : n
    return n.content ? { ...n, content: n.content.map(clean).filter(Boolean) } : n
  }
  return clean(doc || { type: 'doc', content: [] })
}

export const fmtWhen = (s: string) => `${longDay(s)}, ${timeOf(s)}`
