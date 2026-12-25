import { tableTitle } from '../../../shared/tables'
import { addDays, clockLabel, todayIn } from '../../bokningar/bookingsApi'
import type { Tab, TableGuest, TableState } from './types'

/**
 * Where an order may go (the server's rule, table_not_seated): a table with
 * an open order, or one where a guest has arrived. Booked but not here and
 * free tables cannot be picked, in the map, the list or the keypad.
 */
export type MapTableState = 'ready' | 'open' | 'booked' | 'free'

/** The guest who has arrived at the table (never an upcoming or only booked one). */
export function seatedGuest(table: TableState): TableGuest | null {
  const g = table.guest
  return g && g.status === 'arrived' && !g.upcoming ? g : null
}

/** `arrivals` false: a restaurant without bookings, where nobody can be marked arrived. */
export function tableMapState(table: TableState, arrivals = true): MapTableState {
  if (table.tabId) return 'open'
  if (!arrivals) return 'free'
  if (seatedGuest(table)) return 'ready'
  return table.guest ? 'booked' : 'free'
}

export function canOrder(table: TableState, arrivals = true): boolean {
  const kind = tableMapState(table, arrivals)
  return !arrivals || kind === 'ready' || kind === 'open'
}

export const READY_FOOD_TEXT = 'Klar att servera'

/** The states the legend explains. */
export function legendStates(arrivals = true): MapTableState[] {
  return arrivals ? MAP_STATE_ORDER : ['open', 'free']
}

/** The legend, the list chips and the screen reader say the same words. */
export const MAP_STATE_TEXT: Record<MapTableState, string> = {
  ready: 'Redo att beställa',
  open: 'Har beställt',
  booked: 'Bokad, ej här',
  free: 'Ledigt bord',
}

export const MAP_STATE_ORDER: MapTableState[] = ['ready', 'open', 'booked', 'free']

export function firstName(name: string | null | undefined): string {
  return name?.trim().split(/\s+/)[0] ?? ''
}

/** "18:00" from "18:00" or an ISO time. */
export function hhmm(time: string): string {
  const iso = /T(\d{2}:\d{2})/.exec(time)
  return iso ? iso[1]! : time.slice(0, 5)
}

/** Why a table cannot take an order, and what to do. `canSeat` false: staff without Bokningar. */
export function blockedText(table: TableState | null, canSeat = true): string {
  if (!table) return 'Bordet finns inte. Välj ett annat bord.'
  const name = tableTitle(table.label)
  if (table.guest) {
    const who = firstName(table.guest.name) || 'Gästen'
    return `${name}: ${who} har inte kommit. ${canSeat ? 'Markera Anlänt i Bokningar.' : 'Be någon med Bokningar markera Anlänt.'}`
  }
  return `${name} är ledigt. ${canSeat ? 'Lägg in en drop-in.' : 'Be någon med Bokningar lägga in en drop-in.'}`
}

/**
 * Who an order belongs to: the table, its open tab and the booking. The cart
 * remembers it, so unsent dishes never move to another customer by themselves.
 */
export interface Party {
  tableId: string
  tableLabel: string
  tabId: string | null
  reservationId: string | null
  name: string
  covers: number | null
}

export function partyOf(table: TableState, tab: Tab | null | undefined, guest: TableGuest | null = seatedGuest(table)): Party | null {
  if (tab) {
    return {
      tableId: tab.tableId, tableLabel: tab.tableLabel, tabId: tab.tabId, reservationId: tab.reservationId,
      name: tab.guestName ?? '', covers: tab.covers,
    }
  }
  if (!guest) return null
  return {
    tableId: table.tableId, tableLabel: table.label, tabId: null, reservationId: guest.reservationId,
    name: guest.name, covers: guest.partySize || null,
  }
}

export function sameParty(a: Party, b: Party): boolean {
  if (a.tabId && a.tabId === b.tabId) return true
  if (a.reservationId && b.reservationId) return a.reservationId === b.reservationId
  // Without a booking on both sides: the same table, never a new tab after the old one.
  if (a.tableId !== b.tableId) return false
  if (a.tabId) return false
  // Someone is there now (a booking or an order) and one side has no booking:
  // only the same name says it is them. A nameless old draft never binds.
  if (a.reservationId || b.reservationId || b.tabId) return Boolean(a.name) && a.name === b.name
  return !a.name || !b.name || a.name === b.name
}

/** A table without anyone on it, for restaurants without bookings. */
export function walkUpParty(table: TableState): Party {
  return { tableId: table.tableId, tableLabel: table.label, tabId: null, reservationId: null, name: '', covers: null }
}

const minuteOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))

/**
 * Is an arrived booking's guest still at the table? Today's always; just
 * after midnight also yesterday's, until two hours past its end (before
 * 06:00, as the server: shared/table_orders.py).
 */
export function stillSeated(
  r: { status: string; leftAt?: string | null; date: string; startTime: string; endTime: string; timezone?: string | null },
  now: Date = new Date(),
): boolean {
  if (r.status !== 'arrived' || r.leftAt) return false
  const zone = r.timezone || 'Europe/Stockholm'
  const today = todayIn(zone, now)
  if (r.date === today) return true
  if (r.date !== addDays(today, -1)) return false
  const [h, m] = clockLabel(now.toISOString(), zone).split(':').map(Number)
  const minute = (h! % 24) * 60 + m!
  if (minute >= 6 * 60) return false
  const end = minuteOf(r.endTime)
  // Past midnight in its own booking ("23:00-00:30"): the end is today.
  const endToday = end <= minuteOf(r.startTime) ? end : end - 24 * 60
  return minute < endToday + 120
}

/** May "Har gått" still be undone? Until two hours past the booked end, as the server. */
export function canComeBack(
  r: { status: string; endsAt?: string | null; date: string; startTime: string; endTime: string; timezone?: string | null },
  now: Date = new Date(),
): boolean {
  if (r.endsAt) return r.status === 'arrived' && now.getTime() < Date.parse(r.endsAt) + 120 * 60_000
  return stillSeated({ ...r, leftAt: null }, now)
}

/** "Anna Berg · Bord 4" ("Bord 4" without a name). */
export function partyText(p: Pick<Party, 'name' | 'tableLabel'>): string {
  return [p.name, tableTitle(p.tableLabel)].filter(Boolean).join(' · ')
}
