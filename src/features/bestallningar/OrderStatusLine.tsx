import { Select } from '../../shared/Select'
import { clock, closedText } from './ordersApi'
import type { OrderingState } from './ordersApi'

const PAUSE_CHOICES = [15, 30, 60, 120]

/** "Pausa": den märkta listan ligger genomskinlig över det som syns, så att hela raden är knappen. */
export function PauseSelect({ onPause }: { onPause: (minutes: number) => void }) {
  return (
    <Select
      className="orders-pause-select"
      aria-label="Pausa beställningar"
      value=""
      onChange={(e) => e.target.value && onPause(Number(e.target.value))}
    >
      <option value="">Ingen paus</option>
      {PAUSE_CHOICES.map((m) => (
        <option key={m} value={m}>
          Pausa {m} min
        </option>
      ))}
    </Select>
  )
}

/** Läget för onlinebeställningar: en rad, ett tryck pausar eller öppnar igen. */
export function OrderStatusLine({ ordering, onPause }: { ordering: OrderingState; onPause: (minutes: number) => void }) {
  if (ordering.open) {
    const till = ordering.lastOrderAt ?? ordering.closesAt
    return (
      <div className="orders-status" data-tour="orders-pause" data-help="bestallningar:pausa">
        <span className="orders-status-dot" aria-hidden="true" />
        <span className="orders-status-text" role="status">
          {['Öppet', ordering.prepMinutes ? `ca ${ordering.prepMinutes} min` : '', till ? `till ${till}` : '']
            .filter(Boolean)
            .join(' · ')}
        </span>
        <span className="orders-status-action" aria-hidden="true">Pausa</span>
        <PauseSelect onPause={onPause} />
      </div>
    )
  }
  if (ordering.reason === 'paused') {
    const until = clock(ordering.pausedUntil)
    return (
      <div data-tour="orders-pause" data-help="bestallningar:pausa">
        <button type="button" className="orders-status orders-status--paused" onClick={() => onPause(0)}>
          <span className="orders-status-dot" aria-hidden="true" />
          <span className="orders-status-text">{until ? `Pausad till ${until}` : 'Pausad'}</span>
          <span className="orders-status-action">Öppna igen</span>
        </button>
      </div>
    )
  }
  return (
    <p className="orders-banner" role="status" data-tour="orders-pause" data-help="bestallningar:pausa">
      {closedText(ordering)}
    </p>
  )
}
