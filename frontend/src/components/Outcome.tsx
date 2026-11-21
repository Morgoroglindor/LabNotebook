import { track } from '../telemetry'
import type { Conditions } from '../api'

// How an entry turned out: worked, partly, failed, with why. Kept in the entry's conditions (so it is versioned and in
// the history like any edit), shown in the project's lists, and searchable (outcome:failed, reason:decomposition), so
// a reaction that did not work is found before someone runs it again.
export type OutcomeKind = '' | 'worked' | 'partly' | 'failed'
export const OUTCOMES: Record<Exclude<OutcomeKind, ''>, { label: string; icon: string }> = {
  worked: { label: 'Worked', icon: '✓' }, partly: { label: 'Partly worked', icon: '◐' }, failed: { label: 'Failed', icon: '✗' },
}
export const REASONS = ['no conversion', 'low conversion', 'decomposition', 'side products', 'could not isolate', 'low yield',
  'impure product', 'wrong product', 'insoluble', 'equipment problem', 'other']

export type WithOutcome = Conditions & { outcome?: OutcomeKind; outcome_reason?: string }

export function OutcomeBadge({ c, small }: { c?: WithOutcome | null; small?: boolean }) {
  const o = c?.outcome
  if (!o) return null
  return <span className={`badge outcome ${o} ${small ? 'small' : ''}`} title={c?.outcome_reason ? `Why: ${c.outcome_reason}` : undefined}>
    {OUTCOMES[o].icon} {OUTCOMES[o].label}{c?.outcome_reason && !small ? ` · ${c.outcome_reason}` : ''}</span>
}

/** The outcome of an entry and, when it did not fully work, why. */
export default function OutcomeControl({ value, editable, onChange }: { value: WithOutcome; editable: boolean; onChange: (c: WithOutcome) => void }) {
  const o = value?.outcome || ''
  const reason = value?.outcome_reason || ''
  const custom = reason && !REASONS.includes(reason)
  return (
    <span className="outcome-control">
      <select value={o} disabled={!editable} className={`outcome-select ${o}`} title="How it turned out (searchable: outcome:failed)"
        onChange={e => { const v = e.target.value as OutcomeKind; track('outcome'); onChange({ ...value, outcome: v, outcome_reason: v === 'worked' || !v ? '' : reason }) }}>
        <option value="">Outcome…</option>
        {Object.entries(OUTCOMES).map(([k, v]) => <option key={k} value={k}>{v.icon} {v.label}</option>)}
      </select>
      {(o === 'partly' || o === 'failed') && (
        <select value={custom ? 'other' : reason} disabled={!editable} title="Why (searchable: reason:decomposition)"
          onChange={e => {
            let v = e.target.value
            if (v === 'other') v = (prompt('What went wrong?', custom ? reason : '') || '').trim() || 'other'
            onChange({ ...value, outcome_reason: v })
          }}>
          <option value="">why?</option>
          {REASONS.map(r => <option key={r} value={r}>{r === 'other' && custom ? reason : r}</option>)}
        </select>
      )}
    </span>
  )
}
