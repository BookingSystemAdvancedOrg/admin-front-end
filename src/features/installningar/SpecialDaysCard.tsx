import { Icon } from '../../shared/Icon'
import { errorText } from '../../shared/errors'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { currentLocation, hasFeature, useTenant } from '../../shared/tenant'
import { ACTIVE_STATUSES, BOOKING_HORIZON_DAYS, addDays, dayLabel, listReservations, todayIn } from '../bokningar/bookingsApi'
import { getLocation, updateLocation } from './locationApi'
import type { BusinessHoursInterval, SpecialDay, SpecialDayKind } from './locationApi'
import {
  DAYS_AHEAD,
  KIND_OPTION,
  MAX_SPECIAL_DAYS,
  dateRange,
  groupDays,
  NOTE_MAX,
  bookedText,
  closedToStore,
  describe,
  emptyDraft,
  intervalsError,
  sortDays,
} from './bookingRules'
import type { Draft } from './bookingRules'
import { DateInput, TimeInput } from '../../shared/DateInput'
import { SkelRows } from '../../shared/Skeleton'
import { ErrorNote } from '../../shared/ErrorNote'
import { TitleInfo } from '../../shared/TitleInfo'
import { Select } from '../../shared/Select'
import { SaveBar } from '../../shared/SaveBar'
import { stable, useDirtyForm } from '../../shared/dirtyForm'
import { ChangedNote } from '../../shared/ChangedNote'
import { useLiveForm } from '../../shared/live'

/**
 * Avvikande öppettider för den valda platsen (backend shared/booking_rules.py):
 *
 *   Stängt               inga bokningar alls
 *   Fullbokat vissa tider  gäster kan inte boka tiderna online; personalen bokar
 *                          som vanligt (intervals = de fullbokade tiderna)
 *   Andra öppettider     ersätter veckodagens tider (för alla)
 *   Ingen onlinebokning  vanliga tider, men bara personalen kan boka
 *
 * Till och med (valfritt) lägger samma typ på varje dag i en period
 * (24 dec - 2 jan); dagar i rad med samma typ visas som en rad.
 * En kort anteckning visas för gästerna på bokningssidan ("Julafton").
 * Bokningar som redan finns en dag som stängs avbokas inte automatiskt -
 * kortet visar hur många det är, och personalen avbokar dem under
 * Bokningar (gästen får då ett meddelande). Passerade dagar tas bort när
 * listan sparas.
 */

/** Antal aktiva bokningar per datum (bara datum inom bokningshorisonten), och de datum som inte gick att räkna. */
function useBookingCounts(locationId: string | null, dates: string[]): { counts: Record<string, number>; failed: Set<string> } {
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [failed, setFailed] = useState<Set<string>>(new Set())
  const key = dates.join(',')
  useEffect(() => {
    if (!locationId || !key) return
    let cancelled = false
    for (const date of key.split(',')) {
      listReservations(locationId, date).then(
        (items) => {
          if (cancelled) return
          const active = items.filter((r) => ACTIVE_STATUSES.includes(r.status)).length
          setCounts((prev) => ({ ...prev, [date]: active }))
          setFailed((prev) => (prev.has(date) ? new Set([...prev].filter((d) => d !== date)) : prev))
        },
        () => {
          if (!cancelled) setFailed((prev) => new Set(prev).add(date))
        },
      )
    }
    return () => {
      cancelled = true
    }
  }, [locationId, key])
  return { counts, failed }
}

/**
 * Dina ändringar (`mine` mot `before`) ovanpå det senast sparade, dag för dag.
 * `clash` = första dagen som ändrats olika på båda hållen.
 */
function mergeDays(before: SpecialDay[], mine: SpecialDay[], latest: SpecialDay[]) {
  const byDate = (days: SpecialDay[]) => new Map(days.map((d) => [d.date, d]))
  const [was, now, there] = [byDate(before), byDate(mine), byDate(latest)]
  const merged = new Map(there)
  let clash: string | null = null
  for (const date of [...new Set([...was.keys(), ...now.keys()])].sort()) {
    const day = now.get(date)
    if (stable(day) === stable(was.get(date))) continue
    const other = stable(there.get(date))
    if (other !== stable(was.get(date)) && other !== stable(day)) clash ??= date
    if (day) merged.set(date, day)
    else merged.delete(date)
  }
  return { days: sortDays([...merged.values()]), clash }
}

const fetchDays = async (locationId: string) => sortDays((await getLocation(locationId)).specialDays ?? [])

