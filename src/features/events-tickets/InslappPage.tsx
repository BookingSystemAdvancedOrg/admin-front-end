import { useCallback, useEffect, useRef, useState } from 'react'
import { Bar, Button, Card, Field, Input, Printing } from '@booqy/brand'
import { errorText } from '../../shared/errors'
import { ErrorNote } from '../../shared/ErrorNote'
import { ERRORS, TICKET_LABEL, getGuestList, newId, sendCheckIns, type CheckIn, type Ticket } from './api'
import { clearScan, loadScan, parseCode, saveScan, signature, type ScanState } from './scanStore'
import { BackButton } from '../../shared/BackButton'
import { Icon } from '../../shared/Icon'
import { useLiveRefresh } from '../../shared/live'

interface Detector { detect: (source: HTMLVideoElement) => Promise<{ rawValue: string }[]> }
type DetectorCtor = { new (opts: { formats: string[] }): Detector; getSupportedFormats?: () => Promise<string[]> }
type Tone = 'success' | 'warning' | 'danger'

const SYNC_MS = 15000
/** Så länge ignorerar kameran en kod som inte fanns i listan, innan den provas igen. */
const RESCAN_MS = 3000
/** Så länge ska koden ha varit ur bild innan samma kod läses igen. */
const GONE_MS = 1500
/** Ungefär åtta läsningar i sekunden. */
const READ_MS = 125
const READ_SIZE = 640
/** Så länge står svaret över kamerabilden. */
const FLASH_MS = 2000

