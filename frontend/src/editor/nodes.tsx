// Blocks that live in the text of an entry, as on a paper page:
//   fileEmbed     a file placed in the text: an image shows in the page, any other file is a card to open / download
//   datasetEmbed  an uploaded instrument file with its plot and key result, opening in LC viewer / Xpectra
//   dateStamp     "Thursday, 20 November 2026 · Ana": where the work of a new day starts (a date insert)
//   timer         ⏱ "Reflux · 3 h": started from the entry, counts down (also in the top bar), records start and end
// The nodes only hold ids; the files themselves are kept by the server and never change.
import { mergeAttributes, Node, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, dataHref, formatSize, type Dataset } from '../api'
import Chart from '../components/Chart'
import { programOf } from '../components/DatasetView'
import { figColors, useDark } from '../theme'
import { addTimer, duration, left, removeTimer, useNow } from '../timers'
import { MarkupDialog, setAttrs } from './blocks'
import { track } from '../telemetry'

const fileIcon = (name: string, type: string) => {
  const ext = name.split('.').pop()?.toLowerCase() || ''
  if (type.startsWith('image/')) return '🖼'
  if (ext === 'pdf') return '📕'
  if (['xls', 'xlsx', 'csv', 'ods'].includes(ext)) return '📊'
  if (['doc', 'docx', 'odt', 'txt', 'md'].includes(ext)) return '📄'
  return '📎'
}

function FileView({ node, selected, editor, getPos }: NodeViewProps) {
  const { id, name, contentType, size } = node.attrs as { id: number; name: string; contentType: string; size: number }
  const url = `/api/attachments/${id}/download/`
  const image = (contentType || '').startsWith('image/')
  const [marking, setMarking] = useState(false)
  const experimentId = (editor.storage as any)?.entry?.experimentId as number | undefined
  async function saveMarked(blob: Blob) {                 // a new file next to the original, which stays in the entry
    const base = name.replace(/\.[^.]+$/, '').replace(/ \(marked( \d+)?\)$/, '')
    const fd = new FormData()
    fd.append('experiment', String(experimentId))
    fd.append('file', new File([blob], `${base} (marked).jpg`, { type: 'image/jpeg' }))
    const a = await api.post<{ id: number; original_name: string; content_type: string; size: number }>('attachments/', fd)
    setAttrs(editor, getPos, node, { id: a.id, name: a.original_name, contentType: a.content_type, size: a.size })
    setMarking(false)
    track('photo mark-up')
  }
  return (
    <NodeViewWrapper className={`embed file-embed ${selected ? 'selected' : ''}`} data-drag-handle>
      {image ? (
        <figure>
          <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={name} loading="lazy" /></a>
          <figcaption>{name} · {formatSize(size || 0)} · <a href={`${url}?download=1`}>download</a>
            {editor.isEditable && experimentId && <> · <button type="button" className="link small" contentEditable={false} onClick={() => setMarking(true)}
              title="Draw arrows, circles and text on the photo (saved as a new image; the original stays in the entry's files)">✎ mark up</button></>}</figcaption>
          {marking && <MarkupDialog src={url} onSave={saveMarked} onClose={() => setMarking(false)} />}
        </figure>
      ) : (
        <a className="file-chip" href={`${url}?download=1`} contentEditable={false}>
          <span className="icon">{fileIcon(name, contentType || '')}</span>
          <span><b>{name}</b><br /><span className="muted small">{formatSize(size || 0)} · click to download</span></span>
        </a>
      )}
    </NodeViewWrapper>
  )
}

const cache = new Map<number, Promise<Dataset>>()

