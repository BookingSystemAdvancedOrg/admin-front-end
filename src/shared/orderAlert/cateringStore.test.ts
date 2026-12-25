import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Order } from '../../features/bestallningar/ordersApi'
import type { RequestSummary } from '../../features/catering/cateringApi'
import { CATERING_ALERT_KEY, ORDER_ALERT_KEY } from '../storageRegistry'
import { CATERING_KIND } from './queue'

const CATERING_ID = CATERING_KIND.id

const playOrderAlert = vi.fn()
vi.mock('./alertSound', () => ({
  playOrderAlert: () => playOrderAlert(),
  onOrderAudioUnlocked: () => () => {},
}))

const {
  acknowledgeKind, acknowledgeOrders, feedCatering, feedOrders, forgetOrderAlerts, getAlertSnapshot, pageFedCateringAt, resetOrderAlerts,
  setAlertScope, setCateringScope, settleCatering,
} = await import('./store')

const req = (n: number, extra: Partial<RequestSummary> = {}): RequestSummary => ({
  requestId: `req-${n}`, status: 'requested', customerType: 'private', customerName: `Gäst ${n}`, deliveryDate: '2026-12-12',
  deliveryTime: '17:00', fulfilment: 'delivery', createdAt: `2026-11-21T10:${String(n).padStart(2, '0')}:00Z`, ...extra,
})
const order = (n: number): Order => ({
  orderId: `order-${n}`, locationId: 'loc-1', number: n, status: 'confirmed', mode: 'pickup', lines: [], totalAmount: 10000,
  confirmedAt: `2026-11-21T10:${String(n).padStart(2, '0')}:30Z`,
})

beforeEach(() => {
  localStorage.clear()
  resetOrderAlerts()
  playOrderAlert.mockReset()
  playOrderAlert.mockResolvedValue('played')
})
afterEach(() => resetOrderAlerts())

describe('catering alert store', () => {
  it('baseline first, then one sound and one box row per new request, once per id', () => {
    setCateringScope('loc-1')
    feedCatering('loc-1', [req(1)])
    expect(playOrderAlert).not.toHaveBeenCalled()
    feedCatering('loc-1', [req(1), req(2)])
    expect(playOrderAlert).toHaveBeenCalledTimes(1)
    expect(getAlertSnapshot().requests.map((r) => r.requestId)).toEqual(['req-2'])
    expect(getAlertSnapshot().latest).toEqual(['req-2'])
    // Samma lista från sidan och skalet, överlappande hämtningar: inget nytt.
    feedCatering('loc-1', [req(1), req(2)], 'other')
    feedCatering('loc-1', [req(2), req(1)], 'page')
    feedCatering('loc-1', [req(1)], 'other')
    expect(playOrderAlert).toHaveBeenCalledTimes(1)
    expect(getAlertSnapshot().requests).toHaveLength(1)
  })

  it('a page feed is remembered so the shell backs off', () => {
    expect(pageFedCateringAt('loc-1')).toBe(0)
    feedCatering('loc-1', [], 'page')
    expect(pageFedCateringAt('loc-1')).toBeGreaterThan(0)
    feedCatering('loc-1', [], 'other')
  })

  it('is silent for the request already answered when the tab first sees it', () => {
    feedCatering('loc-1', [req(1)])
    feedCatering('loc-1', [req(1), req(2, { reviewedAt: 'x' }), req(3, { status: 'offer_sent' })])
    expect(playOrderAlert).not.toHaveBeenCalled()
    expect(getAlertSnapshot().requests).toEqual([])
  })

  it('catering and orders have their own scope and baseline', () => {
    setAlertScope('loc-1')
    setCateringScope(null)
    feedCatering('loc-1', [req(1)])
    feedCatering('loc-1', [req(1), req(2)])
    expect(playOrderAlert).not.toHaveBeenCalled()
    expect(getAlertSnapshot().requests).toEqual([])
    feedOrders('loc-1', [order(1)])
    feedOrders('loc-1', [order(1), order(2)])
    expect(playOrderAlert).toHaveBeenCalledTimes(1)
    // Larmet slås på för Catering mitt i sessionen: första listan är facit, inte larm för allt gammalt.
    setCateringScope('loc-1')
    feedCatering('loc-1', [req(1), req(2), req(3)])
    expect(getAlertSnapshot().requests.map((r) => r.requestId)).toEqual([])
  })

  it('closes catering rows when the permission goes away, orders stay', () => {
    setAlertScope('loc-1')
    setCateringScope('loc-1')
    feedOrders('loc-1', [])
    feedCatering('loc-1', [])
    feedOrders('loc-1', [order(1)])
    feedCatering('loc-1', [req(1)])
    setCateringScope(null)
    expect(getAlertSnapshot().requests).toEqual([])
    expect(getAlertSnapshot().open).toHaveLength(1)
  })

  it('an order and a request in the same moment share one sound and one marking', () => {
    feedOrders('loc-1', [])
    feedCatering('loc-1', [])
    feedOrders('loc-1', [order(1)])
    feedCatering('loc-1', [req(1)])
    expect(playOrderAlert).toHaveBeenCalledTimes(1)
    expect(new Set(getAlertSnapshot().latest)).toEqual(new Set(['order-1', 'req-1']))
    expect(getAlertSnapshot().open).toHaveLength(1)
    expect(getAlertSnapshot().requests).toHaveLength(1)
  })

  it('arrivals in different moments each play', async () => {
    feedOrders('loc-1', [])
    feedCatering('loc-1', [])
    feedOrders('loc-1', [order(1)])
    await new Promise((r) => setTimeout(r, 0))
    feedCatering('loc-1', [req(1)])
    expect(playOrderAlert).toHaveBeenCalledTimes(2)
  })

  it('OK closes both kinds; the next new request opens a fresh box', () => {
    feedOrders('loc-1', [])
    feedCatering('loc-1', [])
    feedOrders('loc-1', [order(1)])
    feedCatering('loc-1', [req(1)])
    acknowledgeOrders()
    expect(getAlertSnapshot().open).toEqual([])
    expect(getAlertSnapshot().requests).toEqual([])
    feedCatering('loc-1', [req(1)])
    expect(getAlertSnapshot().requests).toEqual([])
    feedCatering('loc-1', [req(1), req(2)])
    expect(getAlertSnapshot().requests.map((r) => r.requestId)).toEqual(['req-2'])
  })

  it('persists ids only in the tab (no names) and logout forgets them', () => {
    feedCatering('loc-1', [req(1)])
    feedCatering('loc-1', [req(1), req(2)])
    const raw = sessionStorage.getItem(CATERING_ALERT_KEY) ?? ''
    expect(raw).toContain('req-2')
    expect(raw).not.toContain('Gäst')
    expect(sessionStorage.getItem(ORDER_ALERT_KEY)).toBeNull()
    forgetOrderAlerts()
    expect(sessionStorage.getItem(CATERING_ALERT_KEY)).toBeNull()
    expect(getAlertSnapshot().requests).toEqual([])
  })
})

