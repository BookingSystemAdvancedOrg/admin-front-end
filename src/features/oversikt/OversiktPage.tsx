import { InstallCard } from '../appinstall/InstallGuide'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { sameData, useLiveRefresh } from '../../shared/live'
import type { CSSProperties } from 'react'
import { Num } from '../../shared/motion/Num'
import { ErrorNote } from '../../shared/ErrorNote'
import { NoLocation } from '../../shared/NoLocation'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { MonthCard } from './MonthCard'
import { StatTile } from '../../shared/motion/StatTile'
import { AdminTopbar } from '../../shared/AdminTopbar'
import { currentLocation, hasFeature, useTenant } from '../../shared/tenant'
import { planAllows } from '../../shared/plan'
import { canOpen } from '../../shared/access'

import {
  activeOrders,
  bookingsToday,
  clockIn,
  nextSetupStep,
  revenueToday,
  revenueUntil,
  stepsFromServer,
  todoQueue,
} from './overview'
import type { SetupStep } from './overview'
import { getSetup, skipSetupStep } from './setupApi'
import type { SetupChecklist } from './setupApi'
import { booqyFaultText, errorText } from '../../shared/errors'
import { kronor, listLate, listOrders } from '../bestallningar/ordersApi'
import { feedCatering, feedOrders } from '../../shared/orderAlert/store'
import type { Order } from '../bestallningar/ordersApi'
import { listRequests } from '../catering/cateringApi'
import type { RequestSummary } from '../catering/cateringApi'
import { getPrintStatus } from '../bestallningar/printApi'
import { ORDERS_PATH } from '../bestallningar/table-order/links'
import type { PrintStatus } from '../bestallningar/printApi'
import { useBookingLabels } from '../../shared/bookingTables'
import { NextGuests } from './NextGuests'
import { CtaButton } from '../../shared/CtaButton'
import { TodoTicket } from './TodoTicket'
import { useWaitingCallbacks } from '../../shared/callbacksStore'
import {
  ACTIVE_STATUSES,
  changeStatus,
  errorMessage,
  listReservations,
  todayIn,
} from '../bokningar/bookingsApi'
import type { Reservation } from '../bokningar/bookingsApi'
import { SAMPLE_REVENUE_LAST_WEEK, sampleData, sampleModeOn, setSampleMode } from './sample'
import { addDays } from '../statistik/stats'
import { trendOf } from '../../shared/trend'
import type { Trend } from '../../shared/trend'
import { Icon } from '../../shared/Icon'
import { SkelRows } from '../../shared/Skeleton'
import './setup.css'
import './oversikt.css'
import { useHelpChatEnabled } from '../help/chatState'
import { useSupport } from '../../shared/support'
import { LAYOUT_TOO_SMALL, useMedia } from '../../shared/useMedia'
import { SetupStepItem } from './SetupStepItem'
import { TwoStepReminder } from './TwoStepReminder'
import { setupProgress } from './setupProgress'
import { SmsNotice, SmsUsageLine } from '../../shared/smsUsage'
import { PeakMoment, PeakSuccess } from '../../shared/motion/PeakSuccess'

/** Kom igång-steg som handlar om pengar, avtal eller personalens konton: inte för Booqy-support. */
const SUPPORT_HIDDEN_STEPS: string[] = ['stripe', 'dpa', 'staff']

const LATE_EVERY_MS = 10 * 60_000

interface OverviewData {
  /** Platsen datan gäller - en annan plats betyder att ny data hämtas. */
  forLocation: string | null
  /** Platsens dag när datan hämtades (ÅÅÅÅ-MM-DD). */
  day: string | null
  /** Felet när dagens bokningar eller Kom igång inte gick att hämta (errorText avgör vem som gör något). */
  errors: { today?: unknown; setup?: unknown }
  /** Anropen som misslyckades (till skillnad från null för det som inte ingår). */
  failed: FetchedKey[]
  /** Kom igång från servern (alla platser); null = inte ägare eller kunde inte hämtas. */
  setup: SetupChecklist | null
  /** Dagens bokningar (alla statusar); null = kunde inte hämtas. */
  today: Reservation[] | null
  /** Dagens beställningar; null = saknas i planen eller kunde inte hämtas. */
  orders: Order[] | null
  /** Samma veckodag förra veckan, att jämföra dagens omsättning med. */
  ordersLastWeek: Order[] | null
  /** Cateringförfrågningar; null = saknas i planen eller kunde inte hämtas. */
  catering: RequestSummary[] | null
  /** Köksskrivarens läge; null = ingen beställning i planen eller kunde inte hämtas. */
  print: PrintStatus | null
}

