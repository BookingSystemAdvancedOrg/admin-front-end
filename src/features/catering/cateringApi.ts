import { BOOQY_FAULT, NOT_YOUR_FAULT, errorText as commonError } from '../../shared/errors'
import { ApiError, NetworkError, apiFetch, isApiConfigured } from '../../shared/api'
import { withBusy } from '../../shared/motion/busy'
import { formatDayTime, formatWeekday } from '../../shared/dates'
import type { PaidWith, RefundFailure } from '../../shared/paidWith'
import type { ImageFocus } from '../meny/imageFocus'
import { isSupportNow, without } from '../../shared/support'

/**
 * Catering (backend: catering-settings, catering-discount-tiers,
 * catering-requests, catering-offer - infrastructure docs/CATERING-FLOW.md).
 *
 * Flödet: gästen skickar en förfrågan från kalkylen på webbplatsen ->
 * ägaren får sms + mejl med länk hit -> ägaren justerar och skickar en
 * offert (eller tackar nej) -> kunden signerar först (BankID) eller ber om
 * ändringar -> restaurangen signerar sedan, då är avtalet bindande ->
 * privatperson betalar online, företag får en Stripe-faktura -> levererad
 * -> klar när den är både levererad och betald.
 *
 * Två signeringsordningar: signOrder 'customer_first' (kunden först, nya
 * versioner när servern slagit på det) och utan signOrder den gamla
 * (restaurangen signerar och skickar, sedan kunden). En version behåller
 * alltid sin ordning, så offerter som redan är ute blir klara som förut.
 *
 * Tre datum som aldrig får blandas ihop: Leverans (dag och tid kunden vill
 * ha maten), Sista dag att signera (validUntil, kundens sista dag) och
 * Fakturan ska vara betald senast (invoiceDueDate, bara företag).
 *
 * Belopp från API:t är i öre; det ägaren skriver in (offertrader,
 * leveransavgift) skickas i kronor.
 *
 * Retur av utrustning: gästen väljer rengjord (gratis) eller ej rengjord.
 * Rengöringsavgiften är antal bleck x platsens pris per bleck (99 kr som
 * förval). Varje offertversion har en egen kopia av valet, antalet och
 * priset, så en signerad offert ändras aldrig när priset gör det. Äldre
 * offerter utan bleck har en fast avgift och visas som förut.
 */

export type EquipmentReturn = 'cleaned' | 'not_cleaned'

export const EQUIPMENT_RETURN_LABEL: Record<EquipmentReturn, string> = {
  cleaned: 'Rengjord utrustning',
  not_cleaned: 'Ej rengjord utrustning',
}

export interface CateringSettings {
  enabled: boolean
  minPortions: number
  maxPortions: number
  advanceDays: number
  maxPortionsPerDay: number | null
  pickup: boolean
  delivery: boolean
  deliveryArea: string
  maxDistanceKm: number
  priceWithinLimit: number
  priceBeyondLimit: number
  allowOutsideArea: boolean
  /** Kronor inkl. moms per bleck när gästen lämnar tillbaka utrustningen ej rengjord. */
  cleaningFeePerTray: number
  /** Äldre fast avgift (kr): sparas kvar men används inte i nya offerter. */
  cleaningFee?: number
  offerValidDays: number
  paymentTermsDays: number
  requestExpiryHours: number
  terms: string
  notifyEmail: string | null
  notifyPhone: string | null
  /** Minsta antal gäster för en förfrågan. */
  minGuests: number
  /** Framförhållning per antal gäster; tom lista = advanceDays för alla. */
  leadTimeRules: LeadTimeRule[]
  /** Leveranspris (kr) per avståndsintervall, stigande upToKm. */
  deliveryBands: DeliveryBand[]
  /** Alltid sista intervallets upToKm. */
  maxDeliveryKm: number | null
  /** Ny offert räknas med servering (12 % moms) i stället för bara mat. */
  defaultServiceIncluded: boolean
  /** Påminnelse till restaurangen om obesvarad förfrågan (0 = av). */
  ownerReminderHours: number
  /** Påminnelse till kunden om osignerad offert, dagar före sista dag (0 = av). */
  signReminderDaysBefore: number
  dayBeforeReminder: boolean
  /** Varifrån leveranser utgår (vägavstånd); tom = restaurangens adress. */
  originAddress: string
}

export interface LeadTimeRule {
  fromGuests: number
  /** null = och uppåt. */
  toGuests: number | null
  days: number
}

export interface DeliveryBand {
  upToKm: number
  /** Kronor inkl. moms. */
  price: number
}

export const DEFAULT_SETTINGS: CateringSettings = {
  enabled: false,
  minPortions: 10,
  maxPortions: 300,
  advanceDays: 5,
  maxPortionsPerDay: null,
  pickup: true,
  delivery: true,
  deliveryArea: '',
  maxDistanceKm: 25,
  priceWithinLimit: 395,
  priceBeyondLimit: 795,
  allowOutsideArea: false,
  cleaningFeePerTray: 99,
  offerValidDays: 7,
  paymentTermsDays: 30,
  requestExpiryHours: 72,
  terms: '',
  notifyEmail: null,
  notifyPhone: null,
  minGuests: 15,
  leadTimeRules: [],
  deliveryBands: [],
  maxDeliveryKm: null,
  defaultServiceIncluded: true,
  ownerReminderHours: 24,
  signReminderDaysBefore: 2,
  dayBeforeReminder: true,
  originAddress: '',
}

/** Sparade inställningar utan intervall (äldre platser): samma översättning som servern gör. */
export function withBands(s: CateringSettings): CateringSettings {
  if (s.deliveryBands.length) return s
  const bands: DeliveryBand[] = [{ upToKm: Math.max(1, s.maxDistanceKm), price: s.priceWithinLimit }]
  if (s.allowOutsideArea && bands[0].upToKm < 1000) bands.push({ upToKm: 1000, price: s.priceBeyondLimit })
  return { ...s, deliveryBands: bands, maxDeliveryKm: bands[bands.length - 1].upToKm }
}

export interface Tier {
  tierId: string
  name: string
  fromPortions: number
  toPortions: number | null
  discountPercent: number
  active: boolean
}

export type TierInput = Omit<Tier, 'tierId'>

export type CateringStatus =
  | 'requested'
  | 'offer_sent'
  | 'customer_signed'
  | 'change_requested'
  | 'signed'
  | 'confirmed'
  | 'delivered'
  | 'closed'
  | 'declined'
  | 'rejected'
  | 'expired'
  | 'cancelled'

export const STATUS_LABEL: Record<CateringStatus, string> = {
  requested: 'Ny förfrågan',
  offer_sent: 'Offert skickad',
  customer_signed: 'Kunden har signerat, signera nu',
  change_requested: 'Ändring önskas',
  signed: 'Signerad',
  confirmed: 'Bekräftad',
  delivered: 'Levererad',
  closed: 'Klar',
  declined: 'Nekad',
  rejected: 'Avböjd av kunden',
  expired: 'Utgången',
  cancelled: 'Avbokad',
}

/** Väntar på restaurangen (kunden har signerat: nu signerar ni). */
export const NEEDS_OWNER: CateringStatus[] = ['requested', 'change_requested', 'customer_signed']

export type SignOrder = 'customer_first'

const DAY_MS = 86_400_000

