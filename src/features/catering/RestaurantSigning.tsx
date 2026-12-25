import { useEffect, useRef, useState } from 'react'
import QRCode from 'qrcode'
import { tokens } from '@booqy/brand'
import { errorText, restaurantSign, restaurantSignStatus } from './cateringApi'
import type { CateringRequest } from './cateringApi'
import { ErrorNote } from '../../shared/ErrorNote'
import { ApiError } from '../../shared/api'
import { CATERING_BANKID_KEY_PREFIX } from '../../shared/storageRegistry'

/**
 * BankID: en fråga i sekunden, så QR-koden byts varje sekund. Varannan fråga
 * hämtar bara QR-koden (qr=1), så BankID:s collect körs var 2:a sekund.
 */
export const SIGN_POLL_MS = 1_000
/** En pågående BankID-signering tas upp igen efter omladdning så här länge (ordern gäller 3 minuter). */
export const SIGN_RESUME_MS = 3.5 * 60_000
/** Tillbaka från signeringstjänsten: så många statusfrågor, med så långt mellanrum. */
export const RETURN_CHECKS = 5
export const RETURN_CHECK_MS = 2_000
/** Statusfrågan misslyckas (nätet, 429, 5xx): nya försök med längre och längre mellanrum, så här länge. */
export const POLL_GIVE_UP_MS = 30_000
export const POLL_BACKOFF_MS = [1_000, 2_000, 4_000, 8_000]

/**
 * BankID:s rekommenderade texter (developers.bankid.com, "Recommended user
 * messages"). Samma tabell som gästens sida (site-kit cateringApi.ts BANKID_RFA).
 */
export const BANKID_RFA = {
  1: 'Starta BankID-appen.',
  3: 'Åtgärden avbröts. Försök igen.',
  6: 'Åtgärden avbröts.',
  8: 'BankID-appen svarar inte. Kontrollera att den är startad och att du har internetanslutning. Försök sedan igen.',
  9: 'Skriv in din säkerhetskod i BankID-appen och välj Identifiera eller Skriv under.',
  13: 'Försöker starta BankID-appen.',
  '15A': 'Söker efter BankID. Säkerställ att du har ett giltigt BankID på den här datorn. Om du har ett BankID på kort, sätt in kortet i kortläsaren.',
  '15B': 'Söker efter BankID. Säkerställ att du har ett giltigt BankID på den här enheten.',
  16: 'Ditt BankID är för gammalt eller spärrat. Använd ett annat BankID eller skaffa ett nytt hos din bank.',
  '17A': 'Du verkar inte ha BankID-appen/programmet. Installera den och skaffa ett BankID hos din bank.',
  '17B': 'Misslyckades att läsa av QR-koden. Starta BankID-appen och läs av QR-koden.',
  20: 'Vill du använda BankID på den här enheten eller på en annan enhet?',
  21: 'En identifiering eller underskrift pågår.',
  22: 'Något gick fel. Försök igen.',
  23: 'Fotografera och läs av din ID-handling med BankID-appen.',
  24: 'Gör en ansiktsigenkänning i BankID-appen.',
  25: 'Välj hur du vill bekräfta din identitet i BankID-appen.',
  26: 'Kontrollen av din ID-handling misslyckades. Försök igen.',
  27: 'Ansiktsigenkänningen misslyckades. Försök igen.',
  28: 'Din enhet saknar den läsare som behövs för att kontrollera ID-handlingar.',
  29: 'Du har flera BankID på din enhet. Du behöver radera alla utom ett BankID för att kunna slutföra identifieringen. Det gör du under Meny - Inställningar i din BankID-app.',
  30: 'Bekräftelsen av din identitet misslyckades. Försök igen.',
} as const

/** RFA1 med QR-koden (datorn, eller BankID på en annan enhet). */
const SCAN_QR = 'Starta BankID-appen och skanna QR-koden.'

/**
 * Telefon, signeringen togs upp igen (omladdning, signingOpen, tillbaka från
 * appen) utan autoStartToken: appen på telefonen hittar inte ordern. En ny
 * start (Starta om) ger en ny token och Öppna BankID.
 */
export const RESTART_TEXT = 'Starta om signeringen för att öppna BankID-appen.'

