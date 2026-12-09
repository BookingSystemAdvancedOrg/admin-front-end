import { useEffect, useRef, useState } from 'react'
import QRCode from 'qrcode'
import { tokens } from '@booqy/brand'
import { errorText, restaurantSign, restaurantSignStatus } from './cateringApi'
import type { CateringRequest } from './cateringApi'
import { ErrorNote } from '../../shared/ErrorNote'
import { ApiError } from '../../shared/api'

/** BankID: status en gång i sekunden (QR-koden byts varje sekund). */
export const SIGN_POLL_MS = 1_000
/** Tillbaka från signeringstjänsten: så många statusfrågor, med så långt mellanrum. */
export const RETURN_CHECKS = 5
export const RETURN_CHECK_MS = 2_000
/** Så många tappade statussvar i rad (nätet, 429) innan signeringen visar fel. */
export const POLL_MISSES = 3

/** BankID:s rekommenderade texter (RFA, developers.bankid.com/ui-resources/user-messages). */
const RFA = {
  1: 'Starta BankID-appen.',
  '1qr': 'Starta BankID-appen och skanna QR-koden.',
  3: 'Åtgärden avbröts. Försök igen.',
  6: 'Åtgärden avbröts.',
  8: 'BankID-appen svarar inte. Kontrollera att den är startad och att du har internetanslutning. Försök sedan igen.',
  9: 'Skriv in din säkerhetskod i BankID-appen och välj Identifiera eller Skriv under.',
  13: 'Försöker starta BankID-appen.',
  '15a': 'Söker efter BankID. Säkerställ att du har ett giltigt BankID på den här datorn. Om du har ett BankID på kort, sätt in kortet i kortläsaren.',
  '15b': 'Söker efter BankID. Säkerställ att du har ett giltigt BankID på den här enheten.',
  16: 'Ditt BankID är för gammalt eller spärrat. Använd ett annat BankID eller skaffa ett nytt hos din bank.',
  '17a': 'Du verkar inte ha BankID-appen/programmet. Installera den och skaffa ett BankID hos din bank.',
  '17b': 'Misslyckades att läsa av QR-koden. Starta BankID-appen och läs av QR-koden.',
  21: 'En identifiering eller underskrift pågår.',
  22: 'Något gick fel. Försök igen.',
}

/** Texter som inte kommer från BankID:s hintCodes. */
const OTHER: Record<string, string> = {
  checking: 'Kontrollerar signeringen',
  rejected: 'Signeringen avbröts. Gör en ny version av offerten för att börja om.',
  canceled: 'Den här versionen av offerten kan inte signeras längre. Gör en ny version av offerten.',
  timedout: 'Tiden för att signera tog slut. Gör en ny version av offerten.',
}

/**
 * Texten för en hintCode medan signeringen pågår. `launched`: appen
 * startades på den här enheten (autostart), annars visas QR-koden.
 */
export function pendingText(hint: string | undefined, mobile: boolean, launched: boolean): string {
  if (hint && OTHER[hint]) return OTHER[hint]
  switch (hint) {
    case 'outstandingTransaction': return launched ? RFA[13] : mobile ? RFA[1] : RFA['1qr']
    case 'noClient': return mobile ? RFA[1] : RFA['1qr']
    case 'started': return mobile ? RFA['15b'] : RFA['15a']
    case 'userSign': return RFA[9]
    default: return RFA[21]
  }
}

/**
 * Texten när signeringen misslyckades (status failed). `autostart`: appen
 * startades på den här enheten (mobilen, eller Öppna BankID-appen på datorn),
 * annars lästes QR-koden (startFailed: RFA17A eller RFA17B).
 */
export function failedText(hint: string | undefined, autostart: boolean): string {
  if (hint && OTHER[hint]) return OTHER[hint]
  switch (hint) {
    case 'userCancel': return RFA[6]
    case 'expiredTransaction': return RFA[8]
    case 'certificateErr': return RFA[16]
    case 'startFailed': return autostart ? RFA['17a'] : RFA['17b']
    case 'cancelled': return RFA[3]
    default: return RFA[22]
  }
}

const isMobile = () => /android|iphone|ipad|ipod/i.test(navigator.userAgent)

