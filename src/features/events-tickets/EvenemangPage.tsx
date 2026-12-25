import { sameData, useLiveRefresh } from '../../shared/live'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Bar, Button, Card, Field, Input, Modal, Printing, toast } from '@booqy/brand'
import { AdminTopbar } from '../../shared/AdminTopbar'
import { RefundFailedNote } from '../../shared/RefundDialog'
import { ApiError } from '../../shared/api'
import { errorCode, errorText } from '../../shared/errors'
import { ErrorNote } from '../../shared/ErrorNote'
import { NoLocation } from '../../shared/NoLocation'
import { PlanLocked } from '../../shared/PlanLocked'
import { isRowOpenKey, shouldOpenRow } from '../meny/rowClick'
import { useTenant } from '../../shared/tenant'
import {
  ERRORS, RESALE_LABEL, STATUS_LABEL, cancelOccurrence, eventEditable, getEvent, getJob, kr, listEvents, listOrders,
  newId, occurrenceOpen, orderStatus, orderTotals, publishEvent, refundTicket, when,
  type EventDetail, type EventSummary, type Occurrence, type Order, type ResaleState, type Ticket, type TicketType,
} from './api'
import { CapacityModal, TypeEditModal } from './EditModals'
import EventEditor from './EventEditor'
import InslappPage from './InslappPage'
import { eventUrl, printPoster } from './posterPrint'
import './evenemang.css'
import { BackButton } from '../../shared/BackButton'
import { fetchAll } from '../../shared/fetchAll'
import { RowActions } from '../../shared/RowActions'
import { useDeleteEvent } from './DeleteEvent'
import { Icon } from '../../shared/Icon'
import { formatDay, formatDayTime } from '../../shared/dates'
import { StatTile } from '../../shared/motion/StatTile'
import { DialogResult, type Outcome } from '../../shared/DialogResult'

/**
 * Evenemang (planfunktionen "events", ägare och personal). /evenemang listar,
 * /evenemang/:eventId visar ett evenemang och /evenemang/:eventId/inslapp/:occurrenceId
 * är insläppet vid dörren. Ägaren skapar, publicerar, ställer in och återbetalar;
 * personalen ser evenemangen och sköter insläppet.
 */
export default function EvenemangPage() {
  const { tenant, locationId, status } = useTenant()
  const enabled = Boolean(tenant?.entitlements?.features?.events)
  const { eventId, occurrenceId } = useParams()
  const isOwner = tenant?.role === 'owner_user'
  // Booqy-support: ingen försäljning, inga köp, återbetalningar eller intäkt (servern vägrar dem).
  const support = Boolean(tenant?.support)
  const [creating, setCreating] = useState(false)
  const inList = enabled && Boolean(locationId) && !eventId

  return (
    <>
      <AdminTopbar title="Evenemang" actions={inList && isOwner && !creating ? (
        <Button variant="primary" aria-label="Nytt evenemang" onClick={() => setCreating(true)}>
          <Icon name="plus" size={16} /> <span>Nytt<span className="evenemang-new-word"> evenemang</span></span>
        </Button>
      ) : undefined} />
      <main className="admin-main">
        {!enabled ? (
          <PlanLocked />
        ) : !locationId ? (
          status === 'loading' || status === 'idle' ? <Printing label="Hämtar restaurangen" /> : <NoLocation />
        ) : eventId && occurrenceId ? (
          <InslappPage locationId={locationId} eventId={eventId} occurrenceId={occurrenceId} />
        ) : eventId ? (
          <EventView locationId={locationId} eventId={eventId} isOwner={isOwner} support={support} primaryDomain={tenant?.primaryDomain} />
        ) : (
          <EventList locationId={locationId} isOwner={isOwner} support={support} creating={creating} setCreating={setCreating} />
        )}
      </main>
    </>
  )
}

/** Fler än en sida: hela listan hämtas om mer sällan (varje sida läser allt på servern). */
const BIG_LIST = 50
const BIG_LIST_MS = 60_000

const allEvents = (loc: string) => fetchAll((c) => listEvents(loc, c), (r) => r.events)
const allOrders = (loc: string, id: string) => fetchAll((c) => listOrders(loc, id, c), (r) => r.orders)