type FetchedKey = 'setup' | 'today' | 'orders' | 'ordersLastWeek' | 'catering' | 'print'

/** Gäller bara sin egen dag: gårdagens siffror visas aldrig som dagens. */
const DAILY: FetchedKey[] = ['today', 'orders', 'ordersLastWeek']

/** En tyst omhämtning som delvis misslyckas behåller det som redan syns. */
function keepKnown(prev: OverviewData, next: OverviewData): OverviewData {
  const merged: OverviewData = { ...next, errors: { ...next.errors } }
  for (const key of next.failed) {
    if (prev[key] === null || (prev.day !== next.day && DAILY.includes(key))) continue
    Object.assign(merged, { [key]: prev[key] })
    if (key === 'today' || key === 'setup') delete merged.errors[key]
  }
  return merged
}

const EMPTY: OverviewData = {
  forLocation: null,
  day: null,
  errors: {},
  failed: [],
  setup: null,
  today: null,
  orders: null,
  ordersLastWeek: null,
  catering: null,
  print: null,
}

/** Felet som text: errors.ts avgör vem som gör något; utan känt fel är det Booqys. */
function faultText(error: unknown, action: string): string {
  return error === undefined ? booqyFaultText(action) : errorText(error, action)
}

/** Ett anrop som misslyckas ger `null` (okänt) i stället för att fälla sidan; felet sparas. */
type Settled<T> = { value: T | null; error?: unknown }
function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  return promise.then((value) => ({ value }), (error: unknown) => ({ value: null, error }))
}
const NONE: Promise<Settled<never>> = Promise.resolve({ value: null })

/**
 * Översikt: allt på sidan är restaurangens riktiga data för den valda platsen.
 *
 * Undantaget är exempelläget (sample.ts): den som vill se hur Översikten
 * ser ut en fullsatt kväll kan slå på det själv. Då byts dagens bokningar,
 * beställningar och cateringförfrågningar mot exempel, alla funktioner
 * visas, och en stämpel överst säger att siffrorna inte är riktiga.
 * Kom igång-listan och platsen är alltid de riktiga.
 */
