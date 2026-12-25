import { sameData } from './live'
import { useEffect, useSyncExternalStore } from 'react'
import { useAuth } from '../features/auth/useAuth'
import { ApiError, apiFetch, isApiConfigured } from './api'
import type { FeatureKey, LimitKey } from './contracts'
import { LEGACY_LOCATION_KEY, LOCATION_KEY_PREFIX } from './storageRegistry'
import { canOpen } from './access'
import { isMockSupportSession } from '../features/auth/mockAuth'
import { FEATURE_KEYS } from './contracts'
import type { Area, StaffAccessConfig } from './access'

export { canOpen }

/**
 * Den inloggade restaurangen (tenant) - GET /tenant.
 *
 * Systemet är multi-tenant: EN deployment betjänar alla restauranger, och
 * vilken restaurang anropet gäller avgörs av servern ur access-tokenen
 * (`tenant_id`-claimet). Appen skickar aldrig något tenant-id själv.
 *
 * GET /tenant är appens startpunkt: restaurangens namn, plan, Stripe-status
 * och de platser den inloggade får arbeta med (ägare: alla restaurangens,
 * personal: bara sin egen). Allt annat (vald plats, sidebar, inställningar)
 * bygger på det här svaret.
 */

export type TenantRole = 'owner_user' | 'staff_user'

/** Booqys personal inne hos restaurangen (shared/support.ts): finns bara för supportanvändaren. */
export interface TenantSupport {
  name: string | null
  expiresAt: string | null
}

export interface TenantLocation {
  locationId: string
  name: string | null
  address: string | null
  timezone: string | null
}

export interface TenantStripeStatus {
  /** Ett Stripe-konto finns (skapas av plattformen vid registreringen). */
  connected: boolean
  /** Kortbetalningar kan tas emot. */
  chargesEnabled: boolean
  /** Utbetalningar till restaurangens bankkonto är aktiva. */
  payoutsEnabled: boolean
  /** Restaurangen har skickat in sina uppgifter till Stripe. */
  detailsSubmitted: boolean
  /**
   * Betalsätten på restaurangens Stripe-konto (kontots capabilities).
   * Apple Pay och Google Pay följer kort. Saknas hos äldre backend.
   */
  paymentMethods?: Partial<Record<StripePaymentMethod, StripeMethodStatus>>
}

/** Betalsätten restaurangen själv slår på i sitt Stripe-konto. */
export type StripePaymentMethod = 'card' | 'swish' | 'klarna'

export type StripeMethodStatus = 'active' | 'pending' | 'inactive' | 'unrequested'

/** Gäst- och restaurangnotiser (bokningsbekräftelser, påminnelser m.m.). */
export interface TenantNotifications {
  /** SMS till gästen (utöver e-post). Ingår i priset. */
  sms: boolean
  /** E-post till restaurangen vid ny onlinebokning och avbokning. */
  staffEmails: boolean
  /** Påminnelse så många timmar före besöket; 0 = av. */
  reminderHours: number
}

export const REMINDER_HOURS = [0, 2, 3, 6, 12, 24, 48] as const

/** Vad personalen ser på Statistik: driftsiffrorna utan belopp, eller inget. */
export interface TenantInsightsSettings {
  staffAccess: 'operations' | 'none'
}

/** Personuppgiftsbiträdesavtalet (features/dpa). */
export interface TenantDpa {
  currentVersion: string
  acceptedVersion: string | null
  acceptedAt: string | null
  /** Ny restaurang: webbplatsen publiceras först när avtalet är godkänt. */
  required: boolean
  upToDate: boolean
}

/** Allmänna villkor för restauranger: godkänd version. */
export interface TenantTerms {
  currentVersion: string
  acceptedVersion: string | null
  acceptedAt: string | null
  upToDate: boolean
}

/**
 * Restaurangen som Booqys kund (Booqys eget Stripe-konto, aldrig
 * restaurangens): dras månadsavgiften från ett kort, eller kommer fakturan
 * med e-post (10 dagars betalningstid utan kort, 30 om faktura är avtalat).
 */
export interface TenantBilling {
  /** Månadspriset i kr exkl. moms. Saknas på Gratis, när det inte är känt och i äldre API-versioner. */
  priceSek?: number
  /** Booqy har startat avtalet (kunden finns hos Stripe). */
  customer: boolean
  hasCard: boolean
  cardBrand: string | null
  cardLast4: string | null
  collection: 'card' | 'invoice'
  preference: 'card' | 'invoice'
  daysUntilDue: number | null
  pastDue: boolean
}