/** Texter som inte kommer från BankID:s hintCodes. */
const OTHER: Record<string, string> = {
  checking: 'Kontrollerar signeringen',
  rejected: 'Signeringen avbröts. Gör en ny version av offerten för att börja om.',
  canceled: 'Den här versionen av offerten kan inte signeras längre. Gör en ny version av offerten.',
  timedout: 'Tiden för att signera tog slut. Gör en ny version av offerten.',
}

const PHONE = /android|iphone|ipad|ipod/i
const isMobile = () => PHONE.test(navigator.userAgent)

/**
 * Texten för en hintCode medan signeringen pågår. `sameDevice`: BankID-appen
 * på den här enheten (inte QR-koden). `launched`: appen har startats härifrån
 * (RFA13). `phone`: RFA15 säger enhet på telefonen, dator annars.
 */
export function pendingText(hint: string | undefined, sameDevice: boolean, launched: boolean, phone = isMobile()): string {
  if (hint && OTHER[hint]) return OTHER[hint]
  switch (hint) {
    case 'outstandingTransaction':
      if (launched) return BANKID_RFA[13]
      return sameDevice ? BANKID_RFA[1] : SCAN_QR
    case 'noClient': return sameDevice ? BANKID_RFA[1] : SCAN_QR
    case 'started': return phone ? BANKID_RFA['15B'] : BANKID_RFA['15A']
    case 'userMrtd': return BANKID_RFA[23]
    case 'userCallConfirm': return 'Bekräfta samtalet i BankID-appen.'
    case 'userSign': return BANKID_RFA[9]
    case 'userFace': return BANKID_RFA[24]
    case 'userStepUp': return BANKID_RFA[25]
    default: return BANKID_RFA[21]
  }
}

/**
 * Texten när signeringen misslyckades (status failed). `sameDevice`: appen
 * startades på den här enheten, annars lästes QR-koden (startFailed: RFA17A
 * eller RFA17B). Okänd hintCode: RFA22.
 */
export function failedText(hint: string | undefined, sameDevice: boolean): string {
  if (hint && OTHER[hint]) return OTHER[hint]
  switch (hint) {
    case 'userCancel': return BANKID_RFA[6]
    case 'cancelled': return BANKID_RFA[3]
    case 'expiredTransaction': return BANKID_RFA[8]
    case 'certificateErr': return BANKID_RFA[16]
    case 'startFailed': return sameDevice ? BANKID_RFA['17A'] : BANKID_RFA['17B']
    case 'notSupportedByUserApp': return 'Uppdatera BankID-appen till den senaste versionen och försök igen.'
    case 'mrtdVerificationFailed': return BANKID_RFA[26]
    case 'facialRecognitionFailed': return BANKID_RFA[27]
    case 'nfcNotSupportedByDevice': return BANKID_RFA[28]
    case 'multipleBankIdsOnDevice': return BANKID_RFA[29]
    case 'stepUpFailed': return BANKID_RFA[30]
    default: return BANKID_RFA[22]
  }
}

/** Hintkoder där appen inte har läst QR-koden än. */
const SHOW_QR = new Set(['outstandingTransaction', 'noClient'])

/**
 * Länken som startar BankID-appen på den här enheten (bara på användarens
 * eget tryck). Datorn: bankid:///. Telefon: app.bankid.com, med redirect som
 * BankID:s egen webb: på iOS tillbaka till webbläsaren (Chrome och Firefox
 * med sitt eget schema, annars sidan med ?signering=klar så den frågar hur
 * det gick), på Android null (Android går tillbaka av sig själv).
 */
export function bankidLink(token: string, returnUrl: string, ua: string = navigator.userAgent): string {
  const t = encodeURIComponent(token)
  if (!PHONE.test(ua)) return `bankid:///?autostarttoken=${t}&redirect=null`
  if (!/iphone|ipad|ipod/i.test(ua)) return `https://app.bankid.com/?autostarttoken=${t}&redirect=null`
  const back = /CriOS/i.test(ua) ? 'googlechrome://' : /FxiOS/i.test(ua) ? 'firefox://' : returnUrl
  return `https://app.bankid.com/?autostarttoken=${t}&redirect=${encodeURIComponent(back)}`
}

/** Tillbaka till offerten efter BankID-appen (iOS): sidan frågar hur det gick. */
function returnUrl(): string {
  return `${window.location.origin}${window.location.pathname}?signering=klar`
}

// --- Pågående signering i den här fliken (sessionStorage), så en omladdning fortsätter fråga.

const signKey = (requestId: string) => `${CATERING_BANKID_KEY_PREFIX}${requestId}`

