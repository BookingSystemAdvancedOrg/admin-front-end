import type { Reservation } from './bookingsApi'

/** Case and accents never matter: "asa oberg" finds Åsa Öberg. */
function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

/** Digits with the Swedish country code written as 0. */
function digits(phone: string): string {
  return phone.trim().replace(/^(\+|00)\s*46/, '0').replace(/\D/g, '')
}

/** Bokningar's search: guest name, phone number (3 digits or more) or table number. */
export function matchesBooking(r: Reservation, query: string, tableLabels: string[]): boolean {
  const q = fold(query.trim())
  if (!q) return true
  const table = /^(?:bord\s*)?([a-z]?\d{1,3})$/.exec(q)?.[1]
  if (table && tableLabels.some((l) => fold(l) === table)) return true
  if (/^[\d\s+()-]+$/.test(q) && digits(q).length >= 3) return digits(r.customerPhone ?? '').includes(digits(q))
  return fold(r.customerName || 'Gäst').includes(q)
}