/** Hintkoder där appen inte har läst QR-koden än. */
const SHOW_QR = new Set(['outstandingTransaction', 'noClient'])

/** BankID på samma enhet: app-länken på mobilen, bankid:/// på datorn. */
export function bankidLink(token: string, mobile = isMobile()): string {
  const t = encodeURIComponent(token)
  return mobile ? `https://app.bankid.com/?autostarttoken=${t}&redirect=null` : `bankid:///?autostarttoken=${t}&redirect=null`
}

/**
 * Restaurangen signerar offertversionen med BankID. Kunden först: när kunden
 * har signerat (customer_signed), då blir avtalet bindande. Den gamla
 * ordningen: steg 2, innan den kan skickas till kunden. Signeringen sker här
 * (QR-kod, eller appen på samma enhet) eller på signeringstjänstens egen
 * sida, beroende på vad servern svarar.
 */
export function RestaurantSigning({ request, onSigned, returned, autoStart = false, onAutoStarted }: {
  request: CateringRequest
  onSigned: (r?: CateringRequest) => void
  /** Tillbaka från signeringstjänstens sida (?signering=klar). */
  returned: boolean
  /** Nästa: signera was just pressed: start BankID at once, no second press. */
  autoStart?: boolean
  /** Called when the auto start fired, so the page turns autoStart off (one shot, survives remounts). */
  onAutoStarted?: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [bankid, setBankid] = useState<{ hint?: string; qr?: string; autoStartToken?: string; launched?: boolean } | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const asked = useRef(false)
  // false after unmount: a status answer that arrives late schedules nothing more.
  const alive = useRef(true)
  // Bumped by each start and by Avbryt: answers for an older signing are dropped.
  const run = useRef(0)
  // The app was started on this device (phone, or Öppna BankID-appen on a computer).
  const launched = useRef(false)
  const boxRef = useRef<HTMLDivElement>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const wasSigning = useRef(false)

  useEffect(() => {
    // true again on StrictMode's second mount
    alive.current = true
    return () => {
      alive.current = false
      window.clearTimeout(timer.current)
    }
  }, [])

  const current = (r: number) => alive.current && r === run.current

  // Nästa: signera goes straight into the signing (once per mount).
  const autoStarted = useRef(false)
  useEffect(() => {
    if (!autoStart || returned || autoStarted.current) return
    autoStarted.current = true
    onAutoStarted?.()
    void start()
  }, [autoStart, returned]) // eslint-disable-line react-hooks/exhaustive-deps

  // Fokus: in i rutan när signeringen startar, tillbaka till knappen när den slutar.
  const signing = Boolean(bankid)
  const checking = bankid?.hint === 'checking'
  useEffect(() => {
    if (signing && !checking) boxRef.current?.focus()
    else if (!signing && wasSigning.current && (!document.activeElement || document.activeElement === document.body)) btnRef.current?.focus()
    wasSigning.current = signing
  }, [signing, checking])

  // Tillbaka från tjänstens sida: fråga hur det gick, några gånger om
  // tjänsten inte hunnit registrera signaturen.
  useEffect(() => {
    if (!returned || asked.current) return
    asked.current = true
    let tries = 0
    setBankid({ hint: 'checking' })
    const check = async () => {
      try {
        const r = await restaurantSignStatus(request.locationId, request.requestId)
        if (!alive.current) return
        if (r.state === 'pending' && ++tries < RETURN_CHECKS) {
          timer.current = window.setTimeout(() => void check(), RETURN_CHECK_MS)
          return
        }
        setBankid(null)
        if (r.state === 'signed') onSigned(r.request)
        else if (r.state === 'failed') setError(failedText(r.hint, isMobile()))
        else setError('Signeringen är inte klar än. Sidan visar den så fort den är klar.')
      } catch (err) {
        if (!alive.current) return
        setBankid(null)
        // no_signing_started: ingen signering väntar (t.ex. sidan laddades om), knappen räcker
        if (!(err instanceof Error && err.message === 'no_signing_started')) setError(errorText(err, 'Signeringen blev inte klar.'))
      }
    }
    void check()
  }, [returned, request.locationId, request.requestId, onSigned])

  const qr = async (data?: string) => (data ? QRCode.toDataURL(data, { margin: 1, width: 240, color: { light: tokens.palette.snow } }).catch(() => undefined) : undefined)

  async function poll(r0: number, misses = 0) {
    const began = Date.now()
    const next = (m: number) => {
      // En ny QR-kod varje sekund: räkna bort tiden svaret tog.
      timer.current = window.setTimeout(() => void poll(r0, m), Math.max(0, SIGN_POLL_MS - (Date.now() - began)))
    }
    try {
      const r = await restaurantSignStatus(request.locationId, request.requestId)
      if (!current(r0)) return
      if (r.state === 'pending') {
        const image = await qr(r.qrData)
        if (!current(r0)) return
        setBankid((b) => (b ? { ...b, hint: r.hint, ...(image ? { qr: image } : {}) } : b))
        next(0)
        return
      }
      setBankid(null)
      if (r.state === 'signed') onSigned(r.request)
      else setError(failedText(r.hint, isMobile() || launched.current))
    } catch (err) {
      if (!current(r0)) return
      // Statusfrågan har inga omförsök (tyst anrop): ett tappat svar eller 429 avbryter inte signeringen.
      if (err instanceof ApiError && (err.status === 0 || err.status === 429) && misses + 1 < POLL_MISSES) {
        next(misses + 1)
        return
      }
      setBankid(null)
      setError(errorText(err, 'Signeringen blev inte klar.'))
    }
  }

  async function start() {
    const r0 = ++run.current
    setBusy(true)
    setError(null)
    try {
      const s = await restaurantSign(request.locationId, request.requestId)
      if (!current(r0)) return
      if (s.kind === 'redirect' && s.url) {
        window.location.assign(s.url)
        return
      }
      const launch = isMobile() && Boolean(s.autoStartToken)
      launched.current = launch
      const image = await qr(s.qrData)
      if (!current(r0)) return
      setBankid({ hint: 'outstandingTransaction', qr: image, autoStartToken: s.autoStartToken, launched: launch })
      if (launch && s.autoStartToken) window.location.href = bankidLink(s.autoStartToken)
      timer.current = window.setTimeout(() => void poll(r0), SIGN_POLL_MS)
    } catch (err) {
      if (current(r0)) setError(errorText(err, 'Signeringen blev inte klar.'))
    } finally {
      if (alive.current) setBusy(false)
    }
  }

  /** Avbryt: slutar fråga. Nästa Signera med BankID avbryter den gamla ordern hos BankID (servern). */
  function cancel() {
    run.current++
    window.clearTimeout(timer.current)
    setBankid(null)
    setError(null)
  }

  return (
    <div className="restaurant-signing">
      {/* Alltid på sidan, så att skärmläsaren läser upp även den första texten. */}
      <p className="bankid-status" role="status" aria-live="polite">
        {bankid && pendingText(bankid.hint, isMobile(), Boolean(bankid.launched))}
        {checking && <span className="checking-dots" aria-hidden="true" />}
      </p>
      {bankid ? (
        <div className="bankid-box" ref={boxRef} tabIndex={-1} role="group" aria-label="Signera med BankID">
          {/* QR-koden bara tills appen har läst den (BankID: dölj vid started/userSign). */}
          {bankid.qr && !isMobile() && SHOW_QR.has(bankid.hint ?? '') && (
            <img className="bankid-qr" src={bankid.qr} alt="QR-kod för BankID" />
          )}
          {bankid.autoStartToken && SHOW_QR.has(bankid.hint ?? '') && (
            <a className="btn outline square" href={bankidLink(bankid.autoStartToken)}
              onClick={() => { launched.current = true; setBankid((b) => (b ? { ...b, launched: true } : b)) }}>
              {bankid.launched ? 'Starta BankID-appen' : 'Öppna BankID-appen'}
            </a>
          )}
          {!checking && (
            <button type="button" className="btn outline square" onClick={cancel}>Avbryt</button>
          )}
        </div>
      ) : (
        <button type="button" ref={btnRef} className="btn primary square" disabled={busy} onClick={() => void start()}>
          {busy ? 'Startar…' : 'Signera med BankID'}
        </button>
      )}
      <ErrorNote text={error} />
    </div>
  )
}
