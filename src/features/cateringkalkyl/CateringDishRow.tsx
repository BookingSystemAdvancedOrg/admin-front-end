import { RowActions } from '../../shared/RowActions'
import { Num } from '../../shared/motion/Num'
import { DIETARY_LABEL } from '../catering/cateringApi'
import type { CateringDish } from '../catering/cateringApi'
import { DishThumb } from '../meny/DishThumb'
import { isRowOpenKey, shouldOpenRow } from '../meny/rowClick'
import { cateringImageUrl } from './dishImage'

const kr = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 2 })

/**
 * En rad i cateringmenyn, som menyns DishRow: bild, namn med beskrivning och
 * kost, pris per portion, Aktiv och Redigera/Radera. Hela raden öppnar
 * redigeringen (Enter också); reglaget, knapparna och bilden gör bara sitt
 * eget (shouldOpenRow). Utan ägarrätt öppnas ingenting.
 */
export function CateringDishRow({
  dish,
  canEdit,
  busy,
  onOpen,
  onToggle,
  onDelete,
  onPreview,
}: {
  dish: CateringDish
  canEdit: boolean
  busy: boolean
  onOpen: (dish: CateringDish) => void
  onToggle: (dish: CateringDish) => void
  onDelete: (dish: CateringDish) => void
  onPreview: (dish: CateringDish) => void
}) {
  const tags = dish.dietary.map((d) => DIETARY_LABEL[d]).join(' · ')
  return (
    <tr
      className={canEdit ? 'dish-row' : undefined}
      tabIndex={canEdit ? 0 : undefined}
      aria-label={canEdit ? `${dish.name}, öppna för att redigera` : undefined}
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
        <DishThumb
          name={dish.name}
          image={cateringImageUrl(dish.imageKey)}
          imageFocus={dish.imageFocus}
          onPreview={() => onPreview(dish)}
        />
      </td>
      <td className="cell-strong cm-name">
        {dish.name}
        {dish.description && <div className="cell-muted">{dish.description}</div>}
        {tags && <span className="cm-tags">{tags}</span>}
      </td>
      <td className="cell-price">
        <Num>{`${kr.format(dish.pricePerPortion)} kr`}</Num>
      </td>
      <td className="cm-status">
        <span className="dish-status">
          {canEdit && (
            <button
              type="button"
              role="switch"
              aria-checked={dish.active}
              aria-label={`${dish.name} aktiv`}
              className="switch"
              disabled={busy}
              onClick={() => onToggle(dish)}
            />
          )}
          <span className={`status-badge ${dish.active ? 'reserved' : 'cancelled-free'}`}>
            {dish.active ? 'Aktiv' : 'Inaktiv'}
          </span>
        </span>
      </td>
      {canEdit && (
        <td className="right">
          <RowActions label="Åtgärder för rätten">
            <button type="button" className="link-action" disabled={busy} onClick={() => onOpen(dish)}>
              Redigera
            </button>
            <button type="button" className="link-action danger" disabled={busy} onClick={() => onDelete(dish)}>
              Radera
            </button>
          </RowActions>
        </td>
      )}
    </tr>
  )
}