function DatasetCard({ node, selected }: NodeViewProps) {
  const id = node.attrs.id as number
  const [d, setD] = useState<Dataset | null>(null)
  const [error, setError] = useState('')
  const dark = useDark()
  useEffect(() => {
    if (!cache.has(id)) cache.set(id, api.get<Dataset>(`datasets/${id}/`))
    cache.get(id)!.then(setD).catch(e => setError(e.message))
  }, [id])
  if (error) return <NodeViewWrapper className="embed data-embed"><span className="error small">Data file {node.attrs.name}: {error}</span></NodeViewWrapper>
  if (!d) return <NodeViewWrapper className="embed data-embed muted small">{node.attrs.name || 'Data file'}…</NodeViewWrapper>
  const prog = programOf(d)
  const plot = d.preview?.plots?.[0]
  const c = figColors(dark)
  const s = d.summary
  const line = s.kind === 'chromatogram' && s.main_peak ? `${s.peak_count} peaks · main ${s.main_peak.rt.toFixed(2)} min, ${s.main_peak.area_pct.toFixed(1)} % area at ${s.channel_nm ?? 'TIC'} nm`
    : s.kind === 'spectra' ? (s.count === 1 && s.traces?.[0]?.lambda_max ? `λmax ${s.traces[0].lambda_max.toFixed(1)} nm` : `${s.count} spectra`) : d.technique_label
  return (
    <NodeViewWrapper className={`embed data-embed ${prog ? `app-${prog}` : ''} ${selected ? 'selected' : ''}`} data-drag-handle>
      <div className="data-head" contentEditable={false}>
        <span className="program-icon">{prog === 'lc' ? 'LC' : prog === 'xp' ? 'X' : '?'}</span>
        <span><b>{d.original_name}</b> <span className="muted small">· {d.label} · {d.technique_label}</span><br />
          <span className="small">{d.status === 'failed' ? <span className="error">not read: {d.error}</span> : line}</span></span>
        <span className="spacer" />
        <Link className="button small" to={dataHref(d.id, d.sample, d.experiment)}>Open in {prog === 'lc' ? 'LC viewer' : prog === 'xp' ? 'Xpectra' : 'viewer'} →</Link>
      </div>
      {plot && (
        <Chart height={190} data={plot.traces.slice(0, 40).map(t => ({ x: t.x, y: t.y, type: 'scattergl', mode: 'lines', line: { width: 1.1, color: plot.traces.length === 1 ? c.ink : undefined }, hoverinfo: 'skip' }))}
          layout={{ margin: { l: 50, r: 10, t: 8, b: 34 }, xaxis: { title: { text: plot.xlabel } }, yaxis: { title: { text: '' } }, hovermode: false, dragmode: false }} />
      )}
    </NodeViewWrapper>
  )
}

function DateStampView({ node }: NodeViewProps) {
  const d = new Date(node.attrs.date as string)
  const text = d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  return (
    <NodeViewWrapper className="date-stamp" contentEditable={false}>
      <span className="rule" /><span className="label">📅 {text}{node.attrs.author ? ` · ${node.attrs.author}` : ''}</span><span className="rule" />
    </NodeViewWrapper>
  )
}

