import { useLiveRefresh } from '../../shared/live'
import { useCallback, useEffect, useState } from 'react'
import { Bar, Button, Card, Field, Input, Modal, toast } from '@booqy/brand'
import { errorText, focusErrorField } from '../../shared/errors'
import { ErrorNote } from '../../shared/ErrorNote'
import { SkelCard } from '../../shared/Skeleton'
import { useTables } from '../../shared/tables'
import { useTenant } from '../../shared/tenant'
import { TableLinks } from '../../shared/TableLinks'
import { SlotTablePicker, type SlotValue } from '../bokningar/SlotTablePicker'
import { clockLabel } from '../bokningar/bookingsApi'
import {
  ERRORS,
  STATUS_LABEL,
  addWalkIn,
  QUEUE_MAX_PARTY,
  getQueue,
  newEntryId,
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
      : <SkelCard rows={2} cols={2} aside={false} />
  }
  const open = queue.entries.filter((e) => e.status === 'waiting' || e.status === 'offered')
  const waiting = open.filter((e) => e.status === 'waiting').length
  const byId = new Map(queue.entries.map((e) => [e.entryId, e]))
  const first = queue.suggestions[0]
  const firstEntry = first ? byId.get(first.entryId) : undefined

  return (
    <Card title={<>Kö <span className="status-badge" aria-label={`${waiting} väntar`}>{waiting}</span></>}
      actions={<Button size="sm" onClick={() => setAdding(true)}>Ställ i kö</Button>}>
      {!queue.settings.enabled ? (
        <p className="cell-muted">Kön är avstängd.</p>
      ) : null}
      {first && firstEntry ? (
        <Bar variant="banner" tone="info" action={
          <Button size="sm" busy={busy === `offer-${first.entryId}`}
            onClick={() => void run(`offer-${first.entryId}`, () => offerTable(locationId, firstEntry, first.tableIds, first.startTime), 'Bordet erbjöds inte.')}>
            Erbjud bord
          </Button>
        }>
          {where(first.tableIds)} är ledigt för {firstEntry.name}, {firstEntry.partySize} pers.
        </Bar>
      ) : null}
      {open.length === 0 ? <p className="admin-empty">Ingen i kö.</p> : (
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
              <Bar variant="action" label={`Kö: ${e.name}`}>
                {e.status === 'waiting' ? (
                  <Button size="sm" variant="secondary" onClick={() => setPicking({ entry: e, mode: 'offer' })}>Erbjud bord</Button>
                ) : null}
                <Button size="sm" busy={busy === `seat-${e.entryId}`}
                  onClick={() => (e.status === 'offered'
                    ? void run(`seat-${e.entryId}`, () => seatNow(locationId, e), 'Gästen placerades inte.')
                    : setPicking({ entry: e, mode: 'seat' }))}>
                  Placera nu
                </Button>
                <Button size="sm" variant="ghost" busy={busy === `remove-${e.entryId}`}
                  onClick={() => void run(`remove-${e.entryId}`, () => removeEntry(locationId, e), 'Gästen togs inte bort ur kön.')}>
                  Ta bort
                </Button>
              </Bar>
            </li>
          ))}
        </ol>
      )}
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
    </Card>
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
          <Button disabled={!value.startTime || value.tableIds.length === 0} onClick={() => onPicked(value)}>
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

const WALKIN_FIELDS = { name: 'walkin-name', partySize: 'walkin-party', phone: 'walkin-phone' }
const WALKIN_CODES = { invalid_party_size: WALKIN_FIELDS.partySize, invalid_phone: WALKIN_FIELDS.phone, already_queued: WALKIN_FIELDS.phone }

function WalkInModal({ locationId, onClose, onAdded }: { locationId: string; onClose: () => void; onAdded: () => void }) {
  const [entryId] = useState(newEntryId)
  const [name, setName] = useState('')
  const [party, setParty] = useState('2')
  const [phone, setPhone] = useState('')
  const [saving, setSaving] = useState(false)

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    try {
      await addWalkIn(locationId, { entryId, name: name.trim(), partySize: Number(party), ...(phone.trim() ? { phone: phone.trim() } : {}) })
      toast(`${name.trim()} står i kö.`, { tone: 'success' })
      onAdded()
    } catch (err) {
      toast(errorText(err, 'Gästen ställdes inte i kö.', ERRORS), { tone: 'danger' })
      // Tillbaka till fältet som är fel, med Ställ i kö kvar att trycka igen.
      focusErrorField(err, WALKIN_FIELDS, WALKIN_CODES)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open title="Ställ i kö" onClose={onClose}>
      <form className="form-grid" onSubmit={save} aria-label="Ställ i kö">
        <Field label="Namn" required><Input id={WALKIN_FIELDS.name} value={name} maxLength={80} required onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Antal personer" required>
          <Input id={WALKIN_FIELDS.partySize} type="number" min={1} max={QUEUE_MAX_PARTY} value={party} required onChange={(e) => setParty(e.target.value)} />
        </Field>
        <Field label="Mobilnummer" hint="Sms när bordet är klart.">
          <Input id={WALKIN_FIELDS.phone} type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </Field>
        <Bar variant="action" label="Ställ i kö">
          <Button type="button" variant="ghost" onClick={onClose}>Avbryt</Button>
          <Button type="submit" busy={saving} busyLabel="Sparar…" disabled={!name.trim()}>Ställ i kö</Button>
        </Bar>
      </form>
    </Modal>
  )
}
