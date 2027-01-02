import { describe, expect, it } from 'vitest'
import { activeOrders, bookingsToday, clockIn, revenueToday, todoQueue } from './overview'
import type { Reservation } from '../bokningar/bookingsApi'
import type { Order } from '../bestallningar/ordersApi'
import type { RequestSummary } from '../catering/cateringApi'

const res = (over: Partial<Reservation>): Reservation =>
  ({ reservationId: 'r', locationId: 'l', date: '2026-10-15', startTime: '18:00', endTime: '20:00',
    tableIds: ['t'], partySize: 2, status: 'reserved', customerName: 'Gäst', ...over }) as Reservation

const order = (over: Partial<Order>): Order =>
  ({ orderId: 'o', locationId: 'l', status: 'confirmed', paymentStatus: 'paid', mode: 'pickup',
    lines: [], totalAmount: 10000, ...over }) as Order

const req = (status: RequestSummary['status']): RequestSummary =>
  ({ requestId: 'c', status, customerType: 'private', customerName: 'A', deliveryDate: 'x', deliveryTime: 'x',
    fulfilment: 'pickup', createdAt: 'x' }) as RequestSummary

describe('Översiktens nyckeltal', () => {
  it('Bokningar idag: räknar aktiva bokningar och gäster, och hittar nästa gäst som inte kommit', () => {
    const today = [
      res({ startTime: '12:00', status: 'arrived', partySize: 2 }),
      res({ startTime: '18:30', customerName: 'Sara', partySize: 6 }),
      res({ startTime: '18:00', customerName: 'Erik', partySize: 4 }),
      res({ startTime: '19:00', status: 'cancelled_no_charge', partySize: 3 }),
      res({ startTime: '16:00', partySize: 2 }),
    ]
    const k = bookingsToday(today, '17:15')!
    expect(k.count).toBe(4)
    expect(k.guests).toBe(14)
    expect(k.next?.customerName).toBe('Erik')
    expect(bookingsToday(today, '23:00')!.next).toBeNull()
    expect(bookingsToday(null, '12:00')).toBeNull()
  })

  it('Dagens omsättning: bara betalda beställningar som inte avbrutits eller återbetalats', () => {
    const orders = [
      order({ totalAmount: 46000 }),
      order({ totalAmount: 23500, status: 'completed' }),
      order({ totalAmount: 99900, status: 'cancelled', paymentStatus: 'refunded' }),
      order({ totalAmount: 5000, status: 'pending_payment', paymentStatus: 'processing' }),
      order({ totalAmount: 7000, status: 'failed', paymentStatus: 'failed' }),
    ]
    expect(revenueToday(orders)).toEqual({ amount: 69500, count: 2 })
    expect(revenueToday(null)).toBeNull()
  })

  it('Aktiva beställningar: betalda men inte klara eller hämtade', () => {
    const orders = [
      order({ status: 'confirmed' }), order({ status: 'confirmed' }), order({ status: 'preparing' }),
      order({ status: 'ready' }), order({ status: 'completed' }), order({ status: 'pending_payment' }),
    ]
    expect(activeOrders(orders)).toEqual({ count: 4, fresh: 2, preparing: 1, ready: 1 })
  })

  it('counts an order for later today only when the kitchen should start', () => {
    const at = (min: number) => new Date(Date.now() + min * 60_000).toISOString()
    expect(activeOrders([order({ kitchenAt: at(60) }), order({ kitchenAt: at(-1) })]))
      .toEqual({ count: 1, fresh: 1, preparing: 0, ready: 0 })
  })

  it('Att hantera: misslyckade betalningar först, sedan catering och obekräftade bokningar', () => {
    const today = [
      res({ status: 'pending' }),
      res({ status: 'no_show', payment: { status: 'failed' } }),
      res({ status: 'reserved' }),
    ]
    const q = todoQueue(today, [req('requested'), req('change_requested'), req('offer_sent'), req('signed')])!
    expect(q.total).toBe(4)
    expect(q.items.map((i) => [i.id, i.count])).toEqual([['payments', 1], ['catering', 2], ['unconfirmed', 1]])
    expect(q.items[0]).toMatchObject({ to: '/bokningar', action: 'Öppna', open: 'r' })
    expect(q.items[1]).toMatchObject({ to: '/catering', action: 'Svara' })
    expect(todoQueue([res({})], [])).toEqual({ total: 0, items: [] })
    expect(todoQueue(null, null)).toBeNull()
  })

  it('Att hantera: notor som inte kom ut överst; väntande notor bara när skrivaren inte svarar', () => {
    const print = (online: boolean) => ({ autoPrint: true, printerConfigured: true, online, unprinted: 2, failed: 1, orders: {} })
    const q = todoQueue([res({ status: 'pending' })], [], print(true))!
    expect(q.items.map((i) => [i.id, i.count])).toEqual([['prints', 1], ['unconfirmed', 1]])
    expect(q.items[0].to).toBe('/bestallningar?vy=kok')
    expect(todoQueue([], [], print(false))!.items).toEqual([expect.objectContaining({ id: 'prints', count: 3, lead: 'Köket skriver inte ut ·', label: 'bongar väntar' })])
    expect(todoQueue([], [], { ...print(false), printerConfigured: false })!.total).toBe(0)
  })

  it('Att hantera: skrivarfel och väntande bongar med samma ord som den röda raden', () => {
    const ok = { autoPrint: true, printerConfigured: true, online: true, unprinted: 2, failed: 0, orders: {} }
    const row = (more: object) => todoQueue([], [], { ...ok, ...more })!.items[0]
    expect(row({})).toBeUndefined()
    expect(row({ waiting: 1 })).toMatchObject({ count: 1, lead: 'Köket skriver inte ut ·', label: 'bong väntar' })
    expect(row({ reason: 'paper' })).toMatchObject({ count: 2, lead: 'Köket skriver inte ut · Slut på papper ·', label: 'bongar väntar' })
    expect(row({ reason: 'cover', unprinted: 0 })).toMatchObject({ count: 0, label: 'Luckan är öppen' })
    // Utan bokningar och catering (kökspersonal, bara beställningar) syns felet ändå.
    expect(todoQueue(null, null, { ...ok, reason: 'paper' })!.items.map((i) => i.id)).toEqual(['prints'])
    expect(todoQueue(null, null, ok)).toBeNull()
  })

  it('Att hantera: gäster att ringa upp, även när inget annat finns', () => {
    expect(todoQueue(null, null, null, 0, 1)!.items).toEqual([
      { id: 'late', count: 1, label: 'beställning betald för sent', to: '/bestallningar?vy=ordrar', action: 'Visa' },
    ])
    expect(todoQueue([], [], null, 0, 2)!.items[0].label).toBe('beställningar betalda för sent')
    expect(todoQueue(null, null, null, 2)!.items).toEqual([
      expect.objectContaining({ id: 'callbacks', count: 2, lead: 'Ring upp', label: 'gäster', to: '/telefon?flik=uppringningar' }),
    ])
  })

  it('klockan räknas i restaurangens tidszon', () => {
    expect(clockIn('Europe/Stockholm', new Date('2026-10-15T15:05:00Z'))).toBe('17:05')
    expect(clockIn('Not/AZone', new Date('2026-10-15T15:05:00Z'))).toBe('17:05')
  })

  it('betald för sent är varken aktiv eller omsättning: den ska tillbaka till gästen', () => {
    const orders = [order({ totalAmount: 46000 }), order({ totalAmount: 25000, paidLate: true })]
    expect(revenueToday(orders)).toEqual({ amount: 46000, count: 1 })
    expect(activeOrders(orders)).toEqual({ count: 1, fresh: 1, preparing: 0, ready: 0 })
  })
})
