import { tableTitle, type TableInfo } from '../../shared/tables'
import type { BusinessHoursInterval, SpecialDay, SpecialDayKind, TableRule } from './locationApi'

/**
 * Regler för bord vid onlinebokning och avvikande öppettider - samma regler
 * som backendens shared/booking_rules.py (servern kontrollerar dem igen).
 */

export const MAX_PARTY = 50
export const MIN_COMBINATION = 2
export const MAX_COMBINATION = 6

export function defaultMin(seats: number): number {
  return Math.max(1, Math.ceil(seats / 2))
}

export interface RowState {
  online: boolean
  min: string
  max: string
}

export interface ComboDraft {
  tableIds: string[]
  min: string
  max: string
}

export function whole(value: string): number | null {
  return /^\d+$/.test(value.trim()) ? Number(value) : null
}

export function rowsFor(tables: TableInfo[], rules: Record<string, TableRule>): Record<string, RowState> {
  const rows: Record<string, RowState> = {}
  for (const t of tables) {
    const rule = rules[t.tableId]
    rows[t.tableId] = rule
      ? { online: rule.online, min: String(rule.minParty), max: String(Math.min(rule.maxParty, t.seats)) }
      : { online: true, min: String(defaultMin(t.seats)), max: String(t.seats) }
  }
  return rows
}

/** Reglerna att spara: bara bord vars inställning skiljer sig från standard. */
export function rulesToSave(
  tables: TableInfo[],
  rows: Record<string, RowState>,
): { rules: Record<string, TableRule>; error: string | null } {
  const rules: Record<string, TableRule> = {}
  for (const t of tables) {
    const row = rows[t.tableId]
    if (!row) continue
    const min = whole(row.min)
    const max = whole(row.max)
    const name = tableTitle(t.label)
    if (min === null || max === null || min < 1 || max < 1 || min > MAX_PARTY || max > MAX_PARTY) {
      return { rules, error: `${name}: skriv antal personer från 1 till ${MAX_PARTY}.` }
    }
    if (min > max) return { rules, error: `${name}: minst är större än högst. Rätta siffrorna.` }
    if (max > t.seats) return { rules, error: `${name}: bordet har ${t.seats} platser. Skriv högst ${t.seats} personer.` }
    if (row.online && min === defaultMin(t.seats) && max === t.seats) continue
    rules[t.tableId] = { minParty: min, maxParty: max, online: row.online }
  }
  return { rules, error: null }
}


export const KIND_LABEL: Record<SpecialDayKind, string> = {
  closed: 'Stängt',
  closed_hours: 'Fullbokat vissa tider',
  hours: 'Andra öppettider',
  no_online: 'Ingen onlinebokning',
}

/** Valet i listan Typ: 'hours' får inte förväxlas med fullbokade tider. */
export const KIND_OPTION: Record<SpecialDayKind, string> = {
  ...KIND_LABEL,
  hours: 'Andra öppettider (öppet bara då)',
}
export const NOTE_MAX = 80
export const DAYS_AHEAD = 730
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/

export interface Draft {
  date: string
  /** Sista dagen (YYYY-MM-DD) när samma typ gäller flera dagar i rad; '' = bara date. */
  dateTo: string
  kind: SpecialDayKind
  intervals: BusinessHoursInterval[]
  note: string
}

export function emptyDraft(): Draft {
  return { date: '', dateTo: '', kind: 'closed', intervals: [{ opensAt: '17:00', closesAt: '22:00' }], note: '' }
}

/** `booked`: tiderna är fullbokade tider (kind 'closed_hours'), samma regler. */
export function intervalsError(intervals: BusinessHoursInterval[], booked = false): string | null {
  if (intervals.length === 0) return booked ? 'Lägg till minst en fullbokad tid.' : 'Lägg till minst en öppettid.'
  for (const { opensAt, closesAt } of intervals) {
    if (!TIME.test(opensAt) || !TIME.test(closesAt)) return 'Skriv tiderna som timmar och minuter, till exempel 11:30.'
    if (opensAt >= closesAt && booked) return 'Fullbokat till måste vara efter Fullbokat från. Ändra tiderna, till exempel 17:00 till 20:00.'
    if (opensAt >= closesAt) return 'Stängningstiden är före öppningstiden. Ändra tiderna, till exempel 11:00 till 22:00.'
  }
  const sorted = [...intervals].sort((a, b) => a.opensAt.localeCompare(b.opensAt))
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i - 1].closesAt > sorted[i].opensAt && booked) return 'Två fullbokade tider går in i varandra. Ändra dem så att de inte krockar.'
    if (sorted[i - 1].closesAt > sorted[i].opensAt) return 'Två öppettider går in i varandra. Ändra dem så att de inte krockar.'
  }
  return null
}

export function timesText(intervals: BusinessHoursInterval[] = []): string {
  return intervals.map((i) => `${i.opensAt}-${i.closesAt}`).join(', ')
}

// En fullbokad tid till midnatt sparas som 23:59 (backendens "resten av natten",
// även timmarna efter midnatt) men skrivs och visas som 00:00.
export function closedToStore(intervals: BusinessHoursInterval[]): BusinessHoursInterval[] {
  return intervals.map((i) => (i.closesAt === '00:00' ? { ...i, closesAt: '23:59' } : i))
}

export function closedText(intervals: BusinessHoursInterval[] = []): string {
  return timesText(intervals.map((i) => (i.closesAt === '23:59' ? { ...i, closesAt: '00:00' } : i)))
}

/** "Fullbokat 17:00-20:00" */
export function bookedText(intervals: BusinessHoursInterval[] = []): string {
  return `Fullbokat ${closedText(intervals)}`
}

export function describe(day: SpecialDay): string {
  if (day.kind === 'hours') return `${KIND_LABEL.hours} ${timesText(day.intervals)}`
  if (day.kind === 'closed_hours') return bookedText(day.intervals)
  return KIND_LABEL[day.kind]
}

export function sortDays(days: SpecialDay[]): SpecialDay[] {
  return [...days].sort((a, b) => a.date.localeCompare(b.date))
}

/** Backendens tak (shared/booking_rules.py MAX_SPECIAL_DAYS). */
export const MAX_SPECIAL_DAYS = 366

function nextDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10)
}

/** Datumen från och med `from` till och med `to` ('' eller samma dag: bara `from`). */
export function dateRange(from: string, to: string): string[] {
  if (!to || to <= from) return [from]
  const dates: string[] = []
  for (let d = from; d <= to && dates.length <= MAX_SPECIAL_DAYS; d = nextDate(d)) dates.push(d)
  return dates
}

const sameRule = (a: SpecialDay, b: SpecialDay) =>
  a.kind === b.kind && (a.note ?? '') === (b.note ?? '') && JSON.stringify(a.intervals ?? []) === JSON.stringify(b.intervals ?? [])

/** Dagar i rad med samma typ, tider och anteckning blir en rad i listan (24 dec - 2 jan · Stängt). */
export function groupDays(days: SpecialDay[]): { first: SpecialDay; dates: string[] }[] {
  const groups: { first: SpecialDay; dates: string[] }[] = []
  for (const day of sortDays(days)) {
    const last = groups[groups.length - 1]
    if (last && nextDate(last.dates[last.dates.length - 1]) === day.date && sameRule(last.first, day)) {
      last.dates.push(day.date)
    } else {
      groups.push({ first: day, dates: [day.date] })
    }
  }
  return groups
}