function rememberSigning(requestId: string) {
  try {
    sessionStorage.setItem(signKey(requestId), JSON.stringify({ startedAt: Date.now() }))
  } catch {
    // Privat läge eller full lagring: då fortsätter bara inte signeringen efter omladdning.
  }
}

function forgetSigning(requestId: string) {
  try {
    sessionStorage.removeItem(signKey(requestId))
  } catch {
    // se ovan
  }
}

/**
 * Avbryt: BankID håller ordern öppen tills den går ut (servern: signingOpen),
 * så en omladdning eller en ny rendering ska inte ta upp den igen. Nästa
 * Signera med BankID skriver över markeringen (rememberSigning).
 */
function rememberCancel(requestId: string) {
  try {
    sessionStorage.setItem(signKey(requestId), JSON.stringify({ cancelledAt: Date.now() }))
  } catch {
    // se ovan
  }
}

function saved(requestId: string): { startedAt?: number; cancelledAt?: number } | null {
  try {
    return JSON.parse(sessionStorage.getItem(signKey(requestId)) ?? 'null') as { startedAt?: number; cancelledAt?: number } | null
  } catch {
    return null
  }
}

/** Avbryt trycktes för en order som BankID fortfarande kan hålla öppen. */
function cancelledRecently(requestId: string): boolean {
  const s = saved(requestId)
  return typeof s?.cancelledAt === 'number' && Date.now() - s.cancelledAt < SIGN_RESUME_MS
}

/** Den här fliken startade en signering som BankID fortfarande håller öppen. */
export function signingStarted(requestId: string): boolean {
  const s = saved(requestId)
  if (cancelledRecently(requestId)) return false
  const fresh = typeof s?.startedAt === 'number' && Date.now() - s.startedAt < SIGN_RESUME_MS
  if (!fresh) forgetSigning(requestId)
  return fresh
}

/** Ett tappat svar, ett tak (429) eller ett fel hos servern (5xx): värt ett nytt försök. */
function transient(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 0 || err.status === 429 || err.status >= 500)
}

/** En annan flik startade en order samtidigt: den som sparades gäller, fortsätt fråga. */
function inProgress(err: unknown): boolean {
  return err instanceof ApiError && err.status === 409 && err.message === 'signing_in_progress'
}

/** Samma person? Alla delar av firmatecknarens namn finns i BankID-namnet (som kan ha fler förnamn). */
export function sameName(bankidName: string, signatory: string): boolean {
  const parts = (n: string) => n.normalize('NFC').toLocaleLowerCase('sv-SE').split(/[\s-]+/).filter(Boolean)
  const have = new Set(parts(bankidName))
  const want = parts(signatory)
  return want.length > 0 && want.every((p) => have.has(p))
}

/** Vem som signerade för kunden (BankID), och en mjuk varning om det inte är firmatecknaren kunden angav. */
export function CustomerSigner({ request }: { request: CateringRequest }) {
  const c = request.signing?.customer
  if (!c?.name || request.signing?.offerVersion !== request.currentOfferVersion) return null
  const named = request.signatory?.name
  const differs = Boolean(named) && c.method !== 'simple_acceptance' && !sameName(c.name, named!)
  return (
    <div className="bankid-signer">
      <p>
        {c.method === 'simple_acceptance' ? 'Godkänd av kunden' : 'Signerad av kunden'}: <strong>{c.name}</strong>
        {c.personalNumberMasked ? <> <span className="catering-nowrap">({c.personalNumberMasked})</span></> : null}
      </p>
      {differs && (
        <p className="bankid-signer-hint">
          Inte samma namn som firmatecknaren kunden angav ({named}). Kontrollera innan ni signerar.
        </p>
      )}
    </div>
  )
}

/**
 * Restaurangen signerar offertversionen med BankID. Kunden först: när kunden
 * har signerat (customer_signed), då blir avtalet bindande. Den gamla
 * ordningen: steg 2, innan den kan skickas till kunden. Signeringen sker här
 * (QR-kod, eller appen på samma enhet) eller på signeringstjänstens egen
 * sida, beroende på vad servern svarar.
 */
