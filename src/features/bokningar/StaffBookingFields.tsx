import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { InfoTooltip } from '../../shared/InfoTooltip'
import { ErrorNote } from '../../shared/ErrorNote'
import {
  EMAIL_INVALID,
  EMAIL_MAX,
  NAME_MAX,
  NOTES_MAX,
  PARTY_INVALID,
  createErrorMessage,
  createManualReservation,
  isSmsLimitText,
  isStaleSlotError,
  noCardOffer,
  partySizeOk,
  phoneFieldError,
  staffPhone,
  validEmail,
} from './bookingsApi'
import { ApiError } from '../../shared/api'
import type { ManualReservationInput, Reservation } from './bookingsApi'
import type { StaffChannel } from './ChannelPicker'

/**
 * Telefonfältet när personalen bokar (Bokningar och bordskartan): Telefon
 * kräver numret (kortlänken går dit), Drop-in gör det inte. `error` är
 * fältets egen regel eller serverns svar (phoneFieldError). `label` skrivs i
 * varje formulär som fast text (Telefon eller Telefon (valfritt)), så att
 * hjälpens korpus (scripts/help-corpus.mjs) hittar fältet på båda sidorna.
 */
export function StaffPhoneField({
  id,
  label,
  value,
  error,
  onChange,
  onBlur,
}: {
  id: string
  label: ReactNode
  value: string
  error: string | null
  onChange: (value: string) => void
  onBlur: () => void
}) {
  // Taket för sms gäller inte numret: fältet markeras inte som fel.
  const invalid = Boolean(error) && !isSmsLimitText(error)
  return (
    <div className="form-field">
      {label}
      <input
        id={id}
        type="tel"
        inputMode="tel"
        // Inte "tel": webbläsaren skulle föreslå personalens eget nummer.
        autoComplete="off"
        placeholder="070-123 45 67"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        aria-invalid={invalid || undefined}
        aria-describedby={error ? `${id}-error` : undefined}
      />
      {error && (
        <p id={`${id}-error`} className="field-hint error">
          {error}
        </p>
      )}
    </div>
  )
}

/** Skicka bekräftelse till gästen. En telefonbokning med kortlänk får alltid sin. */
export function NotifyGuestCheck({
  channel,
  checked,
  onChange,
}: {
  channel: StaffChannel
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <div className="check-row-info">
      <label className="check-row">
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        Skicka bekräftelse till gästen
      </label>
      {channel === 'phone' && (
        <InfoTooltip label="Bekräftelse">
          En bokning med kortlänk får alltid sin bekräftelse när kortet är sparat.
        </InfoTooltip>
      )}
    </div>
  )
}

/** Antal personer (1 till MAX_PARTY). Fel värde markeras och förklaras vid fältet. */
export function PartySizeField({
  id,
  value,
  onChange,
}: {
  id: string
  value: string
  onChange: (value: string) => void
}) {
  const ok = partySizeOk(value)
  return (
    <div className="form-field">
      <label htmlFor={id}>Antal personer</label>
      <input
        id={id}
        inputMode="numeric"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={!ok || undefined}
        aria-describedby={ok ? undefined : `${id}-error`}
      />
      {!ok && (
        <p id={`${id}-error`} className="field-hint error">
          {PARTY_INVALID}
        </p>
      )}
    </div>
  )
}

/** Det personalen bokar: tid, bord och sällskap. Gästens uppgifter läggs till av formuläret. */
type BookingSlot = Pick<ManualReservationInput, 'date' | 'startTime' | 'tableIds' | 'partySize'>

/**
 * Gästformuläret när personalen bokar (Ny bokning som ruta och bordskartan):
 * fälten, valideringen och själva bokningen, så att de två skärmarna inte
 * glider isär. `idPrefix` ger fälten deras id (nb eller fb).
 */
