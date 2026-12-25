import { ChangedNote } from '../../shared/ChangedNote'
import { useSupport } from '../../shared/support'
import { canComeBack, stillSeated } from '../bestallningar/table-order/tableState'
import { moveGuestTables, setGuestLeft, tabErrorText } from '../bestallningar/table-order/tableOrderApi'
import { serverChanges } from '../../shared/merge'
import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { SlotTablePicker } from './SlotTablePicker'
import type { SlotValue } from './SlotTablePicker'
import {
  CARD_LINK_MAX,
  EMAIL_INVALID,
  EMAIL_MAX,
  EMAIL_REQUIRED_ONLINE,
  PARTY_INVALID,
  PHONE_REQUIRED_ONLINE,
  partySizeOk,
  NAME_MAX,
  NOTES_MAX,
  OVERRIDABLE,
  SOURCE_LABEL,
  statusClass,
  statusLabel,
  STATUS_LABEL,
  availableActions,
  supportPartyLocked,
  canSendCardLink,
  cardDeadline,
  cardLinkExpired,
  cardLinkSkippedText,
  cardLinkStatus,
  changeStatus,
  clockLabel,
  dayLabel,
  errorMessage,
  feeWaiting,
  formatKr,
  guestChange,
  guestChangeText,
  isStaleSlotError,
  loadGuaranteePolicy,
  normalizePhone,
  getReservation,
  listReservations,
  addDays,
  endMinuteOf,
  minuteOfDay,
  readEnd,
  storedEnd,
  timeSpan,
  ACTIVE_STATUSES,
  paymentAction,
  resendGuaranteeLink,
  sendCardLink,
  timestampLabel,
  updateReservation,
  validEmail,
  paymentFailureLabel,
} from './bookingsApi'
import type { HistoryEntry, PartyChange, Reservation, ReservationEdit } from './bookingsApi'
import { formatPhoneNational, PHONE_INVALID } from '../../shared/phone'
import { useFormCheck } from '../../shared/useFormCheck'
import type { GuaranteePolicy } from '../installningar/locationApi'
import { useBookingLabels } from '../../shared/bookingTables'
import { TableLinks } from '../../shared/TableLinks'
import { PhoneInput } from '../../shared/PhoneInput'
import { ApiError, isApiConfigured } from '../../shared/api'
import { minutesLabel } from '../installningar/bookingTime'
import { useModalFocus } from '../../shared/useModalFocus'
import ModalOverlay from '../../shared/ModalOverlay'
import { useSheetDrag, useSheetExit } from '../../shared/motion/sheet'
import { ErrorNote } from '../../shared/ErrorNote'
import { paidWithLabel, refundFailedText } from '../../shared/paidWith'
import { Select } from '../../shared/Select'
import { RefundDialog } from '../../shared/RefundDialog'
import { BackButton } from '../../shared/BackButton'
import { requestLeave, useUnsavedGuard } from '../../shared/unsaved'
import { Icon } from '../../shared/Icon'

type Panel = null | 'no_show' | 'cancel' | 'remove' | 'edit' | 'extend' | 'party'

/** Felrutans början när kortlänken inte gick att skicka igen (bokningen är orörd). */
const RESEND_FAILED = 'Länken skickades inte igen.'
/** Samma för kortlänken till en bokning som växt förbi kortgränsen. */
const CARD_LINK_FAILED = 'Kortlänken skickades inte.'

const HISTORY_ACTION: Record<string, string> = {
  created: 'Bokad',
  edited: 'Ändrad',
  status: 'Status ändrad',
  left: 'Har gått',
  returned: 'Tillbaka vid bordet',
  cancelled: 'Avbokad av gästen',
  guarantee_confirmed: 'Kort sparat',
  expired: 'Kortet lades aldrig in - bordet släpptes',
  fee: 'Avgift',
  refund: 'Återbetalning',
  refund_failed: 'Återbetalningen kom inte fram',
  extended: 'Sluttid ändrad',
  shortened: 'Sluttid ändrad',
  link_resent: 'Kortlänk skickad igen',
  link_failed: 'Sms med kortlänk gick inte iväg, bordet släpptes',
  guarantee_waived: 'Kortgaranti hoppades över',
  guest_changed: 'Ändrad av gästen',
  card_link_sent: 'Kortlänk skickad',
}

function who(by: string | undefined): string {
  if (!by) return ''
  if (by === 'guest') return 'gästen'
  if (by === 'stripe') return 'Stripe'
  if (by === 'system' || by === 'scheduler') return 'systemet'
  return 'personal'
}

/** Ändrade fält i historiken, på svenska. Interna fält (tider i UTC, ttl,
 * planversion m.m.) följer med en ändring men visas inte. */
const FIELD_LABEL: Record<string, string> = {
  date: 'tid',
  startTime: 'tid',
  endTime: 'tid',
  tableIds: 'bord',
  partySize: 'antal',
  customerName: 'namn',
  customerEmail: 'e-post',
  customerPhone: 'telefon',
  notes: 'meddelande',
}

function editedFieldsText(fields: unknown[]): string {
  const labels = fields.map((f) => (typeof f === 'string' ? FIELD_LABEL[f] : undefined)).filter(Boolean)
  return [...new Set(labels)].join(', ')
}

function historyText(h: HistoryEntry): string {
  const base = HISTORY_ACTION[h.action ?? ''] ?? h.action ?? ''
  const status = typeof h.status === 'string' ? STATUS_LABEL[h.status as keyof typeof STATUS_LABEL] : ''
  const amount = typeof h.amount === 'number' ? formatKr(h.amount) : ''
  const parts = [base]
  if (h.action === 'status' && status) parts[0] = status
  if (h.action === 'fee' && status) parts.push(`${status.toLowerCase()} ${amount}`.trim())
  if ((h.action === 'refund' || h.action === 'refund_failed') && amount) parts.push(amount)
  if (h.action === 'extended' || h.action === 'shortened') {
    parts.push([h.previous, h.endTime].map((t) => readEnd(String(t ?? ''))).join(' till '))
    if (h.override) parts.push('utanför regeln')
  }
  if (h.action === 'edited' && Array.isArray(h.fields)) parts.push(editedFieldsText(h.fields))
  if (h.action === 'created' && h.cardSkipped) parts.push('utan kort (för nära starttiden)')
  if (h.action === 'guest_changed') parts.push(guestChangeText(h, dayLabel))
  if (h.action === 'card_link_sent' && typeof h.sends === 'number' && h.sends > 1) parts.push(`${h.sends} sms`)
  // Stripes orsak till en återbetalning som inte kom fram är en kod, ingens ord.
  if (typeof h.reason === 'string' && h.reason && h.action !== 'refund_failed') parts.push(`"${h.reason}"`)
  return parts.filter(Boolean).join(' · ')
}

