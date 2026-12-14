import { Link } from 'react-router-dom'
import { Icon } from './Icon'
import { orderTable, removedSuffix, tableNames, tablesText, tableTitle } from './tables'
import { useFeatureOn } from './tenant'

/** Adressen till bordskartan med bokningens bord markerade (Bokningar, Ny bokning). */
export function tableHref(tableIds: string | string[], date?: string): string {
  const ids = Array.isArray(tableIds) ? tableIds : [tableIds]
  const q = new URLSearchParams({ bord: ids.join(',') })
  if (date) q.set('datum', date)
  return `/bokningar/ny?${q.toString()}`
}

/** "3", "3 + 4", "3, 4 + 7": bordens nummer så som gästerna ser dem. */
function joined(labels: string[], last = ' + '): string {
  if (labels.length <= 1) return labels.join('')
  return `${labels.slice(0, -1).join(', ')}${last}${labels[labels.length - 1]}`
}

/**
 * Bokningens bord som en knapp: "Bord 3" eller "Bord 3 + 4". Ett tryck
 * öppnar bordskartan med alla bokningens bord markerade. Numren är desamma
 * som gästerna ser (shared/tables.ts); bordens id visas aldrig. Innan
 * namnen hämtats står "Ett bord" utan knapp; ett bord som inte finns i den
 * gällande ritningen blir "borttaget bord".
 */
export function TableLinks({
  ids,
  labels,
  date,
}: {
  ids: string[]
  labels: Map<string, string> | null
  date?: string
}) {
  if (ids.length === 0) return <>-</>
  if (!labels) return <>{tableNames(ids, null)}</>
  const known = ids.filter((id) => labels.has(id))
  if (known.length < ids.length) {
    if (known.length === 0) return <>{tableNames(ids, labels)}</>
    return (
      <>
        <TableLinks ids={known} labels={labels} date={date} />
        {removedSuffix(ids.length - known.length)}
      </>
    )
  }
  // Ordet Bord en gång före numren; ett eget namn ("Bar") står som det heter.
  const names = known.map((id) => labels.get(id)!)
  const text = tablesText(names, (p) => joined(p))
  // Namnet börjar med den synliga texten (WCAG 2.5.3): röststyrning säger "Bord 3 + 4".
  return (
    <Link
      className="table-chip-link"
      to={tableHref(known, date)}
      aria-label={`${text}, visa i bordskartan`}
      title="Visa i bordskartan"
      onClick={(e) => e.stopPropagation()}
    >
      <Icon name={known.length > 1 ? 'table-square' : 'table-round'} size={14} />
      <span>{text}</span>
    </Link>
  )
}

/**
 * En bordsbeställnings bord som en knapp: "Bord 3" med samma nummer som i
 * Layout. Ett tryck öppnar bordskartan (Ny bokning) för beställningens dag med bordet
 * markerat, så personalen ser vart maten ska. Utan bord i ritningen står
 * namnet som text, och utan bokningar i planen (Ny bokning finns inte då).
 */
export function OrderTableLink({
  tableId,
  tableLabel,
  labels,
  date,
  className,
  iconSize = 16,
}: {
  tableId?: string
  tableLabel?: string
  labels: Map<string, string> | null
  date?: string
  className?: string
  iconSize?: number
}) {
  const canBook = useFeatureOn('reservations')
  const table = orderTable(tableId, tableLabel, labels)
  const text = tableTitle(table.label)
  if (!table.id || !canBook) return <span className={className}>{text}</span>
  return (
    <Link
      className={`table-chip-link${className ? ` ${className}` : ''}`}
      to={tableHref(table.id, date)}
      aria-label={`${text}, visa i bordskartan`}
      title="Visa i bordskartan"
      onClick={(e) => e.stopPropagation()}
    >
      <Icon name="table-round" size={iconSize} />
      <span>{text}</span>
    </Link>
  )
}
