import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, dataHref, type Project } from '../api'

interface Hit { kind: 'entry' | 'sample' | 'data' | 'project' | 'page'; label: string; sub: string; to: string }
const PAGES: Hit[] = [
  { kind: 'page', label: 'Projects', sub: 'home', to: '/' },
  { kind: 'page', label: 'Your account', sub: 'password, access keys', to: '/keys' },
  { kind: 'page', label: 'Search', sub: 'everything', to: '/search' },
]
const typing = (t: EventTarget | null) => !!t && t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))

/** Keyboard: Ctrl+K jumps anywhere (a code, a title, a project), / searches, n makes a new entry on a project page,
 *  ? lists the keys. (Ctrl+S saves an entry now; Ctrl+Enter saves it and goes back to its project.) */
export default function Shortcuts() {
  const [jump, setJump] = useState(false)
  const [help, setHelp] = useState(false)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setHelp(false); setJump(j => !j); return }
      if (e.key === 'Escape') { setJump(false); setHelp(false); return }
      if (typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key === '/') { e.preventDefault(); (document.querySelector('.topsearch input') as HTMLInputElement | null)?.focus() }
      else if (e.key === '?') { e.preventDefault(); setHelp(h => !h) }
      else if (e.key === 'n') { const b = document.querySelector('[data-shortcut="new-entry"]') as HTMLButtonElement | null; if (b) { e.preventDefault(); b.click() } }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])
  return <>
    {jump && <QuickJump onClose={() => setJump(false)} />}
    {help && (
      <div className="overlay" onMouseDown={() => setHelp(false)}>
        <div className="card overlay-box" onMouseDown={e => e.stopPropagation()}>
          <h2 className="rule-title">Keyboard</h2>
          <table className="keys-table"><tbody>
            {[['Ctrl K', 'Jump to an entry, sample, file or project by code or name'], ['/', 'Search'], ['n', 'New entry for today (on a project)'],
              ['Ctrl S', 'Save the entry now'], ['Ctrl Enter', 'Save the entry and go back to its project'], ['Ctrl B / I / U', 'Bold, italic, underline'],
              ['Ctrl , / Ctrl .', 'Subscript, superscript'], ['?', 'This list'], ['Esc', 'Close']].map(([k, d]) => (
              <tr key={k}><td><kbd>{k}</kbd></td><td>{d}</td></tr>))}
          </tbody></table>
        </div>
      </div>
    )}
  </>
}

function QuickJump({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<Hit[]>(PAGES)
  const [sel, setSel] = useState(0)
  const projects = useRef<Project[]>([])
  const navigate = useNavigate()
  useEffect(() => { api.get<Project[]>('projects/').then(p => { projects.current = p; if (!q) setHits([...p.map(asHit), ...PAGES]) }) }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  const asHit = (p: Project): Hit => ({ kind: 'project', label: `${p.code} · ${p.name}`, sub: 'project', to: `/p/${p.id}` })
  useEffect(() => {
    const term = q.trim()
    const ps = projects.current.filter(p => !term || `${p.code} ${p.name}`.toLowerCase().includes(term.toLowerCase())).map(asHit)
    if (term.length < 2) { setHits([...ps, ...PAGES]); setSel(0); return }
    let stale = false
    const t = setTimeout(async () => {
      const out: Hit[] = []
      try {
        const r = await api.get<{ kind: string; id: number; code: string; title: string }>(`resolve/?code=${encodeURIComponent(term)}`)
        out.push({ kind: r.kind === 'sample' ? 'sample' : 'entry', label: `${r.code} · ${r.title}`, sub: r.kind === 'sample' ? 'sample' : 'entry', to: r.kind === 'sample' ? `/s/${r.id}` : `/e/${r.id}` })
      } catch { /* not a code */ }
      try {
        const s = await api.get<{ entries: { id: number; code: string; title: string; author: string }[]; samples: { id: number; code: string; name: string }[];
          data: { id: number; sample: number | null; experiment: number | null; sample_code: string; name: string }[] }>(`search/?q=${encodeURIComponent(term)}`)
        s.entries.slice(0, 6).forEach(e => out.push({ kind: 'entry', label: `${e.code} · ${e.title}`, sub: e.author, to: `/e/${e.id}` }))
        s.samples.slice(0, 4).forEach(x => out.push({ kind: 'sample', label: `${x.code} · ${x.name}`, sub: 'sample', to: `/s/${x.id}` }))
        s.data.slice(0, 4).forEach(d => out.push({ kind: 'data', label: d.name, sub: d.sample_code, to: dataHref(d.id, d.sample, d.experiment) }))
      } catch { /* ignore */ }
      if (!stale) { const seen = new Set<string>(); setHits([...ps, ...out].filter(h => !seen.has(h.to) && seen.add(h.to))); setSel(0) }
    }, 180)
    return () => { stale = true; clearTimeout(t) }
  }, [q])
  const go = (h?: Hit) => { if (h) { onClose(); navigate(h.to) } }
  const icon = { entry: '📓', sample: '🧪', data: '📈', project: '📁', page: '↪' }
  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="card overlay-box jump" onMouseDown={e => e.stopPropagation()}>
        <input autoFocus value={q} placeholder="Code (BT-001-1), title, sample, file or project…" aria-label="Jump to"
          onChange={e => setQ(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setSel(s => Math.min(s + 1, hits.length - 1)) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setSel(s => Math.max(s - 1, 0)) }
            else if (e.key === 'Enter') { e.preventDefault(); go(hits[sel]) }
          }} />
        <ul className="jump-list">{hits.slice(0, 14).map((h, i) => (
          <li key={h.to} className={i === sel ? 'sel' : ''} onMouseEnter={() => setSel(i)} onMouseDown={() => go(h)}>
            <span>{icon[h.kind]}</span><span className="jump-label">{h.label}</span><span className="muted small">{h.sub}</span>
          </li>))}
          {!hits.length && <li className="muted small">Nothing found.</li>}
        </ul>
        <div className="muted small">↑ ↓ to choose · Enter to open · Esc to close · ? for all keys</div>
      </div>
    </div>
  )
}
