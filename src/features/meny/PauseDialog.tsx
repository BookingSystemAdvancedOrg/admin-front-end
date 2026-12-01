import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import ModalOverlay from '../../shared/ModalOverlay'
import { ErrorNote } from '../../shared/ErrorNote'
import { errorText } from '../../shared/errors'
import { PauseOptions } from './PauseOptions'
import { pausePresetOf, resolvePause, utcToZonedInput } from './schedule'
import type { PauseChoice } from './schedule'
import './pauseDialog.css'

/**
 * "Avaktivera till": hur länge en rätt är av. Tills vidare är förvalt; resten
 * av dagen och i morgon slutar 05:00 (restaurangen har öppet efter midnatt).
 * Spara går mot API:t; misslyckas det stannar rutan med felet och samma knapp
 * försöker igen. Öppnad från statustexten ("Av till 3 dec 14:00") är valet
 * det sparade och knappen heter Spara.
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
  const boxRef = useRef<HTMLDivElement>(null)
  const onCancelRef = useRef(onCancel)
  onCancelRef.current = onCancel

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    boxRef.current?.querySelector<HTMLElement>('[role="radio"][tabindex="0"]')?.focus()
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

  // "Nu" läses vid varje val, så en ruta som stått öppen en stund räknar från nu.
  const now = new Date()
  const { until, error: invalid } = resolvePause(choice, now, timeZone)
  const canSave = !busy && until !== undefined && !invalid && !(choice.preset === 'custom' && !choice.custom)

  async function save() {
    if (busyRef.current) return
    const fresh = resolvePause(choice, new Date(), timeZone)
    if (fresh.until === undefined || fresh.error) return
    busyRef.current = true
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
        <h2 id={`${id}-title`}>{dishName}</h2>
        <PauseOptions value={choice} onChange={setChoice} now={now} timeZone={timeZone} disabled={busy} />
        {error && <ErrorNote text={error} onRetry={() => void save()} />}
        <div className="modal-actions">
          <button type="button" className="btn outline square" disabled={busy} onClick={onCancel}>
            Avbryt
          </button>
          <button type="button" className="btn primary square" disabled={!canSave} onClick={() => void save()}>
            {edit ? 'Spara' : 'Avaktivera'}
          </button>
        </div>
      </div>
    </ModalOverlay>
  )
}