describe('per kind acknowledge and tabs', () => {
  function mixed() {
    feedOrders('loc-1', [])
    feedCatering('loc-1', [])
    feedOrders('loc-1', [order(1)])
    feedCatering('loc-1', [req(1)])
  }

  it('acknowledging one kind keeps the other in the box', () => {
    mixed()
    acknowledgeKind('catering')
    expect(getAlertSnapshot().requests).toEqual([])
    expect(getAlertSnapshot().open).toHaveLength(1)
    expect(getAlertSnapshot().latest).toEqual(['order-1'])
    acknowledgeKind('orders')
    expect(getAlertSnapshot().open).toEqual([])
    expect(getAlertSnapshot().latest).toEqual([])
  })

  it('the cleared kind stays seen after a reload', () => {
    mixed()
    acknowledgeKind('orders')
    expect(JSON.parse(sessionStorage.getItem(CATERING_ALERT_KEY) ?? '{}').open).toEqual(['req-1'])
    expect(JSON.parse(sessionStorage.getItem(ORDER_ALERT_KEY) ?? '{}').open).toEqual([])
  })

  it('a request another tab claimed is seen here but silent', () => {
    feedCatering('loc-1', [])
    localStorage.setItem('booqy-catering-pinged:loc-1', JSON.stringify([{ id: 'req-1', at: Date.now() }]))
    feedCatering('loc-1', [req(1)])
    expect(playOrderAlert).not.toHaveBeenCalled()
    expect(getAlertSnapshot().requests).toEqual([])
    feedCatering('loc-1', [req(1)])
    expect(getAlertSnapshot().requests).toEqual([])
  })

  it('a new request is claimed for other tabs', () => {
    feedCatering('loc-1', [])
    feedCatering('loc-1', [req(1)])
    expect(playOrderAlert).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem('booqy-catering-pinged:loc-1')).toContain('req-1')
  })
})

