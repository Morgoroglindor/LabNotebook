import { diffWordsWithSpace } from 'diff'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, longDay, plainText, timeOf, type AuditEvent } from '../api'

// The trace of an entry, as eLabFTW's changelog: every action, who, when, and what changed. Text edits open a
// comparison of that version with the one before (word by word: removed struck through in red, added in green).

const LABEL: Record<string, string> = {
  'entry created': 'created the entry', 'title changed': 'renamed the entry', 'status changed': 'changed the status',
  'text edited': 'edited the text', 'drawing edited': 'edited the drawing', 'stoichiometry edited': 'edited the stoichiometry',
  'file attached': 'attached a file', 'file placed in text': 'placed a file in the text', 'file taken out of text': 'took a file out of the text',
  'data placed in text': 'placed data in the text', 'data taken out of text': 'took data out of the text',
  'sample created': 'added a sample', 'data file uploaded': 'uploaded a data file', 'data file read again': 'read a data file again',
  'file notes changed': 'changed the notes of a data file', signed: 'signed the entry (locked)', witnessed: 'witnessed the entry',
  'addendum added': 'added an addendum', restored: 'brought back an older version', repeated: 'repeated the entry',
  'archive made': 'made the signed archive', 'comment added': 'commented', 'comment resolved': 'resolved a comment',
  'witness requested': 'asked for a witness', 'procedure edited': 'edited the final procedure', 'procedure exported': 'exported the final procedure',
}
const ICON: Record<string, string> = { signed: '✍', witnessed: '👁', 'entry created': '✚', 'addendum added': '✚' }

function describe(e: AuditEvent) {
  if (LABEL[e.action]) return LABEL[e.action]
  if (e.action.startsWith('sample ') && e.action.endsWith(' changed')) return `changed the sample's ${e.action.split(' ')[1]}`
  return e.action
}

export function eventLine(e: AuditEvent, withCode = false) {
  const d = e.detail || {}
  const what = d.name || e.dataset_name || (e.sample_code && !e.action.startsWith('entry') ? e.sample_code : '')
  return (
    <>
      <b>{e.user?.name || 'system'}</b> {describe(e)}
      {withCode && e.experiment_code && <> in <span className="code">{e.experiment_code}</span></>}
      {what && <> · <span className="muted">{what}</span></>}
      {'from' in d && (
        <div className="change">
          <span className="old">{String(d.from || '∅')}</span> → <span className="new">{String(d.to || '∅')}</span>
        </div>
      )}
    </>
  )
}

