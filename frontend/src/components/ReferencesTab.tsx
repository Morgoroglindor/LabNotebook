import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { api, canWrite, type Project, type User } from '../api'

interface Reference { id: number; doi: string; text: string; short: string; cited_in: { id: number; code: string; title: string }[]; added_by: User; added_at: string }

/** The papers cited in the project's entries (❞ Cite in the editor), looked up by DOI: the full reference in ACS style,
 *  which entries cite it, and an export for Zotero, Mendeley or EndNote. */
export default function ReferencesTab({ project }: { project: Project }) {
  const [refs, setRefs] = useState<Reference[] | null>(null)
  const [doi, setDoi] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState<number | null>(null)
  const write = canWrite(project.my_role)
  const load = () => api.get<Reference[]>(`references/?project=${project.id}`).then(setRefs)
  useEffect(() => { load() }, [project.id])                // eslint-disable-line react-hooks/exhaustive-deps
  async function add(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('')
    try { await api.post('references/', { project: project.id, doi }); setDoi(''); load() } catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }
  return (
    <div>
      {write && <form className="card row-form" onSubmit={add}>
        <label className="grow">Add a reference by its DOI (or cite it from an entry's text with ❞ Cite)
          <input value={doi} onChange={e => setDoi(e.target.value)} placeholder="10.1021/jacs.1c01234 or https://doi.org/…" /></label>
        <button className="primary" disabled={busy || !doi.trim()}>{busy ? 'Looking it up…' : 'Add'}</button>
      </form>}
      {error && <p className="error small">{error}</p>}
      {refs === null ? <p className="muted">Loading…</p> : refs.length === 0 ? <div className="empty small">No references yet. In an entry, ❞ Cite in the toolbar puts “(Smith et al. 2021)” in the text and the paper here.</div> : <>
        <div className="row-actions">
          <a className="button small" href={`/api/references/export/?project=${project.id}&as=bib`}>⤓ BibTeX</a>
          <a className="button small" href={`/api/references/export/?project=${project.id}&as=ris`}>⤓ RIS (EndNote, Mendeley)</a>
          <span className="muted small">{refs.length} reference{refs.length === 1 ? '' : 's'}, in the order they were added</span>
        </div>
        <ol className="references">{refs.map(r => (
          <li key={r.id}>
            <div>{r.text.replace(` https://doi.org/${r.doi}`, ' ')}<a href={`https://doi.org/${r.doi}`} target="_blank" rel="noreferrer">doi:{r.doi}</a></div>
            <div className="muted small">
              {r.cited_in.length ? <>cited in {r.cited_in.map((e, i) => <span key={e.id}>{i ? ', ' : ''}<Link className="code" to={`/e/${e.id}`}>{e.code}</Link></span>)}</> : 'not cited in an entry'}
              {' · '}added by {r.added_by.name}
              {' · '}<button className="link small" onClick={async () => { await navigator.clipboard.writeText(r.text); setCopied(r.id); setTimeout(() => setCopied(null), 1500) }}>{copied === r.id ? 'copied' : 'copy'}</button>
              {write && !r.cited_in.length && <> · <button className="link small" onClick={async () => { await api.del(`references/${r.id}/`); load() }}>remove</button></>}
            </div>
          </li>))}</ol>
      </>}
    </div>
  )
}
