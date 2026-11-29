import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-21T10:00:00Z'))
  vi.resetModules()
})
afterEach(() => vi.useRealTimers())

describe('catering mock requests (no API)', () => {
  it('a new guest request arrives a while after the first list, and opens', async () => {
    const api = await import('./cateringApi')
    const first = await api.listRequests('loc-1')
    expect(first.map((r) => r.requestId)).toEqual(['mock-req-1', 'mock-req-3'])
    vi.advanceTimersByTime(api.MOCK_REQUEST_ARRIVES_MS + 1000)
    const later = await api.listRequests('loc-1')
    expect(later.map((r) => r.status)).toEqual(['requested', 'offer_sent', 'customer_signed'])
    expect((await api.listRequests('loc-1', 'requested')).map((r) => r.requestId)).toEqual(['mock-req-2'])
    expect((await api.getRequest('loc-1', 'mock-req-2')).customerName).toBe('Maria Lind')
    await expect(api.getRequest('loc-1', 'nope')).rejects.toThrow()
  })

  it('the new request has the guest split, Leverans and an estimate of bleck; the signed one waits on the restaurant', async () => {
    const api = await import('./cateringApi')
    await api.listRequests('loc-1')
    vi.advanceTimersByTime(api.MOCK_REQUEST_ARRIVES_MS + 1000)
    const fresh = await api.getRequest('loc-1', 'mock-req-2')
    expect(fresh.split).toBe(true)
    expect(fresh.request.lines.map((l) => l.percent)).toEqual([40, 20, 40])
    expect(fresh.request.lines.reduce((sum, l) => sum + l.quantity, 0)).toBe(40)
    expect(fresh.cleaningTraysEstimate).toBe(3)
    expect(fresh.deliveryTime).toBe('17:00')
    const signed = await api.getRequest('loc-1', 'mock-req-3')
    expect(signed).toMatchObject({ status: 'customer_signed', signOrder: 'customer_first', countersignBy: '2026-12-17' })
    expect(api.offerStep(signed)).toBe(3)
  })

  it('later the customer with the sent offer asks for a change (pings too)', async () => {
    const api = await import('./cateringApi')
    await api.listRequests('loc-1')
    vi.advanceTimersByTime(api.MOCK_CHANGE_ARRIVES_MS + 1000)
    const later = await api.listRequests('loc-1', 'requested,change_requested')
    expect(later.map((r) => [r.requestId, r.status])).toEqual([['mock-req-2', 'requested'], ['mock-req-1', 'change_requested']])
    expect(later[1]).toMatchObject({ currentOfferVersion: 1 })
    expect(later[1].updatedAt).toBeTruthy()
  })
})
