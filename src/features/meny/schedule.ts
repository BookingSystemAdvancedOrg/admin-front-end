/**
 * Schemalagda rätter: API:t lagrar availableFrom/availableUntil i UTC
 * ("...Z"), adminen visar och tar emot tider i platsens tidszon via
 * <input type="datetime-local"> ("YYYY-MM-DDTHH:mm"). Samma regel som
 * backenden (application shared/menu.py): rätten syns när den är aktiv och
 * från <= nu < till - till-tiden är inte med. Serveringstiderna (serving.ts)
 * gäller ovanpå det.
 */
import { servedAt } from './serving'
import type { ServingPeriod } from './serving'

function wallClockMs(instantMs: number, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(new Date(instantMs))
      .map((p) => [p.type, Number(p.value)]),
  )
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second)
}

/**
 * "2026-03-29T02:30" i tidszonen -> "2026-03-29T...Z". null när tiden inte
 * finns (vårens hopp framåt); dubbeltimmen på hösten ger den tidigare.
 */
export function zonedInputToUtc(value: string, timeZone: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value)
  if (!m) return null
  const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])
  const day = 86_400_000
  // Förskjutningen före och efter en eventuell omställning täcker båda fallen.
  const candidates = [wall - day, wall + day]
    .map((t) => wall - (wallClockMs(t, timeZone) - t))
    .filter((t) => wallClockMs(t, timeZone) === wall)
  if (candidates.length === 0) return null
  return new Date(Math.min(...candidates)).toISOString().replace('.000Z', 'Z')
}

/** "...Z" -> "YYYY-MM-DDTHH:mm" i tidszonen, för datetime-local. */
export function utcToZonedInput(iso: string | null, timeZone: string): string {
  if (!iso) return ''
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return ''
  return new Date(wallClockMs(t, timeZone)).toISOString().slice(0, 16)
}

/** "1 nov 10:00" i tidszonen. */
export function scheduleLabel(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('sv-SE', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone,
  }).format(new Date(iso))
}

export type DishStatus = 'active' | 'resting' | 'scheduled' | 'expired' | 'off'

export interface Schedulable {
  active: boolean
  /** Paus som slutar av sig själv (UTC); null/saknas = tills vidare. Gäller bara när active är false. */
  inactiveUntil?: string | null
  availableFrom?: string | null
  availableUntil?: string | null
  /** Serveringstider; null/saknas = alltid. */
  serving?: ServingPeriod[] | null
}

/**
 * Är rätten på nu, bortsett från schemat availableFrom/availableUntil? Av-växeln
 * med en tid (inactiveUntil, en paus) går på av sig själv när tiden är ute;
 * samma regel som backenden (shared/menu.py effective_active). availableFrom/
 * availableUntil är ett annat begrepp: ett fönster när rätten syns. Pausen är
 * "av tills jag säger annat eller tiden är ute".
 */
export function effectiveActive(dish: Schedulable, now: Date): boolean {
  if (dish.active) return true
  const until = dish.inactiveUntil ? Date.parse(dish.inactiveUntil) : NaN
  return Number.isFinite(until) && now.getTime() >= until
}

/** Vad gästen ser just nu. Av-växeln vinner, tills en paus med tid har gått ut. */
export function dishStatus(dish: Schedulable, now: Date, timeZone = 'Europe/Stockholm'): DishStatus {
  if (!effectiveActive(dish, now)) return 'off'
  if (dish.availableFrom && now.getTime() < Date.parse(dish.availableFrom)) return 'scheduled'
  if (dish.availableUntil && now.getTime() >= Date.parse(dish.availableUntil)) return 'expired'
  return servedAt(dish.serving, now, timeZone) ? 'active' : 'resting'
}

export function dishStatusLabel(dish: Schedulable, now: Date, timeZone: string): string {
  switch (dishStatus(dish, now, timeZone)) {
    case 'off':
      return dish.inactiveUntil ? `Av till ${scheduleLabel(dish.inactiveUntil, timeZone)}` : 'Av'
    case 'resting':
      return 'Inte nu'
    case 'scheduled':
      return `Schemalagd (startar ${scheduleLabel(dish.availableFrom!, timeZone)})`
    case 'expired':
      return `Utgången (slutade ${scheduleLabel(dish.availableUntil!, timeZone)})`
    default:
      return 'Aktiv'
  }
}

