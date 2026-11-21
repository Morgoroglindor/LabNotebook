// ☑ Checklists in an entry: steps ticked at the bench ("add the catalyst", "start heating"). Ticking a step records
// when and by whom (shown next to it, kept in search and in the signed archive), so the procedure gets an exact
// timeline without typing times; unticking clears it. A repeated entry keeps the steps, unticked.
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { Plugin, type Transaction } from '@tiptap/pm/state'

function whenText(at: string | null, by: string) {
  if (!at) return ''
  const d = new Date(at)
  const sameDay = d.toDateString() === new Date().toDateString()
  const t = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  return `${sameDay ? '' : `${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} `}${t}${by ? ` · ${by}` : ''}`
}

export const Checklist = TaskList

export const ChecklistItem = TaskItem.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      checkedAt: { default: null, renderHTML: (a: Record<string, any>) => (a.checkedAt ? { 'data-when': whenText(a.checkedAt, a.by) } : {}) },
      by: { default: '', renderHTML: () => ({}) },
    }
  },
  addProseMirrorPlugins() {
    const editor = this.editor
    return [...(this.parent?.() || []), new Plugin({
      // a tick (or untick) gets its time and name in the same step, as the person's own change (so it is saved)
      appendTransaction(trs, _old, state) {
        if (!trs.some(t => t.docChanged) || trs.some(t => t.getMeta('checklistStamp'))) return null
        let tr: Transaction | null = null
        state.doc.descendants((node, pos) => {
          if (node.type.name !== 'taskItem') return
          const { checked, checkedAt } = node.attrs
          if (checked && !checkedAt) {
            tr ??= state.tr
            tr.setNodeMarkup(pos, undefined, { ...node.attrs, checkedAt: new Date().toISOString(), by: (editor.storage as any)?.timerAuthor?.name || '' })
          } else if (!checked && checkedAt) {
            tr ??= state.tr
            tr.setNodeMarkup(pos, undefined, { ...node.attrs, checkedAt: null, by: '' })
          }
        })
        return tr && (tr as Transaction).setMeta('checklistStamp', true).setMeta('userEdit', true)
      },
    })]
  },
}).configure({ nested: true })
