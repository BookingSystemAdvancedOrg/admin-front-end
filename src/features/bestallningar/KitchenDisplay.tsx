import { SERVICE_MAX_BACKOFF_MS, useLiveRefresh } from '../../shared/live'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { onOrderAudioUnlocked, playTicketStrike, unlockOrderAudio } from '../../shared/orderAlert/alertSound'
import { Icon } from '../../shared/Icon'
import { RowActions } from '../../shared/RowActions'
import { byDue, PromisedTime, TicketAge, useNow } from './ticketTime'
import { clock } from './ordersApi'
import { OrderTableLink } from '../../shared/TableLinks'
import { orderTable, tableTitle } from '../../shared/tables'
import { errorText } from '../../shared/errors'
import { byCourse, getRouting, isTabTicket, listTickets, printErrorText, reprintTicket, setTicketStatus, tabCourseText, TICKET_TEXT } from './printApi'
import type { Station, StationTicket } from './printApi'
import { SkelBlock, SkelBox } from '../../shared/Skeleton'
import { EmptyReceipt } from '../../shared/EmptyReceipt'
import { ErrorNote } from '../../shared/ErrorNote'

/**
 * Köksskärmen (KDS): varje stations bongar på skärmen, samma som skrivaren
 * skriver ut. Fungerar utan skrivare och som reserv när en skrivare inte
 * svarar. "Påbörja" och "Klar" syns på Beställningar som stationens läge;
 * "Skriv ut" skickar bongen till stationens skrivare igen och "Skriv ut
 * här" använder webbläsarens utskrift som sista utväg. Hämtas var femte
 * sekund. Klara bongar ligger kvar en kvart under Klara.
 */

export const KDS_POLL_MS = 5_000
const READY_KEEP_MS = 15 * 60_000
/** En FLYTTAD-lapp syns i tio minuter. */
const MOVE_SLIP_MS = 10 * 60_000

/** Källfiltret (?kalla=): alla bongar, bara bordsbeställningar eller bara onlinebeställningar. */
export type TicketSource = 'bord' | 'avhamtning'
const SOURCES: { id: TicketSource | null; label: string }[] = [
  { id: null, label: 'Alla' },
  { id: 'bord', label: 'Bord' },
  { id: 'avhamtning', label: 'Avhämtning' },
]

const STATE_TEXT: Record<string, string> = { sent: 'Ny', preparing: 'Tillagas', ready: 'Klar' }

const VOID_TEXT: Record<string, string> = {
  wrong: 'Fel registrerad',
  guest_changed: 'Gästen ändrade sig',
  other: 'Annat',
}

/** Makuleringens skäl i klartext (voidReason från servern, äldre bongar i notes). */
function voidText(t: StationTicket): string | null {
  return VOID_TEXT[t.voidReason ?? ''] ?? VOID_TEXT[t.notes ?? ''] ?? null
}

/** Bongens bord; utan ritningen (labels null) det namn som står på bongen. */
function where(t: StationTicket, labels: Map<string, string> | null = null, tableId?: string): string {
  if (t.mode === 'table' || isTabTicket(t)) return tableTitle(orderTable(t.tableId ?? tableId, t.tableLabel, labels).label)
  return 'Avhämtning'
}

/** "Bord 5, runda 2" eller "#12, Bord 5" (skärmläsarens namn på bongen). */
function ticketName(t: StationTicket, labels: Map<string, string> | null = null, tableId?: string): string {
  return isTabTicket(t) ? `${where(t, labels, tableId)}, runda ${t.round ?? ''}` : `#${t.number ?? ''}, ${where(t, labels, tableId)}`
}

/** Stationer ur bongarna själva: de som routingen saknar eller inte gick att hämta. */
function stationsOf(tickets: StationTicket[]): Station[] {
  const seen = new Map<string, Station>()
  for (const t of tickets) {
    if (t.stationId && !seen.has(t.stationId)) seen.set(t.stationId, { stationId: t.stationId, name: t.stationName, printerIds: [] })
  }
  return [...seen.values()]
}