export default function HistoryPanel({ experimentId, onClose, refreshKey, onRestored }: { experimentId: number; onClose: () => void; refreshKey: number; onRestored?: () => void }) {
  const [events, setEvents] = useState<AuditEvent[] | null>(null)
  const [compare, setCompare] = useState<number | null>(null)
  const [filter, setFilter] = useState<'all' | 'text' | 'files' | 'signatures'>('all')
  useEffect(() => { api.get<AuditEvent[]>(`experiments/${experimentId}/history/`).then(setEvents) }, [experimentId, refreshKey])

  const shown = (events || []).filter(e => filter === 'all'
    || (filter === 'text' && /title|status|text|drawing|stoich/.test(e.action))
    || (filter === 'files' && /file|data|sample/.test(e.action))
    || (filter === 'signatures' && /signed|witnessed|addendum/.test(e.action)))
  const days = new Map<string, AuditEvent[]>()
  shown.forEach(e => { const k = new Date(e.at).toDateString(); days.set(k, [...(days.get(k) || []), e]) })

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="drawer" onClick={e => e.stopPropagation()}>
        <div className="section-head">
          <h2 className="rule-title">History of this entry</h2>
          <button className="icon" onClick={onClose} title="Close">✕</button>
        </div>
        <p className="muted small" style={{ marginTop: 0 }}>Every change is kept: who, when, and what it was before. Nothing here can be edited or deleted.</p>
        <div className="tabs" style={{ margin: '.3rem 0 .6rem' }}>
          {(['all', 'text', 'files', 'signatures'] as const).map(f => (
            <button key={f} className={filter === f ? 'tab active' : 'tab'} onClick={() => setFilter(f)}>{f[0].toUpperCase() + f.slice(1)}</button>
          ))}
        </div>
        {events === null ? <p className="muted">Loading…</p> : [...days.entries()].map(([day, evs]) => (
          <div key={day} className="history-day">
            <div className="history-date">{longDay(evs[0].at)}</div>
            <ul className="history">
              {evs.map(e => (
                <li key={e.id}>
                  <span className="when">{timeOf(e.at)}</span>
                  <span className="dot">{ICON[e.action] || '•'}</span>
                  <div className="what">
                    {eventLine(e)}
                    {e.sample && e.action !== 'sample created' && <> · <Link to={`/s/${e.sample}${e.dataset ? `?d=${e.dataset}` : ''}`}>open</Link></>}
                    {e.version != null && e.version > 1 && /text|drawing|stoich|title|status|placed|taken/.test(e.action) && (
                      <> · <button className="link small" onClick={() => setCompare(compare === e.id ? null : e.id)}>
                        {compare === e.id ? 'hide changes' : `compare v${e.version - 1} → v${e.version}`}</button></>
                    )}
                    {compare === e.id && e.version != null && <VersionDiff experimentId={experimentId} version={e.version} onRestored={onRestored} />}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </aside>
    </div>
  )
}

interface Version { version: number; title: string; status: string; body: any; smiles: string; stoich: any; saved_at: string; saved_by: { name: string } | null; changes: string[] }

function VersionDiff({ experimentId, version, onRestored }: { experimentId: number; version: number; onRestored?: () => void }) {
  const [restoring, setRestoring] = useState(false)
  const [pair, setPair] = useState<[Version, Version] | null>(null)
  useEffect(() => {
    Promise.all([version - 1, version].map(v => api.get<Version>(`experiments/${experimentId}/versions/?version=${v}`))).then(([a, b]) => setPair([a, b]))
  }, [experimentId, version])
  const parts = useMemo(() => {
    if (!pair) return null
    const [a, b] = pair
    const text = (v: Version) => `${v.title}\n[status: ${v.status}]\n\n${plainText(v.body)}\n\n[structures: ${v.smiles || '—'}]`
    return diffWordsWithSpace(text(a), text(b))
  }, [pair])
  if (!parts) return <div className="muted small">Loading the two versions…</div>
  const added = parts.filter(p => p.added).reduce((n, p) => n + p.value.trim().split(/\s+/).filter(Boolean).length, 0)
  const removed = parts.filter(p => p.removed).reduce((n, p) => n + p.value.trim().split(/\s+/).filter(Boolean).length, 0)
  return (
    <div className="diff">
      <div className="muted small" style={{ marginBottom: '.3rem' }}>
        v{version - 1} → v{version} · {pair![1].changes.join(', ') || 'no field changed'} · <span className="add">+{added}</span> <span className="del">−{removed}</span> words
        {JSON.stringify(pair![0].stoich) !== JSON.stringify(pair![1].stoich) && ' · stoichiometry values changed'}
        {onRestored && <> · <button className="link small" disabled={restoring} title="Its text, drawing, stoichiometry, procedure and title become the next version; nothing is erased"
          onClick={async () => {
            if (!confirm(`Bring back version ${version - 1}? It becomes the next version; the later ones stay in the history.`)) return
            setRestoring(true); await api.post(`experiments/${experimentId}/restore/`, { version: version - 1 }); onRestored()
          }}>bring back v{version - 1}</button></>}
      </div>
      <pre>{parts.map((p, i) => p.added ? <ins key={i}>{p.value}</ins> : p.removed ? <del key={i}>{p.value}</del>
        : <span key={i}>{p.value.length > 400 ? `${p.value.slice(0, 160)} … ${p.value.slice(-160)}` : p.value}</span>)}</pre>
    </div>
  )
}
