import { formatOre } from '../../shared/money'
import { NOT_YOUR_FAULT } from '../../shared/errors'
import { apiFetch } from '../../shared/api'

/** Evenemang och biljetter (CONTRACTS.md 6.K). Redigering är ägarens; personalen ser listan och sköter insläppet. */

export type EventStatus = 'draft' | 'published' | 'cancelled'
export type TicketStatus = 'valid' | 'checked_in' | 'transferred' | 'refunded' | 'void'
export type VatRate = 25 | 12 | 6

/** `resaleAllowed`: gästen får sälja sin biljett vidare till samma pris via er webbplats (ADR-K 8), av som standard. */
export interface Settings { perOrderMax: number; transferAllowed: boolean; resaleAllowed?: boolean; refundPolicy?: string; tablePick?: boolean }
export interface Series { freq: 'weekly' | 'monthly'; until: string; exceptions?: string[] }
export interface Occurrence {
  occurrenceId: string; startAt: string; endAt: string; capacity: number; sold: number; held: number; checkedIn: number
  left: number; status: 'scheduled' | 'cancelled' | 'done'; version: number; revenueOre?: number
  salesOpenAt?: string; salesCloseAt?: string; doorsAt?: string
  /** Biljetter som gäster just nu har lagt ut till försäljning (bara när vidareförsäljning är på). */
  resaleListed?: number
}
/** listed = ute till försäljning, sold = såld vidare (ogiltig), bought = köpt i andra hand. */
export type ResaleState = 'listed' | 'sold' | 'bought'
export interface Tier { availableFrom?: string; availableUntil?: string; untilSold?: number }
export interface VatChange { fromRate: VatRate; toRate: VatRate; at: string; by: string; soldBefore: number }
export interface TicketType {
  typeId: string; name: string; priceOre: number; vatRate: VatRate; perOrderMax: number; sortOrder: number
  capacity?: number; includes?: string; tier?: Tier
  sold: number; held: number; version: number
  /** Satt när momssatsen ändrats: revisorn ska granska (vatChanges är spåret). */
  vatReview?: 'needs_accountant_review'; vatChanges?: VatChange[]
}
export interface TicketTypeEdit {
  name: string; priceOre: number; vatRate: VatRate; perOrderMax: number; sortOrder: number
  capacity?: number; includes?: string; tier?: Tier; version: number
}
export interface EventDetail {
  eventId: string; locationId: string; title: string; description: string; status: EventStatus; settings: Settings
  imageKey?: string; imageAlt?: string
  series?: Series; version: number; occurrences: Occurrence[]; ticketTypes: TicketType[]
}
export interface EventSummary { eventId: string; title: string; status: EventStatus; nextOccurrence: string | null; sold: number; capacity: number }
export interface Ticket {
  ticketId: string; typeId: string; typeName: string; holderName: string; status: TicketStatus; checkedInAt?: string
  resale?: ResaleState
}
export interface Order {
  orderId: string; occurrenceId: string; qty: number; amountOre: number; refundedOre: number; status: string
  buyerName?: string; buyerEmail?: string; createdAt: string; paidAt?: string; tickets: Ticket[]
  /** Ett andrahandsköp: biljetterna kommer från andra gäster, inga nya platser. */
  resale?: boolean
  /** Stripe kunde inte betala tillbaka: pengarna är kvar hos restaurangen. */
  refundFailed?: { refundId: string; amountOre: number; at: string }
}
export interface GuestList { scanKey: string; tickets: Ticket[]; counters: { sold: number; checkedIn: number; capacity: number } }
export interface CheckIn { ticketId: string; sig: string; at: string; clientId: string }
export interface CheckInResult { clientId: string; status: 'ok' | 'already' | 'invalid' | 'void'; at?: string; by?: string }
export interface NewEvent {
  eventId: string; title: string; description: string; imageKey?: string; imageAlt?: string
  occurrences: { startAt: string; endAt: string; capacity: number; salesCloseAt?: string }[]
  series?: Series
  ticketTypes: { typeId: string; name: string; priceOre: number; vatRate: VatRate; perOrderMax: number; sortOrder: number; capacity?: number; includes?: string }[]
  settings: Settings
}

const base = (loc: string) => `/locations/${encodeURIComponent(loc)}/events`
const ev = (loc: string, id: string) => `${base(loc)}/${encodeURIComponent(id)}`
const occ = (loc: string, id: string, occId: string) => `${ev(loc, id)}/occurrences/${encodeURIComponent(occId)}`

