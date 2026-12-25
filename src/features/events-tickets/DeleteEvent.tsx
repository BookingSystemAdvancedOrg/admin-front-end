import { useState, type ReactNode } from 'react'
import { Button, Modal, toast } from '@booqy/brand'
import { ApiError } from '../../shared/api'
import { useConfirm } from '../../shared/ConfirmDialog'
import { errorCode, errorText } from '../../shared/errors'
import { ERRORS, deleteEvent } from './api'
import { DialogResult } from '../../shared/DialogResult'
import { Loading } from '../../shared/Loading'

/** Antalet sålda biljetter ur 409 has_active_tickets (activeTickets), annars det vi redan vet. */
function activeCount(err: unknown, fallback: number): number {
  const n = err instanceof ApiError ? Number(err.details?.activeTickets) : NaN
  return Number.isFinite(n) && n > 0 ? n : fallback
}

/**
 * Radera ett evenemang: bekräftelseruta, sedan DELETE. Har evenemanget aktiva
 * biljetter (409 has_active_tickets) säger en ruta vem som gör något: avboka
 * och återbetala först. Andra fel visas med Försök igen / Rapportera till Booqy.
 * `const [el, ask, busy] = useDeleteEvent(locationId, { onDeleted, onOpenEvent })`,
 * rendera `{el}` och anropa `ask(eventId, title, sold)`.
 */
export function useDeleteEvent(
  locationId: string,
  { onDeleted, onOpenEvent, blockedLabel }: {
    onDeleted: () => void
    /** Leder till avbokningen (evenemangets sida); utan den stänger rutan bara. */
    onOpenEvent?: (eventId: string) => void
    blockedLabel?: string
  },
): [ReactNode, (eventId: string, title: string, sold: number) => Promise<void>, boolean] {
  const [confirmEl, confirm] = useConfirm()
  const [busy, setBusy] = useState(false)
  const [blocked, setBlocked] = useState<{ eventId: string; count: number } | null>(null)
  const [failed, setFailed] = useState<{ eventId: string; title: string; sold: number; error: string } | null>(null)

  async function ask(eventId: string, title: string, sold: number) {
    const ok = await confirm({
      title: `Radera ${title}?`,
      text: <span className="evenemang-delete-facts"><span>Sålda biljetter</span> <strong>{sold}</strong></span>,
      confirmLabel: 'Ja, radera evenemanget',
      danger: true,
    })
    if (ok) await remove(eventId, title, sold)
  }

  async function remove(eventId: string, title: string, sold: number) {
    setBusy(true)
    try {
      await deleteEvent(locationId, eventId)
      setFailed(null)
      toast('Evenemanget är raderat.', { tone: 'success' })
      onDeleted()
    } catch (err) {
      if (errorCode(err) === 'has_active_tickets') {
        setFailed(null)
        setBlocked({ eventId, count: activeCount(err, sold) })
      }
      else setFailed({ eventId, title, sold, error: errorText(err, 'Evenemanget raderades inte.', ERRORS) })
    } finally {
      setBusy(false)
    }
  }

  const blockedEl = blocked ? (
    <Modal open title="Evenemanget kan inte raderas än" closeLabel="Stäng" onClose={() => setBlocked(null)}
      footer={(
        <>
          <Button variant="ghost" onClick={() => setBlocked(null)}>Stäng</Button>
          {onOpenEvent ? (
            <Button variant="primary" onClick={() => { const id = blocked.eventId; setBlocked(null); onOpenEvent(id) }}>
              {blockedLabel ?? 'Öppna evenemanget'}
            </Button>
          ) : null}
        </>
      )}>
      <p role="alert">
        Evenemanget har {blocked.count} {blocked.count === 1 ? 'såld biljett' : 'sålda biljetter'}. Avboka och återbetala först.
      </p>
    </Modal>
  ) : null

  const failedEl = failed ? (
    <Modal open title={`${failed.title} raderades inte`} closeLabel="Stäng" onClose={() => setFailed(null)}
      footer={<Button variant="ghost" onClick={() => setFailed(null)}>Stäng</Button>}>
      {busy ? <Loading variant="inline" label="Raderar evenemanget" /> : <DialogResult result={{ error: failed.error, retry: () => { void remove(failed.eventId, failed.title, failed.sold) } }} />}
    </Modal>
  ) : null

  return [<>{confirmEl}{blockedEl}{failedEl}</>, ask, busy]
}
