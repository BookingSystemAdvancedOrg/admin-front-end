import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import ModalOverlay from '../../shared/ModalOverlay'
import { ErrorNote } from '../../shared/ErrorNote'
import { errorText } from '../../shared/errors'
import { customStart, PauseCustom, PauseOptions } from './PauseOptions'
import { pauseEndLabel, pausePresetOf, resolvePause, utcToZonedInput } from './schedule'
import type { PauseChoice, PausePreset } from './schedule'
import './pauseDialog.css'

/**
 * Stäng av en rätt: varje rad sparar direkt och säger när rätten är på igen
 * (resten av dagen och i morgon slutar 05:00, restaurangen har öppet efter
 * midnatt). Bara ett eget datum har en knapp. Misslyckas sparningen stannar
 * rutan med felet och Försök igen. Öppnad från statustexten ("Av till 3 dec
 * 14:00") är valet det sparade, som radioval med Spara.
 */
export function PauseDialog({
  dishName,
  inactiveUntil = null,
  edit = false,
  timeZone,
  onSave,
  onCancel,
}: {
  dishName: string
  /** Sparad paus (UTC) när rutan öppnas för att ändra den. */
  inactiveUntil?: string | null
  edit?: boolean
  timeZone: string
  /** Sparar; kastar vid fel. */
  onSave: (until: string | null) => Promise<void>
  onCancel: () => void
}) {
  const id = useId()
  const [openedAt] = useState(() => new Date())
  const [choice, setChoice] = useState<PauseChoice>(() => {
    const preset = pausePresetOf(inactiveUntil, openedAt, timeZone)
    return { preset, custom: preset === 'custom' ? utcToZonedInput(inactiveUntil, timeZone) : '' }
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busyRef = useRef(false)
  /** Valet som sparas eller senast försöktes (raden visar Sparar, Försök igen gör om det). */
  const [tapped, setTapped] = useState<PauseChoice | null>(null)
  const [customOpen, setCustomOpen] = useState(false)
  const boxRef = useRef<HTMLDivElement>(null)
  const onCancelRef = useRef(onCancel)
  onCancelRef.current = onCancel

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    boxRef.current?.querySelector<HTMLElement>('[role="radio"][tabindex="0"], .pause-row')?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopImmediatePropagation()
      if (!busyRef.current) onCancelRef.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      opener?.focus()
    }
  }, [])

  function trapTab(e: ReactKeyboardEvent) {
    if (e.key !== 'Tab' || !boxRef.current) return
    const items = [...boxRef.current.querySelectorAll<HTMLElement>('button:not(:disabled):not([tabindex="-1"]), input:not(:disabled)')]
    const first = items[0]
    const last = items[items.length - 1]
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last?.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first?.focus()
    }
  }

  // Raderna var avstängda under sparningen och tappade fokus: tillbaka in i rutan, till Försök igen.
  useEffect(() => {
    if (error) boxRef.current?.querySelector<HTMLElement>('.error-note button')?.focus()
  }, [error])

  /** Ett nytt val: det gamla felet och dess Försök igen gäller inte längre. */
  function choose(next: PauseChoice) {
    setError(null)
    setChoice(next)
  }

  // "Nu" läses vid varje val, så en ruta som stått öppen en stund räknar från nu.
  const now = new Date()
  const { until, error: invalid } = resolvePause(choice, now, timeZone)
  const canSave = !busy && until !== undefined && !invalid && !(choice.preset === 'custom' && !choice.custom)

  async function save(picked: PauseChoice = choice) {
    if (busyRef.current) return
    const fresh = resolvePause(picked, new Date(), timeZone)
    if (fresh.until === undefined || fresh.error) return
    busyRef.current = true
    setTapped(picked)
    setBusy(true)
    setError(null)
    try {
      await onSave(fresh.until)
    } catch (err) {
      setError(errorText(err, 'Pausen sparades inte.'))
      busyRef.current = false
      setBusy(false)
    }
  }

  const rows: { preset: PausePreset; label: string; sub?: string }[] = [
    { preset: 'rest', label: 'Resten av dagen' },
    { preset: 'tomorrow', label: 'Hela morgondagen' },
    { preset: 'forever', label: 'Tills vidare', sub: 'tills du slår på' },
  ]
  const endOf = (preset: PausePreset) => {
    const end = resolvePause({ preset, custom: '' }, now, timeZone).until
    return end ? `på igen ${pauseEndLabel(end, now, timeZone)}` : ''
  }

  return (
    <ModalOverlay onPointerDown={(e) => e.target === e.currentTarget && !busyRef.current && onCancel()}>
      <div
        ref={boxRef}
        className="modal modal--confirm pause-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        onKeyDown={trapTab}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <h2 id={`${id}-title`}>{edit ? dishName : `Stäng av ${dishName}`}</h2>
        {edit ? (
          <PauseOptions value={choice} onChange={choose} now={now} timeZone={timeZone} disabled={busy} />
        ) : (
          <div className="pause-list">
            {rows.map((r) => {
              const mine = busy && tapped?.preset === r.preset
              return (
                <button
                  key={r.preset}
                  type="button"
                  className="pause-row"
                  disabled={busy}
                  aria-busy={mine || undefined}
                  onClick={() => void save({ preset: r.preset, custom: '' })}
                >
                  <span className="pause-row-label">{r.label}</span>{' '}
                  <span className="pause-row-sub">{mine ? 'Sparar…' : r.sub ?? endOf(r.preset)}</span>
                </button>
              )
            })}
            <button
              type="button"
              className="pause-row"
              disabled={busy}
              aria-expanded={customOpen}
              onClick={() => {
                setCustomOpen((v) => !v)
                choose({ preset: 'custom', custom: choice.custom || customStart(now, timeZone) })
              }}
            >
              <span className="pause-row-label">Välj datum och tid</span>
            </button>
            {customOpen && <PauseCustom value={choice} onChange={choose} now={now} timeZone={timeZone} disabled={busy} />}
          </div>
        )}
        {error && <ErrorNote text={error} alwaysRetry onRetry={() => void save(tapped ?? choice)} />}
        <div className="modal-actions">
          <button type="button" className="btn outline square" disabled={busy} onClick={onCancel}>
            Avbryt
          </button>
          {(edit || customOpen) && (
            <button type="button" className="btn primary square" disabled={!canSave} onClick={() => void save()}>
              {busy ? 'Sparar…' : edit ? 'Spara' : 'Stäng av'}
            </button>
          )}
        </div>
      </div>
    </ModalOverlay>
  )
}
