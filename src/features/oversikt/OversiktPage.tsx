import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { sameData, useLiveRefresh } from '../../shared/live'
import type { CSSProperties } from 'react'
import { Num } from '../../shared/motion/Num'
import { ErrorNote } from '../../shared/ErrorNote'
import { booqyFaultText } from '../../shared/errors'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { MonthCard } from './MonthCard'
import { StatTile } from './StatTile'
import { AdminTopbar } from '../../shared/AdminTopbar'
import { currentLocation, hasFeature, useTenant } from '../../shared/tenant'
import { planAllows } from '../../shared/plan'
import { canOpen } from '../../shared/access'
import type { Area } from '../../shared/access'

import { getLocation } from '../installningar/locationApi'
import type { Location } from '../installningar/locationApi'
import {
  activeOrders,
  bookingsToday,
  clockIn,
  revenueToday,
  revenueUntil,
  stepsFromServer,
  todoQueue,
} from './overview'
import type { SetupStep } from './overview'
import { getSetup, skipSetupStep } from './setupApi'
import type { SetupChecklist } from './setupApi'
import { errorText } from '../../shared/errors'
import { kronor, listOrders } from '../bestallningar/ordersApi'
import { feedCatering, feedOrders } from '../../shared/orderAlert/store'
import type { Order } from '../bestallningar/ordersApi'
import { listRequests } from '../catering/cateringApi'
import type { RequestSummary } from '../catering/cateringApi'
import { getPrintStatus } from '../bestallningar/printApi'
import { ORDERS_PATH } from '../bestallningar/table-order/links'
import type { PrintStatus } from '../bestallningar/printApi'
import { tableNames } from '../../shared/tables'
import { useBookingLabels } from '../../shared/bookingTables'
import { TableLinks } from '../../shared/TableLinks'
import {
  ACTIVE_STATUSES,
  statusClass,
  statusLabel,
  listReservations,
  todayIn,
} from '../bokningar/bookingsApi'
import type { Reservation } from '../bokningar/bookingsApi'
import { SAMPLE_REVENUE_LAST_WEEK, SAMPLE_TABLE_LABELS, sampleData, sampleModeOn, setSampleMode } from './sample'
import { addDays } from '../statistik/stats'
import { trendOf } from '../../shared/trend'
import type { Trend } from '../../shared/trend'
import { Icon } from '../../shared/Icon'
import type { IconName } from '../../shared/Icon'
import { Disclosure } from '../../shared/Disclosure'
import { SkelRows } from '../../shared/Skeleton'
import './setup.css'
import './oversikt.css'
import { useHelpChatEnabled } from '../help/chatState'
import { useSupport } from '../../shared/support'
import { SetupStepItem } from './SetupStepItem'
import { setupProgress } from './setupProgress'
import { PeakMoment, PeakSuccess } from '../../shared/motion/PeakSuccess'

// Genvägskorten längst ned som länkar till de andra sidorna. Ägaren får
// Statistik i stället för "Se alla bokningar" (dagens bokningar har redan
// "Visa alla" ovanför).
// Länkar till en sida som inte ingår i planen visas inte (plan.ts).
const QUICK_LINKS: { to: string; icon: IconName; label: string; ownerOnly?: boolean; staffOnly?: boolean; area?: Area }[] = [
  { to: '/statistik?period=month', icon: 'chart', label: 'Månadens statistik', ownerOnly: true },
  { to: '/meny', icon: 'book', label: 'Hantera meny', area: 'meny' },
  { to: '/layout', icon: 'tool-floor', label: 'Redigera layout', area: 'layout' },
  { to: '/bokningar', icon: 'calendar', label: 'Se alla bokningar', staffOnly: true, area: 'bokningar' },
  { to: '/installningar', icon: 'gear', label: 'Inställningar' },
]

/** Kom igång-steg som handlar om pengar, avtal eller personalens konton: inte för Booqy-support. */
const SUPPORT_HIDDEN_STEPS: string[] = ['stripe', 'dpa', 'staff']

