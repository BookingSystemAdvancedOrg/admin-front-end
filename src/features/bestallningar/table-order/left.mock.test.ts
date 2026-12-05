import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockDayReservations, todayIn } from '../../bokningar/bookingsApi'
import { orderActionFor } from '../../bokningar/orderAction'
import { mockClose, mockGuestLeft, mockList, mockReopen, resetMockStore } from './tableOrderMock'

// Måndag kväll i Stockholm: exempeldatan har gäster som har kommit.
describe('mock: paid and gone', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-07T17:00:00Z'))
    resetMockStore()
  })
  afterEach(() => vi.useRealTimers())

  const list = async () => {
    const res = await mockList()
    if ('unchanged' in res) throw new Error('unchanged')
    return res
  }
  const booking = (id: string) => mockDayReservations(todayIn('Europe/Stockholm')).find((r) => r.reservationId === id)!

  it('closing the order removes the guest and Ångra brings them back', async () => {
    const before = await list()
    const tab = before.tabs.find((t) => t.reservationId && before.tables.some((x) => x.guest?.reservationId === t.reservationId))!
    const id = tab.reservationId!
    await mockClose(tab.tabId, { requestId: 'a'.repeat(32), expectedVersion: tab.version, dropHeld: true })
    const after = await list()
    expect(after.tables.some((t) => t.guest?.reservationId === id)).toBe(false)
    expect(booking(id).leftAt).toBeTruthy()
    expect(orderActionFor(booking(id), after)).toBeNull()
    await mockReopen(tab.tabId, { requestId: 'b'.repeat(32) })
    expect(booking(id).leftAt).toBeUndefined()
  })

  it('a guest without an order leaves with Har gått', async () => {
    const before = await list()
    const table = before.tables.find((t) => !t.tabId && t.guest?.status === 'arrived'
      && !before.tabs.some((x) => x.reservationId === t.guest!.reservationId))!
    const id = table.guest!.reservationId
    await mockGuestLeft(id, true)
    expect((await list()).tables.some((t) => t.guest?.reservationId === id)).toBe(false)
    await mockGuestLeft(id, false)
    expect((await list()).tables.some((t) => t.guest?.reservationId === id)).toBe(true)
  })
})
