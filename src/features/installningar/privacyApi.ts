import { apiFetch, isApiConfigured } from '../../shared/api'

/**
 * Gästernas integritet (functions/guest-privacy, bara ägare):
 * restaurangens integritetspolicy och samtycken till erbjudanden.
 * Utan API (VITE_API_BASE_URL osatt) körs allt på mockdata nedan.
 */

export interface PrivacyNotice {
  body: string
  version: number
  updatedAt: string | null
  /** false = standardmallen (ingen egen text sparad). */
  custom: boolean
}

export type ConsentChannel = 'email' | 'sms'

export interface ConsentRecord {
  at: string
  action: 'grant' | 'withdraw' | 'suppressed'
  channel: ConsentChannel
  source: string
  text?: string
  textVersion?: string
  by: 'guest' | 'restaurant' | 'system'
}

export interface ChannelConsent {
  state: 'granted' | 'withdrawn' | 'none'
  history: ConsentRecord[]
}

export type ConsentLookup = Partial<Record<ConsentChannel, ChannelConsent>>

export const NOTICE_MAX = 20_000

// --- mockdata --------------------------------------------------------------------

const MOCK_TEMPLATE = [
  '## Personuppgiftsansvarig',
  'Demorestaurangen AB (org.nr 556000-0000), Storgatan 1, 111 22 Stockholm ansvarar för behandlingen av dina personuppgifter. Kontakt: hej@demo.se.',
  '',
  '## Vilka uppgifter vi behandlar och varför',
  '- Bokning: namn, e-post, telefonnummer, antal gäster, datum och tid samt ditt eventuella meddelande (rättslig grund: avtal).',
  '- Beställning: namn, e-post, telefonnummer och det du beställer (avtal och bokföring).',
  '',
  '## Hur länge uppgifterna sparas',
  '- Bokningar raderas cirka 13 månader efter besöket.',
  '- Kvitton sparas i 7 år enligt bokföringslagen, utan dina kontaktuppgifter.',
  '',
  '## Dina rättigheter',
  'Du har rätt att få veta vilka uppgifter vi har om dig, få dem rättade eller raderade. Kontakta oss på hej@demo.se.',
].join('\n')

let mockNotice: PrivacyNotice
let mockLog: Record<string, ConsentRecord[]>
resetMockPrivacy()

/** Mockdatan som vid start (testerna kör i valfri ordning). */
export function resetMockPrivacy(): void {
  mockNotice = { body: MOCK_TEMPLATE, version: 0, updatedAt: null, custom: false }
  mockLog = {
    'email:anna@example.se': [{
      at: '2026-09-14T18:02:11.000Z', action: 'grant', channel: 'email', source: 'booking', by: 'guest',
      textVersion: 'offers_v1',
      text: 'Ja, Demorestaurangen får skicka mig erbjudanden och nyheter. Frivilligt, och jag kan ta tillbaka samtycket när jag vill.',
    }],
    'sms:+46701234567': [{
      at: '2026-09-14T18:02:11.000Z', action: 'grant', channel: 'sms', source: 'booking', by: 'guest',
      textVersion: 'offers_v1',
      text: 'Ja, Demorestaurangen får skicka mig erbjudanden och nyheter. Frivilligt, och jag kan ta tillbaka samtycket när jag vill.',
    }],
  }
}

function mockLookup(email?: string, phone?: string): ConsentLookup {
  const out: ConsentLookup = {}
  for (const [channel, id] of [['email', email], ['sms', phone]] as const) {
    if (!id) continue
    const history = [...(mockLog[`${channel}:${id}`] ?? [])].reverse()
    out[channel] = {
      state: history.length === 0 ? 'none' : history[0].action === 'grant' ? 'granted' : 'withdrawn',
      history,
    }
  }
  return out
}

// --- API ---------------------------------------------------------------------------

export async function getPrivacyNotice(): Promise<{ notice: PrivacyNotice; template: string }> {
  if (!isApiConfigured()) return { notice: mockNotice, template: MOCK_TEMPLATE }
  return apiFetch('/privacy/notice')
}

