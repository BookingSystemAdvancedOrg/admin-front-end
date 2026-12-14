import { Segmented } from '../../shared/Segmented'
import type { Floor } from './data'

/** Hur ett bord ritas och vad ett tryck (eller Enter/mellanslag) gör. */
export interface TableView {
  /** Läget som klass (is-free, is-full ...); is-full och is-loading tar inte emot tryck på träffytan. */
  state: string
  selected: boolean
  /** Fler klasser efter de vanliga, med inledande mellanslag (" is-focus"). */
  extra?: string
  /** Går att nå med tabb. */
  focusable: boolean
  disabled: boolean
  /** Hela namnet för skärmläsare: "Bord 3, 4 pl, ledigt". */
  name: string
  onPick: () => void
}

/**
 * Våningsflikarna ovanför kartan. En våning med något av `markIds` (bokningens
 * eller de valda borden) får klassen `markClass` (en prick i fliken) och
 * `markText` för skärmläsare.
 */
export function FloorTabs({
  floors,
  activeId,
  onPick,
  className = 'floor-tabs',
  markIds = [],
  markClass = 'has-linked',
  markText,
}: {
  floors: Floor[]
  activeId: string
  onPick: (id: string) => void
  className?: string
  markIds?: string[]
  markClass?: string
  markText?: string
}) {
  return (
    <Segmented
      className={className}
      label="Våning"
      value={activeId}
      onChange={onPick}
      options={floors.map((f) => {
        const marked = f.tables.some((t) => markIds.includes(t.id))
        return {
          value: f.id,
          className: marked ? markClass : undefined,
          label: (
            <>
              {f.name}
              {marked && markText && <span className="sr-only">{`, ${markText}`}</span>}
            </>
          ),
        }
      })}
    />
  )
}
