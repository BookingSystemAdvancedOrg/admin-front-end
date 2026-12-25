import { useEffect, useMemo, useState } from 'react'
import { addDays } from '../statistik/stats'
import { listOrders } from './ordersApi'
import type { Order } from './ordersApi'

const DAY_BEFORE_EVERY_MS = 10 * 60_000

const done = (orders: Order[]) => orders.filter((o) => o.status === 'completed').map((o) => o.orderId)

/**
 * Hämtade beställningar (orderId) för köksskärmen. Bongarna gäller det senaste
 * dygnet men listan bara dagen, så gårdagens hämtas också: annars är kvällens
 * hämtade bongar tillbaka efter midnatt.
 */
export function useCollected(locationId: string | null | undefined, orders: Order[] | null, date: string | null | undefined, enabled = true): ReadonlySet<string> {
  const [before, setBefore] = useState<{ locationId: string; ids: string[] } | null>(null)
  useEffect(() => {
    if (!enabled || !locationId || !date) return
    let cancelled = false
    const load = () => listOrders(locationId, addDays(date, -1))
      .then((l) => { if (!cancelled) setBefore({ locationId, ids: done(l.orders) }) })
      // Går det inte att hämta står det senast kända kvar.
      .catch(() => undefined)
    void load()
    const timer = window.setInterval(() => void load(), DAY_BEFORE_EVERY_MS)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [enabled, locationId, date])
  return useMemo(() => new Set([...done(orders ?? []), ...(before?.locationId === locationId ? before!.ids : [])]), [orders, before, locationId])
}
