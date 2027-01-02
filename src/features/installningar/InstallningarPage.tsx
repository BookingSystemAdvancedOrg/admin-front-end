import { canOpen } from '../../shared/access'
import { ApiError } from '../../shared/api'
import { stable } from '../../shared/dirtyForm'
import { goToError } from '../../shared/useFormCheck'
import { useDirtyBranches } from '../../shared/unsaved'
import { errorText } from '../../shared/errors'
import { useEffect, useRef, useState } from 'react'
import { sameData, useLiveRefresh } from '../../shared/live'
import { ChangedNote } from '../../shared/ChangedNote'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'
import { AdminTopbar } from '../../shared/AdminTopbar'
import { InfoTooltip } from '../../shared/InfoTooltip'
import {
  DEFAULT_BOOKING_DURATION_HOURS,
  DEFAULT_GRACE_PERIOD_HOURS,
  DEFAULT_TIMEZONE,
  EMPTY_BUSINESS_HOURS,
  EMPTY_PROFILE,
} from './data'
import type { RestaurantProfile } from './data'
import { CancellationPolicyCard } from './CancellationPolicyCard'
import { InsightsSettingsCard } from './InsightsSettingsCard'
import { StaffAccessCard } from './StaffAccessCard'
import { NotificationsCard } from './NotificationsCard'
import { OrderingCard } from './OrderingCard'
import { PrivacyCard } from './PrivacyCard'
import { PrinterCard } from './PrinterCard'
import { PaymentsCard } from './PaymentsCard'
import { SpecialDaysCard } from './SpecialDaysCard'
import { SaveBar } from '../../shared/SaveBar'
import { useDirtyForm } from '../../shared/dirtyForm'
import { TableRulesCard } from './TableRulesCard'
import { BookingTimeCard } from './BookingTimeCard'
import { BusinessHoursEditor } from './BusinessHoursEditor'
import { BokforingCard } from './BokforingCard'
import { AppearanceCard } from './AppearanceCard'
import { DesktopAppCard } from './DesktopAppCard'
import { PlanCard } from './PlanCard'
import { BooqyAccessCard } from './BooqyAccessCard'
import { useSupport } from '../../shared/support'
import { useFirstLoad } from '../../shared/useFirstLoad'
import {
  createLocation,
  getLocation,
  locationChanges,
  updateLocation,
  validateAddress,
  validateBookingDuration,
  validateBusinessHours,
  validateDayIntervals,
  DAY_LABEL,
  WEEKDAYS,
  validateEmail,
  validateGracePeriod,
  validateName as validateLocationName,
  validatePhoneNumber,
  validateTimezone,
} from './locationApi'
import type { BusinessHours, Location, LocationCreateRequest, Weekday } from './locationApi'
import {
  clearLocationSummaryCache,
  resolveLocationId,
  useLocationId,
} from '../../shared/location'
import { hasFeature, useTenant } from '../../shared/tenant'
import { Slot } from '../../shared/slots'
import { PhoneInput } from '../../shared/PhoneInput'
import { ErrorNote } from '../../shared/ErrorNote'
import { Select } from '../../shared/Select'
import { useTheme } from '../../shared/theme'
import { useSound } from '../../shared/press'
import { NAV_GROUPS, navVisible, requestPageAction } from '../../shared/nav'
import type { NavItem } from '../../shared/nav'
import { BranchHead, BranchPager, SettingsField, SettingsTreeNav, SettingsTreePage, useQuietCardTitle, useViewFocus } from './SettingsTreeView'
import type { VisibleTree } from './SettingsTreeView'
import { buildApples } from './settingsApples'
import { LEAVES, TREES, branchVisible, fold, isBranch, isTree, leafVisible, searchPages, treeOf } from './settingsTree'
import type { BranchId, Leaf, TreeId } from './settingsTree'


/**
 * Figma: admin-installningar-page (43:2).
 *
 * Restaurangprofil är kopplad mot det riktiga /locations-API:t: första
 * "Spara ändringar" skapar platsen (POST /locations) och minns dess ID
 * lokalt, därefter uppdaterar den platsen (PUT /locations/{id}) med bara
 * de fält som faktiskt ändrats. Plats-ID:t är också det layout-editorn
 * behöver för att kunna spara.
 *
 * Personalen hanteras på egen sida (/personal, features/personal).
 *
 * Betalningar visar restaurangens riktiga Stripe-status (GET /tenant) och
 * öppnar Stripes onboarding. Avbokningspolicyn (kortgaranti, avgifter för
 * uteblivna gäster och sen avbokning) sparas per plats.
 *
 * Personal (staff_user) ser sin plats men kan inte ändra den eller hantera
 * andra användare - de rutterna är bara för ägare.
 */
/** Det sidan visar: fältet (alla träd), ett träd eller en gren. */
type View = { kind: 'field' } | { kind: 'tree'; tree: TreeId } | { kind: 'branch'; branch: BranchId }

