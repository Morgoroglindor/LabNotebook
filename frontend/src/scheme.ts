import type { Molecule } from './api'

export interface Rendered { png: string | null; width: number; height: number; molecules: Molecule[] }

// A picture (PNG data URL) of a Kekulex drawing, drawn by Kekulex itself in a hidden frame, for the procedure page
// and its exports, with the drawing's molecules (formula, MW, reactant / product).
export function renderScheme(sed: Record<string, unknown> | null, px = 70): Promise<Rendered> {
  return new Promise(resolve => {
    if (!sed) return resolve({ png: null, width: 0, height: 0, molecules: [] })
    const frame = document.createElement('iframe')
    frame.src = '/kekulex/index.html'
    frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:800px;height:600px;border:0'
    frame.setAttribute('aria-hidden', 'true')
    const id = Math.random().toString(36).slice(2)
    const done = (r: Rendered) => {
      window.removeEventListener('message', onMessage); clearTimeout(timer); frame.remove(); resolve(r)
    }
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.contentWindow || e.data?.source !== 'kekulex') return
      if (e.data.type === 'ready') frame.contentWindow!.postMessage({ target: 'kekulex', type: 'render', sed, id, px }, location.origin)
      else if (e.data.type === 'rendered' && e.data.id === id) done({ png: e.data.png, width: e.data.width, height: e.data.height, molecules: e.data.molecules || [] })
    }
    const timer = setTimeout(() => done({ png: null, width: 0, height: 0, molecules: [] }), 20000)
    window.addEventListener('message', onMessage)
    document.body.append(frame)
  })
}
