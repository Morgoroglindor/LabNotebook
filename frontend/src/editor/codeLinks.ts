// Codes written in the text (BT-001, BT-001-1, BT-S002) become links, as one writes "see p. 12" in a paper notebook:
// highlighted while typing; Ctrl+click (or a plain click on a read-only page) opens the entry or sample.
import { Extension } from '@tiptap/react'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { api } from '../api'

let projectCodes: string[] = []
let loading: Promise<void> | null = null
const listeners = new Set<() => void>()

/** The codes of the projects one can see (loaded once). */
export function loadProjectCodes() {
  return (loading ??= api.get<{ code: string }[]>('projects/').then(ps => {
    projectCodes = ps.map(p => p.code)
    listeners.forEach(f => f())
  }).catch(() => { loading = null }))
}

function pattern() {
  if (!projectCodes.length) return null
  const alt = [...projectCodes].sort((a, b) => b.length - a.length).map(c => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
  // (an underscore separates: BT-001-1_run2 names BT-001-1)
  return new RegExp(`(?<![A-Za-z0-9-])(?:${alt})-(?:(?:\\d{3}|[1-9]\\d{3,})(?:-[1-9]\\d*)?|S(?:\\d{3}|[1-9]\\d{3,}))(?![A-Za-z0-9-])`, 'g')
}

function decorate(doc: any) {
  const re = pattern()
  if (!re) return DecorationSet.empty
  const decos: Decoration[] = []
  doc.descendants((node: any, pos: number) => {
    if (!node.isText) return
    for (const m of node.text.matchAll(re)) {
      decos.push(Decoration.inline(pos + m.index!, pos + m.index! + m[0].length,
        { class: 'code-link', 'data-code': m[0], title: `${m[0]} — Ctrl+click to open` }))
    }
  })
  return DecorationSet.create(doc, decos)
}

export async function openCode(code: string, navigate: (to: string) => void) {
  try {
    const r = await api.get<{ kind: string; id: number }>(`resolve/?code=${encodeURIComponent(code)}`)
    navigate(r.kind === 'experiment' ? `/e/${r.id}` : `/s/${r.id}`)
  } catch { alert(`${code}: no such entry or sample (or not in one of your projects).`) }
}

const key = new PluginKey('codeLinks')

export const CodeLinks = Extension.create<{ navigate: (to: string) => void }>({
  name: 'codeLinks',
  addOptions() { return { navigate: (to: string) => { location.href = to } } },
  addProseMirrorPlugins() {
    const navigate = this.options.navigate
    return [new Plugin({
      key,
      state: {
        init: (_c, state) => decorate(state.doc),
        apply: (tr, old) => (tr.docChanged || tr.getMeta(key) ? decorate(tr.doc) : old),
      },
      props: {
        decorations(state) { return key.getState(state) },
        handleClick(view, _pos, event) {
          const el = (event.target as HTMLElement).closest?.('.code-link') as HTMLElement | null
          if (!el || (view.editable && !(event.ctrlKey || event.metaKey))) return false
          openCode(el.dataset.code!, navigate)
          return true
        },
      },
      view(view) {
        const refresh = () => view.dispatch(view.state.tr.setMeta(key, true))
        listeners.add(refresh)
        loadProjectCodes()
        return { destroy: () => { listeners.delete(refresh) } }
      },
    })]
  },
})