function TimerView({ node, getPos, editor }: NodeViewProps) {
  const { id, label, minutes, startedAt, stoppedAt, by } = node.attrs as { id: string; label: string; minutes: number; startedAt: string | null; stoppedAt: string | null; by: string }
  const now = useNow()
  const start = startedAt ? new Date(startedAt).getTime() : null
  const end = start !== null ? start + minutes * 60000 : null
  const stopped = stoppedAt ? new Date(stoppedAt).getTime() : null
  const running = end !== null && !stopped && now < end
  const time = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  const day = (t: number) => (new Date(t).toDateString() === new Date().toDateString() ? '' : `${new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} `)
  const set = (attrs: Record<string, unknown>) => {                   // a change of the user's own: it is saved
    const pos = getPos()
    if (typeof pos !== 'number') return
    editor.chain().command(({ tr }) => { tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs }); tr.setMeta('userEdit', true); return true }).run()
  }
  const who = (editor.storage as any)?.timerAuthor?.name || ''
  function startNow() {
    track('timer start')
    const tid = id || Math.random().toString(36).slice(2, 10)
    const at = new Date()
    set({ id: tid, startedAt: at.toISOString(), stoppedAt: null, by: who })
    addTimer({ id: tid, label, ends: at.getTime() + minutes * 60000, path: location.pathname, entry: document.title.split(' · ')[0] })
  }
  function stop() { set({ stoppedAt: new Date().toISOString() }); removeTimer(id) }
  const editable = editor.isEditable
  return (
    <NodeViewWrapper className={`timer-block ${running ? 'running' : start ? 'done' : ''}`} contentEditable={false} data-drag-handle>
      <span className="timer-icon">⏱</span>
      <span className="timer-label"><b>{label}</b> · {duration(minutes)}</span>
      {start === null ? (editable ? <button className="small" onClick={startNow}>Start</button> : <span className="muted small">not started</span>)
        : running ? <>
            <span className="timer-left">{left(end! - now)}</span>
            <span className="muted small">started {time(start)}{by && ` by ${by}`}, ends {time(end!)}</span>
            {editable && <button className="small ghost" onClick={stop}>Stop</button>}
          </>
        : <span className="small">{day(start)}{time(start)} → {stopped ? `${time(stopped)} (stopped after ${duration((stopped - start) / 60000)})` : time(end!)}{by && ` · ${by}`}</span>}
    </NodeViewWrapper>
  )
}

const block = (name: string, attrs: Record<string, unknown>, view: any) => Node.create({
  name, group: 'block', atom: true, draggable: true, selectable: true,
  addAttributes() {
    return Object.fromEntries(Object.entries(attrs).map(([k, v]) => [k, { default: v }]))
  },
  parseHTML() { return [{ tag: `div[data-type="${name}"]` }] },
  renderHTML({ HTMLAttributes }) { return ['div', mergeAttributes(HTMLAttributes, { 'data-type': name })] },
  addNodeView() { return ReactNodeViewRenderer(view) },
})

export const FileEmbed = block('fileEmbed', { id: null, name: '', contentType: '', size: 0 }, FileView)
export const DatasetEmbed = block('datasetEmbed', { id: null, name: '' }, DatasetCard)
export const DateStamp = block('dateStamp', { date: null, author: '' }, DateStampView)
export const Timer = block('timer', { id: '', label: 'Timer', minutes: 10, startedAt: null, stoppedAt: null, by: '' }, TimerView)

/** Whether the text already has a date stamp for today (local date). */
export function hasStampFor(doc: any, day = new Date()) {
  const key = day.toDateString()
  let found = false
  const walk = (n: any) => {
    if (!n || found) return
    if (n.type === 'dateStamp' && n.attrs?.date && new Date(n.attrs.date).toDateString() === key) found = true
    ;(n.content || []).forEach(walk)
  }
  walk(doc)
  return found
}

/** The outline of an entry, as Benchling builds its table of contents: headings, date stamps, files and data. */
export interface OutlineItem { pos: number; kind: 'heading' | 'date' | 'file' | 'data' | 'timer'; level: number; text: string }
export function outlineOf(editor: any): OutlineItem[] {
  const out: OutlineItem[] = []
  editor?.state.doc.descendants((node: any, pos: number) => {
    const t = node.type.name
    if (t === 'heading') out.push({ pos, kind: 'heading', level: node.attrs.level, text: node.textContent || '(heading)' })
    else if (t === 'dateStamp') out.push({ pos, kind: 'date', level: 1, text: new Date(node.attrs.date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) })
    else if (t === 'fileEmbed') out.push({ pos, kind: 'file', level: 3, text: node.attrs.name })
    else if (t === 'datasetEmbed') out.push({ pos, kind: 'data', level: 3, text: node.attrs.name })
    else if (t === 'timer') out.push({ pos, kind: 'timer', level: 3, text: `${node.attrs.label} · ${duration(node.attrs.minutes)}` })
    return t !== 'table'
  })
  return out
}