describe('answered requests leave the box', () => {
  const stored = (open: string[]) =>
    JSON.stringify({ v: 1, loc: 'loc-1', seen: ['req-1', 'req-2', 'req-3'], open, at: Date.now() })

  it('a declined request leaves the box at once; empty closes it without sound', () => {
    feedCatering('loc-1', [])
    feedCatering('loc-1', [req(1), req(2)])
    expect(playOrderAlert).toHaveBeenCalledTimes(1)
    feedCatering('loc-1', [req(1, { status: 'declined' }), req(2)])
    expect(getAlertSnapshot().requests.map((r) => r.requestId)).toEqual(['req-2'])
    expect(getAlertSnapshot().latest).toEqual(['req-2'])
    feedCatering('loc-1', [req(1, { status: 'declined' }), req(2, { status: 'offer_sent' })])
    expect(getAlertSnapshot().requests).toEqual([])
    expect(getAlertSnapshot().latest).toEqual([])
    expect(playOrderAlert).toHaveBeenCalledTimes(1)
    expect(JSON.parse(sessionStorage.getItem(CATERING_ALERT_KEY) ?? '{}').open).toEqual([])
  })

  it('the shell list holds every waiting request: one missing from it is answered', () => {
    feedCatering('loc-1', [], 'other', { complete: true })
    feedCatering('loc-1', [req(1), req(2)], 'other', { complete: true })
    feedCatering('loc-1', [req(2)], 'page')
    expect(getAlertSnapshot().requests).toHaveLength(2)
    feedCatering('loc-1', [req(2)], 'other', { complete: true })
    expect(getAlertSnapshot().requests.map((r) => r.requestId)).toEqual(['req-2'])
  })

  it('after a reload in this or another tab, an answered request is not put back', () => {
    forgetOrderAlerts()
    sessionStorage.setItem(CATERING_ALERT_KEY, stored(['req-2', 'req-1']))
    feedCatering('loc-1', [req(1, { status: 'declined' }), req(2), req(3)])
    expect(getAlertSnapshot().requests.map((r) => r.requestId)).toEqual(['req-2'])
    expect(playOrderAlert).not.toHaveBeenCalled()
    // Den sparade rutan följer med: nästa omladdning visar inte heller den nekade.
    expect(JSON.parse(sessionStorage.getItem(CATERING_ALERT_KEY) ?? '{}').open).toEqual(['req-2'])
  })

  it("another tab's stored box updates from its own complete list", () => {
    forgetOrderAlerts()
    sessionStorage.setItem(CATERING_ALERT_KEY, stored(['req-1']))
    localStorage.setItem('booqy-catering-pinged:loc-1', JSON.stringify([{ id: 'req-1', at: Date.now() }]))
    feedCatering('loc-1', [req(1)], 'other', { complete: true })
    expect(getAlertSnapshot().requests.map((r) => r.requestId)).toEqual(['req-1'])
    feedCatering('loc-1', [], 'other', { complete: true })
    expect(getAlertSnapshot().requests).toEqual([])
    expect(JSON.parse(sessionStorage.getItem(CATERING_ALERT_KEY) ?? '{}').open).toEqual([])
  })

  it('the request page settles its request after Neka without adding anything', () => {
    feedCatering('loc-1', [])
    feedCatering('loc-1', [req(1), req(2)])
    settleCatering('loc-1', [req(3)])
    settleCatering('loc-1', [req(2)])
    expect(getAlertSnapshot().requests).toHaveLength(2)
    settleCatering('loc-1', [req(2, { status: 'declined' })])
    expect(getAlertSnapshot().requests.map((r) => r.requestId)).toEqual(['req-1'])
    settleCatering('loc-1', [req(1, { reviewedAt: 'x', status: 'offer_sent' })])
    expect(getAlertSnapshot().requests).toEqual([])
    expect(playOrderAlert).toHaveBeenCalledTimes(1)
    // Ingen facit från sidan: nästa nya larmar som vanligt.
    feedCatering('loc-1', [req(1), req(2), req(4)])
    expect(getAlertSnapshot().requests.map((r) => r.requestId)).toEqual(['req-4'])
  })

  describe('a reply older than the alert never removes its row', () => {
    afterEach(() => vi.useRealTimers())
    const T0 = Date.UTC(2026, 11, 16, 12)
    const at = (ms: number) => vi.setSystemTime(T0 + ms)

    it('the shell reply that started before the request arrived does not drop it', () => {
      vi.useFakeTimers()
      at(0)
      feedCatering('loc-1', [], 'other', { complete: true, startedAt: Date.now() })
      // t0: skalets hämtning startar. t0+100: Översikten får X och larmar.
      const shellStarted = Date.now()
      at(100)
      feedCatering('loc-1', [req(1)], 'other', { startedAt: Date.now() - 50 })
      expect(playOrderAlert).toHaveBeenCalledTimes(1)
      // t0+300: skalets svar, utan X (det hämtades innan X fanns).
      at(300)
      feedCatering('loc-1', [], 'other', { complete: true, startedAt: shellStarted })
      expect(getAlertSnapshot().requests.map((r) => r.requestId)).toEqual(['req-1'])
      // Nästa hämtning startar efter larmet: nu vet den.
      at(400)
      feedCatering('loc-1', [], 'other', { complete: true, startedAt: Date.now() })
      expect(getAlertSnapshot().requests).toEqual([])
      expect(playOrderAlert).toHaveBeenCalledTimes(1)
    })

    it('an older list showing the offer as sent does not drop a newer change request', () => {
      vi.useFakeTimers()
      at(0)
      const sent = req(1, { status: 'offer_sent', reviewedAt: 'x', currentOfferVersion: 2 })
      const change = req(1, { status: 'change_requested', reviewedAt: 'x', currentOfferVersion: 2, updatedAt: '2026-11-21T12:00:00Z' })
      feedCatering('loc-1', [sent], 'other', { startedAt: Date.now() })
      const pageStarted = Date.now()
      at(80)
      feedCatering('loc-1', [change], 'other', { complete: true, startedAt: Date.now() - 10 })
      expect(getAlertSnapshot().requests.map(CATERING_ID)).toEqual(['req-1#change-2'])
      at(200)
      feedCatering('loc-1', [sent], 'page', { startedAt: pageStarted })
      settleCatering('loc-1', [sent], pageStarted)
      expect(getAlertSnapshot().requests.map(CATERING_ID)).toEqual(['req-1#change-2'])
      // Ett svar som hämtades efter larmet tar bort den.
      at(300)
      settleCatering('loc-1', [{ ...sent, currentOfferVersion: 3 }], T0 + 250)
      expect(getAlertSnapshot().requests).toEqual([])
    })

    it('orders: an older reply still showing the order unpaid keeps the confirmed row', () => {
      vi.useFakeTimers()
      at(0)
      setAlertScope('loc-1')
      const unpaid = { ...order(1), status: 'pending_payment' } as Order
      feedOrders('loc-1', [], 'other', { startedAt: Date.now() })
      const stale = Date.now()
      at(100)
      feedOrders('loc-1', [order(1)], 'other', { startedAt: T0 + 50 })
      expect(getAlertSnapshot().open.map((o) => o.orderId)).toEqual(['order-1'])
      at(200)
      feedOrders('loc-1', [unpaid], 'page', { startedAt: stale })
      expect(getAlertSnapshot().open.map((o) => o.orderId)).toEqual(['order-1'])
      feedOrders('loc-1', [{ ...order(1), status: 'preparing' }], 'page', { startedAt: T0 + 150 })
      expect(getAlertSnapshot().open).toEqual([])
    })
  })

  it('settling before any list does not set a baseline', () => {
    settleCatering('loc-1', [req(1, { status: 'declined' })])
    feedCatering('loc-1', [req(1), req(2)])
    expect(playOrderAlert).not.toHaveBeenCalled()
  })
})

