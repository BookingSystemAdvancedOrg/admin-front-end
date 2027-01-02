import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { serverNow } from './serverClock'
import type { CSSProperties, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Bar, Button, Modal } from '@booqy/brand'
import { AdminTopbar } from '../../../shared/AdminTopbar'
import { ApiError, isApiConfigured } from '../../../shared/api'
import { BackButton } from '../../../shared/BackButton'
import { usePhoneNav } from '../../../shared/dock'
import { ErrorNote } from '../../../shared/ErrorNote'
import { booqyFaultText, errorText } from '../../../shared/errors'
import { Icon } from '../../../shared/Icon'
import { SERVICE_MAX_BACKOFF_MS, useLiveRefresh } from '../../../shared/live'
import { Loading } from '../../../shared/Loading'
import { useLocationId } from '../../../shared/location'
import { NoLocation } from '../../../shared/NoLocation'
import { tableNames, tableTitle } from '../../../shared/tables'
import { canOpen } from '../../../shared/access'
import { hasFeature, useTenant } from '../../../shared/tenant'
import { useAuth } from '../../auth/useAuth'
import type { Floor } from '../../layout-editor/data'
import { getReservation } from '../../bokningar/bookingsApi'
import type { Reservation } from '../../bokningar/bookingsApi'
import { flyToPrinter } from '../../printers/fly'
import { PrinterFault } from '../PrinterFault'
import '../bestallningar.css'
import {
  addLine,
  cartCount,
  cartTotal,
  coursesIn,
  makeLine,
  MAX_LINES,
  needsOptions,
  reconcile,
  replaceLine,
  sendPreview,
  setQuantity,
  toNewItems,
} from './cart'
import type { CartLine, LineExtra } from './cart'
import { COURSE_LABEL, COURSE_ORDER, defaultHold } from './courses'
import { clearDraft, loadDraft, loadPickerView, saveDraft, saveDraftJob, savePickerView } from './draft'
import type { Draft, DraftJob, PickerView } from './draft'
import { elapsed } from './FloorMap'
import { ItemEditor } from './ItemEditor'
import { addToTabPath, boardPath, DROP_IN_PATH, newOrderPath } from './links'
import { MenuGrid } from './MenuGrid'
import { OptionSheet } from './OptionSheet'
import { joinNames, OrderSummary, SendPreview } from './OrderSummary'
import { withoutTicket } from '../tables-board/tabState'
import { SwitchGuest, SeatConfirm } from './SeatConfirm'
import { SendBar } from './SendBar'
import { blockedText, firstName, partyOf, partyText, sameParty, seatedGuest, stillSeated, walkUpParty } from './tableState'
import type { Party } from './tableState'
import { PeakSuccess } from '../../../shared/motion/PeakSuccess'
import { TablePicker } from './TablePicker'
import {
  addItems,
  editTab,
  getFloorPlan,
  getTabMenu,
  listTabs,
  newRequestId,
  pollVersion,
  openTab,
  redispatchRound,
  TAB_POLL_MS,
  tabErrorText,
} from './tableOrderApi'
import type { Course, NewItem, SendResult, Tab, TableGuest, TableState, TabMenu, TabMenuItem, TabsResponse } from './types'
import './takeOrder.css'

/** Mock mode has no locations (local demo tenant); the mock store ignores the id. */
const MOCK_LOCATION = 'mock'
const GUEST_MAX = 60
const COVERS_MAX = 50
/** Back to the Bord view this long after a clean send. */
const DONE_MS = 1600

type Layout = 'phone' | 'sheet' | 'split' | 'monitor'

interface Inflight {
  requestId: string
  kind: 'open' | 'add'
  tabId: string | null
  tableId: string
  items: NewItem[]
  covers?: number
  guestName?: string
  reservationId?: string
  /** line key -> quantity sent, so only what was sent leaves the cart */
  sent: Map<string, number>
}

interface Done {
  result: SendResult
  stationNames: string[]
  held: { course: Course; quantity: number }[]
}

const storedJob = (job: Inflight): DraftJob => ({ ...job, sent: [...job.sent] })

/** Would a send to this party go out as that unanswered one (same table, same booking)? */
const answers = (job: Pick<DraftJob, 'tableId' | 'reservationId'>, p: Party) =>
  job.tableId === p.tableId && (job.reservationId ?? null) === p.reservationId

function covered(lines: CartLine[], sent: Map<string, number>): CartLine[] {
  return lines
    .map((l) => (sent.has(l.key) ? { ...l, quantity: l.quantity - sent.get(l.key)! } : l))
    .filter((l) => l.quantity > 0)
}

/** Network trouble or Booqy's fault: the request may have arrived, retry with the same id. */
function ambiguous(err: unknown): boolean {
  if (!(err instanceof ApiError)) return true
  return err.status === 0 || err.status >= 500 || err.status === 429 || err.code === 'timeout'
}

/**
 * Ny bordsbeställning: a waiter at the table picks the table (only one where
 * a guest has arrived, or one with an open order), taps what the guests order
 * from the whole active menu and sends it. The banner names the customer the
 * whole time, and unsent dishes stay theirs until the waiter says otherwise. Food goes to the
 * kitchen and drinks to the bar as tickets; courses can wait and be fired
 * later from Beställningar > Bord. Nobody pays here: the guests pay in the
 * restaurant's own POS afterwards and staff close the order there.
 */