const isToday = (iso: string) => formatDay(iso) === formatDay(new Date())
/** "I dag 18:00", annars "fre 18 dec 18:00". */
const shortWhen = (iso: string) => (isToday(iso) ? `I dag ${formatDayTime(iso).slice(-5)}` : formatDayTime(iso))
const startOfToday = () => new Date(new Date().setHours(0, 0, 0, 0)).getTime()

/** Kommande (närmaste först), sedan utkast, sedan det som varit. */
function grouped(events: EventSummary[]) {
  const next = (e: EventSummary) => (e.nextOccurrence ? Date.parse(e.nextOccurrence) : 0)
  const byNext = (a: EventSummary, b: EventSummary) => (next(a) || Infinity) - (next(b) || Infinity)
  // Servern räknar ett tillfälle som nästa tills det har slutat, så en kväll som går över midnatt står kvar överst.
  const past = (e: EventSummary) => e.status === 'cancelled' || (e.status === 'published' && !e.nextOccurrence)
  return {
    current: [
      ...events.filter((e) => e.status === 'published' && !past(e)).sort(byNext),
      ...events.filter((e) => e.status === 'draft').sort(byNext),
    ],
    past: events.filter(past).sort((a, b) => next(b) - next(a)),
  }
}

function EventList({ locationId, isOwner, support, creating, setCreating }: {
  locationId: string; isOwner: boolean; support: boolean; creating: boolean; setCreating: (on: boolean) => void
}) {
  const [list, setList] = useState<{ items: EventSummary[]; capped: boolean } | null>(null)
  const events = list?.items ?? null
  const [loadError, setLoadError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  // Lämnas listan stängs formuläret: det ska inte stå kvar nästa gång.
  useEffect(() => () => setCreating(false), [setCreating])
  const navigate = useNavigate()
  const [deleteEl, askDelete] = useDeleteEvent(locationId, {
    onDeleted: () => setAttempt((n) => n + 1),
    onOpenEvent: (id) => navigate(`/evenemang/${encodeURIComponent(id)}`),
  })

  useEffect(() => {
    let live = true
    setLoadError(null)
    allEvents(locationId).then((r) => { if (live) setList(r) })
      .catch((err) => { if (live) setLoadError(errorText(err, 'Evenemangen kunde inte visas.', ERRORS)) })
    return () => { live = false }
  }, [locationId, attempt])
  // Levande: försäljning och ändringar från en annan plats syns av sig själva.
  useLiveRefresh(async () => setList(await allEvents(locationId)), {
    enabled: events !== null && !creating, everyMs: (events?.length ?? 0) > BIG_LIST ? BIG_LIST_MS : undefined,
  })

  if (creating) {
    return <EventEditor locationId={locationId} support={support} onCancel={() => setCreating(false)}
      onSaved={(e) => navigate(`/evenemang/${encodeURIComponent(e.eventId)}`)} />
  }
  const groups = grouped(events ?? [])
  const row = (e: EventSummary) => (
    <tr
      key={e.eventId}
      className="person-row"
      tabIndex={0}
      aria-label={`${e.title}, öppna`}
      onClick={(ev) => { if (shouldOpenRow(ev.target, ev.currentTarget)) navigate(`/evenemang/${encodeURIComponent(e.eventId)}`) }}
      onKeyDown={(ev) => { if (isRowOpenKey(ev)) { ev.preventDefault(); navigate(`/evenemang/${encodeURIComponent(e.eventId)}`) } }}
    >
      <td className="cell-strong">{e.title}</td>
      <td data-label="Nästa tillfälle" data-none={e.nextOccurrence ? undefined : ''}>{e.nextOccurrence ? shortWhen(e.nextOccurrence) : '-'}</td>
      <td data-label="Sålda">{e.sold} av {e.capacity}</td>
      <td data-label="Status"><span className="status-badge">{STATUS_LABEL[e.status]}</span></td>
      {isOwner ? (
        <td className="evenemang-row-actions">
          <RowActions label={`Åtgärder för ${e.title}`}>
            <button type="button" className="row-action danger" onClick={() => { void askDelete(e.eventId, e.title, e.sold) }}>Radera</button>
          </RowActions>
        </td>
      ) : null}
    </tr>
  )
  return (
    <Card>
      {!events ? (loadError
        ? <ErrorNote text={loadError} onRetry={() => setAttempt((n) => n + 1)} />
        : <Printing label="Hämtar evenemangen" />) : null}
      {events && events.length === 0 ? (
        <p className="admin-empty">Inga evenemang än.</p>
      ) : null}
      {events?.length ? (
        <div className="table-scroll" tabIndex={0}>
          <table className="data-table keep-table evenemang-table evenemang-events">
            <thead><tr><th scope="col">Evenemang</th><th scope="col">Nästa tillfälle</th><th scope="col">Sålda</th><th scope="col">Status</th>{isOwner ? <th scope="col"><span className="sr-only">Åtgärder</span></th> : null}</tr></thead>
            {groups.current.length ? <tbody>{groups.current.map(row)}</tbody> : null}
            {groups.past.length ? (
              <tbody>
                <tr className="evenemang-past"><th colSpan={isOwner ? 5 : 4} scope="colgroup">Tidigare</th></tr>
                {groups.past.map(row)}
              </tbody>
            ) : null}
          </table>
        </div>
      ) : null}
      {list?.capped ? <p className="cell-muted">Visar de första {list.items.length.toLocaleString('sv-SE')} evenemangen.</p> : null}
      {deleteEl}
    </Card>
  )
}

function EventView({ locationId, eventId, isOwner, support, primaryDomain }: { locationId: string; eventId: string; isOwner: boolean; support: boolean; primaryDomain?: string | null }) {
  const [event, setEvent] = useState<EventDetail | null>(null)
  const [missing, setMissing] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  /** Evenemanget som det såg ut när ändringen började (formuläret utgår från det). */
  const [editing, setEditing] = useState<EventDetail | null>(null)
  const [copying, setCopying] = useState<EventDetail | null>(null)
  const [busy, setBusy] = useState(false)
  const [cancelling, setCancelling] = useState<Occurrence | null>(null)
  const [editingType, setEditingType] = useState<TicketType | null>(null)
  const [editingOcc, setEditingOcc] = useState<Occurrence | null>(null)
  const navigate = useNavigate()
  const [deleteEl, askDelete, deleting] = useDeleteEvent(locationId, {
    onDeleted: () => navigate('/evenemang'),
    onOpenEvent: () => document.getElementById('evenemang-tillfallen')?.scrollIntoView({ block: 'start' }),
    blockedLabel: 'Visa tillfällen',
  })
  // Knappen som öppnade en ändringsdialog: fokus går tillbaka dit när den stängs (tangentbord, skärmläsare).
  const opener = useRef<HTMLElement | null>(null)
  const refocus = () => { window.setTimeout(() => opener.current?.focus(), 0) }

  const load = useCallback(async () => {
    try {
      setEvent(await getEvent(locationId, eventId))
      setLoadError(null)
    } catch (err) {
      if ((err instanceof ApiError && err.status === 404) || errorCode(err) === 'not_found') setMissing(true)
      else setLoadError(errorText(err, 'Evenemanget kunde inte visas.', ERRORS))
    }
  }, [eventId, locationId])

  useEffect(() => { void load() }, [load])
  // Levande: sålda biljetter och ändringar från en kollega syns av sig själva.
  useLiveRefresh(async () => {
    const next = await getEvent(locationId, eventId)
    setEvent((cur) => (sameData(cur, next) ? cur : next))
  }, { enabled: event !== null && !busy })

  if (missing && !event) {
    return (
      <section className="admin-card table-card">
        <div className="back-row"><BackButton to="/evenemang">Tillbaka till evenemangen</BackButton></div>
        <h2 className="card-title">Evenemanget finns inte</h2>
      </section>
    )
  }
  if (!event && loadError) {
    return (
      <>
        <div className="back-row"><BackButton to="/evenemang">Tillbaka till evenemangen</BackButton></div>
        <ErrorNote text={loadError} onRetry={() => { setLoadError(null); void load() }} />
      </>
    )
  }
  if (!event) return <Printing label="Hämtar evenemanget" />
  if (editing) {
    return <EventEditor locationId={locationId} support={support} existing={editing} fetchLatest={() => getEvent(locationId, eventId)}
      onCancel={() => setEditing(null)}
      onSaved={(e) => { setEvent(e); setEditing(null) }} />
  }
  if (copying) {
    return <EventEditor locationId={locationId} support={support} copy={copying} onCancel={() => setCopying(null)}
      onSaved={(e) => { setEvent(e); setCopying(null); navigate(`/evenemang/${encodeURIComponent(e.eventId)}`) }} />
  }

  async function publish() {
    if (!event) return
    setBusy(true)
    try {
      setEvent(await publishEvent(locationId, event.eventId, event.version))
      toast('Evenemanget är publicerat och syns på er webbplats.', { tone: 'success' })
    } catch (err) {
      toast(errorText(err, 'Evenemanget publicerades inte.', ERRORS), { tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  async function poster() {
    const url = eventUrl(primaryDomain, eventId)
    if (!url || !event) {
      toast('Restaurangen har ingen egen webbadress än, så affischen kan inte skapas.', { tone: 'warning' })
      return
    }
    if (!await printPoster(event.title, url)) toast('Webbläsaren stoppade affischen. Tillåt popup-fönster för Booqy och tryck igen.', { tone: 'warning' })
  }

  const actions = isOwner ? (
    <div className="evenemang-actions">
      {event.status === 'draft' ? <Button variant="primary" busy={busy} onClick={() => { void publish() }}>Publicera</Button> : null}
      {event.status !== 'cancelled' ? <Button variant="secondary" onClick={() => setEditing(event)}>Ändra</Button> : null}
      {event.status === 'published' ? <Button variant="ghost" onClick={() => { void poster() }}>Skriv ut affisch</Button> : null}
      <RowActions label="Fler åtgärder" menu="always">
        <button type="button" className="row-action" onClick={() => setCopying(event)}>Kopiera</button>
        <button type="button" className="row-action danger" disabled={deleting}
          onClick={() => { void askDelete(event.eventId, event.title, event.occurrences.reduce((n, o) => n + o.sold, 0)) }}>Radera</button>
      </RowActions>
    </div>
  ) : undefined

  // Kvällens och kommande först, det som varit sist.
  const ended = (o: Occurrence) => Date.parse(o.endAt) < startOfToday()
  const occurrences = [...event.occurrences].sort((a, b) =>
    Number(ended(a)) - Number(ended(b)) || (ended(a) ? -1 : 1) * (Date.parse(a.startAt) - Date.parse(b.startAt)))
  const admits = (o: Occurrence) => o.status === 'scheduled' && event.status === 'published'
  // En fylld knapp per vy: det som pågår (även över midnatt) eller börjar härnäst i dag.
  const tonight = occurrences.find((o) => admits(o) && Date.parse(o.endAt) > Date.now()
    && (isToday(o.startAt) || Date.parse(o.startAt) <= Date.now()))?.occurrenceId

  /** Fokus tillbaka till "…" på raden när dialogen stängs. */
  const openOccurrence = (id: string) => { opener.current = document.getElementById(`occ-${id}`)?.querySelector<HTMLElement>('.row-menu-toggle') ?? null }

  return (
    <>
      <div className="back-row"><BackButton to="/evenemang">Tillbaka till evenemangen</BackButton></div>
      <Card title={event.title} actions={actions}>
        <p className="cell-muted"><span className="status-badge">{STATUS_LABEL[event.status]}</span></p>
      </Card>
      <div id="evenemang-tillfallen"><Card title="Tillfällen">
        <div className="evenemang-occs">
        <ul className="evenemang-list">
          {occurrences.map((o) => {
            const change = isOwner && event.status !== 'cancelled' && occurrenceOpen(o)
            const cancel = isOwner && !support && admits(o)
            return (
              <li key={o.occurrenceId} id={`occ-${o.occurrenceId}`} className="evenemang-occ">
                <div>
                  <strong>{shortWhen(o.startAt)}</strong>
                  {o.status === 'cancelled' ? <span className="status-badge">Inställt</span> : null}
                  <Bar variant="meter" value={o.sold} max={o.capacity} label={`Sålda ${shortWhen(o.startAt)}`}
                    valueText={`${o.sold} sålda av ${o.capacity}, ${o.checkedIn} insläppta`} />
                  {isOwner && !support && o.revenueOre !== undefined ? <span className="cell-muted">Intäkt {kr(o.revenueOre)}</span> : null}
                  {!support && o.resaleListed ? (
                    <span className="cell-muted">{o.resaleListed === 1 ? '1 biljett till salu i andra hand' : `${o.resaleListed} biljetter till salu i andra hand`}</span>
                  ) : null}
                </div>
                <div className="evenemang-actions">
                  {admits(o) ? (
                    <Link className={`bq-btn bq-btn--md ${o.occurrenceId === tonight ? 'bq-btn--primary' : 'bq-btn--secondary'} evenemang-admit`}
                      to={`/evenemang/${encodeURIComponent(event.eventId)}/inslapp/${encodeURIComponent(o.occurrenceId)}`}>Insläpp</Link>
                  ) : null}
                  {change || cancel ? (
                    <RowActions label={`Åtgärder för ${shortWhen(o.startAt)}`} menu="always">
                      {change ? (
                        <button type="button" className="row-action" onClick={() => { openOccurrence(o.occurrenceId); setEditingOcc(o) }}>Ändra platser</button>
                      ) : null}
                      {cancel ? <button type="button" className="row-action danger" onClick={() => { openOccurrence(o.occurrenceId); setCancelling(o) }}>Ställ in</button> : null}
                    </RowActions>
                  ) : null}
                </div>
              </li>
            )
          })}
        </ul>
        </div>
      </Card></div>
      {deleteEl}
      {isOwner && !support && event.status !== 'draft' ? <Orders locationId={locationId} eventId={event.eventId} onChanged={() => void load()} /> : null}
      <Card title="Biljettyper">
        <ul className="evenemang-list">
          {event.ticketTypes.map((t) => (
            <li key={t.typeId}>
              <span>
                {t.name}{t.includes ? ` (${t.includes})` : ''}
                {t.vatReview ? <> <span className="status-badge">Momsen ändrad: revisorn ska granska</span></> : null}
              </span>
              <span className="evenemang-actions">
                <span>
                  {kr(t.priceOre)}, {t.vatRate} % moms, {t.sold} sålda{t.capacity ? ` av ${t.capacity}` : ''}
                  {t.held ? `, ${t.held} reserverade` : ''}
                </span>
                {isOwner && eventEditable(event) ? (
                  <Button size="sm" variant="ghost" aria-label={`Ändra ${t.name}`} onClick={(e) => { opener.current = e.currentTarget; setEditingType(t) }}>Ändra</Button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      </Card>
      <Card title="Om evenemanget">
        {event.description ? <p className="evenemang-description">{event.description}</p> : null}
        <p className="cell-muted">
          {event.settings.transferAllowed ? 'Gästen får ge bort sin biljett. ' : 'Biljetter kan inte ges bort. '}
          {support ? null : event.settings.resaleAllowed
            ? 'Vidareförsäljning till samma pris är på: biljetter som gäster lägger ut syns på er webbplats.'
            : 'Vidareförsäljning är av.'}
        </p>
      </Card>
      {editingType ? (
        <TypeEditModal locationId={locationId} eventId={event.eventId} type={editingType}
          latest={event.ticketTypes.find((t) => t.typeId === editingType.typeId) ?? null}
          fetchLatest={async () => (await getEvent(locationId, eventId)).ticketTypes.find((t) => t.typeId === editingType.typeId) ?? null}
          onClose={() => { setEditingType(null); refocus(); void load() }}
          onSaved={(t) => {
            setEditingType(null)
            refocus()
            setEvent((e) => e && { ...e, ticketTypes: e.ticketTypes.map((x) => (x.typeId === t.typeId ? t : x)) })
          }} />
      ) : null}
      {editingOcc ? (
        <CapacityModal locationId={locationId} eventId={event.eventId} occurrence={editingOcc}
          latest={event.occurrences.find((o) => o.occurrenceId === editingOcc.occurrenceId) ?? null}
          fetchLatest={async () => (await getEvent(locationId, eventId)).occurrences.find((o) => o.occurrenceId === editingOcc.occurrenceId) ?? null}
          onClose={() => { setEditingOcc(null); refocus(); void load() }}
          onSaved={(o) => {
            setEditingOcc(null)
            refocus()
            setEvent((e) => e && { ...e, occurrences: e.occurrences.map((x) => (x.occurrenceId === o.occurrenceId ? o : x)) })
          }} />
      ) : null}
      {cancelling ? (
        <CancelModal locationId={locationId} event={event} occurrence={cancelling}
          onClose={() => { setCancelling(null); refocus(); void load() }} />
      ) : null}
    </>
  )
}

const JOB_POLL_MS = 3000
const JOB_POLLS = 100

/**
 * Ställ in = en återbetalningskörning (K9 svarar 202, resten gör servern i
 * bakgrunden). Samma jobId hela vägen: om svaret aldrig kom (timeout, tappad
 * anslutning) frågar vi K14 om jobbet finns innan vi visar ett fel, så ett
 * jobb som faktiskt startade visas som pågående i stället för som misslyckat.
 */
function CancelModal({ locationId, event, occurrence, onClose }: { locationId: string; event: EventDetail; occurrence: Occurrence; onClose: () => void }) {
  const [message, setMessage] = useState('')
  const [jobId] = useState(newId)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<{ done: boolean; refunded: number; toRefund: number; failed: number } | null>(null)
  const [pollFailed, setPollFailed] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const alive = useRef(true)
  // Set true again on mount: StrictMode runs mount, cleanup, mount and keeps refs.
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])

  // The cancel itself is done once this runs. A failed poll only means we
  // cannot show progress: the refunds keep running on the server.
  async function poll(toRefund: number) {
    setPollFailed(false)
    try {
      for (let i = 0; i < JOB_POLLS && alive.current; i++) {
        const job = await getJob(locationId, jobId)
        if (!alive.current) return
        setProgress({ done: job.done, refunded: job.counts.refunded, toRefund, failed: job.counts.failed })
        if (job.done) return
        await new Promise((r) => window.setTimeout(r, JOB_POLL_MS))
      }
    } catch {
      if (alive.current) setPollFailed(true)
    }
  }

  async function confirm() {
    setError(null)
    setBusy(true)
    try {
      let toRefund = occurrence.sold
      try {
        toRefund = (await cancelOccurrence(locationId, event.eventId, occurrence.occurrenceId,
          { jobId, version: occurrence.version, ...(message.trim() ? { message: message.trim() } : {}) })).toRefund
      } catch (err) {
        const started = await getJob(locationId, jobId).catch(() => null)
        if (!started) throw err
        toRefund = started.toRefund
      }
      setProgress({ done: false, refunded: 0, toRefund, failed: 0 })
      await poll(toRefund)
    } catch (err) {
      setError(errorText(err, 'Tillfället ställdes inte in.', ERRORS))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open title="Ställ in tillfället" onClose={onClose} closeLabel="Stäng"
      footer={progress ? (
        <>
          {pollFailed ? <Button variant="secondary" onClick={() => { void poll(progress?.toRefund ?? 0) }}>Visa läget igen</Button> : null}
          <Button onClick={onClose}>Stäng</Button>
        </>
      ) : (
        <>
          <Button variant="ghost" onClick={onClose}>Avbryt</Button>
          <Button variant="danger" busy={busy} onClick={() => { void confirm() }}>Ställ in och återbetala</Button>
        </>
      )}>
      {progress ? (
        <>
          <Bar variant="progress" value={progress.toRefund ? progress.refunded / progress.toRefund : 1} label="Återbetalningar"
            valueText={`${progress.refunded} av ${progress.toRefund} återbetalda`} />
          <p className="cell-muted">
            {pollFailed ? 'Tillfället är inställt och återbetalningarna pågår. Läget kunde inte hämtas just nu: tryck på Visa läget igen.'
              : progress.done ? 'Klart. Alla köpare har fått pengarna tillbaka och ett mejl.'
              : progress.failed > 0
                ? `${progress.failed} återbetalningar väntar på Stripe och görs om automatiskt inom några minuter. Du kan stänga fönstret.`
                : 'Återbetalningarna fortsätter i bakgrunden även om du stänger fönstret.'}
          </p>
        </>
      ) : (
        <>
          <p>{when(occurrence.startAt)}: {occurrence.sold} sålda biljetter återbetalas och köparna får ett mejl. Det går inte att ångra.</p>
          <Field label="Meddelande till gästerna (valfritt)">
            <Input value={message} maxLength={500} onChange={(e) => setMessage(e.target.value)} />
          </Field>
          <DialogResult result={error ? { error, retry: () => { void confirm() } } : null} />
        </>
      )}
    </Modal>
  )
}

function Orders({ locationId, eventId, onChanged }: { locationId: string; eventId: string; onChanged: () => void }) {
  const [all, setAll] = useState<{ items: Order[]; capped: boolean } | null>(null)
  const orders = all?.items ?? null
  const [refunding, setRefunding] = useState<Ticket | null>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Outcome | null>(null)
  const sending = useRef(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const shown = useRef(false)
  shown.current = orders !== null

  const load = useCallback(async () => {
    try {
      const next = await allOrders(locationId, eventId)
      setAll(next)
      setLoadError(null)
      return next.items
    } catch (err) {
      const text = errorText(err, 'Köpen kunde inte visas.', ERRORS)
      // Redan visade köp står kvar; bara en första hämtning som misslyckas visas i kortet.
      if (shown.current) toast(text, { tone: 'danger' })
      else setLoadError(text)
      return null
    }
  }, [eventId, locationId])

  useEffect(() => { void load() }, [load])
  useLiveRefresh(async () => setAll(await allOrders(locationId, eventId)), {
    enabled: orders !== null && !busy, everyMs: (orders?.length ?? 0) > BIG_LIST ? BIG_LIST_MS : undefined,
  })

  const totals = orderTotals(orders ?? [])

  // Stängs dialogen går fokus tillbaka till knappen som öppnade den.
  const opener = useRef<Element | null>(null)
  const open = (t: Ticket | null) => {
    if (t) opener.current = document.activeElement
    else window.setTimeout(() => (opener.current as HTMLElement | null)?.focus(), 0)
    setRefunding(t)
    setResult(null)
  }
  const canRefund = (t: Ticket) => t.status === 'valid' || t.status === 'checked_in'
  // Biljetten som den ser ut nu: efter ett fel kan den redan vara återbetald.
  const current = refunding && (orders?.flatMap((o) => o.tickets).find((t) => t.ticketId === refunding.ticketId) ?? refunding)

  async function refund(ticket: Ticket) {
    if (sending.current) return
    sending.current = true
    setBusy(true)
    setResult(null)
    // Läs om först: försök igen erbjuds bara om biljetten fortfarande går att återbetala.
    const settle = async (error: string) => {
      const fresh = (await load())?.flatMap((o) => o.tickets).find((t) => t.ticketId === ticket.ticketId)
      if (!fresh) setResult({ error, retry: () => { void settle(error) } })
      else if (canRefund(fresh)) setResult({ error, retry: () => { void refund(ticket) } })
      // Biljetten är redan makulerad: servern skickar pengarna igen tills Stripe har tagit emot dem.
      else setResult({ ok: 'Biljetten gäller inte längre. Booqy fortsätter skicka pengarna tills de har kommit fram.' })
    }
    try {
      await refundTicket(locationId, ticket.ticketId, reason.trim())
      toast('Biljetten är återbetald.', { tone: 'success' })
      open(null)
      setReason('')
      await load()
      onChanged()
    } catch (err) {
      await settle(errorText(err, 'Pengarna betalades inte tillbaka.', ERRORS))
      onChanged()
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  return (
    <Card title="Köp">
      {!orders ? (loadError
        ? <ErrorNote text={loadError} onRetry={() => { setLoadError(null); void load() }} />
        : <Printing label="Hämtar köpen" />) : null}
      {orders && orders.length === 0 ? <p className="admin-empty">Inga köp än.</p> : null}
      {orders?.length ? (
        <>
          <div className="evenemang-tiles evenemang-order-tiles">
            <StatTile label="Sålda biljetter" value={String(totals.tickets)} index={0} pace="service" />
            <StatTile label="Intäkt" value={kr(totals.revenueOre)} index={1} pace="service" />
          </div>
          {all?.capped ? (
            <p className="cell-muted">Visar de {orders.length.toLocaleString('sv-SE')} senaste köpen. Summorna räknar bara dem.</p>
          ) : null}
          <div className="evenemang-orders" role="table" aria-label="Köp">
            <div className="evenemang-orders-head" role="row">
              <span role="columnheader">Köpare</span>
              <span role="columnheader">Biljetter</span>
              <span role="columnheader">Belopp</span>
              <span role="columnheader">Tid</span>
              <span role="columnheader">Status</span>
              <span role="columnheader" className="evenemang-orders-actionhead" />
            </div>
            {orders.map((o) => {
              const refundable = o.tickets.filter((t) => t.status === 'valid' || t.status === 'checked_in')
              const notes = o.tickets.filter((t) => t.resale).map((t) => RESALE_LABEL[t.resale as ResaleState])
              return (
                <div className="evenemang-order" role="row" key={o.orderId}>
                  <div className="evenemang-order-buyer" role="cell">
                    <strong>{o.buyerName ?? 'Raderad'}</strong>
                    {o.buyerEmail ? <span className="cell-muted">{o.buyerEmail.split('@')[0]}<wbr />{o.buyerEmail.slice(o.buyerEmail.split('@')[0].length)}</span> : null}
                    {o.resale ? <span className="cell-muted">Andrahandsköp</span> : null}
                    {[...new Set(notes)].map((n) => <span key={n} className="cell-muted">{n}</span>)}
                  </div>
                  <div className="evenemang-order-cell" role="cell" data-label="Biljetter">{o.qty}</div>
                  <div className="evenemang-order-cell" role="cell" data-label="Belopp">{kr(o.amountOre)}</div>
                  <div className="evenemang-order-cell" role="cell" data-label="Tid">{when(o.paidAt ?? o.createdAt)}</div>
                  <div className="evenemang-order-cell evenemang-order-status" role="cell" data-label="Status">{orderStatus(o)}{o.refundFailed ? <> <RefundFailedNote /></> : null}</div>
                  <div className="evenemang-order-actions" role="cell">
                    {refundable.map((t, i) => (
                      <Button key={t.ticketId} size="sm" variant="ghost"
                        aria-label={`Återbetala ${t.typeName}, ${t.holderName || `biljett ${i + 1}`}`}
                        onClick={() => open(t)}>
                        {refundable.length > 1 ? `Återbetala ${t.holderName || `biljett ${i + 1}`}` : 'Återbetala'}
                      </Button>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
        </>
      ) : null}
      {refunding ? (
        <Modal open title="Återbetala biljetten" onClose={() => open(null)} closeLabel="Stäng"
          footer={<>
            <Button variant="ghost" onClick={() => open(null)}>{result ? 'Stäng' : 'Avbryt'}</Button>
            {/* Efter ett fel ligger nästa försök i felrutan: aldrig två knappar som skickar pengar. */}
            {current && canRefund(current) && !result
              ? <Button variant="danger" busy={busy} disabled={!reason.trim()} onClick={() => { void refund(current) }}>Återbetala</Button>
              : null}
          </>}>
          <p>{refunding.typeName} till {refunding.holderName || 'gästen'}. Pengarna går tillbaka till kortet och biljetten slutar gälla.</p>
          <Field label="Anledning" required>
            <Input value={reason} maxLength={200} disabled={Boolean(result) || busy} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <DialogResult result={result} />
        </Modal>
      ) : null}
    </Card>
  )
}