/** En bokning: uppgifter, historik och det personalen kan göra med den. */
export function ReservationModal({
  reservation,
  isOwner,
  today,
  order,
  leaveVia = 'bookings',
  gone = false,
  onChanged,
  onClose,
}: {
  reservation: Reservation
  isOwner: boolean
  /** Dagens datum i platsens tidszon. */
  today: string
  /** Gästen har kommit: vägen till just den här bokningens bordsbeställning. */
  order?: { label: string; go: () => void }
  /** Vägen för Har gått: via bordsbeställningen, via bokningen, eller ingen (saknar Beställningar). */
  leaveVia?: 'orders' | 'bookings' | null
  /** Bokningen finns inte längre på servern: rutan står kvar så att inget skrivet försvinner. */
  gone?: boolean
  onChanged: (r: Reservation) => void
  onClose: () => void
}) {
  const r = reservation
  // Booqy-support: inget om kort, avgift eller återbetalning.
  const support = useSupport() !== null
  const actions = availableActions(r, isOwner, support)
  const { labelsFor } = useBookingLabels(r.locationId, [r])
  const [panel, setPanel] = useState<Panel>(null)
  const [busy, setBusy] = useState(false)
  // Vilken åtgärd som körs: bara den knappen visar förloppstext.
  const [running, setRunning] = useState<'resend' | 'charge' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [chargeFee, setChargeFee] = useState(true)
  const [notifyGuest, setNotifyGuest] = useState(true)
  const [reason, setReason] = useState('')
  const [refunding, setRefunding] = useState(false)
  // Säg till gästen: resultatet av en ändrad sällskapsstorlek (servern är facit).
  const [partyResult, setPartyResult] = useState<PartyChange | null>(null)
  // En ny tid på en bokning som väntar på kort skickar en ny kortlänk: att den gick iväg.
  const [notice, setNotice] = useState<string | null>(null)

  const noShowFee = !support && r.cardOnFile ? (r.guarantee?.noShowFee ?? 0) : 0
  const canNotify = Boolean(r.customerEmail || r.customerPhone)
  // En bokning som väntar på kort har aldrig bekräftats: gästen får inget om avbokningen.
  const cancelNotify = canNotify && r.status !== 'pending'
  const link = r.guaranteeLink
  // Kortlänken syns bara när den faktiskt gick iväg: inte efter ett sms som
  // inte gick (bokningen släpptes) och inte på en bokning som inte väntar längre.
  const linkSent = Boolean(
    link?.textedAt &&
      (r.status === 'pending' || r.status === 'reserved') &&
      !r.history?.some((h) => h.action === 'link_failed'),
  )
  // Försök igen efter ett fel när länken skulle skickas igen skickar igen.
  const [retryResend, setRetryResend] = useState(false)

  function open(next: Panel) {
    setPanel(next)
    setError(null)
    setNotice(null)
    setReason('')
  }

  async function run(action: () => Promise<Reservation>, failed?: string, label: 'resend' | 'charge' | null = null) {
    setBusy(true)
    setRunning(label)
    setError(null)
    setNotice(null)
    setRetryResend(false)
    try {
      const updated = await action()
      onChanged(updated)
      setPanel(null)
    } catch (err) {
      setError(errorMessage(err, failed))
      setRetryResend(failed === RESEND_FAILED)
      // 409 när länken skulle skickas igen (inte längre väntande, taket, tiden
      // eller någon annan hann före): texten lovar att det senaste syns.
      if (failed === RESEND_FAILED && err instanceof ApiError && err.status === 409) {
        await getReservation(r.locationId, r.reservationId).then(onChanged, () => {})
      }
    } finally {
      setBusy(false)
      setRunning(null)
    }
  }

  const resend = () => run(() => resendGuaranteeLink(r.locationId, r.reservationId), RESEND_FAILED, 'resend')
  const chargeAgain = () => run(async () => {
    const updated = await paymentAction(r.locationId, r.reservationId, 'charge')
    if (feeWaiting(updated)) setNotice('Stripe har inte svarat än. Booqy fortsätter att försöka.')
    return updated
  }, undefined, 'charge')
  const chargeButton = (variant: 'primary' | 'outline') => (
    <button type="button" className={`btn ${variant} square`} disabled={busy} onClick={() => void chargeAgain()}>
      {running === 'charge' ? 'Debiterar…' : feeWaiting(r) ? 'Dra avgiften nu' : 'Debitera avgiften igen'}
    </button>
  )

  // Ny kortlänk: servern svarar 200 även när inget sms gick iväg (cardLinkSkipped säger varför).
  const [sending, setSending] = useState(false)
  async function sendLink() {
    setBusy(true)
    setSending(true)
    setError(null)
    setNotice(null)
    setRetryResend(false)
    try {
      const updated = await sendCardLink(r.locationId, r.reservationId, r)
      onChanged(updated)
      if (!updated.cardLinkSent) setError(cardLinkSkippedText(updated.cardLinkSkipped))
    } catch (err) {
      setError(errorMessage(err, CARD_LINK_FAILED))
      if (err instanceof ApiError && err.status === 409) {
        await getReservation(r.locationId, r.reservationId).then(onChanged, () => {})
      }
    } finally {
      setBusy(false)
      setSending(false)
    }
  }
  const cardLink = r.cardLink
  const changedByGuest = guestChange(r)

  const status = (s: 'arrived' | 'left' | 'reserved' | 'no_show' | 'cancelled', opts = {}) =>
    run(() => changeStatus(r.locationId, r.reservationId, s, opts))

  // Med bordsbeställning går det via Beställningar, som vet om en nota är öppen.
  async function leave() {
    if (leaveVia !== 'orders') return void status('left')
    setBusy(true)
    setError(null)
    try {
      await setGuestLeft(r.locationId, r.reservationId, true)
      onChanged(await getReservation(r.locationId, r.reservationId))
    } catch (err) {
      setError(tabErrorText(err).text)
    } finally {
      setBusy(false)
    }
  }

  // En drop-in är anländ från start: ta bort = ångra anlänt och sedan avboka.
  const dropIn = r.source === 'walk_in'
  const removable = dropIn && ((r.status === 'arrived' && !r.leftAt) || (r.status === 'reserved' && panel === 'remove'))
  const remove = () =>
    run(async () => {
      if (r.status === 'arrived') onChanged(await changeStatus(r.locationId, r.reservationId, 'reserved'))
      return changeStatus(r.locationId, r.reservationId, 'cancelled', { notifyGuest: false })
    }, 'Drop-in togs inte bort.')

  // Stäng, Escape, ett tryck utanför och handtaget stänger med en rörelse.
  const exit = useSheetExit(onClose)
  // Med något ändrat men inte sparat frågar adminen först; arket går då tillbaka upp.
  const leaveSheet = exit.close
  const panelEl = exit.panel
  const close = useCallback(() => {
    let left = false
    requestLeave(() => {
      left = true
      leaveSheet()
    })
    if (!left && panelEl.current) panelEl.current.style.translate = ''
  }, [leaveSheet, panelEl])
  const focusRef = useModalFocus()
  const panelRef = useCallback((el: HTMLDivElement | null) => {
    exit.panel.current = el
    return focusRef(el)
  }, [exit.panel, focusRef])
  const sheetDrag = useSheetDrag(close)
  // Escape: från bokningen stängs lådan; i en ruta (avboka, no-show ...) går
  // den tillbaka till bokningen. Inte i Ändra (där kan det finnas inskrivet)
  // och inte när återbetalningen är öppen (den stänger sig själv).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || refunding || panel === 'edit') return
      e.preventDefault()
      if (panel === null) close()
      else open(null)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  })
  const p = r.payment
  const failedRefund = refundFailedText(r.refundFailed, formatKr)
  // Debitera igen is the next step only when nothing else is (not on a guest who may still come).
  const primaryRetry = !actions.arrive && !actions.resend
  const canLeave = Boolean(actions.leave && leaveVia && order?.label !== 'Lägg till' && stillSeated(r))
  const leaveIsMain = !(order && r.status === 'arrived') && !actions.resend && !actions.arrive && !(!support && actions.retryCharge)
  const hasMore = Boolean(
    (!support && !r.cardNeeded && canSendCardLink(r)) || (actions.comeBack && canComeBack(r)) || actions.undoArrive || actions.noShow
      || (!support && actions.retryCharge && !primaryRetry) || (!support && actions.refund) || actions.cancel || removable,
  )

  return (
    <ModalOverlay
      className={exit.closing ? 'modal-overlay--drawer is-closing' : 'modal-overlay--drawer'}
      onPointerDown={(e) => e.target === e.currentTarget && close()}
    >
      {/* En bokning som går att flytta har bordskartan under Ändra: samma bredd från början.
          Datorn: en låda från höger, listan syns bredvid. Telefonen: ett ark som går att dra ned. */}
      <div
        ref={panelRef}
        tabIndex={-1}
        className={`modal booking-modal${actions.edit && canMoveTables(r) ? ' has-map' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label="Bokning"
      >
        <span className="sheet-handle" aria-hidden="true" {...sheetDrag} />
        <div className="booking-modal-head">
          <div>
            <h2>{r.customerName || 'Gäst'}</h2>
            <span className={`status-badge ${statusClass(r)}`}>{statusLabel(r)}</span>
          </div>
          <button type="button" className="booking-close" aria-label="Stäng" onClick={close}>
            <Icon name="close" size={20} />
          </button>
        </div>
        <div className="booking-when">
          <p className="cell-muted">{dayLabel(r.date)}</p>
          <p className="booking-summary">
            {timeSpan(r)} · {r.partySize} pers · <TableLinks ids={r.tableIds} labels={labelsFor(r)} date={r.date} />
          </p>
        </div>

        {gone && (
          <p className="form-error" role="alert">
            Bokningen finns inte längre.
          </p>
        )}

        {panel === 'edit' ? (
          <EditForm
            reservation={r}
            today={today}
            gone={gone}
            takesOrders={leaveVia !== 'bookings'}
            onSaved={(u, warning) => {
              onChanged(u)
              if (warning) setError(warning)
              if (u.partyChange) {
                setPartyResult(u.partyChange)
                setPanel('party')
              } else {
                setPanel(null)
                // Ny dag eller tid: servern stängde den gamla kortlänken och försökte skicka en ny.
                if (u.cardLinkSent === true) setNotice('Ny kortlänk skickad')
                else if (u.cardLinkSent === false) setError(cardLinkSkippedText(u.cardLinkSkipped))
              }
            }}
            onCancel={() => setPanel(null)}
          />
        ) : panel === 'party' && partyResult ? (
          <PartyResult
            result={partyResult}
            onDone={() => {
              setPanel(null)
              setPartyResult(null)
            }}
          />
        ) : (
          <>
            {r.notes && <p className="booking-notes">{r.notes}</p>}
            {panel === null && !gone && (
              <div className="booking-actions">
                {/* Besökets nästa steg först (en färgad knapp), sedan det vanliga, resten under Fler val. */}
                {order && r.status === 'arrived' && (
                  <button type="button" className="btn primary square bk-modal-order" disabled={busy} onClick={order.go}>
                    <Icon name="receipt" size={18} /> {order.label}
                  </button>
                )}
                {actions.resend && (
                  <button
                    type="button"
                    className="btn primary square"
                    disabled={busy}
                    onClick={() => void resend()}
                  >
                    {running === 'resend' ? 'Skickar…' : 'Skicka länken igen'}
                  </button>
                )}
                {actions.arrive && (
                  <button type="button" className="btn primary square" disabled={busy} onClick={() => status('arrived')}>
                    {r.status === 'no_show' ? 'Gästen kom ändå' : 'Anlänt'}
                  </button>
                )}
                {!support && actions.retryCharge && primaryRetry && chargeButton('primary')}
                {/* Med en öppen nota går gästen när den stängs i Beställningar. */}
                {canLeave && (
                  <button type="button" className={`btn ${leaveIsMain ? 'primary' : 'outline booking-leave'} square`} disabled={busy} onClick={leave}>
                    Har gått
                  </button>
                )}
                {(r.customerPhone || actions.edit || actions.extend) && (
                  <div className="booking-row-actions">
                    {r.customerPhone && (
                      <a className="btn outline square" href={`tel:${r.customerPhone}`}>Ring</a>
                    )}
                    {actions.edit && (
                      <button type="button" className="btn outline square" disabled={busy} onClick={() => open('edit')}>
                        Ändra
                      </button>
                    )}
                    {actions.extend && (
                      <button type="button" className="btn outline square" disabled={busy} onClick={() => open('extend')}>
                        Förläng
                      </button>
                    )}
                  </div>
                )}
                {!support && r.cardNeeded && (
                  <div className="booking-card-missing">
                    <p>Kort saknas · {formatKr(r.cardNeeded.noShowFee)}</p>
                    {canSendCardLink(r) && (
                      <button type="button" className="btn outline square" disabled={busy} onClick={() => void sendLink()}>
                        {sending ? 'Skickar…' : 'Skicka länk'}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn outline square"
                      disabled={busy}
                      onClick={() => run(() => updateReservation(r.locationId, r.reservationId, { waiveCard: true }, r))}
                    >
                      Hoppa över
                    </button>
                  </div>
                )}
                {hasMore && (
                  <details className="booking-more">
                    <summary className="btn outline square">Fler val <Icon name="chevron-down" size={16} className="booking-more-chev" /></summary>
                    <div className="booking-more-list">
                    {!support && !r.cardNeeded && canSendCardLink(r) && (
                      <button type="button" className="btn outline square" disabled={busy} onClick={() => void sendLink()}>
                        {sending ? 'Skickar…' : cardLink?.sends ? 'Skicka kortlänken igen' : 'Skicka kortlänk'}
                      </button>
                    )}
                    {actions.comeBack && canComeBack(r) && (
                      <button type="button" className="btn outline square" disabled={busy} onClick={() => status('arrived')}>
                        Ångra, gästen är kvar
                      </button>
                    )}
                    {actions.undoArrive && (
                      <button type="button" className="btn outline square" disabled={busy} onClick={() => status('reserved')}>
                        Ångra anlänt
                      </button>
                    )}
                    {!support && actions.retryCharge && !primaryRetry && chargeButton('outline')}
                    {!support && actions.refund && (
                      <button type="button" className="btn outline square" disabled={busy} onClick={() => setRefunding(true)}>
                        Återbetala
                      </button>
                    )}
                    {(removable || actions.noShow || actions.cancel) && <hr className="booking-more-sep" />}
                    {removable && (
                      <button type="button" className="btn danger-outline square" disabled={busy} onClick={() => open('remove')}>
                        Ta bort drop-in
                      </button>
                    )}
                    {actions.noShow && (
                      <button type="button" className="btn outline square" disabled={busy} onClick={() => open('no_show')}>
                        Uteblev
                      </button>
                    )}
                    {actions.cancel && (
                      <button type="button" className="btn danger-outline square" disabled={busy} onClick={() => open('cancel')}>
                        Avboka
                      </button>
                    )}
                    </div>
                  </details>
                )}
              </div>
            )}

            <dl className="booking-details">
              {r.customerPhone && (
                <>
                  <dt>Telefon</dt>
                  <dd><a href={`tel:${r.customerPhone}`}>{formatPhoneNational(r.customerPhone)}</a></dd>
                </>
              )}
              {r.customerEmail && (
                <>
                  <dt>E-post</dt>
                  <dd><a className="email-line" title={r.customerEmail} href={`mailto:${r.customerEmail}`}>{r.customerEmail}</a></dd>
                </>
              )}
              {r.source && (
                <>
                  <dt>Källa</dt>
                  <dd>{SOURCE_LABEL[r.source]}</dd>
                </>
              )}
              {r.bookingRule && (
                <>
                  <dt>Bokningstid</dt>
                  <dd>{ruleText(r)}</dd>
                </>
              )}
              {!support && r.guarantee && (
                <>
                  <dt>Kortgaranti</dt>
                  <dd>
                    {r.cardOnFile
                      ? (paidWithLabel(r.guaranteeCard) ?? 'Kort sparat')
                      : r.status === 'pending' ? 'Väntar på kort' : 'Inget kort'}
                    {' · '}no-show {formatKr(r.guarantee.noShowFee)}
                    {r.guarantee.lateCancelFee
                      ? ` · sen avbokning ${formatKr(r.guarantee.lateCancelFee)} (inom ${r.guarantee.cancelCutoffHours} h)`
                      : ''}
                  </dd>
                </>
              )}
              {!support && r.cardNeeded && cardLink && (
                <>
                  <dt>Kortlänk</dt>
                  <dd>
                    {cardLinkStatus(cardLink, r.timezone)}
                    {cardLink.sends > 1 ? ` · ${cardLink.sends} sms` : ''}
                  </dd>
                </>
              )}
              {changedByGuest && (
                <>
                  <dt>Ändrad</dt>
                  <dd>
                    Av gästen {timestampLabel(changedByGuest.at, r.timezone)}
                    {guestChangeText(changedByGuest, dayLabel) ? ` · ${guestChangeText(changedByGuest, dayLabel)}` : ''}
                  </dd>
                </>
              )}
              {r.status === 'pending' && r.pendingExpiresAt && (
                <>
                  <dt>Hålls till</dt>
                  <dd>{timestampLabel(cardDeadline(r), r.timezone)}</dd>
                </>
              )}
              {!support && linkSent && link?.textedAt && (
                <>
                  <dt>Kortlänk</dt>
                  <dd>
                    Skickad {clockLabel(link.textedAt, r.timezone)}
                    {(link.sends ?? 1) > 1 ? ` · ${link.sends} sms` : ''}
                  </dd>
                </>
              )}
              {!support && p?.amount ? (
                <>
                  <dt>Avgift</dt>
                  <dd>
                    {p.kind === 'late_cancel' ? 'Sen avbokning' : 'No-show'} {formatKr(p.amount)} ·{' '}
                    {p.status === 'succeeded'
                      ? 'dragen'
                      : p.status === 'failed'
                        ? `drogs inte${paymentFailureLabel(p.error) ? ` (${paymentFailureLabel(p.error)})` : ''}`
                        : p.status === 'refunded'
                          ? 'återbetald'
                          : feeWaiting(r) ? 'väntar på Stripe' : 'pågår'}
                    {p.refundedAmount ? ` · återbetalt ${formatKr(p.refundedAmount)}` : ''}
                  </dd>
                </>
              ) : null}
            </dl>
            {!support && failedRefund && <p className="form-error">{failedRefund}</p>}

            {support && r.status === 'pending' && (
              <p className="field-hint" role="status">
                Bokningen väntar på gästens kort. Restaurangen hanterar den.
              </p>
            )}

            {panel === 'no_show' && (
              <div className="booking-panel">
                <p className="form-section-label">Markera som utebliven</p>
                <p className="cell-muted">Borden släpps direkt.</p>
                {noShowFee > 0 && (
                  <label className="check-row">
                    <input type="checkbox" checked={chargeFee} onChange={(e) => setChargeFee(e.target.checked)} />
                    Debitera no-show-avgiften {formatKr(noShowFee)} från gästens kort
                  </label>
                )}
                <ReasonField value={reason} onChange={setReason} />
                <PanelButtons
                  busy={busy}
                  label={noShowFee > 0 && chargeFee ? `Uteblev - debitera ${formatKr(noShowFee)}` : 'Uteblev'}
                  onCancel={() => setPanel(null)}
                  onConfirm={() =>
                    status('no_show', {
                      ...(noShowFee > 0 ? { chargeFee } : {}),
                      ...(reason.trim() ? { reason: reason.trim() } : {}),
                    })
                  }
                />
              </div>
            )}

            {panel === 'extend' && (
              <ExtendPanel
                reservation={r}
                onSaved={(u) => {
                  onChanged(u)
                  setPanel(null)
                }}
                onCancel={() => setPanel(null)}
              />
            )}

            {panel === 'cancel' && (
              <div className="booking-panel">
                <p className="form-section-label">Avboka bokningen</p>
                <p className="cell-muted">Borden släpps. Gästen debiteras inte.</p>
                {cancelNotify && (
                  <label className="check-row">
                    <input type="checkbox" checked={notifyGuest} onChange={(e) => setNotifyGuest(e.target.checked)} />
                    Meddela gästen
                  </label>
                )}
                <ReasonField value={reason} onChange={setReason} />
                <PanelButtons
                  busy={busy}
                  danger
                  label="Avboka bordet"
                  back="Behåll bokningen"
                  onCancel={() => setPanel(null)}
                  onConfirm={() =>
                    status('cancelled', {
                      notifyGuest: cancelNotify && notifyGuest,
                      ...(reason.trim() ? { reason: reason.trim() } : {}),
                    })
                  }
                />
              </div>
            )}

            {panel === 'remove' && removable && (
              <div className="booking-panel">
                <p className="form-section-label">Ta bort drop-in för {r.customerName || 'Gäst'}?</p>
                <p className="cell-muted">
                  {order?.label === 'Lägg till' ? 'Den öppna beställningen står kvar.' : 'Bordet blir ledigt.'}
                </p>
                <PanelButtons busy={busy} danger label="Ta bort drop-in" onCancel={() => setPanel(null)} onConfirm={() => void remove()} />
              </div>
            )}

            {!support && refunding && (
              <RefundDialog
                title="Återbetala avgiften"
                remaining={actions.refundable}
                canNotify={canNotify}
                onRefund={async (input) => {
                  try {
                    onChanged(await paymentAction(r.locationId, r.reservationId, 'refund', input))
                  } catch (err) {
                    // Det senaste beloppet i dialogen (t.ex. efter 409).
                    await getReservation(r.locationId, r.reservationId).then(onChanged, () => {})
                    throw err
                  }
                }}
                onDone={() => setRefunding(false)}
                onClose={() => setRefunding(false)}
              />
            )}

            {notice && (
              <p className="field-hint" role="status">
                {notice}
              </p>
            )}
            {error && (
              <ErrorNote text={error} onRetry={retryResend && actions.resend ? () => void resend() : undefined} />
            )}

            {!support && r.history && r.history.length > 0 && (
              <details className="booking-history">
                <summary>Historik</summary>
                <ol>
                  {[...r.history].reverse().map((h, i) => (
                    <li key={i}>
                      <span className="cell-muted">{timestampLabel(h.at, r.timezone)}</span> {historyText(h)}
                      {who(h.by) && <span className="cell-muted"> · {who(h.by)}</span>}
                    </li>
                  ))}
                </ol>
              </details>
            )}
          </>
        )}
      </div>
    </ModalOverlay>
  )
}

/** Bord går att ändra tills gästen har gått; dag och tid bara före ankomst (och tiden för en drop-in). */
const canMoveTables = (r: Reservation) => r.status !== 'arrived' || !r.leftAt

const toClock = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`

/** "1 tim 30 min (Lunchbuffé) · kan förlängas 30 min" */
function ruleText(r: Reservation): string {
  const rule = r.bookingRule
  if (!rule) return ''
  const own = endMinuteOf(r) - minuteOfDay(r.startTime)
  const name = rule.name ? ` (${rule.name})` : ''
  const ext = rule.extensionAllowed ? `kan förlängas ${minutesLabel(rule.maxExtensionMinutes)}` : 'kan inte förlängas'
  const changed = own !== rule.durationMinutes ? ` · nu ${minutesLabel(own)}` : ''
  return `${minutesLabel(rule.durationMinutes)}${name} · ${ext}${changed}`
}

/**
 * Personalen ändrar sluttiden (förlänger eller kortar) i kvartssteg. Längre
 * än regeln tillåter kräver ett aktivt "förläng ändå" (loggas). Servern
 * kontrollerar borden, stängningstiden och regeln igen.
 */
function ExtendPanel({
  reservation: r,
  onSaved,
  onCancel,
}: {
  reservation: Reservation
  onSaved: (r: Reservation) => void
  onCancel: () => void
}) {
  const start = minuteOfDay(r.startTime)
  // Past midnight counts on: 23:00-00:30 ends at 24:30, never before its start.
  const current = endMinuteOf(r)
  const rule = r.bookingRule ?? { durationMinutes: current - start, extensionAllowed: false, maxExtensionMinutes: 0 }
  const allowedEnd = start + rule.durationMinutes + (rule.extensionAllowed ? rule.maxExtensionMinutes : 0)
  // Över midnatt till 06:00 (och aldrig ett helt dygn): stängningstiden prövar servern.
  const last = Math.min(30 * 60, start + 23 * 60 + 45, Math.max(current, allowedEnd) + 120)
  const options: number[] = []
  for (let m = start + 15; m <= last; m += 15) options.push(m)
  if (!options.includes(current)) options.push(current)
  options.sort((a, b) => a - b)
  // Never starts on a shorter end than booked (also one ending past the last choice).
  const [end, setEnd] = useState(() => Math.max(current, Math.min(Math.max(current, allowedEnd), last)))
  const [override, setOverride] = useState(false)
  const [serverSaysOverride, setServerSaysOverride] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const beyondRule = end > current && end > allowedEnd
  const needsOverride = beyondRule || serverSaysOverride

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy || end === current) return
    if (needsOverride && !override) {
      setError('Kryssa i rutan för att förlänga mer än regeln tillåter.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      onSaved(
        await updateReservation(r.locationId, r.reservationId, {
          endTime: storedEnd(toClock(end)),
          ...(needsOverride ? { overrideRule: true } : {}),
        }, r),
      )
    } catch (err) {
      setError(errorMessage(err))
      if (err instanceof ApiError && OVERRIDABLE.includes(err.message)) setServerSaysOverride(true)
      setBusy(false)
    }
  }

  return (
    <form className="booking-panel" onSubmit={submit}>
      <p className="form-section-label">Ändra sluttid</p>
      <p className="cell-muted">
        Nu {timeSpan(r)}. {rule.extensionAllowed
          ? `Max ${toClock(allowedEnd)}.`
          : 'Ingen förlängning enligt regeln.'}
      </p>
      <div className="form-field">
        <label htmlFor="extend-end">Ny sluttid</label>
        <Select
          id="extend-end"
          value={end}
          onChange={(e) => {
            setEnd(Number(e.target.value))
            setServerSaysOverride(false)
            setOverride(false)
            setError(null)
          }}
        >
          {options.map((m) => (
            <option key={m} value={m}>
              {toClock(m)}
              {m === current ? ', nu' : m > current && m > allowedEnd ? ', över regeln' : `, ${minutesLabel(m - start)}`}
            </option>
          ))}
        </Select>
      </div>
      {needsOverride && (
        <label className="check-row">
          <input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} />
          Förläng ändå, utöver bokningens regel (sparas i historiken)
        </label>
      )}
      {error && (
        <ErrorNote text={error} />
      )}
      <div className="modal-actions">
        <BackButton onClick={onCancel} />
        <button type="submit" className="btn primary square" disabled={busy || end === current}>
          {busy ? 'Sparar…' : end < current ? 'Korta bokningen' : 'Förläng'}
        </button>
      </div>
    </form>
  )
}