/** Månadens gäst-SMS mot planens gräns (GET /tenant). `resetsOn`: första dagen i nästa månad. */
export interface SmsUsage {
  month: string
  used: number
  limit: number
  fellBack: number
  resetsOn: string
}

export interface Tenant {
  tenantId: string
  name: string
  slug: string | null
  status: 'active'
  planId: string | null
  /** Gratisplanen (planId "free"): sista gratisdagen, null = inget slutdatum. Saknas på andra planer. */
  free?: { until: string | null } | null
  entitlements: {
    maxLocations: number | null
    features: Record<string, boolean>
    /** Saknas en gräns gäller dess standardvärde (LIMITS i contracts.ts). */
    limits?: Partial<Record<LimitKey, number>>
  }
  locationCount: number
  /** Saknas från äldre API-versioner: då visas ingen SMS-räknare. */
  smsUsage?: SmsUsage
  stripe: TenantStripeStatus
  primaryDomain: string | null
  senderName: string | null
  replyToEmail: string | null
  notifications: TenantNotifications
  /** Saknas från äldre API-versioner: då gäller standard (driftsiffror). */
  insights?: TenantInsightsSettings
  /** Saknas från äldre API-versioner: då visas ingen avtalsruta. */
  dpa?: TenantDpa
  /** Allmänna villkor för restauranger (features/dpa/termsText.ts). Saknas från äldre API-versioner. */
  terms?: TenantTerms
  /** Booqys abonnemang (bara ägare; null för personal, saknas från äldre API-versioner). */
  billing?: TenantBilling | null
  role: TenantRole
  locations: TenantLocation[]
  /** Områdena den inloggade får öppna (access.ts). Saknas från äldre API-versioner. */
  access?: { areas: Area[] }
  /** Vem i personalen som får öppna vad: bara för ägaren, null för personal. */
  staffAccess?: StaffAccessConfig | null
  /** Bara för Booqy-support (rollen är då owner_user): vem och när passet slutar. Pengar och konton saknas i svaret. */
  support?: TenantSupport | null
}

/** Har restaurangens plan funktionen? En lista betyder minst en av dem. */
export function hasFeature(
  tenant: Pick<Tenant, 'entitlements'> | null | undefined,
  key: FeatureKey | FeatureKey[],
): boolean {
  const features = tenant?.entitlements.features ?? {}
  return (Array.isArray(key) ? key : [key]).some((k) => Boolean(features[k]))
}

/** Det ägaren själv får ändra (PATCH /tenant). Tom sträng tar bort värdet. */
export interface TenantEdit {
  staffAccess?: StaffAccessEdit
  senderName?: string | null
  replyToEmail?: string | null
  notifications?: Partial<TenantNotifications>
  insights?: TenantInsightsSettings
}

/** Ägarens ändring av behörigheterna (version = den som lästes). */
export interface StaffAccessEdit {
  version: number
  defaults?: Area[]
  users?: Record<string, { add: Area[]; remove: Area[] } | null>
}

/** Var restaurangen är i Stripe-flödet. */
export type StripeStage = 'missing' | 'not_started' | 'in_review' | 'ready'

export function stripeStage(stripe: TenantStripeStatus): StripeStage {
  if (!stripe.connected) return 'missing'
  if (stripe.chargesEnabled) return 'ready'
  if (stripe.detailsSubmitted) return 'in_review'
  return 'not_started'
}

export function getTenant(): Promise<Tenant> {
  return apiFetch<Tenant>('/tenant')
}

/** PATCH /tenant (bara ägare) - svarar med hela, uppdaterade restaurangen. */
export function updateTenant(edit: TenantEdit): Promise<Tenant> {
  return apiFetch<Tenant>('/tenant', { method: 'PATCH', body: JSON.stringify(edit) })
}

/**
 * POST /tenant/stripe/account-link - en engångslänk (giltig några minuter)
 * till Stripes egen onboarding för restaurangens konto. Bara ägare.
 * 409 `no_stripe_account` = plattformen har inte skapat kontot än.
 */
export function createStripeAccountLink(): Promise<{
  url: string
  expiresAt?: string
}> {
  return apiFetch('/tenant/stripe/account-link', { method: 'POST' })
}

/**
 * Lokalt utan backend (`VITE_API_BASE_URL` osatt, mock-inloggning): en tydligt
 * påhittad restaurang med en påhittad plats och Bokningar, Beställningar och Catering på, så
 * skalet och larmet (nya beställningar, nya cateringförfrågningar) går att utveckla. Används
 * ALDRIG när API:t är konfigurerat.
 */
