import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, ApiError, type Experiment } from '../api'
import { useAuth } from '../auth'
import { useDictation } from '../dictation'
import { useTitle } from '../identity'
import { track } from '../telemetry'
import { addTimer, duration, left, removeTimer, useNow } from '../timers'

type N = { type: string; attrs?: Record<string, any>; content?: N[]; text?: string }
type Path = number[]

/** Every node of the entry's text of a kind, with where it is (a path of child indexes). */
function find(doc: N, kind: string): { n: N; path: Path }[] {
  const out: { n: N; path: Path }[] = []
  const walk = (n: N, path: Path) => { if (n.type === kind) out.push({ n, path }); (n.content || []).forEach((c, i) => walk(c, [...path, i])) }
  walk(doc, [])
  return out
}
function setAt(doc: N, path: Path, attrs: Record<string, any>): N {
  if (!path.length) return { ...doc, attrs: { ...doc.attrs, ...attrs } }
  const [i, ...rest] = path
  return { ...doc, content: (doc.content || []).map((c, j) => (j === i ? setAt(c, rest, attrs) : c)) }
}
const textOf = (n: N): string => (n.text || '') + (n.content || []).map(textOf).join(' ')

/** Bench mode: the entry on a phone at the bench, with big buttons for what is done there, gloves on: its timers,
 *  its checklist, a photo, a quick note (typed or spoken). Each change is saved at once, as in the full page. */
