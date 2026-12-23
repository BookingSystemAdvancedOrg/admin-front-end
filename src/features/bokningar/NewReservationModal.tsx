import { useState } from 'react'
import type { FormEvent } from 'react'
import { SlotTablePicker } from './SlotTablePicker'
import { ChannelPicker } from './ChannelPicker'
import type { StaffChannel } from './ChannelPicker'
import type { SlotValue } from './SlotTablePicker'
import { lastBookableDate, partySizeOk } from './bookingsApi'
import type { Reservation } from './bookingsApi'
import { PartySizeField, StaffBookingError, StaffGuestFields, useStaffBookingForm } from './StaffBookingFields'
import { useModalFocus } from '../../shared/useModalFocus'
import ModalOverlay from '../../shared/ModalOverlay'
import { useUnsavedGuard } from '../../shared/unsaved'

/** Ett datum inom bokningsbara dagar (idag till och med idag + 21). */
function clampDate(date: string, today: string): string {
  const last = lastBookableDate(today)
  if (date < today) return today
  if (date > last) return last
  return date
}

/**
 * Telefonbokning eller drop-in, bokad av personalen. En telefonbokning
 * följer gästernas tider; en drop-in bokas nu, när som helst det finns ett
 * ledigt bord, och räknas som anländ direkt - gästen står ju redan där.
 *
 * En telefonbokning kräver gästens nummer och skickas med guarantee 'sms':
 * kräver bordet kortgaranti väntar bokningen på kort och Booqy skickar
 * kortlänken. Går sms:et inte kan personalen trycka Boka utan kort.
 */
export function NewReservationModal({
  locationId,
  initialDate,
  today,
  timezone,
  onCreated,
  onCancel,
  inline = false,
  initialSource = 'phone',
}: {
  /** Förvalt sätt (knappen Drop-in går rakt till drop-in). */
  initialSource?: StaffChannel
  /** Som kort på sidan Ny bokning (platsen saknar bordskarta), inte som ruta. */
  inline?: boolean
  locationId: string
  initialDate: string
  /** Dagens datum i platsens tidszon. */
  today: string
  /** Platsens tidszon: en drop-in följer dagens datum i den, även över midnatt. */
  timezone?: string | null
  onCreated: (r: Reservation) => void
  onCancel: () => void
}) {
  const dialogRef = useModalFocus()
  const [source, setSource] = useState<StaffChannel>(initialSource)
  const [partySize, setPartySize] = useState('2')
  const [slot, setSlot] = useState<SlotValue>({
    date: initialSource === 'walk_in' ? today : clampDate(initialDate, today),
    startTime: '',
    tableIds: [],
  })
  const [refreshKey, setRefreshKey] = useState(0)
  const form = useStaffBookingForm(source, 'nb')
  const { busy, noCard, name, phone, email, notes, clearAttempt } = form

  const size = Number(partySize)
  const sizeOk = partySizeOk(partySize)
  const valid = sizeOk && form.guestOk && slot.startTime && slot.tableIds.length > 0
  // Ifyllt men inte bokat: adminen frågar innan man lämnar sidan. Boka kräver ett giltigt formulär.
  useUnsavedGuard(Boolean(name.trim() || phone.trim() || email.trim() || notes.trim() || slot.startTime))

  function chooseSource(value: StaffChannel) {
    if (value === source) return
    setSource(value)
    form.setNotify(value === 'phone')
    clearAttempt()
    // Tiderna skiljer sig (drop-in: bara nu) - välj om.
    setSlot((s) => ({ date: value === 'walk_in' ? today : s.date, startTime: '', tableIds: [] }))
  }

  async function book(waive = false) {
    if (!valid || busy) return
    await form.book(
      { date: slot.date, startTime: slot.startTime, tableIds: slot.tableIds, partySize: size },
      {
        waive,
        locationId,
        onCreated,
        // Tiden eller bordet gick inte längre: hämta om listan och välj om.
        onStale: () => {
          setSlot((s) => ({ ...s, startTime: '', tableIds: [] }))
          setRefreshKey((n) => n + 1)
        },
      },
    )
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    void book()
  }

  const formBody = (
        <form onSubmit={submit} className="booking-form">
          <ChannelPicker value={source} onChange={chooseSource} />

          <PartySizeField
            id="nb-size"
            value={partySize}
            onChange={(v) => {
              setPartySize(v)
              clearAttempt()
            }}
          />

          <SlotTablePicker
            locationId={locationId}
            date={slot.date}
            startTime={slot.startTime}
            tableIds={slot.tableIds}
            partySize={sizeOk ? size : 0}
            today={today}
            timezone={timezone}
            walkIn={source === 'walk_in'}
            refreshKey={refreshKey}
            onChange={(next) => {
              setSlot(next)
              clearAttempt()
            }}
          />

          <StaffGuestFields form={form} />
          <StaffBookingError form={form} valid={Boolean(valid)} retry={(waive) => void book(waive)} />
          <div className={`modal-actions${inline ? '' : ' modal-actions--pinned'}${noCard ? ' has-no-card' : ''}`}>
            <button type="button" className="btn outline square" onClick={onCancel}>
              Avbryt
            </button>
            {noCard && (
              <button type="button" className="btn outline square no-card-btn" disabled={!valid || busy} onClick={() => void book(true)}>
                Boka utan kort
              </button>
            )}
            <button type="submit" className="btn primary square" disabled={!valid || busy}>
              {busy ? 'Bokar…' : 'Boka'}
            </button>
          </div>
        </form>
  )
  if (inline) {
    return (
      <section className="admin-card new-booking-inline" aria-label="Ny bokning">
        {formBody}
      </section>
    )
  }
  return (
    <ModalOverlay onPointerDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div ref={dialogRef} className="modal booking-modal" role="dialog" aria-modal="true" aria-label="Ny bokning">
        <h2>Ny bokning</h2>
        {formBody}
      </div>
    </ModalOverlay>
  )
}