const LOCAL_DEMO_TENANT: Tenant = {
  tenantId: 'local-demo',
  name: 'Demo (lokal utveckling)',
  slug: null,
  status: 'active',
  planId: null,
  entitlements: { maxLocations: null, features: { reservations: true, ordering: true, catering: true } },
  locationCount: 1,
  smsUsage: { month: '2026-12', used: 120, limit: 600, fellBack: 0, resetsOn: '2027-01-01' },
  stripe: {
    connected: false,
    chargesEnabled: false,
    payoutsEnabled: false,
    detailsSubmitted: false,
  },
  primaryDomain: null,
  senderName: null,
  replyToEmail: null,
  notifications: { sms: false, staffEmails: true, reminderHours: 24 },
  dpa: { currentVersion: '2026-12-v1', acceptedVersion: null, acceptedAt: null, required: false, upToDate: false },
  terms: { currentVersion: '2026-11-v1', acceptedVersion: null, acceptedAt: null, upToDate: false },
  billing: {
    priceSek: 4695, customer: true, hasCard: false, cardBrand: null, cardLast4: null,
    collection: 'invoice', preference: 'card', daysUntilDue: 10, pastDue: false,
  },
  role: 'owner_user',
  locations: [{ locationId: 'local-demo-1', name: 'Demo', address: null, timezone: 'Europe/Stockholm' }],
}

/**
 * Förhandsvisning av Booqy-support (bara utan API, mock-inloggning
 * support@test.se): som svaret från servern för en supportanvändare. Rollen
 * är ägare, abonnemang, personalrättigheter och betalstatus saknas, och
 * `support` säger vem och när passet slutar. Alla planfunktioner är på så att
 * varje meny går att gå igenom.
 */
export function supportDemoTenant(): Tenant {
  return {
    ...LOCAL_DEMO_TENANT,
    entitlements: { maxLocations: null, features: Object.fromEntries(FEATURE_KEYS.map((k) => [k, true])) },
    billing: null,
    free: null,
    staffAccess: null,
    support: { name: 'Anna Support', expiresAt: new Date(Date.now() + 4 * 3600_000).toISOString() },
  }
}

// --- Store ------------------------------------------------------------------
//
// En enda kopia per flik, delad av alla komponenter (sidebar, topbar, sidor)
// via useSyncExternalStore - ett platsbyte i sidebaren syns överallt direkt.
// Bunden till inloggningens `sub`: en annan användare (utloggning/inloggning
// i samma flik) får aldrig se föregående användares restaurang.

export type TenantErrorCode =
  | 'tenant_inactive'
  | 'no_tenant'
  | 'unauthorized'
  | 'unavailable'

export interface TenantState {
  /** Vems data det här är; null = ingen inloggning laddad. */
  sub: string | null
  status: 'idle' | 'loading' | 'ready' | 'error'
  tenant: Tenant | null
  error: TenantErrorCode | null
  /** Platsen appen arbetar med just nu (alltid en av tenant.locations). */
  locationId: string | null
}

const INITIAL: TenantState = {
  sub: null,
  status: 'idle',
  tenant: null,
  error: null,
  locationId: null,
}

let state: TenantState = INITIAL
let inflight: Promise<Tenant | null> | null = null
const listeners = new Set<() => void>()

