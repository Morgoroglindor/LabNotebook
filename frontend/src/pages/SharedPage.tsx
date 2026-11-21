import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { formulaText } from '../api'

interface Shared {
  code: string; title: string; project: string; status: string; author: string; created_at: string; updated_at: string; version: number
  signed_by: string | null; signed_at: string | null; witnessed_by: string | null; witnessed_at: string | null
  conditions: Record<string, string>; molecules: { formula: string; role: string | null; smiles: string }[]; html: string
  samples: { code: string; name: string; appearance: string; results: { kind: string; name: string; rt?: number; purity?: number; lambda_max?: number }[] }[]
  shared_by: string; expires_at: string
}

const LABEL: Record<string, string> = { temperature: 'Temperature', time: 'Time', solvent: 'Solvent', atmosphere: 'Atmosphere', scale: 'Scale',
  notes: 'Other', outcome: 'Outcome', outcome_reason: 'Why' }
const day = (s: string) => new Date(s).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })

/** One entry shown through a share link, to someone without an account: read only, nothing else of the notebook. */
export default function SharedPage() {
  const { token } = useParams()
  const [e, setE] = useState<Shared | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    fetch(`/api/shared/${token}/`, { credentials: 'omit' }).then(async r => {
      if (!r.ok) throw new Error(r.status === 404 ? 'This link does not exist, has expired or was stopped. Ask the person who sent it for a new one.' : `Could not open (${r.status}).`)
      const x: Shared = await r.json()
      setE(x); document.title = `${x.code} ${x.title} · shared from the lab notebook`
    }).catch(err => setError(err.message))
  }, [token])
  return (
    <div className="shared">
      <header className="shared-top"><img src="/icon.svg" alt="" className="logo-img" /><span className="brand-name">Lab notebook</span>
        <span className="muted small">· a page shared with you, read only</span></header>
      {error ? <p className="error page">{error}</p> : !e ? <p className="muted page">Loading…</p> : (
        <article className="sheet shared-sheet">
          <div className="sheet-top"><span className="code">{e.code}</span><span className="muted">{e.project}</span><span className="spacer" /><span className="badge">{e.status}</span></div>
          <h1 className="shared-title">{e.title}</h1>
          <p className="muted small">{e.author} · started {day(e.created_at)} · version {e.version}, saved {day(e.updated_at)}
            {e.signed_by && <> · <b>signed by {e.signed_by}</b> on {day(e.signed_at!)}</>}{e.witnessed_by && <> · witnessed by {e.witnessed_by}</>}</p>
          {e.molecules?.length > 0 && <p className="small">{e.molecules.filter(m => m.role === 'reactant').map(m => formulaText(m.formula)).join(' + ')}
            {' → '}{e.molecules.filter(m => m.role === 'product').map(m => formulaText(m.formula)).join(' + ')}</p>}
          {Object.keys(e.conditions).length > 0 && <dl className="facts shared-conditions">{Object.entries(e.conditions).filter(([k]) => LABEL[k]).map(([k, v]) =>
            <span key={k}><dt>{LABEL[k]}</dt><dd>{v}</dd></span>)}</dl>}
          <div className="prose shared-body" dangerouslySetInnerHTML={{ __html: e.html }} />
          {e.samples.length > 0 && <section><h2 className="rule-title">Samples</h2>
            <table className="list compact"><tbody>{e.samples.map(s => (
              <tr key={s.code}><td className="code">{s.code}</td><td>{s.name}{s.appearance && <span className="muted"> · {s.appearance}</span>}</td>
                <td className="small">{s.results.map((r, i) => <div key={i}>{r.name}{r.rt != null && ` · tR ${r.rt.toFixed(2)} min`}{r.purity != null && `, ${r.purity.toFixed(1)} %`}{r.lambda_max != null && ` · λmax ${r.lambda_max.toFixed(0)} nm`}</div>)}</td></tr>))}
            </tbody></table></section>}
          <p className="muted small shared-foot">Shared by {e.shared_by}; this link works until {day(e.expires_at)} unless it is stopped earlier.
            Files of instruments are not included; ask for them if you need them.</p>
        </article>
      )}
    </div>
  )
}
