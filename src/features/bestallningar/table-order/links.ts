/**
 * Where the table order flow lives (routes in App.tsx, admin-board):
 * /bestallningar/bord/ny[?bord=<tableId>[&bokning=<reservationId>]] starts a
 * new order for the guest who has arrived there,
 * /bestallningar/bord/<tabId>/lagg-till adds to an open one, and the Bord
 * view in Beställningar is ?vy=bord (&markera=<tabId> highlights a tab).
 */
export function newOrderPath(tableId?: string | null, reservationId?: string | null): string {
  if (!tableId) return '/bestallningar/bord/ny'
  const booking = reservationId ? `&bokning=${encodeURIComponent(reservationId)}` : ''
  return `/bestallningar/bord/ny?bord=${encodeURIComponent(tableId)}${booking}`
}

export function addToTabPath(tabId: string): string {
  return `/bestallningar/bord/${encodeURIComponent(tabId)}/lagg-till`
}

/** The online orders list in Beställningar (the page opens on Bord). */
export const ORDERS_PATH = '/bestallningar?vy=ordrar'

/** Ny bokning with drop-in already chosen. */
export const DROP_IN_PATH = '/bokningar/ny?typ=dropin'

export function boardPath(tabId?: string | null): string {
  return `/bestallningar?vy=bord${tabId ? `&markera=${encodeURIComponent(tabId)}` : ''}`
}