/** Nästa datum att passa: vem som ska göra vad och till när. `soon`: under ett dygn kvar. */
export function deadline(r: RequestSummary, now = Date.now()): { label: string; when: string; at: number; soon: boolean } | null {
  const [label, value, day] =
    r.status === 'requested' || r.status === 'change_requested' ? ['Svara senast', r.expiresAt, false]
      : r.status === 'customer_signed' ? ['Signera senast', r.countersignBy, true]
        : r.status === 'offer_sent' && (customerFirst(r) || r.sentToCustomerAt) ? ['Kunden signerar senast', r.validUntil, true]
          : ['', undefined, false]
  if (!value) return null
  // Ett datum utan tid gäller hela dagen.
  const at = new Date(day ? `${value}T23:59:59` : value).getTime()
  if (Number.isNaN(at)) return null
  return { label: String(label), when: day ? formatWeekday(value) : formatDayTime(value), at, soon: at - now < DAY_MS }
}

/** Kunden signerar först (signOrder customer_first); utan = den gamla ordningen. */
export function customerFirst(r: { signOrder?: SignOrder | string }): boolean {
  return r.signOrder === 'customer_first'
}

/** Statusens etikett; en ny förfrågan som ägaren börjat på är "Under granskning". */
export function statusLabel(r: {
  status: CateringStatus; reviewedAt?: string; restaurantSignedAt?: string; sentToCustomerAt?: string; signOrder?: string
}): string {
  if (r.status === 'requested' && r.reviewedAt) return 'Under granskning'
  if (r.status === 'offer_sent' && customerFirst(r)) return 'Väntar på kundens signatur'
  if (r.status === 'offer_sent' && !r.restaurantSignedAt) return 'Väntar på er signatur'
  if (r.status === 'offer_sent' && !r.sentToCustomerAt) return 'Redo att skicka'
  return STATUS_LABEL[r.status]
}

/**
 * Offertens steg, alltid i den här ordningen. Kunden först (customer_first):
 * 1 skicka offerten (låses som en version och går till kunden), 2 kunden
 * signerar, 3 ni signerar med BankID, 4 klart (bindande). Den gamla ordningen
 * (offerter som redan är ute): 1 granska, 2 ni signerar, 3 skicka till
 * kunden, 4 kunden har den. Varje ny version börjar om.
 */
export type OfferStep = 1 | 2 | 3 | 4

export function offerStep(r: Pick<CateringRequest, 'status' | 'currentOfferVersion' | 'signing' | 'sentToCustomerAt' | 'signOrder'>): OfferStep {
  if (customerFirst(r)) {
    if (!r.currentOfferVersion) return 1
    if (r.status === 'offer_sent') return 2
    if (r.status === 'customer_signed') return 3
    return ['signed', 'confirmed', 'delivered', 'closed'].includes(r.status) ? 4 : 1
  }
  const current = r.status === 'offer_sent' && Boolean(r.currentOfferVersion) && r.signing?.offerVersion === r.currentOfferVersion
  if (!current) return 1
  if (!r.signing?.restaurant) return 2
  return r.sentToCustomerAt ? 4 : 3
}

/** Vem som har signerat den aktuella offertversionen. */
export interface SignerState {
  name?: string
  /** BankID: personnumret med de fyra sista dolda (bara personalens vy). */
  personalNumberMasked?: string
  role?: string
  method?: string
  signedAt?: string
}

export interface Line {
  menuItemId?: string
  dishId?: string
  packageId?: string
  kind?: 'package' | 'dish' | 'menu'
  vatRate?: number
  name: string
  /** Öre. */
  unitPrice: number
  quantity: number
  /** Kundens andel i procent ("Fördela mängden"), bara i förfrågan. */
  percent?: number
}

export interface Totals {
  subtotal: number
  discountPercent: number
  discount: number
  deliveryFee: number
  /** Saknas på offerter skickade innan valet fanns. */
  cleaningFee?: number
  total: number
  vat: number
  vatRate: number
  vatBreakdown?: { rate: number; gross: number; net: number; vat: number }[]
}

export interface Offer {
  version: number
  lines: Line[]
  totals: Totals
  equipmentReturn?: EquipmentReturn
  validUntil: string
  message?: string
  documentHash?: string
  createdAt?: string
  portions?: number
  serviceIncluded?: boolean
  /** Antal bleck och pris per bleck (öre) när versionen låstes; saknas på äldre (fast avgift). */
  cleaningTrays?: number
  cleaningFeePerTray?: number
  /** Fakturan ska vara betald senast (bara företag). */
  invoiceDueDate?: string
  /** Leverans när versionen låstes. */
  deliveryDate?: string
  deliveryTime?: string
  signOrder?: SignOrder
}

export interface RequestSummary {
  requestId: string
  status: CateringStatus
  customerType: 'private' | 'company'
  customerName: string
  companyName?: string
  deliveryDate: string
  deliveryTime: string
  fulfilment: 'pickup' | 'delivery'
  createdAt: string
  portions?: number
  total?: number
  paid?: boolean
  /** Återbetalt hittills (öre). */
  refundedAmount?: number
  invoiceStatus?: string
  /** Saknas på förfrågningar från innan valet fanns (= rengjord). */
  equipmentReturn?: EquipmentReturn
  guests?: number
  /** Ägaren har börjat på offerten ("Under granskning"). */
  reviewedAt?: string
  /** Restaurangen har signerat den aktuella versionen. */
  restaurantSignedAt?: string
  /** Den signerade versionen är skickad till kunden; först då får kunden den. */
  sentToCustomerAt?: string
  /** Senast ändrad (för change_requested: när kunden bad om ändringen). */
  updatedAt?: string
  /** Offertversionen som kunden har (en ändringsönskan gäller den). */
  currentOfferVersion?: number
  /** Kunden signerar först; saknas = den gamla ordningen. */
  signOrder?: SignOrder
  /** Kunden har signerat (customer_signed); nu signerar restaurangen. */
  customerSignedAt?: string
  /** Sista dag restaurangen kan signera efter kunden. */
  countersignBy?: string
  /** Fakturan ska vara betald senast (företag). */
  invoiceDueDate?: string
  /** Sista dag kunden kan signera. */
  validUntil?: string
  /** En obesvarad förfrågan: svara senast. */
  expiresAt?: string
}

