import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../api'
import { useTitle } from '../identity'

interface Item { id: number; code: string; title: string; status: string; project: number; project_code: string; day: string; signed: boolean; outcome: string
  author: { id: number; name: string } }

const COLORS = ['#3A3F47', '#F06A2A', '#1F7AE0', '#2E9E5B', '#9B59B6', '#C0392B', '#00838F', '#8D6E63']
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** The notebook as a calendar, like leafing through a paper notebook by date: each day's entries, coloured by person. */
export default function CalendarPage() {
  const [params, setParams] = useSearchParams()
  const today = new Date()
  const month = params.get('m') || ymd(today).slice(0, 7)
  const [items, setItems] = useState<Item[] | null>(null)
  const [person, setPerson] = useState<number | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [y, m] = month.split('-').map(Number)
  const first = new Date(y, m - 1, 1)
  useTitle(`Calendar · ${first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}`)
  useEffect(() => { setItems(null); api.get<{ entries: Item[] }>(`calendar/?month=${month}`).then(r => setItems(r.entries)) }, [month])

  const people = useMemo(() => [...new Map((items || []).map(i => [i.author.id, i.author.name])).entries()], [items])
  const color = (id: number) => COLORS[people.findIndex(p => p[0] === id) % COLORS.length]
  const byDay = useMemo(() => {
    const map = new Map<string, Item[]>()
    for (const i of items || []) if (person === null || i.author.id === person) map.set(i.day, [...(map.get(i.day) || []), i])
    return map
  }, [items, person])
  const go = (delta: number) => { const d = new Date(y, m - 1 + delta, 1); setParams({ m: ymd(d).slice(0, 7) }); setOpen(null) }
  const lead = (first.getDay() + 6) % 7                                   // weeks start on Monday
  const days = new Date(y, m, 0).getDate()
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)]
  while (cells.length % 7) cells.push(null)
  const weekdays = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString(undefined, { weekday: 'short' }))
  const openItems = open ? byDay.get(open) || [] : []

  return (
    <div className="page wide">
      <div className="page-head">
        <h1>{first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h1>
        <button className="small ghost" onClick={() => go(-1)} aria-label="Previous month">‹</button>
        <button className="small ghost" onClick={() => { setParams({}); setOpen(null) }}>Today</button>
        <button className="small ghost" onClick={() => go(1)} aria-label="Next month">›</button>
        <span className="muted small">{items ? `${items.length} entr${items.length === 1 ? 'y' : 'ies'}` : 'Loading…'}</span>
      </div>
      {people.length > 1 && <div className="row-actions">
        <button className={`small ${person === null ? 'primary' : 'ghost'}`} onClick={() => setPerson(null)}>Everyone</button>
        {people.map(([id, name]) => <button key={id} className={`small ${person === id ? 'primary' : 'ghost'}`} onClick={() => setPerson(person === id ? null : id)}>
          <i className="person-dot" style={{ background: color(id) }} />{name}</button>)}
      </div>}
      <div className="calendar">
        {weekdays.map(w => <div key={w} className="cal-head">{w}</div>)}
        {cells.map((d, i) => {
          if (d === null) return <div key={i} className="cal-day empty" />
          const key = `${month}-${String(d).padStart(2, '0')}`
          const list = byDay.get(key) || []
          return (
            <button key={i} className={`cal-day ${key === ymd(today) ? 'today' : ''} ${open === key ? 'open' : ''} ${list.length ? 'has' : ''}`}
              onClick={() => setOpen(open === key ? null : key)} disabled={!list.length}>
              <span className="cal-num">{d}</span>
              <span className="cal-entries">{list.slice(0, 4).map(e => <span key={e.id} className="cal-entry" style={{ borderColor: color(e.author.id) }}>{e.code}</span>)}
                {list.length > 4 && <span className="muted small">+{list.length - 4}</span>}</span>
            </button>
          )
        })}
      </div>
      {open && (
        <section className="card" style={{ marginTop: '1rem' }}>
          <h2 className="rule-title">{new Date(open + 'T12:00').toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</h2>
          <table className="list compact"><tbody>{openItems.map(e => (
            <tr key={e.id}>
              <td><Link className="code" to={`/e/${e.id}`}>{e.code}</Link></td><td><Link to={`/e/${e.id}`}>{e.title}</Link></td>
              <td className="small"><i className="person-dot" style={{ background: color(e.author.id) }} />{e.author.name}</td>
              <td className="small muted">{e.status}{e.signed ? ' · signed' : ''}{e.outcome ? ` · ${e.outcome}` : ''}</td>
            </tr>))}</tbody></table>
        </section>
      )}
    </div>
  )
}
