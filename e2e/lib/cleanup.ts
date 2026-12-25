import { expect, type APIResponse, type Page, type Response } from '@playwright/test'
import { Api } from './api'

/**
 * Every booking a test makes is cancelled after it (no message to the guest).
 * Left behind, a few runs a day sell out tomorrow on the E2E restaurant and
 * the guest booking test then finds no free time.
 */
type Booking = { reservationId: string; date: string }
const made: Promise<Booking | null>[] = [] // null: saved, but the answer could not be read

function note(res: APIResponse | Response) {
  made.push(res.json().then((b: Booking) => (b.reservationId ? b : null), () => null))
}

/** Bookings saved through the page. */
export function watchBookings(page: Page) {
  page.on('response', (r) => {
    if (r.url().endsWith('/reservations/manual') && r.request().method() === 'POST' && r.ok()) note(r)
  })
}

/** Bookings made with a direct API call. */
export function noteBooking(res: APIResponse) {
  if (res.url().endsWith('/reservations/manual') && res.ok()) note(res)
}

/** A booking the guest site made. */
export function noteGuestBooking(b: Booking) {
  made.push(Promise.resolve(b))
}

export async function cancelBookings(page: Page) {
  const all = await Promise.all(made.splice(0))
  if (!all.length) return
  const mine = all.filter((b): b is Booking => !!b)
  // Soft checks: one booking that will not go must not leave the others behind.
  expect.soft(mine.length, 'every saved booking is known, so that it can be cancelled').toBe(all.length)
  const api = await Api.attach(page)
  for (const b of mine) {
    const find = async () => {
      const list = await api.get(`/reservations?date=${b.date}`)
      expect.soft(list.ok(), `list ${b.date}: ${list.status()}`).toBe(true)
      if (!list.ok()) return 'unknown'
      return ((await list.json()).items as { reservationId: string; status: string }[]).find((r) => r.reservationId === b.reservationId)?.status ?? 'not in the list'
    }
    if (!/^cancelled/.test(await find())) {
      await api.post(`/reservations/${b.reservationId}/status`, { status: 'cancelled', notifyGuest: false })
    }
    expect.soft(await find(), `test booking ${b.reservationId} is cancelled`).toMatch(/^cancelled/)
  }
}
