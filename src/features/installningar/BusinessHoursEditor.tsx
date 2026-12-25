import { useState } from 'react'
import { DAY_LABEL, WEEKDAYS, isOvernight } from './locationApi'
import type { BusinessHours, BusinessHoursInterval, Weekday } from './locationApi'
import { TimeInput } from '../../shared/DateInput'
import { Icon } from '../../shared/Icon'
import './businessHours.css'

const NEXT_DAY: Record<Weekday, Weekday> = {
  monday: 'tuesday', tuesday: 'wednesday', wednesday: 'thursday', thursday: 'friday',
  friday: 'saturday', saturday: 'sunday', sunday: 'monday',
}

const clock = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

const toMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))

/**
 * Nästa intervall på en dag: 11-22 på en tom dag, annars efter det som stänger
 * senast (3 timmar efter stängning, 4 timmar långt, högst 23:59) så att det inte
 * överlappar. Efter ett pass över midnatt: 17-22. Finns ingen plats efter
 * (stänger efter 22:59) föreslås en tid före det första, annars null.
 */
export function nextInterval(existing: BusinessHoursInterval[]): BusinessHoursInterval | null {
  if (existing.length === 0) return { opensAt: '11:00', closesAt: '22:00' }
  if (existing.some((i) => toMinutes(i.closesAt) <= toMinutes(i.opensAt))) {
    return { opensAt: '17:00', closesAt: '22:00' }
  }
  const closes = Math.max(...existing.map((i) => toMinutes(i.closesAt)))
  const start = Math.min(closes + 180, 23 * 60)
  if (start >= closes + 60) return { opensAt: clock(start), closesAt: clock(Math.min(start + 240, 23 * 60 + 59)) }
  const before = Math.min(...existing.map((i) => toMinutes(i.opensAt))) - 60
  return before >= 60 ? { opensAt: clock(Math.max(before - 240, 0)), closesAt: clock(before) } : null
}

const SHORT_DAY = Object.fromEntries(WEEKDAYS.map((d) => [d, DAY_LABEL[d].slice(0, 3)])) as Record<Weekday, string>

/** "Kopiera": vilka dagar som ska få samma tider. Ändrar bara formuläret, så Ångra ändringar gäller. */
function CopyHours({ from, onCopy }: { from: Weekday; onCopy: (days: Weekday[]) => void }) {
  const [picked, setPicked] = useState<Weekday[]>([])
  const others = (days: Weekday[]) => days.filter((d) => d !== from)
  return (
    <fieldset className="hours-copy">
      <legend className="sr-only">Kopiera {DAY_LABEL[from].toLowerCase()}ens tider till</legend>
      <div className="hours-copy-days">
        {WEEKDAYS.map((d) => (
          <label key={d} className="hours-copy-day">
            <input
              type="checkbox"
              checked={d === from || picked.includes(d)}
              disabled={d === from}
              onChange={(e) => setPicked((p) => (e.target.checked ? [...p, d] : p.filter((x) => x !== d)))}
            />
            {SHORT_DAY[d]}
          </label>
        ))}
      </div>
      <div className="hours-copy-actions">
        <button type="button" className="btn outline square" onClick={() => setPicked(others(WEEKDAYS.slice(0, 5)))}>Vardagar</button>
        <button type="button" className="btn outline square" onClick={() => setPicked(others([...WEEKDAYS]))}>Alla dagar</button>
        <button type="button" className="btn primary square" disabled={picked.length === 0} onClick={() => onCopy(picked)}>Kopiera</button>
      </div>
    </fieldset>
  )
}

/**
 * Redigerbara öppettider per veckodag, en-till-en mot Location-schemat
 * businessHours (alla sju dagar, 0+ tidsintervall per dag - tom lista = stängt).
 */
