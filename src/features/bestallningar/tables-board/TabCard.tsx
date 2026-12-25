import type { CSSProperties } from 'react'
import type { Course, Tab, TableGuest } from '../table-order/types'
import { holdProgress, holdSpoken, holdText, holdWindow, useLiveNow } from '../table-order/holdTimer'
import { Icon } from '../../../shared/Icon'
import { Num } from '../../../shared/motion/Num'
import { kronor } from '../ordersApi'
import { useSupport } from '../../../shared/support'
import {
  COURSE_STATE_TEXT,
  courseProgress,
  elapsed,
  fireReady,
  nextHeldCourse,
  readyCourses,
  readyLabel,
  readyTickets,
  tabTitle,
  undispatched,
} from './tabState'
import { nextAction } from './visit'

/**
 * One open table on the Bord view: the table big, the guest, covers, how
 * long it has been open, a chip per course (Väntar, Skickad, Tillagas,
 * Klar) and two buttons: Lägg till and the visit's next step (Skicka
 * varmrätt, Beställ mat, Betald). The next step is coloured only when the
 * kitchen is ready for it, so a full board stays calm. Tapping the card
 * opens the details, where the rest is.
 */
export function TabCard({
  tab,
  now,
  guest = null,
  fresh = false,
  busy = false,
  selected = false,
  onOpen,
  onAdd,
  onFire,
  onServe,
  onClose,
}: {
  tab: Tab
  now: number
  /** The table's booking, when it is this tab's: the card counts down to its end. */
  guest?: TableGuest | null
  fresh?: boolean
  busy?: boolean
  selected?: boolean
  onOpen: (tab: Tab) => void
  onAdd: (tab: Tab) => void
  onFire: (tab: Tab, course: Course) => void
  onServe?: (tab: Tab, course: Course) => void
  onClose: (tab: Tab) => void
}) {
  const support = useSupport() !== null
  const time = elapsed(tab.openedAt, now)
  const own = guest && guest.reservationId === tab.reservationId ? guest : null
  const clock = useLiveNow(now, Boolean(own && !own.upcoming))
  const hold = holdWindow(own, clock)
  const late = hold ? holdProgress(hold, clock) : 0
  const progress = courseProgress(tab)
  const next = nextAction(tab)
  const ready = next.kind === 'fire' && fireReady(tab)
  // Lägg till already is the next step, or the table is already free (Ej betald).
  const showAdd = next.kind !== 'add' && !tab.parkedAt
  const showNext = !(support && next.kind === 'pay')
  const stuck = undispatched(tab).length > 0
  const food = readyCourses(tab)
  const servable = readyTickets(tab).some((t) => t.sourceId)
  const title = tabTitle(tab)
  return (
    <article
      className={`tab-card${fresh ? ' fresh' : ''}${selected ? ' selected' : ''}${time.long ? ' long' : ''}`}
      aria-label={`${title}${tab.guestName ? `, ${tab.guestName}` : ''}`}
    >
      <button type="button" className="tab-card-open" onClick={() => onOpen(tab)} aria-label={`Visa ${title}`}>
        <span className="tab-card-head">
          <span className="tab-card-table">{title}</span>
          {tab.parkedAt ? (
            <span className="tab-card-time long">Bordet frigjort</span>
          ) : hold ? (
            <span
              className={`tab-card-time tab-card-hold${late >= 1 ? ' over' : ''}`}
              style={{ '--late': late.toFixed(3) } as CSSProperties}
              aria-label={holdSpoken(hold, clock)}
            >
              {holdText(hold, clock)}
            </span>
          ) : (
            <span className={`tab-card-time${time.long ? ' long' : ''}`}>
              {time.stale ? 'Öppen sedan igår' : time.text}
            </span>
          )}
        </span>
        <span className="tab-card-guest">
          {tab.guestName && <span className="tab-card-name">{tab.guestName}</span>}
          {tab.covers ? (
            <span className="tab-card-covers">
              <Icon name="users" size={14} /> <Num pace="service">{String(tab.covers)}</Num>
            </span>
          ) : null}
          {tab.floorName && <span className="cell-muted">{tab.floorName}</span>}
        </span>
        {progress.length > 0 && (
          <span className="tab-courses" aria-label="Rätter">
            {progress.map((p) => (
              <span key={p.course} className={`tab-course tab-course--${p.state}`}>
                {p.label} <b>{p.quantity}</b> · {COURSE_STATE_TEXT[p.state]}
              </span>
            ))}
          </span>
        )}
        {stuck && <span className="tab-card-stuck">Inte skickad</span>}
        {!support && (
          <span className="tab-card-total">
            <span className="cell-muted">Att slå in</span> <Num pace="service">{kronor(tab.referenceTotal)}</Num>
          </span>
        )}
      </button>
      {food.map((course) => (
        <div key={course} className="tab-ready">
          <span className="tab-ready-text"><Icon name="check" size={16} /> {readyLabel(course)}</span>
          {servable && onServe && (
            <button type="button" className={`btn ${nextHeldCourse(tab) || course !== food[0] ? 'outline' : 'primary'} square`} disabled={busy}
              aria-label={`${readyLabel(course).replace(' klar', '')} serverad`} onClick={() => onServe(tab, course)}>
              Serverad
            </button>
          )}
        </div>
      ))}
      <div className="tab-card-actions">
        {showAdd && (
          <button type="button" className="btn outline square" disabled={busy} onClick={() => onAdd(tab)}>
            <Icon name="plus" size={16} /> Lägg till
          </button>
        )}
        {showNext && (
          <button
            type="button"
            className={`btn ${ready ? 'primary' : 'outline'} square tab-next-step${ready ? ' tab-fire ready' : ''}`}
            disabled={busy}
            onClick={() => (next.kind === 'fire' ? onFire(tab, next.course) : next.kind === 'pay' ? onClose(tab) : onAdd(tab))}
          >
            <Icon name={next.kind === 'fire' ? 'send' : next.kind === 'pay' ? 'check' : next.label === 'Lägg till' ? 'plus' : 'receipt'} size={16} /> {next.label}
          </button>
        )}
      </div>
    </article>
  )
}
