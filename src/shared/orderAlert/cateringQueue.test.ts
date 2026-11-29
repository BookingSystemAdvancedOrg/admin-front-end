import { describe, expect, it } from 'vitest'
import type { RequestSummary } from '../../features/catering/cateringApi'
import { CATERING_KIND, EMPTY_ALERT, fromStored, observeKind, requestAlertAt, requestAlertId, toStored } from './queue'
import type { AlertState } from './queue'

function req(n: number, extra: Partial<RequestSummary> = {}): RequestSummary {
  return {
    requestId: `req-${n}`, status: 'requested', customerType: 'private', customerName: `Gäst ${n}`, deliveryDate: '2026-12-12',
    deliveryTime: '17:00', fulfilment: 'delivery', createdAt: `2026-11-21T10:${String(n).padStart(2, '0')}:00Z`, ...extra,
  }
}

function run(lists: RequestSummary[][], from: AlertState<RequestSummary> = EMPTY_ALERT) {
  let state = from
  const added: string[][] = []
  for (const l of lists) {
    const r = observeKind(CATERING_KIND, state, 'loc-1', l)
    state = r.state
    added.push(r.added.map((x) => x.requestId))
  }
  return { state, added }
}

describe('catering queue', () => {
  it('the first list is the baseline and never alerts', () => {
    const { state, added } = run([[req(1), req(2)]])
    expect(added).toEqual([[]])
    expect(state.open).toEqual([])
    expect(state.seen).toEqual(['req-1', 'req-2'])
  })

  it('alerts once for a new guest request, newest first, never twice', () => {
    const { state, added } = run([[req(1)], [req(1), req(2), req(3)], [req(1), req(2), req(3)], [req(3), req(1), req(2)]])
    expect(added).toEqual([[], ['req-3', 'req-2'], [], []])
    expect(state.open.map((r) => r.requestId)).toEqual(['req-3', 'req-2'])
  })

  it('does not alert for requests already reviewed or answered when first seen', () => {
    const { added } = run([
      [req(1)],
      [req(1), req(2, { reviewedAt: '2026-11-21T11:00:00Z' }), req(3, { status: 'offer_sent' }), req(4, { status: 'declined' })],
    ])
    expect(added[1]).toEqual([])
  })

  it('an edit or answer on a request already seen never alerts again', () => {
    const { added } = run([[req(1)], [req(1, { reviewedAt: 'x' })], [req(1, { status: 'offer_sent', currentOfferVersion: 1 })], [req(1, { status: 'requested' })]])
    expect(added).toEqual([[], [], [], []])
  })

  it('one row per request: a change request replaces the request still in the box', () => {
    const fresh = req(1)
    const change = req(1, { status: 'change_requested', reviewedAt: 'x', currentOfferVersion: 1, updatedAt: '2026-11-21T12:00:00Z' })
    const { state, added } = run([[req(2)], [req(2), fresh], [req(2), change]])
    expect(added).toEqual([[], ['req-1'], ['req-1']])
    expect(state.open.map(requestAlertId)).toEqual(['req-1#change-1'])
    expect(state.open[0].status).toBe('change_requested')
  })

  it('a change request on a sent offer alerts like a new request, once per offer version', () => {
    const sent = (v: number) => req(1, { status: 'offer_sent', reviewedAt: 'x', currentOfferVersion: v })
    const change = (v: number, at: string) => req(1, { status: 'change_requested', reviewedAt: 'x', currentOfferVersion: v, updatedAt: at })
    const { state, added } = run([
      [sent(1)],
      [change(1, '2026-11-21T12:00:00Z')],
      [change(1, '2026-11-21T12:05:00Z')],
      [sent(2)],
      [change(2, '2026-11-21T13:00:00Z')],
    ])
    expect(added).toEqual([[], ['req-1'], [], [], ['req-1']])
    // En rad per förfrågan: den nya önskan ersätter den förra i rutan.
    expect(state.open.map(requestAlertId)).toEqual(['req-1#change-2'])
    expect(state.seen).toEqual(['req-1', 'req-1#change-1', 'req-1#change-2'])
  })

  it('the customer signing a version alerts once per version, the box shows it at the signing time', () => {
    const sent = (v: number) => req(1, { status: 'offer_sent', reviewedAt: 'x', currentOfferVersion: v, signOrder: 'customer_first' })
    const signed = (v: number) => req(1, { status: 'customer_signed', reviewedAt: 'x', currentOfferVersion: v, signOrder: 'customer_first',
      customerSignedAt: `2026-11-21T1${v}:00:00Z` })
    const { state, added } = run([[sent(1)], [signed(1)], [signed(1)], [sent(2)], [signed(2)]])
    expect(added).toEqual([[], ['req-1'], [], [], ['req-1']])
    expect(state.open.map(requestAlertId)).toEqual(['req-1#signed-2'])
    expect(requestAlertAt(state.open[0])).toBe('2026-11-21T12:00:00Z')
  })

  it('a change request already waiting when the tab first looks is the baseline', () => {
    const { added } = run([[req(1, { status: 'change_requested', currentOfferVersion: 1 })]])
    expect(added).toEqual([[]])
  })

  it('a change request and a new request: newest first by when each came in', () => {
    const { state } = run([
      [req(1, { status: 'offer_sent', currentOfferVersion: 1 })],
      [req(2, { createdAt: '2026-11-21T12:00:00Z' }), req(1, { status: 'change_requested', currentOfferVersion: 1, updatedAt: '2026-11-21T12:30:00Z' })],
    ])
    expect(state.open.map(requestAlertId)).toEqual(['req-1#change-1', 'req-2'])
  })

  it('a location change starts over with a new baseline', () => {
    const first = observeKind(CATERING_KIND, EMPTY_ALERT, 'loc-1', [req(1)])
    const second = observeKind(CATERING_KIND, first.state, 'loc-2', [req(2)])
    expect(second.added).toEqual([])
    expect(second.state.seen).toEqual(['req-2'])
  })

  it('survives a reload: restored without alerting again, seen ids kept', () => {
    const { state } = run([[req(1)], [req(1), req(2)]])
    const now = Date.now()
    const raw = toStored(state, now, CATERING_KIND.id)
    const back = fromStored<RequestSummary>(raw, now + 1000)
    const again = observeKind(CATERING_KIND, back, 'loc-1', [req(1), req(2), req(3)])
    expect(again.added.map((r) => r.requestId)).toEqual(['req-3'])
    expect(again.state.open.map((r) => r.requestId)).toEqual(['req-3', 'req-2'])
    const stale = observeKind(CATERING_KIND, back, 'loc-1', [req(1), req(2)])
    expect(stale.added).toEqual([])
  })
})