export default function BenchPage() {
  const { id } = useParams()
  const { user } = useAuth()
  const [exp, setExp] = useState<Experiment | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const photo = useRef<HTMLInputElement>(null)
  const now = useNow()
  useTitle(exp && `Bench · ${exp.code}`)
  const load = () => api.get<Experiment>(`experiments/${id}/`).then(setExp).catch(e => setError(e.message))
  useEffect(() => { load(); track('bench mode') }, [id])  // eslint-disable-line react-hooks/exhaustive-deps
  const dict = useDictation(t => setNote(n => (n ? `${n} ${t}` : t)))

  async function saveBody(body: N, what: string) {
    if (!exp) return
    setBusy(what); setError('')
    try {
      const e = await api.patch<Experiment>(`experiments/${exp.id}/`, { body, base_version: exp.version })
      setExp(e)
    } catch (err) {
      setError(err instanceof ApiError && err.status === 409 ? 'Someone saved the entry meanwhile: loaded again, try once more.' : (err as Error).message)
      load()
    } finally { setBusy('') }
  }
  if (error && !exp) return <div className="page"><p className="error">{error}</p></div>
  if (!exp) return <div className="page muted">Loading…</div>
  const doc = (exp.body || { type: 'doc', content: [] }) as N
  const timers = find(doc, 'timer'), tasks = find(doc, 'taskItem')
  const time = () => new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  const append = (nodes: N[]) => ({ ...doc, content: [...(doc.content || []), ...nodes] })

  async function addNote() {
    if (!note.trim()) return
    await saveBody(append([{ type: 'paragraph', content: [{ type: 'text', text: `${time()} `, marks: [{ type: 'bold' } as any] } as N, { type: 'text', text: note.trim() }] }]), 'Saving the note…')
    setNote('')
  }
  async function addPhoto(files: FileList | null) {
    const f = files?.[0]
    if (!f) return
    setBusy('Uploading the photo…')
    try {
      const fd = new FormData()
      fd.append('experiment', String(exp!.id))
      fd.append('file', /^image\.(jpe?g|png)$/i.test(f.name) ? new File([f], `photo_${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.${f.name.split('.').pop()}`, { type: f.type }) : f)
      const a = await api.post<{ id: number; original_name: string; content_type: string; size: number }>('attachments/', fd)
      await saveBody(append([{ type: 'fileEmbed', attrs: { id: a.id, name: a.original_name, contentType: a.content_type, size: a.size } }, { type: 'paragraph' }]), 'Placing the photo…')
    } catch (e) { setError((e as Error).message); setBusy('') }
  }
  return (
    <div className="bench">
      <div className="bench-head"><Link to={`/e/${exp.id}`} className="small">← full page</Link>
        <span className="code">{exp.code}</span><span className="bench-title">{exp.title}</span></div>
      {exp.locked && <p className="note small">Signed: read only.</p>}
      {error && <p className="error small">{error}</p>}
      {busy && <p className="muted small">{busy}</p>}

      {timers.length > 0 && <section><h2>Timers</h2>{timers.map(({ n, path }) => {
        const a = n.attrs || {}
        const start = a.startedAt ? new Date(a.startedAt).getTime() : null
        const end = start !== null ? start + a.minutes * 60000 : null
        const running = end !== null && !a.stoppedAt && now < end
        return (
          <div key={path.join('.')} className={`bench-row ${running ? 'running' : ''}`}>
            <span className="bench-label">⏱ {a.label} · {duration(a.minutes)}</span>
            {start === null ? <button className="bench-btn primary" disabled={exp.locked || !!busy} onClick={() => {
              const tid = a.id || Math.random().toString(36).slice(2, 10), at = new Date()
              addTimer({ id: tid, label: a.label, ends: at.getTime() + a.minutes * 60000, path: `/e/${exp.id}`, entry: exp.code })
              track('timer start')
              saveBody(setAt(doc, path, { id: tid, startedAt: at.toISOString(), stoppedAt: null, by: user?.name || '' }), 'Starting…')
            }}>Start</button>
              : running ? <><span className="bench-left">{left(end! - now)}</span>
                  <button className="bench-btn" disabled={exp.locked || !!busy} onClick={() => { removeTimer(a.id); saveBody(setAt(doc, path, { stoppedAt: new Date().toISOString() }), 'Stopping…') }}>Stop</button></>
              : <span className="muted small">done {new Date(a.stoppedAt || end!).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</span>}
          </div>)
      })}</section>}

      {tasks.length > 0 && <section><h2>Checklist</h2>{tasks.map(({ n, path }) => {
        const a = n.attrs || {}
        return (
          <button key={path.join('.')} className={`bench-row bench-task ${a.checked ? 'done' : ''}`} disabled={exp.locked || !!busy}
            onClick={() => saveBody(setAt(doc, path, a.checked ? { checked: false, checkedAt: null, by: '' } : { checked: true, checkedAt: new Date().toISOString(), by: user?.name || '' }), 'Saving…')}>
            <span className="bench-check">{a.checked ? '☑' : '☐'}</span><span className="bench-label">{textOf(n)}</span>
            {a.checkedAt && <span className="muted small">{new Date(a.checkedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</span>}
          </button>)
      })}</section>}

      {!exp.locked && <section><h2>Note</h2>
        <textarea className="bench-note" rows={3} value={note} onChange={e => setNote(e.target.value)} placeholder="Colour changed to deep red; TLC: product spot appears…" />
        <div className="bench-buttons">
          {dict.available && <button className={`bench-btn ${dict.listening ? 'listening' : ''}`} onClick={dict.toggle}>{dict.listening ? '■ Stop' : '🎤 Speak'}</button>}
          <button className="bench-btn primary" disabled={!note.trim() || !!busy} onClick={addNote}>Add the note ({time()})</button>
          <button className="bench-btn" disabled={!!busy} onClick={() => photo.current?.click()}>📷 Photo</button>
          <input ref={photo} type="file" accept="image/*" capture="environment" hidden onChange={e => { addPhoto(e.target.files); e.target.value = '' }} />
        </div>
        {!dict.available && <p className="muted small">Dictation can be turned on in Your account.</p>}
      </section>}
      {!timers.length && !tasks.length && <p className="muted small">This entry has no timers or checklist yet: add them in the full page (⏱ Timer, ☑ Checklist), then use them here.</p>}
    </div>
  )
}