export async function savePrivacyNotice(body: string): Promise<PrivacyNotice> {
  if (!isApiConfigured()) {
    mockNotice = { body, version: mockNotice.version + 1, updatedAt: new Date().toISOString(), custom: true }
    return mockNotice
  }
  return (await apiFetch<{ notice: PrivacyNotice }>('/privacy/notice', {
    method: 'PUT',
    body: JSON.stringify({ body }),
  })).notice
}

export async function resetPrivacyNotice(): Promise<PrivacyNotice> {
  if (!isApiConfigured()) {
    mockNotice = { body: MOCK_TEMPLATE, version: 0, updatedAt: null, custom: false }
    return mockNotice
  }
  return (await apiFetch<{ notice: PrivacyNotice }>('/privacy/notice', { method: 'DELETE' })).notice
}

export async function lookupConsent(email?: string, phone?: string): Promise<ConsentLookup> {
  if (!isApiConfigured()) return mockLookup(email, phone)
  const q = new URLSearchParams()
  if (email) q.set('email', email)
  if (phone) q.set('phone', phone)
  return apiFetch(`/privacy/consents?${q.toString()}`)
}

export async function withdrawConsent(
  channels: ConsentChannel[],
  email?: string,
  phone?: string,
): Promise<ConsentLookup & { withdrawn: ConsentChannel[] }> {
  if (!isApiConfigured()) {
    const withdrawn: ConsentChannel[] = []
    for (const [channel, id] of [['email', email], ['sms', phone]] as const) {
      const log = id ? (mockLog[`${channel}:${id}`] ??= []) : null
      if (!log || !channels.includes(channel) || log.at(-1)?.action !== 'grant') continue
      log.push({ at: new Date().toISOString(), action: 'withdraw', channel, source: 'admin', by: 'restaurant' })
      withdrawn.push(channel)
    }
    return { ...mockLookup(email, phone), withdrawn }
  }
  return apiFetch('/privacy/consents/withdraw', {
    method: 'POST',
    body: JSON.stringify({ channels, ...(email ? { email } : {}), ...(phone ? { phone } : {}) }),
  })
}

// --- export och radering (GDPR art. 15, 17, 20) ------------------------------

export interface GuestExport {
  email: string | null
  phone: string | null
  exportedAt: string
  consents: ConsentLookup
  subscriber: Record<string, unknown> | null
  welcomeOfferCode: Record<string, unknown> | null
  bookings: Record<string, unknown>[]
  orders: Record<string, unknown>[]
  cateringRequests: Record<string, unknown>[]
}

export interface KeptItem {
  kind: 'booking' | 'order' | 'catering' | 'ticketOrder' | 'ticket' | 'giftCard'
  locationId: string | null
  status: string | null
  date: string | null
  id: string | null
  /** Bara när själva bokningen är över: varför den ändå behölls. */
  reason?: 'fee_open' | 'stripe_unavailable' | 'stripe_refused'
}

/** Pågår fortfarande (bokning, beställning, biljett): avbokas eller avslutas först. Övriga säger själva i listan vad som behövs. */
const ongoing = (k: KeptItem) => !k.reason && k.kind !== 'giftCard'

export interface EraseResult {
  consentWithdrawn: ConsentChannel[]
  marketingRowsDeleted: number
  anonymised: number
  kept: KeptItem[]
  /** Påskrivna avtal vars låsta underskrift (med undertecknarens uppgifter) finns kvar. */
  keptEvidence?: { id?: string; kept?: { lockedUntil?: string }[] }[]
  /** Vad tilläggen raderade och behöll (antal per slag). */
  features?: Record<string, { kept?: Record<string, number> }>
}

/** Det tilläggen behåller, i klartext: [ett, flera]. */
const FEATURE_KEPT: Record<string, [string, string]> = {
  ticketTransactions: ['biljettransaktion', 'biljettransaktioner'],
  giftCards: ['presentkort', 'presentkort'],
  callMinutes: ['samtalspost', 'samtalsposter'],
}

