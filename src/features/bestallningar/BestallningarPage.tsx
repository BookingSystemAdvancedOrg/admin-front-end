import { SERVICE_MAX_BACKOFF_MS, useLiveRefresh } from '../../shared/live'
import { feedOrders, onOrderFocus, takeOrderFocus } from '../../shared/orderAlert/store'
import { reducedMotion } from '../../shared/motion/countUp'
import { errorText } from '../../shared/errors'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { StatTile } from '../../shared/motion/StatTile'
import { Num } from '../../shared/motion/Num'
import { clockIn, revenueToday, revenueUntil } from '../oversikt/overview'
import { addDays } from '../statistik/stats'
import { trendOf } from '../../shared/trend'
import { AdminTopbar } from '../../shared/AdminTopbar'
import { useLocationId } from '../../shared/location'
import { useAuth } from '../auth/useAuth'
import {
  clock,
  isLater,
  kronor,
  listLate,
  listOrders,
  markRepaid,
  moveErrorText,
  moveOrder,
  pauseOrdering,
  refundLabel,
  refundLeft,
  refundOrder,
  refundSummary,
} from './ordersApi'
import type { Order, OrderingState, StaffMove } from './ordersApi'
import { orderTable, tableTitle, useTables } from '../../shared/tables'
import { OrderTableLink } from '../../shared/TableLinks'
import { getPrintStatus, TICKET_TEXT } from './printApi'
import type { JobState, PrintStatus } from './printApi'
import { KitchenDisplay } from './KitchenDisplay'
import './bestallningar.css'
import { SkelBlock, SkelBox, SkelPage } from '../../shared/Skeleton'
import { ErrorNote } from '../../shared/ErrorNote'
import { Select } from '../../shared/Select'
import { CountPill } from '../../shared/CountPill'
import { useConfirm } from '../../shared/ConfirmDialog'
import { PrinterFault } from './PrinterFault'
import { useCollected } from './useCollected'
import { kdsSearch, kdsSource, kdsStation, saveKdsSource, saveKdsStation } from './kdsChoice'
import { byDue, PromisedTime, useNow } from './ticketTime'
import { OrderStatusLine, PauseSelect } from './OrderStatusLine'
import { longDate } from '../layout-editor/versionTimeline'
import { NoLocation } from '../../shared/NoLocation'
import { useSupport } from '../../shared/support'
import { RefundDialog } from '../../shared/RefundDialog'
import { orderPaidParts, refundFailedText } from '../../shared/paidWith'
import { hasFeature, useTenant } from '../../shared/tenant'
import { useInRouterContext, useLocation, useNavigate } from 'react-router-dom'
import { canOpen } from '../../shared/access'
import { CtaButton } from '../../shared/CtaButton'
import { Segmented } from '../../shared/Segmented'
import { useFlipList } from '../../shared/motion/flip'
import { staggerItem, useListStagger } from '../../shared/motion/stagger'
import { TablesBoard } from './tables-board/TablesBoard'
import { NEW_ORDER_PATH } from './tables-board/tabState'

export const KITCHEN_FULLSCREEN_PATH = '/bestallningar/kok'

/** Hur ofta listan hämtas om (köksskärmen står öppen hela kvällen). */
export const POLL_MS = 10_000
/**
 * En beställning som betalades för sent ligger på sin egen dag, inte på dagens
 * lista. En äldre server har ingen egen lista över dem: då hämtas dagarna, en vecka bakåt
 * (obetalda beställningar sparas i fyra dygn).
 */
const LATE_DAYS = [1, 2, 3, 4, 5, 6, 7]
const LATE_EVERY_MS = 10 * 60_000
/**
 * En restaurang som har öppet efter midnatt har obetjänade beställningar kvar på gårdagens lista.
 * De står på tavlan i högst så här länge (en glömd ska inte stå kvar hela dagen).
 */
const EARLIER_MS = 12 * 60 * 60_000
/** Så ofta gårdagen läses när inget därifrån står på tavlan (en betalning kan komma strax efter midnatt). */
const EARLIER_IDLE_MS = 60_000

const openStatus = (o: Order) => o.status === 'confirmed' || o.status === 'preparing' || o.status === 'ready'
function recent(o: Order): boolean {
  const at = Math.max(Date.parse(o.pickupAt ?? '') || 0, Date.parse(o.confirmedAt ?? '') || 0)
  return !o.paidLate && Date.now() - at < EARLIER_MS
}
const stillOpen = (o: Order) => openStatus(o) && recent(o)
/** Klar eller avbruten, men gästen har pengar kvar att få för hand. */
const stillOwed = (o: Order) => !openStatus(o) && recent(o) && repayDue(o)

const COLUMNS: { status: Order['status']; title: string; empty: string }[] = [
  { status: 'confirmed', title: 'Nya', empty: 'Inga nya.' },
  { status: 'preparing', title: 'Tillagas', empty: 'Inget tillagas.' },
  { status: 'ready', title: 'Klara', empty: 'Inget klart.' },
]

const JOB_TEXT: Record<JobState, string> = {
  PENDING: 'Ej utskriven',
  PRINTING: 'Skrivs ut',
  FAILED: 'Skrevs inte ut',
}

/** "Bord 3" (numret i den gällande ritningen) eller "Avhämtning". */
function where(order: Order, labels: Map<string, string> | null): string {
  return order.mode === 'table' ? tableTitle(orderTable(order.tableId, order.tableLabel, labels).label) : 'Avhämtning'
}

/** Filtrets värde för en beställning: bordets id (eller namn), "pickup" för avhämtning. */
function placeKey(order: Order): string {
  return order.mode === 'table' ? `table:${order.tableId ?? order.tableLabel ?? '?'}` : 'pickup'
}