function key(t: StationTicket): string {
  return `${t.sourceId}/${t.stationId}`
}

export function KitchenDisplay({ locationId, station, onStation, labels = null, tableIds, date, source = null, onSource, readyTimes, collected, tools, muted = false }: {
  locationId: string
  station: string | null
  onStation: (stationId: string) => void
  /** ?kalla=bord|avhamtning; null = alla. */
  source?: string | null
  onSource?: (source: TicketSource | null) => void
  /** Bordens nummer i den gällande ritningen (Layout). */
  labels?: Map<string, string> | null
  /** Beställningens bord per orderId (bongarna saknar bordets id). */
  tableIds?: Map<string, string>
  /** Dagen bordskartan ska visa. */
  date?: string
  /** Utlovad hämttid per orderId (avhämtningens bongar). */
  readyTimes?: Map<string, string>
  /** Hämtade beställningar (orderId): bongen är klar även om köket aldrig tryckte Klar. */
  collected?: ReadonlySet<string>
  /** Det som står sist i stationsraden (Pausa, Helskärm, klockan). */
  tools?: ReactNode
  /** Orderlarmet kunde inte höras (helskärmen har ingen larmruta). */
  muted?: boolean
}) {
  const [stations, setStations] = useState<Station[] | null>(null)
  const [fetched, setTickets] = useState<StationTicket[] | null>(null)
  // Bara bongar som väntar: en klar ligger kvar sin kvart under Klara, med Ångra klar och utskrift.
  const tickets = useMemo(() => fetched?.filter((t) => t.status === 'ready' || isTabTicket(t) || !t.orderId || !collected?.has(t.orderId)) ?? null, [fetched, collected])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [routingError, setRoutingError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [printing, setPrinting] = useState<StationTicket | null>(null)
  /** När listan hämtades: klara bongar ligger kvar en kvart räknat härifrån. */
  const [fetchedAt, setFetchedAt] = useState(0)

  const clockNow = useNow()
  /** Bongar som setts (null före första hämtningen), de som kom sedan dess och de som glider in nu. */
  const seen = useRef<Set<string> | null>(null)
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set())
  const [arriving, setArriving] = useState<ReadonlySet<string>>(new Set())
  const [locked, setLocked] = useState(false)
  /** Vad skärmen visar just nu: bara det får signal. */
  const view = useRef<{ station?: string; source: string | null }>({ source: null })

  useEffect(() => (locked ? onOrderAudioUnlocked(() => setLocked(false)) : undefined), [locked])

  const signal = useCallback((list: StationTicket[]) => {
    const before = seen.current
    seen.current = new Set([...(before ?? []), ...list.map(key)])
    if (!before) return
    const added = list.filter((t) => !before.has(key(t)) && t.kind !== 'tab_move' && t.status !== 'cancelled')
    if (!added.length) return
    setFresh((prev) => new Set([...prev, ...added.map(key)]))
    const { station: at, source: from } = view.current
    // Ingen station vald än (stationerna gick inte att hämta och skärmen var tom): allt hörs.
    const here = added.filter((t) => (!at || t.stationId === at) && (!from || (from === 'bord') === isTabTicket(t)))
    setArriving(new Set(here.map(key)))
    // Onlinebeställningar har redan orderlarmet; bordens bongar, MAKULERAD och SKICKA NU får ett slag.
    if (here.some((t) => isTabTicket(t) || t.kind === 'tab_void' || t.fire)) {
      void playTicketStrike().then((result) => setLocked(result === 'locked'))
    }
  }, [])

  // Ett svar som hämtades före en ändring, eller före en nyare hämtning, skriver inte över den.
  const edits = useRef(0)
  const seq = useRef(0)
  const refresh = useCallback(async () => {
    const mine = ++seq.current
    const at = edits.current
    const stale = () => mine !== seq.current || at !== edits.current
    try {
      const list = await listTickets(locationId)
      if (stale()) return
      signal(list)
      setTickets(list)
      setFetchedAt(Date.now())
      setLoadError(null)
    } catch (err) {
      if (stale()) return
      setLoadError(errorText(err, 'Bongarna kunde inte visas.'))
      return false
    }
  }, [locationId, signal])

  const loadStations = useCallback(() => {
    getRouting(locationId)
      .then((r) => { setStations(r.stations); setRoutingError(null) })
      .catch((err) => {
        // Utan stationslistan grupperas bongarna efter stationen de själva bär.
        setStations((prev) => prev ?? [])
        setRoutingError(errorText(err, 'Stationerna kunde inte hämtas.'))
      })
  }, [locationId])

  useEffect(() => {
    loadStations()
    void refresh()
  }, [loadStations, refresh])
  // Levande: var femte sekund medan skärmen syns, direkt vid fokus och efter egna ändringar.
  useLiveRefresh(refresh, { everyMs: KDS_POLL_MS, maxBackoffMs: SERVICE_MAX_BACKOFF_MS })

  // Webbläsarens utskrift: bara bongen syns på papperet (bestallningar.css @media print).
  useEffect(() => {
    if (!printing) return
    const done = () => setPrinting(null)
    window.addEventListener('afterprint', done)
    const timer = window.setTimeout(() => window.print(), 50)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('afterprint', done)
    }
  }, [printing])

  async function act(ticket: StationTicket, run: () => Promise<void>) {
    setBusy(key(ticket))
    setError(null)
    setNotice(null)
    try {
      await run()
    } catch (err) {
      setError(printErrorText(err, 'Bongen finns inte längre. Nu syns det senaste.'))
      void refresh()
    } finally {
      setBusy(null)
    }
  }

  function move(ticket: StationTicket, status: 'preparing' | 'ready' | 'sent') {
    void act(ticket, async () => {
      edits.current += 1
      const next = await setTicketStatus(locationId, ticket, status)
      edits.current += 1
      setTickets((prev) => (prev ?? []).map((t) => (key(t) === key(ticket) ? { ...t, ...next } : t)))
    })
  }

  function reprint(ticket: StationTicket) {
    void act(ticket, async () => {
      await reprintTicket(locationId, ticket)
      setNotice(`Bongen för ${isTabTicket(ticket) ? where(ticket, labels) : `#${ticket.number ?? ''}`} skickad till ${ticket.stationName} igen.`)
    })
  }

  const routed = stations ?? []
  // Flikar även för bongar på en station som routingen inte har: en ny skrivare, eller en borttagen.
  const onScreen = stationsOf((tickets ?? []).filter((t) => t.status !== 'cancelled'
    && (t.status !== 'ready' || !(fetchedAt - Date.parse(t.updatedAt ?? t.createdAt ?? '') >= READY_KEEP_MS))))
  const unknown = onScreen.filter((s) => !routed.some((r) => r.stationId === s.stationId))
  const list: Station[] = [...routed, ...unknown]
  // En okänd station hämtar routingen igen, en gång per station (en borttagen förblir okänd).
  const asked = useRef(new Set<string>())
  const unknownIds = stations === null ? '' : unknown.map((s) => s.stationId).join(' ')
  useEffect(() => {
    const added = unknownIds.split(' ').filter((id) => id && !asked.current.has(id))
    if (!added.length) return
    added.forEach((id) => asked.current.add(id))
    loadStations()
  }, [unknownIds, loadStations])
  const current = list.find((s) => s.stationId === station) ?? list[0]
  const now = fetchedAt
  const kind: TicketSource | null = source === 'bord' || source === 'avhamtning' ? source : null
  const currentId = current?.stationId
  useEffect(() => {
    view.current = { station: currentId, source: kind }
    // Byte av station eller källa spelar aldrig om inglidningen.
    return () => setArriving(new Set())
  }, [currentId, kind])
  const promised = (t: StationTicket) => (!isTabTicket(t) && t.mode !== 'table' && t.orderId ? readyTimes?.get(t.orderId) ?? t.pickupAt : undefined)
  const fromSource = (t: StationTicket) => !kind || (kind === 'bord') === isTabTicket(t)
  const ofStation = (tickets ?? []).filter((t) => t.stationId === current?.stationId && t.status !== 'cancelled' && fromSource(t))
  // Flyttlappar är bara information: små kort överst i tio minuter (eller tills OK).
  const slips = ofStation.filter((t) => {
    const at = Date.parse(t.placedAt ?? t.createdAt ?? '')
    return t.kind === 'tab_move' && t.status !== 'ready' && (Number.isNaN(at) || now - at < MOVE_SLIP_MS)
  })
  const mine = ofStation.filter((t) => t.kind !== 'tab_move')
  const open = mine.filter((t) => t.status !== 'ready')
    .sort((a, b) => byDue(promised(a) ?? a.placedAt ?? a.createdAt, promised(b) ?? b.placedAt ?? b.createdAt))
  const ready = mine.filter((t) => {
    const at = Date.parse(t.updatedAt ?? t.createdAt ?? '')
    return t.status === 'ready' && (Number.isNaN(at) || now - at < READY_KEEP_MS)
  })
  const count = (id?: string) => (tickets ?? []).filter((t) => t.stationId === id && t.kind !== 'tab_move' && fromSource(t) && (t.status === 'sent' || t.status === 'preparing')).length

  // Bongens bord-id (beställningens när bongen saknar eget): kortet och utskriften får samma bord.
  const tableIdOf = (t: StationTicket) => t.tableId ?? (t.orderId ? tableIds?.get(t.orderId) : undefined)

  function card(t: StationTicket) {
    const isBusy = busy === key(t)
    const tableId = tableIdOf(t)
    const tab = isTabTicket(t)
    const voided = t.kind === 'tab_void'
    const isNew = t.status === 'sent' && fresh.has(key(t))
    const allergies = [...new Set(t.entries.flatMap((e) => (e.allergy ? [e.allergy] : [])))].join(', ')
    const placed = t.placedAt ?? t.createdAt
    const due = promised(t)
    const timed = t.status !== 'ready' && !voided
    return (
      <article key={key(t)}
        className={`kds-ticket kds-ticket--${t.status}${t.allergy ? ' kds-ticket--allergy' : ''}${tab ? ' kds-ticket--tab' : ''}${voided ? ' kds-ticket--void' : ''}${isNew && arriving.has(key(t)) ? ' is-arriving' : ''}`}
        aria-label={`Bong ${ticketName(t, labels, tableId)}, ${voided ? 'makulerad' : TICKET_TEXT[t.status]}`}>
        <header className="kds-ticket-head">
          <span className={isNew ? 'ticket-state ticket-state--stamp' : 'ticket-state'}>{isNew ? 'NY' : STATE_TEXT[t.status]}</span>
          {tab ? <span className="order-number kds-round">R{t.round ?? ''}</span> : <span className="order-number">{t.number != null ? `#${t.number}` : null}</span>}
          {t.mode === 'table' || tab ? (
            <OrderTableLink tableId={tableId} tableLabel={t.tableLabel} labels={labels} date={date}
              className="order-place order-place--table kds-place" iconSize={20} />
          ) : (
            <span className="order-place">Avhämtning</span>
          )}
          {timed && due ? <PromisedTime at={due} now={clockNow} />
            : timed && placed ? <TicketAge at={placed} now={clockNow} />
              : <span className="order-time">{clock(placed)}</span>}
        </header>
        {tab && (t.waiter || t.covers) ? (
          <p className="kds-tab-meta">
            {[t.waiter, t.covers ? `${t.covers} gäster` : null].filter(Boolean).join(' · ')}
          </p>
        ) : null}
        {voided && <p className="kds-void" role="note">MAKULERAD{voidText(t) ? `: ${voidText(t)}` : ''}</p>}
        {t.fire && <p className="kds-fire" role="note">SKICKA NU: {tabCourseText(t.fire).toUpperCase()}</p>}
        {t.allergy && (
          <p className="kds-allergy" role="note">
            {allergies ? `Allergi: ${allergies}, kontrollera innan maten går ut` : 'Allergi: kontrollera innan maten går ut'}
          </p>
        )}
        {byCourse(t.entries).map((group) => (
          <div key={group.course ?? 'all'} className="kds-course">
            {group.course && <p className="kds-course-title">{group.course}</p>}
            <ul className="kds-lines">
              {group.entries.map((e, i) => (
                <li key={i}>
                  <strong>{e.quantity} ×</strong> {e.name}
                  {e.partOf && <span className="cell-muted"> ({e.partOf})</span>}
                  {e.options?.map((o) => <span key={o} className="kds-note">+ {o}</span>)}
                  {e.note && <span className="kds-note">{e.note}</span>}
                  {e.allergy && <span className="kds-line-allergy">Allergi: {e.allergy}</span>}
                </li>
              ))}
            </ul>
          </div>
        ))}
        {t.waiting?.length ? (
          <p className="kds-waiting">Väntar: {t.waiting.map((w) => `${tabCourseText(w.course)} ${w.quantity}`).join(', ')}</p>
        ) : null}
        {t.notes && !(voided && VOID_TEXT[t.notes]) && <p className="order-notes">”{t.notes}”</p>}
        <div className="order-actions">
          {t.status === 'sent' && (
            <button type="button" className="btn primary square" disabled={isBusy} onClick={() => move(t, 'preparing')}>Påbörja</button>
          )}
          {t.status === 'preparing' && (
            <button type="button" className="btn primary square" disabled={isBusy} onClick={() => move(t, 'ready')}>Klar</button>
          )}
          {t.status === 'ready' && (
            <button type="button" className="btn outline square" disabled={isBusy} onClick={() => move(t, 'preparing')}>Ångra klar</button>
          )}
          <span className="kds-print">
            <RowActions label="Skriv ut bongen" menu="always" icon="printer">
              <button type="button" className="row-action" disabled={isBusy} onClick={() => reprint(t)}>Skriv ut i {t.stationName}</button>
              <button type="button" className="row-action" onClick={() => setPrinting(t)}>Skriv ut här</button>
            </RowActions>
          </span>
        </div>
      </article>
    )
  }

  return (
    <div className="kds">
      <div className="kds-bar">
        {list.length > 1 && (
          <div className="kds-stations" role="group" aria-label="Station">
            {list.map((s) => (
              <button key={s.stationId} type="button" aria-pressed={s.stationId === current?.stationId}
                className={s.stationId === current?.stationId ? 'active' : ''} onClick={() => onStation(s.stationId!)}>
                {s.name} <span className="kds-count">{count(s.stationId)}</span>
              </button>
            ))}
          </div>
        )}
        {onSource && (
          <div className="kds-sources" role="group" aria-label="Visa bongar från">
            {SOURCES.map((s) => (
              <button key={s.label} type="button" aria-pressed={kind === s.id} className={kind === s.id ? 'active' : ''}
                onClick={() => onSource(s.id)}>
                {s.label}
              </button>
            ))}
          </div>
        )}
        {tools}
      </div>
      {(muted || locked) && (
        <button type="button" className="kds-sound" onClick={() => { unlockOrderAudio(); setLocked(false) }}>
          <Icon name="sound" size={20} />
          Tryck för att slå på ljudet
        </button>
      )}
      <ErrorNote text={error} />
      {notice && <p className="save-notice" role="status">{notice}</p>}
      {slips.length > 0 && (
        <ul className="kds-slips" aria-label="Flyttade bord">
          {slips.map((t) => (
            <li key={key(t)} className="kds-slip">
              <span>
                <b>FLYTTAD</b> {tableTitle(t.fromLabel ?? '')} till {tableTitle(t.toLabel ?? t.tableLabel ?? '')}
                <span className="cell-muted"> · {clock(t.placedAt ?? t.createdAt)}{t.waiter ? ` · ${t.waiter}` : ''}</span>
              </span>
              <button type="button" className="btn outline square" disabled={busy === key(t)} onClick={() => move(t, 'ready')}>OK</button>
            </li>
          ))}
        </ul>
      )}
      {loadError && <ErrorNote text={loadError} onRetry={() => void refresh()} />}
      {routingError && <ErrorNote text={routingError} onRetry={loadStations} />}
      {tickets === null || stations === null ? (
        <div className="kds-grid" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <SkelBox key={i} className="kds-ticket" h={180}>
              <SkelBlock w="40%" h={16} />
              <SkelBlock w="80%" />
              <SkelBlock w="60%" />
            </SkelBox>
          ))}
        </div>
      ) : (
        <>
          <h2 className={list.length > 1 ? 'orders-column-title sr-only' : 'orders-column-title'}>{current?.name ?? 'Bongar'} <span className="cell-muted">{open.length}</span></h2>
          {open.length ? <div className="kds-grid">{open.map(card)}</div> : <EmptyReceipt label="Inga bongar just nu." live={false} />}
          {ready.length > 0 && (
            <>
              <h2 className="orders-column-title">Klara <span className="cell-muted">{ready.length}</span></h2>
              <div className="kds-grid">{ready.map(card)}</div>
            </>
          )}
        </>
      )}
      {printing && (
        <div className="kds-paper" aria-hidden="true">
          <p>{printing.stationName.toUpperCase()}</p>
          <p className="kds-paper-big">
            {isTabTicket(printing)
              ? where(printing, labels, tableIdOf(printing)).toUpperCase()
              : `${printing.number != null ? `#${printing.number} ` : ''}${where(printing, labels, tableIdOf(printing))}`}
          </p>
          {printing.kind === 'tab_void' && <p className="kds-paper-big">MAKULERAD</p>}
          {printing.fire && <p className="kds-paper-big">SKICKA NU: {tabCourseText(printing.fire).toUpperCase()}</p>}
          {printing.allergy && <p className="kds-paper-big">!! ALLERGI !!</p>}
          {printing.pickupAt && <p className="kds-paper-big">HÄMTAS {clock(printing.pickupAt)}</p>}
          <p>
            {isTabTicket(printing)
              ? [`Runda ${printing.round ?? ''}`, printing.waiter, clock(printing.placedAt ?? printing.createdAt), printing.covers ? `${printing.covers} gäster` : null].filter(Boolean).join(' · ')
              : `Beställd ${clock(printing.placedAt ?? printing.createdAt)}`}
          </p>
          {byCourse(printing.entries).map((g) => (
            <div key={g.course ?? 'all'}>
              {g.course && <p>-- {g.course.toUpperCase()} --</p>}
              {g.entries.map((e, i) => (
                <p key={i}>
                  <b>{e.quantity} x {e.name}</b>
                  {e.partOf ? ` (${e.partOf})` : ''}
                  {e.options?.map((o) => <span key={o}><br /><b>+ {o}</b></span>)}
                  {e.note && <><br /><b>{e.note}</b></>}
                  {e.allergy && <><br /><b>ALLERGI: {e.allergy}</b></>}
                </p>
              ))}
            </div>
          ))}
          {printing.waiting?.length ? (
            <p>Väntar: {printing.waiting.map((w) => `${tabCourseText(w.course)} ${w.quantity}`).join(', ')}</p>
          ) : null}
          {printing.kind === 'tab_void' && voidText(printing) && <p>{voidText(printing)}</p>}
          {printing.notes && !(printing.kind === 'tab_void' && VOID_TEXT[printing.notes]) && <p><b>NOTERING: {printing.notes}</b></p>}
        </div>
      )}
    </div>
  )
}
