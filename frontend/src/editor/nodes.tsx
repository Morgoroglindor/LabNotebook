// Blocks that live in the text of an entry, as on a paper page:
//   fileEmbed     a file placed in the text: an image shows in the page, any other file is a card to open / download
//   datasetEmbed  an uploaded instrument file with its plot and key result, opening in LC viewer / Xpectra
//   dateStamp     "Thursday, 20 November 2026 · Ana": where the work of a new day starts (a date insert)
// The nodes only hold ids; the files themselves are kept by the server and never change.
import { mergeAttributes, Node, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, formatSize, type Dataset } from '../api'
import Chart from '../components/Chart'
import { programOf } from '../components/DatasetView'
import { figColors, useDark } from '../theme'

const fileIcon = (name: string, type: string) => {
  const ext = name.split('.').pop()?.toLowerCase() || ''
  if (type.startsWith('image/')) return '🖼'
  if (ext === 'pdf') return '📕'
  if (['xls', 'xlsx', 'csv', 'ods'].includes(ext)) return '📊'
  if (['doc', 'docx', 'odt', 'txt', 'md'].includes(ext)) return '📄'
  return '📎'
}

function FileView({ node, selected }: NodeViewProps) {
  const { id, name, contentType, size } = node.attrs as { id: number; name: string; contentType: string; size: number }
  const url = `/api/attachments/${id}/download/`
  const image = (contentType || '').startsWith('image/')
  return (
    <NodeViewWrapper className={`embed file-embed ${selected ? 'selected' : ''}`} data-drag-handle>
      {image ? (
        <figure>
          <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={name} loading="lazy" /></a>
          <figcaption>{name} · {formatSize(size || 0)} · <a href={`${url}?download=1`}>download</a></figcaption>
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
        <span><b>{d.original_name}</b> <span className="muted small">· {d.sample_code} · {d.technique_label}</span><br />
          <span className="small">{d.status === 'failed' ? <span className="error">not read: {d.error}</span> : line}</span></span>
        <span className="spacer" />
        <Link className="button small" to={`/s/${d.sample}?d=${d.id}`}>Open in {prog === 'lc' ? 'LC viewer' : prog === 'xp' ? 'Xpectra' : 'viewer'} →</Link>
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
export interface OutlineItem { pos: number; kind: 'heading' | 'date' | 'file' | 'data'; level: number; text: string }
export function outlineOf(editor: any): OutlineItem[] {
  const out: OutlineItem[] = []
  editor?.state.doc.descendants((node: any, pos: number) => {
    const t = node.type.name
    if (t === 'heading') out.push({ pos, kind: 'heading', level: node.attrs.level, text: node.textContent || '(heading)' })
    else if (t === 'dateStamp') out.push({ pos, kind: 'date', level: 1, text: new Date(node.attrs.date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) })
    else if (t === 'fileEmbed') out.push({ pos, kind: 'file', level: 3, text: node.attrs.name })
    else if (t === 'datasetEmbed') out.push({ pos, kind: 'data', level: 3, text: node.attrs.name })
    return t !== 'table'
  })
  return out
}
