import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { track } from '../telemetry'

/** 📷 Scan: point the phone at a vial's label and its sample opens. Uses the browser's own QR reader (Chrome and Edge
 *  on Android, Chrome on Mac/ChromeOS); where there is none (iPhone), the phone's camera app reads the label's QR
 *  code too, since it is a link to the sample's page. */
export default function ScanButton() {
  const [open, setOpen] = useState(false)
  const touch = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches
  if (!touch && !('BarcodeDetector' in window)) return null
  return <>
    <button className="icon" title="Scan a vial's label (QR code) to open its sample" aria-label="Scan" onClick={() => { setOpen(true); track('scan') }}>📷</button>
    {open && <Scanner onClose={() => setOpen(false)} />}
  </>
}

function Scanner({ onClose }: { onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState('BarcodeDetector' in window ? '' : 'none')
  const navigate = useNavigate()
  useEffect(() => {
    if (!('BarcodeDetector' in window)) return
    let stream: MediaStream | null = null, timer = 0, alive = true
    const detector = new (window as any).BarcodeDetector({ formats: ['qr_code'] })
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }).then(async s => {
      stream = s
      if (!alive || !video.current) return
      video.current.srcObject = s
      await video.current.play()
      const tick = async () => {
        if (!alive || !video.current) return
        try {
          const codes = await detector.detect(video.current)
          for (const c of codes) {
            const url = new URL(c.rawValue, location.origin)
            const m = url.pathname.match(/^\/(s|e|p)\/\d+/)
            if (m) { onClose(); navigate(url.pathname + url.search); return }
          }
        } catch { /* a frame that could not be read */ }
        timer = window.setTimeout(tick, 250)
      }
      tick()
    }).catch(e => setError(e?.name === 'NotAllowedError' ? 'The camera was not allowed: allow it in the browser to scan.' : `The camera could not be opened (${e?.message || e}).`))
    return () => { alive = false; clearTimeout(timer); stream?.getTracks().forEach(t => t.stop()) }
  }, [])                                                    // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="overlay" onClick={onClose}>
      <div className="card overlay-box scanner" onClick={e => e.stopPropagation()}>
        <div className="section-head"><h2 className="rule-title">Scan a label</h2><button className="small ghost" onClick={onClose}>Close</button></div>
        {error === 'none' ? <p className="small">This browser cannot read QR codes itself. Open the phone's <b>camera app</b> and point it at the label:
          the QR code is a link to the sample's page, so it opens here.</p>
          : error ? <p className="error small">{error}</p>
          : <><video ref={video} className="scan-video" playsInline muted /><p className="muted small">Point the camera at the QR code on a vial's label.</p></>}
      </div>
    </div>
  )
}
