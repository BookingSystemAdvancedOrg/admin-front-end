import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { Icon } from '../../../shared/Icon'
import ModalOverlay from '../../../shared/ModalOverlay'
import { tableTitle } from '../../../shared/tables'
import { firstName, hhmm, MAP_STATE_TEXT, partyText } from './tableState'
import type { Party } from './tableState'
import { VisitSteps } from '../tables-board/VisitSteps'
import './takeOrder.css'

/**
 * Before ordering on a picked table: the name, the table, how many and the
 * booked time (for an open order: how long it has been open), big. One way on
 * (Ta beställning, or Lägg till on an open order) and one way out (Fel bord),
 * so a wrong tap never orders on someone else's table.
 */
export function SeatConfirm({
  tableLabel,
  guest,
  openFor,
  note,
  onTake,
  onLeft,
  onCancel,
  stay,
}: {
  tableLabel: string
  guest: { name: string; partySize: number | null; startTime?: string }
  /** Set for a table with an open order: how long it has been open. */
  openFor?: string
  /** One short line above the name ("Flyttad hit"). */
  note?: string
  onTake: () => void
  /** The guest has paid and gone without an open order: the table becomes free. */
  onLeft?: () => void
  onCancel: () => void
  /** The table's time and Förläng (StayExtend). */
  stay?: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const cancel = useRef(onCancel)
  useEffect(() => {
    cancel.current = onCancel
  })
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    ref.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation()
        cancel.current()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      opener?.focus()
    }
  }, [])
  return (
    <ModalOverlay className="to-seat-overlay" onPointerDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div ref={ref} tabIndex={-1} className="modal to-seat" role="dialog" aria-modal="true" aria-labelledby="to-seat-name"
        onPointerDown={(e) => e.stopPropagation()}>
        {note && <p className="to-seat-note">{note}</p>}
        <h2 id="to-seat-name" className="to-seat-name">{guest.name || 'Gäst'}</h2>
        <p className="to-seat-table">{tableTitle(tableLabel)}</p>
        <p className="to-seat-meta">
          {guest.partySize ? <span><Icon name="users" size={18} /> {guest.partySize} pers</span> : null}
          {openFor !== undefined ? (
            <span><Icon name="receipt" size={18} /> {MAP_STATE_TEXT.open} · {openFor}</span>
          ) : guest.startTime ? (
            <span><Icon name="calendar" size={18} /> {hhmm(guest.startTime)}</span>
          ) : null}
        </p>
        {openFor === undefined && <VisitSteps current="drinks" />}
        {stay}
        <button type="button" className="btn primary square to-seat-go" onClick={onTake}>
          <Icon name="receipt" size={20} /> {openFor !== undefined ? 'Lägg till' : 'Ta beställning'}
        </button>
        {onLeft && (
          <button type="button" className="btn outline square to-seat-back" onClick={onLeft}>
            <Icon name="check" size={18} /> Har gått
          </button>
        )}
        <button type="button" className="btn outline square to-seat-back" onClick={onCancel}>
          Fel bord
        </button>
      </div>
    </ModalOverlay>
  )
}

/** Changing customer in the middle of an order: both named, and the unsent dishes only move if the waiter says so. */
export function SwitchGuest({
  from,
  to,
  unsent,
  onStay,
  onMove,
  onDrop,
}: {
  from: Party
  to: Party
  unsent: number
  onStay: () => void
  onMove: () => void
  onDrop: () => void
}) {
  const stay = useRef<HTMLButtonElement>(null)
  const cancel = useRef(onStay)
  useEffect(() => {
    cancel.current = onStay
  })
  useEffect(() => {
    stay.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation()
        cancel.current()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
  const name = (p: Party) => firstName(p.name) || tableTitle(p.tableLabel)
  return (
    <ModalOverlay className="to-seat-overlay" onPointerDown={(e) => e.target === e.currentTarget && onStay()}>
      <div className="modal to-seat" role="alertdialog" aria-modal="true" aria-labelledby="to-switch-title"
        aria-describedby="to-switch-who" onPointerDown={(e) => e.stopPropagation()}>
        <h2 id="to-switch-title">Byta gäst?</h2>
        <dl id="to-switch-who" className="to-switch">
          <dt>Från</dt>
          <dd>{partyText(from)}</dd>
          <dt>Till</dt>
          <dd>{partyText(to)}</dd>
          {unsent > 0 && (
            <>
              <dt>Osänt</dt>
              <dd>{unsent === 1 ? '1 rätt' : `${unsent} rätter`}</dd>
            </>
          )}
        </dl>
        <button ref={stay} type="button" className="btn primary square to-seat-go" onClick={onStay}>
          Stanna hos {name(from)}
        </button>
        <button type="button" className="btn outline square to-seat-back" onClick={onMove}>
          {unsent > 0 ? `Flytta rätterna till ${name(to)}` : `Byt till ${name(to)}`}
        </button>
        {unsent > 0 && (
          <button type="button" className="btn outline square to-seat-back" onClick={onDrop}>
            Släng rätterna och byt
          </button>
        )}
      </div>
    </ModalOverlay>
  )
}
