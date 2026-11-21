import QRCode from 'qrcode'
import { useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { api, type Sample } from '../api'
import { useTitle } from '../identity'
import { depict, loadRDKit } from '../rdkit'
import { track } from '../telemetry'

const SIZES = { small: { w: 50, h: 25, label: '50 × 25 mm (vial label printer)' }, large: { w: 70, h: 37, label: '70 × 37 mm (A4 label sheet, 24 per page)' } }

interface One { s: Sample; qr: string; svg: string }

/** Labels for samples' vials: a QR code that opens the sample's page (scan it with a phone to add a photo or a
 *  note), its code and name, the structure, where it is kept, the date. Printed at the label's size.
 *  /s/<id>/label for one sample; /labels?ids=1,2,3 for a sheet of several (from the project's Samples). */
export default function LabelPage() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const ids = id ? [id] : (params.get('ids') || '').split(',').filter(Boolean)
  const [items, setItems] = useState<One[] | null>(null)
  const [size, setSize] = useState<keyof typeof SIZES>(ids.length > 1 ? 'large' : 'small')
  const [copies, setCopies] = useState(1)
  const s = items?.length === 1 ? items[0].s : null
  useTitle(items && (s ? `Label ${s.code}` : `Labels (${items.length})`))
  useEffect(() => {
    Promise.all(ids.map(async i => {
      const x = await api.get<Sample>(`samples/${i}/`)
      const qr = await QRCode.toDataURL(`${location.origin}/s/${x.id}`, { margin: 0, width: 256, errorCorrectionLevel: 'M' })
      const svg = x.smiles ? depict(await loadRDKit(), x.smiles, 220, 140) : ''
      return { s: x, qr, svg }
    })).then(setItems)
  }, [ids.join(',')])                                           // eslint-disable-line react-hooks/exhaustive-deps
  if (!items) return <div className="page muted">Loading…</div>
  const z = SIZES[size]
  const today = new Date().toLocaleDateString(undefined, { day: '2-digit', month: '2-digit', year: '2-digit' })
  return (
    <div className="page label-page">
      <style>{`@media print { @page { size: ${size === 'small' ? `${z.w}mm ${z.h}mm` : 'A4'}; margin: ${size === 'small' ? '0' : '12mm 8mm'}; } }`}</style>
      <div className="crumbs no-print">{s ? <><Link to={`/s/${s.id}`}>{s.code}</Link> / label</> : <><Link to={`/p/${items[0]?.s.project}`}>project</Link> / labels</>}</div>
      <div className="page-head no-print"><h1>{s ? `Label for ${s.code}` : `Labels for ${items.length} samples`}</h1>
        <label className="inline">Size <select value={size} onChange={e => setSize(e.target.value as keyof typeof SIZES)}>
          {Object.entries(SIZES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></label>
        <label className="inline">Copies <input type="number" min={1} max={48} value={copies} onChange={e => setCopies(Math.max(1, Number(e.target.value) || 1))} style={{ width: 60 }} /></label>
        <button className="primary" onClick={() => { track(items.length > 1 ? 'labels print (sheet)' : 'label print'); window.print() }}>🖶 Print</button>
      </div>
      <div className={`labels ${size}`}>
        {items.flatMap(({ s, qr, svg }) => Array.from({ length: copies }, (_, i) => (
          <div key={`${s.id}-${i}`} className="label" style={{ width: `${z.w}mm`, height: `${z.h}mm` }}>
            <img className="qr" src={qr} alt="" />
            <div className="label-text">
              <div className="label-code">{s.code}</div>
              <div className="label-name">{s.name}</div>
              {size === 'large' && svg && <div className="label-struct" dangerouslySetInnerHTML={{ __html: svg }} />}
              <div className="label-meta">{[s.amount, s.location].filter(Boolean).join(' · ')}</div>
              <div className="label-meta">{today}</div>
            </div>
          </div>
        )))}
      </div>
      <p className="muted small no-print">Each QR code opens its sample's page ({location.origin}/s/…), where a phone can add a photo or a note:
        scan it with the phone's camera, or with 📷 Scan in the notebook's top bar.</p>
    </div>
  )
}
