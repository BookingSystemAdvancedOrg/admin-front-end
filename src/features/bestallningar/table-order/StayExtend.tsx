import type { CSSProperties } from 'react'
import { InfoTooltip } from '../../../shared/InfoTooltip'
import { clock } from '../ordersApi'
import { EXTEND_BUFFER_MIN, extendOptions, holdProgress, holdSpoken, holdText, holdWindow, useLiveNow } from './holdTimer'
import type { TableGuest } from './types'

/**
 * A seated table's time: the countdown to the end of the stay and Förläng
 * (+15, +30, +60 min). Left alone, the table frees itself when the time is
 * up. An extension that would reach the next booking on the table (with
 * EXTEND_BUFFER_MIN of air) is greyed out; the (i) names that booking.
 */
export function StayExtend({
  guest,
  nextStartsAt,
  closesAt,
  now,
  busy = false,
  onExtend,
}: {
  guest: TableGuest
  nextStartsAt?: string | null
  /** The evening's closing time when it is past midnight (TabsResponse.eveningClosesAt). */
  closesAt?: string | null
  now: number
  busy?: boolean
  /** Without it (no Bokningar access): the time only, no Förläng. */
  onExtend?: (endTime: string, minutes: number) => void
}) {
  const live = useLiveNow(now, true)
  const hold = holdWindow(guest, live)
  if (!hold) return null
  const late = holdProgress(hold, live)
  const options = extendOptions(guest, hold, live, nextStartsAt, closesAt)
  const blocked = options.some((o) => !o.ok)
  return (
    <div className="stay-extend" role="group" aria-label="Bordstid">
      <span className={`stay-extend-time${late >= 1 ? ' over' : ''}`} style={{ '--late': late.toFixed(3) } as CSSProperties}
        aria-label={holdSpoken(hold, live)}>
        {holdText(hold, live)}
      </span>
      {onExtend && <span className="stay-extend-label">Förläng</span>}
      {onExtend && options.map((o) => (
        <button key={o.minutes} type="button" className="btn outline square stay-extend-btn"
          disabled={busy || !o.ok} aria-label={`Förläng ${o.minutes} minuter, till ${o.endTime}`}
          onClick={() => onExtend(o.endTime, o.minutes)}>
          +{o.minutes}
        </button>
      ))}
      <InfoTooltip label="Bordstid">
        {!onExtend ? 'Bordet blir ledigt av sig självt när tiden är slut.' : blocked && nextStartsAt
          ? `Nästa bokning ${clock(nextStartsAt)}. Förlängningen måste sluta ${EXTEND_BUFFER_MIN} minuter före.`
          : 'Bordet blir ledigt av sig självt när tiden är slut. Förläng om gästerna stannar.'}
      </InfoTooltip>
    </div>
  )
}