export function SpecialDaysCard({
  locationId,
  isOwner,
}: {
  locationId: string | null
  isOwner: boolean
}) {
  const tenantState = useTenant()
  const today = todayIn(currentLocation(tenantState)?.timezone)
  // Bokningarna en dag och "utan onlinebokning" finns bara med bordsbokning i planen.
  const bookings = hasFeature(tenantState.tenant, 'reservations')
  const [saved, setSaved] = useState<SpecialDay[] | null>(null)
  const [days, setDays] = useState<SpecialDay[]>([])
  const [draft, setDraft] = useState<Draft>(emptyDraft)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  /** Det sparade när en sparning stannade på en dag som ändrats på båda hållen. */
  const [clashed, setClashed] = useState<SpecialDay[] | null>(null)

  function adopt(next: SpecialDay[]) {
    setSaved(next)
    setDays(next)
    setClashed(null)
  }

  useEffect(() => {
    if (!locationId) return
    let cancelled = false
    fetchDays(locationId)
      .then((next) => {
        if (cancelled) return
        setSaved(next)
        setDays(next)
      })
      .catch((err: unknown) => !cancelled && setError(errorText(err, 'De avvikande dagarna kunde inte visas.')))
    return () => {
      cancelled = true
    }
  }, [locationId])

  // Levande: dagar som sparas på en annan plats syns av sig själva så länge inget är ändrat här.
  const live = useLiveForm<SpecialDay[], SpecialDay[]>({
    enabled: Boolean(locationId) && saved !== null && !busy,
    fetch: () => fetchDays(locationId as string),
    saved,
    form: days,
    toForm: (s) => s,
    adopt,
  })

  const upcoming = days.filter((d) => d.date >= today)
  const horizon = addDays(today, BOOKING_HORIZON_DAYS)
  const { counts, failed: countFailed } = useBookingCounts(
    bookings ? locationId : null,
    upcoming.filter((d) => d.kind !== 'no_online' && d.date <= horizon).map((d) => d.date),
  )
  const ready = saved !== null
  const disabled = !isOwner || busy || !ready
  const booking = draft.kind === 'closed_hours'
  // Tillagda och borttagna dagar mot det sparade; utkastet under "Lägg till dag" räknas inte.
  const dirty = useDirtyForm(sortDays(upcoming), ready ? sortDays(saved.filter((d) => d.date >= today)) : null)
  // En dag har en typ: har idag redan avvikande tider erbjuds inte snabbknappen
  // (den skulle ersätta tiderna).
  const todayIsSpecial = upcoming.some((d) => d.date === today)

  function change(next: SpecialDay[]) {
    setDays(sortDays(next))
    setNotice(null)
    setError(null)
    setFailed(false)
  }

  function discard() {
    setClashed(null)
    setDays(saved ?? [])
    setDraft(emptyDraft())
    setError(null)
    setFailed(false)
  }

  function add() {
    setError(null)
    if (!draft.date) return setError('Välj ett datum.')
    if (draft.date < today) return setError('Datumet har redan varit. Välj ett datum från idag och framåt.')
    if (draft.date > addDays(today, DAYS_AHEAD)) return setError('Datumet ligger för långt fram. Välj ett datum inom två år.')
    if (draft.dateTo && draft.dateTo < draft.date) {
      return setError('Till och med är före datumet. Välj en senare dag eller lämna fältet tomt.')
    }
    if (draft.dateTo > addDays(today, DAYS_AHEAD)) return setError('Till och med ligger för långt fram. Välj ett datum inom två år.')
    const dates = dateRange(draft.date, draft.dateTo)
    const taken = new Set(days.map((d) => d.date))
    const clash = dates.find((d) => taken.has(d))
    if (clash) {
      return setError(`${dayLabel(clash)} finns redan i listan. Ta bort den först om du vill ändra den.`)
    }
    if (days.length + dates.length > MAX_SPECIAL_DAYS) {
      return setError(`Högst ${MAX_SPECIAL_DAYS} avvikande dagar. Ta bort några eller välj en kortare period.`)
    }
    const note = draft.note.trim().replace(/\s+/g, ' ')
    if (note.length > NOTE_MAX) return setError(`Anteckningen får vara högst ${NOTE_MAX} tecken.`)
    const day: SpecialDay = { date: draft.date, kind: draft.kind }
    if (draft.kind === 'hours' || draft.kind === 'closed_hours') {
      const intervals = booking ? closedToStore(draft.intervals) : draft.intervals
      const problem = intervalsError(intervals, booking)
      if (problem) return setError(problem)
      day.intervals = [...intervals].sort((a, b) => a.opensAt.localeCompare(b.opensAt))
    }
    if (note) day.note = note
    change([...days, ...dates.map((date) => ({ ...day, date }))])
    setDraft(emptyDraft())
  }

  function closeOnlineToday() {
    change([...days.filter((d) => d.date !== today), { date: today, kind: 'no_online' }])
  }

  function setInterval_(index: number, patch: Partial<BusinessHoursInterval>) {
    setDraft((d) => ({
      ...d,
      intervals: d.intervals.map((iv, i) => (i === index ? { ...iv, ...patch } : iv)),
    }))
  }

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!locationId) return
    setError(null)
    setNotice(null)
    setFailed(false)
    setClashed(null)
    setBusy(true)
    try {
      // Hela listan ersätts på servern: börja från det senaste och lägg bara det du ändrat ovanpå.
      const latest = await fetchDays(locationId)
      const from = (list: SpecialDay[]) => list.filter((d) => d.date >= today)
      const merged = mergeDays(from(saved ?? []), upcoming, from(latest))
      if (merged.clash) {
        setSaved(latest)
        setDays(merged.days)
        setClashed(latest)
        live.forget()
        setError(`${dayLabel(merged.clash)} har ändrats på en annan plats. Spara igen för att behålla ditt, eller välj Använd.`)
        setFailed(true)
        return
      }
      const updated = await updateLocation(locationId, {
        specialDays: merged.days.length ? merged.days : null,
      })
      adopt(sortDays(updated.specialDays ?? []))
      live.forget()
      setNotice('Sparat. Bokningssidan visar det inom några minuter.')
    } catch (err) {
      setError(errorText(err, 'De avvikande dagarna sparades inte.', { owner_only: 'Bara restaurangens ägare kan ändra öppettiderna. Be ägaren göra det.', forbidden: 'Bara restaurangens ägare kan ändra öppettiderna. Be ägaren göra det.' }))
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section id="avvikande-dagar" className="admin-card table-card">
      <TitleInfo
        title="Avvikande öppettider"
        info="Stängda dagar, fullbokade tider, andra öppettider eller dagar utan onlinebokning. Gästerna ser det på bokningssidan. Fullbokade tider kan gäster inte boka online, men ni kan fortfarande lägga in bokningar själva. Bokningar som redan finns avbokas inte automatiskt. Fullbokat till 00:00 gäller resten av natten."
      />
      {(clashed !== null || (dirty && live.there !== null)) && (
        <ChangedNote
          onUse={() => {
            // Något ännu nyare kan ha kommit efter den stoppade sparningen.
            if (live.there !== null) live.takeThere()
            else if (clashed) adopt(clashed)
            setError(null)
            setFailed(false)
          }}
        />
      )}
      <div style={{ height: 16 }} />
      {!locationId ? (
        <p className="cell-muted">Välj en plats först.</p>
      ) : !ready ? (
        error ? (
          <ErrorNote text={error} />
        ) : (
          <SkelRows n={3} cols={3} />
        )
      ) : (
        <form onSubmit={save} className="notifications-form">
          {isOwner && bookings && !todayIsSpecial && (
            <button type="button" className="btn outline square" disabled={disabled} onClick={closeOnlineToday}>
              Stäng onlinebokning idag
            </button>
          )}
          {upcoming.length === 0 ? (
            <p className="cell-muted">Inga avvikande dagar.</p>
          ) : (
            <ul className="special-days">
              {groupDays(upcoming).map(({ first: d, dates }) => {
                const count = dates.reduce((sum, date) => sum + (counts[date] ?? 0), 0)
                const last = dates[dates.length - 1]
                const label = (date: string) => (date === today ? 'Idag' : dayLabel(date))
                const when = dates.length > 1 ? `${label(d.date)} - ${dayLabel(last)}` : label(d.date)
                const named = dates.length > 1 ? `${dayLabel(d.date)} - ${dayLabel(last)}` : dayLabel(d.date)
                return (
                  <li key={d.date}>
                    <div className="special-day-row">
                      <span>
                        <span className="cell-strong">{when}</span>
                        <span className="cell-muted">
                          {' '}
                          · {describe(d)}
                          {d.note ? ` · ”${d.note}”` : ''}
                        </span>
                      </span>
                      {isOwner && (
                        <button
                          type="button"
                          className="link-btn"
                          disabled={disabled}
                          aria-label={`Ta bort ${named}`}
                          onClick={() => change(days.filter((x) => !dates.includes(x.date)))}
                        >
                          Ta bort
                        </button>
                      )}
                    </div>
                    {dates.some((date) => countFailed.has(date)) && (
                      <p className={d.kind === 'closed_hours' ? 'field-hint' : 'form-error'}>
                        Bokningarna {dates.length > 1 ? 'de dagarna' : 'den dagen'} gick inte att räkna. Kolla under Bokningar innan du {d.kind === 'closed_hours' ? 'ändrar tiderna' : 'stänger'}.
                      </p>
                    )}
                    {count > 0 && (
                      <p className={d.kind === 'closed_hours' ? 'field-hint' : 'form-error'}>
                        {count} {count === 1 ? 'bokning finns' : 'bokningar finns'} {dates.length > 1 ? 'de dagarna' : 'den dagen'} -{' '}
                        {d.kind === 'closed'
                          ? 'de avbokas inte automatiskt. Avboka dem under Bokningar (gästen får ett meddelande).'
                          : d.kind === 'closed_hours'
                            ? `${bookedText(d.intervals)} gäller bara nya onlinebokningar.`
                            : 'kontrollera att de ryms inom de nya tiderna.'}
                      </p>
                    )}
                  </li>
                )
              })}
            </ul>
          )}

          {isOwner && (
            <fieldset className="special-day-add" disabled={disabled}>
              <legend className="form-section-label">Lägg till dag</legend>
              <div className="form-grid">
                <div className="form-field">
                  <label htmlFor="special-date">Datum</label>
                  <DateInput
                    id="special-date"
                    min={today}
                    max={addDays(today, DAYS_AHEAD)}
                    value={draft.date}
                    onChange={(e) => setDraft((d) => ({ ...d, date: e.target.value }))}
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="special-date-to">Till och med (valfritt)</label>
                  <DateInput
                    id="special-date-to"
                    min={draft.date || today}
                    max={addDays(today, DAYS_AHEAD)}
                    value={draft.dateTo}
                    onChange={(e) => setDraft((d) => ({ ...d, dateTo: e.target.value }))}
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="special-kind">Typ</label>
                  <Select
                    id="special-kind"
                    value={draft.kind}
                    onChange={(e) => setDraft((d) => ({ ...d, kind: e.target.value as SpecialDayKind }))}
                  >
                    {(Object.keys(KIND_OPTION) as SpecialDayKind[]).filter((k) => bookings || k !== 'no_online').map((k) => (
                      <option key={k} value={k}>
                        {KIND_OPTION[k]}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
              {(draft.kind === 'hours' || draft.kind === 'closed_hours') && (
                <div className="special-intervals">
                  {draft.intervals.map((iv, i) => (
                    <div key={i} className={booking ? 'special-interval closed-period' : 'special-interval'}>
                      {booking ? (
                        <>
                          <div className="form-field">
                            <label htmlFor={`special-from-${i}`}>Fullbokat från</label>
                            <TimeInput
                              id={`special-from-${i}`}
                              aria-label={`Fullbokat från (tid ${i + 1})`}
                              value={iv.opensAt}
                              onChange={(e) => setInterval_(i, { opensAt: e.target.value })}
                            />
                          </div>
                          <div className="form-field">
                            <label htmlFor={`special-to-${i}`}>Fullbokat till</label>
                            <TimeInput
                              id={`special-to-${i}`}
                              aria-label={`Fullbokat till (tid ${i + 1})`}
                              value={iv.closesAt}
                              onChange={(e) => setInterval_(i, { closesAt: e.target.value })}
                            />
                          </div>
                        </>
                      ) : (
                        <>
                          <TimeInput
                            aria-label={`Öppnar (tid ${i + 1})`}
                            value={iv.opensAt}
                            onChange={(e) => setInterval_(i, { opensAt: e.target.value })}
                          />
                          <span>-</span>
                          <TimeInput
                            aria-label={`Stänger (tid ${i + 1})`}
                            value={iv.closesAt}
                            onChange={(e) => setInterval_(i, { closesAt: e.target.value })}
                          />
                        </>
                      )}
                      {draft.intervals.length > 1 && (
                        <button
                          type="button"
                          className="link-btn"
                          onClick={() =>
                            setDraft((d) => ({ ...d, intervals: d.intervals.filter((_, j) => j !== i) }))
                          }
                        >
                          Ta bort tid
                        </button>
                      )}
                    </div>
                  ))}
                  {draft.intervals.length < 3 && (
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() =>
                        setDraft((d) => ({
                          ...d,
                          intervals: [...d.intervals, { opensAt: '11:00', closesAt: '14:00' }],
                        }))
                      }
                    >
                      <Icon name="plus" size={16} />
                      Lägg till tid
                    </button>
                  )}
                </div>
              )}
              <div className="form-field">
                <label htmlFor="special-note">Anteckning till gästerna (valfritt)</label>
                <input
                  id="special-note"
                  maxLength={NOTE_MAX}
                  placeholder="t.ex. Julafton"
                  value={draft.note}
                  onChange={(e) => setDraft((d) => ({ ...d, note: e.target.value }))}
                />
              </div>
              <button type="button" className="btn outline square" onClick={add}>
                Lägg till
              </button>
            </fieldset>
          )}

          {error && (
            <ErrorNote text={error} />
          )}
          {isOwner && (
            <SaveBar branch="dagar"
              dirty={dirty}
              busy={busy}
              label="Spara dagar"
              notice={notice}
              failed={failed}
              disabled={disabled}
              onDiscard={discard}
            />
          )}
          {!isOwner && <p className="cell-muted">Bara ägaren kan ändra.</p>}
        </form>
      )}
    </section>
  )
}