export function useStaffBookingForm(channel: StaffChannel, idPrefix: string) {
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [phoneTouched, setPhoneTouched] = useState(false)
  // Serverns svar om numret (visas vid fältet) och om Boka utan kort erbjuds.
  const [phoneError, setPhoneError] = useState<string | null>(null)
  const [noCard, setNoCard] = useState(false)
  // Senaste försöket var Boka utan kort: Försök igen gör samma sak igen.
  const [lastWaive, setLastWaive] = useState(false)
  const [email, setEmail] = useState('')
  const [notes, setNotes] = useState('')
  const [notify, setNotify] = useState(channel === 'phone')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Samma bokning igen efter ett tappat svar bär samma requestId: servern bokar aldrig två gånger.
  const attempt = useRef<{ body: string; id: string } | null>(null)

  const staff = staffPhone(channel, phone, phoneTouched)
  const emailOk = !email.trim() || validEmail(email)
  const canNotify = Boolean(phone.trim() || email.trim())
  const guestOk = Boolean(name.trim()) && staff.ok && emailOk

  /** Svaret på förra försöket gäller inte längre (annan tid, bord, storlek eller kanal). */
  function clearAttempt() {
    setError(null)
    setPhoneError(null)
    setNoCard(false)
    setLastWaive(false)
  }

  function editPhone(value: string) {
    setPhone(value)
    setPhoneError(null)
    setNoCard(false)
    setLastWaive(false)
  }

  /** Tomt formulär efter en sparad bokning. */
  function reset() {
    setName('')
    setPhone('')
    setPhoneTouched(false)
    setNoCard(false)
    setLastWaive(false)
    setEmail('')
    setNotes('')
    attempt.current = null
  }

  /**
   * Bokar. Servern prövar tid och bord igen: ett stängt bord (409) ger `onStale`,
   * ett fel på numret hamnar vid fältet, allt annat i felrutan.
   */
  async function book(
    slot: BookingSlot,
    opts: { waive?: boolean; onCreated: (r: Reservation) => void; onStale: () => void; locationId: string },
  ) {
    const waive = opts.waive ?? false
    setBusy(true)
    setError(null)
    setPhoneError(null)
    setLastWaive(waive)
    try {
      const input: ManualReservationInput = {
        ...slot,
        name: name.trim(),
        ...(staff.phone ? { phone: staff.phone } : {}),
        ...(email.trim() ? { email: email.trim() } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
        source: channel,
        notifyGuest: canNotify && notify,
        ...(channel === 'phone' ? { guarantee: waive ? ('waived' as const) : ('sms' as const) } : {}),
      }
      const body = JSON.stringify([opts.locationId, input])
      if (attempt.current?.body !== body) attempt.current = { body, id: crypto.randomUUID().replace(/-/g, '') }
      const created = await createManualReservation(opts.locationId, { ...input, requestId: attempt.current.id })
      attempt.current = null
      opts.onCreated(created)
    } catch (err) {
      // Ett klart nej: nästa försök är en ny begäran. Tappat svar eller 5xx behåller id:t,
      // och likaså ett nej som inte handlar om bokningen (utloggad, för lång tid, för många anrop).
      if (err instanceof ApiError && err.status >= 400 && err.status < 500 && ![401, 408, 429].includes(err.status)) attempt.current = null
      const atPhone = phoneFieldError(err)
      // Gick Boka utan kort inte står valet kvar (Försök igen bokar också utan kort).
      setNoCard(channel === 'phone' && (waive || noCardOffer(err)))
      if (atPhone) {
        setPhoneError(atPhone)
        document.getElementById(`${idPrefix}-phone`)?.focus()
      } else {
        setError(createErrorMessage(err))
        // Felrutan står sist i formuläret: visa den (i telefonen ligger den annars under knapparna).
        requestAnimationFrame(() => document.getElementById(`${idPrefix}-error`)?.scrollIntoView?.({ block: 'center', behavior: 'smooth' }))
      }
      if (isStaleSlotError(err)) opts.onStale()
    } finally {
      setBusy(false)
    }
  }

  return {
    channel, idPrefix,
    name, setName, phone, setPhoneTouched, email, setEmail, notes, setNotes, notify, setNotify,
    busy, error, noCard, lastWaive, phoneError, staff, emailOk, canNotify, guestOk,
    clearAttempt, editPhone, reset, book,
  }
}

export type StaffBookingForm = ReturnType<typeof useStaffBookingForm>

/** Namn, telefon, e-post, anteckning och bekräftelse. Felrutan och knapparna står i formuläret efter. */
export function StaffGuestFields({ form }: { form: StaffBookingForm }) {
  const { channel, idPrefix } = form
  return (
    <>
      <div className="form-field">
        <label htmlFor={`${idPrefix}-name`}>Namn</label>
        <input id={`${idPrefix}-name`} maxLength={NAME_MAX} value={form.name} onChange={(e) => form.setName(e.target.value)} autoComplete="off" />
      </div>
      <div className="form-grid">
        <StaffPhoneField
          id={`${idPrefix}-phone`}
          label={channel === 'phone' ? <label htmlFor={`${idPrefix}-phone`}>Telefon</label> : <label htmlFor={`${idPrefix}-phone`}>Telefon (valfritt)</label>}
          value={form.phone}
          error={form.phoneError ?? form.staff.error}
          onChange={form.editPhone}
          onBlur={() => form.setPhoneTouched(true)}
        />
        <div className="form-field">
          <label htmlFor={`${idPrefix}-email`}>E-post (valfritt)</label>
          <input
            id={`${idPrefix}-email`}
            type="email"
            maxLength={EMAIL_MAX}
            value={form.email}
            onChange={(e) => form.setEmail(e.target.value)}
            aria-invalid={!form.emailOk || undefined}
            aria-describedby={form.emailOk ? undefined : `${idPrefix}-email-error`}
          />
          {!form.emailOk && (
            <p id={`${idPrefix}-email-error`} className="field-hint error">
              {EMAIL_INVALID}
            </p>
          )}
        </div>
      </div>
      <div className="form-field">
        <label htmlFor={`${idPrefix}-notes`}>Anteckning (valfritt)</label>
        <textarea id={`${idPrefix}-notes`} rows={2} maxLength={NOTES_MAX} value={form.notes} onChange={(e) => form.setNotes(e.target.value)} />
      </div>
      {form.canNotify && <NotifyGuestCheck channel={channel} checked={form.notify} onChange={form.setNotify} />}
    </>
  )
}

/** Felrutan under formuläret, med Försök igen när allt annat är ifyllt. */
export function StaffBookingError({ form, valid, retry }: { form: StaffBookingForm; valid: boolean; retry: (waive: boolean) => void }) {
  if (!form.error) return null
  return <ErrorNote id={`${form.idPrefix}-error`} text={form.error} onRetry={valid ? () => retry(form.lastWaive) : undefined} />
}
