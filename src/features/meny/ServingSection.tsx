import type { ReactNode } from 'react'
import { TimeInput } from '../../shared/DateInput'
import { InfoTooltip } from '../../shared/InfoTooltip'
import { DAY_NAMES, DINNER, LUNCH, MAX_PERIODS, periodError } from './serving'
import type { ServingPeriod } from './serving'

/** En period under redigering; key håller fälten stilla när en rad tas bort. */
export type PeriodDraft = ServingPeriod & { key: number }

export function toPeriodDrafts(serving: ServingPeriod[] | null | undefined): PeriodDraft[] {
  return (serving ?? []).map((p, key) => ({ ...p, days: [...p.days], key }))
}

/** Två val bredvid varandra (radiogrupp). */
export function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: { value: T; label: ReactNode }[]
  onChange: (next: T) => void
}) {
  return (
    <div role="radiogroup" aria-label={label} className="dish-choice">
      {options.map((o, i) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          tabIndex={o.value === value ? 0 : -1}
          className="dish-chip"
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => {
            const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
            if (!step) return
            e.preventDefault()
            const next = (i + step + options.length) % options.length
            onChange(options[next].value)
            ;(e.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus()
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** Serveringstider i rättens och kategorins dialog: alltid, eller valda dagar och tider. */
export function ServingSection({
  id = 'dish-serving',
  info,
  alwaysLabel = 'Alltid',
  mode,
  periods,
  timeZone,
  onMode,
  onChange,
}: {
  /** Fältets id (fokus vid sparfel) och förled för periodernas. */
  id?: string
  /** Texten i (i), före raden om platsens tid. */
  info?: ReactNode
  /** Första valet när det betyder något annat än alltid (rätten följer kategorin). */
  alwaysLabel?: ReactNode
  mode: 'always' | 'chosen'
  periods: PeriodDraft[]
  timeZone: string
  onMode: (next: 'always' | 'chosen') => void
  onChange: (next: PeriodDraft[]) => void
}) {
  const full = periods.length >= MAX_PERIODS
  const add = (p: ServingPeriod) =>
    onChange([...periods, { ...p, days: [...p.days], key: periods.reduce((max, x) => Math.max(max, x.key + 1), 0) }])
  const patch = (key: number, next: Partial<ServingPeriod>) =>
    onChange(periods.map((p) => (p.key === key ? { ...p, ...next } : p)))

  return (
    <fieldset className="dish-serving" id={id} tabIndex={-1}>
      <legend>
        Serveringstider
        <InfoTooltip label="Serveringstider">
          {info ?? 'Utanför tiderna går rätten inte att beställa.'} Går en tid över midnatt (till exempel 17:00 till 02:00) hör den till dagen den börjar. Catering påverkas inte. Tiderna gäller platsens tid ({timeZone}).
        </InfoTooltip>
      </legend>
      <Choice
        label="Serveringstider"
        value={mode}
        options={[
          { value: 'always', label: alwaysLabel },
          { value: 'chosen', label: 'Valda dagar och tider' },
        ]}
        onChange={onMode}
      />
      {mode === 'chosen' && (
        <>
          {periods.map((p, i) => {
            const problem = periodError(p)
            const prefix = `${id}-period-${p.key}`
            const errorId = `${prefix}-error`
            // En ny, tom rad klagar inte förrän något är ifyllt.
            const shown = problem && (p.days.length > 0 || p.from || p.to) ? problem : null
            const overnight = !problem && p.to < p.from
            return (
              <div key={p.key} className="dish-period" role="group" aria-label={`Tid ${i + 1}`}>
                <div className="dish-days" role="group" aria-label="Dagar" aria-describedby={shown?.field === 'days' ? errorId : undefined}>
                  {DAY_NAMES.map((name, d) => {
                    const on = p.days.includes(d + 1)
                    return (
                      <button
                        key={name}
                        type="button"
                        className="dish-chip"
                        aria-pressed={on}
                        onClick={() => patch(p.key, { days: on ? p.days.filter((x) => x !== d + 1) : [...p.days, d + 1].sort((a, b) => a - b) })}
                      >
                        {name}
                      </button>
                    )
                  })}
                </div>
                <div className="dish-times">
                  <div className="form-field">
                    <label htmlFor={`${prefix}-from`}>Från</label>
                    <TimeInput
                      id={`${prefix}-from`}
                      value={p.from}
                      aria-invalid={shown?.field === 'time' ? true : undefined}
                      aria-describedby={shown?.field === 'time' ? errorId : undefined}
                      onChange={(e) => patch(p.key, { from: e.target.value })}
                    />
                  </div>
                  <div className="form-field">
                    <label htmlFor={`${prefix}-to`}>{overnight ? 'Till (nästa dag)' : 'Till'}</label>
                    <TimeInput
                      id={`${prefix}-to`}
                      value={p.to}
                      aria-invalid={shown?.field === 'time' ? true : undefined}
                      aria-describedby={shown?.field === 'time' ? errorId : undefined}
                      onChange={(e) => patch(p.key, { to: e.target.value })}
                    />
                  </div>
                  <button
                    type="button"
                    className="btn outline square dish-period-remove"
                    aria-label={`Ta bort tid ${i + 1}`}
                    onClick={() => onChange(periods.filter((x) => x.key !== p.key))}
                  >
                    Ta bort
                  </button>
                </div>
                {shown && <p id={errorId} className="form-error">{shown.text}</p>}
              </div>
            )
          })}
          {!full && (
            <div className="dish-serving-add">
              <button type="button" className="btn outline square" onClick={() => add(LUNCH)}>Lunch</button>
              <button type="button" className="btn outline square" onClick={() => add(DINNER)}>Middag</button>
              <button type="button" className="btn outline square" onClick={() => add({ days: [], from: '', to: '' })}>Egen tid</button>
            </div>
          )}
          {periods.length === 0 && <p className="dish-serving-empty">Välj minst en tid.</p>}
        </>
      )}
    </fieldset>
  )
}
