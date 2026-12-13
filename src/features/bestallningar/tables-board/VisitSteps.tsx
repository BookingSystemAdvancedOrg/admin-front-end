import { VISIT_STEPS } from './visit'
import './visitSteps.css'
import type { VisitStep } from './visit'

/**
 * Where the visit stands, as five quiet steps: done (filled dot), now (ring,
 * strong label), later (thin ring). Read-only: the next step is always the
 * one primary button below it.
 */
export function VisitSteps({ current }: { current: VisitStep }) {
  const at = VISIT_STEPS.findIndex((s) => s.id === current)
  return (
    <ol className="visit-steps" aria-label="Besöket">
      {VISIT_STEPS.map((s, i) => (
        <li key={s.id} className={i < at ? 'is-done' : i === at ? 'is-now' : ''} aria-current={i === at ? 'step' : undefined}>
          <span className="visit-dot" aria-hidden="true" />
          <span className="visit-label">{s.label}</span>
        </li>
      ))}
    </ol>
  )
}
