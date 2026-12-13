import { describe, expect, it } from 'vitest'
import type { TabsResponse } from '../bestallningar/table-order/types'
import type { Reservation } from './bookingsApi'
import { orderActionFor, seatedNow } from './orderAction'

const yesterday: Reservation = {
  reservationId: 'r1', locationId: 'l', date: '2026-10-12', startTime: '22:00', endTime: '23:59', partySize: 2,
  tableIds: ['t4'], status: 'arrived', timezone: 'Europe/Stockholm',
}
const seated: TabsResponse = {
  version: 1, serverTime: '', tabs: [], closedToday: [],
  tables: [{
    tableId: 't4', label: '4', seats: 4, floorId: 'f', floorName: 'Matsal', tabId: null,
    guest: { reservationId: 'r1', name: 'Anna', partySize: 2, startTime: '22:00', endTime: '23:59', status: 'arrived' },
  }],
}
const afterMidnight = new Date('2026-10-12T22:10:00Z') // 00:10

describe('after midnight', () => {
  it('keeps the order button for last night guest the table list still seats', () => {
    expect(seatedNow(yesterday, seated, afterMidnight)).toBe(true)
    expect(orderActionFor(yesterday, seated)).toEqual({ label: 'Ta beställning', to: '/bestallningar/bord/ny?bord=t4&bokning=r1' })
  })

  it('not without the server seating them, and not the next night', () => {
    expect(seatedNow(yesterday, { ...seated, tables: [] }, afterMidnight)).toBe(false)
    expect(seatedNow(yesterday, seated, new Date('2026-10-13T22:10:00Z'))).toBe(false)
  })
})

describe('an open order without a guest at the table', () => {
  it('is never added to by this guest: it is shown instead', () => {
    const today: Reservation = { ...yesterday, date: '2026-10-13' }
    const tab = { tabId: 'x1', tableId: 't4', status: 'open', reservationId: null } as unknown as TabsResponse['tabs'][number]
    expect(orderActionFor(today, { ...seated, tabs: [tab] })).toEqual({ label: 'Annan nota öppen', to: expect.stringContaining('x1') })
  })
})

describe('an unpaid order parked off the table (Ej betald)', () => {
  it('no longer holds the table: the next party takes a new order there', () => {
    const today: Reservation = { ...yesterday, date: '2026-10-13' }
    const parked = { tabId: 'p1', tableId: 't4', status: 'open', reservationId: 'other', parkedAt: '2026-10-13T18:00:00Z' } as unknown as TabsResponse['tabs'][number]
    expect(orderActionFor(today, { ...seated, tabs: [parked] })).toEqual({ label: 'Ta beställning', to: '/bestallningar/bord/ny?bord=t4&bokning=r1' })
  })

  it('their own parked order is not added to from Bokningar', () => {
    const today: Reservation = { ...yesterday, date: '2026-10-13' }
    const own = { tabId: 'p2', tableId: 't4', status: 'open', reservationId: 'r1', parkedAt: '2026-10-13T18:00:00Z' } as unknown as TabsResponse['tabs'][number]
    expect(orderActionFor(today, { ...seated, tabs: [own] })).toBeNull()
  })
})