export default function OversiktPage() {
  const tenantState = useTenant()
  const { tenant, locationId } = tenantState
  const location = currentLocation(tenantState)
  const isOwner = tenant?.role === 'owner_user'
  // Booqy-support: inga belopp, ingen Stripe, inget avtal och ingen personal i Kom igång.
  const support = useSupport() !== null
  // Fråga Booqy om ett steg: bara när assistenten är på för restaurangen.
  const askOn = useHelpChatEnabled()
  const smallScreen = useMedia(LAYOUT_TOO_SMALL)
  // Kommer man hit direkt efter att ha godkänt avtalet (AvtalPage) står en kvittens överst.
  const { state: navState, pathname: here } = useLocation()
  const navigate = useNavigate()
  const accepted = (navState as { dpaAccepted?: boolean; termsAccepted?: boolean } | null) ?? null
  const [fetched, setFetched] = useState<OverviewData>(EMPTY)
  const [sample, setSample] = useState(sampleModeOn)
  const chooseSample = (on: boolean) => {
    setSampleMode(on)
    setSample(on)
  }
  // Data för en annan plats än den valda visas aldrig, inte ens en stund.
  const loading = Boolean(locationId) && fetched.forLocation !== locationId
  const timezoneSetting = location?.timezone
  // Bara det som ingår i planen (även i exempelläget), och för personalen
  // bara de områden ägaren har gett dem (access.ts).
  const seeBookings = hasFeature(tenant, 'reservations') && (sample || canOpen(tenant, 'bokningar'))
  const hasOrdering = hasFeature(tenant, 'ordering') && (sample || canOpen(tenant, 'bestallningar'))
  const hasCatering = hasFeature(tenant, 'catering') && (sample || canOpen(tenant, 'catering'))
  const shown: OverviewData = loading
    ? EMPTY
    : sample
      ? { ...fetched, ...sampleData(todayIn(timezoneSetting)) }
      : fetched
  // Exemplet har allt: det som inte ingår i planen tas bort.
  const data: OverviewData = {
    ...shown,
    today: seeBookings ? shown.today : null,
    orders: hasOrdering ? shown.orders : null,
    ordersLastWeek: hasOrdering ? shown.ordersLastWeek : null,
    catering: hasCatering ? shown.catering : null,
    print: hasOrdering ? shown.print : null,
  }
  const { labelsFor } = useBookingLabels(sample ? null : locationId, data.today ?? [])
  const phoneOn = hasFeature(tenant, 'phoneAgent') && canOpen(tenant, 'telefon')
  const callbacks = useWaitingCallbacks(locationId, phoneOn && !sample)

  // Betalda för sent: sällan, så de hämtas för sig och bara då och då.
  const [late, setLate] = useState<{ key: string; count: number } | null>(null)
  const watchLate = hasOrdering && !support && !sample
  useEffect(() => {
    if (!locationId || !watchLate) return
    let cancelled = false
    const load = () =>
      void listLate(locationId)
        .then((list) => !cancelled && setLate({ key: locationId, count: list?.length ?? 0 }))
        .catch(() => undefined) // det senast kända står kvar
    load()
    const id = window.setInterval(load, LATE_EVERY_MS)
    return () => {
      cancelled = true
      window.clearInterval(id)
    }
  }, [locationId, watchLate])
  const lateCount = watchLate && late?.key === locationId ? late.count : 0

  const fetchOverview = useCallback((locationId: string): Promise<OverviewData> => {
    // När hämtningen startade: ett svar som är äldre än ett larm tar inte bort dess rad.
    const startedAt = Date.now()
    const day = todayIn(timezoneSetting)
    return Promise.all([
      // Kom igång: servern avgör (samma regel som Booqy Console), bara för ägaren.
      isOwner ? settle(getSetup()) : NONE,
      seeBookings ? settle(listReservations(locationId, day)) : NONE,
      hasOrdering ? settle(listOrders(locationId)) : NONE,
      hasCatering ? settle(listRequests(locationId)) : NONE,
      hasOrdering && !support ? settle(listOrders(locationId, addDays(day, -7))) : NONE,
      hasOrdering ? settle(getPrintStatus(locationId)) : NONE,
    ]).then(([setup, today, orders, catering, lastWeek, print]) => {
      // Samma lista som beställningslarmet: det som syns här larmar också (shared/orderAlert).
      if (orders.value) feedOrders(locationId, orders.value.orders, 'other', { startedAt })
      if (catering.value) feedCatering(locationId, catering.value, 'other', { startedAt })
      return {
        forLocation: locationId,
        day,
        errors: { today: today.error, setup: setup.error },
        failed: Object.entries({ setup, today, orders, ordersLastWeek: lastWeek, catering, print })
          .filter(([, result]) => 'error' in result)
          .map(([key]) => key as FetchedKey),
        setup: setup.value,
        today: today.value,
        orders: orders.value ? orders.value.orders : null,
        ordersLastWeek: lastWeek.value ? lastWeek.value.orders : null,
        catering: catering.value,
        print: print.value,
      }
    })
  },
  [isOwner, support, timezoneSetting, seeBookings, hasOrdering, hasCatering])

  useEffect(() => {
    if (!locationId) return
    let cancelled = false
    void fetchOverview(locationId).then((d) => {
      if (!cancelled) setFetched(d)
    })
    return () => {
      cancelled = true
    }
  }, [locationId, fetchOverview])
  // Försök igen i felrutan: hämta översikten på nytt.
  // Bara ett försök åt gången, och ett sent svar för en annan plats skriver aldrig över.
  const [retrying, setRetrying] = useState(false)
  const locationIdRef = useRef(locationId)
  useEffect(() => {
    locationIdRef.current = locationId
  }, [locationId])
  const retryOverview = () => {
    if (!locationId || retrying) return
    setRetrying(true)
    void fetchOverview(locationId)
      .then((d) => {
        // Går ett annat anrop fel den här gången behålls det som redan syns.
        if (d.forLocation === locationIdRef.current) setFetched((prev) => (prev.forLocation === d.forLocation ? keepKnown(prev, d) : d))
      })
      .finally(() => setRetrying(false))
  }
  // Klockan för "Sen 12 min" och vilka som fortfarande är på väg.
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 30_000)
    return () => window.clearInterval(id)
  }, [])

  // Anlänt direkt i listan. edits: ett svar som hämtades före ändringen skriver inte över den.
  const edits = useRef(0)
  const [arriving, setArriving] = useState<string | null>(null)
  const [justArrived, setJustArrived] = useState(false)
  // Felet hör till en viss gäst: det visas bara medan hen fortfarande står som bokad i listan.
  const [arriveError, setArriveError] = useState<{ id: string; text: string } | null>(null)
  useEffect(() => {
    if (!justArrived) return
    const id = window.setTimeout(() => setJustArrived(false), 700)
    return () => window.clearTimeout(id)
  }, [justArrived])
  const arrive = async (r: Reservation) => {
    if (!locationId || arriving) return
    setArriving(r.reservationId)
    setArriveError(null)
    try {
      const updated = await changeStatus(locationId, r.reservationId, 'arrived')
      edits.current += 1
      setJustArrived(true)
      setFetched((prev) => prev.today && { ...prev, today: prev.today.map((x) => (x.reservationId === updated.reservationId ? updated : x)) } || prev)
    } catch (err) {
      setArriveError({ id: r.reservationId, text: `${r.customerName || 'Gäst'}: ${errorMessage(err, 'Anlänt sparades inte.')}` })
    } finally {
      setArriving(null)
    }
  }

  // Levande: dagens bokningar, beställningar och förfrågningar uppdateras av sig själva.
  useLiveRefresh(async () => {
    if (!locationId) return
    const at = edits.current
    const d = await fetchOverview(locationId)
    setFetched((prev) => {
      if (prev.forLocation !== d.forLocation) return prev
      const next = keepKnown(prev, edits.current === at ? d : { ...d, today: prev.today })
      return sameData(prev, next) ? prev : next
    })
    // false = längre väntan till nästa försök.
    return d.failed.length === 0
  }, { enabled: Boolean(locationId) && !loading && !sample })

  const timezone = location?.timezone ?? null
  // Kom igång: alltid restaurangens riktiga lista (även i exempelläget).
  const setup = fetched.setup
  // Steg som leder till en sida utanför planen (servern kan vara äldre) visas inte.
  const steps = isOwner ? stepsFromServer(setup, locationId).filter((s) => planAllows(s.to, tenant) && (!support || !SUPPORT_HIDDEN_STEPS.includes(s.id))) : []
  // "Hoppa över" / "Ångra": servern svarar med hela listan, som ersätter den vi har.
  const [skipping, setSkipping] = useState<string | null>(null)
  const [skipError, setSkipError] = useState<string | null>(null)
  const skip = (step: SetupStep, skipped: boolean) => {
    if (skipping) return
    setSkipping(step.id)
    setSkipError(null)
    skipSetupStep(step.id, step.locationId, skipped)
      .then((next) => setFetched((prev) => (prev.forLocation === locationIdRef.current ? { ...prev, setup: next } : prev)))
      .catch((err) => setSkipError(errorText(err, skipped ? `${step.label} kunde inte hoppas över.` : 'Det gick inte att ångra.')))
      .finally(() => setSkipping(null))
  }
  // Kom igång (bara ägaren): under gästerna så länge något är kvar (eller inte
  // gick att kontrollera), längst ned som liten bekräftelse när allt är klart.
  const setupFailed = isOwner && !loading && setup === null
  const setupIncomplete = isOwner && !loading && (setupFailed || steps.some((s) => s.done !== true))
  const setupComplete = isOwner && !loading && steps.length > 0 && steps.every((s) => s.done === true)

  const stepItem = (step: (typeof steps)[number]) => (
    <SetupStepItem key={step.id} step={step} askOn={askOn} onSkip={skip} busy={skipping !== null} smallScreen={smallScreen} />
  )
  const setupList = steps.map(stepItem)
  // Medan något är kvar visas bara det som är kvar, så att dagens bokningar inte trycks ned.
  // Överhoppade steg står kvar (med Ångra) tills allt är klart; bara klara steg göms.
  const pendingList = steps.filter((s) => s.state !== 'done').map(stepItem)
  const doneCount = steps.filter((s) => s.done === true).length
  // Ett steg som blivit klart sedan förra besöket får en bock som ritas in;
  // hela listan klar får ögonblicket (PeakSuccess / PeakMoment).
  const progressSig = loading || !setup ? '' : steps.map((s) => `${s.id}:${s.state}`).join(',')
  const progress = useMemo(
    () => (progressSig ? setupProgress(`setup:${locationId ?? ''}`, steps) : { fresh: [], finished: false }),
    // steps följer progressSig
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [progressSig, locationId],
  )
  const freshLabels = steps.filter((s) => progress.fresh.includes(s.id)).map((s) => s.label)
  const [finishSeen, setFinishSeen] = useState(false)
  // En ny restaurang (ingen meny, ingen layout, inga bokningar eller beställningar) ser Kom igång först och öppen.
  const isNew = setupIncomplete && !sample
    && !(seeBookings && data.today === null) && !(hasOrdering && data.orders === null)
    && steps.some((s) => s.id === 'menu' && s.done === false)
    && steps.every((s) => s.id !== 'layout' || s.done === false)
    && !data.today?.length && !data.orders?.length
  // Den klara listan utfälld: först då frågas servern om tvåstegsinloggning.
  const [doneOpen, setDoneOpen] = useState(false)
  const [setupOpen, setSetupOpen] = useState<boolean | null>(null)
  const listOpen = setupOpen ?? isNew
  const nextStep = nextSetupStep(steps, smallScreen)

  const setupCard = setupIncomplete && (
    <section className="admin-card activity-card setup-card setup-card--open" aria-label="Kom igång" data-tour="getting-started">
      <div className="setup-bar">
        <h2 className="card-title">
          Kom igång{!setupFailed && <> <Num>{doneCount}</Num> av {steps.length}</>}
        </h2>
        {!setupFailed && !steps.some((s) => s.done === false) && <span className="cell-muted">Kunde inte kontrollera allt</span>}
        {!setupFailed && (
          <>
            <progress className="setup-progress" max={steps.length} value={doneCount} aria-label="Klara steg" />
            {nextStep && (
              <Link className={`btn ${isNew ? 'primary' : 'outline'} square setup-next`} to={nextStep.to}>
                {nextStep.label}
              </Link>
            )}
            <button type="button" className="link-action setup-all" aria-expanded={listOpen} onClick={() => setSetupOpen(!listOpen)}>
              {listOpen ? 'Dölj' : 'Visa alla'}
            </button>
          </>
        )}
      </div>
      {freshLabels.length > 0 && (
        <p className="setup-fresh">
          <PeakSuccess text={freshLabels.length === 1 ? `${freshLabels[0]}: klart` : `${freshLabels.length} steg klara`} />
        </p>
      )}
      {setupFailed ? (
        <ErrorNote text={faultText(fetched.errors.setup, 'Kom igång kunde inte visas.')} onRetry={retryOverview} />
      ) : (
        listOpen && <>{pendingList}{!support && <TwoStepReminder />}</>
      )}
      {skipError && <ErrorNote text={skipError} />}
    </section>
  )

  const todayActive = data.today
    ? data.today.filter((r) => ACTIVE_STATUSES.includes(r.status))
    : null

  // Nyckeltalen överst, i den ordning restaurangen tittar (docs/DASHBOARD.md):
  // det som väntar, dagens gäster, köket och sist pengarna. Varje ruta är en
  // länk dit man åtgärdar saken. Utan beställning i planen visas bara de två
  // första, i stället för två rutor med "ingår inte".
  const bookings = bookingsToday(data.today, clockIn(timezone))
  const revenue = revenueToday(data.orders)
  // Dagen hittills mot samma veckodag förra veckan fram till samma klockslag.
  const revenueBefore = sample ? SAMPLE_REVENUE_LAST_WEEK : revenueUntil(data.ordersLastWeek, clockIn(timezone), timezone)
  const inProgress = activeOrders(data.orders)
  const todo = todoQueue(data.today, data.catering, sample ? null : data.print, callbacks, lateCount)

  const stats: {
    label: string
    value: string
    to: string
    trend?: Trend
  }[] = [
    ...(seeBookings
      ? [{
          label: 'Bokningar idag',
          value: bookings ? String(bookings.count) : '-',
          to: '/bokningar',
        }]
      : []),
    ...(hasOrdering
      ? [
        {
          label: 'Aktiva beställningar',
          value: inProgress ? String(inProgress.count) : '-',
          to: ORDERS_PATH,
        },
        ...(support
          ? []
          : [{
              label: 'Dagens omsättning',
              value: revenue ? kronor(revenue.amount) : '-',
              to: ORDERS_PATH,
              trend: revenue ? trendOf(revenue.amount, revenueBefore, 'revenue', 'samma tid förra veckan') : undefined,
            }]),
        ]
      : []),
  ]

  const acceptedNotice = accepted?.dpaAccepted || accepted?.termsAccepted ? (
    <div className="done-notice" role="status">
      <Icon name="check" size={18} />
      <span>
        {accepted.dpaAccepted ? 'Avtalet är godkänt.' : 'Villkoren är godkända.'}
      </span>
      <button type="button" className="link-action" onClick={() => navigate(here, { replace: true, state: null })}>
        Stäng
      </button>
    </div>
  ) : null

  if (!locationId) {
    return (
      <>
        <AdminTopbar title="Översikt" />
        <main className="admin-main">
          {acceptedNotice}
          <NoLocation staff={!isOwner} />
        </main>
      </>
    )
  }

  return (
    <>
      <AdminTopbar
        title="Översikt"
        keepDate
        actions={seeBookings ? (
          <CtaButton label="Ny bokning" icon="plus" className="oversikt-new" onClick={() => navigate('/bokningar/ny')} />
        ) : undefined}
      />
      <main className="admin-main">
        {sample && (
          <div className="sample-notice" role="status">
            <span className="sample-stamp">Exempel</span>
            <button type="button" className="link-action" onClick={() => chooseSample(false)}>
              Visa riktiga siffror
            </button>
          </div>
        )}
        {acceptedNotice}
        {isOwner && !support && <SmsNotice usage={tenant?.smsUsage} />}
        {isNew && setupCard}
        {!loading && todo && todo.items.length > 0 && <TodoTicket items={todo.items} sample={sample} />}
        {stats.length > 0 && (
          <section className="stats-row oversikt-stats" aria-label="Idag" style={{ '--stat-cols': stats.length } as CSSProperties}>
            {stats.map((stat, i) => (
              <StatTile key={stat.label} {...stat} loading={loading} index={i} />
            ))}
          </section>
        )}
        <InstallCard />
        {seeBookings && (
          <NextGuests
            today={data.today}
            now={now}
            timeZone={timezone}
            labelsFor={labelsFor}
            sample={sample}
            busy={arriving !== null || justArrived}
            arriving={arriving}
            onOpen={(r) => navigate('/bokningar', { state: { open: r.reservationId } })}
            onArrive={(r) => void arrive(r)}
          >
            {arriveError && data.today?.some((r) => r.reservationId === arriveError.id && r.status === 'reserved') && <ErrorNote text={arriveError.text} />}
            {todayActive && todayActive.length > 0 ? null : loading || retrying ? (
              <SkelRows n={3} cols={3} />
            ) : todayActive === null ? (
              <ErrorNote text={faultText(data.errors.today, 'Dagens bokningar kunde inte visas.')} onRetry={retryOverview} />
            ) : (
              <p className="admin-empty">
                Inga bokningar idag.
                <button type="button" className="sample-offer" onClick={() => chooseSample(true)}>
                  Visa med exempeldata
                </button>
              </p>
            )}
          </NextGuests>
        )}

        {!isNew && setupCard}

        {isOwner && (seeBookings || hasOrdering || hasCatering) && (
          <MonthCard
            locationId={locationId}
            today={todayIn(timezoneSetting)}
            sample={sample}
            showRevenue={(hasOrdering || hasCatering) && !support}
            showBookings={seeBookings}
            showOrders={hasOrdering}
          />
        )}

        {isOwner && !support && tenant?.smsUsage && !loading && (
          <section className="admin-card sms-usage-card" aria-label="SMS i månaden">
            <SmsUsageLine usage={tenant.smsUsage} />
          </section>
        )}

        {setupComplete && progress.finished && !finishSeen && (
          <PeakMoment text="Kom igång är klart" sub="Restaurangen är redo för gäster" onDone={() => setFinishSeen(true)} />
        )}
        {setupComplete && (
          <details className="admin-card setup-card setup-card--done" data-tour="getting-started"
            onToggle={(e) => setDoneOpen(e.currentTarget.open)}>
            <summary className="setup-done-summary">
              <span className="setup-check done" aria-hidden="true"><Icon name="check" size={14} /></span>
              <span>Kom igång: allt är klart</span>
              <span className="cell-muted setup-done-toggle">Visa stegen</span>
            </summary>
            <div className="setup-done-list">{setupList}{doneOpen && !support && <TwoStepReminder />}</div>
          </details>
        )}
      </main>
    </>
  )
}
