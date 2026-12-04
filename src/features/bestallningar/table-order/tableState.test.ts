import { describe, expect, it } from 'vitest'
import { canOrder, MAP_STATE_TEXT, sameParty, stillSeated, tableMapState } from './tableState'
import type { Party } from './tableState'
import type { TableState } from './types'

const party = (extra: Partial<Party> = {}): Party => ({
  tableId: 't4', tableLabel: '4', tabId: null, reservationId: null, name: '', covers: null, ...extra,
})

describe('sameParty', () => {
  it('never binds a nameless draft without a booking to who sits there now', () => {
    expect(sameParty(party(), party({ reservationId: 'r1', name: 'Anna' }))).toBe(false)
    expect(sameParty(party(), party({ tabId: 'x', name: 'Anna' }))).toBe(false)
    expect(sameParty(party(), party({ tabId: 'x' }))).toBe(false)
  })

  it('keeps the same booking, the same name and an empty walk-up table', () => {
    expect(sameParty(party({ reservationId: 'r1' }), party({ reservationId: 'r1', tableId: 't6' }))).toBe(true)
    expect(sameParty(party({ name: 'Anna' }), party({ reservationId: 'r1', name: 'Anna' }))).toBe(true)
    expect(sameParty(party(), party())).toBe(true)
  })
})

describe('table states', () => {
  const free: TableState = { tableId: 't1', label: '1', seats: 2, floorId: 'f', floorName: 'Matsal', tabId: null, guest: null }

  it('every legend entry is two or three words', () => {
    for (const text of Object.values(MAP_STATE_TEXT)) expect([2, 3]).toContain(text.split(' ').length)
  })

  it('a free table takes an order only without bookings', () => {
    expect(canOrder(free)).toBe(false)
    expect(canOrder(free, false)).toBe(true)
    expect(tableMapState(free, false)).toBe('free')
  })
})

describe('stillSeated', () => {
  const r = { status: 'arrived', date: '2026-10-12', startTime: '22:00', endTime: '23:59', timezone: 'Europe/Stockholm' }

  it('keeps a guest after midnight until two hours past the end', () => {
    expect(stillSeated(r, new Date('2026-10-12T22:10:00Z'))).toBe(true) // 00:10
    expect(stillSeated(r, new Date('2026-10-13T00:30:00Z'))).toBe(false) // 02:30
    expect(stillSeated({ ...r, startTime: '23:00', endTime: '00:30' }, new Date('2026-10-13T00:20:00Z'))).toBe(true) // 02:20
  })

  it('never an older day or a guest who has not arrived', () => {
    expect(stillSeated(r, new Date('2026-10-13T22:10:00Z'))).toBe(false)
    expect(stillSeated({ ...r, status: 'reserved' }, new Date('2026-10-12T18:00:00Z'))).toBe(false)
  })
})
