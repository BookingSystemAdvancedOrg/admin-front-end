import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { AdminTopbar } from '../../shared/AdminTopbar'
import { Loading } from '../../shared/Loading'
import { currentLocation, useTenant } from '../../shared/tenant'
import { tablesText, tableTitle } from '../../shared/tables'
import { ChannelPicker } from '../bokningar/ChannelPicker'
import { radioGroupKeys, radioTabIndex } from '../bokningar/radioGroup'
import type { StaffChannel } from '../bokningar/ChannelPicker'
import {
  cardDeadline,
  clockLabel,
  dayNotice,
  errorMessage,
  LOCATION_NOT_BOOKABLE,
  EMAIL_INVALID,
  getAvailability,
  lastBookableDate,
  PARTY_INVALID,
  partySizeOk,
  todayIn,
} from '../bokningar/bookingsApi'
import type { AvailabilitySlot, DayStatus, Reservation } from '../bokningar/bookingsApi'
import { DROP_IN_NAME, PartySizeField, StaffBookingError, StaffGuestFields, useStaffBookingForm } from '../bokningar/StaffBookingFields'
import { PHONE_INVALID } from '../../shared/phone'
import { useFormCheck } from '../../shared/useFormCheck'
import { getQueue } from '../waitlist/api'
import { WalkInModal } from '../waitlist/WalkInModal'
import { useRefreshTick } from '../bokningar/SlotTablePicker'
import { DateInput } from '../../shared/DateInput'
import { loadActiveLayout } from './activeLayout'
import type { ActivePlan } from './activeLayout'
import type { TableElement } from './data'
import { FloorTabs } from './FloorTabs'
import type { TableView } from './FloorTabs'
import { LayoutScene } from './LayoutScene'
import '../bokningar/bokningar.css'
import './floor-booking.css'
import { ErrorNote } from '../../shared/ErrorNote'
import { useUnsavedGuard } from '../../shared/unsaved'

/**
 * Ny bokning (Bokningar) i samma ordning som ett samtal: dag, antal, tid,
 * bord, gäst. Efter tiden väljs det minsta bordet som räcker; rymmer inget
 * enskilt bord sällskapet slås bord ihop på kartan. Ett bord som väljs före
 * tiden (eller länken "Bord 3") visar bara det bordets tider. Drop-in har
 * ingen dag eller tidslista: gästen står där nu, så tiden är klockan just nu
 * och bordet väljs direkt. Kartan är Layouts scen (2D eller 3D) av den
 * publicerade planen (samma bord-id och "Bord 3" som gästerna ser); i
 * telefonen öppnas den med Byt bord.
 */
