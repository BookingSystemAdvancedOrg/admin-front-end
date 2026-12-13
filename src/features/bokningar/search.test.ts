import { describe, expect, it } from 'vitest'
import type { Reservation } from './bookingsApi'
import { matchesBooking } from './search'

const r = { customerName: 'Åsa Öberg', customerPhone: '+46701234567', startTime: '19:30' } as Reservation

describe('Bokningar search', () => {
  it('finds a booking by its time', () => {
    expect(matchesBooking(r, '19:', [])).toBe(true)
    expect(matchesBooking(r, '19:30', [])).toBe(true)
    expect(matchesBooking(r, '19.3', [])).toBe(true)
    expect(matchesBooking(r, '19:00', [])).toBe(false)
    expect(matchesBooking(r, '20.', [])).toBe(false)
    expect(matchesBooking(r, '19', [])).toBe(false)
  })

  it('a table number still wins over the time', () => {
    expect(matchesBooking(r, '7', ['7'])).toBe(true)
  })

  it('name and phone as before', () => {
    expect(matchesBooking(r, 'asa', [])).toBe(true)
    expect(matchesBooking(r, '0701', [])).toBe(true)
  })
})
