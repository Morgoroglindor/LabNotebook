// The backend's REST API (Django, /api/...). Session cookie for login; the CSRF token from its cookie on changes.

export type Role = 'owner' | 'member' | 'viewer'
export interface ResearchGroup { id: number; name: string; people: number; projects: { id: number; code: string; name: string }[] }
export type Category = 'admin' | 'pi' | 'lab_manager' | 'postdoc' | 'graduate' | 'technician' | 'undergraduate' | 'visitor'
export interface User { id: number; username: string; name: string; is_staff: boolean; category: Category; group?: number | null; group_name?: string | null }
/** The positions in the lab, in order of seniority; what each may do is by right (as the backend's Profile). */
export const CATEGORIES: [Category, string][] = [['admin', 'Admin'], ['pi', 'PI'], ['lab_manager', 'Lab manager'], ['postdoc', 'Postdoc'],
  ['graduate', 'Graduate'], ['technician', 'Technician'], ['undergraduate', 'Undergraduate'], ['visitor', 'Visitor']]
export const CATEGORY_NAME = Object.fromEntries(CATEGORIES) as Record<Category, string>
type Who = { category?: Category } | null | undefined
const has = (u: Who, cs: Category[]) => !!u?.category && cs.includes(u.category)
/** Undergraduates and visitors: no projects of their own, share links or access keys; their entries are approved. */
export const supervised = (u: Who) => has(u, ['undergraduate', 'visitor'])
/** Admins, PIs and lab managers look after accounts (PIs and lab managers: those of the positions below them). */
export const managesAccounts = (u: Who) => has(u, ['admin', 'pi', 'lab_manager'])
/** PIs and postdocs read every project of their group, and have the supervision page. */
export const readsAll = (u: Who) => has(u, ['pi', 'postdoc'])
/** The positions a PI or lab manager gives and manages. */
export const MANAGED: Category[] = ['postdoc', 'graduate', 'technician', 'undergraduate', 'visitor']
export interface Project {
  id: number; code: string; name: string; description: string; archived: boolean; created_at: string
  my_role: Role | null; experiment_count: number; sample_count: number; group: number | null; group_name: string | null
}
export interface Member { id: number; user: User; role: Role }
export interface Sample {
  id: number; code: string; project: number; experiment: number | null; experiment_code: string | null
  number: number; name: string; smiles: string; inchikey: string; notes: string; created_at: string; dataset_count: number
  location: string; amount: string; appearance: string; parent?: number | null; parent_code?: string | null
}
export interface ExperimentListItem {
  id: number; code: string; project: number; number: number; title: string; status: 'draft' | 'ongoing' | 'done'
  version: number; created_by: User; created_at: string; updated_at: string
  signed_by: User | null; signed_at: string | null; witnessed_by: User | null; witnessed_at: string | null; locked: boolean
  sample_count: number; attachment_count: number; repeat_of: number | null; repeat_of_code: string | null
  type: number | null; type_name: string; type_icon: string
}
/** What kind of experiment an entry is: its sections, the headings it starts with, its results table's columns. */
export type Section = 'drawing' | 'stoich' | 'conditions' | 'samples' | 'results'
export interface ResultColumn { key: string; label: string; unit: string; kind: 'number' | 'text' }
export interface ExperimentType {
  id: number; name: string; icon: string; description: string; project: number | null; sections: Section[]; headings: string[]
  columns: ResultColumn[]; key: string; archived: boolean; entry_count: number | null; tab?: boolean
  conditions: ConditionField[]
}
/** A condition an entry of a kind notes as a field (an assay's cells, an electrochemistry's electrolyte …). */
export interface ConditionField { key: string; label: string; placeholder: string }
export interface ResultRow {
  id: number; project: number; type: number; experiment: number | null; experiment_code: string | null; sample: number | null
  sample_code: string | null; dataset?: number | null; values: Record<string, number | string>; note: string; created_by: User; created_at: string
  updated_at: string; locked: boolean
}
/** Whether an entry of this type has a section (an entry with no type: a synthesis, as before types). */
export const hasSection = (t: ExperimentType | null | undefined, s: Section) => !t || t.sections.includes(s)
export interface Attachment { id: number; experiment: number; original_name: string; content_type: string; size: number
  sha256: string; is_image: boolean; uploaded_by: User; uploaded_at: string }
