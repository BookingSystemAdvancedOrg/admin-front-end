import { errorText as commonError } from '../../shared/errors'
import { ApiError, apiFetch, isApiConfigured, POLL_TIMEOUT_MS } from '../../shared/api'
import { withBusy } from '../../shared/motion/busy'
import type { PaidWith, RefundFailure } from '../../shared/paidWith'

/**
 * Matbeställningar (backend manage-order, docs/ORDERS.md i application).
 *
 * Gästen beställer och betalar online (Stripe). Betalda beställningar syns
 * här som "confirmed"; personalen flyttar dem till tillagas -> klar ->
 * hämtad/serverad. "Klar" på en avhämtning skickar sms:et "klar att hämta"
 * till gästen. "Avbryt" återbetalar det som är kvar via Stripe; ägaren kan
 * också återbetala en del (eller allt) utan att avbryta ("Återbetala").
 */

export type OrderStatus =
  | 'pending_payment'
  | 'confirmed'
  | 'preparing'
  | 'ready'
  | 'completed'
  | 'cancelled'
  | 'failed'

export type OrderMode = 'pickup' | 'table'

export interface OrderLine {
  menuItemId: string
  name: string
  /** Öre, inklusive moms. */
  unitPrice: number
  quantity: number
  total: number
  vatRate: number
  /** Gästens tillval med pristillägg (öre per styck, ingår i unitPrice). */
  options?: { group: string; choice: string; price: number }[]
  /** Gästens önskemål på raden ("ingen lök"); följer rätten till bongen. */
  note?: string
  /** Allergi på raden ("jordnötsallergi"): fet på bongen, egen allergibong. */
  allergy?: string
}

export interface Order {
  orderId: string
  locationId: string
  number?: number
  status: OrderStatus
  paymentStatus?: 'processing' | 'paid' | 'failed' | 'partly_refunded' | 'refunded'
  mode: OrderMode
  /** Bara äldre bordsbeställningar (QR-beställning vid bordet är borttagen): bordets id i planritningen; står kvar om bordet byter namn. */
  tableId?: string
  /** Bara äldre bordsbeställningar: bordets namn när gästen beställde. */
  tableLabel?: string
  /** Serveringsdagen i platsens tidszon (YYYY-MM-DD). */
  date?: string
  lines: OrderLine[]
  /** Öre. */
  totalAmount: number
  /** Välkomsterbjudandets kod (raderna är redan rabatterade). */
  discount?: { code: string; percent: number; amount: number }
  customerName?: string
  customerPhone?: string
  customerEmail?: string
  notes?: string
  createdAt?: string
  confirmedAt?: string
  /** Gästens valda hämtningstid senare samma dag; saknas = så snart som möjligt. */
  pickupAt?: string
  /** Med pickupAt: när köket ska börja, då bongen kommer. */
  kitchenAt?: string
  readyEstimate?: string
  readyAt?: string
  completedAt?: string
  cancelledAt?: string
  /** Kortdelen som är återbetald (öre), en rad per återbetalning. */
  refund?: { amount: number; at?: string; items?: { amount: number; at?: string; reason?: string }[] }
  /** Vad ägaren fortfarande kan återbetala av kortdelen (öre). */
  refundable?: number
  /**
   * Presentkortets del; den kommer bara tillbaka om beställningen avbryts.
   * unreturnedOre: kortet var makulerat, så delen kom aldrig tillbaka; restaurangen betalar den själv.
   */
  giftCard?: { last4?: string; debitedOre?: number; refundedOre?: number; unreturnedOre?: number }
  /** Hur resten (utöver presentkortet) betalades: kort, Apple Pay, Swish ... */
  paidWith?: PaidWith
  /** Betald efter beställningens dag: tillagas aldrig, restaurangen betalar tillbaka. Saknas annars. */
  paidLate?: boolean
  /** Återbetalningar som inte kom fram (Swish): restaurangen betalar tillbaka själv. */
  refundFailed?: RefundFailure[]
}

export interface OrderingState {
  open: boolean
  reason?: 'disabled' | 'no_payments' | 'paused' | 'closed'
  pickup?: boolean
  prepMinutes?: number
  closesAt?: string
  lastOrderAt?: string
  pausedUntil?: string
}

export interface OrderList {
  date: string
  ordering: OrderingState
  orders: Order[]
}

export type StaffMove = 'preparing' | 'ready' | 'completed' | 'cancelled'

function base(locationId: string): string {
  return `/locations/${encodeURIComponent(locationId)}/orders`
}

