import { RowActions } from '../../shared/RowActions'
import { Num } from '../../shared/motion/Num'
import { Slot } from '../../shared/slots'
import { allergenText } from './data'
import type { Dish } from './data'
import { dishStatus, dishStatusLabel, effectiveActive } from './schedule'
import type { DishStatus } from './schedule'
import { DishThumb } from './DishThumb'
import { effectiveServing, servingLabel } from './serving'
import type { ServingPeriod } from './serving'
import { isRowOpenKey, shouldOpenRow } from './rowClick'

const STATUS_BADGE: Record<DishStatus, string> = {
  active: 'reserved',
  resting: 'waiting',
  scheduled: 'arrived',
  expired: 'waiting',
  off: 'cancelled-free',
}

/**
 * En rad i menylistan. Hela raden öppnar redigeringen (som Redigera), med
 * tangentbordet också (Tab till raden, Enter). Reglaget, knapparna och
 * bilden gör bara sitt eget: vilket klick som räknas avgörs av
 * shouldOpenRow, så inga knappar ligger inuti andra knappar.
 */
export function DishRow({
  dish,
  index,
  now,
  timeZone,
  canEdit,
  busy,
  locationId,
  onOpen,
  onToggle,
  onPause,
  onDelete,
  onPreview,
  categoryServing,
  added = false,
}: {
  dish: Dish
  /** Nyss tillagd: raden lyser en kort stund. */
  added?: boolean
  /** Kategorins serveringstider: gäller när rätten saknar egna. */
  categoryServing?: ServingPeriod[] | null
  index: number
  now: Date
  timeZone: string
  canEdit: boolean
  busy: boolean
  locationId: string | null
  onOpen: (dish: Dish) => void
  onToggle: (dish: Dish) => void
  /** Ändra en pågående paus (statustexten "Av till ..."). */
  onPause?: (dish: Dish) => void
  onDelete: (dish: Dish) => void
  onPreview: (dish: Dish) => void
}) {
  const serving = effectiveServing(dish.serving, categoryServing)
  const timed = { ...dish, serving }
  const status = dishStatus(timed, now, timeZone)
  const hours = servingLabel(serving)
  const allergens = allergenText(dish)
  return (
    <tr
      className={[canEdit && 'dish-row', added && 'is-new'].filter(Boolean).join(' ') || undefined}
      data-dish={dish.id}
      tabIndex={canEdit ? 0 : undefined}
      aria-label={canEdit ? `${dish.name}, öppna för att redigera` : undefined}
      data-help={index === 0 ? 'meny:rad' : undefined}
      onClick={(e) => {
        if (canEdit && !busy && shouldOpenRow(e.target, e.currentTarget)) onOpen(dish)
      }}
      onKeyDown={(e) => {
        if (canEdit && !busy && isRowOpenKey(e)) {
          e.preventDefault()
          onOpen(dish)
        }
      }}
    >
      <td className="dish-cell-image">
        <DishThumb name={dish.name} image={dish.image} imageFocus={dish.imageFocus} onPreview={() => onPreview(dish)} />
      </td>
      <td className="cell-strong">
        {dish.name}
        {dish.description && <div className="cell-muted">{dish.description}</div>}
        {hours && <div className="dish-hours">{hours}</div>}
        <div className={allergens ? 'dish-allergy' : 'dish-allergy is-missing'}>{allergens ?? 'Allergener saknas'}</div>
      </td>
      <td className="cell-price">
        <Num>{`${dish.price} kr`}</Num>
      </td>
      <td className="dish-cell-status">
        <span className="dish-status">
          <button
            type="button"
            role="switch"
            data-tour={index === 0 ? 'menu-row-toggle' : undefined}
            data-help="meny:status"
            aria-checked={status !== 'expired' && effectiveActive(dish, now)}
            aria-label={`${dish.name} aktiv`}
            className="switch"
            disabled={!canEdit || busy}
            // Utgången: rätten syns inte för gäster, så växeln är av. Den kan inte slås på
            // förrän slutdatumet ändrats, så ett klick öppnar redigeringen.
            onClick={() => (status === 'expired' ? onOpen(dish) : onToggle(dish))}
          />
          <span className={`status-badge ${STATUS_BADGE[status]}`}>
            {status === 'off' && canEdit && onPause ? (
              <button type="button" className="link-action dish-pause-link" disabled={busy} onClick={() => onPause(dish)}>
                {dishStatusLabel(timed, now, timeZone)}
              </button>
            ) : (
              dishStatusLabel(timed, now, timeZone)
            )}
          </span>
        </span>
      </td>
      <td className="right">
        <RowActions label="Åtgärder för rätten" menu="always" tour={index === 0 ? 'menu-row-actions' : undefined}>
          <button
            type="button"
            className="row-action"
            disabled={!canEdit || busy}
            onClick={() => onOpen(dish)}
          >
            Redigera
          </button>
          {locationId && <Slot id="meny.dish.share" props={{ locationId, menuItemId: dish.id }} />}
          <span className="meny-menu-line" role="separator" />
          <button
            type="button"
            className="row-action danger"
            disabled={!canEdit || busy}
            onClick={() => onDelete(dish)}
          >
            Radera
          </button>
        </RowActions>
      </td>
    </tr>
  )
}