export interface Addendum { id: number; body: Record<string, unknown>; author: User; created_at: string }
export interface AuditEvent {
  id: number; at: string; user: User | null; action: string; experiment: number | null; experiment_code: string | null
  sample: number | null; sample_code: string | null; dataset: number | null; dataset_name: string | null
  attachment: number | null; version: number | null; detail: Record<string, any>
}
export interface Molecule { smiles: string; inchikey: string; formula: string; exact: number; mw: number; role: 'reactant' | 'product' | null }
export interface Experiment extends ExperimentListItem {
  project_code: string; body: Record<string, unknown>; drawing: Record<string, unknown> | null
  smiles: string; inchikeys: string; stoich: Record<string, Record<string, number | boolean>>; samples: Sample[]
  attachments: Attachment[]; addenda: Addendum[]; procedure: Record<string, any>
  molecules: StoredMolecule[]; archive_sha256: string; conditions: Conditions
  type_detail: ExperimentType | null
}
export interface VersionItem { version: number; title: string; saved_at: string; saved_by: User | null; changes: string[] }
export interface Plot {
  id: string; title: string; xlabel: string; ylabel: string; note?: string
  traces: { name: string; x: (number | null)[]; y: (number | null)[] }[]
  marks?: { x: number; label: string }[]
  xreverse?: boolean                                  // NMR: δ falls to the right
}
export interface Dataset {
  id: number; project: number | null; experiment: number | null; experiment_code: string | null; label: string
  sample: number | null; sample_code: string | null; original_name: string; size: number; sha256: string
  technique: string; technique_label: string; reader: string; status: 'parsed' | 'failed' | 'stored' | 'reading'; error: string
  summary: Record<string, any>; notes: string; uploaded_by: User; uploaded_at: string; method?: number | null; method_name?: string | null
  preview?: { plots?: Plot[] }
  analysis?: { layout?: any; fit?: any }
}

/** Where a data file opens: in its entry (the Data section), or on its sample's page when it is of a sample. */
export const dataHref = (id: number, sample?: number | null, experiment?: number | null) =>
  (sample ? `/s/${sample}?d=${id}` : experiment ? `/e/${experiment}?d=${id}` : `/compare?ids=${id}`)

export class ApiError extends Error {
  status: number
  data: any
  constructor(status: number, data: any) {
    super(messageOf(data) || `Request failed (${status})`)
    this.status = status
    this.data = data
  }
}

function messageOf(data: any): string {
  if (!data) return ''
  if (typeof data === 'string') return data
  if (data.detail) return String(data.detail)
  return Object.entries(data).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(' ') : v}`).join('; ')
}

function csrf(): string {
  return document.cookie.split('; ').find(c => c.startsWith('csrftoken='))?.split('=')[1] ?? ''
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  let payload: BodyInit | undefined
  if (body instanceof FormData) payload = body
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body) }
  if (method !== 'GET') headers['X-CSRFToken'] = decodeURIComponent(csrf())
  const r = await fetch(`/api/${url}`, { method, headers, body: payload, credentials: 'same-origin' })
  const text = await r.text()
  const data = text ? JSON.parse(text) : null
  if (!r.ok) throw new ApiError(r.status, data)
  return data as T
}

export const api = {
  get: <T>(url: string) => request<T>('GET', url),
  post: <T>(url: string, body?: unknown) => request<T>('POST', url, body ?? {}),
  patch: <T>(url: string, body: unknown) => request<T>('PATCH', url, body),
  del: <T>(url: string, body?: unknown) => request<T>('DELETE', url, body),
}

export const canWrite = (role: Role | null | undefined) => role === 'owner' || role === 'member'

export function formatDate(s: string) {
  return new Date(s).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

export function formatSize(n: number) {
  if (n < 1024) return `${n} B`
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} kB`
  return `${(n / 1024 ** 2).toFixed(1)} MB`
}

