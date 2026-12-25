import { useEffect, useState } from 'react'
import { useTenant } from '../../shared/tenant'
import ModalOverlay from '../../shared/ModalOverlay'
import { useModalFocus } from '../../shared/useModalFocus'
import { useEscape } from '../../shared/useEscape'
import { ErrorNote } from '../../shared/ErrorNote'
import { SkelRows } from '../../shared/Skeleton'
import { errorText } from '../../shared/errors'
import { listMenuItems, menuImageUrl, type MenuItem } from '../meny/menuApi'

/** "Välj rätt": menyns foton. Alkohol delas inte, och utan bild finns inget att lägga upp. */
export default function DishPicker({ busy, onPick, onClose }: {
  busy: boolean; onPick: (locationId: string, menuItemId: string) => void; onClose: () => void
}) {
  const { locationId } = useTenant()
  const dialogRef = useModalFocus()
  const [items, setItems] = useState<MenuItem[] | null>(null)
  const [query, setQuery] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEscape(onClose, !busy)

  useEffect(() => {
    if (!locationId) return
    let cancelled = false
    listMenuItems(locationId)
      .then((i) => !cancelled && setItems(i))
      .catch((err: unknown) => !cancelled && setError(errorText(err, 'Menyn kunde inte visas.')))
    return () => {
      cancelled = true
    }
  }, [locationId, attempt])

  const q = query.trim().toLocaleLowerCase('sv')
  const shown = (items ?? []).filter((i) => i.name.toLocaleLowerCase('sv').includes(q))

  return (
    <ModalOverlay onPointerDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div ref={dialogRef} className="modal inlagg-picker" role="dialog" aria-modal="true" aria-label="Välj rätt">
        <h2>Välj rätt</h2>
        <input type="search" className="inlagg-search" aria-label="Sök rätt" placeholder="Sök rätt" autoComplete="off"
          value={query} onChange={(e) => setQuery(e.target.value)} />
        <ErrorNote text={error} onRetry={() => { setError(null); setAttempt((n) => n + 1) }} />
        {items === null && !error && <SkelRows n={4} cols={3} />}
        {items !== null && !shown.length && <p className="cell-muted">{items.length ? 'Inga träffar.' : 'Inga rätter på menyn än.'}</p>}
        <ul className="inlagg-dishes">
          {shown.map((i) => {
            const why = i.alcohol ? 'Alkohol' : !i.imageKey ? 'Ingen bild' : null
            const image = menuImageUrl(i.imageKey)
            return (
              <li key={i.menuItemId}>
                <button type="button" className="inlagg-dish" disabled={busy || why !== null}
                  onClick={() => onPick(locationId!, i.menuItemId)}>
                  {image ? <img src={image} alt="" loading="lazy" /> : <span className="inlagg-noimage" aria-hidden="true" />}
                  <span className="inlagg-dish-name">{i.name}</span>
                  {why && <span className="inlagg-dish-why">{why}</span>}
                </button>
              </li>
            )
          })}
        </ul>
        <div className="modal-actions modal-actions--pinned">
          <button type="button" className="btn outline square" onClick={onClose} disabled={busy}>Avbryt</button>
        </div>
      </div>
    </ModalOverlay>
  )
}
