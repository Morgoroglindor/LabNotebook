import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { left, removeTimer, ring, useNow, useRunningTimers } from '../timers'

/** The running ⏱ timers in the top bar (the next one to finish), on every page; rings and notifies when one ends. */
export default function TimerTray() {
  const timers = useRunningTimers()
  const now = useNow()
  const rung = useRef(new Set<string>())
  useEffect(() => {
    for (const t of timers) {
      if (t.ends <= now && !rung.current.has(t.id)) {
        rung.current.add(t.id)
        ring()
        if ('Notification' in window && Notification.permission === 'granted') {
          try { new Notification(`⏱ ${t.label}: time is up`, { body: `${t.entry} · lab notebook`, tag: t.id }) } catch { /* mobile: no constructor */ }
        }
      }
    }
  }, [timers, now])
  if (!timers.length) return null
  const sorted = [...timers].sort((a, b) => a.ends - b.ends)
  const next = sorted[0]
  const due = next.ends <= now
  return (
    <span className={`timer-tray ${due ? 'due' : ''}`} title={sorted.map(t => `${t.label} (${t.entry}): ${t.ends <= now ? 'done' : left(t.ends - now)}`).join('\n')}>
      <Link to={next.path}>⏱ {next.label} {due ? 'done' : left(next.ends - now)}{sorted.length > 1 && ` +${sorted.length - 1}`}</Link>
      {due && <button className="link small" onClick={() => removeTimer(next.id)} title="Dismiss">✕</button>}
    </span>
  )
}
