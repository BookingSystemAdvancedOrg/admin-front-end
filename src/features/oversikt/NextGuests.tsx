import { Link } from 'react-router-dom'
import type { ReactNode } from 'react'
import { Icon } from '../../shared/Icon'
import { Num } from '../../shared/motion/Num'
import { TableLinks } from '../../shared/TableLinks'
import { tableNames } from '../../shared/tables'
import { lateMinutes, statusClass, statusLabel } from '../bokningar/bookingsApi'
import type { Reservation } from '../bokningar/bookingsApi'
import { clockIn, nextGuests } from './overview'
import { SAMPLE_TABLE_LABELS } from './sample'

const SHOWN = 6

/**
 * "Näst på tur": gästerna som är på väg. Hela raden öppnar bokningen, Anlänt
 * står i raden. Utan onOpen och onArrive (exempelläget) går inget att trycka på.
 */
export function NextGuests({
  today,
  now,
  timeZone,
  labelsFor,
  sample,
  busy,
  arriving,
  onOpen,
  onArrive,
  children,
}: {
  today: Reservation[] | null
  now: Date
  timeZone: string | null
  labelsFor: (r: Reservation) => Map<string, string> | null
  sample: boolean
  /** Ett Anlänt sparas (eller sparades nyss): ett dubbeltryck når inte nästa rad. */
  busy: boolean
  arriving: string | null
  onOpen: (r: Reservation) => void
  onArrive: (r: Reservation) => void
  /** Det som står i kortet i stället för listan (laddar, fel, tom dag) eller under den. */
  children?: ReactNode
}) {
  const zone = timeZone || 'Europe/Stockholm'
  const next = today ? nextGuests(today, clockIn(zone, now)) : null
  const active = today?.some((r) => r.status === 'reserved' || r.status === 'pending' || r.status === 'arrived')
  return (
    <section className="admin-card bookings-card next-card" aria-label="Näst på tur">
      <div className="card-head">
        <h2 className="card-title">Näst på tur</h2>
        {next && next.here > 0 && <span className="next-here">Här nu <Num>{next.here}</Num></span>}
        <Link className="card-link" to="/bokningar">
          Visa alla
          <Icon name="arrow-right" size={16} />
        </Link>
      </div>
      {next && active ? (
        next.rows.length === 0 ? (
          <p className="admin-empty">{next.waiting === 0 ? 'Alla har kommit' : 'Inga fler på väg'}</p>
        ) : (
          <ul className="next-list">
            {next.rows.slice(0, SHOWN).map((r) => {
              const name = r.customerName || 'Gäst'
              const late = lateMinutes(r, now, zone)
              return (
                <li key={r.reservationId} className="next-row">
                  <span className="next-time">{r.startTime}</span>
                  <div className="next-who">
                    {sample ? (
                      <span className="next-name">{name}</span>
                    ) : (
                      <button type="button" className="next-name next-open" onClick={() => onOpen(r)}>
                        {name}
                      </button>
                    )}
                    <span className="next-meta">
                      <span className="keep-line"><Num>{r.partySize}</Num> pers</span>
                      {sample ? <span>{tableNames(r.tableIds, SAMPLE_TABLE_LABELS)}</span> : <TableLinks ids={r.tableIds} labels={labelsFor(r)} date={r.date} />}
                      {late >= 5 && <span className={`status-badge ${late >= 15 ? 'noshow' : 'waiting'}`}>Sen {late} min</span>}
                      {r.status === 'pending' && <span className={`status-badge ${statusClass(r)}`}>{statusLabel(r)}</span>}
                    </span>
                  </div>
                  {r.status === 'reserved' && !sample && (
                    <button
                      type="button"
                      className="btn outline square next-arrive"
                      disabled={busy}
                      aria-label={`Anlänt: ${name} ${r.startTime}`}
                      onClick={() => onArrive(r)}
                    >
                      <Icon name="check" size={18} /> {arriving === r.reservationId ? 'Sparar…' : 'Anlänt'}
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
        )
      ) : null}
      {next && next.rows.length > SHOWN && (
        <Link className="card-link" to="/bokningar">
          + <Num>{next.rows.length - SHOWN}</Num> till
        </Link>
      )}
      {children}
    </section>
  )
}
