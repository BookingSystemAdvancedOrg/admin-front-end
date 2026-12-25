import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Order, OrderList } from '../../features/bestallningar/ordersApi'

const playOrderAlert = vi.fn(() => Promise.resolve('played'))
vi.mock('./alertSound', () => ({ playOrderAlert: () => playOrderAlert(), onOrderAudioUnlocked: () => () => {} }))
const listOrders = vi.fn<() => Promise<OrderList>>()
vi.mock('../../features/bestallningar/ordersApi', async (orig) => ({ ...(await orig<object>()), listOrders: () => listOrders() }))

const { useOrderWatch } = await import('./watch')
const { getAlertSnapshot, resetOrderAlerts, setAlertScope } = await import('./store')

const order: Order = {
  orderId: 'o1', locationId: 'loc-1', number: 1, status: 'confirmed', mode: 'pickup', lines: [], totalAmount: 100,
}
const list = (orders: Order[]): OrderList => ({ date: '2026-12-24', ordering: { open: true }, orders })

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  sessionStorage.clear()
  resetOrderAlerts()
})
afterEach(() => {
  vi.useRealTimers()
  resetOrderAlerts()
})

describe('skalets orderkoll', () => {
  it('hör en ny beställning inom 20 s efter två minuters fel', async () => {
    setAlertScope('loc-1')
    listOrders.mockResolvedValueOnce(list([])).mockRejectedValue(new Error('wifi'))
    renderHook(() => useOrderWatch('loc-1', true))
    await act(() => vi.advanceTimersByTimeAsync(120_000))
    listOrders.mockResolvedValue(list([order]))
    await act(() => vi.advanceTimersByTimeAsync(20_000))
    expect(playOrderAlert).toHaveBeenCalledTimes(1)
    expect(getAlertSnapshot().latest).toEqual(['o1'])
  })
})