/** #gren eller #träd ur adressen; fältet utan (eller med okänd) hash. */
function viewFromHash(hash: string): View {
  const id = hash.replace(/^#/, '')
  if (isBranch(id)) return { kind: 'branch', branch: id }
  if (isTree(id)) return { kind: 'tree', tree: id }
  return { kind: 'field' }
}

/** Återkomster utifrån utan hash (Stripe, kortet, Google, ?flik=gren) öppnar sin gren. */
function branchFromQuery(params: URLSearchParams): BranchId | null {
  const flik = params.get('flik')
  if (flik && isBranch(flik)) return flik
  if (params.get('stripe')) return 'betalningar'
  if (params.get('kort')) return 'abonnemang'
  if (params.get('google') === '1') return 'google'
  return null
}

/** Grenar som ritas bara medan de är öppna; de andra ligger kvar (dolda) när de väl öppnats. */
const ONLY_WHILE_OPEN: BranchId[] = ['utseende', 'skrivbordsappen']

/** Fält i Spara ändringar och grenen där de står (för att leda dit vid fel). */
const HOURS_BRANCH: BranchId = 'dagar'

type ProfileField = 'name' | 'address' | 'email' | 'phoneNumber' | 'gracePeriodHours'
const PROFILE_FIELDS: ProfileField[] = ['name', 'address', 'email', 'phoneNumber', 'gracePeriodHours']
type FieldKey = ProfileField | Weekday
const FIELD_LABELS = { name: 'namnet', address: 'adressen', email: 'e-postadressen', phoneNumber: 'telefonnumret', gracePeriodHours: 'väntetiden', businessHours: 'öppettiderna' }

/** Alla fel i formuläret, fält för fält (en dag är ett fält). */
function formFaults(v: LocationCreateRequest): Partial<Record<FieldKey, string>> {
  const all: Partial<Record<FieldKey, string | null>> = {
    name: validateLocationName(v.name),
    address: validateAddress(v.address),
    email: validateEmail(v.email ?? '') && 'Skriv e-posten så här: namn@exempel.se.',
    phoneNumber: validatePhoneNumber(v.phoneNumber ?? ''),
    gracePeriodHours: validateGracePeriod(v.gracePeriodHours ?? 0),
  }
  for (const day of WEEKDAYS) all[day] = validateDayIntervals(day, v.businessHours[day])
  // Krock över midnatt: felet börjar med dagens namn.
  const across = WEEKDAYS.some((d) => all[d]) ? null : validateBusinessHours(v.businessHours)
  const at = across ? WEEKDAYS.find((d) => across.startsWith(DAY_LABEL[d])) : undefined
  if (at) all[at] = across
  return Object.fromEntries(Object.entries(all).filter(([, text]) => text)) as Partial<Record<FieldKey, string>>
}

/** Fältet serverns fel gäller ("businessHours.monday[0]" blir måndagen). */
function serverKey(field: string | undefined): FieldKey | undefined {
  if (!field) return undefined
  if (field.startsWith('businessHours')) return WEEKDAYS.find((d) => field.includes(d))
  return PROFILE_FIELDS.find((k) => field === k)
}

/** Grace period i 5-minuterssteg. Bokningslängden ställs in i kortet Bokningstid. */
const GRACE_MINUTES = [15, 20, 25, 30, 35, 40, 45, 50, 55, 60]

/** Spara innan platsens uppgifter har hämtats: inget skickas. */
const NOT_LOADED = 'Platsens sparade uppgifter kunde inte hämtas än. Sidan försöker igen av sig själv; spara igen om en stund.'

/** Ett äldre värde utanför 15-60 min (t.ex. 0) visas som närmaste val och sparas så vid nästa spara. */
function clampGraceHours(hours: number): number {
  const minutes = Math.round((Number.isFinite(hours) ? hours : 0) * 12) * 5
  return Math.min(60, Math.max(15, minutes)) / 60
}

export default function InstallningarPage() {
  const { sub } = useAuth()
  const navigate = useNavigate()
  const { tenant, refresh: refreshTenant } = useTenant()
  const [searchParams] = useSearchParams()
  // Stripe-återkomsten läses en gång: adressen byts när man går vidare på sidan.
  const [stripeReturn] = useState(() => searchParams.get('stripe'))
  // Länkar (och guiden) öppnar en gren via #gren i adressen; fältet utan.
  const { hash, search, state: navState } = useLocation()
  const view = viewFromHash(hash)
  const branch = view.kind === 'branch' ? view.branch : null
  useEffect(() => {
    // Personalen har flyttat till en egen sida; gamla länkar leds dit.
    if (hash === '#personal') navigate('/personal', { replace: true })
    else if (!hash) {
      const fromQuery = branchFromQuery(new URLSearchParams(search))
      if (fromQuery) navigate({ search, hash: `#${fromQuery}` }, { replace: true })
    }
  }, [hash, search, navigate])
  /** Till en gren, ett träd eller fältet (null). Bakåt i webbläsaren går tillbaka. */
  function go(to: BranchId | TreeId | null) {
    navigate(to ? { hash: `#${to}` } : { hash: '' })
    // Ny vy: börja överst, utan att rycka om den redan syns.
    const top = document.querySelector('.settings-main')?.getBoundingClientRect().top ?? 0
    if (top < 0) window.scrollTo({ top: window.scrollY + top - 16, behavior: reducedMotion() ? 'auto' : 'smooth' })
  }
  // Grenar hämtar först när de öppnas och ligger sedan kvar (dolda), så
  // osparade ändringar inte försvinner när man går till en annan gren.
  const opened = useRef(new Set<BranchId>())
  if (branch) opened.current.add(branch)
  const mounted = (b: BranchId) => opened.current.has(b) && (!ONLY_WHILE_OPEN.includes(b) || branch === b)
  // Ett blad från sökningen: lyses upp när grenen har ritats.
  const [pendingLeaf, setPendingLeaf] = useState<Leaf | null>(null)
  // ⌘K kan peka på ett blad (state.leaf): samma upplysning som sökningen.
  useEffect(() => {
    const want = (navState as { leaf?: unknown } | null)?.leaf
    const leaf = typeof want === 'string' ? LEAVES.find((l) => l.label === want && l.branch === branch) : undefined
    if (leaf) setPendingLeaf(leaf)
  }, [navState, branch])
  useEffect(() => {
    if (!pendingLeaf || branch !== pendingLeaf.branch) return
    return highlightLeaf(pendingLeaf, () => setPendingLeaf(null))
  }, [pendingLeaf, branch])
  const [profile, setProfile] = useState<RestaurantProfile>(EMPTY_PROFILE)
  const [timezone, setTimezone] = useState(DEFAULT_TIMEZONE)
  const [businessHours, setBusinessHours] =
    useState<BusinessHours>(EMPTY_BUSINESS_HOURS)
  const [bookingDurationHours, setBookingDurationHours] = useState(
    DEFAULT_BOOKING_DURATION_HOURS,
  )
  const [gracePeriodHours, setGracePeriodHours] = useState(
    DEFAULT_GRACE_PERIOD_HOURS,
  )
  // Lagras i timmar i API:t; väljs i minuter.
  const graceMinutes = Math.round(gracePeriodHours * 60)
  // Plats-ID:t kan saknas i den här webbläsaren även när platsen finns i
  // databasen - hooken letar då upp det via användarlistan.
  const { locationId, setLocationId, resolving: resolvingLocation } =
    useLocationId(sub)
  const [locationError, setLocationError] = useState<string | null>(null)
  const [savingLocation, setSavingLocation] = useState(false)
  // Senast sparade värden, för att kunna skicka bara det som ändrats i PUT:en.
  const [savedLocation, setSavedLocation] = useState<LocationCreateRequest | null>(
    null,
  )

  const [saved, setSaved] = useState(false)
  // Spara-raden: formuläret mot det sparade (eller startvärdena för en ny plats).
  const [blank] = useState<LocationCreateRequest>(() => ({
    name: '', address: '', email: '', phoneNumber: '', timezone: DEFAULT_TIMEZONE,
    businessHours: EMPTY_BUSINESS_HOURS, bookingDurationHours: DEFAULT_BOOKING_DURATION_HOURS, gracePeriodHours: DEFAULT_GRACE_PERIOD_HOURS,
  }))
  // Kortgarantin och beställningen ur samma hämtning: äpplena på fältet.
  const [locExtra, setLocExtra] = useState<Pick<Location, 'guarantee' | 'ordering'> | null>(null)

  // Rollen kommer från servern (GET /tenant), inte från klientens tolkning
  // av tokenens grupper.
  const isOwner = tenant?.role === 'owner_user'
  // Booqy-support: får ändra uppgifterna men inte kontaktfälten (e-post och telefon) eller skapa plats.
  const support = useSupport()

  // En plats är redan skapad - hämta den riktiga datan. Går det inte försöker
  // sidan igen av sig själv (useFirstLoad) tills uppgifterna kommit.
  const [loadError, setLoadError] = useState<string | null>(null)
  const failedFor = useRef<string | null>(null)
  const { retry: retryLoad } = useFirstLoad(
    locationId,
    getLocation,
    (loc, id) => {
      // Kom svaret först efter ett fel kan du redan ha skrivit: det står kvar.
      const late = failedFor.current === id
      failedFor.current = null
      /** Serverns värde, utom i ett fält du hunnit ändra från startvärdet. */
      const keep = <V,>(mine: V, initial: V, theirs: V) => (late && !sameData(mine, initial) ? mine : theirs)
      setLoadError(null)
      setLocationError((e) => (e === NOT_LOADED ? null : e))
      setLocExtra({ guarantee: loc.guarantee, ordering: loc.ordering })
      setProfile((prev) => ({
        ...prev,
        name: keep(prev.name, EMPTY_PROFILE.name, loc.name),
        address: keep(prev.address, EMPTY_PROFILE.address, loc.address),
        phone: keep(prev.phone, EMPTY_PROFILE.phone, loc.phoneNumber ?? ''),
        email: keep(prev.email, EMPTY_PROFILE.email, loc.email ?? ''),
      }))
      setTimezone((v) => keep(v, DEFAULT_TIMEZONE, loc.timezone))
      setBusinessHours((v) => keep(v, EMPTY_BUSINESS_HOURS, loc.businessHours))
      setBookingDurationHours((v) => keep(v, DEFAULT_BOOKING_DURATION_HOURS, loc.bookingDurationHours ?? DEFAULT_BOOKING_DURATION_HOURS))
      setGracePeriodHours((v) => keep(v, DEFAULT_GRACE_PERIOD_HOURS, clampGraceHours(loc.gracePeriodHours ?? DEFAULT_GRACE_PERIOD_HOURS)))
      setSavedLocation({
        name: loc.name,
        address: loc.address,
        email: loc.email ?? '',
        phoneNumber: loc.phoneNumber ?? '',
        timezone: loc.timezone,
        businessHours: loc.businessHours,
        bookingDurationHours: loc.bookingDurationHours,
        gracePeriodHours: loc.gracePeriodHours,
      })
    },
    (err) => {
      failedFor.current = locationId
      setLoadError(errorText(err, 'Platsen kunde inte visas.'))
    },
  )
  /** Felet ur hämtningen, med Försök igen; sparfelet har sin egen ruta. */
  const loadNote = <ErrorNote text={loadError} onRetry={retryLoad} alwaysRetry />

  // Levande: ändrar en kollega eller en annan enhet platsen syns det av sig
  // självt. Fält du inte rört följer med; fält du ändrat står kvar och får en
  // rad med det andra värdet.
  const [drift, setDrift] = useState<Partial<LocationCreateRequest>>({})
  useLiveRefresh(async () => {
    if (!locationId || !savedLocation) return
    const loc = await getLocation(locationId)
    setLocExtra((prev) => (sameData(prev, { guarantee: loc.guarantee, ordering: loc.ordering }) ? prev : { guarantee: loc.guarantee, ordering: loc.ordering }))
    const next: LocationCreateRequest = {
      name: loc.name, address: loc.address, email: loc.email ?? '', phoneNumber: loc.phoneNumber ?? '', timezone: loc.timezone,
      businessHours: loc.businessHours, bookingDurationHours: loc.bookingDurationHours, gracePeriodHours: loc.gracePeriodHours,
    }
    if (sameData(next, savedLocation)) return
    const current: LocationCreateRequest = {
      name: profile.name, address: profile.address, email: profile.email, phoneNumber: profile.phone, timezone,
      businessHours, bookingDurationHours, gracePeriodHours,
    }
    const notes: Partial<LocationCreateRequest> = {}
    for (const k of Object.keys(next) as (keyof LocationCreateRequest)[]) {
      if (sameData(next[k], savedLocation[k])) continue
      if (!sameData(current[k], savedLocation[k])) {
        if (!sameData(current[k], next[k])) (notes as Record<string, unknown>)[k] = next[k]
        continue
      }
      // Orört fält: ta det nya värdet.
      if (k === 'name' || k === 'address' || k === 'email') setProfile((p) => ({ ...p, [k]: next[k] }))
      else if (k === 'phoneNumber') setProfile((p) => ({ ...p, phone: next.phoneNumber ?? '' }))
      else if (k === 'timezone') setTimezone(next.timezone)
      else if (k === 'businessHours') setBusinessHours(next.businessHours)
      else if (k === 'bookingDurationHours') setBookingDurationHours(next.bookingDurationHours ?? DEFAULT_BOOKING_DURATION_HOURS)
      else if (k === 'gracePeriodHours') setGracePeriodHours(clampGraceHours(next.gracePeriodHours ?? DEFAULT_GRACE_PERIOD_HOURS))
    }
    setSavedLocation(next)
    setDrift((d) => ({ ...d, ...notes }))
  }, { enabled: Boolean(locationId) && savedLocation !== null && !savingLocation })
  /** Raden under ett fält du ändrat som också ändrats på annat håll. */
  const driftNote = (k: 'name' | 'address' | 'email' | 'phoneNumber', mine: string, use: (v: string) => void) => {
    const v = drift[k]
    return typeof v === 'string' && v !== mine
      ? <ChangedNote value={v} onUse={() => { use(v); setDrift((d) => ({ ...d, [k]: undefined })) }} />
      : null
  }

  const locationDirty = useDirtyForm<LocationCreateRequest>(
    {
      name: profile.name, address: profile.address, email: profile.email, phoneNumber: profile.phone, timezone,
      businessHours, bookingDurationHours, gracePeriodHours,
    },
    savedLocation ?? (locationId || resolvingLocation ? null : blank),
  )
  const current: LocationCreateRequest = {
    name: profile.name, address: profile.address, email: profile.email, phoneNumber: profile.phone, timezone,
    businessHours, bookingDurationHours, gracePeriodHours,
  }
  // Vilken av de två grenarna som är ändrad (pricken i trädet).
  const before = savedLocation ?? blank
  const hoursDirty = !sameData(businessHours, before.businessHours)
  const profileDirty = stable({ ...current, businessHours: null }) !== stable({ ...before, businessHours: null })
  const dirtyBranches = new Set(useDirtyBranches() as BranchId[])

  // Felen vid sina fält: de som fanns vid senaste Spara, tills de är rättade.
  const [flagged, setFlagged] = useState<FieldKey[]>([])
  const [serverFault, setServerFault] = useState<{ key: FieldKey; text: string; value: string } | null>(null)
  const [rejected, setRejected] = useState(false)
  const valueOf = (key: FieldKey) => stable(key in businessHours ? businessHours[key as Weekday] : current[key as ProfileField])
  const faults = formFaults(current)
  // En sparad plats kan sakna e-post och telefon: orörda skickas de inte, så de stoppar inget annat.
  if (savedLocation && current.email === savedLocation.email && current.phoneNumber === savedLocation.phoneNumber) {
    delete faults.email
    delete faults.phoneNumber
  }
  const errors: Partial<Record<FieldKey, string>> = {}
  for (const key of flagged) if (faults[key]) errors[key] = faults[key]
  if (serverFault && serverFault.value === valueOf(serverFault.key)) errors[serverFault.key] = serverFault.text
  const invalid = (key: ProfileField) => (errors[key] ? { 'aria-invalid': true as const, 'aria-describedby': `rp-error-${key}` } : {})
  const errorUnder = (key: ProfileField) =>
    errors[key] ? <p id={`rp-error-${key}`} className="field-error">{errors[key]}</p> : null

  // Till felet i grenen där det står, också när samma fel kommer en gång till.
  const errorAt = useRef<BranchId | null>(null)
  const [attempt, setAttempt] = useState(0)
  function showError(at: BranchId) {
    errorAt.current = at
    setRejected(true)
    setAttempt((n) => n + 1)
    if (branch !== at) go(at)
  }
  function discardLocation() {
    const s = savedLocation ?? blank
    setProfile({ name: s.name, address: s.address, email: s.email ?? '', phone: s.phoneNumber ?? '' })
    setTimezone(s.timezone)
    setBusinessHours(s.businessHours)
    setBookingDurationHours(s.bookingDurationHours ?? DEFAULT_BOOKING_DURATION_HOURS)
    setGracePeriodHours(clampGraceHours(s.gracePeriodHours ?? DEFAULT_GRACE_PERIOD_HOURS))
    setLocationError(null)
    setDrift({})
    setFlagged([])
    setServerFault(null)
    setRejected(false)
  }
  const locationSaveBar = (at: 'profil' | 'dagar') => (
    <SaveBar
      dirty={locationDirty}
      busy={savingLocation}
      label="Spara ändringar"
      onSave={() => void handleSaveAll()}
      onDiscard={discardLocation}
      notice={saved ? 'Sparat' : null}
      failed={rejected || Boolean(locationError)}
      disabled={resolvingLocation || !isOwner || (support !== null && !locationId)}
      title={isOwner ? undefined : 'Bara ägaren kan ändra restaurangens uppgifter'}
      branch={(at === 'profil' ? profileDirty : hoursDirty) ? at : undefined}
      tour={at === 'profil' ? 'settings-save' : undefined}
    />
  )

  function updateProfile(field: keyof RestaurantProfile, value: string) {
    setSaved(false)
    setProfile((prev) => ({ ...prev, [field]: value }))
  }

  async function handleSaveAll() {
    setSaved(false)
    setLocationError(null)

    // Spara-knappen är spärrad medan platsen letas upp, men gardera ändå -
    // en sparning utan känt plats-id hade skapat en dubblettplats.
    if (resolvingLocation) return

    setServerFault(null)
    setRejected(false)
    const wrong = Object.keys(faults) as FieldKey[]
    setFlagged(wrong)
    // Fel utan fält i formuläret står i rutan överst.
    const formFault = validateTimezone(timezone) ?? validateBookingDuration(bookingDurationHours)
    if (wrong.length || formFault) {
      setLocationError(formFault)
      const inProfile = Boolean(formFault) || wrong.some((k) => (PROFILE_FIELDS as string[]).includes(k))
      const inHours = wrong.some((k) => k in businessHours)
      // Har grenen du står i ett fel: stanna där.
      const here = (branch === 'profil' && inProfile) || (branch === 'dagar' && inHours)
      showError(here ? (branch as BranchId) : inProfile ? 'profil' : HOURS_BRANCH)
      return
    }

    const values: LocationCreateRequest = {
      name: profile.name.trim(),
      address: profile.address.trim(),
      email: profile.email.trim(),
      phoneNumber: profile.phone.trim(),
      timezone: timezone.trim(),
      businessHours,
      bookingDurationHours,
      gracePeriodHours,
    }

    setSavingLocation(true)
    try {
      if (locationId) {
        if (!savedLocation) {
          // Platsen finns men uppgifterna kunde inte hämtas - att ramla ner
          // i skapa-grenen här var det som gav dubblettplatser förr.
          setLocationError(NOT_LOADED)
          return
        }
        // API:t kräver minst ett fält i uppdateringen, så en tom diff får
        // aldrig skickas iväg.
        const updates = locationChanges(savedLocation, values, { contact: !support })
        if (Object.keys(updates).length === 0) {
          setSaved(true)
          return
        }
        await updateLocation(locationId, updates)
        setSavedLocation(values)
        setDrift({})
      } else {
        // Sista koll mot servern innan något skapas: har restaurangen redan
        // en plats (t.ex. sparad från en annan enhet) ska den återanvändas,
        // aldrig dubbleras.
        const existing = await resolveLocationId(sub)
        if (existing) {
          setLocationId(existing)
          setLocationError(
            'Restaurangen har redan en sparad plats - uppgifterna hämtas nu. ' +
              'Kontrollera dem och spara igen.',
          )
          return
        }
        const created = await createLocation(values)
        setLocationId(created.locationId)
        setSavedLocation(values)
      }
      // Skalets namn/adress är cachade - töm så sidebar och topbar visar
      // de nya uppgifterna direkt i stället för de gamla.
      clearLocationSummaryCache()
      setSaved(true)
    } catch (err) {
      const text = errorText(err, 'Platsen sparades inte.', {}, FIELD_LABELS)
      const key = serverKey(err instanceof ApiError ? err.field : undefined)
      if (key) {
        setServerFault({ key, text, value: valueOf(key) })
        showError(key in businessHours ? HOURS_BRANCH : 'profil')
      } else {
        setLocationError(text)
        setRejected(true)
      }
    } finally {
      setSavingLocation(false)
    }
  }


  const visible = (b: BranchId) => branchVisible(b, tenant)
  const leafOk = (l: Leaf) => leafVisible(l, tenant)
  // Personalen som följer en länk till en ägargren (#bokforing m.fl.) hamnar på fältet.
  useEffect(() => {
    if (tenant && branch && !branchVisible(branch, tenant)) navigate({ hash: '' }, { replace: true })
  }, [branch, tenant, navigate])
  const showPersonal = navVisible(NAV_GROUPS.flatMap((g) => g.items).find((n) => n.to === '/personal') as NavItem, tenant)
  const trees: VisibleTree[] = TREES.map((t) => ({
    ...t,
    branches: t.branches.filter(visible),
    personalLink: t.id === 'personalen' && showPersonal,
  })).filter((t) => t.branches.length > 0 || t.personalLink)
  const order = trees.flatMap((t) => t.branches)
  const currentTree = branch ? treeOf(branch).id : view.kind === 'tree' ? view.tree : null
  const shownTree = view.kind === 'tree' ? trees.find((t) => t.id === view.tree) : undefined

  // Äpplena: det viktigaste per träd, ur det sidan redan har hämtat.
  const { theme } = useTheme()
  const [sound] = useSound()
  // Booqy-support ser inga Stripe-uppgifter (alla falska): inget "väntar på Stripe" då.
  const stripeReady = Boolean(tenant?.stripe.chargesEnabled) || Boolean(tenant?.support)
  const allApples = buildApples({
    tenant,
    isOwner,
    noLocation: !locationId && !resolvingLocation,
    hours: savedLocation ? businessHours : null,
    locExtra,
    theme,
    sound,
  })
  // Inget äpple för en gren som inte syns (t.ex. Kortgaranti utan bordsbokning).
  const apples = Object.fromEntries(
    Object.entries(allApples).map(([tree, list]) => [tree, list?.filter((a) => visible(a.branch))]),
  ) as typeof allApples
  // Fokus följer vyn (rubriken, eller kortet/raden man kom från).
  const body = useRef<HTMLDivElement>(null)
  useViewFocus(hash.replace(/^#/, ''), body)
  // Efter useViewFocus, så att felets fält behåller fokus även när grenen byts.
  useEffect(() => {
    if (!errorAt.current || branch !== errorAt.current) return
    const root = body.current?.querySelector(`.settings-branch[data-branch="${errorAt.current}"]`)
    errorAt.current = null
    if (root) goToError(root)
  }, [attempt, branch])
  useQuietCardTitle(branch, body)

  const pane = (b: BranchId) => ({ className: 'settings-branch', 'data-branch': b, hidden: branch !== b })

  return (
    <>
      <AdminTopbar
        title="Inställningar"
      />
      <main className="admin-main settings-main" data-view={view.kind}>
        <SettingsTreeNav
          trees={trees}
          current={branch}
          currentTree={currentTree}
          onBranch={go}
          onPersonal={() => navigate('/personal')}
          unsaved={dirtyBranches}
        />
        <div className="settings-body" ref={body}>
          {view.kind === 'field' && (
            <SettingsField
              leafOk={leafOk}
              trees={trees}
              apples={apples}
              visible={visible}
              onTree={go}
              onBranch={go}
              onLeaf={(leaf) => {
                setPendingLeaf(leaf)
                go(leaf.branch)
              }}
              onPersonal={() => navigate('/personal')}
              unsaved={dirtyBranches}
              pages={(q) => searchPages(q, tenant)}
              onPage={(page) => {
                if (page.action) requestPageAction(page.action)
                navigate(page.to)
              }}
            />
          )}
          {shownTree && (
            <SettingsTreePage
              tree={shownTree}
              apples={apples[shownTree.id] ?? []}
              onField={() => go(null)}
              onBranch={go}
              onPersonal={() => navigate('/personal')}
              unsaved={dirtyBranches}
            />
          )}
          {branch && <BranchHead key={branch} branch={branch} onField={() => go(null)} onTree={go} unsaved={dirtyBranches} />}

          {/* Grenar döljs (hidden) i stället för att tas bort - osparade ändringar ligger kvar. */}
          <div {...pane('profil')}>
            <section className="admin-card table-card settings-profile-card" data-help="settings:profil:InstallningarPage">
              <div className="card-head">
                <div>
                  <h2 className="card-title">Restaurangprofil</h2>
                  <p className="cell-muted">
                    {resolvingLocation
                      ? 'Letar efter restaurangens plats…'
                      : locationId
                        ? isOwner
                          ? null
                          : 'Bara ägaren kan ändra.'
                        : isOwner
                          ? 'Ingen plats än. Fyll i och spara.'
                          : 'Ingen plats än. Fråga ägaren.'}
                  </p>
                </div>
              </div>
              {loadNote}
              {locationError && <ErrorNote text={locationError} className="form-error settings-form-error" />}
              <div className="form-grid">
                <div className="form-field">
                  <label htmlFor="rp-name">Namn</label>
                  <input
                    id="rp-name"
                    {...invalid('name')}
                    value={profile.name}
                    onChange={(e) => updateProfile('name', e.target.value)}
                  />
                  {errorUnder('name')}
                  {driftNote('name', profile.name, (v) => updateProfile('name', v))}
                </div>
                <div className="form-field">
                  <label htmlFor="rp-phone">Telefon</label>
                  <PhoneInput id="rp-phone" value={profile.phone} onChange={(v) => updateProfile('phone', v)} disabled={support !== null} {...invalid('phoneNumber')} />
                  {errorUnder('phoneNumber')}
                  {driftNote('phoneNumber', profile.phone, (v) => updateProfile('phone', v))}
                </div>
                <div className="form-field">
                  <label htmlFor="rp-address">Adress</label>
                  <input
                    id="rp-address"
                    {...invalid('address')}
                    value={profile.address}
                    onChange={(e) => updateProfile('address', e.target.value)}
                  />
                  {errorUnder('address')}
                  {driftNote('address', profile.address, (v) => updateProfile('address', v))}
                </div>
                <div className="form-field">
                  <label htmlFor="rp-email">E-post</label>
                  <input
                    id="rp-email"
                    {...invalid('email')}
                    type="email"
                    disabled={support !== null}
                    value={profile.email}
                    onChange={(e) => updateProfile('email', e.target.value)}
                  />
                  {errorUnder('email')}
                  {driftNote('email', profile.email, (v) => updateProfile('email', v))}
                </div>
                <div className="form-field">
                  <span className="form-field-label-row">
                    <label htmlFor="rp-grace">Väntetid för sena gäster (minuter)</label>
                    <InfoTooltip label="Väntetid för sena gäster (minuter)">
                      Hur länge bordet hålls om gästen är sen. Därefter blir bordet
                      ledigt igen.
                    </InfoTooltip>
                  </span>
                  <Select
                    id="rp-grace"
                    {...invalid('gracePeriodHours')}
                    value={graceMinutes}
                    onChange={(e) => {
                      setSaved(false)
                      setGracePeriodHours(Number(e.target.value) / 60)
                    }}
                  >
                    {GRACE_MINUTES.map((m) => (
                      <option key={m} value={m}>
                        {m} min
                      </option>
                    ))}
                  </Select>
                  {errorUnder('gracePeriodHours')}
                </div>
              </div>
              {isOwner && locationSaveBar('profil')}
            </section>
          </div>

          <div {...pane('dagar')}>
            <section className="admin-card table-card" data-help="settings:dagar:BusinessHoursEditor">
              <div className="card-head">
                <div className="title-info">
                  <h2 className="card-title">Öppettider</h2>
                  <InfoTooltip label="Öppettider">
                  Har ni öppet efter midnatt? Ange stängningstiden som vanligt, t.ex. lördag 18:00-02:00. Passet räknas då in på natten till söndag.
                  </InfoTooltip>
                </div>
              </div>
              {loadNote}
              {locationError && <ErrorNote text={locationError} className="form-error settings-form-error" />}
              {drift.businessHours && !sameData(drift.businessHours, businessHours) ? (
                <ChangedNote onUse={() => {
                  setBusinessHours(drift.businessHours as BusinessHours)
                  setDrift((d) => ({ ...d, businessHours: undefined }))
                }} />
              ) : null}
              <div style={{ height: 8 }} />
              <BusinessHoursEditor
                value={businessHours}
                errors={errors}
                onChange={(next) => {
                  setSaved(false)
                  setBusinessHours(next)
                }}
              />
              {isOwner && locationSaveBar('dagar')}
            </section>
            <div className="settings-row" data-help="settings:dagar:SpecialDaysCard">
              <SpecialDaysCard key={locationId ?? 'none'} locationId={locationId} isOwner={isOwner} />
            </div>
          </div>

          {visible('bord') && mounted('bord') && (
            <div {...pane('bord')}>
              <div data-help="settings:bord:BookingTimeCard">
                <BookingTimeCard key={locationId ?? 'none'} locationId={locationId} isOwner={isOwner} />
              </div>
              <div className="settings-row" data-help="settings:bord:TableRulesCard">
                <TableRulesCard key={locationId ?? 'none'} locationId={locationId} isOwner={isOwner} />
              </div>
              {locationId && <Slot id="installningar.verksamhet.waitlist" props={{ locationId }} />}
            </div>
          )}

          {mounted('google') && visible('google') && (
            <div {...pane('google')}>
              {locationId ? (
                <div className="settings-row" data-help="settings:google:GoogleProfileCard">
                  <Slot id="installningar.verksamhet.google" props={{ locationId }} />
                </div>
              ) : (
                <section className="admin-card table-card">
                  <h2 className="card-title">Google-profil</h2>
                  <p className="cell-muted">Spara restaurangens profil först.</p>
                </section>
              )}
            </div>
          )}

          {mounted('notiser') && (
            <div {...pane('notiser')}>
              <div className="settings-row" data-help="settings:notiser:NotificationsCard">
                {tenant && (
                  <NotificationsCard
                    key={`${tenant.tenantId}:${JSON.stringify(tenant.notifications)}:${tenant.senderName ?? ''}`}
                    tenant={tenant}
                    isOwner={isOwner}
                  />
                )}
              </div>
            </div>
          )}

          {visible('avbokning') && mounted('avbokning') && (
            <div {...pane('avbokning')}>
              <div className="settings-row" data-help="settings:avbokning:CancellationPolicyCard">
                <CancellationPolicyCard
                  key={locationId ?? 'none'}
                  locationId={locationId}
                  isOwner={isOwner}
                  stripeReady={stripeReady}
                />
              </div>
            </div>
          )}

          {isOwner && visible('integritet') && mounted('integritet') && (
            <div {...pane('integritet')}>
              <div className="settings-row" data-help="settings:integritet:PrivacyCard">
                <PrivacyCard />
              </div>
            </div>
          )}

          {visible('bestallning') && mounted('bestallning') && (
            <div {...pane('bestallning')}>
              <div className="settings-row" data-help="settings:bestallning:OrderingCard">
                <OrderingCard
                  key={locationId ?? 'none'}
                  locationId={locationId}
                  isOwner={isOwner}
                  stripeReady={stripeReady}
                />
              </div>
            </div>
          )}

          {visible('skrivare') && mounted('skrivare') && (
            <div {...pane('skrivare')}>
              <div className="settings-row" data-help="settings:skrivare:PrinterCard">
                <PrinterCard key={locationId ?? 'none'} locationId={locationId} isOwner={isOwner}
                  canSetUp={canOpen(tenant, 'bestallningar')} />
              </div>
            </div>
          )}

          {tenant && isOwner && visible('abonnemang') && mounted('abonnemang') && (
            <div {...pane('abonnemang')}>
              <div className="settings-row" data-help="settings:abonnemang:PlanCard">
                <PlanCard tenant={tenant} />
              </div>
            </div>
          )}

          {visible('betalningar') && mounted('betalningar') && (
            <div {...pane('betalningar')}>
              <div className="settings-row" data-help="settings:betalningar:PaymentsCard">
                {tenant && (
                  <PaymentsCard
                    tenant={tenant}
                    isOwner={isOwner}
                    stripeReturn={stripeReturn}
                    onRefresh={refreshTenant}
                  />
                )}
              </div>
            </div>
          )}

          {isOwner && visible('bokforing') && mounted('bokforing') && (
            <div {...pane('bokforing')}>
              <div className="settings-row" data-help="settings:bokforing:BokforingCard">
                <Slot id="installningar.bokforing.sync" props={{}} />
                <BokforingCard
                  key={locationId ?? 'none'}
                  locationId={locationId}
                  giftCards={hasFeature(tenant, 'giftCards')}
                  catering={hasFeature(tenant, 'catering')}
                />
              </div>
            </div>
          )}

          {isOwner && tenant && visible('statistik') && mounted('statistik') && (
            <div {...pane('statistik')}>
              <div className="settings-row" data-help="settings:statistik:InsightsSettingsCard">
                <InsightsSettingsCard key={locationId ?? 'none'} locationId={locationId} />
              </div>
            </div>
          )}

          {isOwner && tenant && visible('behorighet') && mounted('behorighet') && (
            <div {...pane('behorighet')}>
              <div className="settings-row" data-help="settings:behorighet:StaffAccessCard">
                <StaffAccessCard tenant={tenant} />
              </div>
            </div>
          )}

          {visible('booqy') && mounted('booqy') && (
            <div {...pane('booqy')}>
              <div className="settings-row" data-help="settings:booqy:BooqyAccessCard">
                <BooqyAccessCard />
              </div>
            </div>
          )}

          {mounted('utseende') && (
            <div {...pane('utseende')}>
              <div className="settings-row" data-help="settings:utseende:AppearanceCard">
                <AppearanceCard />
              </div>
            </div>
          )}

          {mounted('skrivbordsappen') && (
            <div {...pane('skrivbordsappen')}>
              <div className="settings-row" data-help="settings:skrivbordsappen:DesktopAppCard">
                <DesktopAppCard />
              </div>
            </div>
          )}

          {branch && <BranchPager order={order} branch={branch} onBranch={go} />}
        </div>
      </main>
    </>
  )
}

function reducedMotion(): boolean {
  return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
}

/**
 * Lyser upp ett blad från sökningen: väntar tills grenen har ritat det
 * (kort som hämtar data), rullar dit och ger raden en ring en stund.
 */
function highlightLeaf(leaf: Leaf, done: () => void): () => void {
  const wants = (leaf.find ?? leaf.label).split('|').map(fold)
  const started = Date.now()
  let timer = 0
  let frame = 0
  const tick = () => {
    const root = document.querySelector(`.settings-branch[data-branch="${leaf.branch}"]`)
    const hit = root
      ? Array.from(root.querySelectorAll<HTMLElement>('h2, h3, h4, label, legend, .form-section-label, .appearance-title, .card-title, .switch-label, p, span, button'))
        .find((el) => {
          if (el.children.length >= 3) return false
          const text = fold((el.textContent ?? '').replace(/\s+/g, ' ').trim())
          return wants.some((w) => text.startsWith(w))
        })
      : undefined
    if (!hit) {
      if (Date.now() - started < 4000) frame = window.requestAnimationFrame(tick)
      else done()
      return
    }
    // Raden bladet står på; en kortrubrik lyser upp hela kortet.
    const card = hit.closest<HTMLElement>('.admin-card')
    const row = hit.closest<HTMLElement>('.form-field, .appearance-row, .toggle-row, .switch-row')
      ?? (hit.matches('h2, h3, .card-title') || hit.parentElement === card ? card : hit.parentElement)
      ?? hit
    row.scrollIntoView?.({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' })
    row.classList.add('stree-leaf-flash')
    timer = window.setTimeout(() => {
      row.classList.remove('stree-leaf-flash')
      done()
    }, 2400)
  }
  frame = window.requestAnimationFrame(tick)
  return () => {
    window.cancelAnimationFrame(frame)
    window.clearTimeout(timer)
  }
}
