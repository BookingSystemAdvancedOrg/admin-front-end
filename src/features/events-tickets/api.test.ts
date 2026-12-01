import { describe, expect, it, vi } from 'vitest'
import * as shared from '../../shared/api'
import { orderStatus, orderTotals, refundTicket, refundTxId, type Order } from './api'

vi.mock('../../shared/api', async () => {
  const actual = await vi.importActual<typeof import('../../shared/api')>('../../shared/api')
  return { ...actual, apiFetch: vi.fn() }
})
const apiFetch = vi.mocked(shared.apiFetch)

describe('refundTicket', () => {
  it('sends the same txId on every attempt for a ticket (Stripe down, then retry)', async () => {
    apiFetch.mockRejectedValueOnce(new shared.ApiError(502, 'stripe_unavailable'))
    apiFetch.mockResolvedValueOnce({ ticketId: 'T1', status: 'refunded' })
    await expect(refundTicket('loc-1', 'T0123456789ABCDEF0123456789', 'Sjuk')).rejects.toBeInstanceOf(shared.ApiError)
    await refundTicket('loc-1', 'T0123456789ABCDEF0123456789', 'Sjuk')
    const bodies = apiFetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)) as { txId: string; reason: string })
    expect(bodies).toHaveLength(2)
    expect(bodies[0].txId).toBe(bodies[1].txId)
    expect(bodies[0]).toEqual({ txId: refundTxId('T0123456789ABCDEF0123456789'), reason: 'Sjuk' })
    expect(apiFetch.mock.calls[0][0]).toBe('/locations/loc-1/events/tickets/T0123456789ABCDEF0123456789/refund')
  })
})

describe('purchase list', () => {
  const o = (p: Partial<Order>): Order => ({ orderId: 'O', occurrenceId: 'X', qty: 1, amountOre: 1000, refundedOre: 0, status: 'paid', createdAt: '2026-11-05T12:00:00Z', tickets: [], ...p })
  const t = (status: 'valid' | 'refunded' | 'void', resale?: 'sold') => ({ ticketId: 'T', typeId: 'A', typeName: 'M', holderName: 'S', status, resale })
  it('labels the status of a purchase', () => {
    expect(orderStatus(o({}))).toBe('Betald')
    expect(orderStatus(o({ refundedOre: 400, status: 'partly_refunded' }))).toBe('Delvis återbetald')
    expect(orderStatus(o({ refundedOre: 1000, status: 'refunded' }))).toBe('Återbetald')
    expect(orderStatus(o({ status: 'pending' }))).toBe('Obetald')
  })
  it('totals sold tickets and revenue, skipping unpaid and resale purchases', () => {
    const totals = orderTotals([
      o({ amountOre: 2000, qty: 2, tickets: [t('valid'), t('void', 'sold')] }),
      o({ amountOre: 1000, refundedOre: 1000, status: 'refunded', tickets: [t('refunded')] }),
      o({ status: 'pending', tickets: [t('valid')] }),
      o({ resale: true, tickets: [t('valid')] }),
    ])
    expect(totals).toEqual({ tickets: 2, revenueOre: 2000 })
  })
})
