import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../../shared/api'
import { mockAdd, mockGetMenu, mockList, resetMockStore } from './tableOrderMock'

// Måndag 2026-12-07 i Stockholm (UTC+1): bufféns lunch är 11:00-14:00.
describe('mock table orders follow serving hours', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }))
  afterEach(() => vi.useRealTimers())

  const names = async () => (await mockGetMenu()).items.map((i) => i.name)

  it('lists and takes the buffet only at lunch', async () => {
    vi.setSystemTime(new Date('2026-12-07T10:30:00Z'))
    resetMockStore()
    expect(await names()).toContain('Lunchbuffé')
    const list = await mockList()
    if ('unchanged' in list) throw new Error('unchanged')
    const tabId = list.tabs[0].tabId
    const body = { requestId: 'a'.repeat(32), items: [{ menuItemId: 'm-buffe', quantity: 1 }] }
    await mockAdd(tabId, body)

    vi.setSystemTime(new Date('2026-12-07T13:00:00Z'))
    expect(await names()).not.toContain('Lunchbuffé')
    // A replay stays a replay; a new order is refused.
    expect((await mockAdd(tabId, body)).replayed).toBe(true)
    const err = await mockAdd(tabId, { ...body, requestId: 'b'.repeat(32) }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect((err as ApiError).code).toBe('menu_item_unavailable')
  })
})
