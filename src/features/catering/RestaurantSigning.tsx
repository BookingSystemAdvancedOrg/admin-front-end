import { useEffect, useRef, useState } from 'react'
import QRCode from 'qrcode'
import { tokens } from '@booqy/brand'
import { errorText, restaurantSign, restaurantSignStatus } from './cateringApi'
import type { CateringRequest } from './cateringApi'
import { ErrorNote } from '../../shared/ErrorNote'

/** BankID: status en gång i sekunden (QR-koden byts varje sekund). */
export const SIGN_POLL_MS = 1_000
/** Tillbaka från signeringstjänsten: så många statusfrågor, med så långt mellanrum. */
export const RETURN_CHECKS = 5
export const RETURN_CHECK_MS = 2_000

/** BankID:s rekommenderade texter (RFA) medan signeringen pågår. */
const RFA = {
  1: 'Starta BankID-appen.',
  '1qr': 'Starta BankID-appen och skanna QR-koden.',
  3: 'Åtgärden avbruten. Försök igen.',
  6: 'Åtgärden avbruten.',
  8: 'BankID-appen svarar inte. Kontrollera att den är startad och att du har internetanslutning. Om du inte har något giltigt BankID kan du hämta ett hos din bank. Försök sedan igen.',
  9: 'Skriv in din säkerhetskod i BankID-appen och välj Skriv under.',
  13: 'Försöker starta BankID-appen.',
  14: 'Söker efter BankID, det kan ta en liten stund…',
  16: 'Det BankID du försöker använda är för gammalt eller spärrat. Använd ett annat BankID eller hämta ett nytt hos din internetbank.',
  '17a': 'BankID-appen verkar inte finnas i din dator eller telefon. Installera den och hämta ett BankID hos din internetbank. Installera appen från din appbutik eller https://install.bankid.com.',
  '17b': 'Misslyckades att läsa av QR-koden. Starta BankID-appen och läs av QR-koden. Kontrollera att BankID-appen är uppdaterad. Om du inte har BankID-appen måste du installera den och hämta ett BankID hos din internetbank. Installera appen från din appbutik eller https://install.bankid.com.',
  21: 'Underskrift pågår.',
  22: 'Okänt fel. Försök igen.',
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
    case 'started': return RFA[14]
    case 'userSign': return RFA[9]
    default: return RFA[21]
  }
}

/** Texten när signeringen misslyckades (status failed). */
export function failedText(hint: string | undefined, mobile: boolean): string {
  if (hint && OTHER[hint]) return OTHER[hint]
  switch (hint) {
    case 'userCancel': return RFA[6]
    case 'expiredTransaction': return RFA[8]
    case 'certificateErr': return RFA[16]
    case 'startFailed': return mobile ? RFA['17a'] : RFA['17b']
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

  useEffect(() => () => window.clearTimeout(timer.current), [])

  // Nästa: signera goes straight into the signing (once per mount).
  const autoStarted = useRef(false)
  useEffect(() => {
    if (!autoStart || returned || autoStarted.current) return
    autoStarted.current = true
    onAutoStarted?.()
    void start()
  }, [autoStart, returned]) // eslint-disable-line react-hooks/exhaustive-deps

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
        if (r.state === 'pending' && ++tries < RETURN_CHECKS) {
          timer.current = window.setTimeout(() => void check(), RETURN_CHECK_MS)
          return
        }
        setBankid(null)
        if (r.state === 'signed') onSigned(r.request)
        else if (r.state === 'failed') setError(failedText(r.hint, isMobile()))
        else setError('Signeringen är inte klar än. Sidan visar den så fort den är klar.')
      } catch (err) {
        setBankid(null)
        // no_signing_started: ingen signering väntar (t.ex. sidan laddades om), knappen räcker
        if (!(err instanceof Error && err.message === 'no_signing_started')) setError(errorText(err, 'Signeringen blev inte klar.'))
      }
    }
    void check()
  }, [returned, request.locationId, request.requestId, onSigned])

  const qr = async (data?: string) => (data ? QRCode.toDataURL(data, { margin: 1, width: 240, color: { light: tokens.palette.snow } }).catch(() => undefined) : undefined)

  async function poll() {
    const began = Date.now()
    try {
      const r = await restaurantSignStatus(request.locationId, request.requestId)
      if (r.state === 'pending') {
        const image = await qr(r.qrData)
        setBankid((b) => (b ? { ...b, hint: r.hint, ...(image ? { qr: image } : {}) } : b))
        // En ny QR-kod varje sekund: räkna bort tiden svaret tog.
        timer.current = window.setTimeout(() => void poll(), Math.max(0, SIGN_POLL_MS - (Date.now() - began)))
        return
      }
      setBankid(null)
      if (r.state === 'signed') onSigned(r.request)
      else setError(failedText(r.hint, isMobile()))
    } catch (err) {
      setBankid(null)
      setError(errorText(err, 'Signeringen blev inte klar.'))
    }
  }

  async function start() {
    setBusy(true)
    setError(null)
    try {
      const s = await restaurantSign(request.locationId, request.requestId)
      if (s.kind === 'redirect' && s.url) {
        window.location.assign(s.url)
        return
      }
      const launch = isMobile() && Boolean(s.autoStartToken)
      setBankid({ hint: 'outstandingTransaction', qr: await qr(s.qrData), autoStartToken: s.autoStartToken, launched: launch })
      if (launch && s.autoStartToken) window.location.href = bankidLink(s.autoStartToken)
      timer.current = window.setTimeout(() => void poll(), SIGN_POLL_MS)
    } catch (err) {
      setError(errorText(err, 'Signeringen blev inte klar.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="restaurant-signing">
      {bankid ? (
        <div className="bankid-box" role="status" aria-live="polite">
          <p>
            {pendingText(bankid.hint, isMobile(), Boolean(bankid.launched))}
            {bankid.hint === 'checking' && <span className="checking-dots" aria-hidden="true" />}
          </p>
          {/* QR-koden bara tills appen har läst den (BankID: dölj vid started/userSign). */}
          {bankid.qr && !isMobile() && SHOW_QR.has(bankid.hint ?? '') && (
            <img className="bankid-qr" src={bankid.qr} alt="QR-kod för BankID" />
          )}
          {bankid.autoStartToken && SHOW_QR.has(bankid.hint ?? '') && (
            <a className="btn outline square" href={bankidLink(bankid.autoStartToken)}
              onClick={() => setBankid((b) => (b ? { ...b, launched: true } : b))}>
              {bankid.launched ? 'Starta BankID-appen' : 'Öppna BankID-appen'}
            </a>
          )}
        </div>
      ) : (
        <button type="button" className="btn primary square" disabled={busy} onClick={() => void start()}>
          {busy ? 'Startar…' : 'Signera med BankID'}
        </button>
      )}
      <ErrorNote text={error} />
    </div>
  )
}