export function RestaurantSigning({ request, onSigned, returned, onReturnChecked, quiet = false, autoStart = false, onAutoStarted }: {
  request: CateringRequest
  /** Knappen som kontur: en ny offertversion är på gång. */
  quiet?: boolean
  onSigned: (r?: CateringRequest) => void
  /** Tillbaka från signeringstjänstens sida eller BankID-appen (?signering=klar). */
  returned: boolean
  /** The return check is over: the page drops ?signering=klar, so a reload does not check again. */
  onReturnChecked?: () => void
  /** Nästa: signera was just pressed: start BankID at once, no second press. */
  autoStart?: boolean
  /** Called when the auto start fired, so the page turns autoStart off (one shot, survives remounts). */
  onAutoStarted?: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [bankid, setBankid] = useState<{
    hint?: string; qr?: string; autoStartToken?: string
    /** Öppna BankID trycktes: appen startas på den här enheten. */
    launched?: boolean
    /** Telefon: BankID på en annan enhet (QR-koden). */
    otherDevice?: boolean
  } | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const asked = useRef(false)
  // false after unmount: a status answer that arrives late schedules nothing more.
  const alive = useRef(true)
  // Bumped by each start, resume and Avbryt: answers for an older signing are dropped.
  const run = useRef(0)
  // Counts the status questions: odd = only the QR code, even = collect.
  const tick = useRef(0)
  // Since when the status questions fail in a row (null: the last one answered).
  const failingSince = useRef<number | null>(null)
  const failures = useRef(0)
  // The run whose status question is out now (0: none): one question at a time per signing.
  const inFlight = useRef(0)
  const resuming = useRef(false)
  // The return check (?signering=klar) is asking now: resume waits for it.
  const checkingReturn = useRef(false)
  // Avbryt, or the open order ended: request.signingOpen (from the last load) no longer counts.
  const ignoreOpen = useRef(false)
  // The latest props and box state for callbacks scheduled earlier (timers, visibilitychange).
  const latest = useRef({ request, onSigned, onReturnChecked, bankid })
  latest.current = { request, onSigned, onReturnChecked, bankid }
  const boxRef = useRef<HTMLDivElement>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const wasSigning = useRef(false)
  const { locationId, requestId } = request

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

  // Tillbaka från tjänstens sida eller BankID-appen: fråga hur det gick, några
  // gånger om tjänsten inte hunnit registrera signaturen.
  useEffect(() => {
    if (!returned || asked.current) return
    asked.current = true
    checkingReturn.current = true
    let tries = 0
    setBankid({ hint: 'checking' })
    const over = () => {
      checkingReturn.current = false
      latest.current.onReturnChecked?.()
    }
    const check = async () => {
      try {
        const r = await restaurantSignStatus(locationId, requestId)
        if (!alive.current) return
        if (r.state === 'pending' && ++tries < RETURN_CHECKS) {
          timer.current = window.setTimeout(() => void check(), RETURN_CHECK_MS)
          return
        }
        over()
        if (r.state === 'pending') {
          // Not signed in the app yet (or BankID is slow): the order is still open, keep asking as usual.
          const r0 = ++run.current
          rememberSigning(requestId)
          const image = await qr(r.qrData)
          if (!current(r0)) return
          setBankid({ hint: r.hint ?? 'outstandingTransaction', qr: image })
          tick.current = 1
          schedule(r0, SIGN_POLL_MS)
          return
        }
        setBankid(null)
        forgetSigning(requestId)
        if (r.state === 'signed') latest.current.onSigned(r.request)
        else setError(failedText(r.hint, isMobile()))
      } catch (err) {
        if (!alive.current) return
        if (transient(err) && ++tries < RETURN_CHECKS) {
          timer.current = window.setTimeout(() => void check(), RETURN_CHECK_MS)
          return
        }
        over()
        setBankid(null)
        forgetSigning(requestId)
        // no_signing_started: ingen signering väntar (t.ex. sidan laddades om), knappen räcker
        if (!(err instanceof Error && err.message === 'no_signing_started')) setError(errorText(err, 'Signeringen blev inte klar.'))
      }
    }
    void check()
  }, [returned, locationId, requestId]) // eslint-disable-line react-hooks/exhaustive-deps

  const qr = async (data?: string) => (data ? QRCode.toDataURL(data, { margin: 1, width: 240, color: { light: tokens.palette.snow } }).catch(() => undefined) : undefined)

  /** Slutet på en signering (klar, misslyckad, fel): rutan bort, inget sparat. */
  function finish() {
    window.clearTimeout(timer.current)
    forgetSigning(requestId)
    ignoreOpen.current = true
    setBankid(null)
  }

  function schedule(r0: number, ms: number) {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void poll(r0), Math.max(0, ms))
  }

  async function poll(r0: number) {
    if (inFlight.current === r0) return
    const began = Date.now()
    const qrOnly = tick.current++ % 2 === 1
    inFlight.current = r0
    const done = () => { if (inFlight.current === r0) inFlight.current = 0 }
    try {
      const r = await restaurantSignStatus(locationId, requestId, qrOnly)
      done()
      if (!current(r0)) return
      failingSince.current = null
      if (r.state === 'pending') {
        const image = await qr(r.qrData)
        if (!current(r0)) return
        // Ett svar med bara QR-koden har ingen hint: behåll den senaste.
        setBankid((b) => (b ? { ...b, hint: r.hint ?? b.hint, ...(image ? { qr: image } : {}) } : b))
        // En ny QR-kod varje sekund: räkna bort tiden svaret tog.
        schedule(r0, SIGN_POLL_MS - (Date.now() - began))
        return
      }
      const b = latest.current.bankid
      const sameDevice = Boolean(b?.launched) || (isMobile() && !b?.otherDevice)
      finish()
      if (r.state === 'signed') latest.current.onSigned(r.request)
      else setError(failedText(r.hint, sameDevice))
    } catch (err) {
      done()
      if (!current(r0)) return
      if (inProgress(err)) {
        failingSince.current = null
        schedule(r0, SIGN_POLL_MS - (Date.now() - began))
        return
      }
      // Statusfrågan har inga egna omförsök (tyst anrop): nätet, 429 och 5xx
      // får nya försök med längre mellanrum, i ungefär 30 sekunder.
      if (transient(err)) {
        if (failingSince.current === null) {
          failingSince.current = Date.now()
          failures.current = 0
        }
        if (Date.now() - failingSince.current < POLL_GIVE_UP_MS) {
          schedule(r0, POLL_BACKOFF_MS[Math.min(failures.current++, POLL_BACKOFF_MS.length - 1)])
          return
        }
      }
      failingSince.current = null
      finish()
      setError(errorText(err, 'Signeringen blev inte klar.'))
    }
  }

  /**
   * En BankID-order kan vara öppen (servern: signingOpen, eller den här fliken
   * startade en): fråga en gång, så en signering som gjordes i appen medan
   * sidan var stängd eller i bakgrunden registreras. Pågår den: visa rutan
   * och fortsätt fråga. Annars inget fel, bara knappen.
   */
  async function resume() {
    if (resuming.current || latest.current.bankid || checkingReturn.current) return
    resuming.current = true
    const mine = signingStarted(requestId)
    const r0 = ++run.current
    tick.current = 0
    try {
      const r = await restaurantSignStatus(locationId, requestId)
      if (!current(r0)) return
      if (r.state === 'pending') {
        rememberSigning(requestId)
        const image = await qr(r.qrData)
        if (!current(r0)) return
        setBankid({ hint: r.hint ?? 'outstandingTransaction', qr: image })
        tick.current = 1
        schedule(r0, SIGN_POLL_MS)
        return
      }
      finish()
      if (r.state === 'signed') latest.current.onSigned(r.request)
      else if (mine) setError(failedText(r.hint, isMobile()))
    } catch {
      // no_signing_started och liknande: ingen signering att ta upp, knappen räcker.
      if (current(r0)) {
        forgetSigning(requestId)
        ignoreOpen.current = true
      }
    } finally {
      resuming.current = false
    }
  }

  // Sidan laddades om, eller blev synlig igen (tillbaka från BankID-appen):
  // fråga direkt i stället för att vänta på en strypt timer i bakgrunden.
  useEffect(() => {
    const open = () => !ignoreOpen.current && !cancelledRecently(requestId)
      && (Boolean(latest.current.request.signingOpen) || signingStarted(requestId))
    if (!checkingReturn.current && !autoStart && open()) void resume()
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || !alive.current) return
      const b = latest.current.bankid
      if (b && b.hint !== 'checking') {
        if (inFlight.current !== run.current) {
          window.clearTimeout(timer.current)
          void poll(run.current)
        }
        return
      }
      if (!b && open()) void resume()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [requestId]) // eslint-disable-line react-hooks/exhaustive-deps

  async function start() {
    const r0 = ++run.current
    window.clearTimeout(timer.current)
    ignoreOpen.current = false
    failingSince.current = null
    setBusy(true)
    setError(null)
    const polling = () => {
      rememberSigning(requestId)
      tick.current = 0
      schedule(r0, SIGN_POLL_MS)
    }
    try {
      const s = await restaurantSign(locationId, requestId)
      if (!current(r0)) return
      if (s.state === 'signed') {
        // Den förra ordern var redan signerad i appen: servern registrerade den nu.
        finish()
        latest.current.onSigned(s.request)
        return
      }
      if (s.kind === 'redirect' && s.url) {
        window.location.assign(s.url)
        return
      }
      const image = await qr(s.qrData)
      if (!current(r0)) return
      // Appen startas bara av ett eget tryck på Öppna BankID: en navigering
      // efter ett await räknas inte som ett tryck, och iOS lämnar då inte över till appen.
      setBankid({ hint: 'outstandingTransaction', qr: image, autoStartToken: s.autoStartToken })
      polling()
    } catch (err) {
      if (!current(r0)) return
      if (inProgress(err)) {
        // En annan flik (eller ett dubbeltryck) startade ordern: fråga om den.
        setBankid({ hint: 'outstandingTransaction' })
        polling()
        return
      }
      // Starta om som misslyckades: den gamla rutan frågar inte längre, så bort med den.
      if (latest.current.bankid) finish()
      setError(errorText(err, 'Signeringen blev inte klar.'))
    } finally {
      if (alive.current) setBusy(false)
    }
  }

  /** Avbryt: slutar fråga. Nästa Signera med BankID avbryter den gamla ordern hos BankID (servern). */
  function cancel() {
    run.current++
    finish()
    rememberCancel(requestId)
    setError(null)
  }

  const mobile = isMobile()
  const showQr = SHOW_QR.has(bankid?.hint ?? '')
  const sameDevice = Boolean(bankid?.launched) || (mobile && !bankid?.otherDevice)
  const appHere = mobile && !bankid?.otherDevice
  // Telefon utan token (signeringen togs upp igen): Öppna BankID går inte, Starta om i stället.
  const restart = appHere && Boolean(bankid) && !bankid?.autoStartToken && showQr

  return (
    <div className="restaurant-signing">
      <CustomerSigner request={request} />
      {/* Alltid på sidan, så att skärmläsaren läser upp även den första texten. */}
      <p className="bankid-status" role="status" aria-live="polite">
        {bankid && (restart ? RESTART_TEXT : pendingText(bankid.hint, sameDevice, Boolean(bankid.launched)))}
        {checking && <span className="checking-dots" aria-hidden="true" />}
      </p>
      {bankid ? (
        <div className="bankid-box" ref={boxRef} tabIndex={-1} role="group" aria-label="Signera med BankID">
          {/* QR-koden bara tills appen har läst den (BankID: dölj vid started/userSign). */}
          {bankid.qr && (!mobile || bankid.otherDevice) && showQr && (
            <img className="bankid-qr" src={bankid.qr} alt="QR-kod för BankID" />
          )}
          {bankid.autoStartToken && showQr && (
            <a className={appHere ? 'btn primary square' : 'btn outline square'} href={bankidLink(bankid.autoStartToken, returnUrl())}
              onClick={() => setBankid((b) => (b ? { ...b, launched: true, otherDevice: false } : b))}>
              {appHere ? 'Öppna BankID' : 'Öppna BankID på den här enheten'}
            </a>
          )}
          {restart && (
            <button type="button" className="btn primary square" disabled={busy} onClick={() => void start()}>
              {busy ? 'Startar…' : 'Starta om'}
            </button>
          )}
          {appHere && bankid.qr && showQr && (
            <button type="button" className="btn outline square" disabled={busy}
              onClick={() => setBankid((b) => (b ? { ...b, launched: false, otherDevice: true } : b))}>
              BankID på en annan enhet
            </button>
          )}
          {/* Starta om pågår: inget val förrän svaret kommit (annars skrivs valet över eller ordern blir kvar). */}
          {!checking && (
            <button type="button" className="btn outline square" disabled={busy} onClick={cancel}>Avbryt</button>
          )}
        </div>
      ) : (
        <button type="button" ref={btnRef} className={`btn ${quiet ? 'outline' : 'primary'} square`} disabled={busy} onClick={() => void start()}>
          {busy ? 'Startar…' : 'Signera med BankID'}
        </button>
      )}
      <ErrorNote text={error} />
    </div>
  )
}
