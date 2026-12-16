import { BOOQY_FAULT, errorText as commonError } from '../../shared/errors'
import { apiFetch, ApiError } from '../../shared/api'
import { dedupe, forgetInflight } from '../../shared/live'
import type { BookingTimeRules } from './bookingTime'

/**
 * Klient mot backendens /locations-endpoints (create-location/get-location).
 * Speglar valideringen i functions/create-location/app.py:
 * alla sju veckodagar krävs, en stängningstid före öppningstiden betyder
 * efter midnatt, intervall får inte överlappa, bookingDurationHours > 0, gracePeriodHours >= 0, email/
 * phoneNumber krävs vid skapande.
 *
 * `PUT /locations/{id}` är trots verbet en PARTIELL uppdatering: minst ett
 * fält krävs, och skickas `businessHours` måste alla sju veckodagar vara med.
 * Kontaktfälten är valfria vid uppdatering, men på en äldre plats som helt
 * saknar dem måste den första kontaktuppdateringen skicka BÅDA - därför
 * skickar locationChanges() alltid email och phoneNumber ihop. Den kräver
 * owner_user/super_user, till skillnad från läsningen.
 */

export const WEEKDAYS = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
] as const

export type Weekday = (typeof WEEKDAYS)[number]

export const DAY_LABEL: Record<Weekday, string> = {
  monday: 'Måndag',
  tuesday: 'Tisdag',
  wednesday: 'Onsdag',
  thursday: 'Torsdag',
  friday: 'Fredag',
  saturday: 'Lördag',
  sunday: 'Söndag',
}

export interface BusinessHoursInterval {
  opensAt: string
  closesAt: string
}

export type BusinessHours = Record<Weekday, BusinessHoursInterval[]>

export interface LocationCreateRequest {
  name: string
  address: string
  email: string
  phoneNumber: string
  timezone: string
  businessHours: BusinessHours
  bookingDurationHours: number
  gracePeriodHours: number
}

/** Kortgaranti (backend shared/guarantee.py). Avgifter i kr per person. */
export interface GuaranteePolicy {
  enabled: boolean
  /** Kort krävs från den här sällskapsstorleken (1 = alltid). */
  minPartySize: number
  noShowFeePerPerson: number
  lateCancelFeePerPerson: number
  cancelCutoffHours: number
}

/** Matbeställning (backend shared/orders.py). */
export interface OrderingPolicy {
  enabled: boolean
  /** Beställ online, hämta på restaurangen (det enda sättet; beställning vid bordet är borttagen). */
  pickup: boolean
  /** Beräknad tillagningstid som gästen ser (5-180 min). */
  prepMinutes: number
  /** Sista beställning så här många minuter före stängning (0-120). */
  lastOrderMinutes: number
}

/** Avvikande dag (backend shared/booking_rules.py). */
export type SpecialDayKind = 'closed' | 'closed_hours' | 'hours' | 'no_online'

export interface SpecialDay {
  date: string
  kind: SpecialDayKind
  /** Kind 'hours': öppettiderna. Kind 'closed_hours': de FULLBOKADE tiderna (bara onlinegäster stoppas). */
  intervals?: BusinessHoursInterval[]
  /** Visas för gästerna, högst 80 tecken. */
  note?: string
}

/** Vilka sällskap ett bord erbjuds online (utan regel: halva platserna uppåt - alla). */
export interface TableRule {
  minParty: number
  maxParty: number
  online: boolean
}

/** Bord som gäster får boka tillsammans online. */
export interface TableCombination {
  tableIds: string[]
  minParty: number
  maxParty: number
}

