import { afterEach, describe, expect, it, vi } from 'vitest'
import { SAMPLE_TABLE_LABELS, sampleData, sampleModeOn, setSampleMode } from './sample'
import { activeOrders, bookingsToday, revenueToday, todoQueue } from './overview'
import { tableNames } from '../../shared/tables'
import { LEGACY_SAMPLE_DATA_KEY } from '../../shared/storageRegistry'

describe('sample data for Översikt', () => {
  const data = sampleData('2026-10-21')

  it('is a full day: bookings, guests and a next guest in the morning', () => {
    const b = bookingsToday(data.today, '10:00')
    expect(b?.count).toBe(9)
    expect(b?.guests).toBe(36)
    expect(b?.next?.customerName).toBe('Sara Nyström')
  })

  it('adds up: paid orders make the revenue, three are in progress', () => {
    const revenue = revenueToday(data.orders)
    expect(revenue?.count).toBe(14)
    expect(revenue?.amount).toBe(940500)
    expect(activeOrders(data.orders)).toEqual({ count: 3, fresh: 1, preparing: 1, ready: 1 })
  })

  it('leaves something to handle, most urgent first', () => {
    const todo = todoQueue(data.today, data.catering)
    expect(todo?.total).toBe(4)
    expect(todo?.items.map((i) => i.id)).toEqual(['payments', 'catering', 'unconfirmed'])
  })

  it('names every table it uses', () => {
    for (const r of data.today) {
      expect(tableNames(r.tableIds, SAMPLE_TABLE_LABELS as Map<string, string>)).not.toMatch(/borttag/i)
    }
  })

  it('every id is marked as a sample', () => {
    for (const r of data.today) expect(r.reservationId).toMatch(/^sample-/)
    for (const o of data.orders) expect(o.orderId).toMatch(/^sample-/)
    for (const c of data.catering) expect(c.requestId).toMatch(/^sample-/)
  })

  describe('the choice', () => {
    afterEach(() => setSampleMode(false))

    it('is off until chosen and never stored in the browser', () => {
      expect(sampleModeOn()).toBe(false)
      setSampleMode(true)
      expect(sampleModeOn()).toBe(true)
      expect(localStorage.getItem(LEGACY_SAMPLE_DATA_KEY)).toBeNull()
      setSampleMode(false)
      expect(sampleModeOn()).toBe(false)
    })

    it('a choice stored by an older version is dropped and ignored', async () => {
      localStorage.setItem(LEGACY_SAMPLE_DATA_KEY, '1')
      vi.resetModules()
      const fresh = await import('./sample')
      expect(fresh.sampleModeOn()).toBe(false)
      expect(localStorage.getItem(LEGACY_SAMPLE_DATA_KEY)).toBeNull()
    })
  })
})
