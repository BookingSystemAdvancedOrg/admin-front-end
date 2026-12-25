import { expect, type APIResponse, type Page, type Response } from '@playwright/test'
import { Api } from './api'

/**
 * Every booking a test makes is cancelled after it (no message to the guest).
 * Left behind, a few runs a day sell out tomorrow on the E2E restaurant and
 * the guest booking test then finds no free time.
 */
type Booking = { reservationId: string; date: string }
const made: Promise<Booking | null>[] = []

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
  const mine = (await Promise.all(made.splice(0))).filter((b): b is Booking => !!b)
  if (!mine.length) return
  const api = await Api.attach(page)
  for (const b of mine) {
    const find = async () => {
      const list = await api.get(`/reservations?date=${b.date}`)
      expect(list.ok(), `list ${b.date}: ${list.status()}`).toBe(true)
      return ((await list.json()).items as { reservationId: string; status: string }[]).find((r) => r.reservationId === b.reservationId)
    }
    if (!/^cancelled/.test((await find())?.status ?? '')) {
      await api.post(`/reservations/${b.reservationId}/status`, { status: 'cancelled', notifyGuest: false })
    }
    expect((await find())?.status, `test booking ${b.reservationId} is cancelled`).toMatch(/^cancelled/)
  }
}
