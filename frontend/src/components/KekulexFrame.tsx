import { useEffect, useRef, useState } from 'react'
import type { Molecule } from '../api'

interface Props {
  drawing: Record<string, unknown> | null
  onChange?: (sed: Record<string, unknown>, molecules: Molecule[]) => void
  onMolecules?: (molecules: Molecule[]) => void       // the molecules of the drawing as loaded (no edit)
  readOnly?: boolean
  height?: number
  /** Remember the height the person drags it to (their browser), under this name: entries share one size. */
  sizeKey?: string
}

const MIN_H = 300, MAX_H = 1600

/** Kekulex's web drawing app (public/kekulex, copied by tools/sync_kekulex.mjs) in an iframe; the drawing goes in and
 *  out as Kekulex's .sed JSON through postMessage (see tools/kekulex_bridge.js). Its bottom-right corner drags it taller
 *  or shorter (kept for next time with sizeKey); ⛶ shows it full screen. */
export default function KekulexFrame({ drawing, onChange, onMolecules, readOnly = false, height = 460, sizeKey }: Props) {
  const frame = useRef<HTMLIFrameElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const [ready, setReady] = useState(false)
  const [full, setFull] = useState(false)
  const initial = useRef(drawing)
  const changeRef = useRef(onChange)
  changeRef.current = onChange
  const moleculesRef = useRef(onMolecules)
  moleculesRef.current = onMolecules
  const stored = sizeKey ? Number(localStorage.getItem(`nb-kekulex-height:${sizeKey}`)) : 0
  const start = stored >= MIN_H && stored <= MAX_H ? stored : height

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

  // the height it is dragged to, kept for the next entry
  useEffect(() => {
    const el = box.current
    if (!el || !sizeKey) return
    let timer = 0
    const ro = new ResizeObserver(() => {
      clearTimeout(timer)
      timer = window.setTimeout(() => {
        if (document.fullscreenElement) return
        const h = Math.round(el.getBoundingClientRect().height)
        if (h >= MIN_H && h <= MAX_H) localStorage.setItem(`nb-kekulex-height:${sizeKey}`, String(h))
      }, 300)
    })
    ro.observe(el)
    return () => { ro.disconnect(); clearTimeout(timer) }
  }, [sizeKey])

  useEffect(() => {
    const onFs = () => setFull(document.fullscreenElement === box.current)
    document.addEventListener('fullscreenchange', onFs)
    return () => document.removeEventListener('fullscreenchange', onFs)
  }, [])

  function fullScreen() {
    if (document.fullscreenElement) document.exitFullscreen()
    else box.current?.requestFullscreen?.().then(() => frame.current?.focus()).catch(() => { /* not allowed here */ })
  }

  return (
    <div ref={box} className={`kekulex ${readOnly ? '' : 'resizable'} ${full ? 'full' : ''}`} style={{ height: start, minHeight: MIN_H, maxHeight: full ? 'none' : MAX_H }}>
      {!ready && <div className="kekulex-loading muted">Starting Kekulex (RDKit)…</div>}
      <iframe ref={frame} src="/kekulex/index.html" title="Kekulex structure editor" style={{ pointerEvents: readOnly ? 'none' : 'auto' }} />
      <button type="button" className="kekulex-full" onClick={fullScreen} title={full ? 'Leave full screen (Esc)' : 'Full screen'} aria-label={full ? 'Leave full screen' : 'Full screen'}>
        {full ? '✕' : '⛶'}</button>
    </div>
  )
}
