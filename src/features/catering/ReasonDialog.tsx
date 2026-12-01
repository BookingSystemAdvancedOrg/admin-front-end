import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import ModalOverlay from '../../shared/ModalOverlay'
import { ErrorNote } from '../../shared/ErrorNote'
import { errorText } from '../../shared/errors'

/**
 * Bekräftelse med en anledning (neka förfrågan, avboka): en modal som öppnas
 * direkt när knappen trycks, så att ingen tror att det redan är gjort.
 * Fokus på Avbryt (det säkra valet); Escape, Avbryt eller klick utanför
 * stänger; Tab stannar i rutan. Misslyckas det stannar rutan kvar med felet,
 * texten bevarad och samma knapp för att försöka igen.
 */
export function ReasonDialog({
  title,
  labels,
  intro,
  reasonLabel,
  reasonRequired = false,
  confirmLabel,
  busyLabel,
  cancelLabel = 'Avbryt',
  failText,
  onConfirm,
  onClose,
}: {
  title: string
  /** Vem och när, t.ex. kundens namn och leveransdag. */
  labels?: string[]
  intro?: ReactNode
  reasonLabel: string
  reasonRequired?: boolean
  confirmLabel: string
  busyLabel: string
  cancelLabel?: string
  failText: string
  /** Kastar vid fel: rutan visar felet och ligger kvar. */
  onConfirm: (reason: string) => Promise<unknown>
  onClose: () => void
}) {
  const id = useId()
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const busyRef = useRef(false)

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    cancelRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopImmediatePropagation()
      if (!busyRef.current) onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      opener?.focus()
    }
  }, [onClose])

  function trapTab(e: ReactKeyboardEvent) {
    if (e.key !== 'Tab' || !formRef.current) return
    const items = [...formRef.current.querySelectorAll<HTMLElement>('textarea:not(:disabled), button:not(:disabled)')]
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

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busyRef.current) return
    if (reasonRequired && !reason.trim()) {
      setError(`Skriv ${reasonLabel.replace(/ \(.*\)$/, '').toLowerCase()} först.`)
      formRef.current?.querySelector<HTMLElement>('textarea')?.focus()
      return
    }
    busyRef.current = true
    setBusy(true)
    setError(null)
    try {
      await onConfirm(reason)
    } catch (err) {
      setError(errorText(err, failText))
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  return (
    <ModalOverlay onPointerDown={(e) => e.target === e.currentTarget && !busyRef.current && onClose()}>
      <form
        ref={formRef}
        className="modal modal--confirm reason-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        onKeyDown={trapTab}
        onPointerDown={(e) => e.stopPropagation()}
        onSubmit={submit}
        noValidate
      >
        <h2 id={`${id}-title`}>{title}</h2>
        {labels && labels.length > 0 && (
          <p className="reason-dialog-labels">
            {labels.map((l) => <span key={l}>{l}</span>)}
          </p>
        )}
        {intro ? <p className="modal-text">{intro}</p> : null}
        <div className="form-field">
          <label htmlFor={`${id}-reason`}>{reasonLabel}</label>
          <textarea id={`${id}-reason`} rows={3} value={reason} disabled={busy}
            onChange={(e) => setReason(e.target.value)} />
        </div>
        <ErrorNote text={error} />
        <div className="modal-actions">
          <button ref={cancelRef} type="button" className="btn outline square" disabled={busy} onClick={onClose}>
            {cancelLabel}
          </button>
          <button type="submit" className="btn primary square" data-danger="true" disabled={busy}
            aria-busy={busy || undefined}>
            {busy ? busyLabel : confirmLabel}
          </button>
        </div>
      </form>
    </ModalOverlay>
  )
}
