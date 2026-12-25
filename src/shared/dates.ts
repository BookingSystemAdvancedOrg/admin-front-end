/** Datum i löpande text, i restaurangens tid: "18 dec", "fre 18 dec", "fre 18 dec 11:30". Året bara när det inte är i år. */

const ZONE = 'Europe/Stockholm'
const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/
const NO_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/

type When = string | number | Date

function parts(when: When) {
  // Utan tidszon är det redan restaurangens klocka: läs den som den står.
  const local = typeof when === 'string' && (DAY_ONLY.test(when) || NO_ZONE.test(when))
  const date = new Date(local ? (DAY_ONLY.test(when) ? `${when}T00:00Z` : `${when}Z`) : when)
  if (Number.isNaN(date.getTime())) return null
  const at: Record<string, string> = {}
  for (const p of new Intl.DateTimeFormat('sv-SE', {
    timeZone: local ? 'UTC' : ZONE,
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date)) at[p.type] = p.value.replace('.', '')
  return at
}

const thisYear = () => new Intl.DateTimeFormat('sv-SE', { timeZone: ZONE, year: 'numeric' }).format(new Date())

function text(when: When, weekday: boolean, time: boolean): string {
  const p = parts(when)
  if (!p) return ''
  return [weekday && p.weekday, p.day, p.month, p.year !== thisYear() && p.year, time && `${p.hour}:${p.minute}`]
    .filter(Boolean)
    .join(' ')
}

/** "18 dec" */
export const formatDay = (when: When): string => text(when, false, false)
/** "fre 18 dec" */
export const formatWeekday = (when: When): string => text(when, true, false)
/** "fre 18 dec 11:30" */
export const formatDayTime = (when: When): string => text(when, true, true)