const after = (cursor?: string | null) => (cursor ? `?cursor=${encodeURIComponent(cursor)}` : '')
export const listEvents = (loc: string, cursor?: string | null) =>
  apiFetch<{ events: EventSummary[]; cursor: string | null }>(`${base(loc)}${after(cursor)}`)
export const createEvent = (loc: string, body: NewEvent) =>
  apiFetch<EventDetail>(base(loc), { method: 'POST', body: JSON.stringify(body) })
export const getEvent = (loc: string, id: string) => apiFetch<EventDetail>(ev(loc, id))
export const updateEvent = (loc: string, id: string, body: { title: string; description: string; settings: Settings; series?: Series; version: number; imageKey?: string; imageAlt?: string }) =>
  apiFetch<EventDetail>(ev(loc, id), { method: 'PUT', body: JSON.stringify(body) })
/** Mjuk radering (servern behåller raden för bokföringen). 409 has_active_tickets med activeTickets (antal) om det finns aktiva biljetter. */
export const deleteEvent = (loc: string, id: string) => apiFetch<void>(ev(loc, id), { method: 'DELETE' })
export const publishEvent = (loc: string, id: string, version: number) =>
  apiFetch<EventDetail>(`${ev(loc, id)}/publish`, { method: 'POST', body: JSON.stringify({ version }) })
export const updateTicketType = (loc: string, id: string, typeId: string, body: TicketTypeEdit) =>
  apiFetch<TicketType>(`${ev(loc, id)}/ticket-types/${encodeURIComponent(typeId)}`, { method: 'PUT', body: JSON.stringify(body) })
export const updateOccurrence = (loc: string, id: string, occId: string, body: { capacity?: number; version: number }) =>
  apiFetch<Occurrence>(occ(loc, id, occId), { method: 'PUT', body: JSON.stringify(body) })
export const cancelOccurrence = (loc: string, id: string, occId: string, body: { jobId: string; version: number; message?: string }) =>
  apiFetch<{ jobId: string; toRefund: number }>(`${occ(loc, id, occId)}/cancel`, { method: 'POST', body: JSON.stringify(body) })
export const getJob = (loc: string, jobId: string) =>
  apiFetch<{ jobId: string; kind: string; done: boolean; toRefund: number; counts: { refunded: number; failed: number; notified: number } }>(
    `${base(loc)}/jobs/${encodeURIComponent(jobId)}`)
export const getGuestList = (loc: string, id: string, occId: string) => apiFetch<GuestList>(`${occ(loc, id, occId)}/guest-list`)
export const sendCheckIns = (loc: string, id: string, occId: string, checkIns: CheckIn[]) =>
  apiFetch<{ results: CheckInResult[] }>(`${occ(loc, id, occId)}/check-ins`, { method: 'POST', body: JSON.stringify({ checkIns }) })
export const listOrders = (loc: string, id: string, cursor?: string | null) =>
  apiFetch<{ orders: Order[]; cursor: string | null }>(`${ev(loc, id)}/orders${after(cursor)}`)
/**
 * En återbetalning per biljett: txId härleds ur biljettens id, så ett nytt
 * försök (Stripe nere, tappad anslutning) är samma återbetalning för servern
 * och pengarna går aldrig tillbaka två gånger.
 */
export const refundTxId = (ticketId: string) => `rf_${ticketId}`
export const refundTicket = (loc: string, ticketId: string, reason: string) =>
  apiFetch<Ticket>(`${base(loc)}/tickets/${encodeURIComponent(ticketId)}/refund`, {
    method: 'POST', body: JSON.stringify({ txId: refundTxId(ticketId), reason }),
  })

export function newId(): string {
  return crypto.randomUUID().replace(/-/g, '')
}

export function kr(ore: number): string {
  return formatOre(ore)
}

export function when(iso: string): string {
  return new Date(iso).toLocaleString('sv-SE', { dateStyle: 'medium', timeStyle: 'short' })
}

/** Momssatser revisorn ska godkänna (ADR-K, NEEDS ACCOUNTANT REVIEW). */
export const VAT_OPTIONS: { value: VatRate; label: string }[] = [
  { value: 12, label: '12 % (middag, mat och dryck utan alkohol)' },
  { value: 25, label: '25 % (enbart inträde, till exempel quiz)' },
  { value: 6, label: '6 % (kulturevenemang)' },
]

