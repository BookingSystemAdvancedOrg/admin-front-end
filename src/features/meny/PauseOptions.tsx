import { useId, useRef } from 'react'
import type { KeyboardEvent } from 'react'
import { DateTimeInput } from '../../shared/DateInput'
import { MAX_PAUSE_DAYS, resolvePause, utcToZonedInput } from './schedule'
import type { PauseChoice, PausePreset } from './schedule'
import './pauseDialog.css'

const OPTIONS: { value: PausePreset; label: string }[] = [
  { value: 'forever', label: 'Tills vidare' },
  { value: 'rest', label: 'Resten av dagen' },
  { value: 'tomorrow', label: 'I morgon' },
  { value: 'custom', label: 'Välj datum och tid' },
]

/**
 * Valen för hur länge en rätt är avstängd: en grupp med pilar (radiogroup),
 * och en datum- och tidsruta under det sista valet. Används i PauseDialog och
 * i redigeringen av en rätt.
 */
export function PauseOptions({
  value,
  onChange,
  now,
  timeZone,
  disabled = false,
  label = 'Avaktivera till',
}: {
  value: PauseChoice
  onChange: (next: PauseChoice) => void
  now: Date
  timeZone: string
  disabled?: boolean
  label?: string
}) {
  const id = useId()
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const { error } = resolvePause(value, now, timeZone)
  const showError = value.preset === 'custom' && error
  const set = (preset: PausePreset) => {
    // Första gången datumvalet öppnas börjar det på en timme fram, så fältet aldrig är tomt.
    const custom =
      preset === 'custom' && !value.custom
        ? utcToZonedInput(new Date(Math.ceil((now.getTime() + 3_600_000) / 900_000) * 900_000).toISOString(), timeZone)
        : value.custom
    onChange({ preset, custom })
  }

  function onKey(e: KeyboardEvent, index: number) {
    const step = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    e.preventDefault()
    const next = (index + step + OPTIONS.length) % OPTIONS.length
    set(OPTIONS[next].value)
    refs.current[next]?.focus()
  }

  return (
    <div className="pause-options">
      <span id={`${id}-label`} className="pause-label">{label}</span>
      <div role="radiogroup" aria-labelledby={`${id}-label`} className="pause-list">
        {OPTIONS.map((o, i) => {
          const on = value.preset === o.value
          return (
            <button
              key={o.value}
              ref={(el) => { refs.current[i] = el }}
              type="button"
              role="radio"
              aria-checked={on}
              tabIndex={on ? 0 : -1}
              disabled={disabled}
              className={`pause-option${on ? ' is-on' : ''}`}
              onClick={() => set(o.value)}
              onKeyDown={(e) => onKey(e, i)}
            >
              <span className="pause-dot" aria-hidden="true" />
              {o.label}
            </button>
          )
        })}
      </div>
      {value.preset === 'custom' && (
        <div className="pause-custom">
          <DateTimeInput
            value={value.custom}
            min={utcToZonedInput(now.toISOString(), timeZone)}
            max={utcToZonedInput(new Date(now.getTime() + MAX_PAUSE_DAYS * 86_400_000).toISOString(), timeZone)}
            timeLabel="Klockslag"
            aria-label="Datum"
            aria-invalid={showError ? true : undefined}
            aria-describedby={showError ? `${id}-error` : undefined}
            disabled={disabled}
            onChange={(e) => onChange({ preset: 'custom', custom: e.target.value })}
          />
          {showError && <p id={`${id}-error`} className="pause-error" role="alert">{error}</p>}
        </div>
      )}
    </div>
  )
}