const ALL = 'all'
const STATE_TEXT: Partial<Record<Order['status'], string>> = { confirmed: 'Ny', preparing: 'Tillagas', ready: 'Klar' }

/**
 * Köksskärmen för matbeställningar: dagens betalda beställningar i
 * tre kolumner (Nya, Tillagas, Klara). Två klick per beställning:
 * "Påbörja" skickar gästens bekräftelse-sms (restaurangen har börjat, klar
 * ca HH:MM räknat från klicket) och "Klar" på en avhämtning skickar sms:et
 * att den kan hämtas. "Avbryt" återbetalar via Stripe (bekräftas i två
 * steg). En beställning till senare i dag väntar under Senare och flyttar
 * till Nya när köket ska börja (kitchenAt). Listan hämtas om var tionde sekund; nya beställningar markeras.
 */
export default function BestallningarPage() {
  // Booqy-support: inga belopp, ingen avbokning eller återbetalning.
  const support = useSupport() !== null
  const { sub } = useAuth()
  const { locationId, resolving } = useLocationId(sub)
  const [orders, setOrders] = useState<Order[] | null>(null)
  const [ordering, setOrdering] = useState<OrderingState | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [confirmCancel, setConfirmCancel] = useState<string | null>(null)
  const [confirmEl, ask] = useConfirm()
  /** Beställningen ägaren återbetalar (dialogen är öppen). */
  // Bara id: dialogen följer listan, så en 409 som laddar om visar det senaste beloppet.
  const [refundingId, setRefundingId] = useState<string | null>(null)
  const tenant = useTenant().tenant
  const isOwner = tenant?.role === 'owner_user'
  /** Bordsbeställningar följer planens beställningar, inte onlinepausen. */
  const tableOrders = !tenant?.entitlements || hasFeature(tenant, 'ordering')
  const inRouter = useInRouterContext()
  const [fresh, setFresh] = useState<Set<string>>(new Set())
  // Tavlan: första ritningen kommer in kort för kort, ett kort som byter
  // kolumn glider dit och en ny beställning matas ut där den landar.
  const boardRef = useRef<HTMLDivElement>(null)
  useFlipList(boardRef, { reset: locationId, enabled: orders !== null })
  const stagger = useListStagger('bestallningar', orders !== null && orders.length > 0)
  let cardIndex = 0
  const seen = useRef<Set<string> | null>(null)
  // Ett svar som hämtades före en ändring, eller före en nyare hämtning, skriver inte över den.
  const edits = useRef(0)
  const seq = useRef(0)
  const [print, setPrint] = useState<PrintStatus | null>(null)
  /** Listans datum (platsens dag) och samma veckodag förra veckan, för omsättningens jämförelse. */
  const [listDate, setListDate] = useState<string | null>(null)
  const [lastWeek, setLastWeek] = useState<{ key: string; orders: Order[] } | null>(null)
  /** Betalda för sent, från de senaste dagarna (nyckeln är platsen). */
  const [late, setLate] = useState<{ key: string; orders: Order[] } | null>(null)
  const [lateTick, setLateTick] = useState(0)
  /** Gårdagens lista (nyckeln är platsen och dagens datum), för det som inte hann bli klart före midnatt. */
  const [earlier, setEarlier] = useState<{ key: string; orders: Order[] } | null>(null)
  const earlierRead = useRef<{ key: string; orders: Order[]; at: number } | null>(null)
  const earlierBusy = useRef<string | null>(null)
  /** Den senast hämtade listan: vid midnatt är den gårdagens. */
  const lastList = useRef<{ locationId: string; date: string; orders: Order[] } | null>(null)
  /** Vilket bord (eller avhämtning) tavlan visar; "all" = alla. */
  const [place, setPlace] = useState(ALL)
  /** Efter "Klar att servera": vilket bord maten ska till, stort överst. */
  const [serveTo, setServeTo] = useState<Order | null>(null)
  const now = useNow()
  /** Skärmläsarens besked om nya beställningar ("Ny beställning #12, Bord 7"). */
  const [announce, setAnnounce] = useState('')
  /** Beställningen som rutan Ny beställning öppnade: visas och markeras när den finns på tavlan. */
  const [focusId, setFocusId] = useState<string | null>(null)
  const [flashId, setFlashId] = useState<string | null>(null)
  /** Fanns beställningen inte i listan hämtas den om en gång innan markeringen ges upp. */
  const focusRetried = useRef(false)
  /**
   * ?vy=: utan värde Bord (kartan över borden) när bordsbeställningar finns,
   * annars onlinelistan; ordrar = onlinelistan; kok = köksskärmen (?station=).
   */
  const [params, setParams] = useState(() => new URLSearchParams(window.location.search))
  /** Bordens nummer i den gällande ritningen, samma som i Layout. */
  const { labels } = useTables(locationId)
  const labelsRef = useRef(labels)
  useEffect(() => {
    labelsRef.current = labels
  }, [labels])
  const kds = params.get('vy') === 'kok'
  const vy = params.get('vy')
  const bord = tableOrders && (!vy || vy === 'bord')
  const ordersVy = tableOrders ? 'ordrar' : null
  function view(next: { vy?: string | null; station?: string | null; kalla?: string | null }) {
    const p = new URLSearchParams(params)
    for (const [k, v] of Object.entries(next)) {
      if (v) p.set(k, v)
      else p.delete(k)
    }
    const query = p.toString()
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${query ? `?${query}` : ''}`)
    setParams(p)
  }

  /** Gårdagen, vid sidan av dagens lista: är den långsam väntar inga nya beställningar på den. */
  const readEarlier = useCallback(async (loc: string, date: string) => {
    const key = `${loc}|${date}`
    const last = earlierRead.current
    if (earlierBusy.current === key) return
    if (last?.key === key && !last.orders.some(stillOpen) && Date.now() - last.at < EARLIER_IDLE_MS) return
    earlierBusy.current = key
    const at = edits.current
    try {
      const { orders: before } = await listOrders(loc, addDays(date, -1))
      const now = lastList.current
      if (at !== edits.current || `${now?.locationId}|${now?.date}` !== key) return
      earlierRead.current = { key, orders: before, at: Date.now() }
      setEarlier({ key, orders: before })
    } catch {
      // Det senast kända står kvar, och den provas igen nästa gång.
    } finally {
      if (earlierBusy.current === key) earlierBusy.current = null
    }
  }, [])

  const refresh = useCallback(async () => {
    if (!locationId) return
    const mine = ++seq.current
    const at = edits.current
    const stale = () => mine !== seq.current || at !== edits.current
    try {
      const startedAt = Date.now()
      const list = await listOrders(locationId)
      if (stale()) return
      // Larmet (ljud och rutan Ny beställning) matas med samma lista; skalet hämtar inget medan sidan gör det.
      feedOrders(locationId, list.orders, 'page', { startedAt })
      const ids = new Set(list.orders.map((o) => o.orderId))
      if (seen.current) {
        const added = list.orders.filter((o) => !seen.current!.has(o.orderId))
        if (added.length) {
          setFresh((prev) => new Set([...prev, ...added.map((o) => o.orderId)]))
          setAnnounce(added.map((o) => `Ny beställning${o.number != null ? ` #${o.number}` : ''}, ${where(o, labelsRef.current)}`).join('. '))
        }
      }
      seen.current = ids
      // Nytt datum: listan som visades är gårdagens, så inget kort försvinner vid midnatt.
      const shownBefore = lastList.current
      if (list.date && shownBefore?.locationId === locationId && shownBefore.date === addDays(list.date, -1)) {
        const key = `${locationId}|${list.date}`
        earlierRead.current = { key, orders: shownBefore.orders, at: 0 }
        setEarlier({ key, orders: shownBefore.orders })
      }
      lastList.current = { locationId, date: list.date, orders: list.orders }
      setOrders(list.orders)
      setOrdering(list.ordering)
      setListDate(list.date)
      setLoadError(null)
      if (list.date) void readEarlier(locationId, list.date)
    } catch (err) {
      if (stale()) return
      setLoadError(errorText(err, 'Beställningarna kunde inte visas.'))
      return false
    }
    // Skrivarens läge: går det inte att hämta står det senast kända kvar.
    getPrintStatus(locationId).then(setPrint).catch(() => undefined)
  }, [locationId, readEarlier])

  useEffect(() => {
    if (!locationId) return
    void refresh()
  }, [locationId, refresh])
  // Levande: var tionde sekund medan fliken syns, direkt vid fokus och efter egna ändringar.
  useLiveRefresh(refresh, { enabled: Boolean(locationId), everyMs: POLL_MS, maxBackoffMs: SERVICE_MAX_BACKOFF_MS })

  // Rutan Ny beställning: en rad öppnar tavlan (alla bord, ingen annan vy) med beställningen markerad.
  useEffect(() => {
    const waiting = takeOrderFocus()
    if (waiting) setFocusId(waiting)
    return onOrderFocus((id) => setFocusId(id))
  }, [])
  useEffect(() => {
    if (!focusId) return
    if (kds || bord) {
      view({ vy: ordersVy })
      return
    }
    if (place !== ALL) {
      setPlace(ALL)
      return
    }
    if (orders === null) return
    const el = document.getElementById(`order-${focusId}`)
    // Den kan vara från igår: gårdagen är inte hämtad än.
    if (!el && listDate && earlier?.key !== `${locationId}|${listDate}`) return
    if (!el && !focusRetried.current) {
      focusRetried.current = true
      void refresh()
      return
    }
    focusRetried.current = false
    setFocusId(null)
    if (!el) return
    el.scrollIntoView?.({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' })
    el.focus({ preventScroll: true })
    setFlashId(focusId)
    // view() är en vanlig funktion i komponenten; effekten följer bara det som avgör var kortet står.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId, orders, earlier, listDate, kds, bord, place])
  useEffect(() => {
    if (!flashId) return
    const t = window.setTimeout(() => setFlashId(null), 2400)
    return () => window.clearTimeout(t)
  }, [flashId])

  // Förra veckans dag hämtas en gång per dag, inte var tionde sekund.
  useEffect(() => {
    if (!locationId || !listDate || support) return
    let cancelled = false
    listOrders(locationId, addDays(listDate, -7))
      .then((l) => !cancelled && setLastWeek({ key: `${locationId}|${listDate}`, orders: l.orders }))
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [locationId, listDate, support])

  // Betalda för sent, från dagarna före idag, då och då (betalningen kan komma medan sidan är öppen).
  useEffect(() => {
    if (!locationId || !listDate || support) return
    let cancelled = false
    const byDay = async () => {
      const days = LATE_DAYS.map((n) => addDays(listDate, -n))
      const lists = await Promise.all(days.map((day) => listOrders(locationId, day).then((l) => l.orders, () => null)))
      if (cancelled) return
      setLate((prev) => ({
        key: locationId,
        orders: lists.flatMap((l, i) =>
          // En dag som inte gick att hämta behåller det som redan syns.
          l ?? (prev?.key === locationId ? prev.orders.filter((o) => o.date === days[i]) : [])).filter((o) => o.paidLate),
      }))
    }
    const at = edits.current
    listLate(locationId)
      .then((list) => {
        if (!list) return byDay()
        // Ett svar från före en ändring tar inte tillbaka den.
        if (cancelled) return
        if (at === edits.current) setLate({ key: locationId, orders: list })
        else setLateTick((n) => n + 1)
      })
      .catch(() => undefined)
    const timer = window.setTimeout(() => setLateTick((n) => n + 1), LATE_EVERY_MS)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [locationId, listDate, support, lateTick])
  const lateOrders = [
    ...new Map([...(late?.key === locationId ? late.orders : []), ...(orders ?? []).filter((o) => o.paidLate)]
      .map((o) => [o.orderId, o])).values(),
  ].filter(lateUnsettled)
  const carried = useMemo(() => {
    if (earlier?.key !== `${locationId}|${listDate}`) return []
    const today = new Set((orders ?? []).map((o) => o.orderId))
    return earlier.orders.filter((o) => !today.has(o.orderId) && (stillOpen(o) || stillOwed(o)))
  }, [earlier, locationId, listDate, orders])
  /** Allt köket har framför sig: dagens lista och det som är kvar sedan igår. */
  const current = useMemo(() => (orders === null ? null : [...carried, ...orders]), [carried, orders])
  const carriedIds = new Set(carried.map((o) => o.orderId))
  /** Svaret efter en ändring, i dagens lista, igår eller bland de sent betalda. */
  function replace(updated: Order) {
    edits.current += 1
    const swap = (list: Order[]) => list.map((o) => (o.orderId === updated.orderId ? updated : o))
    setOrders((prev) => swap(prev ?? []))
    setEarlier((prev) => prev && { ...prev, orders: swap(prev.orders) })
    if (earlierRead.current) earlierRead.current.orders = swap(earlierRead.current.orders)
    if (lastList.current) lastList.current.orders = swap(lastList.current.orders)
    setLate((prev) => prev && { ...prev, orders: swap(prev.orders) })
  }

  const newCount = (current ?? []).filter((o) => o.status === 'confirmed' && !o.paidLate && !isLater(o, now)).length
  useEffect(() => {
    const before = document.title
    document.title = newCount ? `(${newCount}) Beställningar` : 'Beställningar'
    return () => {
      document.title = before
    }
  }, [newCount])

  async function move(order: Order, status: StaffMove) {
    if (!locationId) return
    setBusy(order.orderId)
    setActionError(null)
    edits.current += 1
    try {
      const updated = await moveOrder(locationId, order, status)
      if (updated.mode === 'table' && status === 'ready') setServeTo(updated)
      else if (serveTo?.orderId === updated.orderId) setServeTo(null)
      replace(updated)
      setFresh((prev) => {
        const next = new Set(prev)
        next.delete(order.orderId)
        return next
      })
    } catch (err) {
      setActionError(moveErrorText(err))
      if (order.paidLate) setLateTick((n) => n + 1)
      void refresh()
    } finally {
      setBusy(null)
      setConfirmCancel(null)
    }
  }

  async function refund(order: Order, input: { amount: number; reason?: string; notifyGuest: boolean }) {
    if (!locationId) return
    edits.current += 1
    try {
      replace(await refundOrder(locationId, order, input))
    } catch (err) {
      if (order.paidLate) setLateTick((n) => n + 1)
      void refresh()
      throw err
    }
  }

  /** "Återbetalt": gästen har fått pengarna på annat sätt. Går inte att ångra, så en fråga först. */
  async function repaid(order: Order) {
    if (!locationId) return
    if (!(await ask({ title: `Har gästen fått tillbaka ${kronor(order.repayOre!)}?`, confirmLabel: 'Ja, återbetalt' }))) return
    setBusy(order.orderId)
    setActionError(null)
    edits.current += 1
    try {
      replace(await markRepaid(locationId, order))
    } catch (err) {
      setActionError(moveErrorText(err))
      if (order.paidLate) setLateTick((n) => n + 1)
      void refresh()
    } finally {
      setBusy(null)
    }
  }
  const repaidButton = (order: Order, className = '') =>
    !support && (order.repayOre ?? 0) > 0 ? (
      <button type="button" className={`btn outline square ${className}`} disabled={busy === order.orderId}
        aria-label={`Återbetalt ${kronor(order.repayOre!)} till gästen${order.number != null ? ` (#${order.number})` : ''}`}
        onClick={() => void repaid(order)}>
        Återbetalt {kronor(order.repayOre!)}
      </button>
    ) : null

  const canRefund = (order: Order) => !support && isOwner && refundLeft(order).total > 0
  const refunding = refundingId ? [...lateOrders, ...(current ?? [])].find((o) => o.orderId === refundingId) ?? null : null

  async function pause(minutes: number) {
    if (!locationId) return
    setActionError(null)
    edits.current += 1
    try {
      const result = await pauseOrdering(locationId, minutes)
      edits.current += 1
      setOrdering(result.ordering)
    } catch (err) {
      setActionError(errorText(err, 'Pausen ändrades inte.'))
    }
  }

  // Filtret: borden (och avhämtning) som finns bland dagens beställningar.
  const places = new Map<string, string>()
  for (const o of current ?? []) places.set(placeKey(o), where(o, labels))
  const placeOptions = [...places].sort((a, b) =>
    a[0] === 'pickup' ? -1 : b[0] === 'pickup' ? 1 : a[1].localeCompare(b[1], 'sv', { numeric: true }),
  )
  const placeValue = places.has(place) ? place : ALL
  const shown = (current ?? []).filter((o) => placeValue === ALL || placeKey(o) === placeValue)
  const active = shown.filter((o) => ['confirmed', 'preparing', 'ready'].includes(o.status) && !o.paidLate && !isLater(o, now))
  const laterOrders = shown.filter((o) => isLater(o, now)).sort((a, b) => byDue(a.pickupAt, b.pickupAt))
  const done = shown.filter((o) => o.status === 'completed' || o.status === 'cancelled')
  const revenue = support ? null : revenueToday(orders)
  const lastWeekOrders = lastWeek?.key === `${locationId}|${listDate}` ? lastWeek.orders : null
  // Restaurangerna ligger i Europe/Stockholm (clockIn faller tillbaka dit).
  const revenueBefore = revenueUntil(lastWeekOrders, clockIn(null), null)
  /** Bongarna har beställningens id; borden och dagen hämtas härifrån. */
  const ticketTables = useMemo(
    () => new Map((current ?? []).filter((o) => o.tableId).map((o) => [o.orderId, o.tableId!])),
    [current],
  )
  const dateOf = (order: Order) => order.date ?? listDate ?? undefined
  const readyTimes = useMemo(
    () => new Map((current ?? []).filter((o) => o.readyEstimate).map((o) => [o.orderId, o.readyEstimate!])),
    [current],
  )
  const collected = useCollected(locationId, current, listDate, kds)
  /** Bordet som knapp till Layout (bordet markerat), avhämtning som text. */
  function tableChip(order: Order, className: string, iconSize?: number) {
    if (order.mode !== 'table') return <span className={className}>Avhämtning</span>
    return (
      <OrderTableLink tableId={order.tableId} tableLabel={order.tableLabel} labels={labels}
        date={dateOf(order)} className={className} iconSize={iconSize} />
    )
  }
  function card(order: Order) {
    const st = staggerItem(stagger, cardIndex++)
    const isBusy = busy === order.orderId
    const confirming = confirmCancel === order.orderId
    const stations = print?.tickets?.[order.orderId] ?? []
    const later = isLater(order, now)
    const state = order.paidLate || later ? null : COLUMNS.find((c) => c.status === order.status)
    const allergies = [...new Set(order.lines.flatMap((l) => (l.allergy ? [l.allergy] : [])))].join(', ')
    const waiting = !order.paidLate && (order.status === 'confirmed' || order.status === 'preparing')
    return (
      <article
        key={order.orderId}
        id={`order-${order.orderId}`}
        tabIndex={-1}
        data-flip={order.orderId}
        style={st.style}
        className={`order-card order-card--${order.status}${allergies ? ' order-card--allergy' : ''}${fresh.has(order.orderId) ? ' fresh' : ''}${flashId === order.orderId ? ' is-focus' : ''}${st.className}`}
        aria-label={`Beställning ${order.number ?? ''}, ${where(order, labels)}`}
      >
        <header className="order-card-head">
          {state && <span className="ticket-state">{STATE_TEXT[order.status]}</span>}
          {carriedIds.has(order.orderId) && <span className="order-earlier">Igår</span>}
          <span className="order-number">{order.number != null ? `#${order.number}` : null}</span>
          {tableChip(order, order.mode === 'table' ? 'order-place order-place--table' : 'order-place', 18)}
          {waiting && order.readyEstimate ? <PromisedTime at={order.readyEstimate} now={now} table={order.mode === 'table'} /> : (
            <span className="order-time" title={order.paidLate ? 'Beställd till' : 'Betald'}>
              {order.paidLate && order.date ? longDate(order.date) : clock(order.confirmedAt)}
            </span>
          )}
        </header>
        {order.paidLate && (
          <p className="form-error order-late">
            <strong>Betald för sent.</strong> Tillagas inte.{onlyRepayLeft(order) ? null : ' Betala tillbaka till gästen.'}
          </p>
        )}
        {later && <p className="cell-muted order-kitchen-at">Till köket {clock(order.kitchenAt)}</p>}
        {allergies && <p className="kds-allergy">Allergi: {allergies}, kontrollera innan maten går ut</p>}
        {order.mode === 'table' && order.status === 'ready' && (
          <p className="order-serve-to">Bär till {tableChip(order, 'order-serve-chip')}</p>
        )}
        {print?.orders[order.orderId] && (
          <span className={`status-badge order-print ${print.orders[order.orderId] === 'FAILED' ? 'cancelled' : 'waiting'}`}>
            {JOB_TEXT[print.orders[order.orderId]]}
          </span>
        )}
        {stations.length > 0 && (
          <ul className="order-stations" aria-label="Bongar per station">
            {stations.map((st) => (
              <li key={st.stationId} className={`order-station order-station--${st.status}`}>
                {st.stationName}: {TICKET_TEXT[st.status]}
              </li>
            ))}
          </ul>
        )}
        <ul className="order-lines">
          {order.lines.map((line, i) => (
            <li key={`${line.menuItemId}-${i}`}>
              <strong>{line.quantity} ×</strong> {line.name}
              {line.options?.map((o) => (
                <span key={`${o.group}-${o.choice}`} className="order-line-note">+ {o.group}: {o.choice}</span>
              ))}
              {line.note && <span className="order-line-note">{line.note}</span>}
              {line.allergy && <span className="order-line-allergy">Allergi: {line.allergy}</span>}
            </li>
          ))}
        </ul>
        {order.notes && <p className="order-notes">”{order.notes}”</p>}
        <p className="order-meta cell-muted">
          {order.customerName}
          {order.customerPhone ? <> · <span className="order-meta-phone">{order.customerPhone}</span></> : ''} {support ? null : <> · <Num pace="service">{kronor(order.totalAmount)}</Num></>}
          {!support && <PaidWith order={order} />}
          {!support && refundLabel(order) ? <span className="order-refunded"> · {refundLabel(order)}</span> : null}
          {!support && order.discount ? ` (rabatt ${order.discount.percent} %, kod ${order.discount.code})` : ''}
        </p>
        {!support && <RefundFailedNote order={order} />}
        {/* Under raden den gäller; på en pågående beställning får den inte se ut som "Klar - skicka sms". */}
        {!onlyRepayLeft(order) && repaidButton(order, 'order-repaid')}
        <div className="order-actions">
          {order.status === 'confirmed' && !order.paidLate && (
            <button type="button" className={`btn square ${later ? 'outline order-start' : 'primary'}`} disabled={isBusy}
              onClick={() => void move(order, 'preparing')}>
              {later ? 'Påbörja nu - skicka sms' : 'Påbörja - skicka sms'}
            </button>
          )}
          {order.status === 'preparing' && !order.paidLate && (
            <button type="button" className="btn primary square" disabled={isBusy}
              onClick={() => void move(order, 'ready')}>
              {order.mode === 'pickup' ? 'Klar - skicka sms' : 'Klar att servera'}
            </button>
          )}
          {order.status === 'ready' && !order.paidLate && (
            <button type="button" className="btn primary square" disabled={isBusy}
              onClick={() => void move(order, 'completed')}>
              {order.mode === 'pickup' ? 'Hämtad' : `Serverad vid ${where(order, labels)}`}
            </button>
          )}
          {onlyRepayLeft(order) && repaidButton(order)}
          {support || order.status === 'cancelled' || onlyRepayLeft(order) ? null : confirming ? (
            <>
              <button type="button" className="btn danger-outline square order-cancel-confirm" disabled={isBusy}
                onClick={() => void move(order, 'cancelled')}>
                {cancelConfirmLabel(order)}
              </button>
              <button type="button" className="btn outline square" onClick={() => setConfirmCancel(null)}>
                Behåll
              </button>
            </>
          ) : (
            <>
              {canRefund(order) && (
                <button type="button" className={`btn square ${order.paidLate && !order.repayOre ? 'primary' : 'outline'}`} disabled={isBusy}
                  onClick={() => setRefundingId(order.orderId)}>
                  Återbetala
                </button>
              )}
              <button type="button" className="btn outline square order-cancel" disabled={isBusy}
                onClick={() => setConfirmCancel(order.orderId)}>
                {paidBackByHand(order) ? 'Återbetald på annat sätt' : 'Avbryt'}
              </button>
            </>
          )}
        </div>
      </article>
    )
  }

  return (
    <>
      <AdminTopbar
        title="Beställningar"
        actions={tableOrders && inRouter ? <NewTableOrderButton /> : undefined}
      />
      <main className={kds ? 'admin-main orders-main orders-kok' : 'admin-main orders-main'}>
        {inRouter && <FollowAddress onSearch={setParams} />}
        {!locationId ? (
          resolving ? (
            <SkelPage label="Hämtar platsen">
              <OrdersBoardSkeleton />
            </SkelPage>
          ) : (
            <NoLocation />
          )
        ) : (
          <>
            <Segmented
              className="orders-views"
              label="Vy"
              value={bord ? 'bord' : kds ? 'kok' : 'lista'}
              onChange={(v) => view({ vy: v === 'bord' ? 'bord' : v === 'kok' ? 'kok' : ordersVy })}
              options={[
                ...(tableOrders ? [{ value: 'bord' as const, label: 'Bord' }] : []),
                {
                  value: 'lista' as const,
                  label: (
                    <>
                      Beställningar
                      {tableOrders && <CountPill count={newCount} label={`${newCount} nya`} />}
                    </>
                  ),
                },
                { value: 'kok' as const, label: 'Köksskärm' },
              ]}
            />
            {ordering && !(kds && ordering.open) && <OrderStatusLine ordering={ordering} onPause={(m) => void pause(m)} />}
            {actionError && (
              <ErrorNote text={actionError} />
            )}
            {loadError && (
              <ErrorNote text={loadError} />
            )}
            {!kds && lateOrders.length > 0 && (
              <section className="orders-late" aria-label="Betalda för sent">
                <h2 className="orders-column-title">
                  Betalda för sent <span className="cell-muted"><Num pace="service">{lateOrders.length}</Num></span>
                </h2>
                <div className="orders-late-list">{lateOrders.map(card)}</div>
              </section>
            )}
            {!bord && serveTo && (
              <div className="orders-serve" role="status">
                <span>
                  #{serveTo.number ?? ''} är klar. Bär maten till
                  {tableChip(serveTo, 'orders-serve-table', 26)}
                </span>
                <button type="button" className="btn outline square" onClick={() => setServeTo(null)}>
                  OK
                </button>
              </div>
            )}
            <p className="sr-only" aria-live="polite">{announce}</p>
            <PrinterFault status={print} onShowTickets={kds ? null : () => view({ vy: 'kok' })} />
            {bord ? (
              <TablesBoard key={locationId} locationId={locationId} isOwner={isOwner}
                arrivals={!tenant?.entitlements || hasFeature(tenant, 'reservations')}
                canDropIn={inRouter && Boolean(tenant) && (!tenant?.entitlements || hasFeature(tenant, 'reservations')) && canOpen(tenant, 'bokningar')}
                canExtend={canOpen(tenant, 'bokningar')} />
            ) : kds ? (
              <KitchenDisplay key={locationId} locationId={locationId} station={params.get('station') ?? kdsStation()}
                onStation={(station) => { saveKdsStation(station); view({ station }) }} labels={labels} tableIds={ticketTables}
                date={listDate ?? undefined} source={params.get('kalla') ?? kdsSource()}
                onSource={(kalla) => { saveKdsSource(kalla); view({ kalla }) }} readyTimes={readyTimes} collected={collected}
                tools={(
                  <div className="kds-tools">
                    {ordering?.open && (
                      <div className="kds-tool" data-tour="orders-pause">
                        <span aria-hidden="true">Pausa</span>
                        <PauseSelect onPause={(m) => void pause(m)} />
                      </div>
                    )}
                    {inRouter && <FullscreenButton search={kdsSearch(params.get('station'), params.get('kalla'))} />}
                  </div>
                )} />
            ) : <>
            {placeOptions.length > 1 && (
              <div className="orders-filter">
                <label htmlFor="orders-place">Visa</label>
                <Select id="orders-place" value={placeValue} onChange={(e) => setPlace(e.target.value)}>
                  <option value={ALL}>Alla bord och avhämtning</option>
                  {placeOptions.map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </Select>
                {placeValue !== ALL && (
                  <button type="button" className="btn outline square" onClick={() => setPlace(ALL)}>
                    Visa alla
                  </button>
                )}
              </div>
            )}
            {orders === null && !loadError ? (
              <SkelPage label="Hämtar beställningar">
                <OrdersBoardSkeleton />
              </SkelPage>
            ) : (
              <div className="orders-board" data-tour="orders-board" ref={boardRef}>
                {COLUMNS.map((column) => {
                  const items = active.filter((o) => o.status === column.status)
                  if (column.status !== 'ready') {
                    items.sort((a, b) => byDue(a.readyEstimate ?? a.confirmedAt, b.readyEstimate ?? b.confirmedAt))
                  }
                  return (
                    <section key={column.status} className="orders-column" aria-label={column.title}>
                      <h2 className="orders-column-title">
                        {column.title} <span className="cell-muted"><Num pace="service">{items.length}</Num></span>
                      </h2>
                      {items.length ? items.map(card) : <p className="cell-muted">{column.empty}</p>}
                    </section>
                  )
                })}
                {laterOrders.length > 0 && (
                  <section className="orders-later" aria-label="Senare">
                    <h2 className="orders-column-title">
                      Senare <span className="cell-muted"><Num pace="service">{laterOrders.length}</Num></span>
                    </h2>
                    <div className="orders-late-list">{laterOrders.map(card)}</div>
                  </section>
                )}
              </div>
            )}
            {done.length > 0 && (
              // En återbetalning som inte kom fram syns direkt: listan står då öppen.
              <details className="admin-card orders-done" open={done.some(repayDue) || undefined}>
                <summary>
                  Avslutade idag ({done.length})
                </summary>
                <ul>
                  {done.map((o) => (
                    <li key={o.orderId}>
                      <span>
                        {carriedIds.has(o.orderId) && <><span className="order-earlier">Igår</span> · </>}
                        {o.number != null ? `#${o.number} · ` : ''}{tableChip(o, 'orders-done-place')} · {o.customerName}{support ? null : <> · <Num pace="service">{kronor(o.totalAmount)}</Num></>}
                        {!support && <PaidWith order={o} />} ·{' '}
                        {o.status === 'cancelled'
                          ? (support || repayDue(o) ? 'Avbruten' : 'Avbruten, återbetald')
                          : `Klar ${clock(o.completedAt)}`}
                        {!support && refundLabel(o) ? <span className="order-refunded"> · {refundLabel(o)}</span> : null}
                      </span>
                      {canRefund(o) && (
                        <button type="button" className="btn outline square orders-done-refund"
                          aria-label={`Återbetala #${o.number ?? ''}`} onClick={() => setRefundingId(o.orderId)}>
                          Återbetala
                        </button>
                      )}
                      {!support && <RefundFailedNote order={o} className="orders-done-warning" />}
                      {repaidButton(o, 'outline orders-done-repaid')}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {!support && (
              <section className="orders-revenue" aria-label="Dagens siffror">
                <StatTile label="Betalt online idag" value={revenue ? kronor(revenue.amount) : '-'} loading={orders === null} pace="service"
                  trend={revenue ? trendOf(revenue.amount, revenueBefore, 'revenue', 'samma tid förra veckan') : undefined} />
              </section>
            )}
            </>}
          </>
        )}
        {confirmEl}
      </main>
      {!support && refunding && (
        <RefundDialog
          title={`Återbetala #${refunding.number ?? ''}, ${where(refunding, labels)}`}
          remaining={refundLeft(refunding).total}
          summaryFor={(ore) => refundSummary(refunding, ore)}
          canNotify={Boolean(refunding.customerEmail || refunding.customerPhone)}
          note={refunding.giftCard?.debitedOre && refunding.giftCard.refundableOre === undefined
            ? `Presentkortets del (${kronor(refunding.giftCard.debitedOre)}) kommer tillbaka bara om beställningen avbryts.`
            : undefined}
          onRefund={(input) => refund(refunding, input)}
          onDone={() => setRefundingId(null)}
          onClose={() => setRefundingId(null)}
        />
      )}
    </>
  )
}

/** " · Visa ****4242" efter beloppet (presentkortet först); inget utan uppgift. */
function PaidWith({ order }: { order: Order }) {
  const parts = orderPaidParts(order)
  if (!parts.length) return null
  return (
    <span className="order-paid-with">
      {' · '}
      {parts.map((part, i) => (
        <span key={part}>
          {i > 0 ? ' + ' : ''}
          <span className="order-nowrap">{part}</span>
        </span>
      ))}
    </span>
  )
}

/** En återbetalning som inte kom fram (Swish, eller ett makulerat presentkort): restaurangen betalar tillbaka själv. */
function RefundFailedNote({ order, className = '' }: { order: Order; className?: string }) {
  const failed = refundFailedText(order.refundFailed, kronor)
  const gift = unreturned(order)
  if (order.repayOre === 0) return <p className={`cell-muted order-refund-failed ${className}`.trim()}>Återbetalt på annat sätt</p>
  // En del är redan klar: bara det som är kvar.
  if (order.repayOre !== undefined && order.repayOre !== failedTotal(order) + gift) {
    return <p className={`form-error order-refund-failed ${className}`.trim()}>Betala tillbaka {kronor(order.repayOre)}</p>
  }
  return (
    <>
      {failed ? <p className={`form-error order-refund-failed ${className}`.trim()}>{failed}</p> : null}
      {gift ? <p className={`form-error order-refund-failed ${className}`.trim()}>Betala tillbaka {kronor(gift)}</p> : null}
    </>
  )
}

/** Presentkortets del som inte gick att lägga tillbaka på kortet (öre). */
function unreturned(order: Order): number {
  return order.giftCard?.unreturnedOre ?? 0
}

function failedTotal(order: Order): number {
  return (order.refundFailed ?? []).reduce((sum, f) => sum + f.amount, 0)
}

/** Restaurangen har pengar kvar att betala gästen för hand (en äldre server kan inte markera det som klart). */
function repayDue(order: Order): boolean {
  return order.repayOre === undefined ? failedTotal(order) + unreturned(order) > 0 : order.repayOre > 0
}

/** Betald för sent och allt utom det som betalas för hand är tillbaka: "Klart" är det enda som är kvar. */
function onlyRepayLeft(order: Order): boolean {
  return Boolean(order.paidLate) && (order.repayOre ?? 0) > 0 && refundLeft(order).total === 0
}

/** En länk till sidan medan den redan visas (menyn, en notis) byter vy. */
function FollowAddress({ onSearch }: { onSearch: (params: URLSearchParams) => void }) {
  const { key, search } = useLocation()
  const seenKey = useRef(key)
  useEffect(() => {
    if (key === seenKey.current) return
    seenKey.current = key
    onSearch(new URLSearchParams(search))
  }, [key, search, onSearch])
  return null
}

/** Toppfältets huvudknapp: personalen tar en beställning vid bordet. */
function NewTableOrderButton() {
  const navigate = useNavigate()
  const phone = useSyncExternalStore(onPhoneChange, isPhoneWidth)
  return (
    <CtaButton className="orders-new-table" label={phone ? 'Ny order' : 'Ny bordsbeställning'} icon="plus" win="Kör!"
      aria-label={phone ? 'Ny order vid bord' : undefined} onClick={() => navigate(NEW_ORDER_PATH)} />
  )
}

function FullscreenButton({ search }: { search: string }) {
  const navigate = useNavigate()
  return (
    <button type="button" className="kds-tool" onClick={() => navigate(KITCHEN_FULLSCREEN_PATH + search)}>
      Helskärm
    </button>
  )
}

const PHONE_WIDTH = '(max-width: 599px)'
const isPhoneWidth = () => window.matchMedia?.(PHONE_WIDTH).matches ?? false
function onPhoneChange(changed: () => void) {
  const query = window.matchMedia?.(PHONE_WIDTH)
  query?.addEventListener?.('change', changed)
  return () => query?.removeEventListener?.('change', changed)
}

/** Medan beställningarna hämtas: tavlans tre kolumner med tomma glaslappar. */
function OrdersBoardSkeleton() {
  return (
    <div className="orders-board" aria-hidden="true">
      {COLUMNS.map((column) => (
        <section key={column.status} className="orders-column">
          <SkelBlock w={110} h={20} />
          {[0, 1].map((i) => (
            <SkelBox key={i} className="order-card" h={118}>
              <SkelBlock w="40%" h={16} />
              <SkelBlock w="80%" />
              <SkelBlock w="60%" />
            </SkelBox>
          ))}
        </section>
      ))}
    </div>
  )
}

/**
 * Vad en avbokning faktiskt betalar tillbaka: det som är kvar av kortdelen
 * (efter tidigare återbetalningar) och presentkortets del som inte redan
 * kommit tillbaka. Servern gör samma sak (manage-order _cancel).
 */
export function cancelRefund(order: Order): { card: number; gift: number } {
  const gift = order.giftCard?.refundableOre
    ?? Math.max((order.giftCard?.debitedOre ?? 0) - (order.giftCard?.refundedOre ?? 0), 0)
  const card =
    order.refundable ??
    Math.max(order.totalAmount - (order.giftCard?.debitedOre ?? 0) - (order.refund?.amount ?? 0), 0)
  return { card, gift }
}

/**
 * Betald för sent och inte uppklarad: pengar kvar att betala tillbaka, eller en
 * återbetalning som inte kom fram. Avbruten = uppklarad, utom när en återbetalning
 * kom tillbaka efter avbokningen: den har ingen sett än. En nyare server avgör själv (lateOpen).
 */
function lateUnsettled(order: Order): boolean {
  if (order.lateOpen !== undefined) return order.lateOpen
  if (order.status === 'cancelled') {
    const cancelled = Date.parse(order.cancelledAt ?? '')
    return unreturned(order) > 0 || Boolean(order.refundFailed?.some((f) => Date.parse(f.at ?? '') >= cancelled))
  }
  if (order.refundFailed?.length) return true
  const { card, gift } = cancelRefund(order)
  // Booqy-support får inga belopp (NaN): beställningen syns ändå.
  return !(card + gift <= 0)
}

/** Äldre server utan "Klart". Bara en återbetalning som inte kom fram är kvar: att avbryta betyder att gästen fått pengarna på annat sätt. */
function paidBackByHand(order: Order): boolean {
  const { card, gift } = cancelRefund(order)
  return order.repayOre === undefined && Boolean(order.paidLate && order.refundFailed?.length) && card + gift <= 0
}

function cancelConfirmLabel(order: Order) {
  if (paidBackByHand(order)) return 'Bekräfta: återbetald på annat sätt'
  const { card, gift } = cancelRefund(order)
  if (card + gift <= 0) return 'Bekräfta: avbryt'
  // Beloppet bryts aldrig mitt i ("1 234 / 567 kr").
  const kr = (ore: number) => <span className="order-nowrap">{kronor(ore)}</span>
  const parts = gift > 0 && card > 0 ? <> (presentkort {kr(gift)})</> : gift > 0 ? ' till presentkortet' : ''
  // Ett enda barn: knappen är flex med gap, som annars läggs in före beloppet.
  return <span>Bekräfta: avbryt och återbetala {kr(card + gift)}{parts}</span>
}