/** C9H9NO4 -> C₉H₉NO₄ (digits after an element or a closing bracket become subscripts). */
export function formulaText(f: string) {
  const sub = '₀₁₂₃₄₅₆₇₈₉'
  return f.replace(/([A-Za-z)\]])(\d+)/g, (_m, a: string, d: string) => a + [...d].map(c => sub[Number(c)]).join(''))
}

/** "Wednesday, 19 November 2026" */
export function longDay(s: string | Date) {
  return new Date(s).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
}

export function timeOf(s: string) {
  return new Date(s).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}

/** The words of an editor document, for comparing versions: headings, paragraphs, table cells, and the files, data
 *  and dates placed in it as [file: name] / [data: name] / [date: …]. One line per block. */
export function plainText(doc: any): string {
  const lines: string[] = []
  const inline = (n: any): string => n.type === 'text' ? (n.marks?.some((m: any) => m.type === 'strike') ? `~~${n.text}~~` : n.text)
    : n.type === 'hardBreak' ? ' ' : (n.content || []).map(inline).join('')
  const walk = (n: any, prefix = '') => {
    if (!n) return
    switch (n.type) {
      case 'heading': lines.push(`${'#'.repeat(n.attrs?.level || 2)} ${inline(n)}`); return
      case 'paragraph': lines.push(prefix + inline(n)); return
      case 'fileEmbed': lines.push(`[file: ${n.attrs?.name}]`); return
      case 'datasetEmbed': lines.push(`[data: ${n.attrs?.name}]`); return
      case 'dateStamp': lines.push(`[date: ${longDay(n.attrs?.date)}${n.attrs?.author ? ` · ${n.attrs.author}` : ''}]`); return
      case 'tableRow': lines.push('| ' + (n.content || []).map((c: any) => (c.content || []).map(inline).join(' ')).join(' | ') + ' |'); return
      case 'listItem': (n.content || []).forEach((c: any) => walk(c, prefix || '• ')); return
      default: (n.content || []).forEach((c: any) => walk(c, prefix))
    }
  }
  walk(doc)
  return lines.filter((l, i) => l.trim() || (i > 0 && lines[i - 1].trim())).join('\n')
}

export interface EntryRef { id: number; code: string; title: string; created_at: string; status: string; locked: boolean; author: string }
export interface Related {
  repeat_of: EntryRef | null; repeats: EntryRef[]
  links_out: { code: string; entry: EntryRef | null; sample: { id: number; code: string; name: string } | null }[]
  links_in: EntryRef[]
  compounds: { inchikey: string; formula: string; role: string | null; made_in: EntryRef[]; used_in: EntryRef[]; samples: { id: number; code: string; name: string }[] }[]
}
export interface Template { id: number; name: string; description: string; project: number | null; body: Record<string, any>; created_by: User; created_at: string; archived: boolean }
export interface Comment { id: number; body: string; created_at: string; author: User; resolved_at: string | null; resolved_by: User | null }
export interface Notice { id: number; kind: string; text: string; created_at: string; read: boolean; experiment: number | null; actor: User | null }

export interface StoredMolecule { inchikey: string; smiles: string; formula: string; role: string | null; mw?: number }
export interface Conditions { temperature?: string; time?: string; solvent?: string; atmosphere?: string; scale?: string; notes?: string
  outcome?: '' | 'worked' | 'partly' | 'failed'; outcome_reason?: string }
export interface ReactionRow extends Omit<EntryRef, 'author'> {
  project: string; author: User; molecules: StoredMolecule[]; stoich: Record<string, Record<string, number | boolean>>
  conditions: Conditions; smiles: string; signed_at: string | null; witnessed: boolean; updated_at: string; aim: string; conclusion: string
  samples: { id: number; code: string; name: string; inchikey: string; results: { kind: string; dataset: number; rt?: number; purity?: number; nm?: number; lambda_max?: number; name: string }[] }[]
}
export interface Calibration { id: number; project: number; name: string; kind: 'lc' | 'uv'; nm: number; rt: number | null; rt_tol: number; unit: string
  standards: { dataset: number; conc: number }[]; unknowns: { dataset: number; dilution: number }[]; through_zero: boolean; created_by: User; created_at: string }
export interface Compound { id: number; project: number; name: string; entry: { name: string; rt: number; lmax?: number[]; mz?: number }; dataset: number | null; created_by: User }
