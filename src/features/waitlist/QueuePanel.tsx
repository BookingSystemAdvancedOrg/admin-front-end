import { useLiveRefresh } from '../../shared/live'
import { Icon } from '../../shared/Icon'
import { useCallback, useEffect, useState } from 'react'
import { Bar, Button, Card, Modal, toast } from '@booqy/brand'
import { errorText } from '../../shared/errors'
import { useConfirm } from '../../shared/ConfirmDialog'
import { RowActions } from '../../shared/RowActions'
import { useMinute } from '../bokningar/screen'
import { WalkInModal } from './WalkInModal'
import { ErrorNote } from '../../shared/ErrorNote'
import { useTables } from '../../shared/tables'
import { useTenant } from '../../shared/tenant'
import { TableLinks } from '../../shared/TableLinks'
import { SlotTablePicker, type SlotValue } from '../bokningar/SlotTablePicker'
import { clockLabel } from '../bokningar/bookingsApi'
import {
  ERRORS,
  STATUS_LABEL,
  getQueue,
  offerTable,
  removeEntry,
  seatNow,
  type Entry,
  type Queue,
} from './api'
import './waitlist.css'


/** Bokningar > Kö: dagens kö, förslag när ett bord är ledigt, erbjud, placera och ta bort. */
export default function QueuePanel({ locationId, date }: { locationId: string; date: string }) {
  const timezone = useTenant().tenant?.locations.find((l) => l.locationId === locationId)?.timezone
  const [queue, setQueue] = useState<Queue | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [picking, setPicking] = useState<{ entry: Entry; mode: 'offer' | 'seat' } | null>(null)
  const [adding, setAdding] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [listed, setListed] = useState(false)
  const [confirmEl, ask] = useConfirm()
  const now = useMinute()
  const { labels } = useTables(locationId)
  // Utan bordsnamn (laddar eller misslyckades): aldrig bordens id.
  const where = (ids: string[]) => <TableLinks ids={ids} labels={labels} date={date} />

  const load = useCallback(async () => {
    try {
      setQueue(await getQueue(locationId, date))
      setLoadError(null)
    } catch (err) {
      // En kö som redan visas står kvar; bara en första hämtning som misslyckas visas som fel.
      setLoadError(errorText(err, 'Kön kunde inte visas.', ERRORS))
    }
  }, [locationId, date])

  useEffect(() => {
    void load()
  }, [load])
  // Levande: gäster som ställer sig i kön online eller hos en kollega syns av sig själva.
  useLiveRefresh(async () => setQueue(await getQueue(locationId, date)), { enabled: busy === null })

  async function run(id: string, fn: () => Promise<unknown>, fallback: string) {
    setBusy(id)
    try {
      await fn()
      await load()
    } catch (err) {
      toast(errorText(err, fallback, ERRORS), { tone: 'danger' })
      await load()
    } finally {
      setBusy(null)
    }
  }

  if (!queue) {
    return loadError
      ? <Card title="Kö"><ErrorNote text={loadError} onRetry={() => { setLoadError(null); void load() }} /></Card>
      : <section className="admin-card queue-card queue-card--loading" aria-busy="true" aria-label="Hämtar kön" />
  }
  const open = queue.entries.filter((e) => e.status === 'waiting' || e.status === 'offered')
  const byId = new Map(queue.entries.map((e) => [e.entryId, e]))
  const first = queue.suggestions[0]
  const firstEntry = first ? byId.get(first.entryId) : undefined

  const offered = open.find((e) => e.status === 'offered')
  // Raden visar den som väntar på ett bord; erbjudna står på raden under.
  const next = open.find((e) => e.status === 'waiting') ?? open[0]
  const waited = next ? Math.max(0, Math.floor((now.getTime() - Date.parse(next.joinedAt)) / 60_000)) : 0

  async function remove(e: Entry) {
    if (!(await ask({ title: `Ta bort ${e.name} ur kön?`, confirmLabel: 'Ta bort', danger: true }))) return
    await run(`remove-${e.entryId}`, () => removeEntry(locationId, e), 'Gästen togs inte bort ur kön.')
  }

  return (
    <section className="admin-card queue-card" aria-label="Kö">
      <div className="queue-line">
        <h2 className="queue-title">
          {next ? (
            <button type="button" className="queue-toggle" aria-expanded={listed} onClick={() => setListed((v) => !v)}>
              <span>Kö {open.length} · {next.name}, {next.partySize} pers · {waited} min</span>
              <Icon name="chevron-down" size={16} />
            </button>
          ) : 'Kö 0'}
        </h2>
        <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>Ställ i kö</Button>
      </div>
      {!queue.settings.enabled ? (
        <p className="cell-muted">Kön är avstängd.</p>
      ) : null}
      {offered ? (
        <p className="queue-offered">
          Väntar på svar: {offered.name}, {offered.partySize} pers
          {offered.offer ? ` · svar senast ${clockLabel(offered.offer.expiresAt, timezone)}` : ''}
        </p>
      ) : null}
      {first && firstEntry ? (
        <Bar variant="banner" tone="info" action={
          <Button size="sm" busy={busy === `offer-${first.entryId}`}
            onClick={() => void run(`offer-${first.entryId}`, () => offerTable(locationId, firstEntry, first.tableIds, first.startTime), 'Bordet erbjöds inte.')}>
            Erbjud bord
          </Button>
        }>
          <span>{where(first.tableIds)} ledigt · {firstEntry.name}, {firstEntry.partySize} pers</span>
        </Bar>
      ) : null}
      {listed && open.length > 0 ? (
        <ol className="queue-list">
          {open.map((e) => (
            <li key={e.entryId} className="queue-row">
              <div className="queue-who">
                <strong>{e.position ? `${e.position}. ` : ''}{e.name}</strong>
                <span className="cell-muted">{e.partySize} pers · i kö sedan {clockLabel(e.joinedAt, timezone)}{e.source === 'site' ? ' · från hemsidan' : ''}</span>
                {e.note ? <span className="cell-muted">{e.note}</span> : null}
                <span className="queue-status">
                  <span className="status-badge">{STATUS_LABEL[e.status]}</span>
                  {e.offer && e.status === 'offered' ? <span className="cell-muted"> {where(e.offer.tableIds)} kl. {e.offer.startTime}, svar senast {clockLabel(e.offer.expiresAt, timezone)}</span> : null}
                  {e.notice && !e.notice.sentAt ? <span className="queue-warn"> Sms ej skickat</span> : null}
                  {!e.phone ? <span className="cell-muted"> Inget nummer</span> : null}
                </span>
              </div>
              <div className="queue-actions-row">
                <Button variant="primary" busy={busy === `seat-${e.entryId}`}
                  onClick={() => (e.status === 'offered'
                    ? void run(`seat-${e.entryId}`, () => seatNow(locationId, e), 'Gästen placerades inte.')
                    : setPicking({ entry: e, mode: 'seat' }))}>
                  Placera
                </Button>
                {e.status === 'waiting' ? (
                  <Button variant="secondary" onClick={() => setPicking({ entry: e, mode: 'offer' })}>Erbjud bord</Button>
                ) : null}
                <RowActions label={`Fler val för ${e.name}`} menu="always">
                  <button type="button" className="row-action danger" disabled={busy === `remove-${e.entryId}`} onClick={() => void remove(e)}>
                    Ta bort
                  </button>
                </RowActions>
              </div>
            </li>
          ))}
        </ol>
      ) : null}
      {confirmEl}
      {picking ? (
        <TablePickModal locationId={locationId} date={date} entry={picking.entry} mode={picking.mode}
          suggested={picking.mode === 'offer' ? queue.suggestions.find((s) => s.entryId === picking.entry.entryId)?.startTime : undefined}
          onClose={() => setPicking(null)}
          onPicked={(v) => {
            const { entry, mode } = picking
            setPicking(null)
            void run(`${mode}-${entry.entryId}`, () => (mode === 'offer'
              ? offerTable(locationId, entry, v.tableIds, v.startTime)
              : seatNow(locationId, entry, v.tableIds)), mode === 'offer' ? 'Bordet erbjöds inte.' : 'Gästen placerades inte.')
          }} />
      ) : null}
      {adding ? <WalkInModal locationId={locationId} onClose={() => setAdding(false)} onAdded={() => { setAdding(false); void load() }} /> : null}
    </section>
  )
}