export default function TakeOrderPage() {
  const { sub } = useAuth()
  const { locationId: realLocation, resolving } = useLocationId(sub)
  const locationId = realLocation ?? (isApiConfigured() ? null : MOCK_LOCATION)
  // Unsent dishes are each waiter's own: a shared tablet never hands one person's cart to the next.
  const draftAt = useCallback((loc: string) => `${loc}:${sub ?? ''}`, [sub])
  const { tenant } = useTenant()
  const isOwner = tenant?.role === 'owner_user'
  // Without bookings nobody can be marked arrived: every table takes an order.
  const arrivals = !tenant?.entitlements || hasFeature(tenant, 'reservations')
  // Utan Bokningar kan man varken markera Anlänt eller lägga in en drop-in.
  const canSeat = !tenant || canOpen(tenant, 'bokningar')
  const { tabId: routeTabId } = useParams()
  const [search] = useSearchParams()
  const navigate = useNavigate()
  const phone = usePhoneNav()

  const [data, setData] = useState<TabsResponse | null>(null)
  const version = useRef<number | undefined>(undefined)
  const lastFull = useRef<{ at: number; tabs: Tab[] }>({ at: 0, tabs: [] })
  const [menu, setMenu] = useState<TabMenu | null>(null)
  const [floors, setFloors] = useState<Floor[] | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [menuError, setMenuError] = useState(false)
  const [now, setNow] = useState(() => serverNow())

  const [lines, setLines] = useState<CartLine[]>([])
  const [holdOverride, setHoldOverride] = useState<Partial<Record<Course, boolean>>>({})
  const [covers, setCovers] = useState<number | null>(null)
  const [guestName, setGuestName] = useState('')
  const [draft, setDraft] = useState<Draft | null>(null)
  const dirty = useRef(false)

  const [pickerView, setPickerView] = useState<PickerView>('karta')
  const [changingTable, setChangingTable] = useState(false)
  /** Whose the unsent dishes are. */
  const [bound, setBound] = useState<Party | null>(null)
  /** The newest cart, for a send that answers later: dishes tapped meanwhile are not in its closure. */
  const linesRef = useRef(lines)
  const boundRef = useRef(bound)
  useLayoutEffect(() => {
    linesRef.current = lines
    boundRef.current = bound
  }, [lines, bound])
  /** Counts up when the cart is thrown away: a send from before it leaves the next cart alone. */
  const cartGen = useRef(0)
  /** The confirm card for a party picked in the table picker. */
  const [seat, setSeat] = useState<Party | null>(null)
  /** Changing customer while ordering: asks first, naming both. */
  const [switching, setSwitching] = useState<{ from: Party; to: Party } | null>(null)
  /** The booking in ?bokning= when the table list shows no such arrived guest. */
  const [named, setNamed] = useState<Named | null>(null)
  const [namedTry, setNamedTry] = useState(0)
  const [tableSheet, setTableSheet] = useState(false)
  const [optionFor, setOptionFor] = useState<TabMenuItem | null>(null)
  const [editing, setEditing] = useState<{ item: TabMenuItem; line: CartLine | null; note?: boolean } | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)

  // The order sheet is a modal: focus moves into it on open (the bar that
  // opened it unmounts), Escape closes it from anywhere, and focus returns
  // to the bar afterwards.
  useEffect(() => {
    if (!sheetOpen) return
    const raf = requestAnimationFrame(() => document.querySelector<HTMLElement>('.to-sheet-close')?.focus())
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSheetOpen(false)
    }
    document.addEventListener('keydown', onKey)
    return () => {
      cancelAnimationFrame(raf)
      document.removeEventListener('keydown', onKey)
      requestAnimationFrame(() => document.querySelector<HTMLElement>('.to-sendbar-sum')?.focus())
    }
  }, [sheetOpen])

  const [sending, setSending] = useState(false)
  const sendingRef = useRef(false)
  const inflight = useRef<Inflight | null>(null)
  const [retry, setRetry] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [done, setDone] = useState<Done | null>(null)
  const sendButton = useRef<HTMLButtonElement | null>(null)

  const rootRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(1200)
  const [frame, setFrame] = useState<{ left: number; width: number } | null>(null)

  /** A definite answer, or a change that voids the unanswered send: the next one is new. */
  const forgetJob = useCallback(() => {
    inflight.current = null
    if (locationId) saveDraftJob(draftAt(locationId), null)
  }, [locationId, draftAt])

  /* --- Data ---------------------------------------------------------------- */

  /** Poll replies in order: the number of the last request sent, and of the last answer taken. */
  const pollAsked = useRef(0)
  const pollApplied = useRef(0)
  const refresh = useCallback(async () => {
    if (!locationId) return
    try {
      const mine = ++pollAsked.current
      const res = await listTabs(locationId, pollVersion(version.current, lastFull.current.tabs, lastFull.current.at))
      // An older reply landing after a newer one (or after a write) would bring back what is gone.
      if (mine < pollApplied.current) return
      pollApplied.current = mine
      if ('unchanged' in res) return
      version.current = res.version
      lastFull.current = { at: Date.now(), tabs: res.tabs }
      setData(res)
      setLoadError(false)
    } catch {
      setLoadError(true)
      return false
    }
  }, [locationId])

  const lastLocation = useRef(locationId)
  useEffect(() => {
    if (!locationId) return
    if (lastLocation.current && lastLocation.current !== locationId) {
      // Another location: its tables are other tables, nothing unsent follows
      // (the old location's saved draft keeps its own unanswered send).
      dirty.current = false
      inflight.current = null
      cartGen.current += 1
      setRetry(false)
      setLines([])
      setBound(null)
    }
    lastLocation.current = locationId
    version.current = undefined
    // Phones and tablets in portrait: the list (a whole floor plan is small there) unless the waiter chose the map.
    setPickerView(loadPickerView(draftAt(locationId), window.innerWidth < 900 ? 'lista' : 'karta'))
    // Drafts kept per location before they were per person: taken over once, then gone.
    const legacy = loadDraft(locationId)
    if (legacy) clearDraft(locationId)
    setDraft(loadDraft(draftAt(locationId)) ?? legacy)
    void refresh()
    let cancelled = false
    getTabMenu(locationId).then(
      (m) => !cancelled && (setMenu(m), setMenuError(false)),
      () => !cancelled && setMenuError(true),
    )
    getFloorPlan(locationId).then(
      (f) => !cancelled && setFloors(f),
      () => !cancelled && setFloors([]),
    )
    return () => {
      cancelled = true
    }
  }, [locationId, refresh, draftAt])

  // The table picker and the open order follow other waiters live (5 s, visible tab only).
  useLiveRefresh(refresh, { enabled: Boolean(locationId), everyMs: TAB_POLL_MS, maxBackoffMs: SERVICE_MAX_BACKOFF_MS })
  // The menu follows Meny (a dish sold out) on the normal pulse.
  useLiveRefresh(
    () => locationId && getTabMenu(locationId).then((m) => setMenu(m)),
    { enabled: Boolean(locationId) },
  )

  useEffect(() => {
    const id = window.setInterval(() => setNow(serverNow()), 30_000)
    return () => window.clearInterval(id)
  }, [])

  /* --- Layout -------------------------------------------------------------- */

  useLayoutEffect(() => {
    const el = rootRef.current
    if (!el) return
    const measure = () => {
      const r = el.getBoundingClientRect()
      if (r.width > 0) setWidth(r.width)
      setFrame((f) => (f && f.left === r.left && f.width === r.width ? f : { left: r.left, width: r.width }))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    window.addEventListener('resize', measure)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [])

  const layout: Layout = phone ? 'phone' : width < 760 ? 'sheet' : width < 1250 ? 'split' : 'monitor'
  const sheetMode = layout === 'phone' || layout === 'sheet'

  // Side panel: from its top to the bottom of the screen, so Skicka never needs a scroll.
  const panelRef = useRef<HTMLElement | null>(null)
  const [panelKey, setPanelKey] = useState(0)
  const setPanel = useCallback((el: HTMLElement | null) => {
    if (el && el !== panelRef.current) {
      panelRef.current = el
      setPanelKey((k) => k + 1)
    }
  }, [])
  useEffect(() => {
    const el = panelRef.current
    if (!el || sheetMode) return
    let raf = 0
    const fit = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        // 12 px of air, below the customer banner when the panel sticks under it.
        const top = Math.max(el.getBoundingClientRect().top, parseFloat(getComputedStyle(el).top) || 12)
        el.style.setProperty('--to-panel-h', `${Math.max(360, Math.round(window.innerHeight - top - 12))}px`)
      })
    }
    fit()
    window.addEventListener('scroll', fit, { capture: true, passive: true })
    window.addEventListener('resize', fit)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('scroll', fit, { capture: true })
      window.removeEventListener('resize', fit)
    }
  }, [sheetMode, panelKey])

  /* --- Selection ----------------------------------------------------------- */

  const tabs = useMemo(() => data?.tabs ?? [], [data])
  const tables = useMemo(() => data?.tables ?? [], [data])
  const routeTab = routeTabId ? tabs.find((t) => t.tabId === routeTabId) ?? null : null
  const tableId = routeTab ? routeTab.tableId : routeTabId ? null : search.get('bord')
  const table: TableState | null = tableId ? tables.find((t) => t.tableId === tableId) ?? null : null
  // A table with an open order always adds to it (even when reached by ?bord=).
  const tab: Tab | null = routeTab ?? (table?.tabId ? tabs.find((t) => t.tabId === table.tabId) ?? null : null)
  const routeTabGone = Boolean(routeTabId && data && !routeTab)
  const bokning = routeTabId || !arrivals ? null : search.get('bokning')
  // The booking's table carries another party's open order (or one without a
  // guest, from before arrivals counted): never add to it by name.
  const wrongTab = Boolean(tab && bokning && tab.reservationId !== bokning)
  const seated = table && arrivals ? seatedGuest(table) : null
  const namedKey = table && bokning && (!tab || wrongTab) && seated?.reservationId !== bokning ? `${table.tableId}|${bokning}` : null
  useEffect(() => {
    if (!namedKey || !locationId || !bokning) return
    let off = false
    getReservation(locationId, bokning).then(
      (r) => !off && setNamed({ key: namedKey, booking: r }),
      (err) => {
        if (off) return
        if (err instanceof ApiError && err.status === 404) {
          setNamed({ key: namedKey, booking: null })
          return
        }
        // Not an answer about the guest: keep what is known, else say it did not load.
        const text = errorText(err, 'Gästen kunde inte hämtas.')
        setNamed((n) => (n?.key === namedKey && !n.error ? n : { key: namedKey, booking: null, error: text }))
      },
    )
    return () => {
      off = true
    }
  }, [namedKey, locationId, bokning, data?.version, namedTry])
  const checking = Boolean(namedKey && named?.key !== namedKey)
  const answer = namedKey && named?.key === namedKey ? named : null
  const booking = answer?.booking && stillSeated(answer.booking) ? answer.booking : null
  const here = booking && tableId && booking.tableIds.includes(tableId) ? booking : null
  /** The booking sits at another table now: where its order goes. */
  const moved: Party | null = booking && !here ? movedParty(booking, tables, tabs) : null
  const guest: TableGuest | null = !table || tab ? null
    : !bokning || seated?.reservationId === bokning ? seated
      : here ? guestOf(here) : null
  /** Who this order is for; null = no order can be taken here. */
  const current = !table || wrongTab ? null
    : partyOf(table, tab, guest) ?? (arrivals ? null : walkUpParty(table))
  const blocked = Boolean(table && !current && !checking)
  /** Unsent dishes that belong to nobody yet (an old draft): a table is picked first. */
  const unbound = lines.length > 0 && !bound
  /** The open order there now may be the one our unanswered first send made (a walk-up has no name to tell). */
  const ownSend = Boolean(bound && !bound.tabId && current && inflight.current?.kind === 'open'
    && answers(inflight.current, bound) && answers(inflight.current, current))
  const mismatch = lines.length > 0 && bound && current && !ownSend && !sameParty(bound, current) ? { from: bound, to: current } : null
  /** ?bord= without &bokning= (a bookmark, an old address): the guest is confirmed first. */
  const unconfirmed = !routeTabId && !bokning && !mismatch && !ownSend && current && (tab || guest) ? current : null
  const step: 'table' | 'menu' = !table || changingTable || blocked || unconfirmed || unbound ? 'table' : 'menu'

  // The same customer's order opened or moved: the unsent dishes follow it.
  useEffect(() => {
    if (!bound || !current || lines.length === 0 || !sameParty(bound, current)) return
    if (current.tableId === bound.tableId && (!current.tabId || current.tabId === bound.tabId)) return
    setBound({ ...current, reservationId: current.reservationId ?? bound.reservationId })
  }, [bound, current, lines.length])

  // A new table: covers and name from the guest there (staff can change them).
  const prefilled = useRef<string | null>(null)
  const prefillKey = table && !tab && guest ? `${table.tableId}|${guest.reservationId}` : null
  useEffect(() => {
    if (!prefillKey || !guest || mismatch || prefilled.current === prefillKey) return
    prefilled.current = prefillKey
    // A restored draft marks its guest as prefilled, so its own covers and name stay.
    setCovers(guest.partySize || null)
    setGuestName(guest.name)
  }, [prefillKey, guest, mismatch])

  const pathOf = (p: Party) =>
    p.tabId && tabs.some((t) => t.tabId === p.tabId) ? addToTabPath(p.tabId) : newOrderPath(p.tableId, p.reservationId)

  function drop() {
    if (locationId) clearDraft(draftAt(locationId))
    inflight.current = null
    cartGen.current += 1
    setRetry(false)
    dirty.current = false
    setDraft(null)
    setLines([])
    setHoldOverride({})
    setBound(null)
  }

  /** Goes to a customer; unsent dishes either come along (confirmed) or are dropped. */
  function go(to: Party, unsent: 'keep' | 'drop' = 'keep') {
    setChangingTable(false)
    setSeat(null)
    setSwitching(null)
    // The unanswered send survives a way back to where it went: its requestId is reused.
    if (inflight.current && !(unsent === 'keep' && answers(inflight.current, to))) {
      forgetJob()
      setRetry(false)
    }
    setError(null)
    setNotice(null)
    setDone(null)
    prefilled.current = null
    if (unsent === 'drop') drop()
    else if (lines.length > 0) {
      dirty.current = true
      setBound(to)
    }
    navigate(pathOf(to), { replace: Boolean(routeTabId || tableId) })
  }

  /** After a confirm card: dishes that are someone else's are asked about, never moved. */
  function proceed(to: Party) {
    if (lines.length > 0 && bound && !sameParty(bound, to)) {
      setSeat(null)
      setChangingTable(false)
      navigate(pathOf(to), { replace: true })
    } else go(to)
  }

  function pickTable(t: TableState) {
    const open = tabs.find((x) => x.tabId === t.tabId) ?? null
    const guestThere = arrivals || open ? partyOf(t, open) : null
    const to = guestThere ?? (arrivals ? null : walkUpParty(t))
    if (!to) return
    const from = lines.length > 0 ? bound : changingTable ? current : null
    if (from && !sameParty(from, to)) {
      setSwitching({ from, to })
      return
    }
    if (changingTable && t.tableId === tableId) {
      setChangingTable(false)
      return
    }
    // Picked from scratch (a seated guest or an open order): confirm the name first.
    if (!from && guestThere) {
      setSeat(to)
      return
    }
    go(to)
  }

  function changeView(v: PickerView) {
    setPickerView(v)
    if (locationId) savePickerView(draftAt(locationId), v)
  }

  /* --- Cart ---------------------------------------------------------------- */

  const hold = useMemo(
    () => ({ ...defaultHold(coursesIn(lines), tab), ...holdOverride }),
    [lines, tab, holdOverride],
  )

  useEffect(() => {
    if (!locationId || !dirty.current) return
    saveDraft(draftAt(locationId), {
      tableId: bound?.tableId ?? null,
      tabId: bound?.tabId ?? null,
      ...(bound ? { reservationId: bound.reservationId, who: bound.name, tableLabel: bound.tableLabel } : {}),
      covers,
      guestName,
      lines,
      holds: holdOverride,
      ...(inflight.current ? { job: storedJob(inflight.current) } : {}),
    })
  }, [locationId, lines, holdOverride, covers, guestName, bound, draftAt])

  // The cart follows Meny: new prices and stations, sold out or deleted dishes
  // leave with a notice. Not while a failed send waits for Försök igen: that
  // retry must stay the very same request (the server answers for the dish).
  useEffect(() => {
    if (!menu || inflight.current || lines.length === 0) return
    const next = reconcile(lines, menu)
    if (!next.changed) return
    setLines(next.lines)
    if (next.dropped.length) {
      dirty.current = true
      setNotice(`${next.dropped.join(', ')} går inte att beställa just nu och togs bort.`)
    }
  }, [menu, lines])

  function edit(next: (prev: CartLine[]) => CartLine[]) {
    dirty.current = true
    if (lines.length === 0 && current) setBound(current)
    setDone(null)
    setLines((prev) => {
      const out = next(prev)
      // Taking away something a failed send carried: that send is void, the next is new.
      const job = inflight.current
      if (job && [...job.sent].some(([key, q]) => (out.find((l) => l.key === key)?.quantity ?? 0) < q)) {
        forgetJob()
        setRetry(false)
      }
      return out
    })
  }

  function add(item: TabMenuItem, extra: LineExtra = {}) {
    const line = makeLine(item, extra)
    if (!lines.some((l) => l.key === line.key) && lines.length >= MAX_LINES) {
      setNotice(`Högst ${MAX_LINES} rader per gång. Skicka först, lägg sedan till resten.`)
      return
    }
    setNotice(null)
    edit((prev) => addLine(prev, line))
  }

  function onTileAdd(item: TabMenuItem) {
    if (needsOptions(item)) setOptionFor(item)
    else add(item)
  }

  function onTileRemove(item: TabMenuItem) {
    const last = [...lines].reverse().find((l) => l.menuItemId === item.menuItemId)
    if (last) edit((prev) => setQuantity(prev, last.key, last.quantity - 1))
  }

  /** The allergy and note buttons: the line as it is, never a new one. */
  function editNote(line: CartLine | undefined) {
    const item = line && menu?.items.find((i) => i.menuItemId === line.menuItemId)
    if (line && item) setEditing({ item, line, note: true })
  }

  function restoreDraft() {
    if (!draft) return
    const own = draft.tabId ? tabs.find((t) => t.tabId === draft.tabId) ?? null : null
    const at = tables.find((t) => t.tableId === (own?.tableId ?? draft.tableId)) ?? null
    const from: Party = {
      tableId: draft.tableId ?? '', tableLabel: draft.tableLabel ?? at?.label ?? '', tabId: draft.tabId,
      reservationId: draft.reservationId ?? null, name: draft.who ?? draft.guestName ?? '', covers: draft.covers,
    }
    const there = at ? partyOf(at, own ?? tabs.find((t) => t.tabId === at.tabId) ?? null) : null
    let to: Party | null = there && sameParty(from, there) ? there : null
    // Not the guest the table list shows: the booking itself decides (?bokning=).
    if (!to && at && !at.tabId && from.reservationId) to = { ...from, tableId: at.tableId, tabId: null }
    if (!to && !arrivals && at && !at.tabId && !from.tabId && !from.reservationId) to = walkUpParty(at)
    // A walk-up table has an order now, maybe from the unanswered send itself: send that again
    // first (the server answers for its requestId, or says the table is taken).
    if (!to && !arrivals && at?.tabId && !from.tabId && draft.job?.kind === 'open' && answers(draft.job, from)) to = walkUpParty(at)
    // An old draft that says neither booking, order nor name: the waiter picks the table.
    const nameless = !from.reservationId && !from.tabId && !from.name
    if (!to && draft.tableId && !nameless) {
      setNotice(`${partyText(from)} sitter inte kvar. Släng det osända.`)
      return
    }
    dirty.current = true
    // An unanswered send comes back with its requestId: Försök igen, never a second ticket.
    if (draft.job) {
      inflight.current = { ...draft.job, sent: new Map(draft.job.sent) }
      setRetry(true)
    }
    setLines(draft.lines)
    setHoldOverride(draft.holds ?? {})
    setCovers(draft.covers)
    setGuestName(draft.guestName ?? '')
    setDraft(null)
    setBound(to)
    if (!to) {
      setChangingTable(false)
      setNotice('Välj bord för rätterna.')
      navigate(newOrderPath(), { replace: true })
      return
    }
    prefilled.current = `${to.tableId}|${to.reservationId}`
    navigate(pathOf(to), { replace: true })
  }

  /* --- Send ---------------------------------------------------------------- */

  async function send() {
    if (sendingRef.current || !locationId || !table || !current || mismatch || unconfirmed || unbound || changingTable || lines.length === 0) return
    let job = inflight.current
    if (!job || job.tableId !== table.tableId || job.reservationId !== (current.reservationId ?? undefined)) {
      job = {
        requestId: newRequestId(),
        kind: tab ? 'add' : 'open',
        tabId: tab?.tabId ?? null,
        tableId: table.tableId,
        items: toNewItems(lines, hold),
        ...(!tab && covers ? { covers } : {}),
        ...(!tab && guestName.trim() ? { guestName: guestName.trim().slice(0, GUEST_MAX) } : {}),
        reservationId: current.reservationId ?? undefined,
        sent: new Map(lines.map((l) => [l.key, l.quantity])),
      }
      inflight.current = job
    }
    // Saved before it goes out: the app can be closed or reload mid-send.
    saveDraftJob(draftAt(locationId), storedJob(job))
    const gen = cartGen.current
    sendingRef.current = true
    setSending(true)
    setError(null)
    setNotice(null)
    try {
      const result = job.kind === 'open'
        ? await openTab(locationId, {
          requestId: job.requestId,
          tableId: job.tableId,
          items: job.items,
          ...(job.covers ? { covers: job.covers } : {}),
          ...(job.guestName ? { guestName: job.guestName } : {}),
          ...(job.reservationId ? { reservationId: job.reservationId } : {}),
        })
        : await addItems(locationId, job.tabId!, { requestId: job.requestId, items: job.items })
      const sent = job.sent
      forgetJob()
      setRetry(false)
      // The ticket flies to where it went (the "Skickas till" chips), before they leave the screen.
      const from = sendButton.current
      if (from) for (const st of result.round?.stations ?? []) flyToPrinter(from, st.stationId)
      // The cart as it is now: dishes added while the send was on its way stay, unsent.
      const sameCart = cartGen.current === gen
      const rest = sameCart ? covered(linesRef.current, sent) : []
      const owner = boundRef.current
      // Moved to another table meanwhile: the rest is that party's, not this order's.
      const elsewhere = !sameCart || Boolean(rest.length > 0 && owner && owner.tableId !== job.tableId)
      if (sameCart) {
        setLines(rest)
        if (rest.length === 0) {
          setBound(null)
          setHoldOverride({})
          clearDraft(draftAt(locationId))
          dirty.current = false
        } else {
          const next = owner && !elsewhere ? { ...owner, tabId: result.tab.tabId } : owner
          setBound(next)
          // Saved here too: the page may be closed by now, and the saved cart still holds what was sent.
          saveDraft(draftAt(locationId), {
            tableId: next?.tableId ?? null,
            tabId: next?.tabId ?? null,
            ...(next ? { reservationId: next.reservationId, who: next.name, tableLabel: next.tableLabel } : {}),
            covers,
            guestName,
            lines: rest,
            holds: holdOverride,
          })
          setNotice('Rätterna som lades till under tiden är inte skickade. Tryck Skicka.')
        }
      }
      setSheetOpen(false)
      const held = coursesFor(result.tab)
      setDone({
        result,
        stationNames: (result.round?.stations ?? []).map((s) => s.stationName),
        held,
      })
      mergeTab(result.tab)
      if (!elsewhere && routeTabId !== result.tab.tabId && job.kind === 'open') {
        navigate(addToTabPath(result.tab.tabId), { replace: true })
      }
      void refresh()
    } catch (err) {
      const info = tabErrorText(err)
      const code = err instanceof ApiError ? err.code : ''
      if (code === 'table_has_open_order' && info.tab) {
        // Another waiter opened this table a moment ago: add to theirs, keep every tap.
        forgetJob()
        setRetry(false)
        mergeTab(info.tab)
        navigate(addToTabPath(info.tab.tabId), { replace: true })
        setNotice(`${tableTitle(info.tab.tableLabel)} har redan en öppen beställning. Tryck Skicka så läggs rätterna till på den.`)
      } else if (code === 'tab_closed' || code === 'tab_parked') {
        // Closed, or parked as Ej betald by someone else: the cart stays, a new order takes it.
        forgetJob()
        setRetry(false)
        if (info.tab) mergeTab(info.tab)
        setBound((b) => (b ? { ...b, tabId: null } : b))
        navigate(newOrderPath(job.tableId, job.reservationId), { replace: true })
        setNotice(code === 'tab_parked'
          ? 'Notan är parkerad som Ej betald. Tryck Skicka så öppnas en ny beställning på bordet.'
          : 'Beställningen på bordet är stängd. Tryck Skicka så öppnas en ny.')
      } else if (ambiguous(err)) {
        // It may have arrived: Försök igen sends the very same request (same requestId).
        setRetry(true)
        setError(info.text)
      } else {
        forgetJob()
        setRetry(false)
        setError(info.text)
        if (code === 'menu_item_unavailable' && err instanceof ApiError) {
          const id = err.details?.menuItemId
          const name = lines.find((l) => l.menuItemId === id)?.name
          if (name) setError(`${name} går inte att beställa just nu. Ta bort den och skicka igen.`)
          // A serving period may just have ended: fetch the menu now, not on the next pulse.
          getTabMenu(locationId).then(setMenu, () => undefined)
        }
        // The guest is not where staff confirmed them: ask the booking again (moved card).
        if (code === 'guest_moved' || code === 'table_not_seated' || code === 'booking_not_found') setNamedTry((n) => n + 1)
        void refresh()
      }
    } finally {
      sendingRef.current = false
      setSending(false)
    }
  }

  function mergeTab(next: Tab) {
    pollApplied.current = ++pollAsked.current
    setData((d) => {
      if (!d) return d
      const others = d.tabs.filter((t) => t.tabId !== next.tabId)
      return {
        ...d,
        tabs: next.status === 'open' ? [...others, next] : others,
        tables: d.tables.map((t) =>
          // A parked (Ej betald) order has left its table: it never takes it back.
          t.tableId === next.tableId && next.status === 'open' && !next.parkedAt ? { ...t, tabId: next.tabId }
            : t.tabId === next.tabId ? { ...t, tabId: null } : t),
      }
    })
  }

  // Cmd/Ctrl+Enter sends from anywhere on the page.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !document.querySelector('dialog[open]')) {
        e.preventDefault()
        void sendRef.current()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const sendRef = useRef(send)
  useEffect(() => {
    sendRef.current = send
  })

  // After a clean send: back to the Bord view with the order highlighted.
  const doneTab = done?.result.tab.tabId
  const doneClean = Boolean(done && done.result.warnings.length === 0 && lines.length === 0)
  useEffect(() => {
    if (!doneClean || !doneTab) return
    const id = window.setTimeout(() => navigate(boardPath(doneTab)), DONE_MS)
    return () => window.clearTimeout(id)
  }, [doneClean, doneTab, navigate])

  async function redispatch() {
    if (!locationId || !done?.result.round) return
    try {
      const result = await redispatchRound(locationId, done.result.tab.tabId, done.result.round.round)
      setDone({ ...done, result })
    } catch (err) {
      setError(tabErrorText(err).text)
    }
  }

  async function saveTableSheet(next: { covers: number | null; guestName: string }) {
    setTableSheet(false)
    if (!tab || !locationId) {
      dirty.current = true
      setCovers(next.covers)
      setGuestName(next.guestName)
      return
    }
    try {
      const updated = await editTab(locationId, tab.tabId, {
        requestId: newRequestId(),
        expectedVersion: tab.version,
        ...(next.covers ? { covers: next.covers } : {}),
        guestName: next.guestName,
      })
      mergeTab(updated)
    } catch (err) {
      const info = tabErrorText(err)
      if (info.tab) mergeTab(info.tab)
      setError(info.text)
    }
  }

  /* --- Render -------------------------------------------------------------- */

  const title = tab ? `Lägg till på ${tableTitle(tab.tableLabel)}` : 'Ny bordsbeställning'
  const shownCovers = tab ? tab.covers : covers
  const shownGuest = tab ? tab.guestName : guestName.trim() || null

  const chip = table && (
    <button type="button" className="to-table-chip" onClick={() => setTableSheet(true)} aria-label={`${tableTitle(table.label)}, ändra bord, gäster eller namn`}>
      <Icon name="table-round" size={20} />
      <span className="to-table-chip-name">{tableTitle(table.label)}</span>
      {shownGuest && <span className="to-table-chip-guest">{shownGuest}</span>}
      <span className="to-table-chip-covers">
        <Icon name="users" size={16} />
        {shownCovers ?? '-'}
      </span>
      {tab && <span className="to-chip to-chip--open">Öppen</span>}
    </button>
  )

  const sendLabel = retry ? 'Försök igen' : 'Skicka'
  // Dishes already on the open tab: on a phone the bar stays for them, without Skicka.
  const onTab = tab?.items.filter((i) => i.state !== 'void') ?? []
  // Ingen bong räknas inte som skickad (samma som i Redan skickat).
  const sentCount = onTab.reduce((n, i) => n + (withoutTicket(i) ? 0 : i.quantity), 0)
  const waiting = sendPreview(lines, hold, menu).waiting
  const courseText = waiting.length
    ? `Väntar: ${waiting.map((w) => `${COURSE_LABEL[w.course]} ${w.quantity}`).join(' · ')}`
    : COURSE_ORDER.map((c) => ({ c, n: cartCount(lines.filter((l) => l.course === c)) }))
      .filter((x) => x.n > 0).map((x) => `${COURSE_LABEL[x.c]} ${x.n}`).join(' · ')
  const who = table ? partyText({ name: shownGuest ?? '', tableLabel: tab?.tableLabel ?? table.label }) : ''
  const sendBtn = (
    <button
      ref={sendButton}
      type="button"
      className={`btn primary to-send${retry ? ' is-retry' : ''}`}
      disabled={!current || Boolean(mismatch) || unbound || lines.length === 0 || sending}
      aria-busy={sending || undefined}
      onClick={() => void send()}
    >
      <Icon name={retry ? 'rotate' : 'send'} size={20} />
      <span className="to-send-text">
        <span>{sending ? 'Skickar…' : sendLabel}</span>
        {who && <span className="to-send-who">{who}</span>}
      </span>
    </button>
  )

  const doneBox = done && (
    <div className="to-done" role="status">
      <p className="to-done-title">
        {done.result.warnings.length === 0 ? (
          // Bocken ritas in en gång när rundan är ute (PeakSuccess, liten och tyst).
          <PeakSuccess text={done.stationNames.length ? `Skickat till ${joinNames(done.stationNames)}` : 'Sparat'} announce={false} />
        ) : (
          <>
            <Icon name="check" size={20} />
            {done.stationNames.length ? `Skickat till ${joinNames(done.stationNames)}` : 'Sparat'}
          </>
        )}
      </p>
      <p className="to-done-who">
        {partyText({ name: done.result.tab.guestName ?? '', tableLabel: done.result.tab.tableLabel })}
      </p>
      {done.held.length > 0 && (
        <p className="cell-muted">Väntar: {done.held.map((h) => `${COURSE_LABEL[h.course]} ${h.quantity}`).join(' · ')}</p>
      )}
      {(done.result.round?.stations ?? []).filter((s) => s.fallback).map((s) => (
        <p key={s.stationId} className="to-done-note">
          {s.stationName} har ingen skrivare, bongen skrevs ut i köket.
        </p>
      ))}
      {done.result.warnings.map((w, i) => (
        <p key={`${w.code}-${i}`} className="to-done-note is-warning">
          {w.code === 'dispatch_failed'
            ? 'Bongen kom inte fram till köket. Tryck Skicka igen.'
            : w.text || 'En station saknar skrivare. Bongen syns på köksskärmen.'}
        </p>
      ))}
      <div className="to-done-actions">
        {done.result.warnings.some((w) => w.code === 'dispatch_failed') && (
          <button type="button" className="btn outline square" onClick={() => void redispatch()}>
            <Icon name="rotate" size={16} />
            Skicka igen
          </button>
        )}
        <Link className="btn outline square" to={boardPath(done.result.tab.tabId)}>Till Bord</Link>
      </div>
    </div>
  )

  const footer = (
    <>
      {notice && <p className="to-notice" role="status">{notice}</p>}
      {error && <ErrorNote text={error} onRetry={retry ? () => void send() : undefined} />}
      {done && lines.length === 0 ? doneBox : (
        <>
          <SendPreview lines={lines} hold={hold} menu={menu} />
          {sendBtn}
        </>
      )}
    </>
  )

  const summary = (
    <OrderSummary
      lines={lines}
      hold={hold}
      onHold={(course, h) => {
        dirty.current = true
        // A failed send carried this course the other way: the retry would fire
        // (or hold) it against the waiter's choice, so the next send is new.
        const job = inflight.current
        if (job && job.items.some((i) => i.course === course && Boolean(i.hold) !== h)) {
          forgetJob()
          setRetry(false)
          setError(null)
        }
        setHoldOverride((o) => ({ ...o, [course]: h }))
      }}
      onQuantity={(key, q) => edit((prev) => setQuantity(prev, key, q))}
      onEdit={(key) => {
        const line = lines.find((l) => l.key === key)
        const item = line && menu?.items.find((i) => i.menuItemId === line.menuItemId)
        if (line && item) setEditing({ item, line })
      }}
      onNote={(key) => editNote(lines.find((l) => l.key === key))}
      tab={tab}
      footer={footer}
    />
  )

  const frameStyle = frame && !phone
    ? ({ '--to-left': `${frame.left}px`, '--to-width': `${frame.width}px` } as CSSProperties)
    : undefined

  let body: ReactNode
  if (!locationId) {
    body = resolving ? <Loading label="Hämtar platsen" /> : <NoLocation />
  } else if (!data) {
    body = loadError ? <ErrorNote text={booqyFaultText('Borden kunde inte visas.')} onRetry={() => void refresh()} /> : <Loading label="Hämtar borden" />
  } else if (tables.length === 0) {
    body = (
      <div className="admin-card to-empty-card">
        <Icon name="table-square" size={32} />
        <p>{isOwner ? 'Det finns inga bord. Rita och publicera bord i Planritning.' : 'Det finns inga bord. Be ägaren publicera bord i Planritning.'}</p>
        {isOwner && <Link className="btn outline square" to="/layout">Öppna Planritning</Link>}
      </div>
    )
  } else if (checking) {
    body = <Loading label="Hämtar gästen" />
  } else if (answer?.error) {
    body = (
      <>
        <ErrorNote text={answer.error} alwaysRetry onRetry={() => {
          setNamed(null)
          setNamedTry((n) => n + 1)
        }} />
        <BackButton to={newOrderPath()}>Välj bord</BackButton>
      </>
    )
  } else if (step === 'table') {
    body = (
      <>
        {routeTabGone && <p className="to-notice" role="status">Beställningen är stängd. Välj bord för en ny.</p>}
        {tableId && !table && <p className="to-notice" role="alert">{blockedText(null)}</p>}
        {blocked && !changingTable && table && booking && !here && (
          <div className="admin-card to-stop" role="alert">
            <p className="to-stop-text">
              {booking.customerName || 'Gästen'} har flyttat till {tableNames(booking.tableIds, labelsOf(tables))}.
            </p>
            <div className="to-stop-actions">
              {moved && <button type="button" className="btn primary square" onClick={() => setSeat(moved)}>Visa gästens bord</button>}
              <Link className="btn outline square" to={newOrderPath()}>Välj bord</Link>
            </div>
          </div>
        )}
        {blocked && !changingTable && table && !(booking && !here) && (
          <div className="admin-card to-stop" role="alert">
            <p className="to-stop-text">
              {wrongTab
                ? `${tableTitle(table.label)} har en öppen beställning för ${tab?.guestName || 'en annan gäst'}.`
                : bokning && table.guest?.reservationId !== bokning
                  ? answer && !answer.booking
                    ? 'Bokningen finns inte längre. Välj bord igen.'
                    : `${tableTitle(table.label)}: gästen har inte markerats Anlänt.${canSeat ? '' : ' Be någon med Bokningar.'}`
                  : blockedText(table, canSeat)}
            </p>
            <div className="to-stop-actions">
              {wrongTab && tab ? (
                <Link className="btn primary square" to={boardPath(tab.tabId)}>Visa beställningen</Link>
              ) : canSeat ? (
                <>
                  <Link className="btn primary square" to="/bokningar">Bokningar</Link>
                  <Link className="btn outline square" to={DROP_IN_PATH}>Drop-in</Link>
                </>
              ) : (
                <Link className="btn primary square" to={newOrderPath()}>Välj bord</Link>
              )}
            </div>
          </div>
        )}
        {notice && <p className="to-notice" role="status">{notice}</p>}
        {draft && lines.length === 0 && <DraftChip draft={draft} tables={tables} onRestore={restoreDraft} onDrop={drop} />}
        {lines.length > 0 && bound && <p className="to-notice" role="status">Osända rätter för {partyText(bound)}</p>}
        {changingTable && table && (
          <BackButton onClick={() => setChangingTable(false)}>{tableTitle(table.label)}</BackButton>
        )}
        <TablePicker tables={tables} tabs={tabs} floors={floors} now={now} view={pickerView} onView={changeView}
          onPick={pickTable} selectedId={tableId} arrivals={arrivals} />
      </>
    )
  } else if (mismatch) {
    const from = firstName(mismatch.from.name) || tableTitle(mismatch.from.tableLabel)
    const to = firstName(mismatch.to.name) || tableTitle(mismatch.to.tableLabel)
    body = (
      <div className="admin-card to-stop" role="alert">
        <p className="to-stop-text">
          {countText(cartCount(lines))} hör till {partyText(mismatch.from)}. Det här är {partyText(mismatch.to)}.
        </p>
        <div className="to-stop-actions">
          <button type="button" className="btn primary square" onClick={() => navigate(pathOf(mismatch.from), { replace: true })}>
            Stanna hos {from}
          </button>
          <button type="button" className="btn outline square" onClick={() => go(mismatch.to)}>Flytta rätterna till {to}</button>
          <button type="button" className="btn outline square" onClick={drop}>Släng rätterna</button>
        </div>
      </div>
    )
  } else {
    body = (
      <>
        {table && current && (
          <div className={`to-banner${layout === 'phone' ? ' to-banner--phone' : ''}`} role="region" aria-label="Du beställer för">
            <button type="button" className="to-banner-who" onClick={() => setTableSheet(true)}
              aria-label={`${who}, ändra gäster eller namn`}>
              {layout === 'phone' ? (
                // one row: "Bord 4 · Anna Berg · 4 pers"
                <>
                  <span className="to-banner-table">{tableTitle(tab?.tableLabel ?? table.label)}</span>
                  {shownGuest && <span className="to-banner-name">{shownGuest}</span>}
                  {shownCovers ? <span className="to-banner-meta">{shownCovers} pers</span> : null}
                </>
              ) : (
                <>
                  {shownGuest && <span className="to-banner-name">{shownGuest}</span>}
                  <span className="to-banner-meta">
                    <span className="to-banner-table">{tableTitle(tab?.tableLabel ?? table.label)}</span>
                    {shownCovers ? <span>{shownCovers} pers</span> : null}
                  </span>
                </>
              )}
            </button>
            <button type="button" className="btn outline square to-banner-change" onClick={() => setChangingTable(true)}>Byt bord</button>
          </div>
        )}
      <div className={`to-work${sheetMode ? '' : ' to-work--split'}`}>
        <div className="to-work-main">
          {draft && lines.length === 0 && (
            <div className="to-work-head">
              <DraftChip draft={draft} tables={tables} onRestore={restoreDraft} onDrop={drop} />
              {notice && !sheetMode && <p className="to-notice" role="status">{notice}</p>}
            </div>
          )}
          {menu ? (
            <MenuGrid menu={menu} lines={lines} onAdd={onTileAdd} onRemoveOne={onTileRemove}
              onEdit={(item) => setEditing({ item, line: null })}
              onNote={layout === 'phone' ? (item) => editNote([...lines].reverse().find((l) => l.menuItemId === item.menuItemId)) : undefined}
              onOrder={() => setSheetOpen(true)} />
          ) : menuError ? (
            <ErrorNote text={booqyFaultText('Menyn kunde inte visas.')} onRetry={() => locationId && getTabMenu(locationId).then(setMenu, () => setMenuError(true))} />
          ) : (
            <Loading label="Hämtar menyn" />
          )}
        </div>
        {sheetMode ? (
          <>
            {sheetOpen && createPortal(<div className="to-scrim" onClick={() => setSheetOpen(false)} aria-hidden="true" />, document.body)}
            {sheetOpen && createPortal(
              <div id="to-sheet" className={`to-sheet to-sheet--${layout}`} style={frameStyle} role="dialog" aria-modal="true"
                aria-label="Beställning" data-dock-hide={layout === 'phone' ? '' : undefined}>
                <div className="to-sheet-grip">
                  <button type="button" className="to-sheet-close" onClick={() => setSheetOpen(false)} aria-label="Dölj beställningen">
                    <Icon name="chevron-down" size={22} />
                  </button>
                  {chip}
                </div>
                {summary}
              </div>,
              document.body,
            )}
            {!sheetOpen && !(done && lines.length === 0) && !(layout === 'phone' && lines.length === 0 && !onTab.length) && (
              <SendBar count={cartCount(lines)} total={cartTotal(lines)} open={sheetOpen} onToggle={() => setSheetOpen((o) => !o)}
                send={layout === 'phone' && lines.length === 0 ? null : sendBtn} label={who} style={frameStyle} phone={layout === 'phone'}
                courses={lines.length ? courseText : !sentCount ? 'Ingen bong' : sentCount === 1 ? '1 rätt' : `${sentCount} rätter`} />
            )}
          </>
        ) : (
          <aside className="to-panel admin-card" aria-label="Beställning" ref={setPanel}>{summary}</aside>
        )}
      </div>
      </>
    )
  }

  // Re-read live: the card closes if the table now belongs to someone else.
  const seatTable = seat ? tables.find((t) => t.tableId === seat.tableId) ?? null : null
  const seatTab = seatTable?.tabId ? tabs.find((t) => t.tabId === seatTable.tabId) ?? null : null
  const seatNow = seatTable ? partyOf(seatTable, seatTab) : null
  const movedSeat = moved && seat && seat.reservationId === moved.reservationId && seat.tableId === moved.tableId ? moved : null
  // The table picker's card, else the one for a moved guest or an address without a booking.
  const picked = seat && seatNow && sameParty(seat, seatNow) ? seatNow : null
  const asked = changingTable || switching ? null : unconfirmed
  const confirming = movedSeat ?? picked ?? asked
  const confirmTable = confirming ? tables.find((t) => t.tableId === confirming.tableId) ?? null : null
  const confirmTab = confirming?.tabId ? tabs.find((t) => t.tabId === confirming.tabId) ?? null : null

  return (
    <>
      <AdminTopbar title={title} actions={<BackButton to={boardPath(null)}>Bord</BackButton>} />
      <main className={`admin-main to-root to-root--${layout}`} ref={rootRef} style={frameStyle} data-dock-hide={layout === 'phone' ? '' : undefined}>
        <PrinterFault locationId={locationId} />
        {body}
        {sheetMode && step === 'menu' && !sheetOpen && ((done && lines.length === 0) || error || notice) && createPortal(
          <div className={`to-float${layout === 'phone' ? ' to-float--phone' : ''}`} style={frameStyle}>
            {notice && <p className="to-notice" role="status">{notice}</p>}
            {error && <ErrorNote text={error} onRetry={retry ? () => void send() : undefined} />}
            {done && lines.length === 0 && doneBox}
          </div>,
          document.body,
        )}
      </main>
      {optionFor && (
        <OptionSheet item={optionFor} onClose={() => setOptionFor(null)} onAdd={(options) => {
          add(optionFor, { options })
          setOptionFor(null)
        }} />
      )}
      {editing && (
        <ItemEditor item={editing.item} line={editing.line} focusNote={editing.note} onClose={() => setEditing(null)} onSave={(extra) => {
          const { item, line } = editing
          setEditing(null)
          if (line) edit((prev) => replaceLine(prev, line.key, makeLine(item, extra)))
          else add(item, extra)
        }} />
      )}
      {confirming && (
        <SeatConfirm key={`${confirming.tableId}|${confirming.reservationId}`} tableLabel={confirming.tableLabel}
          note={movedSeat ? 'Gästen har flyttat' : undefined}
          guest={{
            name: confirming.name,
            partySize: confirming.covers,
            startTime: confirmTab ? undefined : movedSeat ? booking?.startTime : confirmTable ? seatedGuest(confirmTable)?.startTime : undefined,
          }}
          openFor={confirmTab ? elapsed(confirmTab.openedAt, now) : undefined}
          onCancel={() => {
            setSeat(null)
            if (!movedSeat && !picked) navigate(newOrderPath(), { replace: true })
          }}
          onTake={() => proceed(confirming)} />
      )}
      {switching && (
        <SwitchGuest from={switching.from} to={switching.to} unsent={cartCount(lines)}
          onStay={() => setSwitching(null)}
          onMove={() => go(switching.to)}
          onDrop={() => go(switching.to, 'drop')} />
      )}
      {tableSheet && table && (
        <TableSheet
          label={tableTitle(table.label)}
          covers={shownCovers}
          guestName={shownGuest ?? ''}
          seats={table.seats}
          onClose={() => setTableSheet(false)}
          onChangeTable={() => {
            setTableSheet(false)
            setChangingTable(true)
          }}
          onSave={(next) => void saveTableSheet(next)}
        />
      )}
    </>
  )
}

