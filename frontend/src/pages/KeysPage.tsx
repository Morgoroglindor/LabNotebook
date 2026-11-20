import { useEffect, useState, type FormEvent } from 'react'
import { api, formatDate } from '../api'
import { useTitle } from '../identity'

interface Key { id: number; name: string; prefix: string; created_at: string; last_used_at: string | null; revoked_at: string | null }

/** Personal access keys: how LC viewer, Xpectra and Kekulex send files to the notebook in your name. */
export default function KeysPage() {
  const [keys, setKeys] = useState<Key[]>([])
  const [name, setName] = useState('')
  const [made, setMade] = useState<{ name: string; key: string } | null>(null)
  const [copied, setCopied] = useState(false)
  useTitle('Access keys')
  const load = () => api.get<Key[]>('keys/').then(setKeys)
  useEffect(() => { load() }, [])
  async function create(e: FormEvent) {
    e.preventDefault()
    const k = await api.post<Key & { key: string }>('keys/', { name })
    setMade({ name: k.name, key: k.key }); setName(''); setCopied(false); load()
  }
  return (
    <div className="page">
      <div className="page-head"><h1>Access keys</h1></div>
      <p className="muted">A key lets LC viewer, Xpectra and Kekulex send files and drawings to the notebook in your name (<b>File › Send to notebook</b>).
        Make one per computer; revoke it if the computer is lost or shared. The program asks for the notebook's address
        (<code>{location.origin}</code>) and the key once.</p>
      <form className="card row-form" onSubmit={create}>
        <label className="grow">Where it will be used<input value={name} onChange={e => setName(e.target.value)} placeholder="HPLC PC in room 214" /></label>
        <button className="primary" disabled={!name.trim()}>Make a key</button>
      </form>
      {made && (
        <div className="note">
          <b>Key for “{made.name}”</b> — copy it now: it is shown only once.
          <div className="key-show"><code>{made.key}</code>
            <button className="small" onClick={async () => { await navigator.clipboard.writeText(made.key); setCopied(true) }}>{copied ? 'Copied' : 'Copy'}</button></div>
        </div>
      )}
      <table className="list">
        <thead><tr><th>Name</th><th>Key</th><th>Made</th><th>Last used</th><th /></tr></thead>
        <tbody>{keys.map(k => (
          <tr key={k.id} className={k.revoked_at ? 'muted' : ''}>
            <td>{k.name}</td><td className="mono">{k.prefix}…</td><td className="muted">{formatDate(k.created_at)}</td>
            <td className="muted">{k.last_used_at ? formatDate(k.last_used_at) : 'never'}</td>
            <td style={{ textAlign: 'right' }}>{k.revoked_at ? <span className="muted small">revoked {formatDate(k.revoked_at)}</span>
              : <button className="small ghost" onClick={async () => { if (confirm(`Revoke the key “${k.name}”? Programs using it stop at once.`)) { await api.post(`keys/${k.id}/revoke/`, {}); load() } }}>Revoke</button>}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  )
}
