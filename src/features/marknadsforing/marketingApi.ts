import { errorText as commonError, errorCode, rememberError } from '../../shared/errors'
import { API_BASE_URL, ApiError, apiFetch as realFetch, isApiConfigured } from '../../shared/api'
import type { ApiFetchOptions } from '../../shared/api'
import { mockMarketing } from './marketingMock'
import { getAccessToken } from '../auth/cognito'
import type { FeatureKey } from '../../shared/contracts'

/**
 * Marknadsföring (planfunktionen "marketing", bara ägare) - GET/POST/PUT/DELETE
 * /marketing/*. Backend: application/functions/marketing.
 *
 *  - Statistik: besök på restaurangens webbplats utan cookies, per dag och
 *    kanal, och vad de ledde till (bokningar, beställningar, omsättning).
 *  - Mallar: e-postmallar byggda av block (rubrik, text, bild, knapp, rätt
 *    från menyn, linje, mellanrum).
 *  - Kampanjer: en mall + en målgrupp. Skickas nu eller schemaläggs; det som
 *    skickas låses när ägaren trycker Skicka.
 *  - Mottagare: gäster som kryssat i "erbjudanden" när de bokade.
 */

/** Utan API (VITE_API_BASE_URL osatt) svarar mallar och kampanjer från marketingMock. */
function apiFetch<T>(path: string, options?: ApiFetchOptions): Promise<T> {
  if (!isApiConfigured()) {
    const mocked = mockMarketing(path, options)
    if (mocked) return mocked as Promise<T>
  }
  return realFetch<T>(path, options)
}

// --- statistik ------------------------------------------------------------

export interface StatCounts {
  visits: number
  pageviews: number
  bookings: number
  guests: number
  orders: number
  catering: number
  revenueOre: number
}

export interface Overview {
  from: string
  to: string
  totals: StatCounts
  previous: StatCounts
  channels: (StatCounts & { channel: string })[]
  campaigns: (StatCounts & { campaign: string; channel: string | null })[]
  series: (StatCounts & { date: string })[]
  subscribers: number
  emailsThisMonth: number
  monthlyLimit: number
}

export function getOverview(from: string, to: string, locationId?: string | null): Promise<Overview> {
  const q = new URLSearchParams({ from, to })
  if (locationId) q.set('locationId', locationId)
  return apiFetch<Overview>(`/marketing/overview?${q}`)
}

export const CHANNEL_LABEL: Record<string, string> = {
  direct: 'Direkt',
  google: 'Google',
  bing: 'Bing',
  duckduckgo: 'DuckDuckGo',
  instagram: 'Instagram',
  facebook: 'Facebook',
  tiktok: 'TikTok',
  linkedin: 'LinkedIn',
  x: 'X',
  youtube: 'YouTube',
  tripadvisor: 'Tripadvisor',
  thefork: 'TheFork',
  'apple-maps': 'Apple Kartor',
  email: 'E-post',
  qr: 'QR-kod',
  sms: 'SMS',
  other: 'Övrigt',
}

export function channelLabel(channel: string | null | undefined): string {
  return CHANNEL_LABEL[channel ?? 'direct'] ?? channel ?? 'Direkt'
}

// --- mallar -----------------------------------------------------------------

export type Destination = 'home' | 'book' | 'order' | 'menu' | 'catering' | 'custom'

export type Block =
  | { type: 'heading'; text: string }
  | { type: 'text'; text: string }
  | { type: 'image'; url: string; alt?: string }
  | { type: 'button'; label: string; destination: Destination; url?: string }
  | { type: 'dish'; menuItemId: string; locationId: string }
  | { type: 'divider' }
  | { type: 'spacer'; size: 's' | 'm' | 'l' }

export type BlockType = Block['type']

/** Mejlets egna färger: huvudfärgen (sidhuvud, knappar) och bakgrunden runt
 * mejlet, "#rrggbb". Saknas en används restaurangens färg och ljus bakgrund. */
