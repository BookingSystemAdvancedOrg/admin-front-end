import type { DayPoint, InsightsResponse } from './insights'
import { addDays, isoDay, parseDay, shortDate, weekdayOf } from './stats'

/** Gäster per vecka på Statistik (Overview): veckor måndag till söndag. */

export const WEEKS = 8

/** Veckonummer enligt ISO 8601 (svenska veckor). */
export function isoWeek(iso: string): number {
  const d = parseDay(iso)
  d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7))
  const jan4 = new Date(d.getFullYear(), 0, 4)
  return 1 + Math.round(((d.getTime() - jan4.getTime()) / 86_400_000 - 3 + ((jan4.getDay() + 6) % 7)) / 7)
}

export interface WeekPoint {
  start: string
  week: number
  guests: number
  bookings: number
  noShows: number
  /** Gäster i bokningar som ligger kvar resten av veckan (bara denna vecka). */
  ahead: number
}

/** Dagarna och de kommande bokningarna per vecka, måndag till söndag. */
export function byWeek(days: DayPoint[], upcoming: InsightsResponse['upcoming'], today: string, weeks = WEEKS): WeekPoint[] {
  const monday = addDays(today, -weekdayOf(today))
  const out: WeekPoint[] = []
  for (let i = weeks - 1; i >= 0; i--) {
    const start = addDays(monday, -7 * i)
    out.push({ start, week: isoWeek(start), guests: 0, bookings: 0, noShows: 0, ahead: 0 })
  }
  const weekOf = (date: string) => out.find((w) => w.start <= date && date <= addDays(w.start, 6))
  for (const d of days) {
    const w = weekOf(d.date)
    if (!w) continue
    w.guests += d.guests
    w.bookings += d.bookings
    w.noShows += d.noShows
  }
  for (const u of upcoming ?? []) {
    const w = weekOf(u.date)
    if (!w) continue
    w.guests += u.guests
    w.bookings += u.bookings
    w.ahead += u.guests
  }
  return out
}

/* --- Periodens diagram: dag, vecka eller månad --------------------------- */

export type GroupUnit = 'day' | 'week' | 'month'

export const UNIT_WORD: Record<GroupUnit, string> = { day: 'dag', week: 'vecka', month: 'månad' }

/** Upp till 45 dagar per dag, upp till 180 per vecka, längre per månad. */
export const groupUnit = (days: number): GroupUnit => (days <= 45 ? 'day' : days <= 180 ? 'week' : 'month')

const SUMMED = ['bookings', 'guests', 'orders', 'noShows', 'cancelled', 'revenue', 'cateringRevenue'] as const
export type Sums = Record<(typeof SUMMED)[number], number>

export interface DayGroup {
  key: string
  label: string
  /** Hela namnet, med "hittills" eller antalet dagar när gruppen inte är hel. */
  heading: string
  partial: boolean
  sums: Sums
  /** Förra periodens dagar på samma plats i ordningen. */
  previous?: Sums
  /** Vilka dagar previous är, för verktygstipset. */
  previousFrom?: string
  previousTo?: string
}

const zero = (): Sums => ({ bookings: 0, guests: 0, orders: 0, noShows: 0, cancelled: 0, revenue: 0, cateringRevenue: 0 })

function add(to: Sums, d: DayPoint) {
  for (const k of SUMMED) to[k] += d[k] ?? 0
}

export function groupDays(days: DayPoint[], previous: DayPoint[] | undefined, today: string): DayGroup[] {
  const unit = groupUnit(days.length)
  const years = new Set(days.map((d) => d.date.slice(0, 4))).size > 1
  const out: (DayGroup & { n: number })[] = []
  days.forEach((d, i) => {
    const start =
      unit === 'day' ? d.date : unit === 'week' ? addDays(d.date, -weekdayOf(d.date)) : `${d.date.slice(0, 7)}-01`
    let g = out[out.length - 1]
    if (g?.key !== start) {
      const month = shortDate(start).split(' ')[1]
      const label =
        unit === 'day' ? shortDate(start) : unit === 'week' ? `v.${isoWeek(start)}` : years ? `${month} ${start.slice(2, 4)}` : month
      g = { key: start, label, heading: label, partial: false, sums: zero(), n: 0 }
      out.push(g)
    }
    g.n++
    add(g.sums, d)
    const before = previous?.[i]
    if (before) {
      add((g.previous ??= zero()), before)
      g.previousFrom ??= before.date
      g.previousTo = before.date
    }
  })
  return out.map(({ n, ...g }) => {
    const s = parseDay(g.key)
    const full = unit === 'day' ? 1 : unit === 'week' ? 7 : new Date(s.getFullYear(), s.getMonth() + 1, 0).getDate()
    const end = unit === 'month' ? isoDay(new Date(s.getFullYear(), s.getMonth() + 1, 0)) : addDays(g.key, full - 1)
    const unfinished = g.key <= today && end >= today
    const partial = unfinished || n < full
    const note = unfinished ? 'hittills' : n < full ? `${n} av ${full} dagar` : ''
    return { ...g, partial, heading: note ? `${g.label}, ${note}` : g.label }
  })
}