export const STATUS_LABEL: Record<EventStatus, string> = { draft: 'Utkast', published: 'Publicerat', cancelled: 'Inställt' }
export const TICKET_LABEL: Record<TicketStatus, string> = {
  valid: 'Giltig', checked_in: 'Insläppt', transferred: 'Bortgiven', refunded: 'Återbetald', void: 'Ogiltig',
}
export const RESALE_LABEL: Record<ResaleState, string> = {
  listed: 'Till salu i andra hand', sold: 'Såld vidare', bought: 'Köpt i andra hand',
}

/** Biljettens status för ägaren: en vidaresåld biljett heter så, inte bara "Ogiltig". */
export function ticketLabel(t: Pick<Ticket, 'status' | 'resale'>): string {
  if (t.resale === 'sold') return RESALE_LABEL.sold
  const base = TICKET_LABEL[t.status]
  return t.resale ? `${base} (${RESALE_LABEL[t.resale].toLowerCase()})` : base
}

/** Köpets status för ägaren: Betald, Delvis återbetald, Återbetald eller Obetald. */
export function orderStatus(o: Pick<Order, 'status' | 'amountOre' | 'refundedOre'>): string {
  if (o.amountOre > 0 && o.refundedOre >= o.amountOre) return 'Återbetald'
  if (o.refundedOre > 0) return 'Delvis återbetald'
  if (o.status === 'paid') return 'Betald'
  return 'Obetald'
}

/**
 * Summan överst: sålda biljetter (giltiga, insläppta och bortgivna) och intäkt efter återbetalningar.
 * Obetalda köp och andrahandsköp räknas inte: de ger inga nya platser och samma pengar byter bara ägare.
 */
export function orderTotals(orders: Order[]): { tickets: number; revenueOre: number } {
  let tickets = 0
  let revenueOre = 0
  for (const o of orders) {
    if (o.resale || (o.status !== 'paid' && o.status !== 'partly_refunded' && o.status !== 'refunded')) continue
    tickets += o.tickets.filter((t) => t.status === 'valid' || t.status === 'checked_in' || t.status === 'transferred' || t.resale === 'sold').length
    revenueOre += o.amountOre - o.refundedOre
  }
  return { tickets, revenueOre }
}

/** Ett tillfälle som har passerat, är inställt eller klart går inte att ändra. */
export function occurrenceOpen(o: Occurrence, now = Date.now()): boolean {
  return o.status === 'scheduled' && new Date(o.endAt).getTime() > now
}

/** Ett publicerat evenemang utan tillfälle som kan sälja mer är avslutat: biljettyperna låses. */
export function eventEditable(e: EventDetail, now = Date.now()): boolean {
  if (e.status === 'cancelled') return false
  return e.status === 'draft' || e.occurrences.some((o) => occurrenceOpen(o, now))
}

export const ERRORS: Record<string, string> = {
  invalid_capacity: 'Antalet platser är lägre än de biljetter som redan är sålda. Välj ett större antal.',
  invalid_price: 'Priset kan inte vara under 0 kr. Skriv till exempel 495.',
  invalid_vat_rate: 'Momsen saknas. Välj en momssats i listan.',
  invalid_window: 'Tiderna går inte ihop. Slutet ska vara efter starten, och försäljningen ska stänga före slutet.',
  invalid_series: 'Upprepningen är för lång. Välj ett slutdatum högst ett år fram.',
  invalid_state: 'Det går inte längre, för evenemanget är inställt eller redan över.',
  has_active_tickets: 'Evenemanget har sålda biljetter. Avboka och återbetala först.',
  has_sales: 'Biljettypen har redan sålts, så den kan inte tas bort.',
  changed_retry: 'Någon annan ändrade samtidigt. Nu visas det senaste. Gör din ändring igen.',
  stripe_unavailable: `Pengarna kunde inte betalas tillbaka just nu, för Stripe svarar inte. ${NOT_YOUR_FAULT}`,
  owner_only: 'Bara restaurangens ägare kan göra det här. Be ägaren göra det.',
  too_many_tickets: 'Max biljetter per köp ska vara 1 till 20. Skriv till exempel 6.',
  unknown_image: 'Bilden hittades inte. Välj bilden igen.',
}