export interface TemplateTheme {
  color?: string | null
  background?: string | null
}

export interface TemplateInput {
  name: string
  subject: string
  preheader: string
  blocks: Block[]
  theme?: TemplateTheme | null
}

const HEX = /^#[0-9a-fA-F]{6}$/

/** Färdiga huvudfärger. null = restaurangens egen färg. */
export const THEME_COLORS: { label: string; value: string | null }[] = [
  { label: 'Restaurangens färg', value: null },
  { label: 'Espresso', value: '#1a120e' },
  { label: 'Vinröd', value: '#6b1d24' },
  { label: 'Skog', value: '#1f3a2b' },
  { label: 'Hav', value: '#1d3a4f' },
  { label: 'Terrakotta', value: '#b0532c' },
  { label: 'Senap', value: '#c08a2e' },
  { label: 'Sand', value: '#a88462' },
]

/** Färdiga bakgrunder runt mejlet. null = ljus (standard). */
export const THEME_BACKGROUNDS: { label: string; value: string | null }[] = [
  { label: 'Ljus', value: null },
  { label: 'Benvit', value: '#fdfaf6' },
  { label: 'Sand', value: '#efe7dc' },
  { label: 'Grå', value: '#eceef0' },
  { label: 'Mörk', value: '#1a120e' },
]

export interface Template extends TemplateInput {
  templateId: string
  createdAt: string
  updatedAt: string
}

export interface Starter extends TemplateInput {
  key: string
}

export const MAX_BLOCKS = 40

export const BLOCK_LABEL: Record<BlockType, string> = {
  heading: 'Rubrik',
  text: 'Text',
  image: 'Bild',
  button: 'Knapp',
  dish: 'Rätt från menyn',
  divider: 'Linje',
  spacer: 'Mellanrum',
}

export const DESTINATION_LABEL: Record<Destination, string> = {
  home: 'Startsidan',
  book: 'Boka bord',
  order: 'Beställ mat',
  menu: 'Menyn',
  catering: 'Catering',
  custom: 'Egen länk',
}

/** Gästsidor som bara finns med en funktion i planen. */
export const DESTINATION_FEATURE: Partial<Record<Destination, FeatureKey>> = {
  book: 'reservations',
  order: 'ordering',
  catering: 'catering',
}

/** Sidorna en länk eller knapp kan leda till med restaurangens plan (`keep` står kvar ändå, t.ex. det som redan är valt). */
export function destinationsFor(features: Record<string, boolean | undefined> | undefined, keep?: Destination): Destination[] {
  return (Object.keys(DESTINATION_LABEL) as Destination[]).filter((d) => {
    const need = DESTINATION_FEATURE[d]
    return d === keep || !need || Boolean(features?.[need])
  })
}

export function newBlock(type: BlockType, locationId: string | null, features?: Record<string, boolean | undefined>): Block {
  switch (type) {
    case 'heading':
      return { type, text: 'Ny rubrik' }
    case 'text':
      return { type, text: 'Hej {förnamn}!' }
    case 'image':
      return { type, url: '', alt: '' }
    case 'button':
      // Knappen leder dit planen har en sida: bokning, annars beställning, annars menyn.
      if (!features || features.reservations) return { type, label: 'Boka bord', destination: 'book' }
      if (features.ordering) return { type, label: 'Beställ mat', destination: 'order' }
      return { type, label: 'Se menyn', destination: 'menu' }
    case 'dish':
      return { type, menuItemId: '', locationId: locationId ?? '' }
    case 'divider':
      return { type }
    case 'spacer':
      return { type, size: 'm' }
  }
}

