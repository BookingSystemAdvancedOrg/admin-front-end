import { Icon } from '../../../shared/Icon'
import { tableTitle } from '../../../shared/tables'
import { readyLabel } from '../tables-board/tabState'
import { READY_FOOD_TEXT, seatedGuest } from './tableState'
import type { Course, TableState } from './types'

/** The chips above the map (and above Kort): food on the pass, then the guests waiting to order. */
export function WaitingChips({ food = [], waiting, onPick }: {
  food?: { table: TableState; course: Course }[]
  waiting: TableState[]
  onPick: (table: TableState) => void
}) {
  if (food.length === 0 && waiting.length === 0) return null
  return (
    <div className={`to-waiting${food.length ? ' has-food' : ''}`} role="group" aria-label={food.length ? READY_FOOD_TEXT : 'Redo att beställa'}>
      {food.map(({ table: t, course }) => (
        <button key={`${t.tableId}-${course}`} type="button" className="to-waiting-guest to-waiting-klar" onClick={() => onPick(t)}>
          <Icon name="check" size={18} /> {tableTitle(t.label)} · {readyLabel(course)}
        </button>
      ))}
      {waiting.map((t) => (
        <button key={t.tableId} type="button" className="to-waiting-guest" data-ticket={t.tableId} onClick={() => onPick(t)}>
          <span className="to-waiting-name">{seatedGuest(t)!.name || 'Gäst'}</span>
          <span className="to-waiting-table">{tableTitle(t.label)}</span>
        </button>
      ))}
    </div>
  )
}