function setState(next: Partial<TenantState>): void {
  state = { ...state, ...next }
  listeners.forEach((l) => l())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** För shared/support.ts: lyssna på restaurangen utan att starta en hämtning. */
export const subscribeTenant = subscribe

/**
 * Har den laddade restaurangens plan funktionen? Läser bara det som redan är
 * laddat (startar ingen hämtning), så små komponenter kan fråga. Utan
 * laddad restaurang: ja.
 */
export function useFeatureOn(key: FeatureKey): boolean {
  const state = useSyncExternalStore(subscribe, getTenantState, getTenantState)
  return !state.tenant || Boolean(state.tenant.entitlements?.features?.[key])
}

export function getTenantState(): TenantState {
  return state
}

/** Glömmer allt - anropas vid utloggning. */
export function resetTenantStore(): void {
  inflight = null
  state = INITIAL
  listeners.forEach((l) => l())
}

// Vald plats minns per restaurang, så en delad dator aldrig bär med sig en
// annan restaurangs plats-id. Den gamla, globala nyckeln städas bort.
const locationKey = (tenantId: string) => `${LOCATION_KEY_PREFIX}${tenantId}`

function readStoredLocation(tenantId: string): string | null {
  try {
    localStorage.removeItem(LEGACY_LOCATION_KEY)
    return localStorage.getItem(locationKey(tenantId))
  } catch {
    return null
  }
}

function writeStoredLocation(tenantId: string, locationId: string): void {
  try {
    localStorage.setItem(locationKey(tenantId), locationId)
  } catch {
    // Avstängd lagring ska inte stoppa platsbytet.
  }
}

/**
 * Vilken plats som gäller: den senast valda om den fortfarande är en av
 * restaurangens (servern är facit), annars den äldsta (listan kommer
 * sorterad från servern, så alla enheter landar på samma).
 */
export function pickLocation(
  tenant: Tenant,
  preferred: string | null,
): string | null {
  const ids = tenant.locations.map((l) => l.locationId)
  if (preferred && ids.includes(preferred)) return preferred
  return ids[0] ?? null
}

function errorCode(err: unknown): TenantErrorCode {
  if (err instanceof ApiError) {
    if (err.status === 401) return 'unauthorized'
    if (err.status === 403 && err.message === 'tenant_inactive') {
      return 'tenant_inactive'
    }
    if (err.status === 403) return 'no_tenant'
  }
  return 'unavailable'
}

/**
 * Hämtar (eller återanvänder) restaurangen för `sub`. `force` hämtar om
 * - t.ex. efter att en plats skapats eller Stripe-onboardingen avslutats.
 */
export function loadTenant(
  sub: string | null,
  { force = false }: { force?: boolean } = {},
): Promise<Tenant | null> {
  if (state.sub !== sub) {
    inflight = null
    state = { ...INITIAL, sub }
  }
  if (!force && state.status === 'ready') return Promise.resolve(state.tenant)
  if (inflight) return inflight

  setState({ status: state.tenant ? state.status : 'loading', error: null })
  const request = (isApiConfigured() ? getTenant() : Promise.resolve(isMockSupportSession() ? supportDemoTenant() : LOCAL_DEMO_TENANT))
    .then((tenant) => {
      if (inflight !== request) return tenant
      // En levande omhämtning utan ändring: samma objekt, inget ritas om.
      if (state.status === 'ready' && sameData(state.tenant, tenant)) return state.tenant
      const preferred = state.locationId ?? readStoredLocation(tenant.tenantId)
      const locationId = pickLocation(tenant, preferred)
      if (locationId) writeStoredLocation(tenant.tenantId, locationId)
      setState({ status: 'ready', tenant, error: null, locationId })
      return tenant
    })
    .catch((err: unknown) => {
      if (inflight !== request) return null
      // Ett tidigare lyckat svar ligger kvar vid en tillfällig störning -
      // men aldrig vid 401/403: då gäller inte den gamla datan längre.
      const code = errorCode(err)
      const keep = code === 'unavailable' && state.tenant
      setState({
        status: keep ? 'ready' : 'error',
        error: code,
        tenant: keep ? state.tenant : null,
        locationId: keep ? state.locationId : null,
      })
      return keep ? state.tenant : null
    })
    .finally(() => {
      if (inflight === request) inflight = null
    })
  inflight = request
  return request
}

/** Ersätter restaurangen efter en ändring (PATCH-svaret är facit). */
export function replaceTenant(tenant: Tenant): void {
  if (state.status !== 'ready' || state.tenant?.tenantId !== tenant.tenantId) return
  setState({ tenant, locationId: pickLocation(tenant, state.locationId) })
}

/** Byter plats (sidebarens väljare). Bara platser restaurangen har godtas. */
export function selectLocation(locationId: string): void {
  const tenant = state.tenant
  if (!tenant || !tenant.locations.some((l) => l.locationId === locationId)) {
    return
  }
  writeStoredLocation(tenant.tenantId, locationId)
  setState({ locationId })
}

/**
 * Restaurangen för den inloggade. Laddas första gången den används och
 * delas sedan av hela appen.
 */
export function useTenant(): TenantState & {
  refresh: () => Promise<Tenant | null>
} {
  const { sub } = useAuth()
  const snapshot = useSyncExternalStore(subscribe, getTenantState, getTenantState)

  useEffect(() => {
    void loadTenant(sub)
  }, [sub])

  // Tills effekten hunnit köra för en ny användare: visa inget av den förra.
  const current: TenantState =
    snapshot.sub === sub ? snapshot : { ...INITIAL, sub, status: 'loading' }
  return { ...current, refresh: () => loadTenant(sub, { force: true }) }
}

/** Den valda platsens sammanfattning (namn/adress/tidszon), eller null. */
export function currentLocation(s: TenantState): TenantLocation | null {
  return s.tenant?.locations.find((l) => l.locationId === s.locationId) ?? null
}

/** Får den inloggade se Statistik? Ägaren alltid, personal om ägaren har gett den behörigheten. */
export function canSeeInsights(tenant: Pick<Tenant, 'role' | 'insights' | 'access'> | null | undefined): boolean {
  return canOpen(tenant, 'statistik')
}