const HTTPS = /^https:\/\/[^\s<>"']{3,500}$/

/** Samma regler som servern, så att fel syns innan något sparas. */
export function templateErrors(t: TemplateInput): string[] {
  const errors: string[] = []
  if (!t.name.trim()) errors.push('Mallen behöver ett namn.')
  if (!t.subject.trim()) errors.push('Skriv en ämnesrad.')
  if (t.subject.trim().length > 120) errors.push('Ämnesraden får vara högst 120 tecken.')
  if (t.preheader.trim().length > 140) errors.push('Förhandstexten får vara högst 140 tecken.')
  if (t.theme?.color && !HEX.test(t.theme.color)) errors.push('Huvudfärgen ser fel ut. Välj en färg i färgväljaren.')
  if (t.theme?.background && !HEX.test(t.theme.background)) errors.push('Bakgrundsfärgen ser fel ut. Välj en färg i färgväljaren.')
  if (t.blocks.length === 0) errors.push('Lägg till minst ett block.')
  if (t.blocks.length > MAX_BLOCKS) errors.push(`Mallen får ha högst ${MAX_BLOCKS} block. Ta bort ett block.`)
  t.blocks.forEach((b, i) => {
    const n = `Block ${i + 1} (${BLOCK_LABEL[b.type].toLowerCase()})`
    if ((b.type === 'heading' || b.type === 'text') && !b.text.trim()) errors.push(`${n}: texten är tom. Skriv en text.`)
    if (b.type === 'heading' && b.text.trim().length > 120) errors.push(`${n}: rubriken får vara högst 120 tecken. Korta den.`)
    if (b.type === 'text' && b.text.trim().length > 2000) errors.push(`${n}: texten får vara högst 2000 tecken. Korta den.`)
    if (b.type === 'image' && !HTTPS.test(b.url.trim())) errors.push(`${n}: skriv bildens adress så här: https://exempel.se/bild.jpg.`)
    if (b.type === 'button') {
      if (!b.label.trim()) errors.push(`${n}: knappen behöver en text.`)
      if (b.label.trim().length > 40) errors.push(`${n}: knapptexten får vara högst 40 tecken.`)
      if (b.destination === 'custom' && !HTTPS.test((b.url ?? '').trim())) {
        errors.push(`${n}: skriv länken så här: https://exempel.se.`)
      }
    }
    if (b.type === 'dish' && (!b.menuItemId || !b.locationId)) errors.push(`${n}: välj en rätt.`)
  })
  return errors
}

/** Det servern tar emot: inga tomma valfria fält. */
export function cleanTemplate(t: TemplateInput): TemplateInput {
  return {
    name: t.name.trim(),
    subject: t.subject.trim(),
    preheader: t.preheader.trim(),
    theme: t.theme?.color || t.theme?.background ? { color: t.theme.color || null, background: t.theme.background || null } : null,
    blocks: t.blocks.map((b) => {
      if (b.type === 'button' && b.destination !== 'custom') return { type: b.type, label: b.label.trim(), destination: b.destination }
      if (b.type === 'button') return { ...b, label: b.label.trim(), url: (b.url ?? '').trim() }
      if (b.type === 'image') return { type: b.type, url: b.url.trim(), alt: (b.alt ?? '').trim() }
      if (b.type === 'heading' || b.type === 'text') return { ...b, text: b.text.trim() }
      return b
    }),
  }
}

export async function listStarters(): Promise<Starter[]> {
  return (await apiFetch<{ starters: Starter[] }>('/marketing/starters')).starters
}

export async function listTemplates(): Promise<Template[]> {
  return (await apiFetch<{ templates: Template[] }>('/marketing/templates')).templates
}

export function createTemplate(t: TemplateInput): Promise<Template> {
  return apiFetch<Template>('/marketing/templates', { method: 'POST', body: JSON.stringify(cleanTemplate(t)) })
}

export function updateTemplate(id: string, t: TemplateInput): Promise<Template> {
  return apiFetch<Template>(`/marketing/templates/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(cleanTemplate(t)),
  })
}

export function deleteTemplate(id: string): Promise<void> {
  return apiFetch<void>(`/marketing/templates/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

/** `discount`: visar rutan med gästens rabattkod (en exempelkod). En äldre backend kan inte det: då visas mejlet utan. */
export async function previewTemplate(t: TemplateInput, discount?: CampaignDiscount | null): Promise<{ subject: string; html: string }> {
  const ask = (extra: object) =>
    apiFetch<{ subject: string; html: string }>('/marketing/preview', {
      method: 'POST',
      body: JSON.stringify({ template: cleanTemplate(t), ...extra }),
    })
  if (!discount) return ask({})
  return ask({ discount }).catch((err) => {
    if (err instanceof ApiError && err.status === 400) return ask({})
    throw err
  })
}

// --- målgrupper och kampanjer ----------------------------------------------

export type AudienceType = 'all' | 'recent' | 'lapsed'

export interface Audience {
  type: AudienceType
  days?: number
  locationId?: string
}

/** En låst lista från en målgrupp i Kunder (guestCrm). */
export interface SegmentAudience {
  type: 'segment'
  exportId: string
}

export type CampaignAudience = Audience | SegmentAudience

export const AUDIENCE_LABEL: Record<AudienceType, string> = {
  all: 'Alla som prenumererar',
  recent: 'Har besökt oss nyligen',
  lapsed: 'Har inte besökt oss på länge',
}

export function audienceText(a: CampaignAudience | null | undefined): string {
  if (!a) return AUDIENCE_LABEL.all
  if (a.type === 'segment') return 'Målgrupp'
  if (a.type === 'recent') return `Besökt oss senaste ${a.days} dagarna`
  if (a.type === 'lapsed') return `Inte besökt oss på ${a.days} dagar`
  return AUDIENCE_LABEL.all
}

export async function audienceSize(a: CampaignAudience): Promise<number> {
  const q = new URLSearchParams({ type: a.type })
  if (a.type === 'segment') {
    q.set('exportId', a.exportId)
    return (await apiFetch<{ count: number }>(`/marketing/audience?${q}`)).count
  }
  if (a.days) q.set('days', String(a.days))
  if (a.locationId) q.set('locationId', a.locationId)
  return (await apiFetch<{ count: number }>(`/marketing/audience?${q}`)).count
}

export type CampaignStatus =
  | 'draft'
  | 'scheduled'
  | 'sending'
  | 'paused_limit'
  | 'paused'
  | 'sent'
  | 'cancelled'

export const CAMPAIGN_STATUS_LABEL: Record<CampaignStatus, string> = {
  draft: 'Utkast',
  scheduled: 'Schemalagd',
  sending: 'Skickas',
  paused_limit: 'Månadsgränsen nådd',
  paused: 'Stoppad',
  sent: 'Skickad',
  cancelled: 'Avbruten',
}

export const CAMPAIGN_STATUS_CLASS: Record<CampaignStatus, string> = {
  draft: 'invited',
  scheduled: 'waiting',
  sending: 'arrived',
  paused_limit: 'cancelled',
  paused: 'cancelled',
  sent: 'reserved',
  cancelled: 'cancelled',
}

export interface CampaignStats {
  targeted: number
  sent: number
  failed: number
  delivered: number
  bounced: number
  complained: number
  clicked: number
  unsubscribed: number
  bookings: number
  guests: number
  orders: number
  revenueOre: number
  /** Rabattkoder: skickade, inlösta, och vad de inlösta ordrarna omsatte och gav i rabatt. */
  codes: number
  codesRedeemed: number
  codeRevenueOre: number
  codeDiscountOre: number
}

/** En personlig, engångs rabattkod till varje mottagare (samma gränser som välkomsterbjudandet). */
export interface CampaignDiscount {
  percent: number
  minOrderOre: number
  validDays: number
}

export const DISCOUNT_PERCENTS = [5, 10, 15, 20, 25, 30, 40, 50]
export const DISCOUNT_VALID_DAYS = [7, 14, 30, 60, 90]
export const DEFAULT_DISCOUNT: CampaignDiscount = { percent: 10, minOrderOre: 0, validDays: 30 }

export function discountErrors(d: CampaignDiscount, texts: string[]): string[] {
  const out: string[] = []
  if (!Number.isInteger(d.minOrderOre) || d.minOrderOre < 0 || d.minOrderOre > 500000) {
    out.push('Minsta beställning ska vara 0 till 5 000 kr. Skriv till exempel 200.')
  }
  // Fel procentsiffra i mejlet vore vilseledande reklam (servern vägrar också).
  for (const text of texts) {
    for (const m of text.matchAll(/(\d{1,3})\s?%/g)) {
      if (Number(m[1]) !== d.percent) out.push(`Mejlet säger ${m[1]} % men rabattkoden ger ${d.percent} %. Ändra texten eller rabatten.`)
    }
  }
  return out
}

/** Texterna en gäst läser i en mall: ämnesrad, förhandstext, rubriker, texter, knappar och bildtexter. */
export function templateTexts(subject: string, t: Pick<TemplateInput, 'subject' | 'blocks'> & { preheader?: string } | undefined): string[] {
  const blocks = (t?.blocks ?? []).flatMap((b) =>
    b.type === 'heading' || b.type === 'text' ? [b.text] : b.type === 'button' ? [b.label] : b.type === 'image' && b.alt ? [b.alt] : [])
  return [subject.trim() || (t?.subject ?? ''), ...(t?.preheader ? [t.preheader] : []), ...blocks]
}

export interface CampaignInput {
  name: string
  templateId: string
  subject?: string | null
  /** Ett exporterat gästsegment (guestCrm) går också att välja som målgrupp. */
  audience: CampaignAudience
  /** Utan rabattkod: null eller utelämnad. */
  discount?: CampaignDiscount | null
}

export interface Campaign {
  campaignId: string
  name: string
  templateId: string
  subject: string | null
  audience: CampaignAudience
  discount?: CampaignDiscount | null
  status: CampaignStatus
  /** Varför utskicket stannade (status 'paused'). */
  pausedReason?: string | null
  scheduledAt: string | null
  startedAt: string | null
  sentAt: string | null
  finishedAt: string | null
  createdAt: string
  updatedAt: string
  stats: Partial<CampaignStats> | null
}

export async function listCampaigns(): Promise<Campaign[]> {
  return (await apiFetch<{ campaigns: Campaign[] }>('/marketing/campaigns')).campaigns
}

function campaignBody(c: CampaignInput): string {
  const subject = c.subject?.trim()
  return JSON.stringify({
    name: c.name.trim(),
    templateId: c.templateId,
    audience: c.audience,
    ...(subject ? { subject } : {}),
    ...(c.discount ? { discount: c.discount } : {}),
  })
}

export function createCampaign(c: CampaignInput): Promise<Campaign> {
  return apiFetch<Campaign>('/marketing/campaigns', { method: 'POST', body: campaignBody(c) })
}

export function updateCampaign(id: string, c: CampaignInput): Promise<Campaign> {
  return apiFetch<Campaign>(`/marketing/campaigns/${encodeURIComponent(id)}`, { method: 'PUT', body: campaignBody(c) })
}

export function deleteCampaign(id: string): Promise<void> {
  return apiFetch<void>(`/marketing/campaigns/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export function sendTest(id: string): Promise<{ sentTo: string }> {
  return apiFetch(`/marketing/campaigns/${encodeURIComponent(id)}/test`, { method: 'POST' })
}

export function sendCampaign(id: string, scheduledAt?: string | null): Promise<Campaign & { audienceSize: number }> {
  return apiFetch(`/marketing/campaigns/${encodeURIComponent(id)}/send`, {
    method: 'POST',
    body: JSON.stringify(scheduledAt ? { scheduledAt } : {}),
  })
}

/** Vad ägaren gör åt ett utskick som stannade (status 'paused'). */
export function pausedText(reason: string | null | undefined): string {
  if (reason === 'segment_unavailable') return 'Segmentet har gått ut. Skapa en ny kampanj med ett nytt segment.'
  if (reason === 'tenant_inactive') return 'Abonnemanget eller kontot var inte aktivt. Skapa en ny kampanj när det är aktivt igen.'
  return 'Utskicket skickades inte klart. Skapa en ny kampanj.'
}

/** Fortsätter en kampanj som stannade vid månadsgränsen (ingen får den två gånger). */
export function resumeCampaign(id: string): Promise<{ status: 'scheduled'; scheduledAt: string }> {
  return apiFetch(`/marketing/campaigns/${encodeURIComponent(id)}/resume`, { method: 'POST' })
}

export function cancelCampaign(id: string): Promise<{ status: 'cancelled' }> {
  return apiFetch(`/marketing/campaigns/${encodeURIComponent(id)}/cancel`, { method: 'POST' })
}

// --- mottagare --------------------------------------------------------------

export type SubscriberStatus = 'subscribed' | 'pending' | 'unsubscribed' | 'bounced' | 'complained'
/** Listans filter: "suppressed" = studsar + markerade som skräppost. */
export type SubscriberFilter = SubscriberStatus | 'suppressed' | ''

export const SUBSCRIBER_STATUS_LABEL: Record<SubscriberStatus, string> = {
  subscribed: 'Prenumererar',
  pending: 'Väntar på bekräftelse',
  unsubscribed: 'Avregistrerad',
  bounced: 'Studsar',
  complained: 'Markerade som skräppost',
}

export const SUBSCRIBER_STATUS_CLASS: Record<SubscriberStatus, string> = {
  subscribed: 'reserved',
  pending: 'waiting',
  unsubscribed: 'invited',
  bounced: 'cancelled',
  complained: 'cancelled',
}

export interface Subscriber {
  subscriberId: string
  /** null när en spärrad adress har raderats (bara spärren finns kvar). */
  email: string | null
  name: string | null
  status: SubscriberStatus
  consentAt: string | null
  consentSource: string | null
  lastVisit: string | null
  locations: string[]
  unsubscribedAt: string | null
  suppressedAt?: string | null
}

export function listSubscribers(
  status?: SubscriberFilter,
  cursor?: string | null,
): Promise<{ subscribers: Subscriber[]; cursor: string | null }> {
  const q = new URLSearchParams()
  if (status) q.set('status', status)
  if (cursor) q.set('cursor', cursor)
  const qs = q.toString()
  return apiFetch(`/marketing/subscribers${qs ? `?${qs}` : ''}`)
}

/** En mottagare med exakt den adressen (oavsett versaler), eller ingen. */
export function findSubscriber(email: string): Promise<{ subscribers: Subscriber[]; cursor: null }> {
  return apiFetch(`/marketing/subscribers?${new URLSearchParams({ email }).toString()}`)
}

// Avregistrera och radera går via gästintegriteten (installningar/privacyApi):
// samtyckesloggen får en rad för varje återkallelse.

/** Hämtar mottagarlistan som CSV (med inloggningen) och sparar den som fil. */
export async function exportSubscribers(): Promise<void> {
  if (!API_BASE_URL) throw new Error('Den här versionen av appen är inte kopplad till Booqy. Rapportera det till Booqy.')
  const token = await getAccessToken()
  const res = await fetch(`${API_BASE_URL}/marketing/subscribers/export`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
  if (!res.ok) throw new ApiError(res.status, res.statusText)
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'mottagare.csv'
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

// --- länkar -----------------------------------------------------------------

export const LINK_SOURCES: { value: string; label: string; medium: string }[] = [
  { value: 'instagram', label: 'Instagram', medium: 'social' },
  { value: 'facebook', label: 'Facebook', medium: 'social' },
  { value: 'tiktok', label: 'TikTok', medium: 'social' },
  { value: 'qr', label: 'QR-kod (affisch, meny, flyer)', medium: 'qr' },
  { value: 'sms', label: 'SMS', medium: 'sms' },
  { value: 'newsletter', label: 'Eget nyhetsbrev', medium: 'email' },
  { value: 'google', label: 'Google-profil', medium: 'organic' },
]

/** utm-taggarna API:t räknar: små bokstäver, siffror, - och _. */
export function campaignSlug(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
}

const PATHS: Record<Exclude<Destination, 'custom'>, string> = {
  home: '/',
  book: '/boka-bord',
  order: '/bestall',
  menu: '/meny',
  catering: '/catering',
}

/** En spårbar länk till restaurangens webbplats, eller null om något saknas. */
export function trackedLink(
  siteUrl: string,
  page: Exclude<Destination, 'custom'>,
  source: string,
  campaign: string,
): string | null {
  let base: URL
  try {
    base = new URL(siteUrl.trim())
  } catch {
    return null
  }
  if (base.protocol !== 'https:') return null
  const src = LINK_SOURCES.find((s) => s.value === source)
  const slug = campaignSlug(campaign)
  if (!src || !slug) return null
  const url = new URL(PATHS[page], base.origin)
  // Förhandsvisningsadresser behåller ?restaurang=<slug>.
  base.searchParams.forEach((v, k) => url.searchParams.set(k, v))
  url.searchParams.set('utm_source', src.value)
  url.searchParams.set('utm_medium', src.medium)
  url.searchParams.set('utm_campaign', slug)
  return url.toString()
}

// --- format -----------------------------------------------------------------

export function kronorFromOre(ore: number): string {
  return `${Math.round(ore / 100).toLocaleString('sv-SE')} kr`
}

export function percent(part: number, whole: number): string {
  if (!whole) return '-'
  return `${Math.round((part / whole) * 1000) / 10} %`.replace('.', ',')
}

export function isoDay(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '-'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '-'
  return new Intl.DateTimeFormat('sv-SE', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Stockholm',
  }).format(d)
}

export const ERROR_TEXT: Record<string, string> = {
  discount_claim_mismatch: 'Mejlet nämner en annan procentsats än rabattkoden. Ändra mallen eller rabatten.',
  campaign_not_draft: 'Kampanjen är redan skickad eller planerad, så den kan inte ändras.',
  campaign_not_cancellable: 'Kampanjen har redan börjat skickas, så den kan inte avbrytas.',
  campaign_not_paused: 'Kampanjen är inte pausad, så den behöver inte startas igen.',
  'monthly limit reached': 'Månadens gräns för utskick är nådd. Fortsätt nästa månad.',
  'no subscribers in this audience': 'Ingen i målgruppen vill ha utskick än. Välj en annan målgrupp.',
  'the restaurant has no legal name and address for the footer':
    'Företagsnamn och adress saknas. Enligt lag ska de stå i varje utskick. Be Booqy fylla i dem.',
  'the restaurant has no website address yet for the buttons':
    'Restaurangen har ingen webbadress än, så knapparna kan inte leda någonstans. Be Booqy koppla er webbadress.',
  "your account has no email address to send a test to": 'Ditt konto saknar e-postadress, så testmejlet kan inte skickas.',
  "the campaign's template no longer exists": 'Mallen som kampanjen använder finns inte längre. Välj en annan mall.',
}

export function errorText(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    const own = ERROR_TEXT[err.message]
      ?? (err.status === 403 ? 'Marknadsföring ingår inte i abonnemanget, eller så är du inte ägare. Be ägaren kolla abonnemanget.' : undefined)
    if (own) {
      // Felrutan ska veta vem som gör något: Booqy fyller i det som bara Booqy kan.
      const booqy = /Be Booqy/.test(own)
      rememberError({
        text: own,
        actor: booqy ? 'booqy' : 'user',
        ...(err.status === 403 ? { link: { to: '/installningar#abonnemang', label: 'Se abonnemanget' } } : {}),
        code: errorCode(err) ?? 'unknown',
        status: err.status,
        ...(err.requestId ? { requestId: err.requestId } : {}),
      })
      return own
    }
  }
  return commonError(err, fallback, {}, MARKETING_FIELDS)
}

const MARKETING_FIELDS: Record<string, string> = {
  name: 'namnet', subject: 'ämnesraden', body: 'texten', templateId: 'mallen', audience: 'målgruppen',
  sendAt: 'tiden för utskicket', percent: 'rabatten', minOrderOre: 'minsta beställningen', discount: 'rabattkoden', validDays: 'giltighetstiden', email: 'e-postadressen',
  heading: 'rubriken', buttonText: 'knapptexten', buttonUrl: 'knappens länk', imageUrl: 'bilden',
}

// --- välkomsterbjudande ---------------------------------------------------

export interface OfferSettings {
  enabled: boolean
  percent: number
  minOrderOre: number
  validDays: number
  headline: string
  text: string
  buttonLabel: string
  imageMenuItemId: string | null
  imageLocationId: string | null
  delaySeconds: number
  scrollPercent: number
  pages: 'all' | 'menu'
  frequency: 'visit' | 'page'
  showOnMobile: boolean
  activeFrom: string | null
  activeTo: string | null
}

export interface OfferView extends OfferSettings {
  imageUrl: string | null
  dishName: string | null
  updatedAt: string | null
  stats: { views: number; signups: number; redeemed: number; revenueOre: number; discountOre: number }
}

export function withPercent(text: string, percent: number): string {
  return text.split('{procent}').join(String(percent))
}

export function getOfferSettings(): Promise<OfferView> {
  return apiFetch<OfferView>('/marketing/offer')
}

export function saveOfferSettings(s: OfferSettings): Promise<OfferView> {
  return apiFetch<OfferView>('/marketing/offer', {
    method: 'PUT',
    body: JSON.stringify({
      ...s,
      headline: s.headline.trim(),
      text: s.text.trim(),
      buttonLabel: s.buttonLabel.trim(),
      activeFrom: s.activeFrom || null,
      activeTo: s.activeTo || null,
    }),
  })
}

/** Dagens datum i Sverige, "ÅÅÅÅ-MM-DD": samma dag som webbplatsen jämför med. */
export function stockholmDay(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format(now)
}

export type OfferState = 'off' | 'upcoming' | 'live' | 'ended'

/** Om erbjudandet syns för gäster idag (samma regel som is_live i API:t). */
export function offerState(
  s: Pick<OfferSettings, 'enabled' | 'activeFrom' | 'activeTo'>,
  today: string = stockholmDay(),
): OfferState {
  if (!s.enabled) return 'off'
  if (s.activeTo && today > s.activeTo) return 'ended'
  if (s.activeFrom && today < s.activeFrom) return 'upcoming'
  return 'live'
}

export function offerErrors(s: OfferSettings): string[] {
  const out: string[] = []
  if (!s.headline.trim()) out.push('Skriv en rubrik.')
  if (s.headline.trim().length > 60) out.push('Rubriken får vara högst 60 tecken.')
  if (!s.text.trim()) out.push('Skriv en text.')
  if (s.text.trim().length > 180) out.push('Texten får vara högst 180 tecken.')
  if (!s.buttonLabel.trim()) out.push('Skriv en text på knappen.')
  if (s.buttonLabel.trim().length > 30) out.push('Knapptexten får vara högst 30 tecken.')
  if (!Number.isInteger(s.minOrderOre) || s.minOrderOre < 0 || s.minOrderOre > 500000) {
    out.push('Minsta belopp ska vara 0 till 5 000 kr. Skriv till exempel 200.')
  }
  if (s.activeFrom && s.activeTo && s.activeFrom > s.activeTo) out.push('Slutdatumet är före startdatumet. Välj ett slutdatum efter starten.')
  // Felaktig procentsiffra i texten vore vilseledande reklam.
  for (const text of [s.headline, s.text, s.buttonLabel]) {
    for (const m of text.matchAll(/(\d{1,3})\s?%/g)) {
      if (Number(m[1]) !== s.percent) {
        out.push(`Texten säger ${m[1]} % men rabatten är ${s.percent} %. Skriv {procent} så stämmer siffran alltid.`)
      }
    }
  }
  return out
}
