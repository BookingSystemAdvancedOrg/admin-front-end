import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import type { Order } from './ordersApi'
import { useCollected } from './useCollected'

const listOrders = vi.fn()
vi.mock('./ordersApi', () => ({ listOrders: (...a: unknown[]) => listOrders(...a) }))

const order = (orderId: string, status: string) => ({ orderId, status }) as Order

beforeEach(() => {
  listOrders.mockReset()
})

it('counts the collected orders of today and of the day before, not the open ones', async () => {
  listOrders.mockResolvedValue({ orders: [order('y1', 'completed'), order('y2', 'ready')] })
  const today = [order('t1', 'completed'), order('t2', 'preparing')]
  const { result } = renderHook(() => useCollected('loc-1', today, '2027-01-01'))
  await waitFor(() => expect([...result.current].sort()).toEqual(['t1', 'y1']))
  expect(listOrders).toHaveBeenCalledWith('loc-1', '2026-12-31')
})

it('asks for nothing while the kitchen screen is not open, and keeps today when yesterday cannot be fetched', async () => {
  listOrders.mockRejectedValue(new Error('down'))
  const today = [order('t1', 'completed')]
  const { result, rerender } = renderHook(({ on }) => useCollected('loc-1', today, '2027-01-01', on), { initialProps: { on: false } })
  expect(listOrders).not.toHaveBeenCalled()
  rerender({ on: true })
  await waitFor(() => expect(listOrders).toHaveBeenCalledTimes(1))
  expect([...result.current]).toEqual(['t1'])
})
