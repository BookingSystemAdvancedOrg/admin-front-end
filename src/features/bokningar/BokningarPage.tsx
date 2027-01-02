import { useCallback, useEffect, useRef, useState } from 'react'
import { sameData, useLiveRefresh } from '../../shared/live'
import { StatTile } from '../../shared/motion/StatTile'
import { useLocation, useNavigate } from 'react-router-dom'
import { onPageAction, takePageAction } from '../../shared/nav'
import { CtaButton } from '../../shared/CtaButton'
import { Num } from '../../shared/motion/Num'
import { AdminTopbar } from '../../shared/AdminTopbar'
import { isApiConfigured, ApiError } from '../../shared/api'
import { currentLocation, hasFeature, useTenant } from '../../shared/tenant'
import { useSupport } from '../../shared/support'
import { canOpen } from '../../shared/access'
import { DROP_IN_PATH } from '../bestallningar/table-order/links'
import { listTabs, pollVersion, TAB_POLL_MS } from '../bestallningar/table-order/tableOrderApi'
import type { Tab, TabsResponse } from '../bestallningar/table-order/types'
import { orderActionFor, seatedNow } from './orderAction'
import type { OrderAction } from './orderAction'
import { matchesBooking } from './search'
import { Slot, slotVisible } from '../../shared/slots'
import { ReservationModal } from './ReservationModal'
import {
  ACTIVE_STATUSES,
  SOURCE_LABEL,
  statusClass,
  statusLabel,
  addDays,
  cardDeadline,
  cardLinkMarker,
  changeStatus,
  clockLabel,
  dayLabel,
  guestChange,
  errorMessage,
  LOCATION_NOT_BOOKABLE,
  feeSummary,
  isCancelled,
  getReservation,
  lateMinutes,
  listReservations,
  MOCK_LOCATION_ID,
  stillTonight,
  todayIn,
} from './bookingsApi'
import type { Reservation } from './bookingsApi'
import { useBookingLabels } from '../../shared/bookingTables'
import { TableLinks } from '../../shared/TableLinks'
import './bokningar.css'
import { useMinute, usePhone } from './screen'
import { formatWeekday } from '../../shared/dates'
import { DateInput } from '../../shared/DateInput'
import { Icon } from '../../shared/Icon'
import { SkelCard, SkelPage, SkelTableRows, SkelTiles } from '../../shared/Skeleton'
import { NoLocation } from '../../shared/NoLocation'
import { ErrorNote } from '../../shared/ErrorNote'
import { PeakSuccess } from '../../shared/motion/PeakSuccess'
import { useFlipList } from '../../shared/motion/flip'
import { staggerItem, useListStagger } from '../../shared/motion/stagger'

/** Rubriken efter en ny bokning: väntar den på kort har kortlänken gått iväg. */
function landedText(r: Reservation): string {
  if (r.status === 'pending') return 'Kortlänk skickad'
  if (r.guaranteeSkipped === 'too_soon') return 'Bokad utan kort (för nära starttiden)'
  return 'Bokningen är sparad'
}

/** Var i besöket en bokning står idag: på väg, vid bordet eller klar. */
type Stage = 'coming' | 'here' | 'done'
const STAGES: { id: Stage; label: string }[] = [
  { id: 'coming', label: 'Kommer' },
  { id: 'here', label: 'Här nu' },
  { id: 'done', label: 'Klara' },
]
function stageOf(r: Reservation): Stage {
  if (r.status === 'arrived') return r.leftAt ? 'done' : 'here'
  if (r.status === 'reserved' || r.status === 'pending') return 'coming'
  return 'done'
}

/** Dag, sedan tid: gårdagens sena bokningar står före dagens. */
const byStart = (a: Reservation, b: Reservation) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime)

/** "Ring Sara Ek": öppnar inte bokningen. */
function CallGuest({ name, phone }: { name: string; phone: string }) {
  return (
    <a className="btn outline square bk-call" href={`tel:${phone}`} aria-label={`Ring ${name}`}
      onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <Icon name="phone" size={18} />
    </a>
  )
}

