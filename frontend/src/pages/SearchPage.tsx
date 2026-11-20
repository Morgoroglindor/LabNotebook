import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../api'
import { useTitle } from '../identity'

// One search over everything one can see: entries (title, text, structures), samples, files placed in entries, and
// instrument files, with filters on their results:
//   purity>95   main HPLC peak above 95 % of the area     rt:21.1   main peak at 21.1 ± 0.2 min
//   lmax:480    UV-vis maximum at 480 ± 5 nm (or 470-490)  em:594    fluorescence emission maximum

interface Results {
  entries: { id: number; code: string; title: string; created_at: string; author: string; snippet: string; locked: boolean }[]
  samples: { id: number; code: string; name: string; smiles: string }[]
  data: { id: number; sample: number; sample_code: string; name: string; technique: string; main_rt: number | null; purity: number | null; lambda_max: number | null }[]
  files: { id: number; name: string; experiment: number; code: string; is_image: boolean }[]
  filters: string[]
}

function Mark({ text, words }: { text: string; words: string[] }) {
  if (!words.length) return <>{text}</>
  const re = new RegExp(`(${words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi')
  return <>{text.split(re).map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : p))}</>
}

export default function SearchPage() {
  const [params] = useSearchParams()
  const q = params.get('q') || ''
  const [r, setR] = useState<Results | null>(null)
  useTitle(q ? `Search: ${q}` : 'Search')
  useEffect(() => { setR(null); if (q.trim()) api.get<Results>(`search/?q=${encodeURIComponent(q)}`).then(setR) }, [q])
  const words = q.replace(/\b(purity|area|lmax|λmax|rt|em)\s*(>=|<=|>|<|:|=)\s*[\d.,-]+/gi, ' ').split(/\s+/).filter(Boolean)
  const total = r ? r.entries.length + r.samples.length + r.data.length + r.files.length : 0

  return (
    <div className="page">
      <div className="page-head"><h1>Search</h1>{r && <span className="muted small">{total} result{total === 1 ? '' : 's'} for “{q}”</span>}</div>
      <p className="muted small" style={{ marginTop: 0 }}>Words search titles, notebook text, structures (SMILES, InChIKey), samples and file names. Filters on results:
        <code> purity&gt;95</code> · <code>rt:21.1</code> · <code>lmax:480</code> · <code>lmax:470-490</code> · <code>em:594</code></p>
      {!q.trim() ? <div className="empty">Type in the search box at the top.</div> : r === null ? <p className="muted">Searching…</p> : total === 0 ? <div className="empty">Nothing found.</div> : (
        <>
          {r.entries.length > 0 && <section className="card"><h2 className="rule-title">Entries</h2>
            <ul className="results">{r.entries.map(e => (
              <li key={e.id}><Link to={`/e/${e.id}`}><span className="code">{e.code}</span> <b><Mark text={e.title} words={words} /></b></Link>
                <span className="muted small"> · {e.author} · {new Date(e.created_at).toLocaleDateString()}{e.locked ? ' · ✍ signed' : ''}</span>
                {e.snippet && <div className="snippet"><Mark text={e.snippet} words={words} /></div>}</li>))}</ul></section>}
          {r.data.length > 0 && <section className="card"><h2 className="rule-title">Instrument data</h2>
            <table className="list compact"><thead><tr><th>File</th><th>Sample</th><th>Main peak</th><th>Area %</th><th>λmax</th></tr></thead>
              <tbody>{r.data.map(d => (
                <tr key={d.id}><td><span className={`app-dot ${d.technique === 'lc' ? 'lc' : 'xp'}`} /><Link to={`/s/${d.sample}?d=${d.id}`}><Mark text={d.name} words={words} /></Link></td>
                  <td><span className="code">{d.sample_code}</span></td><td>{d.main_rt != null ? `${d.main_rt.toFixed(2)} min` : ''}</td>
                  <td>{d.purity != null ? d.purity.toFixed(1) : ''}</td><td>{d.lambda_max != null ? `${d.lambda_max.toFixed(0)} nm` : ''}</td></tr>))}</tbody></table>
            {r.filters.length > 0 && <p className="muted small" style={{ marginBottom: 0 }}>Filtered by {r.filters.join(', ')}</p>}</section>}
          {r.samples.length > 0 && <section className="card"><h2 className="rule-title">Samples</h2>
            <ul className="results">{r.samples.map(s => <li key={s.id}><Link to={`/s/${s.id}`}><span className="code">{s.code}</span> <Mark text={s.name} words={words} /></Link>
              {s.smiles && <span className="mono small muted"> · {s.smiles}</span>}</li>)}</ul></section>}
          {r.files.length > 0 && <section className="card"><h2 className="rule-title">Files in entries</h2>
            <ul className="results">{r.files.map(f => <li key={f.id}>{f.is_image ? '🖼' : '📎'} <a href={`/api/attachments/${f.id}/download/`}><Mark text={f.name} words={words} /></a>
              <span className="muted small"> · in <Link to={`/e/${f.experiment}`} className="code">{f.code}</Link></span></li>)}</ul></section>}
        </>
      )}
    </div>
  )
}