export interface CateringRequest extends RequestSummary {
  locationId: string
  version: number
  customerEmail: string
  customerPhone: string
  /** Hur kunden fick offerten: e-post alltid, SMS bara till ett mobilnummer (servern). */
  guestChannels?: ('email' | 'sms')[]
  orgNumber?: string
  invoiceReference?: string
  deliveryAddress?: { street: string; postalCode: string; city: string }
  deliveryZone?: 'within' | 'beyond'
  notes?: string
  /** Företag: den som signerar, enligt kunden. */
  signatory?: { name: string; role: string; authorityConfirmed: boolean }
  serviceIncluded?: boolean
  request: { lines: Line[]; portions: number; tierName?: string | null; equipmentReturn?: EquipmentReturn;
    distanceKm?: number | null; deliveryFeeManual?: boolean; guests?: number; split?: boolean;
    cleaningTrays?: number; cleaningFeePerTray?: number } & Totals
  /** Kunden fördelade mängden i procent ("Fördela mängden"). */
  split?: boolean
  /** Serverns uppskattning av antal bleck för raderna. */
  cleaningTraysEstimate?: number
  /** Privatperson: betala online senast (när båda har signerat). */
  payBy?: string
  /** Ordningen som nästa version får (servern); saknas = samma som nu, annars den gamla. */
  nextSignOrder?: SignOrder | 'restaurant_first'
  draft?: Omit<Offer, 'version'>
  offer?: Offer
  offers: Offer[]
  changeMessage?: string
  declineReason?: string
  rejectReason?: string
  cancelReason?: string
  refundNote?: string
  /** En rad per återbetalning; manual = bankgiro, betalas tillbaka för hand. */
  refunds?: { amount: number; at?: string; reason?: string; manual?: boolean; external?: boolean }[]
  /** Vad ägaren fortfarande kan återbetala (öre). */
  refundable?: number
  /** Hur kunden betalade online (kort, Apple Pay, Swish, Klarna ...). */
  paidWith?: PaidWith
  /** Återbetalningar som inte kom fram (Swish): restaurangen betalar tillbaka själv. */
  refundFailed?: RefundFailure[]
  signature?: { name: string; personalNumberMasked?: string; signedAt: string; documentHash?: string; method?: string;
    role?: string; pdfSha256?: string }
  signing?: { offerVersion: number; pdfSha256?: string; restaurant?: SignerState; customer?: SignerState }
  /** Restaurangens BankID-order (under 3 minuter gammal) är fortfarande öppen: fråga status en gång. */
  signingOpen?: boolean
  signedPdfKey?: string
  stripeInvoiceId?: string
  invoiceNumber?: string
  invoiceUrl?: string
  capacityHeld?: number
  capacityLeft: number | null
  settings?: Partial<CateringSettings>
  history: { action: string; by: string; at: string; [k: string]: unknown }[]
}

/** Det ägaren skickar som offert - priser i kronor. */
export interface OfferInput {
  lines: { menuItemId?: string; dishId?: string; packageId?: string; name: string; unitPrice: number; quantity: number }[]
  /** Servering ingår (12 % moms); annars mat utan servering. */
  serviceIncluded: boolean
  discountPercent: number
  deliveryFee: number
  equipmentReturn: EquipmentReturn
  /** Antal bleck; avgiften (bleck x pris per bleck) räknas bara när equipmentReturn är not_cleaned. */
  cleaningTrays: number
  message: string
  /** Sista dag att signera (kundens sista dag). */
  validUntil?: string
  /** Fakturan ska vara betald senast: bara företag. */
  invoiceDueDate?: string
  /** Leverans: dag och tid. Skickas bara när ni har flyttat den. */
  deliveryDate: string
  deliveryTime: string
}

const loc = (locationId: string) => `/locations/${encodeURIComponent(locationId)}/catering`
const req = (locationId: string, requestId: string) =>
  `${loc(locationId)}/requests/${encodeURIComponent(requestId)}`

/** originFound: om leveransernas startadress hittas på kartan (null = leverans av eller tjänsten nere). */
export function saveSettings(locationId: string, settings: Partial<CateringSettings>):
  Promise<CateringSettings & { originFound?: boolean | null }> {
  if (!isApiConfigured()) return withBusy(async () => ({ ...DEFAULT_SETTINGS, ...settings, originFound: true }))
  const body = isSupportNow() ? without(settings, ...SUPPORT_OMIT_SETTINGS) : settings
  return apiFetch(`${loc(locationId)}/settings`, { method: 'PUT', body: JSON.stringify(body) })
}

/** Booqy-support sparar inte pengar, mottagare, villkor eller leveransintervall (servern tar bort dem ur svaret). */
export const SUPPORT_OMIT_SETTINGS = [
  'priceWithinLimit', 'priceBeyondLimit', 'cleaningFee', 'cleaningFeePerTray', 'paymentTermsDays',
  'notifyEmail', 'notifyPhone', 'deliveryBands', 'maxDeliveryKm', 'terms',
]

export async function listTiers(locationId: string): Promise<Tier[]> {
  if (!isApiConfigured()) return MOCK_TIERS
  return (await apiFetch<{ tiers: Tier[] }>(`${loc(locationId)}/discount-tiers`)).tiers
}

export function createTier(locationId: string, tier: TierInput): Promise<Tier> {
  return apiFetch(`${loc(locationId)}/discount-tiers`, { method: 'POST', body: JSON.stringify(tier) })
}

export function updateTier(locationId: string, tierId: string, tier: TierInput): Promise<Tier> {
  return apiFetch(`${loc(locationId)}/discount-tiers/${tierId}`, { method: 'PUT', body: JSON.stringify(tier) })
}

export function deleteTier(locationId: string, tierId: string): Promise<void> {
  return apiFetch(`${loc(locationId)}/discount-tiers/${tierId}`, { method: 'DELETE' })
}

// --- Cateringmeny (catering-menu, skild från den vanliga menyn) ---------------

export const ALLERGENS = ['gluten', 'crustaceans', 'eggs', 'fish', 'peanuts', 'soy', 'milk', 'nuts', 'celery',
  'mustard', 'sesame', 'sulphites', 'lupin', 'molluscs'] as const
export type Allergen = (typeof ALLERGENS)[number]
export const ALLERGEN_LABEL: Record<Allergen, string> = {
  gluten: 'Gluten', crustaceans: 'Kräftdjur', eggs: 'Ägg', fish: 'Fisk', peanuts: 'Jordnötter', soy: 'Soja',
  milk: 'Mjölk', nuts: 'Nötter', celery: 'Selleri', mustard: 'Senap', sesame: 'Sesamfrön',
  sulphites: 'Svaveldioxid och sulfiter', lupin: 'Lupin', molluscs: 'Blötdjur',
}
export const DIETARY = ['vegetarian', 'vegan', 'gluten_free', 'lactose_free'] as const
export type Dietary = (typeof DIETARY)[number]
export const DIETARY_LABEL: Record<Dietary, string> = {
  vegetarian: 'Vegetarisk', vegan: 'Vegansk', gluten_free: 'Glutenfri', lactose_free: 'Laktosfri',
}

export interface CateringDishInput {
  name: string
  description: string
  /** Kronor inkl. moms. */
  pricePerPortion: number
  allergens: Allergen[]
  dietary: Dietary[]
  active: boolean
  sort: number
  /** Rätten i den vanliga menyn den kopierades från ("Hämta från menyn"). */
  sourceMenuItemId?: string
  /**
   * Bilden: en nyckel från menybildernas uppladdning (GET /menu-images/presigned-url),
   * null = ingen bild. PUT ersätter hela rätten, så varje sparning skickar den
   * nuvarande nyckeln, annars försvinner bilden.
   */
  imageKey?: string | null
  /** Bildens fokuspunkt (x, y 0-100); utan värde = mitten. */
  imageFocus?: ImageFocus | null
}
export interface CateringDish extends CateringDishInput {
  dishId: string
  version: number
}

export interface CateringPackageInput {
  name: string
  description: string
  /** Kronor inkl. moms. */
  pricePerGuest: number
  dishIds: string[]
  minGuests?: number
  active: boolean
  sort: number
}
export interface CateringPackage extends CateringPackageInput {
  packageId: string
  version: number
}

const menu = (locationId: string) => `${loc(locationId)}/menu`

