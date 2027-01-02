import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { AdminTopbar } from '../../shared/AdminTopbar'
import { Disclosure } from '../../shared/Disclosure'
import { busyEnd, busyStart } from '../../shared/motion/busy'
import { formatDay } from '../../shared/dates'
import { isApiConfigured } from '../../shared/api'
import { TrendBadge } from '../../shared/TrendBadge'
import { trendOf } from '../../shared/trend'
import type { TrendMetric } from '../../shared/trend'
import { STATISTIK_OPEN_KEY_PREFIX } from '../../shared/storageRegistry'
import { canSeeInsights, currentLocation, useTenant } from '../../shared/tenant'
import { planAllows } from '../../shared/plan'
import { Slot } from '../../shared/slots'
import { todayIn } from '../bokningar/bookingsApi'
import { channelLabel } from '../marknadsforing/marketingApi'
import { sampleModeOn, setSampleMode } from '../oversikt/sample'
import { BarChart, ColumnChart, Heatmap, Ring } from './charts'
import {
  CHANNELS,
  COMPARES,
  LEAD_LABELS,
  MAX_DAYS,
  SERVICES,
  SIZE_LABELS,
  STATS_REFRESH_MS,
  WEEKDAY_LABELS,
  activeFilterCount,
  compareLabel,
  csvFileName,
  dishesCsv,
  filtersFrom,
  filtersToParams,
  hourLabel,
  leadSoonPct,
  presetRange,
  signals,
  toCsv,
} from './insights'
import type { Filters, InsightsResponse } from './insights'
import { fetchInsights, insightsQuery } from './insightsApi'
import { sampleInsights } from './insightsSample'
import { UpcomingCard, WeeklyCards, useOverview } from './Overview'
import { Card, Tile } from './parts'
import { PeriodBar, useCompact } from './PeriodBar'
import { UNIT_WORD, groupDays, groupUnit } from './weeks'
import { useLiveRefresh } from '../../shared/live'
import { useSupport } from '../../shared/support'
import { addDays, daysBetween, deltaPct, fmtDecimal, fmtInt, fmtKr, fmtPct, insightTitle } from './stats'
import './statistik.css'
import { DateInput } from '../../shared/DateInput'
import { SkelBlock, SkelBox, SkelCard, SkelPage } from '../../shared/Skeleton'
import { InfoTooltip } from '../../shared/InfoTooltip'
import { ErrorNote } from '../../shared/ErrorNote'
import { booqyFaultText } from '../../shared/errors'
import { Select } from '../../shared/Select'

/**
 * Statistik: svaret först. Periodraden, sex nyckeltal, Omsättning (eller
 * Gäster per dag), Att göra, de kommande sju dagarna och sedan hopfällda
 * avsnitt: gäster, beläggning, meny, catering, hemsidan. Vilka avsnitt som
 * är utfällda minns sidan per användare.
 *
 * Ett anrop (GET /insights) räknar hela perioden och jämförelsen på
 * servern, även ett helt år. Filtren står i adressen, så en länk, ett
 * bokmärke och en omladdning visar samma sak; utan loc följer sidan
 * sidomenyns plats. Ägaren ser allt; personalen ser sin plats utan belopp
 * när ägaren tillåter det (Inställningar, Ekonomi, Statistik). I exempelläget
 * och lokalt utan API visas en påhittad restaurang.
 */

interface Loaded {
  key: string
  /** Plats, exempel och roll: bara inom samma får gamla siffror stå kvar. */
  scope: string
  data: InsightsResponse
}

