// ⌬ Structures in the Library: what the lab says a compound's name means, for the names OPSIN cannot read (betalamic
// acid, BeetBlue, "3a"). Those who keep the library give a name its structure (SMILES, or a systematic name), or accept
// a suggestion read from the paper's figures or found in PubChem; every procedure naming the compound then has it, so an
// entry can draw its reaction. Everyone sees what is known and where it comes from.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api'
import { loadRDKit } from '../rdkit'
import { track } from '../telemetry'

export interface Known { id: number; name: string; smiles: string; inchikey: string; source: string; source_label: string; note: string
  accepted: boolean; picture: string; doc: number | null; doc_title: string | null; set_by: string | null }
interface Missing { name: string; count: number; suggested: boolean; docs: { id: number; title: string }[] }
interface State { known: Known[]; missing: Missing[]; pubchem: boolean; figures: boolean }

/** A structure drawn by RDKit, from its SMILES ('' when it cannot be read). */
function useSvg(smiles: string, size = 180) {
  const [svg, setSvg] = useState('')
  useEffect(() => {
    let live = true
    if (!smiles.trim()) { setSvg(''); return }
    loadRDKit().then(RD => {
      const m = RD.get_mol(smiles.trim())
      if (!live) { m?.delete(); return }
      if (!m) { setSvg(''); return }
      try { setSvg(m.get_svg(size, Math.round(size * 0.7))) } finally { m.delete() }
    })
    return () => { live = false }
  }, [smiles, size])
  return svg
}

export function StructurePicture({ smiles, size = 180 }: { smiles: string; size?: number }) {
  const svg = useSvg(smiles, size)
  return svg ? <span className="structure-pic" dangerouslySetInnerHTML={{ __html: svg }} /> : null
}

/** The InChIKey of a SMILES, made here (RDKit), or null when it is not a structure. */
async function identify(smiles: string): Promise<{ inchikey: string } | null> {
  const RD = await loadRDKit()
  const m = RD.get_mol(smiles.trim())
  if (!m) return null
  try {
    const inchikey = RD.get_inchikey_for_inchi(m.get_inchi())
    return inchikey ? { inchikey } : null
  } finally { m.delete() }
}

