import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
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
  getAvailability,
  lastBookableDate,
  partySizeOk,
  todayIn,
} from '../bokningar/bookingsApi'
import type { AvailabilitySlot, DayStatus, Reservation } from '../bokningar/bookingsApi'
import { PartySizeField, StaffBookingError, StaffGuestFields, useStaffBookingForm } from '../bokningar/StaffBookingFields'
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

/**
 * Ny bokning (Bokningar): personalen trycker på ett ledigt bord, ser
 * dess platser och lediga tider, väljer hur gästen bokade (telefon eller
 * drop-in) och fyller i gästen. Drop-in har ingen tidslista: gästen står
 * där nu, så tiden är klockan just nu (jämna fem minuter, när som helst på
 * dygnet) och borden de som är lediga från nu. Kartan är Layouts scen (2D eller 3D). Planen är den publicerade, gällande (samma
 * bord-id och "Bord 3" som gästerna ser). Bokningen går genom samma
 * POST /reservations som Bokningar, så servern prövar tiden och bordet
 * igen och nekar en dubbelbokning (409), varpå tiderna hämtas om.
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
  const [startTime, setStartTime] = useState('')
  const form = useStaffBookingForm(channel, 'fb')
  const { busy, noCard, name, clearAttempt } = form
  const [done, setDone] = useState<string | null>(null)
  const panelRef = useRef<HTMLDivElement>(null)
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
    // Ett bord: det väljs (tider och formulär). Flera: alla markeras, inget väljs.
    setTableIds(ids.length === 1 ? ids : [])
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
  // En vald tid som inte längre är ledig (någon hann före) gäller inte.
  const freeAt = (time: string) => chosen.every((t) => (freeTimes.get(t.id) ?? []).includes(time))
  const timeGone = !walkIn && Boolean(table && startTime && !slotsLoading && !freeAt(startTime))
  // Drop-in: tiden är alltid nu, och bordet måste vara ledigt från nu.
  const dropInGone = walkIn && Boolean(table && !slotsLoading && !freeAt(dropInTime))
  const chosenTime = walkIn ? (dropInGone ? '' : dropInTime) : timeGone ? '' : startTime
  // Bordet (eller borden) ska rymma sällskapet: servern nekar annars.
  const seatsOk = Boolean(table) && chosenSeats >= size
  const valid = Boolean(table && chosenTime && sizeOk && seatsOk && form.guestOk)
  // Tider då alla valda bord är lediga.
  const times = table ? (freeTimes.get(table.id) ?? []).filter((time) => freeAt(time)) : []
  // Ett ledigt bord rymmer sällskapet: ett för litet bord väljs inte. Rymmer inget det slås bord ihop.
  const roomyFree = sizeOk && allTables.some((t) => (freeTimes.get(t.id) ?? []).length > 0 && t.seats >= size)
  const combine = sizeOk && !slotsLoading && !roomyFree

  function chooseChannel(next: StaffChannel) {
    if (next === channel) return
    setChannel(next)
    form.setNotify(next === 'phone')
    setStartTime('')
    clearAttempt()
    if (next === 'walk_in') setDate(today)
  }

  function pickTable(id: string) {
    // Inget enskilt bord rymmer sällskapet: bord slås ihop (tryck igen för att ta bort).
    setTableIds((cur) => (combine && cur.length > 0 ? (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]) : [id]))
    setLinkedIds([])
    setStartTime('')
    clearAttempt()
    setDone(null)
    // I telefonen ligger formuläret under kartan.
    requestAnimationFrame(() => {
      if (window.matchMedia?.('(max-width: 900px)').matches) {
        panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }
    })
  }

  /**
   * Ett bords läge i kartan: ledigt (går att välja), för litet eller
   * fullbokat (båda går inte att välja och visar stopp under pekaren).
   */
  function tableView(t: TableElement): TableView {
    const free = (freeTimes.get(t.id) ?? []).length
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
            : walkIn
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

  async function book(waive = false) {
    if (!valid || busy || !table || !locationId) return
    await form.book(
      { date: bookDate, startTime: chosenTime, tableIds: chosen.map((t) => t.id), partySize: size },
      {
        waive,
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
          setStartTime('')
          form.reset()
          setTick((n) => n + 1)
        },
        onStale: () => {
          setStartTime('')
          setTick((n) => n + 1)
        },
      },
    )
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    void book()
  }

  return (
    <>
      <AdminTopbar title={title} actions={actions} />
      <main className="admin-main floor-booking">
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
            <section className="admin-card floor-booking-controls" aria-label="Bokningens uppgifter">
              <ChannelPicker value={channel} onChange={chooseChannel} />
              <div className={`floor-booking-fields${walkIn ? ' has-time' : ''}`}>
                <div className="form-field">
                  <label htmlFor="fb-date">Datum</label>
                  <DateInput
                    id="fb-date"
                    value={bookDate}
                    min={today}
                    max={lastBookableDate(today)}
                    disabled={walkIn}
                    onChange={(e) => {
                      if (!e.target.value) return
                      setDate(e.target.value)
                      setStartTime('')
                      clearAttempt()
                      setDone(null)
                    }}
                  />
                </div>
                <PartySizeField
                  id="fb-size"
                  value={partySize}
                  onChange={(v) => {
                    setPartySize(v)
                    clearAttempt()
                  }}
                />
                {walkIn && (
                  <div className="form-field">
                    <label htmlFor="fb-time">Tid</label>
                    <input id="fb-time" className="floor-booking-time" value={slotsLoading ? '' : dropInTime || '-'} readOnly disabled />
                  </div>
                )}
              </div>
              {walkIn && <p className="field-hint">Drop-in bokas alltid idag.</p>}
              {walkIn && !slotsLoading && !slotsError && !dropIn?.tables.length && (
                <p className="field-hint" role="note">
                  Inga lediga bord just nu.
                </p>
              )}
              {!walkIn && !slotsLoading && dayNotice(day) && (
                <p className="field-hint" role="note">
                  {dayNotice(day)}
                </p>
              )}
              {slotsError && (
                <ErrorNote text={slotsError} />
              )}
            </section>

            {done && (
              <p className="floor-booking-done" role="status">
                {done}
              </p>
            )}

            <div className="floor-booking-grid">
              <section className="admin-card floor-map-card" aria-label="Bordskarta" ref={mapRef}>
                {plan.floors.length > 1 && (
                  <FloorTabs floors={plan.floors} activeId={floor.id} onPick={setFloorId} markIds={linkedIds} className="booking-floor-tabs" />
                )}
                <div className="floor-map-legend" aria-hidden="true">
                  <span className="legend-free">Ledigt</span>
                  <span className="legend-small">För litet</span>
                  <span className="legend-full">Fullbokat</span>
                  {slotsLoading && <Loading variant="inline" label="Hämtar tider" />}
                </div>
                <LayoutScene floor={floor} view={tableView} />
              </section>

              <section className="admin-card floor-booking-panel" ref={panelRef} aria-live="polite">
                {!table ? (
                  linked.length > 1 ? (
                    <div className="floor-booking-hint">
                      <h2 className="card-title">{tablesText(linked.map((t) => label(t)), (p) => p.join(' + '))}</h2>
                      <p className="cell-muted">Bokningens bord. Tryck på ett ledigt bord för att boka.</p>
                    </div>
                  ) : (
                    <p className="cell-muted floor-booking-hint">Tryck på ett ledigt bord.</p>
                  )
                ) : (
                  <form className="booking-form" onSubmit={submit}>
                    <div className="floor-booking-head">
                      <h2 className="card-title">
                        {chosen.length > 1 ? tablesText(chosen.map((t) => label(t)), (p) => p.join(' + ')) : tableTitle(label(table))}
                      </h2>
                      <p className="cell-muted">
                        {chosenSeats} platser{chosen.length === 1 && table.zone ? ` · ${table.zone}` : ''}{walkIn && dropInTime ? ` · kl ${dropInTime}` : ''}
                      </p>
                    </div>
                    {sizeOk && chosenSeats < size && (
                      <p className="field-hint error">
                        {combine
                          ? `Borden har ${chosenSeats} platser, sällskapet är ${size}. Tryck på fler lediga bord.`
                          : `Bordet har ${chosenSeats} platser, sällskapet är ${size}.`}
                      </p>
                    )}
                    {walkIn ? (
                      dropInGone && (
                        <p className="form-error" role="status">
                          Bordet är inte längre ledigt för drop-in. Välj ett annat bord.
                        </p>
                      )
                    ) : (
                      <fieldset className="table-picker">
                        <legend className="form-section-label">Lediga tider</legend>
                        {timeGone && (
                          <p className="form-error" role="status">
                            {startTime} är inte längre ledig vid bordet. Välj en ny tid.
                          </p>
                        )}
                        {times.length === 0 ? (
                          <p className="cell-muted">{slotsLoading ? 'Hämtar tider…' : 'Inga lediga tider vid bordet den dagen.'}</p>
                        ) : (
                          <div className="table-chips" role="radiogroup" aria-label="Tid" onKeyDown={radioGroupKeys}>
                            {times.map((time, i) => (
                              <button
                                key={time}
                                type="button"
                                role="radio"
                                aria-checked={chosenTime === time}
                                tabIndex={radioTabIndex(chosenTime === time, times.includes(chosenTime), i)}
                                className={`table-chip time-chip${chosenTime === time ? ' selected' : ''}`}
                                onClick={() => {
                                  setStartTime(time)
                                  clearAttempt()
                                }}
                              >
                                {time}
                              </button>
                            ))}
                          </div>
                        )}
                      </fieldset>
                    )}
                    <StaffGuestFields form={form} />
                    <StaffBookingError form={form} valid={valid} retry={(waive) => void book(waive)} />
                    <div className={`modal-actions${noCard ? ' has-no-card' : ''}`}>
                      <button
                        type="button"
                        className="btn outline square"
                        onClick={() => {
                          setTableIds([])
                          clearAttempt()
                        }}
                      >
                        Avbryt
                      </button>
                      {noCard && (
                        <button type="button" className="btn outline square no-card-btn" disabled={!valid || busy} onClick={() => void book(true)}>
                          Boka utan kort
                        </button>
                      )}
                      <button type="submit" className="btn primary square" disabled={!valid || busy}>
                        {busy ? 'Bokar…' : 'Boka bordet'}
                      </button>
                    </div>
                  </form>
                )}
              </section>
            </div>
          </>
        )}
      </main>
    </>
  )
}
