import { Icon } from './Icon'
import './emptyReceipt.css'

/**
 * Tomt läge: ett litet kvitto (termopapper, rivet nederkant, mono) med en
 * etikett och en åtgärd. Tomt är inget fel: det här visas i stället för
 * tabellhuvuden utan rader. Kvittot matas ut en gång (320 ms, --e-out).
 */
export function EmptyReceipt({
  label,
  action,
  onAction,
}: {
  label: string
  action?: string
  onAction?: () => void
}) {
  return (
    <div className="empty-receipt" role="status">
      <div className="empty-receipt-paper">
        <div className="empty-receipt-slip">
          <span className="empty-receipt-rule" aria-hidden="true" />
          <p className="empty-receipt-label">{label}</p>
          <span className="empty-receipt-rule" aria-hidden="true" />
        </div>
      </div>
      {action && onAction && (
        <button type="button" className="btn primary square empty-receipt-action" onClick={onAction}>
          <Icon name="plus" size={18} /> {action}
        </button>
      )}
    </div>
  )
}