/** Give one name its structure: a SMILES (shown as it is typed) or a systematic name (read by OPSIN on the server). */
export function SetStructure({ name, onDone }: { name: string; onDone: () => void }) {
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const svg = useSvg(text)
  async function save() {
    setError(''); setBusy(true)
    try {
      const id = svg ? await identify(text) : null
      track('library structure set')
      await api.post('knowledge/structures/', id ? { name, smiles: text.trim(), inchikey: id.inchikey } : { name, systematic: text.trim() })
      onDone()
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <div className="set-structure">
      <input value={text} onChange={e => setText(e.target.value)} placeholder="SMILES, or a systematic name" aria-label={`Structure of ${name}`} style={{ flex: 1 }} />
      <button className="small primary" disabled={busy || !text.trim()} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
      {svg && <span className="structure-pic" dangerouslySetInnerHTML={{ __html: svg }} />}
      {text.trim() && !svg && <span className="muted small">Not a SMILES: it will be read as a systematic name.</span>}
      {error && <span className="error small">{error}</span>}
    </div>
  )
}

/** Whether a figure's reading was confirmed by a formula of the paper (its HRMS, a formula table, its reaction). */
const checked = (note: string) => / matches the paper’s| is what its reactants make/.test(note)

export function LibraryStructures({ admin, version }: { admin: boolean; version: number }) {
  const [s, setS] = useState<State | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [shown, setShown] = useState(false)
  const load = () => api.get<State>('knowledge/structures/').then(setS).catch(e => setError((e as Error).message))
  useEffect(() => { load() }, [version])
  if (!s) return null
  const suggestions = s.known.filter(k => !k.accepted)
  const accepted = s.known.filter(k => k.accepted)
  const missing = s.missing.filter(m => !m.suggested)
  if (!suggestions.length && !accepted.length && !missing.length) return null
  async function pubchem(name: string) {
    setError('')
    try { track('library structure pubchem'); await api.post('knowledge/structures/pubchem/', { name }); load() }
    catch (e) { setError((e as Error).message) }
  }
  return (
    <section className="card lib-structures">
      <h3 className="rule-title">⌬ Structures <span className="muted small">— what the lab says a compound's name means, so its reactions can be drawn</span></h3>
      {error && <p className="error small">{error}</p>}
      {suggestions.length > 0 && <>
        <p className="small"><b>Suggestions to check</b> ({suggestions.length}): accept only what you recognise; every procedure naming the compound will use it.</p>
        <ul className="structure-list">{suggestions.map(k => (
          <li key={k.id} className="structure-item">
            <div><b>{k.name}</b> {k.source === 'figure' && (checked(k.note)
              ? <span className="chip small" title="A formula the paper gives agrees with this reading">✓ formula agrees</span>
              : <span className="chip small error" title="Nothing in the paper to check this reading against: compare it with the drawing">⚠ not checked</span>)}
              <span className="muted small"> · {k.source_label}{k.note && ` · ${k.note}`}{k.doc_title && <> · <Link to={`/library?d=${k.doc}`}>{k.doc_title}</Link></>}</span></div>
            <div className="structure-pair">
              {k.picture && <figure><img src={k.picture} alt={`${k.name} as drawn in the paper`} /><figcaption className="muted small">in the paper</figcaption></figure>}
              <figure><StructurePicture smiles={k.smiles} /><figcaption className="muted small">read as</figcaption></figure>
            </div>
            <code className="small">{k.smiles}</code>
            {admin && <div className="row-actions">
              <button className="small primary" onClick={async () => { track('library structure accept'); await api.post(`knowledge/structures/${k.id}/accept/`, {}); load() }}>✓ Accept</button>
              <button className="small ghost" onClick={async () => { await api.del(`knowledge/structures/${k.id}/`); load() }}>✗ Not this</button>
            </div>}
          </li>))}</ul>
      </>}
      {missing.length > 0 && <>
        <p className="small"><b>Without a structure</b> ({missing.length}): {admin ? 'give one, so the reactions naming it can be drawn.' : 'those who keep the library can give them one.'}</p>
        <ul className="structure-list compact">{missing.slice(0, shown ? 200 : 12).map(m => (
          <li key={m.name}>
            <button className="link" onClick={() => setOpen(open === m.name ? null : m.name)} disabled={!admin}>{m.name}</button>
            <span className="muted small"> · in {m.count} procedure{m.count > 1 ? 's' : ''} · {m.docs.map(d => d.title).join(', ')}</span>
            {admin && open === m.name && <>
              <SetStructure name={m.name} onDone={() => { setOpen(null); load() }} />
              {s.pubchem && <button className="small" onClick={() => pubchem(m.name)}>Look it up in PubChem</button>}
            </>}
          </li>))}</ul>
        {missing.length > 12 && <button className="small ghost" onClick={() => setShown(!shown)}>{shown ? 'Fewer' : `All ${missing.length}`}</button>}
      </>}
      {accepted.length > 0 && <details><summary className="small"><b>Known</b> ({accepted.length})</summary>
        <ul className="structure-list">{accepted.map(k => (
          <li key={k.id} className="structure-item">
            <div><b>{k.name}</b> <span className="muted small">· {k.source_label}{k.set_by && ` · accepted by ${k.set_by}`}{k.note && ` · ${k.note}`}</span></div>
            <StructurePicture smiles={k.smiles} size={140} />
            {admin && <button className="small ghost" onClick={async () => { if (confirm(`Forget the structure of “${k.name}”? Procedures naming it lose it.`)) { await api.del(`knowledge/structures/${k.id}/`); load() } }}>Forget</button>}
          </li>))}</ul></details>}
    </section>
  )
}