export type StatusFilter = 'alla' | 'active' | 'resting' | 'scheduled' | 'expired' | 'inactive' | 'unanswered'

/** Status-filtret: "Aktiva" = syns för gäster nu, "Inaktiva" = avstängda.
 * Utan schema blir det samma resultat som det gamla aktiv/inaktiv-filtret. */
export function matchesStatus(filter: StatusFilter, status: DishStatus): boolean {
  if (filter === 'alla') return true
  if (filter === 'inactive') return status === 'off'
  return status === filter
}

/* --- Paus: Avaktivera till ... --------------------------------------------- */

export type PausePreset = 'forever' | 'rest' | 'tomorrow' | 'custom'

/** Längsta paus: samma gräns som servern (366 dagar). */
export const MAX_PAUSE_DAYS = 366

/** Restaurangerna har öppet efter midnatt: "resten av dagen" slutar 05:00 på morgonen. */
const MORNING_HOUR = 5

function morningInput(now: Date, timeZone: string, extraDays: number): string {
  const wall = new Date(wallClockMs(now.getTime(), timeZone))
  // Före 05:00 är "resten av dagen" i dag klockan 05:00, annars i morgon.
  const days = (wall.getUTCHours() < MORNING_HOUR ? 0 : 1) + extraDays
  // Kalenderdagar (inte +24 h) så att sommartidsbytet inte flyttar klockan.
  const day = new Date(Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate() + days))
  return `${day.toISOString().slice(0, 10)}T0${MORNING_HOUR}:00`
}

/**
 * Valet -> UTC-tid att spara. null = tills vidare, undefined = ogiltig
 * inmatning (tom eller en tid som inte finns). `custom` är datetime-local-värdet.
 */
export function pauseUntil(
  preset: PausePreset,
  now: Date,
  timeZone: string,
  custom = '',
): string | null | undefined {
  switch (preset) {
    case 'forever':
      return null
    case 'rest':
      return zonedInputToUtc(morningInput(now, timeZone, 0), timeZone) ?? undefined
    case 'tomorrow':
      return zonedInputToUtc(morningInput(now, timeZone, 1), timeZone) ?? undefined
    default:
      return custom ? zonedInputToUtc(custom, timeZone) ?? undefined : undefined
  }
}

/** Felet för en vald paustid på svenska, eller null när den duger (framtid, högst 366 dagar). */
export function pauseError(until: string | null | undefined, now: Date): string | null {
  if (until === null) return null
  if (until === undefined) return `Välj ett datum och en tid framåt, högst ${MAX_PAUSE_DAYS} dagar.`
  const t = Date.parse(until)
  if (!Number.isFinite(t) || t <= now.getTime()) return 'Tiden har redan passerat. Välj en tid framåt.'
  if (t > now.getTime() + MAX_PAUSE_DAYS * 86_400_000) return `Pausen får vara högst ${MAX_PAUSE_DAYS} dagar.`
  return null
}

/** Vilket val som motsvarar en sparad paus (för redigering); "custom" när ingen förinställning stämmer. */
export function pausePresetOf(
  inactiveUntil: string | null | undefined,
  now: Date,
  timeZone: string,
): PausePreset {
  if (!inactiveUntil) return 'forever'
  const t = Date.parse(inactiveUntil)
  if (t === Date.parse(pauseUntil('rest', now, timeZone) ?? '')) return 'rest'
  if (t === Date.parse(pauseUntil('tomorrow', now, timeZone) ?? '')) return 'tomorrow'
  return 'custom'
}

export interface PauseChoice {
  preset: PausePreset
  /** datetime-local-värdet ("YYYY-MM-DDTHH:mm", platsens tid) när preset är custom. */
  custom: string
}

/** Valet -> det som sparas (null = tills vidare, undefined = ogiltigt) och felet att visa. */
export function resolvePause(choice: PauseChoice, now: Date, timeZone: string) {
  const until = pauseUntil(choice.preset, now, timeZone, choice.custom)
  return { until, error: pauseError(until, now) }
}

/** När en paus går ut: "fre 05:00" inom en vecka, annars med datum. */
export function pauseEndLabel(iso: string, now: Date, timeZone: string): string {
  if (Date.parse(iso) - now.getTime() >= 6 * 86_400_000) return scheduleLabel(iso, timeZone)
  return new Intl.DateTimeFormat('sv-SE', { weekday: 'short', hour: '2-digit', minute: '2-digit', timeZone }).format(new Date(iso))
}