function ReasonField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="form-field">
      <label htmlFor="status-reason">Intern anteckning (valfri)</label>
      <input id="status-reason" maxLength={300} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  )
}

function PanelButtons({
  busy,
  label,
  danger,
  back,
  onCancel,
  onConfirm,
}: {
  busy: boolean
  label: string
  danger?: boolean
  /** Egen text på vägen tillbaka, i stället för Tillbaka. */
  back?: string
  onCancel: () => void
  onConfirm: () => void
}) {
  return (
    <div className="modal-actions">
      {back ? (
        <button type="button" className="btn outline square" onClick={onCancel}>{back}</button>
      ) : (
        <BackButton onClick={onCancel} />
      )}
      <button
        type="button"
        className="btn primary square"
        data-danger={danger || undefined}
        disabled={busy}
        onClick={onConfirm}
      >
        {busy ? 'Sparar…' : label}
      </button>
    </div>
  )
}

/** 409 för en sittande gäst: säg från när det valda bordet är bokat. */
async function takenText(r: Reservation, tableIds: string[]): Promise<string> {
  // Grannkvällen också, när besöket går över midnatt eller börjar strax efter den.
  const start = minuteOfDay(r.startTime)
  const end = endMinuteOf(r)
  const days = [0, ...(end > 24 * 60 ? [1] : []), ...(start < 6 * 60 ? [-1] : [])]
  const lists = await Promise.all(days.map((n) => listReservations(r.locationId, addDays(r.date, n)).catch(() => [])))
  // Bara det som krockar med besöket: en senare bokning, eller någon som redan satt där, är inte svaret.
  const first = lists
    .flatMap((list, i) => list.map((b) => ({ b, from: minuteOfDay(b.startTime) + days[i]! * 24 * 60, to: endMinuteOf(b) + days[i]! * 24 * 60 })))
    .filter(({ b, from, to }) => b.reservationId !== r.reservationId && ACTIVE_STATUSES.includes(b.status) && !b.leftAt
      && from < end && to > start && b.tableIds.some((id) => tableIds.includes(id)))
    .sort((a, b) => a.from - b.from)[0]
  return first && first.from > start
    ? `Bordet är upptaget från ${first.b.startTime}. Välj ett annat bord.`
    : 'Någon hann boka bordet. Välj ett annat bord.'
}