const MOCK_TIERS: Tier[] = [
  { tierId: 'niva-1', name: 'Nivå 1', fromPortions: 30, toPortions: 59, discountPercent: 5, active: true },
  { tierId: 'niva-2', name: 'Nivå 2', fromPortions: 60, toPortions: null, discountPercent: 10, active: true },
]
// Utan API (VITE_API_BASE_URL saknas) lever cateringmenyn i minnet.
const mock = {
  dishes: [
    { dishId: 'd1', name: 'Laxtallrik med dillsås', description: 'Ugnsbakad lax, kokt potatis', pricePerPortion: 145,
      allergens: ['fish', 'milk'], dietary: ['gluten_free'], active: true, sort: 0, version: 1,
      imageKey: 'mock/laxtallrik', imageFocus: { x: 40, y: 45 } },
    { dishId: 'd2', name: 'Vegetarisk lasagne', description: 'Spenat och ricotta', pricePerPortion: 120,
      allergens: ['gluten', 'milk', 'eggs'], dietary: ['vegetarian'], active: true, sort: 1, version: 1,
      imageKey: null },
    { dishId: 'd3', name: 'Chokladtårta', description: '', pricePerPortion: 55, allergens: ['gluten', 'milk', 'eggs'],
      dietary: [], active: false, sort: 2, version: 1, imageKey: null },
    { dishId: 'd4', name: 'Potatissallad', description: 'Färskpotatis, gräslök', pricePerPortion: 45, allergens: ['mustard'],
      dietary: ['vegetarian', 'gluten_free'], active: true, sort: 3, version: 1, imageKey: null },
  ] as CateringDish[],
  packages: [
    { packageId: 'p1', name: 'Mingelpaket', description: 'Lax och lasagne', pricePerGuest: 245, dishIds: ['d1', 'd2'],
      minGuests: 20, active: true, sort: 0, version: 1 },
  ] as CateringPackage[],
}

export async function listCateringDishes(locationId: string): Promise<CateringDish[]> {
  if (!isApiConfigured()) return [...mock.dishes]
  return (await apiFetch<{ dishes: CateringDish[] }>(`${menu(locationId)}/dishes`)).dishes
}

export async function listCateringPackages(locationId: string): Promise<CateringPackage[]> {
  if (!isApiConfigured()) return [...mock.packages]
  return (await apiFetch<{ packages: CateringPackage[] }>(`${menu(locationId)}/packages`)).packages
}

/** Personalen (inte ägaren) ser bara det gästerna ser: aktiva rätter och paket. */
export function getPublicCateringMenu(locationId: string): Promise<{ dishes: CateringDish[]; packages: CateringPackage[] }> {
  if (!isApiConfigured()) return Promise.resolve({ dishes: mock.dishes.filter((d) => d.active), packages: mock.packages })
  return apiFetch(menu(locationId))
}

export function saveCateringDish(locationId: string, dish: CateringDishInput, existing?: CateringDish): Promise<CateringDish> {
  if (!isApiConfigured()) {
    return withBusy(async () => {
      const saved = { ...dish, dishId: existing?.dishId ?? `d${Date.now()}`, version: (existing?.version ?? 0) + 1 }
      mock.dishes = existing ? mock.dishes.map((d) => (d.dishId === existing.dishId ? saved : d)) : [...mock.dishes, saved]
      return saved
    })
  }
  return existing
    ? apiFetch(`${menu(locationId)}/dishes/${existing.dishId}`, { method: 'PUT', body: JSON.stringify({ ...dish, version: existing.version }) })
    : apiFetch(`${menu(locationId)}/dishes`, { method: 'POST', body: JSON.stringify(dish) })
}

export function deleteCateringDish(locationId: string, dishId: string): Promise<void> {
  if (!isApiConfigured()) {
    return withBusy(async () => {
      if (mock.packages.some((p) => p.dishIds.includes(dishId))) throw new ApiError(409, 'dish_in_package')
      mock.dishes = mock.dishes.filter((d) => d.dishId !== dishId)
    })
  }
  return apiFetch(`${menu(locationId)}/dishes/${dishId}`, { method: 'DELETE' })
}

export function saveCateringPackage(locationId: string, pkg: CateringPackageInput, existing?: CateringPackage): Promise<CateringPackage> {
  if (!isApiConfigured()) {
    return withBusy(async () => {
      const saved = { ...pkg, packageId: existing?.packageId ?? `p${Date.now()}`, version: (existing?.version ?? 0) + 1 }
      mock.packages = existing ? mock.packages.map((p) => (p.packageId === existing.packageId ? saved : p)) : [...mock.packages, saved]
      return saved
    })
  }
  return existing
    ? apiFetch(`${menu(locationId)}/packages/${existing.packageId}`, { method: 'PUT', body: JSON.stringify({ ...pkg, version: existing.version }) })
    : apiFetch(`${menu(locationId)}/packages`, { method: 'POST', body: JSON.stringify(pkg) })
}

export function deleteCateringPackage(locationId: string, packageId: string): Promise<void> {
  if (!isApiConfigured()) {
    return withBusy(async () => {
      mock.packages = mock.packages.filter((p) => p.packageId !== packageId)
    })
  }
  return apiFetch(`${menu(locationId)}/packages/${packageId}`, { method: 'DELETE' })
}

/**
 * Utan API: en gammal förfrågan med skickad offert, en som kunden redan har
 * signerat (nu signerar ni), och en ny som kommer in en stund efter första
 * hämtningen (visar larmet). Ännu lite senare vill kunden med den gamla
 * offerten ändra den (larmar också).
 */
export const MOCK_REQUEST_ARRIVES_MS = 25_000
export const MOCK_CHANGE_ARRIVES_MS = 50_000
let mockFirstListAt = 0
const mockBase = (id: string, extra: Partial<RequestSummary>): RequestSummary => ({
  requestId: id, status: 'requested', customerType: 'private', customerName: 'Maria Lind', deliveryDate: '2026-12-12',
  deliveryTime: '17:00', fulfilment: 'delivery', createdAt: new Date().toISOString(), guests: 40,
  expiresAt: new Date(Date.now() + 20 * 3_600_000).toISOString(), ...extra,
})
function mockRequests(): RequestSummary[] {
  const now = Date.now()
  if (!mockFirstListAt) mockFirstListAt = now
  const old = mockBase('mock-req-1', {
    status: 'offer_sent', customerType: 'company', customerName: 'Erik Berg', companyName: 'Berg & Co', guests: 25,
    deliveryDate: '2026-12-05', createdAt: new Date(mockFirstListAt - 86_400_000).toISOString(), reviewedAt: new Date(mockFirstListAt - 80_000_000).toISOString(),
    currentOfferVersion: 1, total: 437500, validUntil: '2026-12-03', sentToCustomerAt: new Date(mockFirstListAt - 80_000_000).toISOString(),
    ...(now - mockFirstListAt >= MOCK_CHANGE_ARRIVES_MS
      ? { status: 'change_requested' as const, updatedAt: new Date(mockFirstListAt + MOCK_CHANGE_ARRIVES_MS).toISOString() }
      : {}),
  })
  const signedByCustomer = mockBase('mock-req-3', {
    status: 'customer_signed', customerType: 'company', customerName: 'Karin Holm', companyName: 'Nordljus AB', guests: 60,
    deliveryDate: '2026-12-18', deliveryTime: '11:30', createdAt: new Date(mockFirstListAt - 3 * 86_400_000).toISOString(),
    reviewedAt: new Date(mockFirstListAt - 2.9 * 86_400_000).toISOString(), currentOfferVersion: 1, signOrder: 'customer_first',
    customerSignedAt: new Date(mockFirstListAt - 3_600_000).toISOString(), countersignBy: '2026-12-17', invoiceDueDate: '2027-01-17', validUntil: '2026-12-06',
    equipmentReturn: 'not_cleaned', total: 1093500,
  })
  const arrived = now - mockFirstListAt >= MOCK_REQUEST_ARRIVES_MS
  return arrived
    ? [mockBase('mock-req-2', { createdAt: new Date(mockFirstListAt + MOCK_REQUEST_ARRIVES_MS).toISOString(),
      equipmentReturn: 'not_cleaned' }), old, signedByCustomer]
    : [old, signedByCustomer]
}