export function FloorBooking({
  title = 'Ny bokning',
  actions,
  notice,
  focus,
  initialDate,
  initialChannel = 'phone',
  fallback,
  onCreated,
}: {
  /** Förvalt sätt (knappen Drop-in går rakt till drop-in). */
  initialChannel?: StaffChannel
  /** Efter en sparad bokning (Ny bokning går tillbaka till Bokningar). Utan: kvar på kartan. */
  onCreated?: (r: Reservation) => void
  title?: string
  actions?: ReactNode
  notice?: ReactNode
  /** Bordet att markera (länk "Bord 3" från Bokningar, Översikt eller Kön) och dagen. */
  focus?: { tableIds: string[]; date: string | null } | null
  /** Dagen att börja på (Bokningars valda dag). */
  initialDate?: string | null
  /** Visas i stället när platsen saknar publicerad bordskarta. */
  fallback?: ReactNode
}) {
  const tenantState = useTenant()
  const { locationId } = tenantState
  const location = currentLocation(tenantState)
  const today = todayIn(location?.timezone)
  const [plan, setPlan] = useState<ActivePlan | null>(null)
  // Vilken plats planen hämtades för, och hur det gick.
  const [planFor, setPlanFor] = useState<string | null>(null)
  const [planError, setPlanError] = useState<string | null>(null)
  const [floorId, setFloorId] = useState<string | null>(null)

  const [channel, setChannel] = useState<StaffChannel>(initialChannel)
  const [date, setDate] = useState(() =>
    initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate) && initialDate >= today && initialDate <= lastBookableDate(today)
      ? initialDate
      : today,
  )
  const [partySize, setPartySize] = useState('2')
  const [slots, setSlots] = useState<AvailabilitySlot[] | null>(null)
  const [day, setDay] = useState<DayStatus | null>(null)
  const [slotsError, setSlotsError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)

  // Ett bord, eller flera när inget enskilt bord rymmer sällskapet (då slås de ihop).
  const [tableIds, setTableIds] = useState<string[]>([])
  // Bord valda före tiden (kartan eller länken): bara deras tider visas.
  const [pinned, setPinned] = useState<string[]>([])
  const [startTime, setStartTime] = useState('')
  const [changing, setChanging] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [queueing, setQueueing] = useState(false)
  const [queueOn, setQueueOn] = useState(false)
  const navigate = useNavigate()
  const form = useStaffBookingForm(channel, 'fb', initialChannel === 'walk_in' ? DROP_IN_NAME : '')
  const { busy, noCard, name, phone, clearAttempt } = form
  useUnsavedGuard(form.typed)
  const waive = useRef(false)
  const [done, setDone] = useState<string | null>(null)
  const mapRef = useRef<HTMLElement>(null)
  // Bordet som länken pekade på blinkar till en kort stund; vilket fokus som redan visats.
  const [flashIds, setFlashIds] = useState<string[]>([])
  // Bokningens bord ligger kvar markerade tills personalen väljer ett bord själv.
  const [linkedIds, setLinkedIds] = useState<string[]>([])
  const [focusDone, setFocusDone] = useState<string | null>(null)

  const canLoad = Boolean(locationId)
  useEffect(() => {
    if (!locationId || !canLoad) return
    let live = true
    loadActiveLayout(locationId).then(
      (p) => {
        if (!live) return
        setPlan(p)
        setPlanError(null)
        setFloorId(p?.floors.find((f) => f.tables.length > 0)?.id ?? p?.floors[0]?.id ?? null)
        setPlanFor(locationId)
      },
      (err) => {
        if (!live) return
        setPlan(null)
        setPlanError(errorMessage(err, 'Bordskartan kunde inte visas.', LOCATION_NOT_BOOKABLE))
        setPlanFor(locationId)
      },
    )
    return () => {
      live = false
    }
  }, [locationId, canLoad])
  const planState: 'loading' | 'ready' | 'none' | 'error' = !canLoad
    ? 'none'
    : planFor !== locationId
      ? 'loading'
      : planError
        ? 'error'
        : plan && plan.floors.some((f) => f.tables.length > 0)
          ? 'ready'
          : 'none'

  const walkIn = channel === 'walk_in'
  // Drop-in bokas alltid idag och följer klockan (också över midnatt); annars valt datum.
  const bookDate = walkIn ? today : date
  // Drop-in: hämta om precis efter varje minutskifte; tiden går vidare av sig själv.
  useRefreshTick(walkIn, () => setTick((n) => n + 1))
  const slotsKey = `${locationId}|${bookDate}|${walkIn}`
  const [slotsFor, setSlotsFor] = useState<string | null>(null)
  useEffect(() => {
    if (!locationId || planState !== 'ready') return
    let live = true
    getAvailability(locationId, bookDate, { walkIn }).then(
      (r) => {
        if (!live) return
        setSlots(r.slots)
        setDay(r.day)
        setSlotsError(null)
        setSlotsFor(slotsKey)
      },
      (err) => {
        if (!live) return
        setSlots([])
        setDay(null)
        setSlotsError(errorMessage(err, 'De lediga tiderna kunde inte visas.', LOCATION_NOT_BOOKABLE))
        setSlotsFor(slotsKey)
      },
    )
    return () => {
      live = false
    }
  }, [locationId, bookDate, walkIn, planState, tick, slotsKey])
  const slotsLoading = slotsFor !== slotsKey
  /** Drop-in: den enda tiden (nu), eller null (timmen som försvinner när klockan ställs om). */
  const dropIn = useMemo(
    () => (walkIn && !slotsLoading ? ([...(slots ?? [])].sort((a, b) => a.startTime.localeCompare(b.startTime))[0] ?? null) : null),
    [walkIn, slots, slotsLoading],
  )
  const dropInTime = dropIn?.startTime ?? ''
  /** Lediga tider per bord den valda dagen (drop-in: bara den enda tiden). */
  const freeTimes = useMemo(() => {
    const map = new Map<string, string[]>()
    if (slotsLoading) return map
    for (const s of walkIn ? (dropIn ? [dropIn] : []) : (slots ?? [])) {
      for (const t of s.tables) {
        const list = map.get(t.tableId) ?? []
        list.push(s.startTime)
        map.set(t.tableId, list)
      }
    }
    for (const list of map.values()) list.sort()
    return map
  }, [slots, slotsLoading, walkIn, dropIn])

  const floor = plan?.floors.find((f) => f.id === floorId) ?? plan?.floors[0] ?? null
  const allTables = plan?.floors.flatMap((f) => f.tables) ?? []
  const chosen = tableIds.map((id) => allTables.find((t) => t.id === id)).filter((t): t is TableElement => Boolean(t))
  const table = chosen[0] ?? null
  const chosenSeats = chosen.reduce((sum, t) => sum + t.seats, 0)
  const label = (t: TableElement) => plan?.labels.get(t.id) ?? t.label
  const linked = allTables.filter((t) => linkedIds.includes(t.id))

  // Länkens bord: rätt våning, rätt dag (inom bokningsfönstret), markerat och i bild.
  const focusKey = focus ? `${focus.tableIds.join(',')}|${focus.date ?? ''}|${planFor ?? ''}` : null
  useEffect(() => {
    if (!focus || !plan || !focusKey || focusDone === focusKey) return
    setFocusDone(focusKey)
    const ids = focus.tableIds.filter((id) => plan.floors.some((f) => f.tables.some((t) => t.id === id)))
    if (ids.length === 0) return
    // Våningen med flest av bokningens bord (vid lika: den första).
    const home = [...plan.floors].sort(
      (x, y) => y.tables.filter((t) => ids.includes(t.id)).length - x.tables.filter((t) => ids.includes(t.id)).length,
    )[0]
    setFloorId(home.id)
    const d = focus.date
    if (d && /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= today && d <= lastBookableDate(today)) setDate(d)
    // Ett bord: det väljs. Flera: alla markeras och väljs när tiden är vald.
    setTableIds(ids.length === 1 ? ids : [])
    setPinned(ids)
    setStartTime('')
    setLinkedIds(ids)
    setFlashIds(ids)
    requestAnimationFrame(() => mapRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' }))
  }, [focus, plan, focusKey, focusDone, today])
  useEffect(() => {
    if (flashIds.length === 0) return
    const timer = window.setTimeout(() => setFlashIds([]), 2600)
    return () => window.clearTimeout(timer)
  }, [flashIds])
  const size = Number(partySize)
  const sizeOk = partySizeOk(partySize)
  const seatsOf = (ids: string[]) => allTables.filter((t) => ids.includes(t.id)).reduce((sum, t) => sum + t.seats, 0)
  /** Kartans bord som är lediga en viss tid. */
  const freeIdsAt = (time: string) => allTables.filter((t) => (freeTimes.get(t.id) ?? []).includes(time)).map((t) => t.id)
  const allTimes = walkIn ? [] : [...new Set([...freeTimes.values()].flat())].sort()
  // Tiderna då ett bord eller flera tillsammans rymmer sällskapet (och de förvalda borden är lediga).
  const times = allTimes.filter((time) => {
    const free = freeIdsAt(time)
    return pinned.every((id) => free.includes(id)) && (!sizeOk || seatsOf(free) >= size)
  })
  /** Det minsta bordet som rymmer sällskapet den tiden. */
  const smallest = (time: string) =>
    allTables
      .filter((t) => t.seats >= size && (freeTimes.get(t.id) ?? []).includes(time))
      .sort((a, b) => a.seats - b.seats)[0]?.id
  const autoTables = (time: string) => {
    if (pinned.length > 0) return pinned
    const one = sizeOk ? smallest(time) : undefined
    return one ? [one] : []
  }
  // Drop-in: det minsta lediga bordet är valt direkt; försvinner det väljer personalen själv.
  if (walkIn && !slotsLoading && dropInTime && sizeOk && tableIds.length === 0 && pinned.length === 0 && !changing) {
    const one = smallest(dropInTime)
    if (one) setTableIds([one])
  }
  // En vald tid som inte längre är ledig (någon hann före) gäller inte.
  const freeAt = (time: string) => chosen.every((t) => (freeTimes.get(t.id) ?? []).includes(time))
  const timeGone = !walkIn && Boolean(startTime && !slotsLoading && (!times.includes(startTime) || !freeAt(startTime)))
  // Drop-in: tiden är alltid nu, och bordet måste vara ledigt från nu.
  const dropInGone = walkIn && Boolean(table && !slotsLoading && !freeAt(dropInTime))
  const chosenTime = walkIn ? (dropInGone ? '' : dropInTime) : timeGone ? '' : startTime
  // Bordet (eller borden) ska rymma sällskapet: servern nekar annars.
  const seatsOk = Boolean(table) && chosenSeats >= size
  // Inget enskilt ledigt bord rymmer sällskapet (den valda tiden, annars någon): bord slås ihop.
  const roomyFree =
    sizeOk &&
    allTables.some((t) => t.seats >= size && (chosenTime ? (freeTimes.get(t.id) ?? []).includes(chosenTime) : freeTimes.has(t.id)))
  const combine = sizeOk && !slotsLoading && !roomyFree
  /** Drop-in utan plats: inte ens alla lediga bord tillsammans räcker. */
  const full = walkIn && !slotsLoading && !slotsError && sizeOk && seatsOf(freeIdsAt(dropInTime)) < size

  useEffect(() => {
    if (!full || !locationId) return
    let live = true
    getQueue(locationId, today).then(
      (q) => live && setQueueOn(Boolean(q.settings?.enabled)),
      () => live && setQueueOn(false),
    )
    return () => {
      live = false
    }
  }, [full, locationId, today])

  // Fler uppgifter öppnas av sig själv när något där är fel.
  const phoneFault = phone.trim()
    ? !form.staff.ok && PHONE_INVALID
    : !walkIn && 'Skriv ett telefonnummer.'
  const check = useFormCheck({
    size: { name: 'antalet', value: partySize, required: false, fault: !sizeOk && PARTY_INVALID },
    time: { name: 'tiden', value: chosenTime, required: false, fault: !chosenTime && (walkIn ? 'Ingen ledig tid just nu.' : 'Välj en tid.') },
    table: {
      name: 'bordet',
      value: tableIds.join(),
      required: false,
      fault: !table ? 'Välj ett bord.' : !seatsOk && `Borden har ${chosenSeats} platser, sällskapet är ${partySize}.`,
    },
    name: { name: 'namnet', value: name, required: false, fault: !name.trim() && 'Skriv gästens namn.' },
    phone: { name: 'telefonnumret', value: phone, required: false, fault: phoneFault },
    email: { name: 'e-posten', value: form.email, required: false, fault: !form.emailOk && EMAIL_INVALID },
  })
  const moreShown =
    moreOpen || Boolean(walkIn && (form.phoneError || check.errors.phone || check.errors.email || form.staff.error || !form.emailOk))
  useEffect(() => {
    if (!walkIn || !form.phoneError) return
    setMoreOpen(true)
    requestAnimationFrame(() => document.getElementById('fb-phone')?.focus())
  }, [walkIn, form.phoneError])

  function clearChoice() {
    setTableIds([])
    setStartTime('')
    setChanging(false)
    clearAttempt()
    setDone(null)
  }

  function chooseSize(value: string) {
    setPartySize(value)
    // Ett bord valt på kartan gäller det förra antalet; länkens bord står kvar.
    const keep = linkedIds.length > 0 ? pinned : []
    setPinned(keep)
    clearChoice()
    if (keep.length === 1) setTableIds(keep)
  }

  function chooseDate(value: string) {
    setDate(value)
    const keep = linkedIds.length > 0 ? pinned : []
    setPinned(keep)
    clearChoice()
    if (keep.length === 1) setTableIds(keep)
  }

  function chooseTime(time: string) {
    setStartTime(time)
    setTableIds(autoTables(time))
    setChanging(false)
    clearAttempt()
    setDone(null)
  }

  function chooseChannel(next: StaffChannel) {
    if (next === channel) return
    setChannel(next)
    form.setNotify(next === 'phone')
    if (next === 'walk_in' && !name.trim()) form.setName(DROP_IN_NAME)
    if (next === 'phone' && name === DROP_IN_NAME) form.setName('')
    setPinned([])
    clearChoice()
    if (next === 'walk_in') setDate(today)
  }

  function pickTable(id: string) {
    const toggled = tableIds.includes(id) ? tableIds.filter((x) => x !== id) : [...tableIds, id]
    // Inget enskilt bord rymmer sällskapet: bord slås ihop (tryck igen för att ta bort).
    const next = combine && tableIds.length > 0 ? toggled : [id]
    setTableIds(next)
    setLinkedIds([])
    // Före tiden styr bordet vilka tider som visas.
    setPinned(walkIn || startTime ? [] : next)
    if (!combine) setChanging(false)
    clearAttempt()
    setDone(null)
  }

  /** Alla bord och tider igen (efter ett bord valt före tiden). */
  function unpin() {
    setPinned([])
    setLinkedIds([])
    clearChoice()
  }

  /**
   * Ett bords läge i kartan: ledigt (går att välja), för litet eller
   * fullbokat (båda går inte att välja och visar stopp under pekaren).
   */
  function tableView(t: TableElement): TableView {
    const all = freeTimes.get(t.id) ?? []
    // Med en vald tid visar kartan läget just då.
    const free = !walkIn && chosenTime ? Number(all.includes(chosenTime)) : all.length
    // För litet bara när något ledigt bord rymmer sällskapet; rymmer inget går borden att slå ihop.
    const fits = !sizeOk || t.seats >= size || !roomyFree
    const state = slotsLoading ? 'loading' : free === 0 ? 'full' : fits ? 'free' : 'small'
    const stateText =
      state === 'loading'
        ? 'hämtar tider'
        : state === 'full'
          ? 'fullbokat'
          : state === 'small'
            ? 'för litet'
            : walkIn || chosenTime
              ? 'ledigt'
              : `${free} ${free === 1 ? 'ledig tid' : 'lediga tider'}`
    const off = state !== 'free'
    return {
      state,
      selected: tableIds.includes(t.id),
      extra: `${flashIds.includes(t.id) ? ' is-focus' : ''}${linkedIds.includes(t.id) ? ' is-linked' : ''}`,
      focusable: !off,
      disabled: off,
      name: `${tableTitle(label(t))}, ${t.seats} pl, ${stateText}`,
      onPick: () => {
        if (!off) pickTable(t.id)
      },
    }
  }

  async function book(noCardChoice: boolean) {
    if (busy || !table || !locationId) return
    await form.book(
      { date: bookDate, startTime: chosenTime, tableIds: chosen.map((t) => t.id), partySize: size },
      {
        waive: noCardChoice,
        locationId,
        onCreated: (created) => {
          if (onCreated) {
            onCreated(created)
            return
          }
          const who = `${created.customerName ?? name.trim()}, bord ${chosen.map((t) => label(t)).join(' + ')} kl ${created.startTime ?? chosenTime}`
          setDone(
            created.status === 'pending'
              ? `Kortlänk skickad: ${who}. Hålls till ${clockLabel(cardDeadline(created), created.timezone ?? location?.timezone)}.`
              : created.guaranteeSkipped === 'too_soon'
                ? `Bokad utan kort (för nära starttiden): ${who}.`
                : `Bokat: ${who}.`,
          )
          setTableIds([])
          setPinned([])
          setStartTime('')
          form.reset()
          if (walkIn) form.setName(DROP_IN_NAME)
          setTick((n) => n + 1)
        },
        onStale: () => {
          setStartTime('')
          setTick((n) => n + 1)
        },
      },
    )
  }

  const tableNamesText = chosen.map((t) => label(t)).join(' + ')
  const headingTables = chosen.length ? chosen : linked.length > 1 ? linked : []
  const heading = headingTables.length ? tablesText(headingTables.map((t) => label(t)), (p) => p.join(' + ')) : null
  const at = walkIn ? dropInTime : chosenTime
  const freeNow = at ? allTables.filter((t) => (freeTimes.get(t.id) ?? []).includes(at)) : []
  const dayLine = !walkIn && !slotsLoading ? dayNotice(day) : null
  // Telefonen visar kartan först på Byt bord, eller när bord måste slås ihop (slot-map.css).
  const mapOpen = changing || (combine && Boolean(at))

  return (
    <>
      <AdminTopbar title={title} actions={actions} />
      <main className="admin-main floor-booking" data-dock-hide="">
        {notice}
        {planState === 'loading' && <Loading label="Hämtar bordskartan" />}
        {planState === 'error' && (
          <ErrorNote text={planError} />
        )}
        {planState === 'none' && fallback}
        {planState === 'none' && !fallback && (
          <section className="admin-card table-card">
            <h2 className="card-title">Ingen bordskarta än</h2>
            <p className="cell-muted">Publicera en layout först.</p>
          </section>
        )}
        {planState === 'ready' && plan && floor && (
          <>
            {done && (
              <p className="floor-booking-done" role="status">
                {done}
              </p>
            )}

            <form className="floor-booking-grid booking-form" {...check.form(() => {
          // Bara Boka utan kort ger ett kortfritt försök; Enter och Boka gör det aldrig.
          const noCardChoice = waive.current
          waive.current = false
          void book(noCardChoice)
        })}>
              <section className="admin-card nb-when" aria-label="Bokningens uppgifter">
                <ChannelPicker value={channel} onChange={chooseChannel} />
                {walkIn ? (
                  <>
                    <p className="floor-booking-time" {...check.field('time')} tabIndex={-1}>
                      Idag{!slotsLoading && dropInTime ? ` · ${dropInTime}` : ''}
                    </p>
                    {check.errors.time && !full && <p {...check.message('time')}>{check.errors.time}</p>}
                    <div className="form-field">
                      <span className="form-section-label" aria-hidden="true">Antal personer</span>
                      <div className="party-buttons" role="radiogroup" aria-label="Antal personer" onKeyDown={radioGroupKeys}>
                        {['1', '2', '3', '4', '5', '6', '7+'].map((v, i) => {
                          const on = v === '7+' ? size >= 7 : partySize === v
                          return (
                            <button
                              key={v}
                              type="button"
                              role="radio"
                              aria-checked={on}
                              tabIndex={radioTabIndex(on, sizeOk, i)}
                              className={`table-chip${on ? ' selected' : ''}`}
                              onClick={() => !on && chooseSize(v === '7+' ? '7' : v)}
                            >
                              {v}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                    {(!sizeOk || size >= 7) && <PartySizeField id="fb-size" value={partySize} onChange={chooseSize} />}
                  </>
                ) : (
                  <>
                    <div className="form-field">
                      <label htmlFor="fb-date">Datum</label>
                      <DateInput
                        id="fb-date"
                        value={bookDate}
                        min={today}
                        max={lastBookableDate(today)}
                        onChange={(e) => e.target.value && chooseDate(e.target.value)}
                      />
                    </div>
                    <PartySizeField id="fb-size" value={partySize} onChange={chooseSize} />
                    <div className="form-field">
                      <span className="form-section-label" aria-hidden="true">Tid</span>
                      {timeGone && (
                        <p className="form-error" role="status">
                          {startTime} är inte längre ledig vid bordet. Välj en ny tid.
                        </p>
                      )}
                      <div className="time-grid" role="radiogroup" aria-label="Tid" tabIndex={-1} onKeyDown={radioGroupKeys} {...check.field('time')}>
                        {times.map((time, i) => (
                          <button
                            key={time}
                            type="button"
                            role="radio"
                            aria-checked={chosenTime === time}
                            tabIndex={radioTabIndex(chosenTime === time, times.includes(chosenTime), i)}
                            className={`table-chip time-chip${chosenTime === time ? ' selected' : ''}`}
                            onClick={() => chooseTime(time)}
                          >
                            {time}
                          </button>
                        ))}
                      </div>
                      {times.length === 0 && <p className="cell-muted">{slotsLoading ? 'Hämtar tider…' : 'Inga lediga tider'}</p>}
                      {check.errors.time && <p {...check.message('time')}>{check.errors.time}</p>}
                    </div>
                    {dayLine && (
                      <p className="field-hint" role="note">
                        {dayLine}
                      </p>
                    )}
                  </>
                )}
                {slotsError && <ErrorNote text={slotsError} />}
              </section>

              <section className={`admin-card floor-map-card${mapOpen ? ' is-open' : ''}`} aria-label="Bord" ref={mapRef}>
                <div className="floor-booking-head" tabIndex={-1} {...check.field('table')}>
                  <div aria-live="polite">
                    <span className="form-section-label">Bord</span>
                    {full ? (
                      <h2 className="card-title">Fullt just nu</h2>
                    ) : combine && at ? (
                      <h2 className="card-title">
                        Välj bord: {chosenSeats} av {size} platser
                      </h2>
                    ) : (
                      heading && <h2 className="card-title">{heading}</h2>
                    )}
                    {!full && (
                      <p className="cell-muted">
                        {chosen.length > 0
                          ? `${chosenSeats} platser${chosen.length === 1 && table?.zone ? ` · ${table.zone}` : ''}`
                          : linked.length > 1
                            ? 'Bokningens bord.'
                            : walkIn || chosenTime
                              ? 'Tryck på ett ledigt bord.'
                              : 'Väljs när du valt tid.'}
                      </p>
                    )}
                  </div>
                  {pinned.length > 0 && !walkIn && (
                    <button type="button" className="btn outline square" onClick={unpin}>
                      Visa alla bord
                    </button>
                  )}
                  {at && !full && !combine && (
                    <button type="button" className="btn outline square nb-change" aria-expanded={changing} onClick={() => setChanging((v) => !v)}>
                      Byt bord
                    </button>
                  )}
                </div>
                {sizeOk && !combine && table && chosenSeats < size && (
                  <p className="field-hint error">
                    Bordet har {chosenSeats} platser, sällskapet är {size}.
                  </p>
                )}
                {dropInGone && (
                  <p className="form-error" role="status">
                    Bordet är inte längre ledigt för drop-in. Välj ett annat bord.
                  </p>
                )}
                {check.errors.table && !full && <p {...check.message('table')}>{check.errors.table}</p>}
                {full && queueOn && (
                  <button type="button" className="btn primary square" onClick={() => setQueueing(true)}>
                    Ställ i kö
                  </button>
                )}
                {mapOpen && freeNow.length > 0 && (
                  <div className="nb-free" role="group" aria-label="Lediga bord">
                    {freeNow.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        aria-pressed={tableIds.includes(t.id)}
                        className={`table-chip${tableIds.includes(t.id) ? ' selected' : ''}`}
                        disabled={roomyFree && t.seats < size}
                        onClick={() => pickTable(t.id)}
                      >
                        {tableTitle(label(t))} · {t.seats} pl
                      </button>
                    ))}
                  </div>
                )}
                <div className="nb-map">
                  {plan.floors.length > 1 && (
                    <FloorTabs floors={plan.floors} activeId={floor.id} onPick={setFloorId} markIds={linkedIds} className="booking-floor-tabs" />
                  )}
                  <div className="floor-map-legend" aria-hidden="true">
                    <span className="legend-free">Ledigt</span>
                    <span className="legend-small">För litet</span>
                    <span className="legend-full">Fullbokat</span>
                    {chosenTime && !walkIn && <span className="floor-booking-time">Kl. {chosenTime}</span>}
                    {slotsLoading && <Loading variant="inline" label="Hämtar tider" />}
                  </div>
                  <LayoutScene floor={floor} view={tableView} />
                </div>
              </section>

              {!full && (
                <section className="admin-card nb-guest" aria-label="Gäst">
                  <StaffGuestFields
                    form={form}
                    check={check}
                    more={walkIn ? { open: moreShown, onToggle: () => setMoreOpen(!moreShown) } : undefined}
                  />
                  <StaffBookingError form={form} valid={Boolean(chosenTime && seatsOk && form.guestOk)} retry={(w) => void book(w)} />
                  <div className={`modal-actions${noCard ? ' has-no-card' : ''}`}>
                    {noCard && (
                      <button
                        type="button"
                        className="btn outline square no-card-btn"
                        disabled={busy}
                        onClick={(e) => {
                          waive.current = true
                          e.currentTarget.form?.requestSubmit()
                        }}
                      >
                        Boka utan kort
                      </button>
                    )}
                    <button type="submit" className="btn primary square" disabled={busy} >
                      {busy ? 'Bokar…' : !walkIn ? 'Boka bordet' : tableNamesText ? `Placera vid bord ${tableNamesText}` : 'Placera vid bord'}
                    </button>
                  </div>
                </section>
              )}
            </form>
          </>
        )}
      </main>
      {queueing && locationId && (
        <WalkInModal
          locationId={locationId}
          initialParty={size}
          onClose={() => setQueueing(false)}
          onAdded={() => navigate('/bokningar')}
        />
      )}
    </>
  )
}