function EditForm({
  reservation: latest,
  today,
  gone,
  takesOrders,
  onSaved,
  onCancel,
}: {
  reservation: Reservation
  today: string
  gone: boolean
  /** Restaurangen tar bordsbeställningar: en sittande gästs öppna beställning följer med till det nya bordet. */
  takesOrders: boolean
  /** `warning`: bordet är bytt, men köket fick ingen bong. */
  onSaved: (r: Reservation, warning?: string) => void
  onCancel: () => void
}) {
  // Bokningen som formuläret öppnades med: bara det du ändrar mot den skickas,
  // så en ändring en kollega gjort under tiden (listan är levande) står kvar.
  const [r] = useState(latest)
  const support = useSupport() !== null
  const partyLocked = support && supportPartyLocked(r)
  const drift = serverChanges(r, latest, ['customerName', 'customerPhone', 'customerEmail', 'notes', 'partySize'])
  const [name, setName] = useState(r.customerName ?? '')
  const [phone, setPhone] = useState(r.customerPhone ?? '')
  const [email, setEmail] = useState(r.customerEmail ?? '')
  const [notes, setNotes] = useState(r.notes ?? '')
  const [partySize, setPartySize] = useState(String(r.partySize))
  const [slot, setSlot] = useState<SlotValue>({ date: r.date, startTime: r.startTime, tableIds: r.tableIds })
  const [refreshKey, setRefreshKey] = useState(0)
  const [notify, setNotify] = useState(true)
  const [waiveCard, setWaiveCard] = useState(false)
  const [policy, setPolicy] = useState<GuaranteePolicy | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Onlinebokningar måste ha e-post och telefon (gästen fick länken dit). Som servern: bara när
  // uppgifterna ändras, så att en bokning utan e-post ändå kan byta bord.
  const online = r.source === 'online'
  const contactRequired =
    online &&
    (name !== (r.customerName ?? '') || phone !== (r.customerPhone ?? '') || email !== (r.customerEmail ?? '') || notes !== (r.notes ?? ''))
  const size = Number(partySize)
  const sizeOk = partySizeOk(partySize)
  const normalizedPhone = phone.trim() ? normalizePhone(phone) : null
  const phoneOk = phone.trim() ? normalizedPhone !== null : !contactRequired
  const emailOk = email.trim() ? validEmail(email) : !contactRequired
  const arrived = r.status === 'arrived'
  // Bord och tid går att ändra: före ankomst, och för en sittande drop-in.
  const movable = canMoveTables(r)
  const seated = arrived && movable
  const timeLocked = seated && r.source !== 'walk_in'
  // Flyttad av någon annan medan formuläret var öppet.
  const rebooked = latest.date !== r.date || latest.startTime !== r.startTime
  const partyChanged = sizeOk && size !== r.partySize
  const hasCard = Boolean(r.cardOnFile)
  // Servern ber bara om kort för en reserverad bokning som inte är en walk-in.
  const cardRelevant = r.status === 'reserved' && r.source !== 'walk_in'
  const needed = r.cardNeeded
  const moved = slot.date !== r.date || slot.startTime !== r.startTime
  // Som servern (mark-arrived _card_link): en länk står kvar om inte dess sms
  // säkert misslyckades eller dagen/tiden ändras (då stängs den och en ny skickas).
  const cardLinkOpen = Boolean(needed && r.cardLink?.textedAt && !r.cardLink.doneAt && !r.cardLink.smsFailed && !moved)
  // Bara en gissning: servern kollar också Stripe, numret och tiden kvar (svaret säger varför inte).
  const willSendLink = !cardLinkOpen && notify && Boolean(normalizedPhone) && (r.cardLink?.sends ?? 0) < CARD_LINK_MAX
  // Ny dag eller tid på en bokning med en öppen kortlänk: den stängs och en ny skickas.
  const relinks = Boolean(needed && cardRelevant && moved && slot.startTime && r.cardLink && !r.cardLink.doneAt)
  // Kortpolicyn behövs bara för att förhandsvisa när sällskapet ändras utan kort.
  const needPolicy = !support && partyChanged && !hasCard && cardRelevant
  useEffect(() => {
    if (!needPolicy || policy) return
    let live = true
    loadGuaranteePolicy(r.locationId).then(
      (p) => live && setPolicy(p),
      () => {},
    )
    return () => {
      live = false
    }
  }, [needPolicy, policy, r.locationId])
  const canContact = Boolean(r.customerEmail || r.customerPhone)
  const requiredNow = Boolean(policy?.enabled && size >= policy.minPartySize)
  const crossesCard = Boolean(
    needPolicy && !needed && requiredNow && policy && size > r.partySize && r.partySize < policy.minPartySize,
  )
  // Kort saknas redan och behövs fortfarande: ett belopp som följer sällskapet, eller kan hoppas över.
  const stillNeeded = Boolean(needPolicy && needed && requiredNow)
  const feeNote = !support && partyChanged ? feePreview(r, size, hasCard, crossesCard ? policy : null, stillNeeded) : null
  // Gästen får besked om en ny storlek bara för en reserverad bokning.
  const partyNotifies = partyChanged && r.status === 'reserved'
  // Valda bords platser (från kartan): stängs Spara av när de inte rymmer sällskapet.
  const [pickedSeats, setPickedSeats] = useState<number | null>(null)
  const seatsShort = movable && sizeOk && pickedSeats !== null && pickedSeats < size
  const tablesChanged = [...slot.tableIds].sort().join() !== [...r.tableIds].sort().join()

  function changes(): ReservationEdit {
    const edit: ReservationEdit = {}
    if (name.trim() !== (r.customerName ?? '')) edit.name = name.trim()
    if ((normalizedPhone ?? '') !== (r.customerPhone ?? '')) edit.phone = normalizedPhone
    if (email.trim().toLowerCase() !== (r.customerEmail ?? '')) edit.email = email.trim() || null
    if (notes.trim() !== (r.notes ?? '')) edit.notes = notes.trim() || null
    if (size !== r.partySize) edit.partySize = size
    if (movable) {
      if (slot.date !== r.date) edit.date = slot.date
      if (slot.startTime !== r.startTime) edit.startTime = slot.startTime
      if (moved || tablesChanged) edit.tableIds = slot.tableIds
      if (moved && !seated) edit.notifyGuest = notify
    }
    if (partyChanged) {
      if (partyNotifies && !moved) edit.notifyGuest = notify
      if ((crossesCard || stillNeeded) && waiveCard) edit.waiveCard = true
    }
    return edit
  }

  const edit = changes()
  // Spara följer ändringarna: avstängd tills något skiljer sig från bokningen.
  const dirty = Object.keys(edit).some((k) => k !== 'notifyGuest')
  useUnsavedGuard(dirty)
  const check = useFormCheck({
    name: { name: 'namnet', value: name },
    phone: { name: 'telefonnumret', value: phone, required: false, fault: !phoneOk && (phone.trim() ? PHONE_INVALID : PHONE_REQUIRED_ONLINE) },
    email: { name: 'e-posten', value: email, required: false, fault: !emailOk && (email.trim() ? EMAIL_INVALID : EMAIL_REQUIRED_ONLINE) },
    size: { name: 'antalet', value: partySize, required: false, fault: !partyLocked && !sizeOk && PARTY_INVALID },
    slot: {
      name: 'bordet',
      value: '',
      required: false,
      fault: movable && (!slot.startTime ? 'Välj en tid.' : slot.tableIds.length === 0 ? 'Välj ett bord.' : seatsShort && 'Borden rymmer inte sällskapet. Välj fler bord.'),
    },
  })

  async function submit() {
    if (gone || busy || !dirty) return
    setBusy(true)
    setError(null)
    let at = r.tableIds
    let moving = seated && takesOrders && edit.tableIds !== undefined && tablesChanged
    try {
      let send = edit
      let warning: string | undefined
      if (moving) {
        const warnings = await moveGuestTables(r.locationId, r.reservationId, slot.tableIds)
        if (warnings) {
          at = slot.tableIds
          warning = warnings.map((w) => w.text).filter(Boolean).join(' ') || undefined
          // Borden är bytta. Utan API ändras bokningen här ändå, så då skickas hela ändringen.
          if (isApiConfigured()) {
            send = { ...edit }
            delete send.tableIds
          }
        }
        moving = false
      }
      onSaved(
        Object.keys(send).length > 0
          ? await updateReservation(r.locationId, r.reservationId, send, r)
          : await getReservation(r.locationId, r.reservationId),
        warning,
      )
    } catch (err) {
      const taken = seated && err instanceof ApiError && err.code === 'table_taken'
      const said = taken && typeof err.details?.message === 'string' ? err.details.message : ''
      setError(said || (taken ? await takenText(r, slot.tableIds) : moving ? tabErrorText(err).text : errorMessage(err)))
      if (isStaleSlotError(err) || (err instanceof ApiError && err.code === 'table_has_open_order')) {
        // Den nya tiden/bordet gick inte längre: tillbaka till bokningens egen
        // tid och hämta om listan.
        setSlot({ date: r.date, startTime: r.startTime, tableIds: at })
        setRefreshKey((n) => n + 1)
      }
      setBusy(false)
    }
  }

  return (
    <form className="booking-form" {...check.form(() => void submit())}>
      <div className="form-field">
        <label htmlFor="ed-name">Namn</label>
        <input id="ed-name" maxLength={NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} {...check.field('name')} />
        {check.errors.name && <p {...check.message('name')}>{check.errors.name}</p>}
        {drift.customerName !== undefined && (drift.customerName ?? '') !== name.trim() && (
          <ChangedNote value={drift.customerName ?? ''} onUse={() => setName(drift.customerName ?? '')} />
        )}
      </div>
      <div className="form-grid">
        <div className="form-field">
          <label htmlFor="ed-phone">Telefon{online ? '' : ' (valfritt)'}</label>
          <PhoneInput
            id="ed-phone"
            value={phone}
            onChange={setPhone}
            aria-invalid={!phoneOk || undefined}
            aria-describedby={phoneOk ? undefined : 'ed-phone-error'}
          />
          {!phoneOk && (
            <p id="ed-phone-error" className="field-hint error">
              {phone.trim() ? PHONE_INVALID : PHONE_REQUIRED_ONLINE}
            </p>
          )}
          {drift.customerPhone !== undefined && (drift.customerPhone ?? '') !== (normalizedPhone ?? '') && (
            <ChangedNote value={drift.customerPhone ?? ''} onUse={() => setPhone(drift.customerPhone ?? '')} />
          )}
        </div>
        <div className="form-field">
          <label htmlFor="ed-email">E-post{online ? '' : ' (valfritt)'}</label>
          <input
            id="ed-email"
            type="email"
            maxLength={EMAIL_MAX}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={!emailOk || undefined}
            aria-describedby={emailOk ? undefined : 'ed-email-error'}
          />
          {!emailOk && (
            <p id="ed-email-error" className="field-hint error">
              {email.trim() ? EMAIL_INVALID : EMAIL_REQUIRED_ONLINE}
            </p>
          )}
          {drift.customerEmail !== undefined && (drift.customerEmail ?? '') !== email.trim().toLowerCase() && (
            <ChangedNote value={drift.customerEmail ?? ''} onUse={() => setEmail(drift.customerEmail ?? '')} />
          )}
        </div>
      </div>
      {!partyLocked && (
      <div className="form-field">
        <label htmlFor="ed-size">Antal personer</label>
        <input
          id="ed-size"
          inputMode="numeric"
          value={partySize}
          onChange={(e) => setPartySize(e.target.value)}
          aria-invalid={!sizeOk || undefined}
          aria-describedby={sizeOk ? undefined : 'ed-size-error'}
        />
        {!sizeOk && (
          <p id="ed-size-error" className="field-hint error">
            {PARTY_INVALID}
          </p>
        )}
        {feeNote && (
          <p className="field-hint" role="status">
            {feeNote}
          </p>
        )}
        {(crossesCard || stillNeeded) && (
          <>
            <p className="field-hint" role="status">
              {cardLinkOpen
                ? cardLinkExpired(r.cardLink)
                  ? 'Kort saknas, kortlänken har gått ut. Skicka en ny från bokningen.'
                  : 'Kort saknas, kortlänken är redan skickad.'
                : willSendLink
                  ? 'Kort krävs: gästen får en kortlänk i sms om det går.'
                  : 'Kort krävs, men ingen länk skickas. Ta kortet på annat sätt eller hoppa över.'}
            </p>
            <label className="check-row">
              <input type="checkbox" checked={waiveCard} onChange={(e) => setWaiveCard(e.target.checked)} />
              Hoppa över kort
            </label>
          </>
        )}
        {drift.partySize !== undefined && drift.partySize !== size && (
          <ChangedNote value={`${drift.partySize} personer`} onUse={() => setPartySize(String(drift.partySize))} />
        )}
      </div>
      )}
      {rebooked && <ChangedNote value={`${dayLabel(latest.date)} ${latest.startTime}`} />}
      {movable && (
        <SlotTablePicker
          locationId={r.locationId}
          date={slot.date}
          startTime={slot.startTime}
          tableIds={slot.tableIds}
          partySize={sizeOk ? size : 0}
          today={today}
          walkIn={r.source === 'walk_in' ? 'running' : false}
          seated={seated}
          locked={timeLocked}
          refreshKey={refreshKey}
          keep={{ date: r.date, startTime: r.startTime, tableIds: r.tableIds, seats: r.seats }}
          onChange={(next) => {
            setSlot(next)
            setError(null)
          }}
          onSeats={setPickedSeats}
        />
      )}
      {check.errors.slot && <p {...check.message('slot')} role="alert">{check.errors.slot}</p>}
      <div className="form-field">
        <label htmlFor="ed-notes">Meddelande / anteckning</label>
        <textarea id="ed-notes" rows={2} maxLength={NOTES_MAX} value={notes} onChange={(e) => setNotes(e.target.value)} />
        {drift.notes !== undefined && (drift.notes ?? '') !== notes.trim() && (
          <ChangedNote value={drift.notes ?? ''} onUse={() => setNotes(drift.notes ?? '')} />
        )}
      </div>
      {relinks && !partyChanged && (
        <p className="field-hint" role="status">
          {willSendLink ? 'Ny tid: gästen får en ny kortlänk i sms om det går.' : 'Ny tid: kortlänken stängs, ingen ny skickas.'}
        </p>
      )}
      {((moved && !seated) || partyNotifies) && canContact && (
        <label className="check-row">
          <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
          {moved ? 'Meddela gästen om den nya tiden' : 'Meddela gästen om ändringen'}
        </label>
      )}
      {error && (
        <ErrorNote text={error} />
      )}
      <div className="modal-actions modal-actions--pinned">
        <BackButton onClick={onCancel} />
        <button type="submit" className="btn primary square" disabled={!dirty || busy || gone}>
          {busy ? 'Sparar…' : error ? 'Spara igen' : 'Spara'}
        </button>
      </div>
    </form>
  )
}