export interface Location
  extends Omit<LocationCreateRequest, 'email' | 'phoneNumber'> {
  guarantee?: GuaranteePolicy
  ordering?: OrderingPolicy
  /** Beställningar pausade till (ISO, satt av personalen). */
  orderingPausedUntil?: string
  maxPartySizeOnline?: number
  /** Statistik: timmen middagen börjar ("15:00" när den inte är satt). */
  lunchUntil?: string
  specialDays?: SpecialDay[]
  tableRules?: Record<string, TableRule>
  tableCombinations?: TableCombination[]
  /** Bokningstid per starttid; saknas = bookingDurationHours, ingen förlängning. */
  bookingTimeRules?: BookingTimeRules
  locationId: string
  createdBy: string
  createdAt: string
  /** Saknas bara på äldre platser som skapades innan kontaktfälten fanns. */
  email?: string
  phoneNumber?: string
  /** Sätts av API:t vid en faktisk ändring; en no-op PUT lämnar dem orörda. */
  updatedBy?: string
  updatedAt?: string
}

const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const PHONE_PATTERN = /^\+[1-9]\d{7,14}$/

export function emptyBusinessHours(): BusinessHours {
  return {
    monday: [],
    tuesday: [],
    wednesday: [],
    thursday: [],
    friday: [],
    saturday: [],
    sunday: [],
  }
}

export function validateName(name: string): string | null {
  return name.trim() ? null : 'Skriv platsens namn, till exempel Bistro Nord Söder.'
}

export function validateAddress(address: string): string | null {
  return address.trim() ? null : 'Skriv platsens adress, till exempel Storgatan 1, 111 22 Stockholm.'
}

export function validateEmail(email: string): string | null {
  return EMAIL_PATTERN.test(email.trim()) ? null : 'E-postadressen ser fel ut. Skriv den så här: namn@exempel.se.'
}

export function validatePhoneNumber(phone: string): string | null {
  return PHONE_PATTERN.test(phone.trim())
    ? null
    : 'Telefonnumret ser fel ut. Skriv det med +46 och utan mellanslag, till exempel +46701234567.'
}

export function validateTimezone(timezone: string): string | null {
  // Fullständig IANA-validering (som Pythons zoneinfo) görs på servern - här
  // stoppar vi bara tomma/uppenbart trasiga värden innan ett onödigt anrop.
  return timezone.trim() ? null : 'Välj en tidszon, till exempel Europe/Stockholm.'
}

export function validateBookingDuration(hours: number): string | null {
  if (!Number.isFinite(hours) || hours <= 0) {
    return 'Bokningens längd saknas. Skriv till exempel 2 timmar.'
  }
  return null
}

export function validateGracePeriod(hours: number): string | null {
  if (!Number.isFinite(hours) || hours < 0.25 || hours > 1) {
    return 'Väntetiden för sena gäster ska vara 15 till 60 minuter. Välj till exempel 15 minuter.'
  }
  return null
}

/**
 * Stänger passet efter midnatt? En stängningstid före öppningstiden (eller
 * 00:00) betyder nästa dag: Lördag 18:00-02:00 stänger söndag 02:00. Samma
 * regel som servern (application shared/booking_rules.py). Bara när båda
 * tiderna är hela HH:MM: ett tomt eller halvskrivet fält är inte natt.
 */
export function isOvernight({ opensAt, closesAt }: BusinessHoursInterval): boolean {
  if (!TIME_PATTERN.test(opensAt) || !TIME_PATTERN.test(closesAt)) return false
  return closesAt < opensAt || closesAt === '00:00'
}

/** Slutet inom öppningsdagen: "24:00" när passet går över midnatt. */
function endOnDay(interval: BusinessHoursInterval): string {
  return isOvernight(interval) ? '24:00' : interval.closesAt
}

/**
 * Validerar en dags intervall: giltig tid, olika öppnings- och
 * stängningstid, inget överlapp. Bara dagens sista pass får gå över midnatt.
 */
export function validateDayIntervals(
  day: Weekday,
  intervals: BusinessHoursInterval[],
): string | null {
  const name = DAY_LABEL[day]
  for (const { opensAt, closesAt } of intervals) {
    if (!TIME_PATTERN.test(opensAt) || !TIME_PATTERN.test(closesAt)) {
      return `${name}: skriv tiderna som timmar och minuter, till exempel 11:30.`
    }
    if (opensAt === closesAt) {
      return `${name}: öppnar och stänger på samma tid. Ändra en av tiderna.`
    }
  }
  const sorted = [...intervals].sort((a, b) => a.opensAt.localeCompare(b.opensAt))
  for (let i = 1; i < sorted.length; i++) {
    if (endOnDay(sorted[i - 1]) > sorted[i].opensAt) {
      return `${name}: tiderna får inte överlappa varandra.`
    }
  }
  return null
}

