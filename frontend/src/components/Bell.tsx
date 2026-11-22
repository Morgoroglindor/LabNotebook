import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, type Notice } from '../api'

/** The 🔔 of the top bar: comments on one's entries, mentions, requests to witness. Checked every minute. */
export default function Bell() {
  const [data, setData] = useState<{ unread: number; items: Notice[] }>({ unread: 0, items: [] })
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()
  const load = () => api.get<{ unread: number; items: Notice[] }>('notifications/').then(setData).catch(() => {})
  useEffect(() => {
    load()
    const t = setInterval(load, 60000)
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => { clearInterval(t); document.removeEventListener('mousedown', close) }
  }, [])
  async function go(n: Notice) {
    setOpen(false)
    if (!n.read) await api.post('notifications/read/', { ids: [n.id] })
    load()
    if (n.experiment) navigate(`/e/${n.experiment}`)
    else if (n.kind === 'feedback') navigate('/feedback')
    else if (n.kind === 'welcome') navigate('/guide')
    else if (n.kind === 'ending' || n.kind === 'handover') navigate(n.kind === 'ending' && !n.text.startsWith('Your') ? '/accounts' : '/')
  }
  const icon: Record<string, string> = { comment: '💬', mention: '@', witness: '👁', witnessed: '✍', feedback: '💬', 'feedback-done': '✓', welcome: '👋', ending: '⏳', handover: '🤝' }
  return (
    <div className="bell" ref={box}>
      <button className="icon" title="Notifications" onClick={() => { setOpen(o => !o); load() }}>🔔{data.unread > 0 && <span className="bell-count">{data.unread}</span>}</button>
      {open && (
        <div className="bell-menu">
          <div className="section-head" style={{ marginBottom: '.3rem' }}><b>Notifications</b>
            {data.unread > 0 && <button className="link small" onClick={async () => { await api.post('notifications/read/', {}); load() }}>mark all read</button>}</div>
          {data.items.length === 0 ? <p className="muted small">Nothing yet.</p> : (
            <ul>{data.items.slice(0, 20).map(n => (
              <li key={n.id} className={n.read ? '' : 'unread'} onClick={() => go(n)}>
                <span className="bell-icon">{icon[n.kind] || '•'}</span>
                <span><span className="small">{n.text}</span><br /><span className="muted small">{new Date(n.created_at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span></span>
              </li>))}</ul>
          )}
        </div>
      )}
    </div>
  )
}
