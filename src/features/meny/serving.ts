/**
 * Serveringstider: när på veckan en rätt går att se och beställa. Samma regel
 * som backenden: null/tom = alltid; annars bara inom en period, i platsens
 * tid. Start är med, slutet inte. Slut före start går över midnatt och hör
 * till dagen perioden börjar. Datumfönstret (availableFrom/availableUntil) och
 * pausen bor i schedule.ts.
 */
import { utcToZonedInput } from './schedule'

export interface ServingPeriod {
  /** ISO-veckodagar, 1 = måndag. */
  days: number[]
  /** "HH:MM" */
  from: string
  to: string
}

export const MAX_PERIODS = 6
export const DAY_NAMES = ['Mån', 'Tis', 'Ons', 'Tor', 'Fre', 'Lör', 'Sön'] as const

export const LUNCH: ServingPeriod = { days: [1, 2, 3, 4, 5], from: '11:00', to: '14:00' }
export const DINNER: ServingPeriod = { days: [1, 2, 3, 4, 5, 6, 7], from: '17:00', to: '22:00' }

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))

/** Felet i en period, på svenska, eller null när den duger. */
export function periodError(p: ServingPeriod): { field: 'days' | 'time'; text: string } | null {
  if (!p.days.length) return { field: 'days', text: 'Välj minst en dag.' }
  if (!TIME.test(p.from) || !TIME.test(p.to)) return { field: 'time', text: 'Skriv start och slut, till exempel 11:00 och 14:00.' }
  if (p.from === p.to) return { field: 'time', text: 'Start och slut kan inte vara samma tid.' }
  return null
}

/** Går tiderna att spara? "Alltid" alltid; valda kräver minst en hel period. */
export function periodsValid(mode: 'always' | 'chosen', periods: ServingPeriod[]): boolean {
  return mode === 'always' || (periods.length > 0 && periods.every((p) => !periodError(p)))
}

/** Serveras rätten just nu (platsens tid)? */
export function servedAt(serving: ServingPeriod[] | null | undefined, now: Date, timeZone: string): boolean {
  if (!serving?.length) return true
  const local = utcToZonedInput(now.toISOString(), timeZone)
  const day = new Date(`${local.slice(0, 10)}T00:00:00Z`).getUTCDay() || 7
  const yesterday = day === 1 ? 7 : day - 1
  const at = minutesOf(local.slice(11, 16))
  return serving.some((p) => {
    const from = minutesOf(p.from)
    const to = minutesOf(p.to)
    if (from < to) return p.days.includes(day) && at >= from && at < to
    return (p.days.includes(day) && at >= from) || (p.days.includes(yesterday) && at < to)
  })
}

/** Tiderna som gäller en rätt: dess egna, annars kategorins; null = alltid (som backenden). */
export function effectiveServing(
  own: ServingPeriod[] | null | undefined,
  category: ServingPeriod[] | null | undefined,
): ServingPeriod[] | null {
  return normalizeServing(own) ?? normalizeServing(category)
}

function daysLabel(days: number[]): string {
  const sorted = [...days].sort((a, b) => a - b)
  if (sorted.length === 7) return 'alla dagar'
  const name = (d: number) => DAY_NAMES[d - 1].toLowerCase()
  const parts: string[] = []
  for (let i = 0; i < sorted.length; ) {
    let j = i
    while (sorted[j + 1] === sorted[j] + 1) j += 1
    if (j - i >= 2) parts.push(`${name(sorted[i])}-${name(sorted[j])}`)
    else for (let k = i; k <= j; k++) parts.push(name(sorted[k]))
    i = j + 1
  }
  return parts.join(', ')
}

const shortTime = (time: string) => (time.endsWith(':00') ? time.slice(0, 2) : time)

/** "mån-fre 11-14", flera perioder med punkt emellan; "" när rätten alltid serveras. */
export function servingLabel(serving: ServingPeriod[] | null | undefined): string {
  return (serving ?? []).map((p) => `${daysLabel(p.days)} ${shortTime(p.from)}-${shortTime(p.to)}`).join(' · ')
}

/** Samma form oavsett nyckelordning och dagarnas ordning; tom lista = null. */
export function normalizeServing(serving: ServingPeriod[] | null | undefined): ServingPeriod[] | null {
  if (!serving?.length) return null
  return serving.map((p) => ({ days: [...p.days].sort((a, b) => a - b), from: p.from, to: p.to }))
}
