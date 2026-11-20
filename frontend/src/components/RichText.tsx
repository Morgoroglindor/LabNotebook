import Subscript from '@tiptap/extension-subscript'
import Superscript from '@tiptap/extension-superscript'
import { EditorContent, useEditor, type JSONContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { useEffect } from 'react'

interface Props {
  value: JSONContent | Record<string, unknown>
  onChange?: (doc: JSONContent) => void
  editable?: boolean
  placeholder?: string
}

const isEmptyDoc = (v: unknown) => !v || typeof v !== 'object' || !('type' in (v as object))

/** The text of an entry: headings, lists, bold / italic / underline, sub- and superscript (H₂O, ¹H NMR). */
export default function RichText({ value, onChange, editable = true }: Props) {
  const editor = useEditor({
    extensions: [StarterKit, Subscript, Superscript],
    content: isEmptyDoc(value) ? '' : (value as JSONContent),
    editable,
    onUpdate: ({ editor }) => onChange?.(editor.getJSON()),
  })

  useEffect(() => { editor?.setEditable(editable) }, [editor, editable])

  if (!editor) return null
  const b = (label: string, title: string, active: boolean, run: () => void) => (
    <button type="button" title={title} className={active ? 'tool active' : 'tool'} onMouseDown={e => { e.preventDefault(); run() }}>{label}</button>
  )
  const c = () => editor.chain().focus()
  return (
    <div className={editable ? 'richtext' : 'richtext readonly'}>
      {editable && (
        <div className="toolbar">
          {b('B', 'Bold (Ctrl+B)', editor.isActive('bold'), () => c().toggleBold().run())}
          {b('I', 'Italic (Ctrl+I)', editor.isActive('italic'), () => c().toggleItalic().run())}
          {b('U', 'Underline (Ctrl+U)', editor.isActive('underline'), () => c().toggleUnderline().run())}
          {b('x₂', 'Subscript (Ctrl+,)', editor.isActive('subscript'), () => c().toggleSubscript().run())}
          {b('x²', 'Superscript (Ctrl+.)', editor.isActive('superscript'), () => c().toggleSuperscript().run())}
          <span className="sep" />
          {b('H2', 'Heading', editor.isActive('heading', { level: 2 }), () => c().toggleHeading({ level: 2 }).run())}
          {b('H3', 'Subheading', editor.isActive('heading', { level: 3 }), () => c().toggleHeading({ level: 3 }).run())}
          {b('• List', 'Bullet list', editor.isActive('bulletList'), () => c().toggleBulletList().run())}
          {b('1. List', 'Numbered list', editor.isActive('orderedList'), () => c().toggleOrderedList().run())}
          {b('❝', 'Quote', editor.isActive('blockquote'), () => c().toggleBlockquote().run())}
          <span className="sep" />
          {b('↶', 'Undo (Ctrl+Z)', false, () => c().undo().run())}
          {b('↷', 'Redo (Ctrl+Y)', false, () => c().redo().run())}
        </div>
      )}
      <EditorContent editor={editor} className="prose" />
    </div>
  )
}