/** En rad i en mockförfrågan: priser i öre, som från API:t. */
const mockLine = (dishId: string, quantity: number, percent?: number): Line => {
  const d = mock.dishes.find((x) => x.dishId === dishId)!
  return { dishId, kind: 'dish', name: d.name, unitPrice: d.pricePerPortion * 100, quantity, ...(percent ? { percent } : {}) }
}

/** Kalkylen för mockförfrågan, räknad som servern (öre). */
function mockTotals(lines: Line[], extra: { discountPercent?: number; deliveryFee?: number; cleaningFee?: number }): Totals {
  const subtotal = lines.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0)
  const discountPercent = extra.discountPercent ?? 0
  const discount = Math.round((subtotal * discountPercent) / 100)
  const deliveryFee = extra.deliveryFee ?? 0
  const cleaningFee = extra.cleaningFee ?? 0
  const total = subtotal - discount + deliveryFee + cleaningFee
  return { subtotal, discountPercent, discount, deliveryFee, cleaningFee, total, vat: Math.round((total * 12) / 112), vatRate: 12 }
}

function mockDetail(r: RequestSummary, locationId: string): CateringRequest {
  const settings = { ...DEFAULT_SETTINGS, enabled: true }
  const base = {
    ...r, locationId, version: 1, customerEmail: 'maria@example.se', customerPhone: '070 000 00 00',
    deliveryAddress: { street: 'Storgatan 12', postalCode: '582 23', city: 'Linköping' },
    offers: [], capacityLeft: null, settings,
    history: [{ action: 'requested', by: 'guest', at: r.createdAt }],
  }
  if (r.requestId === 'mock-req-2') {
    // Fördelat av kunden: 40 % lax, 20 % lasagne, resten potatissallad (40 gäster).
    const lines = [mockLine('d1', 16, 40), mockLine('d2', 8, 20), mockLine('d4', 16, 40)]
    const trays = estimateTrays(lines)
    return {
      ...base, split: true, cleaningTraysEstimate: trays,
      notes: 'Vi är några som inte äter gluten.',
      request: { lines, portions: 40, guests: 40, split: true, tierName: 'Nivå 1', equipmentReturn: 'not_cleaned',
        distanceKm: 6.2, cleaningTrays: trays, cleaningFeePerTray: 9900,
        ...mockTotals(lines, { discountPercent: 5, deliveryFee: 39500, cleaningFee: trays * 9900 }) },
    }
  }
  if (r.requestId === 'mock-req-3') {
    const lines = [mockLine('d1', 30), mockLine('d2', 30), mockLine('d4', 60)]
    const totals = mockTotals(lines, { discountPercent: 10, deliveryFee: 39500, cleaningFee: 9 * 9900 })
    const offer: Offer = { version: 1, lines, totals, equipmentReturn: 'not_cleaned', validUntil: '2026-12-06',
      cleaningTrays: 9, cleaningFeePerTray: 9900, invoiceDueDate: '2027-01-17', deliveryDate: '2026-12-18',
      deliveryTime: '11:30', signOrder: 'customer_first', createdAt: new Date(mockFirstListAt - 2.8 * 86_400_000).toISOString(),
      portions: 120, serviceIncluded: true }
    return {
      ...base, customerEmail: 'karin@nordljus.se', orgNumber: '556677-8899', invoiceReference: 'Julfest',
      signatory: { name: 'Karin Holm', role: 'VD', authorityConfirmed: true },
      request: { lines, portions: 120, guests: 60, equipmentReturn: 'not_cleaned', cleaningTrays: 9, cleaningFeePerTray: 9900,
        ...totals },
      offer, offers: [offer], validUntil: '2026-12-06', sentToCustomerAt: offer.createdAt, guestChannels: ['email', 'sms'],
      signing: { offerVersion: 1, customer: { name: 'Karin Holm', method: 'bankid', signedAt: r.customerSignedAt } },
      history: [...base.history,
        { action: 'offer_version', by: 'owner', at: offer.createdAt!, version: 1 },
        { action: 'offer_sent_to_customer', by: 'owner', at: offer.createdAt!, version: 1, channels: ['email', 'sms'] },
        { action: 'signed_customer_pending', by: 'customer', at: r.customerSignedAt!, version: 1 }],
    }
  }
  const lines = [mockLine('d1', 13), mockLine('d2', 12)]
  const totals = mockTotals(lines, { deliveryFee: 39500 })
  const offer: Offer = { version: 1, lines, totals, equipmentReturn: 'cleaned', validUntil: '2026-12-03', invoiceDueDate: '2027-01-04',
    createdAt: r.reviewedAt, portions: 25, serviceIncluded: true }
  return {
    ...base, customerEmail: 'erik@bergco.se', orgNumber: '559911-2233',
    request: { lines, portions: 25, guests: 25, equipmentReturn: 'cleaned', ...totals },
    offer, offers: [offer], validUntil: '2026-12-03', restaurantSignedAt: r.reviewedAt, sentToCustomerAt: r.reviewedAt,
    signing: { offerVersion: 1, restaurant: { name: 'Restaurangen AB', method: 'bankid', signedAt: r.reviewedAt } },
    ...(r.status === 'change_requested' ? { changeMessage: 'Kan vi få fler vegetariska portioner?' } : {}),
  }
}

/** `status`: bara de med de statusarna (kommaseparerat; servern filtrerar, så svaret blir mindre). */
export async function listRequests(locationId: string, status?: string): Promise<RequestSummary[]> {
  if (!isApiConfigured()) {
    const all = mockRequests()
    return status ? all.filter((r) => status.split(',').includes(r.status)) : all
  }
  const query = status ? `?status=${encodeURIComponent(status)}` : ''
  return (await apiFetch<{ requests: RequestSummary[] }>(`${loc(locationId)}/requests${query}`)).requests
}

export function getRequest(locationId: string, requestId: string): Promise<CateringRequest> {
  if (!isApiConfigured()) {
    const r = mockRequests().find((x) => x.requestId === requestId)
    if (!r) return Promise.reject(new ApiError(404, 'not_found'))
    return Promise.resolve(mockDetail(r, locationId))
  }
  return apiFetch(req(locationId, requestId))
}

type OfferBody = ReturnType<typeof offerBody>

export function saveDraft(locationId: string, requestId: string, offer: OfferBody): Promise<CateringRequest> {
  return apiFetch(`${req(locationId, requestId)}/offer`, { method: 'PUT', body: JSON.stringify(offer) })
}

/**
 * Steg 1: låser offerten som en ny version. Kunden först: den går till kunden
 * direkt (Skicka offerten). Den gamla ordningen: kunden får den inte än.
 */
export function createOfferVersion(locationId: string, requestId: string, offer: OfferBody): Promise<CateringRequest> {
  return apiFetch(`${req(locationId, requestId)}/offer/version`, { method: 'POST', body: JSON.stringify(offer) })
}

/** Den gamla ordningen, steg 3: den signerade versionen till kunden. Servern nekar en osignerad (restaurant_signature_required). */
export function sendOfferToCustomer(locationId: string, requestId: string, version: number): Promise<CateringRequest> {
  return apiFetch(`${req(locationId, requestId)}/offer/send`, { method: 'POST', body: JSON.stringify({ version }) })
}