export function BusinessHoursEditor({
  value,
  onChange,
  disabled,
  errors = {},
}: {
  value: BusinessHours
  onChange: (next: BusinessHours) => void
  disabled?: boolean
  /** Dagens fel, under dagens tider. */
  errors?: Partial<Record<Weekday, string>>
}) {
  const [copying, setCopying] = useState<Weekday | null>(null)

  function copy(from: Weekday, days: Weekday[]) {
    onChange({ ...value, ...Object.fromEntries(days.map((d) => [d, value[from].map((i) => ({ ...i }))])) })
    closeCopy(from)
  }

  /** Stäng panelen och ge dagens Kopiera fokus igen (tangentbordet tappar annars sin plats). */
  function closeCopy(day: Weekday) {
    setCopying(null)
    document.getElementById(`hours-copy-${day}`)?.focus()
  }

  function updateDay(day: Weekday, intervals: BusinessHoursInterval[]) {
    onChange({ ...value, [day]: intervals })
  }

  function addInterval(day: Weekday) {
    const next = nextInterval(value[day])
    if (next) updateDay(day, [...value[day], next])
  }

  function removeInterval(day: Weekday, index: number) {
    updateDay(
      day,
      value[day].filter((_, i) => i !== index),
    )
  }

  function updateInterval(
    day: Weekday,
    index: number,
    field: keyof BusinessHoursInterval,
    time: string,
  ) {
    updateDay(
      day,
      value[day].map((interval, i) =>
        i === index ? { ...interval, [field]: time } : interval,
      ),
    )
  }

  return (
    <div className="hours-editor">
      {WEEKDAYS.map((day) => {
        const invalid = errors[day] ? { 'aria-invalid': true as const, 'aria-describedby': `hours-error-${day}` } : {}
        return (
          <div
            key={day}
            className="hours-editor-row"
            onKeyDown={(e) => {
              if (e.key === 'Escape' && copying === day) closeCopy(day)
            }}
          >
            <strong className="hours-editor-day">{DAY_LABEL[day]}</strong>
            <div className="hours-editor-intervals">
              {value[day].length === 0 && (
                <span className="cell-muted">Stängt</span>
              )}
              {value[day].map((interval, index) => (
                <span key={index} className="hours-editor-interval">
                  <TimeInput
                    {...invalid}
                    aria-label={`${DAY_LABEL[day]} öppnar`}
                    value={interval.opensAt}
                    disabled={disabled}
                    onChange={(e) =>
                      updateInterval(day, index, 'opensAt', e.target.value)
                    }
                  />
                  <span aria-hidden="true">-</span>
                  <TimeInput
                    {...invalid}
                    aria-label={`${DAY_LABEL[day]} stänger`}
                    value={interval.closesAt}
                    disabled={disabled}
                    onChange={(e) =>
                      updateInterval(day, index, 'closesAt', e.target.value)
                    }
                  />
                  {isOvernight(interval) && interval.opensAt !== interval.closesAt && (
                    <span className="cell-muted hours-editor-next">
                      {interval.closesAt === '00:00' ? 'till midnatt' : `natt mot ${DAY_LABEL[NEXT_DAY[day]].toLowerCase()}`}
                    </span>
                  )}
                  {!disabled && (
                    <button
                      type="button"
                      className="link-action danger"
                      aria-label={`Ta bort tid för ${DAY_LABEL[day]}`}
                      onClick={() => removeInterval(day, index)}
                    >
                      <Icon name="close" size={14} />
                    </button>
                  )}
                </span>
              ))}
              {errors[day] && <p id={`hours-error-${day}`} className="field-error hours-editor-error">{errors[day]}</p>}
            </div>
            {!disabled && (
              <div className="hours-editor-actions">
                {value[day].length > 0 && (
                  <button
                    type="button"
                    id={`hours-copy-${day}`}
                    className="link-action"
                    aria-label={`Kopiera ${DAY_LABEL[day].toLowerCase()}ens tider`}
                    aria-expanded={copying === day}
                    onClick={() => setCopying(copying === day ? null : day)}
                  >
                    Kopiera
                  </button>
                )}
                {nextInterval(value[day]) && (
                  <button type="button" className="link-action" onClick={() => addInterval(day)}>
                    <Icon name="plus" size={16} />
                    Lägg till tid
                  </button>
                )}
              </div>
            )}
            {copying === day && value[day].length > 0 && <CopyHours from={day} onCopy={(days) => copy(day, days)} />}
          </div>
        )
      })}
    </div>
  )
}