/** Förhandsvisning av avgiften när sällskapet ändras. Bara en gissning av vad servern räknar: facit är svaret efter Spara. */
function feePreview(
  r: Reservation,
  size: number,
  hasCard: boolean,
  crossing: GuaranteePolicy | null,
  needed: boolean,
): string | null {
  if (hasCard && r.guarantee) {
    const g = r.guarantee
    const now = g.noShowFee ?? 0
    const per = g.noShowFeePerPerson !== undefined ? g.noShowFeePerPerson * 100 : now / r.partySize
    if (!now && !per) return null
    return `Avgift vid uteblivet besök: från ${formatKr(now)} till ${formatKr(Math.round(per * size))}`
  }
  if (needed && r.cardNeeded) {
    const c = r.cardNeeded
    const per = c.noShowFeePerPerson !== undefined ? c.noShowFeePerPerson * 100 : c.noShowFee / Math.max(c.partySize, 1)
    return `Avgift när kort finns: från ${formatKr(c.noShowFee)} till ${formatKr(Math.round(per * size))}`
  }
  if (crossing) return `Avgift när kort finns: ${formatKr(crossing.noShowFeePerPerson * 100 * size)}`
  return null
}

/** Säg till gästen: vad den nya storleken betyder för gästen. Servern är facit. */
function PartyResult({ result: c, onDone }: { result: PartyChange; onDone: () => void }) {
  const hasFee = c.noShowFee > 0 || c.lateCancelFee > 0
  const card = c.cardOnFile
    ? 'Kort finns på bokningen'
    : c.cardRequired
      ? c.cardLinkSent
        ? 'Kortlänk skickad'
        : cardLinkSkippedText(c.cardLinkSkipped)
      : c.cardWaived
        ? 'Kort hoppades över'
        : null
  const feeLabel = c.cardOnFile ? '' : ' (när kort finns)'

  return (
    <div className="booking-form" role="region" aria-label="Säg till gästen">
      <h3>Säg till gästen</h3>
      <dl className="booking-details">
        <dt>Sällskap</dt>
        <dd>{c.to} personer</dd>
        {hasFee && (
          <>
            <dt>{`Om gästen uteblir${feeLabel}`}</dt>
            <dd>{formatKr(c.noShowFee)}</dd>
          </>
        )}
        {c.lateCancelFee > 0 && (
          <>
            <dt>{`Sen avbokning${feeLabel}`}</dt>
            <dd>
              {formatKr(c.lateCancelFee)}
              {c.cancelCutoffHours ? ` (inom ${c.cancelCutoffHours} h)` : ''}
            </dd>
          </>
        )}
        {card && (
          <>
            <dt>Kort</dt>
            <dd>{card}</dd>
          </>
        )}
        <dt>Gästen</dt>
        <dd>{c.notified ? 'Har fått besked' : 'Fick inget besked, säg till'}</dd>
      </dl>
      <div className="modal-actions modal-actions--pinned">
        <button type="button" className="btn primary square" onClick={onDone}>
          Klart
        </button>
      </div>
    </div>
  )
}
