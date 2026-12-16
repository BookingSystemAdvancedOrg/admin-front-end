import { DAY_LABEL, WEEKDAYS, isOvernight } from './locationApi'
import type { BusinessHours, BusinessHoursInterval, Weekday } from './locationApi'
import { TimeInput } from '../../shared/DateInput'
import { Icon } from '../../shared/Icon'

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
 * överlappar. Efter ett pass över midnatt: 17-22. Finns ingen plats kvar
 * (stänger efter 22:59) returneras null.
 */
export function nextInterval(existing: BusinessHoursInterval[]): BusinessHoursInterval | null {
  if (existing.length === 0) return { opensAt: '11:00', closesAt: '22:00' }
  if (existing.some((i) => toMinutes(i.closesAt) <= toMinutes(i.opensAt))) {
    return { opensAt: '17:00', closesAt: '22:00' }
  }
  const closes = Math.max(...existing.map((i) => toMinutes(i.closesAt)))
  const start = Math.min(closes + 180, 23 * 60)
  if (start < closes + 60) return null
  return { opensAt: clock(start), closesAt: clock(Math.min(start + 240, 23 * 60 + 59)) }
}

/**
 * Redigerbara öppettider per veckodag, en-till-en mot Location-schemat
 * businessHours (alla sju dagar, 0+ tidsintervall per dag - tom lista = stängt).
 */
export function BusinessHoursEditor({
  value,
  onChange,
  disabled,
}: {
  value: BusinessHours
  onChange: (next: BusinessHours) => void
  disabled?: boolean
}) {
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
      {WEEKDAYS.map((day) => (
        <div key={day} className="hours-editor-row">
          <strong className="hours-editor-day">{DAY_LABEL[day]}</strong>
          <div className="hours-editor-intervals">
            {value[day].length === 0 && (
              <span className="cell-muted">Stängt</span>
            )}
            {value[day].map((interval, index) => (
              <span key={index} className="hours-editor-interval">
                <TimeInput
                  aria-label={`${DAY_LABEL[day]} öppnar`}
                  value={interval.opensAt}
                  disabled={disabled}
                  onChange={(e) =>
                    updateInterval(day, index, 'opensAt', e.target.value)
                  }
                />
                <span aria-hidden="true">-</span>
                <TimeInput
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
            {!disabled && (
              <button
                type="button"
                className="link-action"
                disabled={!nextInterval(value[day])}
                onClick={() => addInterval(day)}
              >
                <Icon name="plus" size={16} />
                Lägg till tid
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  )
}