/** Läser QR-koden i kamerabilden: webbläsarens egen läsare, annars jsQR (hämtas först vid första trycket). */
async function qrReader(): Promise<(video: HTMLVideoElement) => Promise<string>> {
  const Ctor = (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector
  const formats = Ctor?.getSupportedFormats ? await Ctor.getSupportedFormats().catch(() => []) : ['qr_code']
  if (Ctor && formats.includes('qr_code')) {
    const detector = new Ctor({ formats: ['qr_code'] })
    return async (video) => (await detector.detect(video))[0]?.rawValue ?? ''
  }
  const { default: jsQR } = await import('jsqr')
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d', { willReadFrequently: true })
  return async (video) => {
    const { videoWidth: width, videoHeight: height } = video
    if (!context || !width || !height) return ''
    const scale = Math.min(1, READ_SIZE / Math.max(width, height))
    canvas.width = Math.round(width * scale)
    canvas.height = Math.round(height * scale)
    context.drawImage(video, 0, 0, canvas.width, canvas.height)
    return jsQR(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)?.data ?? ''
  }
}

function time(iso?: string): string {
  return iso ? new Date(iso).toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' }) : ''
}

/**
 * Insläppet vid dörren (ägare och personal): gästlistan med sök, "Släpp in"
 * per biljett, kameraskanning (BarcodeDetector eller jsQR) och en
 * inskriven kod som reserv. Fungerar utan nät: koden kontrolleras med
 * tillfällets scan-nyckel och insläppen köas tills de kan skickas.
 */
export default function InslappPage({ locationId, eventId, occurrenceId }: { locationId: string; eventId: string; occurrenceId: string }) {
  const [state, setState] = useState<ScanState | null>(null)
  const [search, setSearch] = useState('')
  const [code, setCode] = useState('')
  const [notice, setNotice] = useState<{ tone: Tone; text: string } | null>(null)
  const [flash, setFlash] = useState<{ tone: Tone; word: string } | null>(null)
  const say = useCallback((tone: Tone, text: string, word?: string) => {
    setNotice({ tone, text })
    if (word) setFlash({ tone, word })
  }, [])
  useEffect(() => {
    if (!flash) return
    const id = window.setTimeout(() => setFlash(null), FLASH_MS)
    return () => window.clearTimeout(id)
  }, [flash])
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine)
  const [camera, setCamera] = useState(false)
  /** Gästlistan kunde inte hämtas och det finns ingen sparad: visas med Försök igen. */
  const [loadError, setLoadError] = useState<string | null>(null)
  const stateRef = useRef<ScanState | null>(null)
  /** Pågående sändning: en ref, så sync och admit inte byts ut (kameran startar annars om). */
  const syncingRef = useRef(false)
  /** Senaste sync, för att skicka det som köades under en pågående sändning direkt efteråt. */
  const syncRef = useRef<() => Promise<void>>(async () => {})
  const videoRef = useRef<HTMLVideoElement | null>(null)
  /** Gästlistans hämtningar i ordning: ett äldre svar skriver aldrig över ett nyare. */
  const asked = useRef(0)
  const applied = useRef(0)

  const update = useCallback(async (next: ScanState) => {
    stateRef.current = next
    setState(next)
    await saveScan(occurrenceId, next)
  }, [occurrenceId])

  /** false = listan kunde inte hämtas. */
  const refresh = useCallback(async () => {
    const saved = stateRef.current ?? await loadScan(occurrenceId)
    if (!stateRef.current) {
      stateRef.current = saved
      setState(saved)
    }
    try {
      const mine = ++asked.current
      const list = await getGuestList(locationId, eventId, occurrenceId)
      if (mine < applied.current) return true
      applied.current = mine
      // Insläpp som gjordes medan listan hämtades ligger i stateRef, inte i `saved`.
      await update({ ...(stateRef.current ?? saved), list })
      setLoadError(null)
      return true
    } catch (err) {
      if (!stateRef.current?.list) setLoadError(errorText(err, 'Gästlistan kunde inte visas.', ERRORS))
      return false
    }
  }, [eventId, locationId, occurrenceId, update])

  const sync = useCallback(async () => {
    const current = stateRef.current
    if (!current || !current.queue.length || syncingRef.current) return
    syncingRef.current = true
    let ok = false
    try {
      const batch = current.queue.slice(0, 200)
      const { results } = await sendCheckIns(locationId, eventId, occurrenceId, batch)
      const sent = new Set(batch.map((c) => c.clientId))
      const already = results.filter((r) => r.status === 'already')
      for (const r of already) {
        const item = batch.find((c) => c.clientId === r.clientId)
        // Serverns tid saknar millisekunder: jämför på sekunden, så ett eget omförsök inte varnar.
        if (item && Math.floor(Date.parse(current.local[item.ticketId] ?? '') / 1000) !== Math.floor(Date.parse(r.at ?? '') / 1000)) {
          say('warning', `Redan insläppt ${time(r.at)}${r.by ? ` av ${r.by}` : ''}.`, `Redan insläppt ${time(r.at)}`)
        }
      }
      const latest = stateRef.current ?? current
      // Återbetald, överlåten eller falsk biljett: den är inte insläppt, stoppa gästen.
      const local = { ...latest.local }
      const stopped: string[] = []
      const refused = new Set<string>()
      for (const r of results) {
        const item = r.status === 'void' || r.status === 'invalid' ? batch.find((c) => c.clientId === r.clientId) : undefined
        if (!item) continue
        delete local[item.ticketId]
        refused.add(item.ticketId)
        stopped.push(latest.list?.tickets.find((t) => t.ticketId === item.ticketId)?.holderName || 'okänd gäst')
      }
      if (stopped.length) say('danger', `Biljetten gäller inte, stoppa gästen: ${stopped.join(', ')}.`, 'Gäller inte')
      // Även i den sparade listan: går den inte att hämta om nu ska samma kod inte ge Välkommen igen.
      const list = latest.list && refused.size
        ? { ...latest.list, tickets: latest.list.tickets.map((t) => (refused.has(t.ticketId) ? { ...t, status: 'void' as const } : t)) }
        : latest.list
      await update({ ...latest, list, local, queue: latest.queue.filter((c) => !sent.has(c.clientId)) })
      await refresh()
      const done = stateRef.current
      const ended = done?.list && done.queue.length === 0 && Date.now() > Date.parse(occurrenceEnd(occurrenceId)) + 86400000
      if (ended) await clearScan(occurrenceId)
      ok = true
    } catch {
      // Inget nät eller servern svarar inte: kön ligger kvar och skickas nästa gång.
    } finally {
      syncingRef.current = false
    }
    // Insläpp som köades medan vi skickade går iväg direkt, inte först vid nästa intervall.
    if (ok && stateRef.current?.queue.length) void syncRef.current()
  }, [eventId, locationId, occurrenceId, refresh, say, update])
  useEffect(() => { syncRef.current = sync }, [sync])

  useEffect(() => { void refresh() }, [refresh])

  useEffect(() => {
    const up = () => {
      setOnline(true)
      if (stateRef.current?.list) void sync()
      else void refresh()
    }
    const down = () => setOnline(false)
    window.addEventListener('online', up)
    window.addEventListener('offline', down)
    const timer = window.setInterval(() => { void sync() }, SYNC_MS)
    return () => {
      window.removeEventListener('online', up)
      window.removeEventListener('offline', down)
      window.clearInterval(timer)
    }
  }, [refresh, sync])

  // Biljetter köps, återbetalas och släpps in vid en annan dörr medan sidan är öppen.
  // Städat efter evenemanget hämtas inget mer (det skulle spara listan igen).
  const ended = Date.now() > Date.parse(occurrenceEnd(occurrenceId)) + 86400000
  useLiveRefresh(() => (syncingRef.current ? true : refresh()), { enabled: !ended, everyMs: SYNC_MS })

  /** false = biljetten finns inte i den sparade listan och en ny gick inte att hämta (kan provas igen). */
  const admit = useCallback(async (ticketId: string, sig: string | null) => {
    const current = stateRef.current
    // Utan scan-nyckel (Booqy-support får ingen) går insläpp inte att signera.
    if (!current?.list?.scanKey) return true
    const expected = await signature(current.list.scanKey, ticketId)
    const realSig = sig ?? expected
    if (realSig !== expected) {
      say('danger', 'Biljetten gäller inte för det här tillfället.', 'Gäller inte')
      return true
    }
    const find = () => stateRef.current?.list?.tickets.find((t) => t.ticketId === ticketId)
    let ticket = find()
    if (!ticket) {
      // Äkta kod men okänd här: troligen köpt efter att listan hämtades.
      const fetched = await refresh()
      ticket = find()
      if (!ticket && fetched) {
        // Färsk lista utan biljetten: servern utelämnar den som lämnats över. Provas inte igen.
        say('danger', 'Biljetten gäller inte. Den kan ha lämnats över till någon annan.', 'Gäller inte')
        return true
      }
    }
    if (!ticket) {
      say('danger', 'Biljetten finns inte i den sparade gästlistan. Kontrollera uppkopplingen och försök igen.', 'Gäller inte')
      return false
    }
    if (ticket.status !== 'valid' || current.local[ticketId]) {
      const at = current.local[ticketId] ?? ticket.checkedInAt
      if (ticket.status === 'checked_in' || current.local[ticketId]) say('warning', `Redan insläppt ${time(at)}.`, `Redan insläppt ${time(at)}`)
      else say('danger', `Biljetten gäller inte (${TICKET_LABEL[ticket.status].toLowerCase()}).`, 'Gäller inte')
      return true
    }
    // Efter väntan på signaturen: utgå från det senaste läget, så ett annat insläpp
    // eller en uppdaterad gästlista under tiden inte skrivs över.
    const now = stateRef.current ?? current
    if (now.local[ticketId]) {
      say('warning', `Redan insläppt ${time(now.local[ticketId])}.`, `Redan insläppt ${time(now.local[ticketId])}`)
      return true
    }
    const at = new Date().toISOString()
    const item: CheckIn = { ticketId, sig: realSig, at, clientId: newId() }
    await update({ ...now, queue: [...now.queue, item], local: { ...now.local, [ticketId]: at } })
    say('success', `Välkommen, ${ticket.holderName || 'gäst'}! ${ticket.typeName}`, `Välkommen, ${ticket.holderName || 'gäst'}`)
    void sync()
    return true
  }, [refresh, say, sync, update])

  async function submitCode(e: React.FormEvent) {
    e.preventDefault()
    const parsed = parseCode(code)
    if (!parsed) {
      say('danger', 'Koden känns inte igen. Skriv av hela koden under QR-koden.', 'Gäller inte')
      return
    }
    // Koden står kvar om biljetten inte fanns i listan, så den kan provas igen.
    if (await admit(parsed.ticketId, parsed.sig)) setCode('')
  }

  useEffect(() => {
    if (!camera) return
    if (!navigator.mediaDevices?.getUserMedia) {
      say('warning', 'Den här webbläsaren kan inte läsa QR-koder med kameran. Skriv in koden i stället.')
      setCamera(false)
      return
    }
    let stream: MediaStream | null = null
    let stopped = false
    let timer = 0
    let last = ''
    let lastSeen = 0
    void Promise.all([
      navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }).then((s) => {
        stream = s
        // Stängd medan kameran startade: släck den direkt.
        if (stopped) s.getTracks().forEach((t) => t.stop())
        return s
      }),
      qrReader(),
    ]).then(async ([s, read]) => {
      const video = videoRef.current
      if (!video || stopped) return
      video.srcObject = s
      await video.play().catch(() => undefined)
      // Svaret står över bilden: hela rutan ska synas.
      video.scrollIntoView?.({ block: 'center' })
      const tick = async () => {
        if (stopped) return
        try {
          const raw = await read(video)
          // Koden har varit borta ur bild en stund: visas den igen är det ett nytt försök.
          // Enstaka bilder som inte går att läsa räknas inte.
          if (raw && raw === last) lastSeen = Date.now()
          else if (last && Date.now() - lastSeen > GONE_MS) last = ''
          const parsed = raw && raw !== last ? parseCode(raw) : null
          if (parsed) {
            last = raw
            const found = await admit(parsed.ticketId, parsed.sig)
            // Efter svaret: medan det väntas läses inga bilder.
            lastSeen = Date.now()
            if (!found) window.setTimeout(() => { if (last === raw) last = '' }, RESCAN_MS)
          }
        } catch {
          // en bild som inte gick att läsa: nästa
        }
        timer = window.setTimeout(() => { void tick() }, READ_MS)
      }
      void tick()
    }).catch(() => {
      if (stopped) return
      say('warning', 'Kameran gick inte att starta. Skriv in koden i stället.')
      setCamera(false)
    })
    return () => {
      stopped = true
      window.clearTimeout(timer)
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [admit, camera, say])

  const list = state?.list
  const canAdmit = Boolean(list?.scanKey)
  const localCount = state ? Object.keys(state.local).filter((id) => list?.tickets.find((t) => t.ticketId === id)?.status === 'valid').length : 0
  const checkedIn = (list?.counters.checkedIn ?? 0) + localCount
  const sold = list?.counters.sold ?? 0
  const needle = search.trim().toLowerCase()
  const rows: Ticket[] = (list?.tickets ?? []).filter((t) => !needle || t.holderName.toLowerCase().includes(needle))

  return (
    <>
      <div className="back-row"><BackButton to={`/evenemang/${encodeURIComponent(eventId)}`}>Tillbaka till evenemanget</BackButton></div>
      {!online || (state?.queue.length ?? 0) > 0 ? (
        <Bar variant="banner" tone={online ? 'info' : 'warning'}>
          {online ? `${state?.queue.length} insläpp skickas…` : `Ingen anslutning. Insläppen sparas här och skickas när nätet är tillbaka (${state?.queue.length ?? 0} i kö).`}
        </Bar>
      ) : null}
      {!list ? (loadError
        ? <ErrorNote text={loadError} onRetry={() => { setLoadError(null); void refresh() }} />
        : <Printing label="Hämtar gästlistan" />) : (
        <>
          {canAdmit ? <Card title="Insläpp">
            <Bar variant="meter" value={checkedIn} max={Math.max(sold, 1)} label="Insläppta"
              valueText={`${checkedIn} insläppta av ${sold} sålda (${list?.counters.capacity ?? 0} platser)`} />
            {/* Före fältet och kameran: på telefonen hamnade "stoppa gästen" annars bakom menyn längst ner. */}
            <div className="evenemang-door-notice" aria-live="polite">
              {notice ? <Bar variant="banner" tone={notice.tone} onDismiss={() => setNotice(null)} dismissLabel="Stäng">{notice.text}</Bar> : null}
            </div>
            <Button type="button" variant="primary" className="evenemang-scanbtn" onClick={() => { setFlash(null); setCamera((c) => !c) }}>
              {camera ? 'Stäng kameran' : 'Skanna biljett'}
            </Button>
            {camera ? (
              <div className="evenemang-camera">
                <video ref={videoRef} className="evenemang-video" muted playsInline aria-label="Kamerabild för QR-koder" />
                {/* Banderollen ovanför läses upp; det här är samma svar, stort, för ögat. */}
                {flash ? (
                  <div className="evenemang-result" data-tone={flash.tone} aria-hidden="true">
                    <Icon name={flash.tone === 'success' ? 'check' : flash.tone === 'warning' ? 'ticket' : 'close'} size={48} />
                    <strong>{flash.word}</strong>
                  </div>
                ) : null}
              </div>
            ) : null}
            <form onSubmit={(e) => { void submitCode(e) }} className="evenemang-code">
              <Field label="Biljettkod" hint="Står under QR-koden på biljetten.">
                <Input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" spellCheck={false} />
              </Field>
              <Button type="submit" variant="secondary">Släpp in</Button>
            </form>
          </Card> : null}
          <Card title="Gästlista">
            <Field label="Sök på namn">
              <Input value={search} onChange={(e) => setSearch(e.target.value)} />
            </Field>
            {list && rows.length === 0 ? <p className="admin-empty">Inga biljetter.</p> : null}
            {rows.length ? (
              <div className="table-scroll" tabIndex={0}>
                <table className="data-table evenemang-table">
                  <thead><tr><th scope="col">Namn</th><th scope="col">Biljett</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Åtgärd</span></th></tr></thead>
                  <tbody>
                    {rows.map((t) => {
                      const localAt = state?.local[t.ticketId]
                      const label = localAt && t.status === 'valid' ? `Insläppt ${time(localAt)}` : t.status === 'checked_in' ? `Insläppt ${time(t.checkedInAt)}` : TICKET_LABEL[t.status]
                      return (
                        <tr key={t.ticketId}>
                          <td>{t.holderName || 'Namn saknas'}</td>
                          <td data-label="Biljett">{t.typeName}</td>
                          <td data-label="Status"><span className="status-badge">{label}</span></td>
                          <td>
                            {canAdmit && t.status === 'valid' && !localAt ? (
                              <Button size="sm" variant="secondary" onClick={() => { void admit(t.ticketId, null) }}>Släpp in</Button>
                            ) : null}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            ) : null}
          </Card>
        </>
      )}
    </>
  )
}

/** occurrenceId = <eventId>-<YYYYMMDDTHHMMZ>: starten räcker för städningen dagen efter. */
function occurrenceEnd(occurrenceId: string): string {
  const m = /-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})Z$/.exec(occurrenceId)
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00Z` : new Date().toISOString()
}
