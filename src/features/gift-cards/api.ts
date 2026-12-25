import { formatOre } from '../../shared/money'
import { NOT_YOUR_FAULT } from '../../shared/errors'
import { apiFetch } from '../../shared/api'

/** Presentkort (CONTRACTS.md 6.E). Översikten och inställningarna är ägarens; gästen löser in kortet när hen beställer online. */

export type CardStatus = 'active' | 'used' | 'expired' | 'void'
export interface Settings { enabled: boolean; amountsSek: number[]; customMinSek: number; customMaxSek: number; validityMonths: number; version: number }
export interface Card {
  cardId: string; last4: string; initialSek: number; balanceSek: number; balanceOre: number; status: CardStatus
  expiresAt: string; soldAtLocationId?: string; purchasedAt?: string; buyerEmail?: string; recipientName?: string
  /** Stripe kunde inte betala tillbaka: pengarna är kvar hos restaurangen. */
  refundFailed?: { refundId: string; amountOre: number; at: string }
}
export interface Tx { txId: string; kind: string; amountOre: number; balanceAfterOre: number; channel: string; at: string }
export interface CardDetail extends Card {
  recipientEmail?: string; message?: string; transactions: Tx[]
  /** Saknas tills servern skickar dem. Makulerat kort vars återbetalning aldrig gick igenom hos Stripe. */
  refundPending?: boolean
  /** Redan återbetalat i Stripe, vid sidan av Booqy. */
  partialRefundOre?: number
  /** Vad en återbetalning skickar till köparen nu. */
  refundAmountOre?: number
}
export interface Listing { cards: Card[]; liabilitySek: number; liabilityOre: number; cursor: string | null }

const card = (id: string) => `/tenant/gift-cards/${encodeURIComponent(id)}`

export const getSettings = () => apiFetch<Settings>('/tenant/gift-cards/settings')
export const saveSettings = (s: Settings) => apiFetch<Settings>('/tenant/gift-cards/settings', { method: 'PUT', body: JSON.stringify(s) })
export const listCards = (status?: CardStatus, cursor?: string | null, search?: string) => {
  const q = new URLSearchParams()
  if (status) q.set('status', status)
  if (cursor) q.set('cursor', cursor)
  if (search) q.set('q', search)
  const qs = q.toString()
  return apiFetch<Listing>(`/tenant/gift-cards${qs ? `?${qs}` : ''}`)
}
/** Sökrutans text till servern, som matchar kodens fyra sista tecken eller namn och e-post. */
export const searchText = (raw: string) => raw.trim().replace(/\s+/g, ' ')

export const getCard = (id: string) => apiFetch<CardDetail>(card(id))
/** Samma txId vid ett nytt försök: servern utför det bara en gång. */
export const extendCard = (id: string, expiresAt: string, reason: string, txId = newTxId()) =>
  apiFetch<Card>(`${card(id)}/adjust`, { method: 'POST', body: JSON.stringify({ txId, expiresAt, reason }) })
export const refundCard = (id: string, reason: string, txId = newTxId()) =>
  apiFetch<Card>(`${card(id)}/refund`, { method: 'POST', body: JSON.stringify({ txId, reason }) })
export const resendCode = (id: string, to: 'buyer' | 'recipient') =>
  apiFetch<{ last4: string }>(`${card(id)}/resend`, { method: 'POST', body: JSON.stringify({ to }) })

export function newTxId(): string {
  return crypto.randomUUID().replace(/-/g, '')
}

export function kr(ore: number): string {
  return formatOre(ore)
}

export const STATUS_LABEL: Record<CardStatus, string> = { active: 'Aktivt', used: 'Förbrukat', expired: 'Utgånget', void: 'Makulerat' }
export const KIND_LABEL: Record<string, string> = {
  issue: 'Köpt', redeem: 'Inlöst', reverse: 'Tillbaka på kortet', expire: 'Gick ut', adjust: 'Giltighet ändrad',
  refund: 'Återbetalt', void: 'Makulerat',
}

export const ERRORS: Record<string, string> = {
  insufficient_balance: 'Det finns inte så mycket kvar på presentkortet. Välj ett lägre belopp.',
  card_expired: 'Presentkortet har gått ut och kan inte användas.',
  card_void: 'Presentkortet är makulerat och kan inte användas.',
  refund_window_passed: 'Det har gått mer än 14 dagar sedan köpet. Då kan kortet inte lämnas tillbaka.',
  invalid_validity: 'Giltighetstiden ska vara 12 till 60 månader. Skriv till exempel 24.',
  invalid_amount: 'Beloppen ska vara 100 till 5 000 kr. Skriv till exempel 500.',
  // E10: koden är redan bytt men mejlet gick inte ut; ett nytt försök byter koden igen och skickar den.
  notification_unavailable: `Mejlet kunde inte skickas just nu. ${NOT_YOUR_FAULT}`,
}

const TZ = 'Europe/Stockholm'

/**
 * Sista sekunden av dagen `date` (YYYY-MM-DD) i Stockholm, i UTC:
 * 22:59:59Z på vintern, 21:59:59Z på sommaren. Sommartiden byter kl. 01 UTC,
 * så förskjutningen mitt på dagen gäller också vid midnatt.
 */
export function endOfStockholmDay(date: string): string {
  const noon = new Date(`${date}T12:00:00Z`)
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' }).format(noon))
  const offsetH = hour - 12
  return new Date(Date.parse(`${date}T23:59:59Z`) - offsetH * 3600000).toISOString().replace('.000Z', 'Z')
}

/** Datumet (YYYY-MM-DD) i Stockholm för en tidpunkt i UTC. */
export function stockholmDate(iso: string): string {
  return new Date(iso).toLocaleDateString('sv-SE', { timeZone: TZ })
}