/** The booking in ?bokning= as the server answered; `error`: it did not load. */
interface Named {
  key: string
  booking: Reservation | null
  error?: string
}

function guestOf(r: Reservation): TableGuest {
  return { reservationId: r.reservationId, name: r.customerName ?? '', partySize: r.partySize, startTime: r.startTime, endTime: r.endTime, status: 'arrived' }
}

/** Where a moved booking's order goes: its own open order, else a table of it without one. */
function movedParty(r: Reservation, tables: TableState[], tabs: Tab[]): Party | null {
  const own = tabs.find((t) => t.reservationId === r.reservationId)
  if (own) {
    const at = tables.find((t) => t.tableId === own.tableId)
    return at ? partyOf(at, own) : null
  }
  const free = tables.find((t) => r.tableIds.includes(t.tableId) && !t.tabId)
  return free ? partyOf(free, null, guestOf(r)) : null
}

const labelsOf = (tables: TableState[]) => new Map(tables.map((t) => [t.tableId, t.label]))

const countText = (n: number) => (n === 1 ? '1 rätt' : `${n} rätter`)

function coursesFor(tab: Tab): { course: Course; quantity: number }[] {
  const out = new Map<Course, number>()
  for (const i of tab.items) if (i.state === 'held') out.set(i.course, (out.get(i.course) ?? 0) + i.quantity)
  return [...out].map(([course, quantity]) => ({ course, quantity }))
}

