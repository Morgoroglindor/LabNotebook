import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, formatDate } from '../api'
import { useTitle } from '../identity'

interface Item {
  id: number; text: string; page: string; user_agent: string; screen: string; created_at: string
  user: { id: number; username: string; name: string } | null; done_at: string | null; done_by: string | null; note: string
}

/** Testers' remarks from the 💬 button (administrators see everyone's; others their own), open ones first. */
export default function FeedbackPage() {
  const [items, setItems] = useState<Item[] | null>(null)
  const [show, setShow] = useState<'open' | 'all'>('open')
  const [notes, setNotes] = useState<Record<number, string>>({})
  useTitle('Feedback')
  const load = () => api.get<Item[]>('feedback/').then(setItems)
  useEffect(() => { load() }, [])
  const browser = (ua: string) => {
    const b = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'browser'
    const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : ''
    return `${b}${os ? ` on ${os}` : ''}`
  }
  async function done(f: Item, undo = false) {
    await api.post(`feedback/${f.id}/done/`, undo ? { undo: true } : { note: notes[f.id] ?? f.note })
    load()
  }
  const open = (items || []).filter(f => !f.done_at)
  const list = show === 'open' ? open : items || []
  return (
    <div className="page">
      <div className="page-head"><h1>Feedback</h1>
        <span className="muted small">{open.length} open · {(items || []).length} in all</span>
        <select value={show} onChange={e => setShow(e.target.value as 'open' | 'all')}><option value="open">Open</option><option value="all">All</option></select>
      </div>
      <p className="muted small">What testers sent with 💬 (top bar), with the page they were on. The sender is told when you mark it done.</p>
      {items === null ? <p className="muted">Loading…</p> : list.length === 0 ? <div className="card empty">Nothing {show === 'open' ? 'open' : 'yet'}.</div> : (
        <div className="feedback-list">{list.map(f => (
          <div key={f.id} className={`card feedback-item ${f.done_at ? 'done' : ''}`}>
            <div className="feedback-meta muted small">
              <b>{f.user?.name ?? 'someone'}</b> · {formatDate(f.created_at)} · <Link to={f.page || '/'}>{f.page || '/'}</Link> · {browser(f.user_agent)}{f.screen && ` · ${f.screen}`}
            </div>
            <p className="feedback-text">{f.text}</p>
            {f.done_at ? (
              <div className="small muted">✓ done by {f.done_by} · {formatDate(f.done_at)}{f.note && <> — {f.note}</>}
                <button className="link small" style={{ marginLeft: '.5rem' }} onClick={() => done(f, true)}>reopen</button></div>
            ) : (
              <div className="row-form" style={{ margin: '.3rem 0 0' }}>
                <input className="grow" placeholder="What you did or will do (optional; they see it)" value={notes[f.id] ?? ''} onChange={e => setNotes({ ...notes, [f.id]: e.target.value })} />
                <button className="small" onClick={() => done(f)}>Mark done</button>
              </div>
            )}
          </div>
        ))}</div>
      )}
    </div>
  )
}
