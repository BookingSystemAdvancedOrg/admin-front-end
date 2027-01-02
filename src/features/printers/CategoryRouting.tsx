import { useCallback, useEffect, useState } from 'react'
import { NO_TICKET, printErrorText, saveCategoryRouting } from '../bestallningar/printApi'
import type { Printer, TicketRouting } from '../bestallningar/printApi'
import type { MenuCategoryEntry } from '../meny/data'
import { listMenuItems, updateMenuItem } from '../meny/menuApi'
import type { MenuItem } from '../meny/menuApi'
import { ErrorNote } from '../../shared/ErrorNote'
import { Icon } from '../../shared/Icon'
import { InfoTooltip } from '../../shared/InfoTooltip'
import { categoryStation, dishStation, stationLabel } from './kinds'
import { SendTo } from './SendTo'
import './printers.css'

/**
 * "Vad skickas vart?": varje menykategori med ett chip per skrivare.
 * Ett tryck sparar direkt (busy-strimman och klicket kommer av sig själva),
 * bongen flyger till skrivarens kort. Ett fel visar raden som den var.
 *
 * En rätt med eget val i Meny vinner över kategorin. Ägaren ser dem under
 * kategorin (annars ser det ut som att allt går till köket) och kan låta
 * dem följa kategorin med ett tryck.
 */
export function CategoryRouting({
  locationId,
  routing,
  categories,
  canEdit,
  onSaved,
}: {
  locationId: string
  routing: TicketRouting
  devices?: Printer[]
  categories: MenuCategoryEntry[]
  canEdit: boolean
  onSaved: (routing: TicketRouting) => void
}) {
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState<Record<string, string>>({})

  const [dishes, setDishes] = useState<MenuItem[]>([])
  const [fixing, setFixing] = useState<string | null>(null)

  // Utan rätterna (fel, ingen behörighet) fungerar valen ändå.
  const loadDishes = useCallback(() => listMenuItems(locationId).then(setDishes).catch(() => undefined), [locationId])
  useEffect(() => {
    if (canEdit) void loadDishes()
  }, [canEdit, loadDishes])

  const nameOf = (stationId: string | null) => {
    const station = routing.stations.find((s) => s.stationId === stationId)
    return station ? stationLabel(station) : 'Ingen bong'
  }

  /** Rätterna som går någon annanstans än sin kategori, per ställe. */
  function exceptions(c: MenuCategoryEntry, target: string | null): { to: string; dishes: MenuItem[] }[] {
    const groups = new Map<string, MenuItem[]>()
    for (const d of dishes) {
      if (d.category !== c.categoryId || !d.station) continue
      const to = dishStation(routing, d.station, c.categoryId, d.alcohol === true, c.name)
      if (to !== target) groups.set(nameOf(to), [...(groups.get(nameOf(to)) ?? []), d])
    }
    return [...groups].map(([to, list]) => ({ to, dishes: list }))
  }

  async function follow(categoryId: string, list: MenuItem[]) {
    setError(null)
    setFixing(categoryId)
    try {
      await Promise.all(list.map((d) => updateMenuItem(locationId, d.menuItemId, { station: null }, d.updatedAt)))
    } catch (err) {
      setError(printErrorText(err))
    } finally {
      await loadDishes()
      setFixing(null)
    }
  }

  async function choose(categoryId: string, next: string) {
    setError(null)
    setPending((p) => ({ ...p, [categoryId]: next }))
    try {
      onSaved(await saveCategoryRouting(locationId, { [categoryId]: next }))
    } catch (err) {
      setError(printErrorText(err))
    } finally {
      setPending((p) => {
        const rest = { ...p }
        delete rest[categoryId]
        return rest
      })
    }
  }

  return (
    <div className="cat-routing">
      <p className="title-info cat-routing-tables">
        <span className="cell-muted">Bordsbeställningar</span>
        <InfoTooltip label="Bordsbeställningar">Bordsbeställningar följer samma val.</InfoTooltip>
      </p>
      <ul className="cat-routing-list" aria-label="Kategorier">
        {categories.map((c) => {
          const value = pending[c.categoryId] ?? categoryStation(routing, c.categoryId, c.name) ?? NO_TICKET
          const own = canEdit ? exceptions(c, value === NO_TICKET ? null : value) : []
          return (
            <li key={c.categoryId} className="cat-routing-row">
              <span className="cat-routing-name">{c.name}</span>
              <SendTo label={`${c.name} skickas till`} stations={routing.stations} value={value} compact
                disabled={!canEdit} onChange={(next) => void choose(c.categoryId, next)} />
              {own.length > 0 && (
                <div className="cat-routing-own" role="group" aria-label={`Egna val i ${c.name}`}>
                  <Icon name="printer" size={18} />
                  <span>
                    {own.map((g) => (
                      <span key={g.to} className="cat-routing-own-line">
                        <strong>{g.to}:</strong> {g.dishes.map((d) => d.name).join(', ')}
                      </span>
                    ))}
                  </span>
                  <button type="button" className="btn primary square" disabled={fixing !== null}
                    onClick={() => void follow(c.categoryId, own.flatMap((g) => g.dishes))}>
                    Ändra till {value === NO_TICKET ? 'Ingen bong' : nameOf(value)}
                  </button>
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <ErrorNote text={error} />
    </div>
  )
}