function evidenceText(r: EraseResult): string {
  const signed = r.keptEvidence ?? []
  if (!signed.length) return ''
  const dates = signed.flatMap((e) => (e.kept ?? []).flatMap((k) => (k.lockedUntil ? [k.lockedUntil] : []))).sort()
  const until = dates.at(-1)
  const what = signed.length === 1 ? 'Ett påskrivet avtal sparas låst' : `${signed.length} påskrivna avtal sparas låsta`
  const end = until ? `${dates[0] === until ? '' : 'som längst '}till ${new Date(until).toLocaleDateString('sv-SE', { dateStyle: 'long' })}` : 'tills bokföringstiden är slut'
  return ` ${what} med undertecknarens uppgifter (namn och, med BankID, personnummer) ${end}.`
}

function featureText(r: EraseResult): string {
  const items = Object.values(r.features ?? {}).flatMap((f) =>
    Object.entries(f.kept ?? {}).flatMap(([kind, n]) =>
      n > 0 && FEATURE_KEPT[kind] ? [`${n} ${FEATURE_KEPT[kind][n === 1 ? 0 : 1]}`] : []))
  return items.length ? ` Sparat för bokföringen: ${items.join(', ')}.` : ''
}

function guestQuery(email?: string, phone?: string): URLSearchParams {
  const q = new URLSearchParams()
  if (email) q.set('email', email)
  if (phone) q.set('phone', phone)
  return q
}

/** Allt som finns sparat om gästen hos restaurangen. */
export async function exportGuest(email?: string, phone?: string): Promise<GuestExport> {
  if (!isApiConfigured()) {
    return {
      email: email ?? null, phone: phone ?? null, exportedAt: new Date().toISOString(),
      consents: mockLookup(email, phone), subscriber: null, welcomeOfferCode: null,
      bookings: email === 'anna@example.se'
        ? [{ reservationId: 'r1', date: '2026-09-20', time: '18:00', partySize: 2, customerName: 'Anna Andersson',
             customerEmail: email, status: 'arrived' }]
        : [],
      orders: [], cateringRequests: [],
    }
  }
  return apiFetch(`/privacy/guests?${guestQuery(email, phone).toString()}`)
}

/** Sparar exporten som en JSON-fil hos ägaren (inget lämnar webbläsaren). */
export function downloadJson(data: unknown, filename: string): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

/** Raderar gästens uppgifter: kvitton finns kvar utan kontaktuppgifter, påskrivna avtal låsta som de är. */
export async function eraseGuest(email?: string, phone?: string): Promise<EraseResult> {
  if (!isApiConfigured()) {
    const consentWithdrawn: ConsentChannel[] = []
    for (const [channel, id] of [['email', email], ['sms', phone]] as const) {
      const log = id ? mockLog[`${channel}:${id}`] : undefined
      if (!log?.length) continue
      log.push({ at: new Date().toISOString(), action: 'withdraw', channel, source: 'erasure', by: 'restaurant' })
      consentWithdrawn.push(channel)
    }
    return { consentWithdrawn, marketingRowsDeleted: email ? 1 : 0, anonymised: email === 'anna@example.se' ? 1 : 0, kept: [] }
  }
  return apiFetch('/privacy/guests/erase', {
    method: 'POST',
    body: JSON.stringify({ ...(email ? { email } : {}), ...(phone ? { phone } : {}) }),
  })
}

/** Vad en radering gjorde, i en mening (plus det som behölls). */
export function eraseSummary(r: EraseResult): string {
  const parts = [`${r.anonymised} ${r.anonymised === 1 ? 'post' : 'poster'} anonymiserades`]
  if (r.marketingRowsDeleted) parts.push('gästen togs bort från mottagarlistan')
  if (r.consentWithdrawn.length) parts.push('samtycket till erbjudanden återkallades')
  // Samtyckesloggen rensas av den nattliga gallringen (data-retention), inte direkt.
  const log = r.consentWithdrawn.length
    ? ' Adressen tas bort ur samtyckesloggen vid nästa automatiska gallring; bara en spärr finns kvar.'
    : ''
  const open = r.kept.filter(ongoing).length
  const kept = open
    ? ` ${open} pågående ${open === 1 ? 'post' : 'poster'} finns kvar: avboka eller avsluta och radera igen.`
    : ''
  return `Klart: ${parts.join(', ')}.${log}${evidenceText(r)}${featureText(r)}${kept}`
}
