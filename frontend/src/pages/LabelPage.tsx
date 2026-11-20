import QRCode from 'qrcode'
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, type Sample } from '../api'
import { useTitle } from '../identity'
import { depict, loadRDKit } from '../rdkit'

const SIZES = { small: { w: 50, h: 25, label: '50 × 25 mm (vial label printer)' }, large: { w: 70, h: 37, label: '70 × 37 mm (A4 label sheet, 24 per page)' } }

/** A label for a sample's vial: a QR code that opens the sample's page (scan it with a phone to add a photo or a
 *  note), its code and name, the structure, where it is kept, the date. Printed at the label's size. */
export default function LabelPage() {
  const { id } = useParams()
  const [s, setS] = useState<Sample | null>(null)
  const [qr, setQr] = useState('')
  const [svg, setSvg] = useState('')
  const [size, setSize] = useState<keyof typeof SIZES>('small')
  const [copies, setCopies] = useState(1)
  useTitle(s && `Label ${s.code}`)
  useEffect(() => {
    api.get<Sample>(`samples/${id}/`).then(async x => {
      setS(x)
      setQr(await QRCode.toDataURL(`${location.origin}/s/${x.id}`, { margin: 0, width: 256, errorCorrectionLevel: 'M' }))
      if (x.smiles) { const RD = await loadRDKit(); setSvg(depict(RD, x.smiles, 220, 140)) }
    })
  }, [id])
  if (!s) return <div className="page muted">Loading…</div>
  const z = SIZES[size]
  const today = new Date().toLocaleDateString(undefined, { day: '2-digit', month: '2-digit', year: '2-digit' })
  return (
    <div className="page label-page">
      <style>{`@media print { @page { size: ${size === 'small' ? `${z.w}mm ${z.h}mm` : 'A4'}; margin: ${size === 'small' ? '0' : '12mm 8mm'}; } }`}</style>
      <div className="crumbs no-print"><Link to={`/s/${s.id}`}>{s.code}</Link> / label</div>
      <div className="page-head no-print"><h1>Label for {s.code}</h1>
        <label className="inline">Size <select value={size} onChange={e => setSize(e.target.value as keyof typeof SIZES)}>
          {Object.entries(SIZES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></label>
        <label className="inline">Copies <input type="number" min={1} max={48} value={copies} onChange={e => setCopies(Math.max(1, Number(e.target.value) || 1))} style={{ width: 60 }} /></label>
        <button className="primary" onClick={() => window.print()}>🖶 Print</button>
      </div>
      <div className={`labels ${size}`}>
        {Array.from({ length: copies }, (_, i) => (
          <div key={i} className="label" style={{ width: `${z.w}mm`, height: `${z.h}mm` }}>
            <img className="qr" src={qr} alt="" />
            <div className="label-text">
              <div className="label-code">{s.code}</div>
              <div className="label-name">{s.name}</div>
              {size === 'large' && svg && <div className="label-struct" dangerouslySetInnerHTML={{ __html: svg }} />}
              <div className="label-meta">{[s.amount, s.location].filter(Boolean).join(' · ')}</div>
              <div className="label-meta">{today}</div>
            </div>
          </div>
        ))}
      </div>
      <p className="muted small no-print">The QR code opens {location.origin}/s/{s.id}: the sample's page, where a phone can add a photo or note.</p>
    </div>
  )
}