function DraftChip({ draft, tables, onRestore, onDrop }: { draft: Draft; tables: TableState[]; onRestore: () => void; onDrop: () => void }) {
  const t = draft.tableId ? tables.find((x) => x.tableId === draft.tableId) : null
  const label = draft.tableLabel ?? t?.label
  const n = cartCount(draft.lines)
  return (
    <div className="to-draft">
      <button type="button" className="to-draft-go" onClick={onRestore}>
        <Icon name="undo" size={18} />
        Fortsätt där du var
        <span className="cell-muted">{[draft.who, label ? tableTitle(label) : null, countText(n)].filter(Boolean).join(' · ')}</span>
      </button>
      <button type="button" className="to-draft-drop" onClick={onDrop} aria-label="Släng det osända">
        <Icon name="close" size={18} />
      </button>
    </div>
  )
}

/** The header chip's sheet: guests (covers), the guest's name for walk-ins, change table. */
function TableSheet({
  label,
  covers,
  guestName,
  seats,
  onClose,
  onChangeTable,
  onSave,
}: {
  label: string
  covers: number | null
  guestName: string
  seats: number
  onClose: () => void
  onChangeTable: () => void
  onSave: (next: { covers: number | null; guestName: string }) => void
}) {
  const [n, setN] = useState<number | null>(covers)
  const [name, setName] = useState(guestName)
  return (
    <Modal
      open
      title={label}
      onClose={onClose}
      closeLabel="Stäng"
      footer={
        <Bar variant="action" label={`Ändra ${label}`}>
          <Button variant="ghost" onClick={onChangeTable}>Byt bord</Button>
          <Button onClick={() => onSave({ covers: n, guestName: name.trim() })}>Klar</Button>
        </Bar>
      }
    >
      <div className="to-editor">
        <div className="to-editor-qty">
          <span className="to-label" id="to-covers">Gäster</span>
          <div className="to-stepper" role="group" aria-labelledby="to-covers">
            <button type="button" aria-label="En gäst färre" disabled={!n || n <= 1} onClick={() => setN((c) => Math.max(1, (c ?? 1) - 1))}>
              <Icon name="minus" size={18} />
            </button>
            <output aria-live="polite">{n ?? '-'}</output>
            <button type="button" aria-label="En gäst till" disabled={(n ?? 0) >= COVERS_MAX}
              onClick={() => setN((c) => Math.min(COVERS_MAX, (c ?? Math.max(0, seats - 1)) + 1))}>
              <Icon name="plus" size={18} />
            </button>
          </div>
        </div>
        <label className="to-field">
          <span className="to-label">Namn (valfritt)</span>
          <input type="text" value={name} maxLength={GUEST_MAX} autoComplete="off" onChange={(e) => setName(e.target.value)} />
        </label>
      </div>
    </Modal>
  )
}
