import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { api } from '../api'

/** 💬 in the top bar: a remark for the lab administrators, sent with the page it was written on and the screen size. */
export default function FeedbackButton() {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [sent, setSent] = useState(false)
  const [error, setError] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const location = useLocation()
  useEffect(() => {
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])
  async function send() {
    if (!text.trim()) { setError('Write what you noticed first.'); return }
    try {
      await api.post('feedback/', { text, page: location.pathname + location.search, screen: `${innerWidth}×${innerHeight}` })
      setText(''); setSent(true); setError('')
      setTimeout(() => { setSent(false); setOpen(false) }, 1800)
    } catch (e) { setError((e as Error).message) }
  }
  return (
    <div className="bell" ref={box}>
      <button className="icon" title="Feedback: something odd, missing or nice? Tell the lab administrators" aria-label="Feedback"
        onClick={() => { setOpen(o => !o); setSent(false) }}>💬</button>
      {open && (
        <div className="bell-menu feedback-menu">
          <b>Feedback</b>
          {sent ? <p className="ok small">Sent. Thank you!</p> : <>
            <p className="muted small" style={{ margin: '.2rem 0 .4rem' }}>Something that does not work, is confusing, or is missing? The page you are on is sent with it.</p>
            <textarea rows={4} autoFocus value={text} onChange={e => { setText(e.target.value); setError('') }}
              onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send() }} placeholder="The label is cut off when I print it…" />
            {error && <p className="error small">{error}</p>}
            <div style={{ display: 'flex', gap: '.5rem', marginTop: '.4rem', alignItems: 'center' }}>
              <button className="primary small" onClick={send}>Send</button><span className="muted small">Ctrl+Enter</span></div>
          </>}
        </div>
      )}
    </div>
  )
}