function TablePickModal({ locationId, date, entry, mode, suggested, onClose, onPicked }: {
  locationId: string; date: string; entry: Entry; mode: 'offer' | 'seat'
  /** Förslagets drop-in-tid: servern tar den tiden, inte en egen påhittad. */
  suggested?: string
  onClose: () => void; onPicked: (v: SlotValue) => void
}) {
  const [own] = useState(() => (suggested ? { date, startTime: suggested, tableIds: [] } : undefined))
  const [value, setValue] = useState<SlotValue>({ date, startTime: suggested ?? '', tableIds: [] })
  return (
    <Modal open title={mode === 'offer' ? `Erbjud bord till ${entry.name}` : `Placera ${entry.name}`} onClose={onClose}
      footer={
        <Bar variant="action" label="Välj bord">
          <Button variant="ghost" onClick={onClose}>Avbryt</Button>
          <Button variant="primary" disabled={!value.startTime || value.tableIds.length === 0} onClick={() => onPicked(value)}>
            {mode === 'offer' ? 'Erbjud' : 'Placera'}
          </Button>
        </Bar>
      }>
      <SlotTablePicker locationId={locationId} date={date} today={date} startTime={value.startTime}
        tableIds={value.tableIds} partySize={entry.partySize} walkIn={mode === 'seat' ? true : 'running'}
        keep={own} seated={Boolean(own)} onChange={setValue} />
    </Modal>
  )
}
