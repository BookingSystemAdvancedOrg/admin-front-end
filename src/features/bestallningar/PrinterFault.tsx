import { useEffect, useState } from 'react'
import { Link, useInRouterContext } from 'react-router-dom'
import { Icon } from '../../shared/Icon'
import { InfoTooltip } from '../../shared/InfoTooltip'
import { useTenant } from '../../shared/tenant'
import { getPrintStatus, printFault } from './printApi'
import type { PrintStatus } from './printApi'
import './bestallningar.css'

const EVERY_MS = 30_000

/**
 * Röd rad när köket inte får sina bongar. Får `status` av sidan, eller hämtar
 * själv var 30:e sekund för `locationId` (senast kända värde står kvar vid fel).
 */
export function PrinterFault({ status, locationId, onShowTickets }: {
  status?: PrintStatus | null
  locationId?: string | null
  /** null = bongarna syns redan (köksskärmen): ingen knapp. */
  onShowTickets?: (() => void) | null
}) {
  const [own, setOwn] = useState<PrintStatus | null>(null)
  const fetches = status === undefined && Boolean(locationId)
  useEffect(() => {
    if (!fetches || !locationId) return
    let gone = false
    const load = () => void getPrintStatus(locationId).then((s) => !gone && setOwn(s), () => undefined)
    load()
    const timer = window.setInterval(load, EVERY_MS)
    return () => {
      gone = true
      window.clearInterval(timer)
    }
  }, [fetches, locationId])

  const inRouter = useInRouterContext()
  const isOwner = useTenant().tenant?.role === 'owner_user'
  const fault = printFault(status === undefined ? own : status)
  return (
    <>
      {/* Samma text så länge felet står: läses upp en gång, inte när antalet eller rubriken ändras. */}
      <p className="sr-only" aria-live="assertive">{fault ? 'Skrivarfel i köket' : ''}</p>
      {fault && (
        <div className="printer-fault" role="group" aria-label="Skrivarfel">
          <p className="printer-fault-text">
            <Icon name="printer" size={22} />
            <span>{fault.text}</span>
            <InfoTooltip label="Skrivaren">
              Kolla ström, papper och nätverk. Bongarna finns på Köksskärm.
              {fault.offline.length ? ` Svarar inte: ${fault.offline.join(', ')}.` : ''}
            </InfoTooltip>
          </p>
          <div className="printer-fault-actions">
            {onShowTickets ? (
              <button type="button" className="btn outline square" onClick={onShowTickets}>Visa bongar</button>
            ) : inRouter && onShowTickets === undefined ? (
              <Link className="btn outline square" to="/bestallningar?vy=kok">Visa bongar</Link>
            ) : null}
            {isOwner && inRouter && <Link className="btn outline square" to="/installningar#skrivare">Skrivare</Link>}
          </div>
        </div>
      )}
    </>
  )
}