describe('one slightly old answer that misses a request', () => {
  const complete = (list: RequestSummary[]) => feedCatering('loc-1', list, 'other', { complete: true, startedAt: Date.now() + 1 })

  it('does not dismiss an active alert for good: it alerts again with the next answer', () => {
    setCateringScope('loc-1')
    complete([])
    complete([req(1)])
    expect(playOrderAlert).toHaveBeenCalledTimes(1)
    complete([])
    complete([req(1)])
    expect(getAlertSnapshot().requests.map((r) => r.requestId)).toEqual(['req-1'])
    expect(playOrderAlert).toHaveBeenCalledTimes(2)
  })

  it('the same after a reload, when the first answer misses the request in the box', () => {
    forgetOrderAlerts()
    sessionStorage.setItem(CATERING_ALERT_KEY, JSON.stringify({ v: 1, loc: 'loc-1', seen: ['req-1'], open: ['req-1'], at: Date.now() }))
    localStorage.setItem('booqy-catering-pinged:loc-1', JSON.stringify([{ id: 'req-1', at: Date.now() }]))
    complete([])
    complete([req(1)])
    expect(getAlertSnapshot().requests.map((r) => r.requestId)).toEqual(['req-1'])
  })

  it('a request someone answered does not alert again', () => {
    setCateringScope('loc-1')
    complete([])
    complete([req(1)])
    complete([])
    complete([req(1, { status: 'offer_sent' })])
    expect(getAlertSnapshot().requests).toEqual([])
    expect(playOrderAlert).toHaveBeenCalledTimes(1)
  })
})
