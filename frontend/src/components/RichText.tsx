import Subscript from '@tiptap/extension-subscript'
import Superscript from '@tiptap/extension-superscript'
import { TableKit } from '@tiptap/extension-table'
import { EditorContent, useEditor, type Editor, type JSONContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { useEffect, useRef, useState } from 'react'
import { api, type Dataset } from '../api'
import { useNavigate } from 'react-router-dom'
import { CodeLinks } from '../editor/codeLinks'
import { DatasetEmbed, DateStamp, FileEmbed, Timer } from '../editor/nodes'
import { Citation, Solution } from '../editor/blocks'
import { Checklist, ChecklistItem } from '../editor/checklist'
import { track } from '../telemetry'
import { useDictation } from '../dictation'
import { parseTimer } from '../timers'

interface Props {
  value: JSONContent | Record<string, unknown>
  onChange?: (doc: JSONContent) => void
  editable?: boolean
  /** The entry files are attached to (uploading needs it); without it the file button is hidden. */
  experimentId?: number
  /** The project, for citations (its References keep the papers); without it the Cite button is hidden. */
  projectId?: number
  /** The instrument files of the entry's samples, for "Insert data". */
  datasets?: Dataset[]
  author?: string
  onEditor?: (editor: Editor | null) => void
  minHeight?: number
}

const isEmptyDoc = (v: unknown) => !v || typeof v !== 'object' || !('type' in (v as object))

interface AttachmentInfo { id: number; original_name: string; content_type: string; size: number }

/** Uploads files to an entry and returns the editor nodes that show them. */
async function uploadFiles(experimentId: number, files: File[]) {
  const nodes: JSONContent[] = []
  for (const f of files) {
    const fd = new FormData()
    fd.append('experiment', String(experimentId))
    fd.append('file', f)
    const a = await api.post<AttachmentInfo>('attachments/', fd)
    nodes.push({ type: 'fileEmbed', attrs: { id: a.id, name: a.original_name, contentType: a.content_type, size: a.size } })
  }
  return nodes
}

/** The text of an entry: headings, lists, tables, sub- and superscript (H₂O, ¹H NMR), strike-through for corrections
 *  (as in a paper notebook: cross out, never erase), date stamps, files and instrument data placed in the text. */
export default function RichText({ value, onChange, editable = true, experimentId, projectId, datasets = [], author = '', onEditor, minHeight }: Props) {
  const [busy, setBusy] = useState('')
  const [pickData, setPickData] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const photoInput = useRef<HTMLInputElement>(null)
  const navigate = useNavigate()
  const expRef = useRef(experimentId)
  expRef.current = experimentId

  const insertUploads = async (editor: Editor, files: File[], pos?: number) => {
    if (!expRef.current || !files.length) return
    setBusy(`Uploading ${files.map(f => f.name).join(', ')}…`)
    try {
      const nodes = await uploadFiles(expRef.current, files)
      const chain = editor.chain().focus()
      ;(pos !== undefined ? chain.insertContentAt(pos, nodes) : chain.insertContent(nodes)).setMeta('userEdit', true).run()   // saved even if the editor lost focus (camera, file dialog)
    } catch (e) {
      alert(`Upload failed: ${(e as Error).message}`)
    } finally { setBusy('') }
  }

  const editor = useEditor({
    extensions: [StarterKit, Subscript, Superscript, TableKit.configure({ table: { resizable: true } }), FileEmbed, DatasetEmbed, DateStamp, Timer, Citation, Solution, Checklist, ChecklistItem,
      CodeLinks.configure({ navigate })],
    content: isEmptyDoc(value) ? '' : (value as JSONContent),
    editable,
    // Only changes made by someone working in the editor count: the editor tidying a document it just opened
    // (tables, empty paragraphs) must not save a new version of an entry nobody touched. Buttons inside the text
    // (a timer's Start) mark their change as the user's own ('userEdit').
    onUpdate: ({ editor, transaction }) => { if (editor.isFocused || transaction.getMeta('userEdit')) onChange?.(editor.getJSON()) },
    editorProps: {
      handlePaste: (view, event) => {
        const files = [...(event.clipboardData?.files || [])]
        if (!files.length || !expRef.current) return false
        insertUploads(editorRef.current!, files, view.state.selection.from)
        return true
      },
      handleDrop: (view, event, _slice, moved) => {
        const files = [...((event as DragEvent).dataTransfer?.files || [])]
        if (moved || !files.length || !expRef.current) return false
        const at = view.posAtCoords({ left: (event as DragEvent).clientX, top: (event as DragEvent).clientY })
        insertUploads(editorRef.current!, files, at?.pos)
        return true
      },
    },
  })
  const editorRef = useRef<Editor | null>(null)
  editorRef.current = editor
  const dict = useDictation(t => editorRef.current?.chain().focus().insertContent(t + ' ').setMeta('userEdit', true).run())
  useEffect(() => { editor?.setEditable(editable) }, [editor, editable])
  useEffect(() => { if (editor) (editor.storage as any).timerAuthor = { name: author } }, [editor, author])
  useEffect(() => { if (editor) (editor.storage as any).entry = { experimentId } }, [editor, experimentId])
  useEffect(() => { onEditor?.(editor); return () => onEditor?.(null) }, [editor])   // eslint-disable-line react-hooks/exhaustive-deps

  if (!editor) return null
  const b = (label: string, title: string, active: boolean, run: () => void, disabled = false) => (
    <button type="button" title={title} disabled={disabled} className={active ? 'tool active' : 'tool'} onMouseDown={e => { e.preventDefault(); run() }}>{label}</button>
  )
  const c = () => editor.chain().focus()
  const inTable = editor.isActive('table')
  const stamp = () => c().insertContent([{ type: 'dateStamp', attrs: { date: new Date().toISOString(), author } }, { type: 'paragraph' }]).setMeta('userEdit', true).run()

  return (
    <div className={editable ? 'richtext' : 'richtext readonly'}>
      {editable && (
        <div className="toolbar">
          {b('B', 'Bold (Ctrl+B)', editor.isActive('bold'), () => c().toggleBold().run())}
          {b('I', 'Italic (Ctrl+I)', editor.isActive('italic'), () => c().toggleItalic().run())}
          {b('U', 'Underline (Ctrl+U)', editor.isActive('underline'), () => c().toggleUnderline().run())}
          {b('S̶', 'Cross out (a correction: the old text stays readable, as in a paper notebook)', editor.isActive('strike'), () => c().toggleStrike().run())}
          {b('x₂', 'Subscript (Ctrl+,)', editor.isActive('subscript'), () => c().toggleSubscript().run())}
          {b('x²', 'Superscript (Ctrl+.)', editor.isActive('superscript'), () => c().toggleSuperscript().run())}
          <span className="sep" />
          {b('H2', 'Section heading', editor.isActive('heading', { level: 2 }), () => c().toggleHeading({ level: 2 }).run())}
          {b('H3', 'Sub-heading', editor.isActive('heading', { level: 3 }), () => c().toggleHeading({ level: 3 }).run())}
          {b('• List', 'Bullet list', editor.isActive('bulletList'), () => c().toggleBulletList().run())}
          {b('1. List', 'Numbered list (procedure steps)', editor.isActive('orderedList'), () => c().toggleOrderedList().run())}
          {b('☑ Checklist', 'Steps to tick at the bench: each tick records its time and who ticked it', editor.isActive('taskList'), () => { track('checklist'); c().toggleTaskList().run() })}
          {b('❝', 'Quote', editor.isActive('blockquote'), () => c().toggleBlockquote().run())}
          <span className="sep" />
          {b('▦ Table', 'Insert a table (3 × 3, header row)', false, () => c().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run())}
          {inTable && <>
            {b('+row', 'Add a row below', false, () => c().addRowAfter().run())}
            {b('+col', 'Add a column to the right', false, () => c().addColumnAfter().run())}
            {b('−row', 'Delete this row', false, () => c().deleteRow().run())}
            {b('−col', 'Delete this column', false, () => c().deleteColumn().run())}
          </>}
          {b('📅 Date', "Insert today's date: where the work of a new day starts", false, stamp)}
          {b('⏱ Timer', 'A timer in the text (reflux, stirring, drying): it counts down, rings, and records when it ran', false, () => {
            const t = parseTimer(prompt('What is timed, and for how long? e.g. "Reflux 3 h", "Stir 45 min"') || '')
            if (t) { track('timer insert'); c().insertContent([{ type: 'timer', attrs: { label: t.label, minutes: t.minutes } }, { type: 'paragraph' }]).setMeta('userEdit', true).run() }
            else alert('Write a duration too, e.g. "Reflux 3 h" or "Stir 45 min".')
          })}
          {b('⚗ Solution', 'Work out a solution or a dilution in the text: what to weigh or pipette, kept with its numbers', false, () =>
            { track('solution'); c().insertContent([{ type: 'solution' }, { type: 'paragraph' }]).setMeta('userEdit', true).run() })}
          {projectId && b('❞ Cite', 'Cite a paper by its DOI: "(Smith et al. 2021)" in the text, and the full reference in the project\'s References', false, async () => {
            const doi = prompt('DOI of the paper (e.g. 10.1021/jacs.1c01234, or its doi.org link):')
            if (!doi?.trim()) return
            setBusy('Looking the DOI up…')
            try {
              const r = await api.post<{ doi: string; short: string }>('references/', { project: projectId, doi })
              c().insertContent([{ type: 'citation', attrs: { doi: r.doi, label: r.short } }, { type: 'text', text: ' ' }]).setMeta('userEdit', true).run()
              track('cite')
            } catch (e) { alert((e as Error).message) } finally { setBusy('') }
          })}
          {experimentId && b('📎 File', 'Place a file in the text (images show in the page). You can also paste or drop files.', false, () => fileInput.current?.click())}
          {experimentId && b('📷 Photo', 'Take a photo (on a phone or tablet the camera opens) and place it in the text', false, () => photoInput.current?.click())}
          {b('📈 Data', 'Place an instrument file of this entry\'s samples in the text', pickData, () => setPickData(v => !v), !datasets.length)}
          <span className="sep" />
          {dict.available && b(dict.listening ? '■ Stop' : '🎤 Speak', 'Dictate into the text (the browser speech service; turned on in Your account)', dict.listening, () => { if (!dict.listening) track('dictation'); dict.toggle() })}
          {b('↶', 'Undo (Ctrl+Z)', false, () => c().undo().run())}
          {b('↷', 'Redo (Ctrl+Y)', false, () => c().redo().run())}
          {busy && <span className="muted small" style={{ alignSelf: 'center', marginLeft: '.5rem' }}>{busy}</span>}
          <input ref={fileInput} type="file" multiple hidden onChange={e => { const f = [...(e.target.files || [])]; e.target.value = ''; insertUploads(editor, f) }} />
          <input ref={photoInput} type="file" accept="image/*" capture="environment" hidden onChange={e => {
            const f = [...(e.target.files || [])].map(x => (/^image\.(jpe?g|png)$/i.test(x.name) ? new File([x], `photo_${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.${x.name.split('.').pop()}`, { type: x.type }) : x))
            e.target.value = ''; insertUploads(editor, f)
          }} />
        </div>
      )}
      {editable && pickData && (
        <div className="data-picker">
          <span className="muted small">Place in the text:</span>
          {datasets.map(d => (
            <button key={d.id} className="small" onClick={() => { c().insertContent([{ type: 'datasetEmbed', attrs: { id: d.id, name: d.original_name } }, { type: 'paragraph' }]).setMeta('userEdit', true).run(); setPickData(false) }}>
              <span className={`app-dot ${d.technique === 'lc' ? 'lc' : d.status === 'parsed' ? 'xp' : 'none'}`} />{d.sample_code} · {d.original_name}
            </button>
          ))}
        </div>
      )}
      <EditorContent editor={editor} className="prose" style={minHeight ? { minHeight } : undefined} />
    </div>
  )
}
