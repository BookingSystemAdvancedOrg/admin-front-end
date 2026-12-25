import { useEffect, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { Select } from '../../shared/Select'
import { MAIN_PRESETS, MORE_PRESETS, PRESETS, presetRange } from './insights'
import type { PresetId } from './insights'
import { rangeLabel, shortDate } from './stats'

/**
 * Periodraden. Datorn: en rad med de vanliga perioderna, Mer, Filter och
 * Ladda ner. Under 1025 px: perioden som en rullista (fäst överst på
 * telefonen), sedan Plats, Filter och Ladda ner.
 */

const COMPACT = '(max-width: 1024px)'

export function useCompact(): boolean {
  return useSyncExternalStore(
    (changed) => {
      const q = window.matchMedia(COMPACT)
      q.addEventListener('change', changed)
      return () => q.removeEventListener('change', changed)
    },
    () => window.matchMedia(COMPACT).matches,
  )
}

/** Höjden på det som redan sitter fast överst, så att periodraden stannar under. */
function useStickyTop(): number {
  const [top, setTop] = useState(0)
  useEffect(() => {
    const measure = () => {
      let at = 0
      for (const el of document.querySelectorAll<HTMLElement>('.admin-mobilebar, .admin-topbar')) {
        const css = getComputedStyle(el)
        if (css.position === 'sticky' || css.position === 'fixed') at = Math.max(at, (parseFloat(css.top) || 0) + el.offsetHeight)
      }
      setTop(at)
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])
  return top
}

export function PeriodBar({ preset, from, to, today, compact, onPreset, place, filterCount, filters, download }: {
  preset: PresetId
  from: string
  to: string
  today: string
  compact: boolean
  onPreset: (p: PresetId) => void
  /** Platsväljaren bredvid perioden (bara under 1025 px). */
  place: ReactNode
  filterCount: number
  filters: ReactNode
  download: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const top = useStickyTop()
  const tools = (
    <>
      <button
        type="button"
        className="sk-chip sk-filter-toggle"
        aria-expanded={open}
        aria-controls="sk-filters"
        onClick={() => setOpen((o) => !o)}
      >
        Filter{filterCount > 0 ? ` (${filterCount})` : ''}
      </button>
      {download}
    </>
  )
  const panel = open && (
    <div id="sk-filters" className="sk-filters">
      {filters}
    </div>
  )

  if (compact) {
    const dates = (id: PresetId) => {
      const r = id === 'custom' ? { from, to } : presetRange(id, today)
      return r.from === r.to ? shortDate(r.from) : rangeLabel(r.from, r.to)
    }
    return (
      <>
        <div className="sk-periodbar" style={{ top }}>
          <Select aria-label="Period" value={preset} onChange={(e) => onPreset(e.target.value as PresetId)}>
            {PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {`${p.label} · ${dates(p.id)}`}
              </option>
            ))}
          </Select>
        </div>
        <div className="sk-tools">
          {place}
          {tools}
          {panel}
        </div>
      </>
    )
  }

  const more = MORE_PRESETS.some((p) => p.id === preset)
  return (
    <div className="sk-filterbar" style={{ top }}>
      <div className="sk-chips" role="group" aria-label="Period">
        {MAIN_PRESETS.map((p) => (
          <button key={p.id} type="button" className="sk-chip" aria-pressed={preset === p.id} onClick={() => onPreset(p.id)}>
            {p.label}
          </button>
        ))}
        <Select
          aria-label="Mer"
          className={more ? 'sk-more is-on' : 'sk-more'}
          value={more ? preset : ''}
          onChange={(e) => onPreset(e.target.value as PresetId)}
        >
          <option value="" disabled>
            Mer
          </option>
          {MORE_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </Select>
      </div>
      <div className="sk-bar-tools">{tools}</div>
      {panel}
    </div>
  )
}