/** Beställd till senare i dag: köket börjar inte än. */
export function isLater(order: Pick<Order, 'status' | 'paidLate' | 'kitchenAt'>, now: number): boolean {
  return order.status === 'confirmed' && !order.paidLate && Date.parse(order.kitchenAt ?? '') > now
}

/** Utan API: en avhämtning med burgarmeny, dryck och allergi (köks- och barbong), en Swish-återbetalning som inte kom fram och en avslutad med presentkort. */
export function mockOrders(): OrderList {
  const now = Date.now()
  const at = (min: number) => new Date(now - min * 60_000).toISOString()
  const line = (menuItemId: string, name: string, kr: number, quantity: number, extra: Partial<OrderLine> = {}) =>
    ({ menuItemId, name, unitPrice: kr * 100, quantity, total: kr * 100 * quantity, vatRate: 12, ...extra })
  return {
    date: new Date(now).toISOString().slice(0, 10),
    ordering: { open: true, pickup: true, prepMinutes: 20, lastOrderAt: '21:45' },
    orders: [
      {
        orderId: 'mockorder00000000000000000000001', locationId: 'mock', number: 12, status: 'confirmed',
        paymentStatus: 'paid', mode: 'pickup', totalAmount: 46000, refundable: 46000,
        paidWith: { method: 'card', brand: 'visa', last4: '4242' }, customerName: 'Åsa Öberg', customerPhone: '070-987 65 43', confirmedAt: at(3),
        readyEstimate: new Date(now + 17 * 60_000).toISOString(),
        lines: [
          line('burgarmeny', 'Burgarmeny', 159, 1, { note: 'ingen lök', allergy: 'jordnötsallergi' }),
          line('skagen', 'Toast Skagen', 98, 2),
          line('lemonad', 'Lemonad', 35, 1),
          line('cola', 'Coca-Cola', 35, 2),
        ],
      },
      {
        orderId: 'mockorder00000000000000000000002', locationId: 'mock', number: 11, status: 'preparing',
        paymentStatus: 'partly_refunded', mode: 'pickup', totalAmount: 28500, customerName: 'Johan Lind',
        refund: { amount: 5000 }, refundable: 23500, paidWith: { method: 'swish' },
        refundFailed: [{ amount: 5000, at: at(6), refundId: 're_mock_1', method: 'swish' }],
        customerPhone: '070-123 45 67', confirmedAt: at(14), readyEstimate: new Date(now + 6 * 60_000).toISOString(),
        lines: [line('pizza', 'Pizza Margherita', 125, 2), line('cola', 'Coca-Cola', 35, 1)],
      },
      {
        orderId: 'mockorder00000000000000000000003', locationId: 'mock', number: 10, status: 'completed',
        paymentStatus: 'paid', mode: 'pickup', totalAmount: 31000, refundable: 21000, customerName: 'Maria Sund',
        giftCard: { last4: '1234', debitedOre: 10000 }, paidWith: { method: 'apple_pay', brand: 'mastercard', last4: '4444' },
        customerPhone: '070-555 12 34', confirmedAt: at(55), completedAt: at(30),
        lines: [line('pasta', 'Pasta Carbonara', 155, 2)],
      },
      {
        orderId: 'mockorder00000000000000000000004', locationId: 'mock', number: 13, status: 'confirmed',
        paymentStatus: 'paid', mode: 'pickup', totalAmount: 25000, refundable: 25000, paidWith: { method: 'swish' },
        customerName: 'Karin Ek', customerPhone: '070-222 33 44', confirmedAt: at(1),
        pickupAt: at(-150), readyEstimate: at(-150), kitchenAt: at(-130),
        lines: [line('pizza', 'Pizza Margherita', 125, 2)],
      },
    ],
  }
}

export function listOrders(locationId: string, date?: string): Promise<OrderList> {
  if (!isApiConfigured()) return Promise.resolve(date ? { ...mockOrders(), orders: [] } : mockOrders())
  const query = date ? `?date=${encodeURIComponent(date)}` : ''
  return apiFetch<OrderList>(`${base(locationId)}${query}`, { timeoutMs: POLL_TIMEOUT_MS })
}

export function moveOrder(
  locationId: string,
  order: Pick<Order, 'orderId' | 'status'>,
  status: StaffMove,
): Promise<Order> {
  return apiFetch<Order>(`${base(locationId)}/${order.orderId}/status`, {
    method: 'PUT',
    body: JSON.stringify({ status, expectedStatus: order.status }),
  })
}

