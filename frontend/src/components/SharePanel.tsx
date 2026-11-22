import { useEffect, useState } from 'react'
import { api, formatDate } from '../api'
import { track } from '../telemetry'

interface Link { id: number; prefix: string; note: string; created_by: string; created_at: string; expires_at: string; revoked_at: string | null
  views: number; last_viewed_at: string | null; active: boolean }

/** A read-only link to this entry for someone without an account (a supervisor or collaborator elsewhere): only this
 *  page, its images and its samples' key results; it works until its date, or until stopped here. */
export default function SharePanel({ experimentId, canShare, onClose }: { experimentId: number; canShare: boolean; onClose: () => void }) {
  const [links, setLinks] = useState<Link[]>([])
  const [days, setDays] = useState(7)
  const [note, setNote] = useState('')
  const [made, setMade] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const load = () => api.get<Link[]>(`experiments/${experimentId}/shares/`).then(setLinks)
  useEffect(() => { load() }, [experimentId])              // eslint-disable-line react-hooks/exhaustive-deps
  async function make() {
    setError('')
    try {
      const r = await api.post<Link & { token: string }>(`experiments/${experimentId}/share/`, { days, note })
      setMade(`${location.origin}/shared/${r.token}`); setCopied(false); setNote(''); load(); track('share link')
    } catch (e) { setError((e as Error).message) }
  }
  return (
    <div className="overlay" onClick={onClose}>
      <div className="card overlay-box share-panel" onClick={e => e.stopPropagation()}>
        <div className="section-head"><h2 className="rule-title">Share this entry, read only</h2><button className="small ghost" onClick={onClose}>Close</button></div>
        <p className="small muted" style={{ marginTop: 0 }}>Anyone with the link sees this page (text, images, conditions, the key results of its samples) and nothing
          else of the notebook, without an account. Instrument files are not included.</p>
        {!canShare && <p className="muted small">Share links are made by the project's members who write in it (not by undergraduates or visitors).</p>}
        {canShare && <div className="share-make">
          <label>For whom (a note for you)<input value={note} onChange={e => setNote(e.target.value)} placeholder="Prof. Souza (UFRJ)" /></label>
          <label>Works for<select value={days} onChange={e => setDays(Number(e.target.value))}>
            {[1, 7, 30, 90].map(d => <option key={d} value={d}>{d === 1 ? '1 day' : `${d} days`}</option>)}</select></label>
          <button className="primary" onClick={make}>Make a link</button>
        </div>}
        {error && <p className="error small">{error}</p>}
        {made && <div className="note"><b>The link</b> — copy it now: it is shown only once.
          <div className="key-show"><code>{made}</code><button className="small" onClick={async () => { await navigator.clipboard.writeText(made); setCopied(true) }}>{copied ? 'Copied' : 'Copy'}</button></div></div>}
        {links.length > 0 && <table className="list compact"><thead><tr><th>For</th><th>Made</th><th>Until</th><th>Opened</th><th /></tr></thead>
          <tbody>{links.map(l => (
            <tr key={l.id} className={l.active ? '' : 'muted'}>
              <td>{l.note || <span className="muted">—</span>}<div className="muted small">{l.created_by}</div></td>
              <td className="small">{formatDate(l.created_at)}</td>
              <td className="small">{l.revoked_at ? `stopped ${formatDate(l.revoked_at)}` : formatDate(l.expires_at)}</td>
              <td className="small">{l.views}×{l.last_viewed_at && <div className="muted">last {formatDate(l.last_viewed_at)}</div>}</td>
              <td>{l.active && canShare && <button className="small ghost" onClick={async () => { await api.post(`shares/${l.id}/revoke/`, {}); load() }}>Stop</button>}</td>
            </tr>))}</tbody></table>}
      </div>
    </div>
  )
}