export function declineRequest(locationId: string, requestId: string, reason: string): Promise<CateringRequest> {
  return apiFetch(`${req(locationId, requestId)}/decline`, { method: 'POST', body: JSON.stringify({ reason }) })
}

export function cancelRequest(locationId: string, requestId: string, reason: string): Promise<CateringRequest> {
  return apiFetch(`${req(locationId, requestId)}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) })
}

/** Ägaren återbetalar (en del av) en betald beställning utan att avboka. */
export function refundRequest(
  locationId: string,
  requestId: string,
  input: { amount: number; reason?: string; notifyGuest: boolean },
): Promise<CateringRequest> {
  return apiFetch(`${req(locationId, requestId)}/refund`, { method: 'POST', body: JSON.stringify(input) })
}

export function markDelivered(locationId: string, requestId: string): Promise<CateringRequest> {
  return apiFetch(`${req(locationId, requestId)}/delivered`, { method: 'POST' })
}

export function markInvoicePaid(locationId: string, invoiceId: string): Promise<unknown> {
  return apiFetch(`${loc(locationId)}/invoices/${encodeURIComponent(invoiceId)}/mark-paid`, { method: 'POST' })
}

/** En nedladdningslänk (5 minuter) till offerten, den signerade kopian eller signaturbeviset. */
export function documentLink(locationId: string, requestId: string, docId: 'offer' | 'signed' | 'signature'):
  Promise<{ url: string }> {
  return apiFetch(`${req(locationId, requestId)}/documents/${docId}`)
}

/**
 * Svaret på restaurant-sign. state signed: restaurangens förra BankID-order
 * var redan signerad i appen men aldrig hämtad, servern registrerade den nu.
 */
export interface SignStart {
  kind?: 'bankid' | 'redirect'
  url?: string
  qrData?: string
  autoStartToken?: string
  state?: 'signed'
  request?: CateringRequest
}

export interface SignPoll {
  state: 'pending' | 'failed' | 'signed'
  hint?: string
  qrData?: string
  request?: CateringRequest
}

/** Restaurangen signerar offerten (efter kunden, eller först i den gamla ordningen), med BankID här eller på signeringstjänstens sida. */
export function restaurantSign(locationId: string, requestId: string): Promise<SignStart> {
  return apiFetch(`${req(locationId, requestId)}/restaurant-sign`, { method: 'POST' })
}

/**
 * Statusfrågan (en gång i sekunden medan BankID pågår) är tyst: ingen strimma
 * och ingen DATA_CHANGED_EVENT, annars hämtar hela sidan om varje sekund.
 * Den signerade förfrågan kommer tillbaka i svaret (request).
 */
/** A status question that hangs (dropped mobile connection) gives up after this long, as a lost answer. */
export const SIGN_STATUS_TIMEOUT_MS = 10_000

export function restaurantSignStatus(locationId: string, requestId: string, qrOnly = false): Promise<SignPoll> {
  // qrOnly: varannan fråga vill bara ha en ny QR-kod (BankID: collect var 2:a sekund). Ett äldre API ignorerar den.
  const ctrl = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  // Times out as a NetworkError (status 0): the poll's retries and its 30 s give-up apply.
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      // Reject first: the aborted fetch rejects at once too, and the race takes the first answer.
      reject(new NetworkError())
      ctrl.abort()
    }, SIGN_STATUS_TIMEOUT_MS)
  })
  const call = apiFetch<SignPoll>(`${req(locationId, requestId)}/restaurant-sign/status${qrOnly ? '?qr=1' : ''}`,
    { method: 'POST', quiet: true, signal: ctrl.signal })
  // The aborted fetch rejects too: the timeout has already answered.
  call.catch(() => undefined)
  return Promise.race([call, timeout]).finally(() => clearTimeout(timer))
}

/** Portioner i ett bleck (GN-bleck), för uppskattningen (som servern, shared/catering.py). */
export const TRAY_PORTIONS = 14
export const MAX_TRAYS = 200
/** Förval för pris per bleck (kr). */
export const DEFAULT_TRAY_FEE = 99

/**
 * Bleck maten behöver: ett per 14 portioner, minst ett när det finns rader.
 * Räknar raderna från menyn (rätt, paket); bara egna rader räknas alla.
 */
export function estimateTrays(lines: { quantity: number; dishId?: string; menuItemId?: string; packageId?: string }[]): number {
  if (!lines.length) return 0
  const menu = lines.filter((l) => l.dishId || l.menuItemId || l.packageId)
  const portions = (menu.length ? menu : lines).reduce((sum, l) => sum + (Number(l.quantity) || 0), 0)
  return Math.max(1, Math.ceil(portions / TRAY_PORTIONS))
}

/** Pris per bleck (kr) som en ny version får: platsens nuvarande, annars förvalet. */
export function trayFee(r: Pick<CateringRequest, 'settings'>): number {
  const fee = Number(r.settings?.cleaningFeePerTray)
  return Number.isFinite(fee) && r.settings?.cleaningFeePerTray !== undefined ? fee : DEFAULT_TRAY_FEE
}

/** Förfrågans rader som offertutkast (kronor). */
export function offerFromRequest(r: CateringRequest, today = new Date()): OfferInput {
  const source = r.draft ?? r.offer
  const lines = source?.lines ?? r.request.lines
  const totals = source?.totals ?? r.request
  const equipmentReturn = source?.equipmentReturn ?? r.equipmentReturn ?? 'cleaned'
  const deliveryDate = source?.deliveryDate ?? r.deliveryDate
  const deliveryTime = source?.deliveryTime ?? r.deliveryTime
  const trays = source?.cleaningTrays ?? (source ? estimateTrays(lines) : r.cleaningTraysEstimate ?? r.request.cleaningTrays)
  const company = r.customerType === 'company'
  const validUntil = source?.validUntil ?? defaultValidUntil({ ...r, deliveryDate }, today)
  // Samma regel som servern: betalas tidigast dagen efter sista dagen avtalet kan bli bindande.
  const nextCustomerFirst = r.nextSignOrder ? r.nextSignOrder === 'customer_first' : customerFirst(r)
  const bindsBy = lastBindingDay(validUntil, deliveryDate, nextCustomerFirst, today)
  return {
    lines: lines.map((l) => ({
      ...(l.menuItemId ? { menuItemId: l.menuItemId } : {}),
      ...(l.dishId ? { dishId: l.dishId } : {}),
      ...(l.packageId ? { packageId: l.packageId } : {}),
      name: l.name,
      unitPrice: Number(l.unitPrice) / 100,
      quantity: Number(l.quantity),
    })),
    serviceIncluded: source?.serviceIncluded ?? r.serviceIncluded ?? r.settings?.defaultServiceIncluded ?? true,
    discountPercent: Number(totals.discountPercent ?? 0),
    deliveryFee: Number(totals.deliveryFee ?? 0) / 100,
    equipmentReturn,
    cleaningTrays: Number(trays ?? estimateTrays(lines)),
    message: source?.message ?? '',
    validUntil,
    ...(company ? { invoiceDueDate: source?.invoiceDueDate ?? defaultInvoiceDue({ ...r, deliveryDate }, today, bindsBy) } : {}),
    deliveryDate,
    deliveryTime,
  }
}

/**
 * Det som skickas till servern: Leverans bara när ni har flyttat den (annars
 * gäller kundens), fakturadatumet bara för företag. Aldrig den gamla fasta
 * rengöringsavgiften: nya versioner räknas i bleck.
 */
export function offerBody(offer: OfferInput, r: Pick<CateringRequest, 'customerType' | 'deliveryDate' | 'deliveryTime'>):
  Omit<OfferInput, 'deliveryDate' | 'deliveryTime'> & { deliveryDate?: string; deliveryTime?: string } {
  const { deliveryDate, deliveryTime, invoiceDueDate, ...rest } = offer
  return {
    ...rest,
    ...(r.customerType === 'company' && invoiceDueDate ? { invoiceDueDate } : {}),
    ...(deliveryDate && deliveryDate !== r.deliveryDate ? { deliveryDate } : {}),
    ...(deliveryTime && deliveryTime !== r.deliveryTime ? { deliveryTime } : {}),
  }
}

const pad2 = (n: number) => String(n).padStart(2, '0')
const isoDay = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`

/** "2026-12-20" plus `days` dagar (lokal kalender, ingen sommartidsglidning). */
export function addDaysIso(day: string, days: number): string {
  const [y, m, d] = day.split('-').map(Number)
  return isoDay(new Date(y, m - 1, d + days))
}

/**
 * Förvalt "Sista dag att signera" (samma regel och tabell som servern,
 * shared/catering.py default_valid_until): idag plus platsens dagar, men
 * aldrig senare än 2 dagar före leverans och aldrig före i morgon; är
 * leveransen för nära, dagen före den (idag som tidigast).
 */
export function defaultValidUntil(r: Pick<CateringRequest, 'deliveryDate' | 'settings'>, today = new Date()): string {
  const now = isoDay(today)
  let d = addDaysIso(now, Math.min(Number(r.settings?.offerValidDays ?? 7), MAX_SIGN_DAYS))
  if (r.deliveryDate) {
    const latest = addDaysIso(r.deliveryDate, -2)
    if (d > latest) d = latest
    if (d < addDaysIso(now, 1)) d = addDaysIso(r.deliveryDate, -1)
    if (d < now) d = now
  }
  return d
}

/** Sista dag att signera högst så här många dagar fram (signeringstjänsten stänger dokumentet då). */
export const MAX_SIGN_DAYS = 90

/**
 * Senaste dag som går att välja som Sista dag att signera: dagen före leverans
 * (leverans idag: idag), högst MAX_SIGN_DAYS dagar fram (servern: check_valid_until).
 */
export function lastSignDay(deliveryDate: string, today = new Date()): string {
  const now = isoDay(today)
  const day = deliveryDate <= now ? now : addDaysIso(deliveryDate, -1)
  const max = addDaysIso(now, MAX_SIGN_DAYS)
  return day > max ? max : day
}

/**
 * Sista dagen avtalet kan bli bindande (servern: last_signing_day): kunden
 * först, restaurangens sista dag att signera (dagen före leverans, aldrig före
 * kundens dag, högst 90 dagar fram); annars kundens Sista dag att signera.
 */
export function lastBindingDay(validUntil: string, deliveryDate: string, customerFirst: boolean, today = new Date()): string {
  if (!customerFirst || !deliveryDate) return validUntil
  const now = isoDay(today)
  if (deliveryDate <= now) return deliveryDate > validUntil ? deliveryDate : validUntil
  const before = addDaysIso(deliveryDate, -1)
  const max = addDaysIso(now, MAX_SIGN_DAYS)
  const last = before < max ? before : max
  return last > validUntil ? last : validUntil
}

/**
 * Förvalt "Fakturan ska vara betald senast" (företag): leveransdagen plus
 * platsens betalningsdagar (30, faktura 30 dagar), idag som tidigast och,
 * med `after` (lastBindingDay), tidigast dagen efter den.
 */
export function defaultInvoiceDue(r: Pick<CateringRequest, 'deliveryDate' | 'settings'>, today = new Date(),
  after?: string): string {
  const now = isoDay(today)
  let due = addDaysIso(r.deliveryDate || now, Number(r.settings?.paymentTermsDays ?? 30))
  if (due < now) due = now
  if (after && due <= after) due = addDaysIso(after, 1)
  return due
}

/** Dagens datum (lokalt) som YYYY-MM-DD. */
export function todayIso(today = new Date()): string {
  return isoDay(today)
}

/**
 * Momssatsen för offerten, bara för visning (servern räknar om när offerten
 * sparas): med servering 12 %; mat utan servering 6 % mellan 2026-04-01 och
 * 2027-12-31 (leveransdagen), annars 12 % (shared/catering.py vat_rate_for).
 */
export function vatRateFor(serviceIncluded: boolean, deliveryDate: string): number {
  if (serviceIncluded) return 12
  return deliveryDate >= '2026-04-01' && deliveryDate <= '2027-12-31' ? 6 : 12
}

/** Rengöringsavgiften i öre: bleck x pris per bleck, bara när utrustningen kommer tillbaka orengjord. */
export function cleaningFeeOre(offer: Pick<OfferInput, 'equipmentReturn' | 'cleaningTrays'>, perTrayKr: number): number {
  return offer.equipmentReturn === 'not_cleaned' ? Math.max(0, offer.cleaningTrays) * Math.round(perTrayKr * 100) : 0
}

/** Samma räkning som servern (shared/catering.py totals), i öre. perTrayKr: pris per bleck (kr). */
export function offerTotals(offer: OfferInput, deliveryDate: string, perTrayKr = DEFAULT_TRAY_FEE): Totals {
  const rate = vatRateFor(offer.serviceIncluded, offer.deliveryDate || deliveryDate)
  // Ett tomt pris (NaN) räknas som 0 tills det är skrivet.
  const subtotal = offer.lines.reduce((sum, l) => sum + (Math.round(l.unitPrice * 100) || 0) * l.quantity, 0)
  const discount = Math.round((subtotal * offer.discountPercent) / 100)
  const cleaningFee = cleaningFeeOre(offer, perTrayKr)
  const total = subtotal - discount + Math.round(offer.deliveryFee * 100) + cleaningFee
  return {
    subtotal,
    discountPercent: offer.discountPercent,
    discount,
    deliveryFee: Math.round(offer.deliveryFee * 100),
    cleaningFee,
    total,
    vat: Math.round((total * rate) / (100 + rate)),
    vatRate: rate,
  }
}

export function kronor(ore: number | undefined | null): string {
  const value = Number(ore ?? 0) / 100
  return `${new Intl.NumberFormat('sv-SE', { maximumFractionDigits: value % 1 ? 2 : 0, minimumFractionDigits: value % 1 ? 2 : 0 }).format(value)} kr`
}

const ERRORS: Record<string, string> = {
  dish_in_package: 'Rätten finns i ett paket. Ta bort den ur paketet först.',
  changed_retry: 'Kunden eller någon annan ändrade förfrågan nyss. Nu syns det senaste. Gör din ändring igen.',
  capacity_full: 'Dagen är fullbokad för catering. Minska antalet portioner eller tacka nej.',
  not_editable: 'Offerten kan inte ändras just nu. Nu syns det senaste.',
  not_declinable: 'Förfrågan kan inte nekas längre. Nu syns det senaste.',
  not_cancellable: 'Beställningen kan inte avbokas längre. Nu syns det senaste.',
  not_confirmed: 'Beställningen är inte bekräftad än. Bekräfta den först, sedan kan den markeras som levererad.',
  payment_provider_rejected: 'Stripe sa nej. Kolla i Stripe att allt ser rätt ut och försök igen.',
  payment_unavailable: `Stripe svarar inte just nu. ${NOT_YOUR_FAULT}`,
  signing_unavailable: `Signeringen med BankID svarar inte just nu. ${NOT_YOUR_FAULT}`,
  signing_not_configured: `Signering med BankID är inte aktiverad än, Booqy slutför anslutningen. ${NOT_YOUR_FAULT}`,
  document_unavailable: `Offerten kunde inte göras om till en PDF just nu. ${BOOQY_FAULT}`,
  not_signable: 'Den här versionen av offerten kan inte signeras. Gör en ny version av offerten.',
  restaurant_signature_required: 'Signera med BankID först. Sedan kan ni skicka offerten till kunden.',
  not_current_version: 'Det finns en nyare version av offerten. Nu syns det senaste.',
  already_signed: 'Restaurangen har redan signerat offerten. Du behöver inte göra något mer.',
  awaiting_customer: 'Kunden har inte signerat än. Ni kan signera när kunden har signerat.',
  countersign_expired: 'Tiden att signera har gått ut. Gör en ny version och skicka den till kunden.',
  invoice_due_passed: 'Fakturadatumet har passerat. Gör en ny version med ett senare datum.',
  catering_closed_day: 'Restaurangen har stängt den dagen. Välj en annan dag.',
  signing_invalidParameters: `BankID tog inte emot signeringen. ${BOOQY_FAULT}`,
  signing_in_progress: 'En BankID-signering pågår redan, till exempel i en annan flik. Slutför den i BankID-appen eller tryck Avbryt och försök igen.',
  signing_alreadyInProgress: 'En BankID-signering pågår redan. Avbryt den i BankID-appen och försök igen.',
  signing_document_timedout: 'Tiden för att signera tog slut. Gör en ny version av offerten.',
  signing_document_canceled: 'Den här versionen av offerten kan inte signeras längre. Gör en ny version av offerten.',
  signing_document_rejected: 'Signeringen avbröts. Gör en ny version av offerten för att börja om.',
  signing_authentication_to_sign_method_disabled: 'Signering med BankID är inte påslagen än. Kontakta Booqy så slår vi på den.',
  signing_document_closed: 'Offerten är redan signerad av alla. Nu syns det senaste.',
  no_signing_started: 'Ingen signering är igång. Tryck på Signera med BankID.',
  offer_expired: 'Sista dag att signera har passerat. Gör en ny version.',
  'validUntil must be before the delivery date': 'Sista dag att signera måste vara före leveransdagen. Välj ett tidigare datum.',
  'validUntil must not be after the delivery date': 'Sista dag att signera måste vara före leveransdagen. Välj ett tidigare datum.',
  'validUntil must not be in the past': 'Sista dag att signera har redan varit. Välj i dag eller senare.',
  'validUntil must be YYYY-MM-DD': 'Datumet i Sista dag att signera ser fel ut. Skriv det så här: 24/12/2026.',
  'invoiceDueDate must not be before today': 'Fakturadatumet har redan varit. Välj i dag eller senare.',
  'invoiceDueDate must be at most 120 days after the delivery date': 'Fakturadatumet får vara högst 120 dagar efter leverans. Välj ett tidigare datum.',
  'invoiceDueDate must be YYYY-MM-DD': 'Datumet i Fakturan ska vara betald senast ser fel ut. Skriv det så här: 24/12/2026.',
  'invoiceDueDate is only for company customers': `Bara företag får faktura. ${BOOQY_FAULT}`,
}

/** Fel i Leverans (dag eller tid): samma text för alla. */
const LEVERANS_ERROR = 'Leverans måste vara ett datum och en tid framåt i tiden. Välj en ny tid.'

export function errorText(err: unknown, action = 'Ändringen sparades inte.'): string {
  if (err instanceof ApiError) {
    // Via commonError så felrutan vet vem som gör något (Stripe nere: Försök igen).
    if (ERRORS[err.message]) return commonError(err, action, { [err.code]: ERRORS[err.message] })
    if (/^delivery(Date|Time) /.test(err.message)) return commonError(err, action, { [err.code]: LEVERANS_ERROR })
    if (/^validUntil must be at most \d+ days from today/.test(err.message)) {
      return commonError(err, action, {
        [err.code]: `Sista dag att signera får vara högst ${MAX_SIGN_DAYS} dagar fram. Välj ett tidigare datum.`,
      })
    }
    const dueAfter = /^invoiceDueDate must be after (\d{4}-\d{2}-\d{2})/.exec(err.message)
    if (dueAfter) {
      return commonError(err, action, {
        [err.code]: `Fakturan ska vara betald senast måste vara efter ${formatDate(dueAfter[1])}, sista dagen avtalet kan signeras. Välj ett senare datum.`,
      })
    }
    if (/^cleaningTrays /.test(err.message)) {
      return commonError(err, action, { [err.code]: `Antal bleck ska vara ett heltal mellan 0 och ${MAX_TRAYS}.` })
    }
    if (/^price may be at most/.test(err.message)) {
      return commonError(err, action, { [err.code]: 'Priset på en rad är för högt. Skriv högst 10 000 kr per rad.' })
    }
    if (/^offer total may be at most/.test(err.message)) {
      return commonError(err, action, { [err.code]: 'Offerten är för stor. Den får vara högst 500 000 kr totalt.' })
    }
    if (err.status === 403 && err.code === 'forbidden') return 'Bara restaurangens ägare kan göra det här. Be ägaren göra det.'
    if (err.status === 404 && err.code !== 'route_not_found') return 'Förfrågan finns inte längre. Gå tillbaka till listan för att se det som finns kvar.'
    if (err.status === 409 && err.message.startsWith('signing_')) {
      // Via commonError så rutan får Försök igen och Rapportera till Booqy.
      return commonError(err, action, {
        [err.code]: `Signeringen med BankID tog inte emot offerten. ${NOT_YOUR_FAULT}`,
      })
    }
  }
  return commonError(err, action, {}, CATERING_FIELDS)
}

const CATERING_FIELDS: Record<string, string> = {
  lines: 'raderna i offerten', discountPercent: 'rabatten', deliveryFee: 'leveransavgiften',
  cleaningFee: 'rengöringsavgiften', equipmentReturn: 'returen av utrustning', validUntil: 'sista dag att signera',
  invoiceDueDate: 'fakturadatumet', cleaningTrays: 'antal bleck', deliveryDate: 'leveransdagen',
  deliveryTime: 'leveranstiden', cleaningFeePerTray: 'priset per bleck',
  message: 'meddelandet', portions: 'antalet portioner', reason: 'anledningen', price: 'priset',
  signatoryAuthority: 'rutan om firmateckning', name: 'namnet', email: 'e-postadressen', phone: 'telefonnumret',
  fromPortions: 'från antal gäster', toPortions: 'till antal gäster',
}

export function formatDate(day: string): string {
  const d = new Date(`${day}T12:00:00`)
  return Number.isNaN(d.getTime())
    ? day
    : new Intl.DateTimeFormat('sv-SE', { weekday: 'short', day: 'numeric', month: 'short' }).format(d)
}

export function statusClass(status: CateringStatus): string {
  if (NEEDS_OWNER.includes(status)) return 'waiting'
  if (['confirmed', 'delivered', 'closed', 'signed'].includes(status)) return 'reserved'
  if (status === 'offer_sent') return 'arrived'
  return 'cancelled'
}
