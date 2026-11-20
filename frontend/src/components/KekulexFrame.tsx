import { useEffect, useRef, useState } from 'react'
import type { Molecule } from '../api'

interface Props {
  drawing: Record<string, unknown> | null
  onChange?: (sed: Record<string, unknown>, molecules: Molecule[]) => void
  onMolecules?: (molecules: Molecule[]) => void       // the molecules of the drawing as loaded (no edit)
  readOnly?: boolean
  height?: number
}

/** Kekulex's web drawing app (public/kekulex, copied by tools/sync_kekulex.mjs) in an iframe; the drawing goes in and
 *  out as Kekulex's .sed JSON through postMessage (see tools/kekulex_bridge.js). */
export default function KekulexFrame({ drawing, onChange, onMolecules, readOnly = false, height = 460 }: Props) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [ready, setReady] = useState(false)
  const initial = useRef(drawing)
  const changeRef = useRef(onChange)
  changeRef.current = onChange
  const moleculesRef = useRef(onMolecules)
  moleculesRef.current = onMolecules

  useEffect(() => {
    function onMessage(e: MessageEvent) {
      if (e.origin !== location.origin || e.source !== frame.current?.contentWindow || e.data?.source !== 'kekulex') return
      if (e.data.type === 'ready') {
        frame.current?.contentWindow?.postMessage({ target: 'kekulex', type: 'load', sed: initial.current }, location.origin)
        setReady(true)
      } else if (e.data.type === 'loaded') {
        moleculesRef.current?.(e.data.molecules || [])
      } else if (e.data.type === 'change') {
        changeRef.current?.(e.data.sed, e.data.molecules || [])
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [])

  return (
    <div className="kekulex" style={{ height }}>
      {!ready && <div className="kekulex-loading muted">Starting Kekulex (RDKit)…</div>}
      <iframe ref={frame} src="/kekulex/index.html" title="Kekulex structure editor" style={{ pointerEvents: readOnly ? 'none' : 'auto' }} />
    </div>
  )
}
