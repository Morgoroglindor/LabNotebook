import QRCode from 'qrcode'
import { useEffect, useState, type FormEvent } from 'react'
import { useAuth } from '../auth'
import { supervised, api, formatDate } from '../api'
import { useTitle } from '../identity'
import { dictationOn, dictationSupported, setDictation } from '../dictation'
import { PALETTES, setPalette, usePalette } from '../palettes'
import { useDark } from '../theme'

interface Key { id: number; name: string; prefix: string; created_at: string; last_used_at: string | null; revoked_at: string | null; expires_at: string | null }

/** Personal access keys: how LC viewer, Xpectra and Kekulex send files to the notebook in your name. */
export default function KeysPage() {
  const [keys, setKeys] = useState<Key[]>([])
  const [name, setName] = useState('')
  const [made, setMade] = useState<{ name: string; key: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const { user } = useAuth()
  useTitle('Your account')
  const load = () => api.get<Key[]>('keys/').then(setKeys)
  useEffect(() => { load() }, [])
  async function create(e: FormEvent) {
    e.preventDefault()
    const k = await api.post<Key & { key: string }>('keys/', { name })
    setMade({ name: k.name, key: k.key }); setName(''); setCopied(false); load()
  }
  return (
    <div className="page">
      <div className="page-head"><h1>{user?.name}</h1><span className="muted mono">{user?.username}</span></div>
      <PasswordForm />
      <TwoStep />
      <Colours />
      <Dictation />
      <h2 className="rule-title" style={{ marginTop: '1.4rem' }}>Access keys</h2>
      {supervised(user) ? <p className="muted">Undergraduates and visitors do not connect the desktop programs (LC viewer, Xpectra, Kekulex) with a key:
        upload your files on the sample's page instead, or ask a graduate student to send them.</p> : <>
      <p className="muted">A key lets LC viewer, Xpectra and Kekulex send files and drawings to the notebook in your name (<b>File › Send to notebook</b>).
        Make one per computer; revoke it if the computer is lost or shared. A key works for a year; an administrator resetting your password or two-step login also stops your keys. The program asks for the notebook's address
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
        <thead><tr><th>Name</th><th>Key</th><th>Made</th><th>Last used</th><th>Works until</th><th /></tr></thead>
        <tbody>{keys.map(k => (
          <tr key={k.id} className={k.revoked_at ? 'muted' : ''}>
            <td>{k.name}</td><td className="mono">{k.prefix}…</td><td className="muted">{formatDate(k.created_at)}</td>
            <td className="muted">{k.last_used_at ? formatDate(k.last_used_at) : 'never'}</td>
            <td className={k.expires_at && new Date(k.expires_at) < new Date() ? 'error' : 'muted'}>{k.expires_at ? formatDate(k.expires_at) : ''}</td>
            <td style={{ textAlign: 'right' }}>{k.revoked_at ? <span className="muted small">revoked {formatDate(k.revoked_at)}</span>
              : <button className="small ghost" onClick={async () => { if (confirm(`Revoke the key “${k.name}”? Programs using it stop at once.`)) { await api.post(`keys/${k.id}/revoke/`, {}); load() } }}>Revoke</button>}</td>
          </tr>
        ))}</tbody>
      </table>
      </>}
    </div>
  )
}

/** Change your own password (a first password from an administrator, or any time). */
function PasswordForm() {
  const [old, setOld] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  async function save(e: FormEvent) {
    e.preventDefault()
    if (next !== again) { setMsg({ ok: false, text: 'The two new passwords are not the same.' }); return }
    try {
      await api.post('auth/password/', { old_password: old, new_password: next })
      setOld(''); setNext(''); setAgain(''); setMsg({ ok: true, text: 'Password changed.' })
    } catch (err) { setMsg({ ok: false, text: (err as Error).message }) }
  }
  return (
    <form className="card password-form" onSubmit={save}>
      <h2 className="rule-title">Password</h2>
      <div className="account-fields">
        <label>Current password<input type="password" autoComplete="current-password" value={old} onChange={e => setOld(e.target.value)} required /></label>
        <label>New password<input type="password" autoComplete="new-password" value={next} onChange={e => setNext(e.target.value)} required minLength={8} /></label>
        <label>New password again<input type="password" autoComplete="new-password" value={again} onChange={e => setAgain(e.target.value)} required /></label>
      </div>
      <div><button className="primary" disabled={!old || !next || !again}>Change password</button>
        <span className="muted small"> At least 8 characters, not a common password, not like your name.</span></div>
      {msg && <p className={msg.ok ? 'ok small' : 'error small'}>{msg.text}</p>}
    </form>
  )
}

/** Two-step login: after the password, a 6-digit code from an authenticator app on the phone. Recommended for
 *  administrators, since the notebook can be reached from the internet. */
function TwoStep() {
  const [st, setSt] = useState<{ enabled: boolean; enabled_at: string | null; recovery_left: number } | null>(null)
  const [setup, setSetup] = useState<{ secret: string; qr: string } | null>(null)
  const [code, setCode] = useState('')
  const [codes, setCodes] = useState<string[] | null>(null)
  const [msg, setMsg] = useState('')
  const load = () => api.get<typeof st>('auth/two-factor/').then(setSt)
  useEffect(() => { load() }, [])
  async function start() {
    setMsg('')
    const r = await api.post<{ secret: string; uri: string }>('auth/two-factor/', {})
    setSetup({ secret: r.secret, qr: await QRCode.toDataURL(r.uri, { margin: 1, width: 220 }) }); setCode('')
  }
  async function confirmCode(e: FormEvent) {
    e.preventDefault(); setMsg('')
    try {
      const r = await api.post<{ recovery_codes: string[] }>('auth/two-factor/', { code })
      setCodes(r.recovery_codes); setSetup(null); load()
    } catch (err) { setMsg((err as Error).message) }
  }
  async function off() {
    const password = prompt('Your password, to turn two-step login off:')
    if (!password) return
    try { await api.del('auth/two-factor/', { password }); setCodes(null); load() } catch (err) { alert((err as Error).message) }
  }
  if (!st) return null
  return (
    <section className="card password-form">
      <h2 className="rule-title">Two-step login {st.enabled && <span className="chip accent">on</span>}</h2>
      {codes && (
        <div className="note">
          <b>Two-step login is on.</b> Keep these recovery codes somewhere safe (printed, or in a password manager): each one
          logs you in once if the phone is lost. They are shown only now.
          <pre className="recovery-codes">{codes.join('\n')}</pre>
          <button className="small" onClick={() => navigator.clipboard.writeText(codes.join('\n'))}>Copy</button>{' '}
          <button className="small ghost" onClick={() => setCodes(null)}>I kept them</button>
        </div>
      )}
      {st.enabled ? (
        <p className="small">On since {formatDate(st.enabled_at!)}: logging in asks for the code from your authenticator app after the password.
          {' '}{st.recovery_left} recovery code{st.recovery_left === 1 ? '' : 's'} left. <button className="small ghost" onClick={off}>Turn off</button></p>
      ) : setup ? (
        <form className="twostep-setup" onSubmit={confirmCode}>
          <img src={setup.qr} alt="QR code for the authenticator app" width={220} height={220} />
          <div>
            <ol className="small">
              <li>Open an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, Aegis, 1Password …).</li>
              <li>Add an account by scanning this code (or type the key: <code className="mono">{setup.secret.replace(/(.{4})/g, '$1 ').trim()}</code>).</li>
              <li>Type the 6-digit code it shows:</li>
            </ol>
            <input value={code} onChange={e => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" placeholder="123 456" className="code-input" autoFocus />
            {' '}<button className="primary" disabled={code.replace(/\D/g, '').length !== 6}>Turn on</button>
            {' '}<button type="button" className="ghost" onClick={() => setSetup(null)}>Cancel</button>
            {msg && <p className="error small">{msg}</p>}
          </div>
        </form>
      ) : (
        <p className="small">Off. With it on, a stolen or guessed password is not enough to log in: the notebook also asks for a code from your phone.
          Recommended for administrators. <button className="small primary" onClick={start}>Set it up</button></p>
      )}
    </section>
  )
}

/** Dictation (🎤 in the editor and in bench mode): off until turned on, because the browser's speech service hears it. */
function Dictation() {
  const [on, setOn] = useState(dictationOn())
  if (!dictationSupported()) return null
  return (
    <section className="card password-form">
      <h2 className="rule-title">Dictation</h2>
      <label className="inline check"><input type="checkbox" checked={on} onChange={e => { setDictation(e.target.checked); setOn(e.target.checked) }} />
        {' '}Speak into entries (🎤 in the editor and in bench mode)</label>
      <p className="muted small" style={{ margin: 0 }}>Uses this browser's speech recognition: the sound goes to its maker's service (Google for Chrome and Edge, Apple for Safari)
        to be turned into text. The notebook only receives the text. Set on this device only.</p>
    </section>
  )
}

/** The notebook's colours: 20 palettes, each in a light and a dark version (kept on this device). */
function Colours() {
  const current = usePalette()
  const dark = useDark()
  return (
    <section className="card password-form">
      <h2 className="rule-title">Colours</h2>
      <div className="palettes" role="radiogroup" aria-label="Colour palette">
        {PALETTES.map(p => {
          const t = dark ? p.dark : p.light
          return (
            <button key={p.id} type="button" role="radio" aria-checked={current === p.id} className={`palette ${current === p.id ? 'on' : ''}`}
              onClick={() => setPalette(p.id)} title={p.name}>
              <span className="palette-swatches"><i style={{ background: t.accent }} /><i style={{ background: t.accent2 }} /><i style={{ background: t.link }} /></span>
              <span className="palette-name">{p.name}</span>
            </button>)
        })}
      </div>
      <p className="muted small" style={{ margin: 0 }}>Each has a light and a dark version (the ◐ button switches). Set on this device only; the
        LC viewer and Xpectra pages keep those programs' colours.</p>
    </section>
  )
}