/** Ägaren återbetalar (en del av) kortbetalningen utan att avbryta. */
export function refundOrder(
  locationId: string,
  order: Order,
  input: { amount: number; reason?: string; notifyGuest: boolean },
): Promise<Order> {
  if (!isApiConfigured()) {
    const amount = (order.refund?.amount ?? 0) + input.amount
    const refundable = Math.max((order.refundable ?? 0) - input.amount, 0)
    return withBusy(async (): Promise<Order> => ({
      ...order,
      refund: { amount, items: [...(order.refund?.items ?? []), { amount: input.amount, reason: input.reason }] },
      refundable,
      paymentStatus: refundable > 0 ? 'partly_refunded' : 'refunded',
    }))
  }
  return apiFetch<Order>(`${base(locationId)}/${order.orderId}/refund`, {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

/** "Delvis återbetald 50 kr" / "Återbetald 285,50 kr", eller null. */
/**
 * "Återbetald 250 kr" / "Delvis återbetald 50 kr": bara det som nådde
 * gästen. En återbetalning som kom tillbaka (refundFailed, Swish nekade)
 * räknas inte; den har en egen varning på kortet.
 */
export function refundLabel(order: Order): string | null {
  const failed = (order.refundFailed ?? []).reduce((sum, f) => sum + (f && f.amount > 0 ? f.amount : 0), 0)
  const amount = Math.max((order.refund?.amount ?? 0) - failed, 0)
  if (amount <= 0 || order.status === 'cancelled') return null
  return `${order.paymentStatus === 'refunded' && failed === 0 ? 'Återbetald' : 'Delvis återbetald'} ${kronor(amount)}`
}

export function pauseOrdering(locationId: string, minutes: number): Promise<{ ordering: OrderingState }> {
  return apiFetch(`${base(locationId)}/pause`, {
    method: 'PUT',
    body: JSON.stringify({ minutes }),
  })
}

/** "285,50 kr" från öre. */
export function kronor(ore: number): string {
  const [whole, frac] = (ore / 100).toFixed(2).split('.')
  // Tusentalsavgränsning med mellanslag ("1 234 567 kr"), som Num och catering.
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
  return `${frac === '00' ? grouped : `${grouped},${frac}`} kr`
}

/** "18:40" i restaurangens tid (platsens tidszon, annars Europe/Stockholm),
 * inte enhetens: en surfplatta på UTC eller en ägare på resa ser samma tid. */
export function clock(iso: string | undefined, timezone?: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const fmt = (timeZone: string) =>
    new Intl.DateTimeFormat('sv-SE', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false }).format(d)
  try {
    return fmt(timezone || 'Europe/Stockholm')
  } catch {
    return fmt('Europe/Stockholm')
  }
}

const MOVE_ERRORS: Record<string, string> = {
  changed_retry: 'Någon annan ändrade beställningen nyss. Nu syns det senaste.',
  refund_failed: 'Stripe kunde inte betala tillbaka, så beställningen är inte avbruten. Försök igen om en stund, eller rapportera det till Booqy.',
  payment_unavailable: 'Stripe svarar inte just nu. Det är inte ert fel. Försök igen om en stund, eller rapportera det till Booqy.',
}

export function moveErrorText(err: unknown): string {
  if (err instanceof ApiError) {
    // Via errorText så felrutan vet vem som gör något (Stripe nere: Försök igen).
    if (MOVE_ERRORS[err.message]) return commonError(err, 'Beställningen ändrades inte.', { [err.code]: MOVE_ERRORS[err.message] })
    if (err.message.startsWith('cannot_move_')) return 'Beställningen kan inte flyttas dit längre. Nu syns det senaste.'
    if (err.status === 404 && err.code !== 'route_not_found') return 'Beställningen finns inte längre. Nu syns det som finns kvar.'
  }
  return commonError(err, 'Beställningen ändrades inte.')
}

export function closedText(state: OrderingState): string {
  switch (state.reason) {
    case 'disabled':
      return 'Beställning är avstängd. Slå på den under Inställningar, Beställning, Beställning online.'
    case 'no_payments':
      return 'Stripe-kontot kan inte ta emot betalningar än (se Inställningar, Ekonomi, Betalningar).'
    case 'paused':
      return `Pausat till ${clock(state.pausedUntil)} - gästerna kan inte beställa.`
    case 'closed':
    default:
      return 'Stängt för beställningar just nu (utanför öppettiderna eller efter sista beställning).'
  }
}
