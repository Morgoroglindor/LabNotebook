// Running timers (⏱ blocks in entries) are also kept in this browser, so the top bar can count them down and ring on
// any page of the notebook, not only on the entry that started them.
import { useEffect, useState } from 'react'

export interface RunningTimer { id: string; label: string; ends: number; path: string; entry: string }
const KEY = 'nb-timers'
const listeners = new Set<() => void>()

export function runningTimers(): RunningTimer[] {
  try { return JSON.parse(localStorage.getItem(KEY) || '[]') } catch { return [] }
}
function store(list: RunningTimer[]) {
  localStorage.setItem(KEY, JSON.stringify(list))
  listeners.forEach(f => f())
}
export function addTimer(t: RunningTimer) {
  store([...runningTimers().filter(x => x.id !== t.id), t])
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {})
}
export function removeTimer(id: string) { store(runningTimers().filter(x => x.id !== id)) }

/** "Reflux 3 h", "stir 45 min", "TLC 90 s", "1.5 h" -> { label, minutes } */
export function parseTimer(text: string): { label: string; minutes: number } | null {
  const m = /(\d+(?:[.,]\d+)?)\s*(h|hr|hrs|hours?|min|mins|minutes?|m|s|sec|seconds?)\b/i.exec(text)
  if (!m) return null
  const n = parseFloat(m[1].replace(',', '.'))
  const u = m[2].toLowerCase()
  const minutes = u.startsWith('h') ? n * 60 : u.startsWith('s') ? n / 60 : n
  const label = (text.slice(0, m.index) + text.slice(m.index + m[0].length)).replace(/\s+/g, ' ').trim() || 'Timer'
  return minutes > 0 ? { label, minutes } : null
}

export function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t) }, [ms])
  return now
}

export function useRunningTimers() {
  const [list, setList] = useState(runningTimers)
  useEffect(() => {
    const f = () => setList(runningTimers())
    listeners.add(f)
    const s = (e: StorageEvent) => { if (e.key === KEY) f() }          // other tabs
    addEventListener('storage', s)
    return () => { listeners.delete(f); removeEventListener('storage', s) }
  }, [])
  return list
}

export function left(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000))
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`
}

export function duration(minutes: number) {
  if (minutes < 1) return `${Math.round(minutes * 60)} s`
  if (minutes < 60) return `${+minutes.toFixed(1)} min`
  const h = Math.floor(minutes / 60), m = Math.round(minutes % 60)
  return m ? `${h} h ${m} min` : `${h} h`
}

/** A short ring (no sound file needed). */
export function ring() {
  try {
    const ctx = new AudioContext()
    for (let i = 0; i < 3; i++) {
      const o = ctx.createOscillator(), g = ctx.createGain()
      o.frequency.value = 880; o.connect(g); g.connect(ctx.destination)
      const t = ctx.currentTime + i * 0.35
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.3, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3)
      o.start(t); o.stop(t + 0.32)
    }
  } catch { /* no audio */ }
}