export function validateBusinessHours(hours: BusinessHours): string | null {
  for (const day of WEEKDAYS) {
    const error = validateDayIntervals(day, hours[day])
    if (error) return error
  }
  // Det som går efter midnatt får inte krocka med nästa dags första pass.
  for (let i = 0; i < WEEKDAYS.length; i++) {
    const day = WEEKDAYS[i]
    const next = WEEKDAYS[(i + 1) % WEEKDAYS.length]
    const firstNext = [...hours[next]].sort((a, b) => a.opensAt.localeCompare(b.opensAt))[0]
    for (const interval of hours[day]) {
      if (isOvernight(interval) && firstNext && interval.closesAt > firstNext.opensAt) {
        return `${DAY_LABEL[day]}: tiden efter midnatt (till ${interval.closesAt}) krockar med ${DAY_LABEL[next].toLowerCase()}ens första tid (${firstNext.opensAt}).`
      }
    }
  }
  return null
}

/**
 * Mappar API:ts { error: string } + statuskod till svenska meddelanden.
 * Statuskoden bevaras (felet förblir en ApiError) så att anropare kan
 * reagera på t.ex. 404 - "platsen finns inte" är ett tillstånd att hantera,
 * inte bara en text att visa (se location.ts som rensar döda id:n).
 */
function toFriendlyLocationError(err: unknown): Error {
  if (!(err instanceof ApiError)) {
    return err instanceof Error ? err : new Error('Något gick fel hos Booqy. Försök igen om en stund.')
  }

  // offline, utloggad, pausat konto, för många försök: samma text överallt
  if (err.status === 0 || err.status === 429 || (err.status === 403 && err.code !== 'forbidden')) {
    return new ApiError(err.status, commonError(err), { code: err.code })
  }

  switch (err.status) {
    case 400:
      return new ApiError(
        400,
        /^gracePeriodHours must be shorter/.test(err.message)
          ? 'Väntetiden för sena gäster är för lång. Den måste vara kortare än den kortaste bokningen, se Bokningstid.'
          : commonError(err, 'Platsen sparades inte.', {}, LOCATION_FIELDS),
        { code: err.code, field: err.field },
      )
    case 401:
      return new ApiError(401, 'Du har loggats ut. Logga in igen och gör om det du höll på med.')
    case 403:
      return new ApiError(403, 'Ditt konto får inte göra det här. Be restaurangens ägare om hjälp.')
    case 404:
      return new ApiError(404, 'Platsen finns inte längre. Någon har nog tagit bort den.')
    case 409:
      return new ApiError(409, 'Platsen sparades inte, för den krockade med en annan plats. Spara igen.')
    case 501:
      return new ApiError(501, `Den här delen är inte klar hos Booqy än. ${BOOQY_FAULT}`)
    case 503:
      return new ApiError(
        503,
        `Booqy svarar inte just nu. ${BOOQY_FAULT}`,
      )
    default:
      return new ApiError(err.status, commonError(err, 'Något gick fel med platsen.'), { code: err.code })
  }
}

const LOCATION_FIELDS: Record<string, string> = {
  name: 'namnet', address: 'adressen', bookingDurationHours: 'bokningstiden', street: 'gatuadressen', postalCode: 'postnumret', city: 'orten',
  phoneNumber: 'telefonnumret', email: 'e-postadressen', businessHours: 'öppettiderna',
  specialDays: 'avvikande dagar', gracePeriodHours: 'grace period', bookingRules: 'bokningsreglerna',
  tableRules: 'bordsreglerna', notifications: 'aviseringarna', cancellationPolicy: 'avbokningsreglerna',
  ordering: 'beställningsinställningarna', timezone: 'tidszonen', website: 'webbadressen',
}

