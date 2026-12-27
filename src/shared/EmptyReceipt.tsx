import { Icon } from './Icon'
import './emptyReceipt.css'

/**
 * Tomt läge: en centrerad rad och en åtgärd. Tomt är inget fel: det här visas
 * i stället för tabellhuvuden utan rader.
 */
export function EmptyReceipt({
  label,
  action,
  onAction,
  live = true,
}: {
  label: string
  action?: string
  onAction?: () => void
  /** false på en sida som redan har ett eget meddelande att läsa upp (köksskärmen). */
  live?: boolean
}) {
  return (
    <div className="empty-receipt" role={live ? 'status' : undefined}>
      <p className="empty-receipt-label">{label}</p>
      {action && onAction && (
        <button type="button" className="btn primary square empty-receipt-action" onClick={onAction}>
          <Icon name="plus" size={18} /> {action}
        </button>
      )}
    </div>
  )
}