function readOpen(key: string): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export default function StatistikPage() {
  const tenantState = useTenant()
  const { tenant, locationId } = tenantState
  const location = currentLocation(tenantState)
  const isOwner = tenant?.role === 'owner_user'
  // Booqy-support ser inga belopp, även om demodata skulle ha dem.
  const support = useSupport() !== null
  const seesMoney = isOwner && !support
  const allowed = canSeeInsights(tenant)
  const features = tenant?.entitlements.features ?? {}
  const locations = tenant?.locations ?? []
  const multi = isOwner && locations.length > 1
  // Utan ?loc följer sidan platsen som är vald i sidomenyn.
  const defaultLocation = locationId ?? ''
  const [sample, setSample] = useState(sampleModeOn)
  const chooseSample = (on: boolean) => {
    setSampleMode(on)
    setSample(on)
  }
  const today = todayIn(location?.timezone ?? null)
  const [params, setParams] = useSearchParams()
  const parsed = filtersFrom(params, today, defaultLocation)
  // Bokningskanal filtrerar bara bokningar: utan bokningar i planen finns inget filter (och en gammal ?channel= gäller inte).
  const f: Filters = {
    ...parsed,
    channel: features.reservations ? parsed.channel : 'all',
    locationId: multi ? parsed.locationId : defaultLocation,
  }
  const compact = useCompact()
  const setFilters = (next: Partial<Filters>) => {
    const merged = { ...f, ...next }
    if (next.preset && next.preset !== 'custom') Object.assign(merged, presetRange(next.preset, today))
    // Ett nytt val hämtar på nytt: ett gammalt fel för samma val ska inte blinka förbi.
    setErrorKey(null)
    setParams(filtersToParams(merged, defaultLocation), { replace: true })
  }
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [errorKey, setErrorKey] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  // Utfällda avsnitt, per användare i den här webbläsaren.
  const openKey = `${STATISTIK_OPEN_KEY_PREFIX}${tenantState.sub ?? 'du'}`
  const [open, setOpen] = useState<string[]>(() => readOpen(openKey))
  const toggle = (id: string) => (isOpen: boolean) => {
    setOpen((prev) => {
      const next = isOpen ? [...new Set([...prev, id])] : prev.filter((x) => x !== id)
      try {
        localStorage.setItem(openKey, JSON.stringify(next))
      } catch {
        // privat läge eller full lagring: valet gäller bara nu
      }
      return next
    })
  }
  const offline = !isApiConfigured()
  const showSample = sample || offline
  const scope = `${f.locationId}|${showSample ? 'sample' : 'live'}|${seesMoney ? 'o' : 's'}`
  const key = `${insightsQuery(f)}|${scope}`

  const { from, to, service, channel, compare } = f
  const target = f.locationId
  // Exemplet räknas direkt i webbläsaren; bara riktiga siffror hämtas.
  const sampleName = target === 'all' ? 'Alla platser' : (locations.find((l) => l.locationId === target)?.name ?? 'Exempelrestaurangen')
  const sampleData =
    showSample && allowed && target
      ? sampleInsights({ preset: 'custom', from, to, locationId: target, service, channel, compare }, today, seesMoney, sampleName)
      : null

  // Når perioden idag räknas den om efter varje ändring, när fliken syns igen och varje minut.
  useLiveRefresh(() => setTick((n) => n + 1), { enabled: allowed && !showSample && to >= today, everyMs: STATS_REFRESH_MS })

  const overview = useOverview({
    locationId: target,
    today,
    money: seesMoney,
    sample: showSample,
    sampleName,
    enabled: allowed && Boolean(target) && Boolean(features.reservations),
  })

  // Siffror som redan står framme ligger kvar (dämpade) medan de nya hämtas.
  const keeping = !showSample && loaded !== null && loaded.scope === scope && loaded.key !== key

  useEffect(() => {
    if (!allowed || !target || showSample) return
    let cancelled = false
    let ok = false
    if (keeping) busyStart()
    fetchInsights({ from, to, locationId: target, service, channel, compare }, { fresh: tick > 0 })
      .then((data) => {
        ok = true
        if (cancelled) return
        setLoaded({ key, scope, data })
        setErrorKey(null)
      })
      .catch(() => {
        if (cancelled) return
        setErrorKey(key)
        setLoaded((l) => (l?.key === key ? l : null))
      })
      .finally(() => keeping && busyEnd(ok || cancelled))
    return () => {
      cancelled = true
    }
    // keeping och scope följer key
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick, allowed, showSample, target, from, to, service, channel, compare])

  if (!allowed) {
    return (
      <>
        <AdminTopbar title="Statistik" />
        <main className="admin-main">
          <section className="admin-card table-card tenant-notice">
            <h2 className="card-title">Bara för ägaren</h2>
          </section>
        </main>
      </>
    )
  }

  if (!locationId) {
    return (
      <>
        <AdminTopbar title="Statistik" />
        <main className="admin-main">
          <section className="admin-card table-card tenant-notice">
            <h2 className="card-title">Ingen plats än</h2>
            <Link className="card-link" to="/installningar">
              Till inställningar →
            </Link>
          </section>
        </main>
      </>
    )
  }

  const failed = !showSample && errorKey === key && loaded?.key !== key
  const ready = sampleData ?? (failed ? null : loaded?.scope === scope ? loaded.data : null)
  const stale = keeping && ready !== null
  const error = failed || overview.failed
  const retry = () => {
    setErrorKey(null)
    setTick((n) => n + 1)
    overview.retry()
  }
  const s = ready?.current ?? null
  const p = ready?.previous ?? null
  const money = seesMoney && (ready?.money ?? isOwner)
  // Catering har inget pass: vid Lunch eller Middag räknas den inte med.
  const wholeDay = f.service === 'all'
  const noCatering = 'Catering delas inte på lunch och middag och räknas inte med.'
  // Etiketterna hör till siffrorna som visas, inte till valet som hämtas.
  const shownCompare = ready?.compare.mode ?? f.compare
  const cmp = compareLabel(shownCompare)
  const comparing = shownCompare !== 'none'
  const range = ready?.range ?? { from: f.from, to: f.to }
  const dates = (a: string, b: string) => (a === b ? formatDay(a) : `${formatDay(a)} till ${formatDay(b)}`)
  const previousDates = ready?.compare.from && ready.compare.to ? dates(ready.compare.from, ready.compare.to) : undefined
  // Idag är inte slut: jämförelsen får ingen färg.
  const versus = (cur: number | null | undefined, prev: number | null | undefined, metric: TrendMetric) => {
    if (!comparing) return {}
    const trend = prev == null ? null : trendOf(cur, prev, metric, cmp)
    return { trend: trend && range.from === today ? { ...trend, tone: 'neutral' as const } : trend }
  }
  const split = Number((ready?.locations.find((l) => l.locationId === f.locationId) ?? ready?.locations[0])?.lunchUntil?.slice(0, 2) ?? 15)
  // Bara det som ingår i planen visas, även om det finns gammal data (Booqy Console stänger av).
  const showBookings = Boolean(features.reservations)
  const showOrders = Boolean(features.ordering)
  const showCatering = Boolean(features.catering)
  const showWeb = Boolean(features.marketing)
  // Hemsidan: bara det planen har (bokningar och/eller beställningar).
  const webGoal = showBookings && showOrders ? 'en bokning eller beställning' : showBookings ? 'en bokning' : 'en beställning'
  const webDone = showBookings && showOrders ? 'bokningar och beställningar' : showBookings ? 'bokningar' : showOrders ? 'beställningar' : null
  const webInfo = webDone
    ? `Besök på restaurangens hemsida (räknas utan cookies) och ${webDone} som gjordes direkt efter ett besök, räknat på dagen de gjordes.${showBookings ? ' Bokningar längre upp räknas på besöksdagen, så siffrorna kan skilja.' : ''}`
    : 'Besök på restaurangens hemsida, räknade utan cookies.'
  const todo = s ? signals(s, p, { split, marketing: showWeb, features }).filter((t) => planAllows(t.to, tenant)) : []
  const nothing = s !== null &&
    (showBookings ? s.bookings + s.cancelled : 0) + (showOrders ? s.orders : 0) + (showCatering ? s.catering.requests : 0) === 0
  const locationName = f.locationId === 'all' ? null : (locations.find((l) => l.locationId === f.locationId)?.name || location?.name || null)
  const scopeName = f.locationId === 'all' ? 'Alla platser' : (locationName ?? undefined)
  const filterCount = activeFilterCount(f)
  const heatHours = s ? [...new Set(s.heat.map((c) => c.hour))].sort((a, b) => a - b) : []
  const heatDays = s ? [...new Set(s.heat.map((c) => c.weekday))].sort((a, b) => a - b) : []
  // Lika stora nämns och märks båda.
  const most = Math.max(0, ...(s?.byHour.map((h) => h.bookings) ?? []))
  // Lika på fler än tre säger inget: då nämns och märks ingen.
  const named = <T,>(tied: T[]) => (tied.length <= 3 ? tied : [])
  const peakHours = most > 0 ? named(s?.byHour.filter((h) => h.bookings === most).map((h) => h.hour) ?? []) : []
  const andList = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} och ${xs[xs.length - 1]}` : (xs[0] ?? ''))
  // Veckodagar: bara de som finns i perioden, i snitt per dag (en veckodag
  // som förekommer en gång till ska inte se tyngre ut för det).
  const weekdays = (s?.byWeekday ?? []).filter((d) => d.days > 0).map((d) => ({ ...d, avgGuests: d.guests / d.days }))
  const openWeekdays = weekdays.filter((d) => d.occupancy !== null)
  const peakDay = weekdays.reduce<(typeof weekdays)[number] | null>((best, d) => (!best || d.avgGuests > best.avgGuests ? d : best), null)
  const low = Math.min(...openWeekdays.map((d) => d.occupancy ?? 0))
  const lowest = openWeekdays.filter((d) => d.occupancy === low)
  // Alla lika: ingen är lägst.
  const lowDays = lowest.length < openWeekdays.length ? named(lowest) : []
  const leadSoon = s ? leadSoonPct(s) : null
  const unmarked = s ? Math.max(0, s.bookings - s.arrived - s.noShows) : 0
  const sourced = s ? s.sources.online + s.sources.phone + s.sources.onsite : 0
  const unit = groupUnit(s?.byDay.length ?? 0)
  const groups = s ? groupDays(s.byDay, p?.byDay, today) : []
  const partial = unit !== 'day' && groups.some((g) => g.partial)
  const sizeRows = s?.bySize ?? []
  const lowFill = Math.min(...sizeRows.flatMap((r) => (r.occupancy === null ? [] : [r.occupancy])))
  const smallest = sizeRows.filter((r) => r.occupancy === lowFill)
  const lowSizes = smallest.length < sizeRows.length ? named(smallest) : []
  const topDishes = s?.dishes.slice(0, 10) ?? []
  const bottomDishes = s && s.dishes.length > 12 ? [...s.dishes].slice(-5).reverse() : []

  // Nyckeltalen överst. Ägaren ser pengarna först (omsättning, bokningar,
  // snittorder, uteblivna), personalen driften; se docs/DASHBOARD.md.
  const kpiTiles: Record<string, ReactNode> | null = s && {
    revenue: (
      <Tile
        key="revenue"
        label="Omsättning"
        value={fmtKr(s.revenue)}
        info={`Onlinebeställningar betalda via Booqy${wholeDay ? ' och levererad catering (även före betald faktura)' : ''}, inklusive moms, idag inräknat.${wholeDay ? '' : ` ${noCatering}`} Bord och drop-in betalas i er egen kassa och räknas inte här. Bara ägaren ser beloppen.`}
        detail={`I perioden: beställningar ${fmtKr(s.orderRevenue)}${wholeDay ? `, catering ${fmtKr(s.cateringRevenue)}` : ''}`}
        {...versus(s.revenue, p?.revenue, 'revenue')}
      />
    ),
    bookings: (
      <Tile
        key="bookings"
        label="Bokningar"
        value={fmtInt(s.bookings)}
        info="Bokningar för dagar i perioden som inte är avbokade (räknas på besöksdagen). Uteblivna räknas med, påbörjade bokningar som aldrig blev klara inte."
        detail={`I perioden: ${fmtInt(s.cancelled)} avbokade, ${fmtInt(s.lateCancels)} sent`}
        {...versus(s.bookings, p?.bookings, 'bookings')}
      />
    ),
    guests: (
      <Tile
        key="guests"
        label="Gäster"
        value={fmtInt(s.guests)}
        info="Antal personer i bokningarna ovan (sällskapens storlek) på besöksdagen. Avbokade räknas inte."
        detail={s.avgParty ? `I perioden: ${fmtDecimal(s.avgParty)} per sällskap` : undefined}
        {...versus(s.guests, p?.guests, 'guests')}
      />
    ),
    avgOrder: (
      <Tile
        key="avgOrder"
        label="Snittorder"
        value={fmtKr(s.avgOrder)}
        info="Betalt belopp per onlinebeställning i perioden."
        detail={`I perioden: ${fmtInt(s.orders)} betalda beställningar`}
        {...versus(s.avgOrder, p?.avgOrder, 'avgOrder')}
      />
    ),
    noShows: (
      <Tile
        key="noShows"
        label="Uteblivna"
        value={fmtPct(s.noShowPct ?? 0)}
        info="Bokningar som markerats som Kom inte, delat med alla bokningar i perioden som inte avbokats. Dagens kommande bokningar räknas med i nämnaren."
        detail={
          money && s.feeCount > 0
            ? `I perioden: ${fmtInt(s.noShows)} uteblivna · ${fmtKr(s.feesCharged)} i avgifter (även sena avbokningar)`
            : `I perioden: ${fmtInt(s.noShows)} av ${fmtInt(s.bookings)} bokningar`
        }
        tone={s.noShowPct !== null && s.noShowPct >= 10 ? 'bad' : s.noShowPct !== null && s.noShowPct >= 5 ? 'warn' : undefined}
        {...versus(s.noShowPct, p?.noShowPct, 'noShows')}
      />
    ),
    occupancy: (
      <Tile
        key="occupancy"
        label="Beläggning"
        value={fmtPct(s.occupancy)}
        info="Bokad bordstid delat med all bordstid under öppettiderna i perioden. 100 % betyder att alla bord var bokade hela tiden."
        detail={s.seatFill !== null ? `I perioden: ${fmtPct(s.seatFill)} av stolarna` : undefined}
        {...versus(s.occupancy, p?.occupancy, 'occupancy')}
      />
    ),
    orders: (
      <Tile key="orders" label="Beställningar" info="Betalda onlinebeställningar i perioden." value={fmtInt(s.orders)} detail={s.tableOrders > 0 ? `I perioden: ${fmtInt(s.tableOrders)} vid bordet` : undefined} {...versus(s.orders, p?.orders, 'orders')} />
    ),
    prepTime: (
      <Tile
        key="prepTime"
        label="Tillagningstid"
        value={s.prepMinutes !== null ? `${fmtDecimal(s.prepMinutes)} min` : '-'}
        info="Minuter från att köket bekräftade beställningen till att den markerades som klar, i snitt."
        detail={s.latePct !== null ? `I perioden: ${fmtPct(s.latePct)} sena` : undefined}
        {...versus(s.prepMinutes, p?.prepMinutes, 'prepTime')}
      />
    ),
  }
  // Varje ruta bara med sin funktion i planen; utan bokningar fyller beställningarna på.
  const kpiNeeds: Record<string, boolean> = {
    revenue: showOrders || showCatering,
    bookings: showBookings, guests: showBookings, noShows: showBookings, occupancy: showBookings,
    avgOrder: showOrders, orders: showOrders, prepTime: showOrders,
  }
  const kpiOrder = (money
    ? ['revenue', 'bookings', 'guests', 'avgOrder', 'noShows', 'occupancy', 'orders', 'prepTime']
    : ['guests', 'bookings', 'occupancy', 'noShows', 'orders', 'prepTime']
  ).filter((k) => kpiNeeds[k]).slice(0, 6)

  const hasMoneyChart = money && (showOrders || showCatering)
  const groupedRows = (cells: (g: (typeof groups)[number]) => (string | number)[]) => groups.map((g) => [g.heading, ...cells(g)])
  const column = (of: 'revenue' | 'guests', format: (v: number) => string, word: string) =>
    groups.map((g) => ({
      key: g.key,
      label: g.label,
      heading: g.heading,
      value: g.sums[of],
      previous: g.previous?.[of],
      previousHeading: g.previousFrom && g.previousTo ? dates(g.previousFrom, g.previousTo) : undefined,
      detail: of === 'revenue' ? `${fmtInt(g.sums.orders)} beställningar` : `${fmtInt(g.sums.bookings)} bokningar`,
      title: `${g.heading}: ${format(g.sums[of])} ${word}${g.previous ? `, ${cmp} ${format(g.previous[of])}` : ''}`,
    }))
  const partialNote = partial && <p className="sk-insight">Första och sista {unit === 'month' ? 'månaden' : unit === 'week' ? 'veckan' : 'dagen'} kan vara ofullständig.</p>
  const revenueCard = s && (
    <Card
      title={insightTitle('Omsättningen', deltaPct(s.revenue, p?.revenue))}
      label={`Omsättning per ${UNIT_WORD[unit]}`}
      info={wholeDay ? 'Betalda beställningar på dagen de betalades, catering på leveransdagen, inklusive moms.' : `Betalda beställningar på dagen de betalades, inklusive moms. ${noCatering}`}
      table
      wide
    >
      {partialNote}
      <ColumnChart
        unit="kr"
        format={fmtKr}
        seriesLabel="Omsättning"
        previousLabel={previousDates}
        ariaLabel={`Omsättning per ${UNIT_WORD[unit]}`}
        points={column('revenue', fmtKr, 'i omsättning')}
        tableHead={[UNIT_WORD[unit] === 'dag' ? 'Dag' : unit === 'week' ? 'Vecka' : 'Månad', 'Omsättning', 'Beställningar', ...(wholeDay ? ['Catering'] : [])]}
        tableRows={groupedRows((g) => [fmtKr(g.sums.revenue), g.sums.orders, ...(wholeDay ? [fmtKr(g.sums.cateringRevenue)] : [])])}
      />
    </Card>
  )
  const guestsCard = s && (
    <Card
      title={`Gäster per ${UNIT_WORD[unit]}`}
      label={`Gäster per ${UNIT_WORD[unit]}`}
      info={`Personer i bokningar som inte avbokats, räknat på dagen de kommer. Uteblivna räknas med; tabellen visar hur många som uteblev och avbokade. ${
        peakDay && peakDay.guests > 0
          ? `${WEEKDAY_LABELS[peakDay.weekday]} tar flest gäster i snitt. Lägg extra personal där, och prova ett erbjudande på den svagaste dagen.`
          : 'Jämför veckorna: en dag som alltid är svag är ett bättre mål för ett erbjudande än hela veckan.'
      }`}
      table
      wide
    >
      {partialNote}
      <ColumnChart
        unit="count"
        format={fmtInt}
        seriesLabel="Gäster"
        previousLabel={previousDates}
        ariaLabel={`Gäster per ${UNIT_WORD[unit]}`}
        points={column('guests', fmtInt, 'gäster')}
        tableHead={[UNIT_WORD[unit] === 'dag' ? 'Dag' : unit === 'week' ? 'Vecka' : 'Månad', 'Gäster', 'Bokningar', 'Uteblivna', 'Avbokade']}
        tableRows={groupedRows((g) => [g.sums.guests, g.sums.bookings, g.sums.noShows, g.sums.cancelled])}
      />
    </Card>
  )

  const locationSelect = (props: { 'aria-label'?: string }) => (
    <Select {...props} value={f.locationId} onChange={(e) => setFilters({ locationId: e.target.value })}>
      <option value="all">Alla platser</option>
      {locations.map((l) => (
        <option key={l.locationId} value={l.locationId}>
          {l.name || 'Namnlös plats'}
        </option>
      ))}
    </Select>
  )

  const filterFields = (
    <>
      {multi && !compact && (
        <label className="sk-field">
          <span>Plats</span>
          {locationSelect({})}
        </label>
      )}
      <label className="sk-field">
        <span>Pass</span>
        <Select value={f.service} onChange={(e) => setFilters({ service: e.target.value as Filters['service'] })}>
          {SERVICES.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </Select>
      </label>
      {showBookings && (
        <label className="sk-field">
          <span>Bokningskanal</span>
          <Select value={f.channel} onChange={(e) => setFilters({ channel: e.target.value as Filters['channel'] })}>
            {CHANNELS.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </Select>
        </label>
      )}
      <label className="sk-field">
        <span>Jämför med</span>
        <Select value={f.compare} onChange={(e) => setFilters({ compare: e.target.value as Filters['compare'] })}>
          {COMPARES.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </Select>
      </label>
      <button
        type="button"
        className="sk-chip sk-clear"
        disabled={filterCount === 0}
        onClick={() => setFilters({ service: 'all', channel: 'all', compare: 'previous' })}
      >
        Rensa filter
      </button>
    </>
  )

  const downloadMenu = !support && (
    <Select
      aria-label="Ladda ner"
      className="sk-download"
      value=""
      disabled={!ready || stale || error || nothing}
      onChange={(e) => {
        if (!ready) return
        // Belopp bara för ägaren, även om svaret skulle ha dem.
        const r = { ...ready, money }
        const dishes = e.target.value === 'dishes'
        download(csvFileName(r, locationName, dishes ? 'ratter' : 'statistik'), dishes ? dishesCsv(r) : toCsv(r))
      }}
    >
      <option value="" disabled>
        Ladda ner
      </option>
      <option value="days">Per dag (CSV)</option>
      {showOrders && <option value="dishes">Alla rätter (CSV)</option>}
    </Select>
  )

  return (
    <>
      <AdminTopbar title="Statistik" subtitle={scopeName} />
      <main className="admin-main sk-page">
        {showSample && (
          <div className="sample-notice" role="status">
            <span className="sample-stamp">Exempel</span>
            <span>Exempeldata</span>
            {sample && !offline && (
              <button type="button" className="link-action" onClick={() => chooseSample(false)}>
                Visa riktiga siffror
              </button>
            )}
          </div>
        )}

        <PeriodBar
          preset={f.preset}
          from={f.from}
          to={f.to}
          today={today}
          compact={compact}
          onPreset={(preset) => setFilters(preset === 'custom' ? { preset, from: f.from, to: f.to } : { preset })}
          place={multi && locationSelect({ 'aria-label': 'Plats' })}
          filterCount={filterCount}
          filters={filterFields}
          download={downloadMenu}
        />

        {f.preset === 'custom' && (
          <div className="sk-dates">
            <label className="sk-field">
              <span>Från</span>
              <DateInput
                value={f.from}
                max={f.to}
                min={addDays(f.to, -(MAX_DAYS - 1))}
                onChange={(e) => e.target.value && setFilters({ from: e.target.value > f.to ? f.to : e.target.value })}
              />
            </label>
            <label className="sk-field">
              <span>Till</span>
              <DateInput
                value={f.to}
                min={f.from}
                max={today}
                onChange={(e) => e.target.value && setFilters({ to: e.target.value < f.from ? f.from : e.target.value })}
              />
            </label>
          </div>
        )}

        <div className="sk-period">
          <span>
            {dates(range.from, range.to)}
            {daysBetween(range.from, range.to) > 1 ? ` · ${fmtInt(daysBetween(range.from, range.to))} dagar` : ''}
            {previousDates ? ` · jämförs med ${previousDates}` : ''}
            {f.service !== 'all' ? ` · ${f.service === 'lunch' ? 'lunch' : 'middag'}` : ''}
          </span>
          <InfoTooltip label="Så räknas siffrorna">
            Bokningar räknas på dagen för besöket, beställningar på dagen de betalades, catering på leveransdagen. Belopp inklusive moms.
            Lunch är före klockan {String(split).padStart(2, '0')}:00.{' '}
            {ready?.builtAt ? `Sammanställt ${new Date(ready.builtAt).toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' })}, idag räknas direkt.` : ''}
          </InfoTooltip>
        </div>
        {ready?.money && (
          <p className="sk-note">
            Omsättning = betalt via Booqy{showCatering && wholeDay ? ' och levererad catering, även före betald faktura' : ''}.
            Bord och drop-in betalas i er kassa och räknas inte här.
            {showCatering && !wholeDay ? ` ${noCatering}` : ''}
          </p>
        )}

        {ready?.pending && (
          <p className="sk-note" role="status">
            Senaste 31 dagarna. Äldre dagar kommer i morgon.
          </p>
        )}
        {ready && !money && !support && (
          <p className="sk-note" role="status">
            Belopp visas bara för ägaren.
          </p>
        )}

        {error && <ErrorNote text={booqyFaultText('Siffrorna kunde inte visas.')} onRetry={retry} />}

        {!s && !failed && (
          <SkelPage label="Räknar ihop perioden">
            <section className="sk-block" aria-hidden="true">
              <div className="sk-kpis">
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <SkelBox key={i} className="admin-card sk-kpi">
                    <SkelBlock w="44%" h={12} />
                    <SkelBlock w="36%" h={36} style={{ borderRadius: 'var(--r-md)' }} />
                  </SkelBox>
                ))}
              </div>
              <SkelCard chart aside={false} />
            </section>
          </SkelPage>
        )}

        {s && nothing && (
          <section className="admin-card table-card sk-empty-card">
            <h2 className="card-title">Inget i perioden</h2>
            {!showSample && (
              <button type="button" className="btn outline square" onClick={() => chooseSample(true)}>
                Visa med exempeldata
              </button>
            )}
          </section>
        )}

        {s && !nothing && (
          <div className={`sk-results${stale ? ' is-stale' : ''}`} aria-busy={stale}>
            <div className="sk-kpis">{kpiTiles && kpiOrder.map((k) => kpiTiles[k])}</div>
            {hasMoneyChart ? <div className="sk-charts">{revenueCard}</div> : showBookings && <div className="sk-charts">{guestsCard}</div>}
            {todo.length > 0 && (
              <section className="sk-block" aria-labelledby="sk-todo">
                <h2 className="sk-block-title" id="sk-todo">
                  Att göra
                </h2>
                <ol className="sk-todo">
                  {todo.map((t, i) => (
                    <li key={t.id} className="admin-card sk-todo-item">
                      <span className="sk-todo-n" aria-hidden="true">
                        {String(i + 1).padStart(2, '0')}
                      </span>
                      <div>
                        <h3 className="sk-todo-title">{t.title}</h3>
                        <p className="sk-todo-text">{t.text}</p>
                        {isOwner && (
                          <Link className="btn outline square sk-todo-link" to={t.to}>
                            {t.linkLabel}
                          </Link>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              </section>
            )}
          </div>
        )}

        {overview.data && <UpcomingCard data={overview.data} today={today} />}

        {s && !nothing && (
          <div className={`sk-results${stale ? ' is-stale' : ''}`} aria-busy={stale}>
            <section aria-label="Mer om perioden">
              {showBookings && <>
              <Disclosure id="gaster" title="Gäster och bokningar" className="sk-acc" defaultOpen={open.includes('gaster')} onToggle={toggle('gaster')}>
                <div className="sk-charts">
                {hasMoneyChart && guestsCard}
                {overview.data && <WeeklyCards data={overview.data} today={today} />}

                <Card title={peakHours.length ? `Flest bokningar klockan ${andList(peakHours.map((h) => hourLabel(h).slice(0, 2)))}` : 'När gästerna kommer'} label="Bokningar per timme" info="Bokningar som inte avbokats, efter klockslaget de börjar. Bemanna efter topparna och ha köket redo en halvtimme före. Svaga timmar passar för en tidig sittning eller ett happy hour." table>
                  <BarChart
                    format={fmtInt}
                    seriesLabel="Bokningar"
                    ariaLabel="Bokningar per timme"
                    rows={s.byHour.filter((h) => h.bookings > 0).map((h) => ({
                      key: String(h.hour),
                      label: hourLabel(h.hour),
                      value: h.bookings,
                      highlight: peakHours.includes(h.hour),
                      detail: `${fmtInt(h.guests)} gäster`,
                      title: `${hourLabel(h.hour)}: ${fmtInt(h.bookings)} bokningar, ${fmtInt(h.guests)} gäster`,
                    }))}
                    tableHead={['Timme', 'Bokningar', 'Gäster']}
                    tableRows={s.byHour.map((h) => [hourLabel(h.hour), h.bookings, h.guests])}
                  />
                </Card>

                <Card title="Gäster per veckodag" label="Gäster per veckodag" info="Gäster i snitt per veckodag i perioden: alla gäster den veckodagen delat med hur många sådana dagar perioden har. Veckodagar som inte finns i perioden visas inte. Planera inköp och schema per veckodag, inte per vecka." table>
                  <BarChart
                    format={(v) => fmtDecimal(v, v < 10 ? 1 : 0)}
                    seriesLabel="Gäster per dag"
                    ariaLabel="Gäster i snitt per veckodag"
                    rows={weekdays.map((d) => ({
                      key: String(d.weekday),
                      label: WEEKDAY_LABELS[d.weekday],
                      value: d.avgGuests,
                      detail: `${fmtInt(d.days)} ${d.days === 1 ? 'dag' : 'dagar'}`,
                      title: `${WEEKDAY_LABELS[d.weekday]}: ${fmtDecimal(d.avgGuests)} gäster per dag (${fmtInt(d.guests)} på ${fmtInt(d.days)} ${d.days === 1 ? 'dag' : 'dagar'})`,
                    }))}
                    tableHead={['Veckodag', 'Gäster per dag', 'Gäster', 'Dagar', 'Beläggning']}
                    tableRows={weekdays.map((d) => [WEEKDAY_LABELS[d.weekday], fmtDecimal(d.avgGuests), d.guests, d.days, d.occupancy === null ? 'Stängt' : fmtPct(d.occupancy)])}
                  />
                </Card>

                <Card title="Hur gästerna bokar" label="Bokningskanal" info={`Bokningar i perioden som inte avbokats, efter hur de kom in: Online = gästen bokade själv på hemsidan, Telefon = personalen bokade ett samtal, På plats = drop-in som personalen lade in. ${sourced > 0 && s.sources.phone / sourced >= 0.3
                      ? 'Många ringer. Lyft fram "Boka bord" på hemsidan, Google och Instagram, så frigörs telefonen under rusningen.'
                      : 'De flesta bokar själva. Håll öppettider och bordsregler aktuella, så slipper ni dubbelbokningar och samtal.'}`}>
                  <Ring
                    title="Bokningar per kanal"
                    total={sourced}
                    centerLabel="online"
                    empty="Inga bokningar"
                    format={fmtInt}
                    segments={[
                      { key: 'online', label: 'Online', value: s.sources.online, tone: 'ink' },
                      { key: 'phone', label: 'Telefon', value: s.sources.phone, tone: 'red' },
                      { key: 'onsite', label: 'På plats', value: s.sources.onsite, tone: 'steel' },
                    ]}
                  />
                </Card>

                <Card title="Hur bokningarna slutade" label="Utfall" info={`Alla bokningar i perioden: Kom och Uteblev är det personalen har markerat, Ej markerade är kommande eller aldrig markerade, Avbokade är avbokade av gästen eller restaurangen. ${s.noShowPct !== null && s.noShowPct >= 5
                      ? 'Över 5 % uteblir. Kräv kort vid bokning för större sällskap och skicka påminnelse dagen före.'
                      : `Under 5 % uteblir${s.cardOnFilePct !== null ? `, ${fmtPct(s.cardOnFilePct)} har kort sparat` : ''}. Behåll påminnelserna.`}`}>
                  <Ring
                    title="Utfall"
                    total={s.bookings + s.cancelled}
                    centerLabel="kom"
                    empty="Inga bokningar"
                    format={fmtInt}
                    segments={[
                      { key: 'came', label: 'Kom', value: s.arrived, tone: 'ink' },
                      { key: 'noshow', label: 'Uteblev', value: s.noShows, tone: 'danger' },
                      { key: 'unmarked', label: 'Ej markerade', value: unmarked, tone: 'muted' },
                      { key: 'cancelled', label: 'Avbokade', value: s.cancelled, tone: 'steel' },
                    ]}
                  />
                </Card>

                <Card title={leadSoon !== null ? `${fmtPct(leadSoon)} bokar samma dag eller dagen före` : 'Hur långt i förväg'} label="Framförhållning" info="Hur många dagar före besöket bokningen gjordes, för online- och telefonbokningar som inte avbokats. Drop-in räknas inte: de bokade aldrig i förväg. Skicka erbjudanden så långt i förväg som gästerna faktiskt bokar: sent bokande gäster nås dagen före, inte veckan innan." table>
                  <BarChart
                    format={fmtInt}
                    seriesLabel="Bokningar"
                    ariaLabel="Bokningar efter hur långt i förväg de gjordes"
                    rows={s.lead.map((l) => ({
                      key: l.label,
                      label: LEAD_LABELS[l.label] ?? l.label,
                      value: l.bookings,
                      highlight: l.label === '0' || l.label === '1',
                      title: `${LEAD_LABELS[l.label] ?? l.label}: ${fmtInt(l.bookings)} bokningar`,
                    }))}
                    tableHead={['Bokat', 'Bokningar']}
                    tableRows={s.lead.map((l) => [LEAD_LABELS[l.label] ?? l.label, l.bookings])}
                  />
                </Card>

                <Card title={s.avgParty ? `${fmtDecimal(s.avgParty)} gäster per sällskap` : 'Sällskapens storlek'} label="Sällskapens storlek" info="Hur många bokningar som gällde 1, 2, 3 och så vidare personer, avbokade räknas inte. Mest par? Fler 2-bord, eller bord som går att dela, fyller salen bättre än stora bord." table>
                  <BarChart
                    format={fmtInt}
                    seriesLabel="Bokningar"
                    ariaLabel="Bokningar per sällskapsstorlek"
                    rows={s.party.map((x) => ({
                      key: String(x.size),
                      label: x.size >= 8 ? '8+' : String(x.size),
                      heading: `${x.size >= 8 ? '8 eller fler' : x.size} gäster`,
                      value: x.bookings,
                      title: `${x.size >= 8 ? '8 eller fler' : x.size} gäster: ${fmtInt(x.bookings)} bokningar`,
                    }))}
                    tableHead={['Gäster', 'Bokningar']}
                    tableRows={s.party.map((x) => [x.size >= 8 ? '8+' : x.size, x.bookings])}
                  />
                </Card>
              </div>
              </Disclosure>

              <Disclosure id="belaggning" title="Beläggning" className="sk-acc" defaultOpen={open.includes('belaggning')} onToggle={toggle('belaggning')}>
                <div className="sk-charts">
                <Card title="Beläggning per veckodag och timme" label="Beläggning per veckodag och timme" info="För varje veckodag och timme: hur stor del av alla bords tid som var bokad, för alla sådana dagar i perioden. Bara öppna timmar visas. 50 betyder att hälften av bordstiden var bokad. Ljusa rutor är tomma bord: rikta erbjudanden och evenemang dit. Mörka rutor som alltid är fulla tål en kortare bordstid eller en extra sittning." table wide>
                  <Heatmap
                    rows={heatDays.map((wd) => WEEKDAY_LABELS[wd])}
                    cols={heatHours.map((h) => hourLabel(h).slice(0, 2))}
                    cells={s.heat.map((c) => ({
                      row: heatDays.indexOf(c.weekday),
                      col: heatHours.indexOf(c.hour),
                      value: c.occupancy,
                      title: `${WEEKDAY_LABELS[c.weekday]} ${hourLabel(c.hour)}: ${fmtPct(c.occupancy)} bokat`,
                    }))}
                    ariaLabel="Beläggning per veckodag och timme"
                    tableHead={['Dag', ...heatHours.map((h) => hourLabel(h))]}
                    tableRows={heatDays.map((wd) => [
                      WEEKDAY_LABELS[wd],
                      ...heatHours.map((h) => {
                        const c = s.heat.find((x) => x.weekday === wd && x.hour === h)
                        return c ? fmtPct(c.occupancy) : 'Stängt'
                      }),
                    ])}
                  />
                </Card>

                <Card title={lowSizes.length ? `${andList(lowSizes.map((r) => SIZE_LABELS[r.size] ?? r.size))} används minst` : 'Beläggning per bordsstorlek'} label="Beläggning per bordsstorlek" info="Bord grupperade efter antal stolar (2-bord = 1-2 stolar, 4-bord = 3-4, 6-bord = 5-6). Visar hur stor del av öppettiden bord av varje storlek var bokade i hela perioden, inte bara idag. Står stora bord tomma medan små är fulla? Gör om ett 6-bord till ett 2- och ett 4-bord i Layout." table>
                  <BarChart
                    format={(v) => fmtPct(v)}
                    seriesLabel="Beläggning"
                    ariaLabel="Beläggning per bordsstorlek"
                    rows={sizeRows.map((r) => ({
                      key: r.size,
                      label: SIZE_LABELS[r.size] ?? r.size,
                      value: r.occupancy ?? 0,
                      highlight: lowSizes.includes(r),
                      title: `${SIZE_LABELS[r.size] ?? r.size}: ${fmtPct(r.occupancy)} bokat`,
                    }))}
                    tableHead={['Bord', 'Beläggning']}
                    tableRows={sizeRows.map((r) => [SIZE_LABELS[r.size] ?? r.size, fmtPct(r.occupancy)])}
                  />
                </Card>

                <Card title={lowDays.length ? `${andList(lowDays.map((d) => WEEKDAY_LABELS[d.weekday]))} har lägst beläggning` : 'Beläggning per veckodag'} label="Beläggning per veckodag" info="Bokad bordstid delat med all bordstid under öppettiderna, per veckodag i perioden. Veckodagar som inte finns i perioden eller har stängt visas inte. Under 40 % en dag i veckan? Fundera på kortare öppettider den dagen, eller ett fast erbjudande." table>
                  <BarChart
                    format={(v) => fmtPct(v)}
                    seriesLabel="Beläggning"
                    ariaLabel="Beläggning per veckodag"
                    rows={openWeekdays.map((d) => ({
                      key: String(d.weekday),
                      label: WEEKDAY_LABELS[d.weekday],
                      value: d.occupancy ?? 0,
                      highlight: lowDays.includes(d),
                      title: `${WEEKDAY_LABELS[d.weekday]}: ${fmtPct(d.occupancy)} bokat (${fmtInt(d.days)} ${d.days === 1 ? 'dag' : 'dagar'})`,
                    }))}
                    tableHead={['Veckodag', 'Beläggning', 'Dagar']}
                    tableRows={weekdays.map((d) => [WEEKDAY_LABELS[d.weekday], d.occupancy === null ? 'Stängt' : fmtPct(d.occupancy), d.days])}
                  />
                </Card>
              </div>
              </Disclosure>
              </>}

              {showOrders && (
                <>
                  <Disclosure id="meny" title="Beställningar och meny" className="sk-acc" defaultOpen={open.includes('meny')} onToggle={toggle('meny')}>
                    <div className="sk-charts">
                    <Card title={money && s.avgOrder != null ? `${fmtKr(s.avgOrder)} per beställning` : `${fmtInt(s.orders)} beställningar`} label="Beställningarna" info={`Betalda onlinebeställningar i perioden, räknat på dagen de betalades. ${money
                          ? 'Höj snittordern med tillbehör i beställningen: dryck, dessert eller en extra sås.'
                          : 'Blir många beställningar klara sent? Säg till ägaren, så kan tidsestimatet höjas vid rusning.'}`}>
                      {money && (
                        <Ring
                          title="Var pengarna kommer ifrån"
                          total={s.revenue ?? 0}
                          centerLabel="avhämtning"
                          empty="Inget betalt än"
                          format={fmtKr}
                          valueLabel="Belopp"
                          segments={[
                            { key: 'pickup', label: 'Avhämtning', value: s.pickupRevenue ?? 0, tone: 'ink' },
                            // Bara äldre bordsbeställningar (QR-beställning är borttagen): syns när perioden har några.
                            ...(s.tableRevenue ? [{ key: 'table', label: 'Vid bordet', value: s.tableRevenue, tone: 'red' as const }] : []),
                            ...(wholeDay ? [{ key: 'catering', label: 'Catering', value: s.cateringRevenue ?? 0, tone: 'steel' as const }] : []),
                          ]}
                        />
                      )}
                      <dl className="sk-facts">
                        <dt>Betalda beställningar</dt>
                        <dd>{fmtInt(s.orders)}</dd>
                        {s.tableOrders > 0 && (
                          <>
                            <dt>Vid bordet</dt>
                            <dd>{fmtInt(s.tableOrders)}</dd>
                          </>
                        )}
                        <dt>Tillagningstid</dt>
                        <dd>{s.prepMinutes !== null ? `${fmtDecimal(s.prepMinutes)} min` : '-'}</dd>
                        <dt>Klara sent</dt>
                        <dd>{fmtPct(s.latePct)}</dd>
                        {money && (
                          <>
                            <dt>Avgifter, uteblivna och sena</dt>
                            <dd>
                              {fmtKr(s.feesCharged)}
                              {s.feesFailed > 0 ? `, ${fmtInt(s.feesFailed)} misslyckade` : ''}
                            </dd>
                          </>
                        )}
                      </dl>
                    </Card>

                    <Card title="Mest sålda" label="Mest sålda rätter" info="Rätter i betalda beställningar i perioden, efter antal sålda. Lyft fram de bästsäljande rätterna överst i menyn och på bilderna.">
                      {topDishes.length === 0 ? (
                        <p className="sk-empty">Inga beställningar i perioden.</p>
                      ) : (
                        <div className="sk-scroll">
                          <table className="sk-dishes">
                            <thead>
                              <tr>
                                <th scope="col" className="sk-rank">
                                  #
                                </th>
                                <th scope="col">Rätt</th>
                                <th scope="col" className="num">
                                  Antal
                                </th>
                                {money && (
                                  <th scope="col" className="num">
                                    {'Omsätt\u00ADning'}
                                  </th>
                                )}
                                {p && (
                                  <th scope="col" className="num">
                                    Ändring
                                  </th>
                                )}
                              </tr>
                            </thead>
                            <tbody>
                              {topDishes.map((d, i) => (
                                <tr key={d.id}>
                                  <td className="sk-rank">{i + 1}</td>
                                  <td>{d.name}</td>
                                  <td className="num" data-label="Antal">{fmtInt(d.quantity)}</td>
                                  {money && <td className="num" data-label="Omsättning">{fmtKr(d.revenue)}</td>}
                                  {p && (
                                    <td className="num" data-label="Ändring">
                                      <TrendBadge trend={trendOf(d.quantity, d.previousQuantity ?? 0, 'dishQuantity', cmp)} />
                                    </td>
                                  )}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </Card>

                    {bottomDishes.length > 0 && (
                      <Card title="Säljer minst" label="Minst sålda rätter" info="De rätter som sålt minst i perioden bland dem som sålts minst en gång. En rätt som säljer dåligt i 30 dagar: byt plats i menyn, ändra pris eller ta bort den.">
                        <div className="sk-scroll">
                          <table className="sk-dishes">
                            <thead>
                              <tr>
                                <th scope="col">Rätt</th>
                                <th scope="col" className="num">
                                  Antal
                                </th>
                                {money && (
                                  <th scope="col" className="num">
                                    {'Omsätt\u00ADning'}
                                  </th>
                                )}
                              </tr>
                            </thead>
                            <tbody>
                              {bottomDishes.map((d) => (
                                <tr key={d.id}>
                                  <td>{d.name}</td>
                                  <td className="num" data-label="Antal">{fmtInt(d.quantity)}</td>
                                  {money && <td className="num" data-label="Omsättning">{fmtKr(d.revenue)}</td>}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </Card>
                    )}

                    {ready && (
                      <Slot
                        id="statistik.dishes.margin"
                        props={{ insights: ready, locationId: f.locationId, from: f.from, to: f.to }}
                      />
                    )}

                    {s.pairs.length > 0 && (
                      <Card title="Beställs ofta tillsammans" label="Beställs ofta tillsammans" info="Par av rätter som funnits i samma betalda beställning, och hur många beställningar det gällde. Gör ett paketpris av paren som redan säljer ihop, eller föreslå den andra rätten när gästen beställer.">
                        <ul className="sk-pairs">
                          {s.pairs.slice(0, 6).map((x) => (
                            <li key={`${x.a}|${x.b}`}>
                              <span>
                                {x.a} <span className="sk-pair-plus">+</span> {x.b}
                              </span>
                              <span className="sk-pair-n">{fmtInt(x.orders)} beställningar</span>
                            </li>
                          ))}
                        </ul>
                      </Card>
                    )}
                  </div>
                  </Disclosure>
                </>
              )}

              {ready && (
                <Slot id="statistik.events" props={{ insights: ready, locationId: f.locationId, from: f.from, to: f.to }} />
              )}

              {showCatering && (
                <>
                  <Disclosure id="catering" title="Catering" className="sk-acc" defaultOpen={open.includes('catering')} onToggle={toggle('catering')}>
                    <div className="sk-charts">
                    <Card title={s.catering.conversionPct !== null ? `${fmtPct(s.catering.conversionPct)} av offerterna blev beställningar` : 'Från förfrågan till beställning'} label="Catering" info="Förfrågningar räknas dagen de kom in, offerter dagen de skickades, accepterade dagen de signerades och värdet på leveransdagen. Svara inom ett dygn: snabba offerter vinner oftare. Följ upp offerter som inte fått svar efter tre dagar." table>
                      <BarChart
                        format={fmtInt}
                        seriesLabel="Antal"
                        ariaLabel="Catering från förfrågan till beställning"
                        rows={[
                          { key: 'req', label: 'Förfr.', heading: 'Förfrågningar', value: s.catering.requests, title: `${fmtInt(s.catering.requests)} förfrågningar` },
                          { key: 'off', label: 'Offert', heading: 'Offerter skickade', value: s.catering.offers, title: `${fmtInt(s.catering.offers)} offerter skickade` },
                          { key: 'won', label: 'Ja', heading: 'Accepterade', value: s.catering.won, title: `${fmtInt(s.catering.won)} accepterade` },
                        ]}
                        tableHead={['Steg', 'Antal']}
                        tableRows={[
                          ['Förfrågningar', s.catering.requests],
                          ['Offerter skickade', s.catering.offers],
                          ['Accepterade', s.catering.won],
                        ]}
                      />
                      <dl className="sk-facts">
                        <dt>Tid till offert</dt>
                        <dd>{s.catering.replyHours !== null ? `${fmtDecimal(s.catering.replyHours)} timmar` : '-'}</dd>
                        <dt>Levererade</dt>
                        <dd>{fmtInt(s.catering.delivered)}</dd>
                        {money && wholeDay && (
                          <>
                            <dt>Värde levererat</dt>
                            <dd>{fmtKr(s.catering.cateringRevenue)}</dd>
                            <dt>Snitt per leverans</dt>
                            <dd>{fmtKr(s.catering.avgCatering)}</dd>
                          </>
                        )}
                      </dl>
                      <Link className="card-link" to="/catering">
                        Till förfrågningarna →
                      </Link>
                    </Card>
                  </div>
                  </Disclosure>
                </>
              )}

              {showWeb && (
                <>
                  <Disclosure id="hemsidan" title="Hemsidan" className="sk-acc" defaultOpen={open.includes('hemsidan')} onToggle={toggle('hemsidan')}>
                    <div className="sk-charts">
                    <Card title={s.web.conversionPct !== null && (showBookings || showOrders) ? `${fmtPct(s.web.conversionPct)} av besöken blev ${webGoal}` : 'Besök på hemsidan'} label="Hemsidan" info={`${webInfo} ${webDone ? `En kanal med många besök men få ${webDone}: se till att länken går direkt till ${showBookings && showOrders ? 'bokningen eller beställningen' : showBookings ? 'bokningen' : 'beställningen'}. ` : ''}Mät nya kampanjer med en egen länk under Marknadsföring.`} wide>
                      <dl className="sk-facts sk-facts--row">
                        <div>
                          <dt>Besök</dt>
                          <dd>{fmtInt(s.web.visits)}</dd>
                        </div>
                        {showBookings && <div>
                          <dt>Bokningar</dt>
                          <dd>{fmtInt(s.web.bookings)}</dd>
                        </div>}
                        {showOrders && <div>
                          <dt>Beställningar</dt>
                          <dd>{fmtInt(s.web.orders)}</dd>
                        </div>}
                      </dl>
                      {s.web.channels.length > 0 && (
                        <div className="sk-scroll">
                          <table className="sk-dishes">
                            <thead>
                              <tr>
                                <th scope="col">Kanal</th>
                                <th scope="col" className="num">
                                  Besök
                                </th>
                                {showBookings && <th scope="col" className="num">
                                  {'Bok\u00ADningar'}
                                </th>}
                                {showOrders && <th scope="col" className="num">
                                  {'Beställ\u00ADningar'}
                                </th>}
                                {(showBookings || showOrders) && <th scope="col" className="num">
                                  {'Konver\u00ADtering'}
                                </th>}
                              </tr>
                            </thead>
                            <tbody>
                              {s.web.channels.map((c) => (
                                <tr key={c.channel}>
                                  <td>{channelLabel(c.channel)}</td>
                                  <td className="num" data-label="Besök">{fmtInt(c.visits)}</td>
                                  {showBookings && <td className="num" data-label="Bokningar">{fmtInt(c.bookings)}</td>}
                                  {showOrders && <td className="num" data-label="Beställningar">{fmtInt(c.orders)}</td>}
                                  {(showBookings || showOrders) && <td className="num" data-label="Konvertering">{fmtPct(c.conversionPct)}</td>}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </Card>
                  </div>
                  </Disclosure>
                </>
              )}
            </section>
          </div>
        )}
      </main>
    </>
  )
}
