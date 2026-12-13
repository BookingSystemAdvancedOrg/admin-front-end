import { addToTabPath, boardPath, newOrderPath } from '../bestallningar/table-order/links'
import { stillSeated } from '../bestallningar/table-order/tableState'
import type { TabsResponse } from '../bestallningar/table-order/types'
import type { Reservation } from './bookingsApi'

export interface OrderAction {
  label: 'Ta beställning' | 'Lägg till' | 'Annan nota öppen'
  to: string
}

/**
 * Where an arrived booking's order is: add to its own open order, else start
 * one on a table of the booking that has no order, else show the order that
 * is still open there (another party's, or one without a guest: never added
 * to by this guest's name). null for a booking without a table.
 */
export function orderActionFor(r: Reservation, tabs: TabsResponse | null): OrderAction | null {
  if (r.leftAt) return null
  const all = tabs?.tabs.filter((t) => t.status === 'open') ?? []
  const own = all.find((t) => t.reservationId === r.reservationId)
  // An unpaid tab parked off its table (Ej betald) no longer holds the table.
  const open = all.filter((t) => !t.parkedAt)
  // Their own order already left the table unpaid (Ej betald): nothing to add here.
  if (own?.parkedAt) return null
  if (own) return { label: 'Lägg till', to: addToTabPath(own.tabId) }
  const free = r.tableIds.find((id) => !open.some((t) => t.tableId === id))
  if (free) return { label: 'Ta beställning', to: newOrderPath(free, r.reservationId) }
  const other = open.find((t) => r.tableIds.includes(t.tableId))
  return other ? { label: 'Annan nota öppen', to: boardPath(other.tabId) } : null
}

/**
 * A booking of another day than today that the table list still seats (just
 * after midnight): it keeps its order button.
 */
export function seatedNow(r: Reservation, tabs: TabsResponse | null, now: Date = new Date()): boolean {
  if (!tabs || !stillSeated(r, now)) return false
  return tabs.tables.some((t) => t.guest?.reservationId === r.reservationId && t.guest.status === 'arrived')
    || tabs.tabs.some((t) => t.status === 'open' && t.reservationId === r.reservationId)
}