/**
 * Bokningar för vald plats och dag (GET /locations/{id}/reservations).
 * Idag följer listan besöket: Kommer (nästa ankomst överst), Här nu och
 * Klara. Varje rad har en knapp, nästa steg: Anlänt, sedan Ta beställning
 * (eller Lägg till) rakt till just den gästens bord. Efter Anlänt visar en
 * remsa vilket bord gästen ska till och leder vidare. Sök filtrerar utan att
 * ändra ordningen.
 * Klick på en rad öppnar bokningen: anlänt/ångra, ändra/flytta, uteblev
 * (med eller utan no-show-avgift), avboka, debitera igen och återbetala.
 * Strax efter midnatt visar Idag också gårdagens bokningar som fortfarande
 * pågår ("igår"): de hör till dagen de började.
 * Listan är levande (shared/live.ts): nya onlinebokningar och ändringar från
 * kollegor eller andra platser dyker upp av sig själva.
 */
export default function BokningarPage() {
  const support = useSupport() !== null
  const tenantState = useTenant()
  const { tenant } = tenantState
  // Utan API (lokal utveckling): exempeldatan. Demoplatsen har ett eget id
  // (inte MOCK_LOCATION_ID), så läget avgörs av API:t, inte av platsens id.
  const mock = !isApiConfigured()
  const locationId = tenantState.locationId ?? (mock ? MOCK_LOCATION_ID : null)
  const resolving = isApiConfigured() && (tenantState.status === 'idle' || tenantState.status === 'loading')
  const location = currentLocation(tenantState)
  const isOwner = tenant?.role === 'owner_user'
  const today = todayIn(location?.timezone)

  // Ny bokning (egen sida) skickar tillbaka hit med bokningen i historikens state.
  const navigate = useNavigate()
  const route = useLocation()
  const [justMade] = useState(() => (route.state as { created?: Reservation } | null)?.created ?? null)
  const [date, setDate] = useState(justMade?.date ?? today)
  // Översikt, sökningen och Telefon skickar hit en bokning att öppna: { open } eller ?datum=&bokning=.
  const [wanted, setWanted] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)
  // Bokningen man just sparade: bocken ritas in en gång och raden blinkar där den hamnade.
  const [landed, setLanded] = useState<Reservation | null>(justMade)
  // Bakåt/framåt eller en omladdning visar inte bocken igen.
  useEffect(() => {
    // Bara den här sidans adress: en ?bokning= på vägen härifrån hör till nästa sida.
    if (!route.pathname.endsWith('/bokningar')) return
    const state = route.state as { created?: Reservation; open?: string } | null
    const params = new URLSearchParams(route.search)
    const id = state?.open ?? params.get('bokning')
    // ?date= står i mejl som redan är skickade.
    const day = params.get('datum') ?? params.get('date')
    if (!state?.created && !id && !day) return
    if (day && /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day))) setDate(day)
    if (id) {
      setWanted(id)
      setMissing(false)
    }
    // Ersätter adressen: en omladdning öppnar inte igen och Bakåt går dit man kom ifrån.
    navigate(route.pathname, { replace: true, state: null })
  }, [route.pathname, route.state, route.search, navigate])
  /** Just marked arrived: the strip that leads on to the table and the order. */
  const [guided, setGuided] = useState<string | null>(null)
  // Vägvisaren efter Anlänt står kvar tills personalen trycker någon annanstans.
  useEffect(() => {
    if (!guided) return
    const clear = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return
      if (e.target instanceof Element && e.target.closest('.bk-guide, .bk-row-btn')) return
      setGuided(null)
    }
    const id = window.setTimeout(() => {
      document.addEventListener('click', clear)
      document.addEventListener('keydown', clear)
    }, 600)
    return () => {
      window.clearTimeout(id)
      document.removeEventListener('click', clear)
      document.removeEventListener('keydown', clear)
    }
  }, [guided])
  // Raden går bort vid nästa tryck eller tangent, inte på en timer: då flyttar
  // sig listan bara när personalen själv gör något (ingen layoutförskjutning).
  // Vid click, inte pointerdown: raden under fingret får inte flytta sig mitt i trycket.
  useEffect(() => {
    if (!landed) return
    const clear = (e: Event) => {
      // Knappen i raden (Ta beställning efter drop-in) står kvar tills den tryckts.
      if (e.target instanceof Element && e.target.closest('.bk-landed')) return
      setLanded(null)
    }
    const id = window.setTimeout(() => {
      document.addEventListener('click', clear)
      document.addEventListener('keydown', clear)
    }, 600)
    return () => {
      window.clearTimeout(id)
      document.removeEventListener('click', clear)
      document.removeEventListener('keydown', clear)
    }
  }, [landed])
  // Listan hör alltid ihop med den plats/dag den hämtades för - en annan
  // dags bokningar visas aldrig under fel rubrik, inte ens en stund.
  // items null: dagens lista har aldrig kommit (inte samma sak som en tom dag).
  const [loaded, setLoaded] = useState<{ key: string; items: Reservation[] | null; error: string | null } | null>(
    null,
  )
  const [showCancelled, setShowCancelled] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  // Öppen över natten: den som stod på "Idag" följer med till den nya dagen,
  // men först 05:00 (kvällens gäster sitter kvar efter midnatt) och aldrig
  // mitt i en öppen bokning.
  const shownToday = useRef(today)
  const hour = Number(new Intl.DateTimeFormat('sv-SE', { hour: '2-digit', hourCycle: 'h23', timeZone: location?.timezone || 'Europe/Stockholm' }).format(new Date()))
  useEffect(() => {
    if (shownToday.current === today || openId || hour < 5) return
    if (date === shownToday.current) setDate(today)
    shownToday.current = today
  }, [today, date, openId, hour])
  const [query, setQuery] = useState('')
  const [arriving, setArriving] = useState<string | null>(null)
  /** Just marked arrived: its next button waits a moment, so a double tap never goes on. */
  const [justArrived, setJustArrived] = useState<string | null>(null)
  const [rowError, setRowError] = useState<string | null>(null)
  useEffect(() => {
    if (!justArrived) return
    const id = window.setTimeout(() => setJustArrived(null), 700)
    return () => window.clearTimeout(id)
  }, [justArrived])
  // Kommandopaletten och hjälpen: Ny bokning är en egen sida (bordskartan).
  useEffect(() => {
    const go = () => navigate('/bokningar/ny')
    if (takePageAction('new-booking')) go()
    return onPageAction('new-booking', go)
  }, [navigate])
  // Strax efter midnatt: kvällens sena bokningar hör till gårdagen men sitter kvar.
  const night = date === today && hour < 6
  // Räknas upp vid varje ändring härifrån: ett svar som hämtades före
  // ändringen skriver inte över den.
  const edits = useRef(0)
  const [reload, setReload] = useState(0)

  const key = locationId ? `${locationId}|${date}` : null
  const loading = key !== null && loaded?.key !== key
  const items = (!loading && loaded?.items) || []
  const unknown = !loading && loaded?.items === null
  const { labelsFor } = useBookingLabels(locationId, items)
  const error = !loading && loaded ? loaded.error : null

  // Den öppna rutan står kvar, med det som skrivits, också när bokningen lämnat listan.
  const found = openId ? items.find((r) => r.reservationId === openId) : undefined
  const [kept, setKept] = useState<Reservation | null>(null)
  if (found && found !== kept) setKept(found)
  const open = openId ? found ?? (kept?.reservationId === openId ? kept : null) : null
  const [goneId, setGoneId] = useState<string | null>(null)
  if (found && goneId === openId) setGoneId(null)
  // Annan plats eller dag: rutan hör inte dit.
  const [openKey, setOpenKey] = useState(key)
  if (openKey !== key) {
    setOpenKey(key)
    setOpenId(null)
    setKept(null)
    setGoneId(null)
    setMissing(false)
  }
  const openRef = useRef(openId)
  useEffect(() => {
    openRef.current = openId
  }, [openId])
  // Borta ur listan (flyttad eller borttagen): hämtas en gång för sig.
  const looked = useRef<string | null>(null)
  const lookUp = useCallback(async (list: Reservation[]) => {
    const id = openRef.current
    if (!id || list.some((r) => r.reservationId === id)) {
      looked.current = null
      return
    }
    if (!locationId || looked.current === id) return
    looked.current = id
    try {
      const now = await getReservation(locationId, id)
      if (openRef.current === id) setKept(now)
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) setGoneId(id)
      else looked.current = null
    }
  }, [locationId])

  // Öppnas när listan har kommit. En annan dags bokning: först till den dagen.
  const asked = useRef<string | null>(null)
  useEffect(() => {
    if (!wanted || !locationId || loaded?.key !== key || !loaded.items) return
    if (loaded.items.some((r) => r.reservationId === wanted)) {
      setOpenId(wanted)
      setWanted(null)
      return
    }
    const ask = `${key}|${wanted}`
    if (asked.current === ask) return
    asked.current = ask
    // Ett svar för en annan dag eller bokning än den man nu väntar på gäller inte.
    const mine = () => {
      if (asked.current !== ask) return false
      asked.current = null
      return true
    }
    getReservation(locationId, wanted).then(
      (r) => {
        if (!mine()) return
        if (r.date !== date) return setDate(r.date)
        setKept(r)
        setOpenId(wanted)
        setWanted(null)
      },
      (err) => {
        if (!mine()) return
        if (err instanceof ApiError && err.status === 404) setMissing(true)
        else setRowError(errorMessage(err, 'Bokningen kunde inte visas.'))
        setWanted(null)
      },
    )
  }, [wanted, loaded, key, locationId, date])

  // Hämtar dagens lista. `quiet`: en levande omhämtning, som inte visar ett
  // fel när listan redan syns (nästa puls försöker igen).
  const seq = useRef(0)
  const current = useRef(key)
  useEffect(() => {
    current.current = key
  }, [key])
  const fetchList = useCallback(async (quiet: boolean): Promise<boolean> => {
    if (!key || !locationId) return true
    const at = edits.current
    // Bara det senast startade svaret gäller: ett äldre som kommer sist skriver inte över.
    const id = ++seq.current
    try {
      // En levande omhämtning får 10 s: nästa puls försöker ändå igen.
      const get = (day: string) => (quiet ? listReservations(locationId, day, 10_000) : listReservations(locationId, day))
      const [day, before] = await Promise.all([get(date), night ? get(addDays(date, -1)) : []])
      const list = [...before.filter((r) => stillTonight(r, new Date(), location?.timezone || undefined)), ...day]
      if (current.current !== key || edits.current !== at || id !== seq.current) return true
      void lookUp(list)
      setLoaded((prev) => (prev?.key === key && !prev.error && sameData(prev.items, list) ? prev : { key, items: list, error: null }))
      return true
    } catch (err) {
      if (current.current !== key || id !== seq.current) return false
      setLoaded((prev) => {
        if (quiet && prev?.key === key) return prev
        return {
          key,
          items: prev?.key === key ? prev.items : null,
          error: errorMessage(err, 'Bokningarna kunde inte visas.', LOCATION_NOT_BOOKABLE),
        }
      })
      return false
    }
  }, [key, locationId, date, lookUp, night, location?.timezone])

  useEffect(() => {
    void fetchList(false)
  }, [fetchList, reload])
  // Levande: bokningar från gäster, kollegor och andra platser syns av sig själva.
  useLiveRefresh(() => fetchList(true), { enabled: Boolean(key) && isApiConfigured() })

  // Bordens öppna notor: avgör om knappen är Ta beställning eller Lägg till.
  const hasOrdering = Boolean(tenant) && (!tenant?.entitlements || hasFeature(tenant, 'ordering'))
  const takesOrders = hasOrdering && canOpen(tenant, 'bestallningar')
  const leaveVia = !hasOrdering ? 'bookings' as const : takesOrders ? 'orders' as const : null
  // Igår också: strax efter midnatt sitter kvällens gäster kvar.
  const wantTabs = Boolean(locationId) && takesOrders && (date === today || date === addDays(today, -1))
  const [tabs, setTabs] = useState<{ loc: string; data: TabsResponse } | null>(null)
  /** Polls with sinceVersion (as the board): an unchanged list costs no reads. `full` asks for the whole list. */
  const tabPoll = useRef<{ loc?: string; version?: number; at: number; tabs?: Tab[]; asked: number; applied: number }>({ at: 0, asked: 0, applied: 0 })
  const fetchTabs = useCallback(async (full = false) => {
    if (!locationId) return
    const p = tabPoll.current
    if (full || p.loc !== locationId) Object.assign(p, { loc: locationId, version: undefined, tabs: undefined })
    const mine = ++p.asked
    try {
      const res = await listTabs(locationId, pollVersion(p.version, p.tabs, p.at))
      // An older reply landing after a newer one would bring back what is gone.
      if (mine < p.applied || p.loc !== locationId) return
      p.applied = mine
      if ('unchanged' in res) return
      Object.assign(p, { version: res.version, tabs: res.tabs, at: Date.now() })
      setTabs({ loc: locationId, data: res })
    } catch {
      return false
    }
  }, [locationId])
  useEffect(() => {
    if (wantTabs) void fetchTabs()
  }, [wantTabs, fetchTabs])
  useLiveRefresh(() => fetchTabs(), { enabled: wantTabs, everyMs: TAB_POLL_MS })
  const tabData = tabs && tabs.loc === locationId ? tabs.data : null
  const orderFor = (r: Reservation): OrderAction | null =>
    takesOrders && r.status === 'arrived' && (r.date === today || seatedNow(r, tabData)) ? orderActionFor(r, tabData) : null

  async function arrive(r: Reservation) {
    if (!locationId || arriving) return
    setArriving(r.reservationId)
    setRowError(null)
    try {
      replace(await changeStatus(locationId, r.reservationId, 'arrived'))
      setJustArrived(r.reservationId)
      setGuided(r.reservationId)
      if (wantTabs) void fetchTabs(true)
    } catch (err) {
      setRowError(`${r.customerName || 'Gäst'}: ${errorMessage(err, 'Anlänt sparades inte.')}`)
      void fetchList(true)
    } finally {
      setArriving(null)
    }
  }

  /** Kvällens sena bokning i dagens lista: den står kvar där när den ändras. */
  function fromLastNight(r: Reservation) {
    return date === today && r.date === addDays(today, -1) && items.some((x) => x.reservationId === r.reservationId && x.date === r.date)
  }

  function replace(updated: Reservation) {
    const moved = (updated.date !== date && !fromLastNight(updated)) || updated.locationId !== locationId
    // Flyttad härifrån: rutan stängs. Var den redan borta ur listan står den kvar med svaret (t.ex. varför länken inte gick).
    if (moved && found) setOpenId(null)
    else if (moved) setKept(updated)
    if (loaded?.key !== key) {
      // Dagens lista har inte kommit än: hämta den igen (den har ändringen).
      setReload((n) => n + 1)
      return
    }
    edits.current += 1
    setLoaded((prev) => {
      if (!prev || prev.key !== key || !prev.items) return prev
      const rest = prev.items.filter((r) => r.reservationId !== updated.reservationId)
      // Flyttad till en annan dag: försvinner härifrån.
      if (moved) return { ...prev, items: rest }
      return { ...prev, items: [...rest, updated].sort(byStart) }
    })
  }

  // Alltid i tidsordning, även efter ändringar; sökningen bara döljer rader.
  const visible = items
    .filter((r) => showCancelled || !isCancelled(r.status))
    .filter((r) => matchesBooking(r, query, r.tableIds.map((id) => labelsFor(r)?.get(id) ?? id)))
    .sort(byStart)
  const rowButtons = date === today || visible.some((r) => orderFor(r))
  const active = items.filter((r) => ACTIVE_STATUSES.includes(r.status))
  // Gårdagens sena gäster räknas på sin egen dag.
  const guests = active.filter((r) => r.date === date).reduce((sum, r) => sum + r.partySize, 0)
  const cancelledCount = items.length - items.filter((r) => !isCancelled(r.status)).length
  const arrived = items.filter((r) => r.status === 'arrived').length
  const openOrder = open ? orderFor(open) : null
  const guidedRow = guided ? items.find((r) => r.reservationId === guided && r.status === 'arrived' && !r.leftAt) ?? null : null
  const guidedOrder = guidedRow ? orderFor(guidedRow) : null
  // Idag i besökets ordning; andra dagar en lista i tidsordning.
  const staged = date === today
  const groups = staged
    // The row just marked arrived stays where it was tapped until the next
    // tap elsewhere: the list never moves under the finger.
    ? STAGES.map((s) => ({ ...s, rows: visible.filter((r) => (r.reservationId === guided ? 'coming' : stageOf(r)) === s.id) }))
        .filter((g) => g.rows.length > 0)
    : [{ id: 'all' as const, label: '', rows: visible }]
  // Rörelsen i listan: första ritningen kommer in rad för rad, en rad som byter
  // grupp (Anlänt) glider dit, och en ny bokning matas ut där den landar.
  const listRef = useRef<HTMLDivElement>(null)
  useFlipList(listRef, { reset: key, enabled: !loading })
  const stagger = useListStagger('bokningar', !loading && visible.length > 0)
  const now = useMinute()
  const late = (r: Reservation) => (date === today ? lateMinutes(r, now, r.timezone ?? location?.timezone ?? undefined) : 0)
  const phone = usePhone()
  const [searchOpen, setSearchOpen] = useState(false)
  const searchInput = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (searchOpen) searchInput.current?.focus()
  }, [searchOpen])
  const lateCount = visible.filter((r) => late(r) >= 5).length
  const queueSlot = locationId && slotVisible(tenant, 'bokningar.panel.waitlist') ? (
    <div className="bk-queue" key={key}>
      <Slot id="bokningar.panel.waitlist" props={{ locationId, date }} />
    </div>
  ) : null
  const dayText = phone ? formatWeekday(date) : dayLabel(date)
  const datePicker = (
    <DateInput aria-label="Välj datum" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
  )
  const openRow = (id: string) => {
    setMissing(false)
    setOpenId(id)
  }
  let rowIndex = 0
  const landedOrder = landed?.source === 'walk_in' ? orderFor(items.find((r) => r.reservationId === landed.reservationId) ?? landed) : null

  function rowButton(r: Reservation) {
    const name = r.customerName || 'Gäst'
    if (r.status === 'reserved' && (r.date === today || fromLastNight(r))) {
      return (
        <button type="button" className="btn outline square bk-row-btn" disabled={arriving !== null || justArrived !== null}
          aria-label={`Anlänt: ${name} ${r.startTime}`}
          onClick={(e) => {
            e.stopPropagation()
            void arrive(r)
          }}>
          <Icon name="check" size={18} /> {arriving === r.reservationId ? 'Sparar…' : 'Anlänt'}
        </button>
      )
    }
    const order = orderFor(r)
    if (!order) return null
    return (
      <button type="button"
        className="btn outline square bk-row-btn"
        disabled={justArrived === r.reservationId}
        aria-label={`${order.label}: ${name} ${r.startTime}`}
        onClick={(e) => {
          e.stopPropagation()
          navigate(order.to)
        }}>
        <Icon name={order.label === 'Lägg till' ? 'plus' : 'receipt'} size={18} /> {order.label}
      </button>
    )
  }
  const coming = items.filter((r) => stageOf(r) === 'coming').length
  const here = items.filter((r) => stageOf(r) === 'here').length
  const tiles = staged
    ? [
        { label: 'Kommer', value: String(coming) },
        { label: 'Här nu', value: String(here) },
        { label: 'Gäster', value: String(guests) },
        { label: 'Avbokade', value: String(cancelledCount) },
      ]
    : [
        { label: 'Bokningar', value: String(active.length) },
        { label: 'Gäster', value: String(guests) },
        { label: 'Anlända', value: String(arrived) },
        { label: 'Avbokade', value: String(cancelledCount) },
      ]

  return (
    <>
      <AdminTopbar
        title="Bokningar"
        actions={
          <>
            <button type="button" className="btn outline square bk-dropin" disabled={!locationId} onClick={() => navigate(DROP_IN_PATH)}>
              <Icon name="users" size={18} /> Drop-in
            </button>
            <CtaButton
              icon="plus"
              label="Ny bokning"
              win="Kör!"
              data-tour="booking-new"
              disabled={!locationId}
              onClick={() => navigate(`/bokningar/ny?datum=${date}`)}
            />
          </>
        }
      />
      <main className="admin-main">
        {!locationId ? (
          resolving ? (
            <SkelPage label="Hämtar platsen">
              <SkelTiles />
              <SkelCard />
            </SkelPage>
          ) : (
            <NoLocation />
          )
        ) : (
          <>
            <section className={`stats-row bookings-stats${staged ? '' : ' bookings-stats--day'}`} aria-label="Dagens siffror">
              {tiles.map((t, i) => (
                <StatTile key={t.label} {...t} value={unknown ? '-' : t.value} loading={loading} index={i} pace="service" />
              ))}
            </section>
            {staged && queueSlot}
            <section className="admin-card table-card">
              <div className="card-head bookings-head">
                <div className="day-nav" data-tour="booking-day">
                  <button
                    type="button"
                    className="btn outline square day-step"
                    aria-label="Föregående dag"
                    onClick={() => setDate(addDays(date, -1))}
                  >
                    <Icon name="chevron-left" />
                  </button>
                  <div className="day-nav-label">
                    <h2 className="card-title">{date === today ? `Idag · ${dayText}` : dayText}</h2>
                    {phone && datePicker}
                  </div>
                  <button
                    type="button"
                    className="btn outline square day-step"
                    aria-label="Nästa dag"
                    onClick={() => setDate(addDays(date, 1))}
                  >
                    <Icon name="chevron-right" />
                  </button>
                </div>
                <div className="day-tools">
                  {date !== today && (
                    <button type="button" className="btn outline square" onClick={() => setDate(today)}>
                      Idag
                    </button>
                  )}
                  {!phone && datePicker}
                  <button
                    type="button"
                    className="btn outline square day-step bk-search-toggle"
                    aria-label="Sök bokning"
                    aria-expanded={searchOpen || Boolean(query)}
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={() => setSearchOpen(!searchOpen)}
                  >
                    <Icon name="search" size={18} />
                  </button>
                </div>
              </div>

              <label className={`field-shell bk-search${searchOpen || query ? ' is-open' : ''}`}>
                <Icon name="search" size={18} />
                <span className="sr-only">Sök namn, telefon, tid eller bord</span>
                <input ref={searchInput} type="search" value={query} onChange={(e) => setQuery(e.target.value)}
                  onBlur={() => !query && setSearchOpen(false)}
                  placeholder="Sök namn, telefon, tid eller bord" autoComplete="off" enterKeyHint="search" />
              </label>

              {error && (
                <ErrorNote text={error} alwaysRetry onRetry={() => void fetchList(false)} />
              )}
              <ErrorNote text={rowError} />
              {missing && <p className="form-error" role="alert">Bokningen finns inte längre.</p>}
              {landed && (
                <div className="bk-landed">
                  <PeakSuccess
                    key={landed.reservationId}
                    text={landedText(landed)}
                    sub={`${dayLabel(landed.date)} ${landed.startTime} · ${landed.partySize} pers${
                      landed.status === 'pending' && landed.pendingExpiresAt
                        ? ` · hålls till ${clockLabel(cardDeadline(landed), landed.timezone ?? location?.timezone)}`
                        : ''
                    }`}
                  />
                  {landedOrder && (
                    <button type="button" className="btn primary square bk-row-btn bk-guide-go" onClick={() => navigate(landedOrder.to)}>
                      <Icon name="receipt" size={18} /> {landedOrder.label}: {landed.customerName || 'Gäst'}
                    </button>
                  )}
                </div>
              )}

              <div className="table-scroll" tabIndex={0} data-tour="booking-list" ref={listRef}>
                <table className={`data-table bookings-table${rowButtons ? ' has-actions' : ''}`}>
                  <thead>
                    <tr>
                      <th>Tid</th>
                      <th>Gäst</th>
                      <th>Pers</th>
                      <th>Bord</th>
                      <th>Status</th>
                      {rowButtons && <th><span className="sr-only">Åtgärder</span></th>}
                    </tr>
                  </thead>
                  {(loading || (visible.length === 0 && !unknown)) && <tbody>
                    {loading && <SkelTableRows n={5} cols={rowButtons ? 6 : 5} />}
                    {!loading && !unknown && visible.length === 0 && (
                      <tr>
                        <td colSpan={rowButtons ? 6 : 5} className="cell-muted">
                          {query.trim() ? 'Ingen bokning matchar.' : 'Inga bokningar.'}
                        </td>
                      </tr>
                    )}
                  </tbody>}
                    {groups.map((g) => (
                      <tbody key={g.id}>
                      {g.id !== 'all' && (
                        <tr className="bk-stage" data-flip={`stage-${g.id}`}>
                          <th colSpan={rowButtons ? 6 : 5} scope="rowgroup">
                            {g.label} <span className="bk-stage-n"><Num pace="service">{String(g.rows.length)}</Num></span>
                            {g.id === 'coming' && lateCount > 0 && <span className="bk-stage-late"> · {lateCount} {lateCount > 1 ? 'sena' : 'sen'}</span>}
                          </th>
                        </tr>
                      )}
                      {g.rows.map((r) => {
                      const st = staggerItem(stagger, rowIndex++)
                      const lateBy = late(r)
                      const label = statusLabel(r)
                      return [
                      <tr
                        key={r.reservationId}
                        data-flip={r.reservationId}
                        style={st.style}
                        className={`booking-row${isCancelled(r.status) || g.id === 'done' ? ' muted' : ''}${landed?.reservationId === r.reservationId ? ' m-landed' : ''}${st.className}`}
                        tabIndex={0}
                        onClick={() => openRow(r.reservationId)}
                        onKeyDown={(e) => {
                          if (e.target !== e.currentTarget) return
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            openRow(r.reservationId)
                          }
                        }}
                      >
                        <td className="cell-strong bk-time">
                          {r.startTime}
                          {r.date < date && <span className="cell-muted bk-day"> igår</span>}
                          {lateBy >= 5 && r.customerPhone && <CallGuest name={r.customerName || 'Gäst'} phone={r.customerPhone} />}
                        </td>
                        <td className="bk-guest">
                          <span className="guest-line">
                          <span className="cell-strong">{r.customerName || 'Gäst'}</span>
                          {locationId && (
                            <Slot
                              id="bokningar.reservation.badge"
                              props={{ locationId, reservationId: r.reservationId, email: r.customerEmail, phone: r.customerPhone }}
                            />
                          )}
                          {locationId && (
                            <Slot id="bokningar.reservation.call" props={{ locationId, reservationId: r.reservationId }} />
                          )}
                          {r.notes && <span className="note-dot" title={r.notes}><Icon name="note" size={14} /></span>}
                          </span>
                          {r.customerPhone && <div className="cell-muted bk-contact">{r.customerPhone}</div>}
                          {r.source && r.source !== 'online' && (
                            <div className="cell-muted bk-contact">{SOURCE_LABEL[r.source]}</div>
                          )}
                        </td>
                        <td className="bk-pers" data-label="Pers"><Num pace="service">{r.partySize}</Num></td>
                        <td className="bk-tables"><TableLinks ids={r.tableIds} labels={labelsFor(r)} date={r.date} /></td>
                        <td className="bk-status">
                          {lateBy >= 5 ? (
                            <span className={`bk-late${lateBy >= 15 ? ' danger' : ''}`}>Sen {lateBy} min</span>
                          ) : (
                            <span className={`status-badge ${statusClass(r)}${r.status === 'arrived' && (justArrived === r.reservationId || guided === r.reservationId) ? ' m-stamp' : ''}${staged && (label === 'Bokad' || label === 'Anlänt') ? ' bk-quiet' : ''}`}>
                              {label}
                            </span>
                          )}
                          {!support && r.cardOnFile && r.status === 'reserved' && (
                            <span className="cell-muted bk-contact" title="Kort sparat (kortgaranti)"> <Icon name="card" size={15} /></span>
                          )}
                          {!support && r.cardNeeded && r.status === 'reserved' && (
                            <div className="cell-muted">
                              Kort saknas{cardLinkMarker(r.cardLink)}
                            </div>
                          )}
                          {guestChange(r) && !isCancelled(r.status) && <div className="cell-muted">Ändrad av gästen</div>}
                          {r.status === 'pending' && r.pendingExpiresAt && (
                            <div className="cell-muted">{phone ? '· till' : 'hålls till'} {clockLabel(cardDeadline(r), r.timezone ?? location?.timezone)}</div>
                          )}
                          {!support && feeSummary(r) && <div className="cell-muted">{feeSummary(r)}</div>}
                        </td>
                        {rowButtons && <td className="bk-action">{guidedRow?.reservationId === r.reservationId && guidedOrder ? null : rowButton(r)}</td>}
                      </tr>,
                      guidedRow?.reservationId === r.reservationId && (
                        <tr key={`guide-${r.reservationId}`} className="bk-guide-row" data-flip={`guide-${r.reservationId}`}>
                          <td colSpan={rowButtons ? 6 : 5}>
                            <div className="bk-guide" role="status">
                              <p className="bk-guide-text">
                                <span className="bk-guide-name">{guidedRow.customerName || 'Gäst'}</span>
                                {guidedRow.tableIds.length > 0 && (
                                  <>
                                    {' '}<Icon name="arrow-right" size={16} />{' '}
                                    <TableLinks ids={guidedRow.tableIds} labels={labelsFor(guidedRow)} date={guidedRow.date} />
                                  </>
                                )}
                              </p>
                              {guidedOrder && (
                                <button type="button" className="btn primary square bk-guide-go" disabled={justArrived === guidedRow.reservationId}
                                  aria-label={`${guidedOrder.label}: ${guidedRow.customerName || 'Gäst'} ${guidedRow.startTime}`}
                                  onClick={() => navigate(guidedOrder.to)}>
                                  <Icon name={guidedOrder.label === 'Lägg till' ? 'plus' : 'receipt'} size={18} /> {guidedOrder.label}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ),
                      ]
                      })}
                      </tbody>
                    ))}
                </table>
              </div>
              {cancelledCount > 0 && (
                <button type="button" className="link-btn" onClick={() => setShowCancelled((v) => !v)}>
                  {showCancelled ? 'Dölj avbokade' : `Visa avbokade (${cancelledCount})`}
                </button>
              )}
            </section>
            {!staged && queueSlot}
            {locationId && <Slot id="bokningar.panel.callbacks" props={{ locationId, date }} />}
          </>
        )}
      </main>

      {open && (
        <ReservationModal
          leaveVia={leaveVia}
          gone={goneId === open.reservationId}
          key={open.reservationId}
          reservation={open}
          isOwner={isOwner}
          today={today}
          order={openOrder ? { label: openOrder.label, go: () => navigate(openOrder.to) } : undefined}
          onChanged={replace}
          onClose={() => setOpenId(null)}
        />
      )}
    </>
  )
}