interface OverviewData {
  /** Platsen datan gäller - en annan plats betyder att ny data hämtas. */
  forLocation: string | null
  location: Location | null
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

const EMPTY: OverviewData = {
  forLocation: null,
  location: null,
  setup: null,
  today: null,
  orders: null,
  ordersLastWeek: null,
  catering: null,
  print: null,
}

/** Ett anrop som misslyckas ger `null` (okänt) i stället för att fälla sidan. */
function orNull<T>(promise: Promise<T>): Promise<T | null> {
  return promise.catch(() => null)
}

/**
 * Figma: admin-oversikt-page (36:165).
 *
 * Allt på sidan är restaurangens riktiga data för den valda platsen. Tidigare
 * visades påhittade bokningar och nyckeltal här - det ger en ny kund fel
 * bild av sin egen restaurang. Där backend ännu saknar data (bokningar)
 * står det uttryckligen i stället för att visa exempel.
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
  // Kommer man hit direkt efter att ha godkänt avtalet (AvtalPage) står en kvittens överst.
  const { state: navState, pathname: here } = useLocation()
  const navigate = useNavigate()
  const accepted = (navState as { dpaAccepted?: boolean; sitePublished?: boolean } | null) ?? null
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

  const fetchOverview = useCallback((locationId: string): Promise<OverviewData> => {
    // När hämtningen startade: ett svar som är äldre än ett larm tar inte bort dess rad.
    const startedAt = Date.now()
    return Promise.all([
      orNull(getLocation(locationId)),
      // Kom igång: servern avgör (samma regel som Booqy Console), bara för ägaren.
      isOwner ? orNull(getSetup()) : Promise.resolve(null),
      seeBookings ? orNull(listReservations(locationId, todayIn(timezoneSetting))) : Promise.resolve(null),
      hasOrdering ? orNull(listOrders(locationId)) : Promise.resolve(null),
      hasCatering ? orNull(listRequests(locationId)) : Promise.resolve(null),
      hasOrdering && !support ? orNull(listOrders(locationId, addDays(todayIn(timezoneSetting), -7))) : Promise.resolve(null),
      hasOrdering ? orNull(getPrintStatus(locationId)) : Promise.resolve(null),
    ]).then(([loc, setup, today, orders, catering, lastWeek, print]) => {
      // Samma lista som beställningslarmet: det som syns här larmar också (shared/orderAlert).
      if (orders) feedOrders(locationId, orders.orders, 'other', { startedAt })
      if (catering) feedCatering(locationId, catering, 'other', { startedAt })
      return {
        forLocation: locationId,
        location: loc,
        setup,
        today,
        orders: orders ? orders.orders : null,
        ordersLastWeek: lastWeek ? lastWeek.orders : null,
        catering,
        print,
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
        if (d.forLocation === locationIdRef.current) setFetched(d)
      })
      .finally(() => setRetrying(false))
  }
  // Levande: dagens bokningar, beställningar och förfrågningar uppdateras av sig själva.
  useLiveRefresh(async () => {
    if (!locationId) return
    const d = await fetchOverview(locationId)
    setFetched((prev) => (prev.forLocation === d.forLocation && !sameData(prev, d) ? d : prev))
  }, { enabled: Boolean(locationId) && !loading && !sample })

  const timezone = data.location?.timezone ?? location?.timezone ?? null
  // Kom igång: alltid restaurangens riktiga lista (även i exempelläget).
  const setup = fetched.setup
  // Steg som leder till en sida utanför planen (servern kan vara äldre) visas inte.
  const steps = isOwner ? stepsFromServer(setup, locationId).filter((s) => planAllows(s.to, tenant) && (!support || !SUPPORT_HIDDEN_STEPS.includes(s.id))) : []
  const remaining = steps.filter((s) => s.done === false).length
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
  // Kom igång (bara ägaren): direkt under nyckeltalen så länge något är kvar
  // (eller inte gick att kontrollera), längst ned som liten bekräftelse när
  // allt är klart. Nyckeltalen står alltid först: "hur går dagen, vad
  // behöver mig nu" ska synas utan att scrolla, även på telefonen.
  const setupFailed = isOwner && !loading && setup === null
  const setupIncomplete = isOwner && !loading && (setupFailed || steps.some((s) => s.done !== true))
  const setupComplete = isOwner && !loading && steps.length > 0 && steps.every((s) => s.done === true)

  const stepItem = (step: (typeof steps)[number]) => (
    <SetupStepItem key={step.id} step={step} askOn={askOn} onSkip={skip} busy={skipping !== null} />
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
  const todo = todoQueue(data.today, data.catering, sample ? null : data.print)

  const stats: {
    label: string
    value: string
    to: string
    tone?: 'attention'
    trend?: Trend
  }[] = [
    ...(seeBookings || hasOrdering || hasCatering
      ? [{
          label: 'Att hantera',
          value: todo ? String(todo.total) : '-',
          // Till det mest brådskande först.
          to: todo?.items[0]?.to ?? (seeBookings ? '/bokningar' : hasOrdering ? ORDERS_PATH : '/catering'),
          tone: todo && todo.total > 0 ? ('attention' as const) : undefined,
        }]
      : []),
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

  const acceptedNotice = accepted?.dpaAccepted ? (
    <div className="done-notice" role="status">
      <Icon name="check" size={18} />
      <span>
        Avtalet är godkänt.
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
        <div className="admin-main">
          {acceptedNotice}
          <section className="admin-card table-card">
            <h2 className="card-title">Välkommen{tenant ? `, ${tenant.name}` : ''}!</h2>
            {!isOwner && <p className="cell-muted">Ingen plats än. Fråga ägaren.</p>}
            {isOwner && (
              <Link className="card-link" to="/installningar">
                Till inställningar →
              </Link>
            )}
          </section>
        </div>
      </>
    )
  }

  return (
    <>
      <AdminTopbar title="Översikt" />
      <div className="admin-main">
        {sample && (
          <div className="sample-notice" role="status">
            <span className="sample-stamp">Exempel</span>
            <span>Exempeldata</span>
            <button type="button" className="link-action" onClick={() => chooseSample(false)}>
              Visa riktiga siffror
            </button>
          </div>
        )}
        {acceptedNotice}
        {stats.length > 0 && (
          <section className="stats-row" aria-label="Idag" style={{ '--stat-cols': stats.length } as CSSProperties}>
            {stats.map((stat, i) => (
              <StatTile key={stat.label} {...stat} loading={loading} index={i} />
            ))}
          </section>
        )}

        {setupIncomplete && (
          <section className="admin-card activity-card setup-card" aria-label="Kom igång" data-tour="getting-started">
            <div className="card-head">
              <div>
                <h2 className="card-title">Kom igång</h2>
              </div>
              {!setupFailed && (
                <span className="cell-muted">
                  {remaining === 0 ? 'Kunde inte kontrollera allt' : <><Num>{doneCount}</Num> av {steps.length} klara</>}
                </span>
              )}
            </div>
            {freshLabels.length > 0 && (
              <p className="setup-fresh">
                <PeakSuccess text={freshLabels.length === 1 ? `${freshLabels[0]}: klart` : `${freshLabels.length} steg klara`} />
              </p>
            )}
            {setupFailed
              ? <ErrorNote text={booqyFaultText('Kom igång kunde inte visas.')} onRetry={retryOverview} />
              : pendingList}
            {skipError && <ErrorNote text={skipError} />}
          </section>
        )}

        {seeBookings && <div className="oversikt-row">
          <section className="admin-card bookings-card" aria-label="Dagens bokningar">
            <div className="card-head">
              <h2 className="card-title">Dagens bokningar</h2>
              <Link className="card-link" to="/bokningar">
                Visa alla →
              </Link>
            </div>
            {todayActive && todayActive.length > 0 ? (
              <ul className="today-list">
                {todayActive.slice(0, 8).map((r) => (
                  <li key={r.reservationId}>
                    <span className="cell-strong">{r.startTime}</span>
                    <span>
                      {r.customerName || 'Gäst'} · <span className="keep-line"><Num>{r.partySize}</Num> pers ·</span> {sample ? tableNames(r.tableIds, SAMPLE_TABLE_LABELS as Map<string, string>) : <TableLinks ids={r.tableIds} labels={labelsFor(r)} date={r.date} />}
                    </span>
                    <span className={`status-badge ${statusClass(r)}`}>
                      {statusLabel(r)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : loading || retrying ? (
              <SkelRows n={3} cols={3} />
            ) : todayActive === null ? (
              <ErrorNote text={booqyFaultText('Dagens bokningar kunde inte visas.')} onRetry={retryOverview} />
            ) : (
              <p className="admin-empty">
                Inga bokningar idag.
                <button type="button" className="sample-offer" onClick={() => chooseSample(true)}>
                  Visa med exempeldata
                </button>
              </p>
            )}
            {todayActive && todayActive.length > 8 && (
              <Link className="card-link" to="/bokningar">
                + {todayActive.length - 8} till
              </Link>
            )}
          </section>

        </div>}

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

        <Disclosure title="Genvägar" className="ds-acc--line">
          <section className="quick-links-row" aria-label="Genvägar">
            {QUICK_LINKS.filter((link) => (link.ownerOnly ? isOwner : link.staffOnly ? !isOwner : true) && (!link.area || canOpen(tenant, link.area)) && planAllows(link.to, tenant)).map((link) => (
              <Link key={link.to + link.label} className="admin-card quick-link" to={link.to}>
                <span className="quick-link-label">
                  <span className="quick-link-icon" aria-hidden="true">
                    <Icon name={link.icon} size={20} />
                  </span>
                  {link.label}
                </span>
                <Icon name="arrow-right" size={18} className="quick-link-arrow" />
              </Link>
            ))}
          </section>
        </Disclosure>

        {setupComplete && progress.finished && !finishSeen && (
          <PeakMoment text="Kom igång är klart" sub="Restaurangen är redo för gäster" onDone={() => setFinishSeen(true)} />
        )}
        {setupComplete && (
          <details className="admin-card setup-card setup-card--done" data-tour="getting-started">
            <summary className="setup-done-summary">
              <span className="setup-check done" aria-hidden="true"><Icon name="check" size={14} /></span>
              <span>Kom igång: allt är klart</span>
              <span className="cell-muted setup-done-toggle">Visa stegen</span>
            </summary>
            <div className="setup-done-list">{setupList}</div>
          </details>
        )}
      </div>
    </>
  )
}