async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    throw toFriendlyLocationError(err)
  }
}

/**
 * GET /locations - hela platskatalogen. Kräver owner_user/super_user, så
 * personal får 403 här och måste hitta sin plats på annat sätt.
 *
 * Systemet driftsätts med en instans per kund, så listan innehåller i
 * praktiken exakt en plats: restaurangen det här systemet tillhör.
 */
export function listLocations(): Promise<Location[]> {
  return call(async () => {
    const res = await apiFetch<{ items?: Location[] }>('/locations')
    return res.items ?? []
  })
}

export function createLocation(input: LocationCreateRequest): Promise<Location> {
  return call(() =>
    apiFetch<Location>('/locations', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  )
}

/**
 * En skrivning gör en pågående läsning gammal: glöm den före och efter, så en
 * läsning efter sparandet aldrig delar ett svar från före det.
 */
async function afterWrite<T>(locationId: string, write: () => Promise<T>): Promise<T> {
  forgetInflight(`location:${locationId}`)
  try {
    return await write()
  } finally {
    forgetInflight(`location:${locationId}`)
  }
}

/** Samtidiga läsningar av samma plats (flera kort på inställningssidan) blir ett anrop. */
export function getLocation(locationId: string): Promise<Location> {
  return dedupe(`location:${locationId}`, () =>
    call(() => apiFetch<Location>(`/locations/${encodeURIComponent(locationId)}`)),
  )
}

/** Partiell uppdatering - skicka bara de fält som faktiskt ändrats. */
export type LocationUpdate = Partial<LocationCreateRequest> & {
  /** null tar bort policyn. */
  guarantee?: GuaranteePolicy | null
  ordering?: OrderingPolicy | null
  maxPartySizeOnline?: number | null
  /** null = standard (15:00). */
  lunchUntil?: string | null
  /** null (eller []) tar bort dem. */
  specialDays?: SpecialDay[] | null
  tableRules?: Record<string, TableRule> | null
  tableCombinations?: TableCombination[] | null
  bookingTimeRules?: BookingTimeRules | null
}

export function updateLocation(
  locationId: string,
  updates: LocationUpdate,
): Promise<Location> {
  return afterWrite(locationId, () =>
    call(() =>
      apiFetch<Location>(`/locations/${encodeURIComponent(locationId)}`, {
        method: 'PUT',
        body: JSON.stringify(updates),
      }),
    ),
  )
}

/**
 * Räknar ut vilka fält som skiljer sig mot den sparade platsen. API:t kräver
 * minst ett fält, så en tom diff ska aldrig skickas - anroparen kan skilja
 * "inget ändrat" från ett riktigt anrop.
 */
export function locationChanges(
  original: LocationCreateRequest,
  next: LocationCreateRequest,
  // Booqy-support får inte skicka e-post (och servern kräver telefon och e-post ihop): contact false lämnar båda.
  opts: { contact?: boolean } = {},
): LocationUpdate {
  const updates: LocationUpdate = {}
  if (original.name !== next.name) updates.name = next.name
  if (original.address !== next.address) updates.address = next.address
  // Servern kräver båda kontaktfälten tillsammans så fort ett av dem skickas
  // (annars kan en äldre plats utan kontaktuppgifter inte uppdateras) - så
  // de diffas och skickas alltid ihop, aldrig var för sig.
  if (opts.contact !== false && (original.email !== next.email || original.phoneNumber !== next.phoneNumber)) {
    updates.email = next.email
    updates.phoneNumber = next.phoneNumber
  }
  if (original.timezone !== next.timezone) updates.timezone = next.timezone
  if (original.bookingDurationHours !== next.bookingDurationHours) {
    updates.bookingDurationHours = next.bookingDurationHours
  }
  if (original.gracePeriodHours !== next.gracePeriodHours) {
    updates.gracePeriodHours = next.gracePeriodHours
  }
  if (
    JSON.stringify(original.businessHours) !== JSON.stringify(next.businessHours)
  ) {
    updates.businessHours = next.businessHours
  }
  return updates
}
