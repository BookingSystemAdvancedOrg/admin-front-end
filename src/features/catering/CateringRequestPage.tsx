import { useCallback, useEffect, useRef, useState } from 'react'
import { formatPhoneNational } from '../../shared/phone'
import { sameData, useLiveRefresh } from '../../shared/live'
import { ChangedNote } from '../../shared/ChangedNote'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { AdminTopbar } from '../../shared/AdminTopbar'
import { currentLocation, useTenant } from '../../shared/tenant'
import { settleCatering } from '../../shared/orderAlert/store'
import { SupportCateringRequest } from './SupportCateringRequest'
import {
  EQUIPMENT_RETURN_LABEL,
  cancelRequest,
  addDaysIso,
  createOfferVersion,
  deadline,
  customerFirst,
  declineRequest,
  defaultInvoiceDue,
  defaultValidUntil,
  documentLink,
  errorText,
  formatDate,
  getRequest,
  kronor,
  lastBindingDay,
  lastSignDay,
  listCateringDishes,
  listCateringPackages,
  markDelivered,
  markInvoicePaid,
  MAX_TRAYS,
  offerBody,
  offerFromRequest,
  offerStep,
  offerTotals,
  refundRequest,
  saveDraft,
  vatRateFor,
  sendOfferToCustomer,
  statusClass,
  statusLabel,
  todayIso,
  trayFee,
} from './cateringApi'
import type { CateringDish, CateringPackage, CateringRequest, EquipmentReturn, Line, OfferInput, Totals } from './cateringApi'
import { MAX_ITEM_PRICE_KR } from '../meny/menuApi'
import './catering.css'
import { useConfirm } from '../../shared/ConfirmDialog'
import { useFormCheck } from '../../shared/useFormCheck'
import type { FieldRule } from '../../shared/useFormCheck'
import { Disclosure } from '../../shared/Disclosure'
import { formatDay } from '../../shared/dates'
import { OFFER_STEPS_ID, OfferStepList, OfferSteps } from './OfferSteps'
import { ReasonDialog } from './ReasonDialog'
import { InfoTooltip } from '../../shared/InfoTooltip'
import { Icon } from '../../shared/Icon'
import { DateInput, TimeInput } from '../../shared/DateInput'
import { focusErrorField } from '../../shared/errors'
import { Num } from '../../shared/motion/Num'
import { SkelCard, SkelPage } from '../../shared/Skeleton'
import { ErrorNote } from '../../shared/ErrorNote'
import { Select } from '../../shared/Select'
import { KronorInput } from './KronorInput'
import { RefundDialog } from '../../shared/RefundDialog'
import { paidWithLabel, refundFailedText } from '../../shared/paidWith'
import { BackButton } from '../../shared/BackButton'
import { useDirtyForm } from '../../shared/dirtyForm'
import { useUnsavedGuard } from '../../shared/unsaved'
import '../../shared/saveBar.css'

/** API:ts fältnamn i offerten -> fältets id, så ett fel flyttar fokus dit. */
const OFFER_FIELD_IDS: Record<string, string> = {
  discountPercent: 'offer-discount', deliveryFee: 'offer-delivery', equipmentReturn: 'offer-return',
  cleaningTrays: 'offer-bleck', cleaningFee: 'offer-bleck', serviceIncluded: 'offer-service', validUntil: 'offer-sign-by',
  invoiceDueDate: 'offer-invoice-due', deliveryDate: 'offer-delivery-date', deliveryTime: 'offer-delivery-time',
  message: 'offer-message',
}

/** Datumens förklaringar (i)-rutor, samma i redigeraren och på kundkortet. */
const DATE_INFO = {
  leverans: 'Dag och tid då kunden vill ha maten. Kunden väljer, ni kan ändra.',
  signBy: 'Sista dagen kunden kan signera offerten. Efter det går den ut.',
  invoiceDue: 'Sista dagen att betala fakturan. Står på offerten och fakturan.',
  payment: 'Privatpersoner får ingen faktura. De betalar med kort eller Swish här på sidan när båda har signerat.',
} as const

const EDITABLE = ['requested', 'change_requested', 'offer_sent', 'customer_signed']

const ACTION_LABEL: Record<string, string> = {
  requested: 'Förfrågan skickad',
  offer_sent: 'Offert skickad',
  offer_version: 'Offertversion klar för signering',
  offer_sent_to_customer: 'Skickad till kunden',
  change_requested: 'Kunden bad om ändringar',
  rejected: 'Kunden avböjde',
  declined: 'Nekad',
  signing_started: 'Kunden startade BankID',
  signing_failed: 'BankID avbröts',
  signing_started_restaurant: 'Ni startade signeringen',
  signing_failed_restaurant: 'Er signering avbröts',
  signed_restaurant: 'Signerad av restaurangen',
  signed_customer_pending: 'Signerad av kunden',
  customer_signature_voided: 'Kundens signatur ersatt av ny version',
  delivery_changed: 'Leverans ändrad',
  reminder_countersign: 'Påminnelse: signera',
  signing_started_customer: 'Kunden startade signeringen',
  signing_failed_customer: 'Kundens signering avbröts',
  signing_webhook: 'Besked från signeringstjänsten',
  sealed: 'Signerat dokument arkiverat',
  reminder_owner: 'Påminnelse till er om obesvarad förfrågan',
  reminder_sign: 'Påminnelse till kunden om signering',
  reminder_day: 'Påminnelse till kunden dagen före',
  signed: 'Signerad av kunden',
  checkout_started: 'Kunden gick till betalning',
  invoiced: 'Faktura skickad',
  invoice_marked_paid: 'Faktura markerad betald',
  delivered: 'Levererad',
  cancelled: 'Avbokad',
  expired: 'Gick ut',
  refunded: 'Återbetalning',
  refund_failed: 'Återbetalningen kom inte fram',
}

const CHANNEL_NAME = { email: 'e-post', sms: 'SMS' } as const

/** Händelser: "Offert skickad (e-post, SMS)"; äldre rader utan kanaler: "Skickad till kunden". */
function sentLabel(h: Record<string, unknown>): string {
  const names = Array.isArray(h.channels)
    ? h.channels.map((c) => CHANNEL_NAME[c as keyof typeof CHANNEL_NAME]).filter(Boolean) : []
  return names.length ? `Offert skickad (${names.join(', ')})` : ACTION_LABEL.offer_sent_to_customer
}

/** Beskedet efter Skicka offerten: vart den gick, så personalen vet vad som hänt. */
function sentMessage(r: Pick<CateringRequest, 'customerEmail' | 'customerPhone' | 'guestChannels'>): string {
  const sms = r.guestChannels?.includes('sms') && r.customerPhone
  return `Offerten skickas till ${r.customerEmail}${sms ? ` och med SMS till ${formatPhoneNational(r.customerPhone)}` : ', bara e-post'}.`
}

/** Händelsens tid (servern skriver UTC) i restaurangens tid. */
function historyTime(at: string, timeZone?: string): string {
  const d = new Date(at)
  if (Number.isNaN(d.getTime())) return at
  return new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'short' }).format(d)
}

/** Kunden först: samma händelser betyder något annat för den versionen. */
const CUSTOMER_FIRST_LABEL: Record<string, string> = {
  offer_version: 'Offertversion låst',
  signed_restaurant: 'Signerad av er, avtalet är bindande',
}

/** Nekad av restaurangen, avböjd av kunden, avbokad eller utgången: inga datum att passa längre. */
export function offerEnded(r: Pick<CateringRequest, 'status'>): boolean {
  return ['declined', 'rejected', 'cancelled', 'expired'].includes(r.status)
}

/** Kunden har signerat den nuvarande versionen (då är kundens sista signeringsdag avklarad). */
function customerHasSigned(r: CateringRequest): boolean {
  if (r.status === 'customer_signed') return true
  if (r.signing?.customer && r.signing.offerVersion === r.currentOfferVersion) return true
  return Boolean(r.signature) && r.offer?.version === r.currentOfferVersion
}

/** Var en version står: varje version signeras och (den gamla ordningen) skickas för sig. */
function versionState(r: CateringRequest, version: number): string {
  if (r.signature && r.offer?.version === version && !['offer_sent', 'customer_signed'].includes(r.status)) return 'signerad av båda'
  if (customerFirst(r) && version === r.currentOfferVersion) {
    if (r.status === 'customer_signed') return 'signerad av kunden, ej av er'
    if (r.status === 'offer_sent') return 'skickad, väntar på kunden'
  }
  if (version !== r.currentOfferVersion || r.signing?.offerVersion !== version) return 'ersatt'
  if (!r.signing.restaurant) return 'ej signerad av er'
  return r.sentToCustomerAt ? 'skickad till kunden' : 'signerad av er, ej skickad'
}

/** Offerten har gått till kunden (utkastet räknas aldrig). Servern tar bort sentToCustomerAt när kunden ber om ändringar. */
function offerIsOut(r: CateringRequest): boolean {
  return Boolean(r.offer) && (Boolean(r.sentToCustomerAt || r.signature) || (r.status === 'offer_sent' && customerFirst(r))
    || ['change_requested', 'rejected', 'customer_signed', 'signed', 'confirmed', 'delivered', 'closed'].includes(r.status))
}

/** Offertens fel, alla på en gång när man trycker (useFormCheck). */
function offerRules(offer: OfferInput, { total, blankDelivery, today, signByMax, invoiceDueMin, company }:
  { total: number; blankDelivery: boolean; today: string; signByMax: string; invoiceDueMin: string; company: boolean }): Record<string, FieldRule> {
  const rules: Record<string, FieldRule> = {}
  const rule = (key: string, fault: string | false) => { rules[key] = { name: '', value: '', required: false, fault } }
  offer.lines.forEach((l, i) => {
    rule(`name${i}`, !l.name.trim() && 'Skriv ett namn')
    rule(`price${i}`, Number.isNaN(l.unitPrice) ? 'Skriv ett pris' : l.unitPrice > MAX_ITEM_PRICE_KR && TOO_HIGH)
    rule(`qty${i}`, !(Number.isInteger(l.quantity) && l.quantity >= 1) ? 'Skriv ett antal'
      : l.quantity > MAX_LINE_QTY && `Skriv högst ${MAX_LINE_QTY.toLocaleString('sv-SE')}`)
  })
  rule('lines', offer.lines.length === 0 ? 'Lägg till en rad'
    : offer.lines.length > MAX_LINES && `Högst ${MAX_LINES} rader i en offert`)
  const pricesOk = offer.lines.length > 0 && offer.lines.every((l) => l.unitPrice <= MAX_ITEM_PRICE_KR && l.quantity <= MAX_LINE_QTY)
  rule('total', pricesOk && (total <= 0 ? 'Totalsumman är 0 kr. Skriv ett pris över 0 kr.'
    : total > MAX_TOTAL_ORE && `Totalsumman får vara högst ${kronor(MAX_TOTAL_ORE)}.`))
  rule('date', (blankDelivery || !offer.deliveryDate) && 'Välj ett datum')
  rule('time', !offer.deliveryTime && 'Välj en tid')
  rule('signBy', !offer.validUntil ? 'Välj ett datum'
    : offer.validUntil > signByMax ? `Välj ${formatDay(signByMax)} eller tidigare`
      : offer.validUntil < today && `Välj ${formatDay(today)} eller senare`)
  rule('due', company && (!offer.invoiceDueDate ? 'Välj ett datum'
    : offer.invoiceDueDate < invoiceDueMin && `Välj ${formatDay(invoiceDueMin)} eller senare`))
  return rules
}

/** Serverns gränser (shared/catering.py). */
const MAX_LINES = 40
const MAX_LINE_QTY = 5000
const MAX_TOTAL_ORE = 50_000_000
const TOO_HIGH = `Priset är för högt. Skriv högst ${MAX_ITEM_PRICE_KR.toLocaleString('sv-SE')} kr`

/** Sista dagen i signeringen och första fakturadagen, utifrån offerten i formuläret. */
function dateLimits(r: CateringRequest, offer: OfferInput, nextCustomerFirst: boolean) {
  const today = todayIso()
  const signByMax = lastSignDay(offer.deliveryDate || r.deliveryDate, new Date())
  // Fakturadatum efter sista dagen avtalet kan bli bindande, annars kan restaurangen aldrig signera.
  const last = lastBindingDay(offer.validUntil ?? today, offer.deliveryDate || r.deliveryDate, nextCustomerFirst)
  const day = addDaysIso(last, 1)
  return { today, signByMax, invoiceDueMin: day > today ? day : today }
}

/** Betald via bankgiro: en återbetalning görs för hand, inte via Stripe. */
function paidByBankgiro(r: CateringRequest): boolean {
  return r.customerType === 'company' && r.history.some((h) => h.action === 'invoice_marked_paid')
}

/** Återbetalningar som restaurangen själv ska betala tillbaka (bankgiro). */
function manualOwed(r: CateringRequest): number {
  return (r.refunds ?? []).filter((x) => x.manual).reduce((sum, x) => sum + x.amount, 0)
}

/**
 * En cateringförfrågan: vad gästen bad om, offerteditorn (rader, priser,
 * rabatt, leverans, meddelande, giltig till), skicka eller neka, och efter
 * signeringen: signaturen, betalning/faktura, levererad och avbokning.
 */
function OwnerCateringRequestPage() {
  const { locationId = '', requestId = '' } = useParams()
  const tenantState = useTenant()
  const { tenant } = tenantState
  const timezone = currentLocation(tenantState)?.timezone ?? undefined
  const isOwner = tenant?.role === 'owner_user'
  const [request, setRequest] = useState<CateringRequest | null>(null)
  const [offer, setOffer] = useState<OfferInput | null>(null)
  /** Förfrågan som offerten i formuläret utgår från. */
  const [offerBase, setOfferBase] = useState<CateringRequest | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [sendError, setSendError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<'decline' | 'cancel' | null>(null)
  const [refunding, setRefunding] = useState(false)
  // Offerten mot den sparade: Spara utkast följer ändringarna och adminen frågar innan man lämnar sidan.
  const offerDirty = useDirtyForm(offer, offerBase ? offerFromRequest(offerBase) : null)
  useUnsavedGuard(offerDirty)
  const location = useLocation()
  const navigate = useNavigate()
  const returnedFromSigning = new URLSearchParams(location.search).get('signering') === 'klar'
  // The return check is over: drop ?signering=klar so a reload resumes instead of checking again.
  const returnChecked = useCallback(() => {
    const params = new URLSearchParams(location.search)
    params.delete('signering')
    const search = params.toString()
    navigate({ search: search ? `?${search}` : '', hash: location.hash }, { replace: true })
  }, [navigate, location.search, location.hash])
  const [menu, setMenu] = useState<{ dishes: CateringDish[]; packages: CateringPackage[] }>({ dishes: [], packages: [] })
  const [menuError, setMenuError] = useState<string | null>(null)
  const [menuTry, setMenuTry] = useState(0)

  // Skickad offert: redigeraren är stängd tills man trycker Ändra offerten.
  const [openedFor, setOpenedFor] = useState<string | null>(null)
  const editorRef = useRef<HTMLElement>(null)
  // Knappen försvinner när redigeraren öppnas: fokus följer med dit.
  useEffect(() => {
    if (openedFor) editorRef.current?.focus({ preventScroll: true })
  }, [openedFor])
  /** Leveransdatumet är suddat i fältet (offerten håller kvar det förra). */
  const [blankDelivery, setBlankDelivery] = useState(false)
  const [confirmEl, ask] = useConfirm()
  /** Vilken knapp som skickade formuläret. */
  const intent = useRef<'send' | 'draft' | null>(null)
  // Ordningen nästa version får: serverns besked, annars samma som den nuvarande versionen.
  const nextCustomerFirst = request?.nextSignOrder ? request.nextSignOrder === 'customer_first' : customerFirst(request ?? {})
  const check = useFormCheck(request && offer ? offerRules(offer, {
    total: offerTotals(offer, request.deliveryDate, trayFee(request)).total,
    blankDelivery, company: request.customerType === 'company', ...dateLimits(request, offer, nextCustomerFirst),
  }) : {})
  const requestRef = useRef(request)
  const offerRef = useRef(offer)
  useEffect(() => {
    requestRef.current = request
    offerRef.current = offer
  })
  /** `keepDraft`: en offert du har ändrat i står kvar (efter ett misslyckat sparande). */
  const load = useCallback(async (isActive: () => boolean = () => true, keepDraft = false) => {
    try {
      const startedAt = Date.now()
      const r = await getRequest(locationId, requestId)
      if (!isActive()) return
      // Nekad, offert skickad eller granskad: raden i larmrutan går bort direkt
      // (inte en rad som larmade medan hämtningen pågick).
      settleCatering(locationId, [r], startedAt)
      const prev = requestRef.current
      const draft = offerRef.current
      const clean = !prev || !draft || sameData(draft, offerFromRequest(prev))
      setRequest(r)
      if (!keepDraft || clean) {
        setOffer(offerFromRequest(r))
        setOfferBase(r)
      }
      setLoadError(null)
    } catch (err) {
      if (isActive()) setLoadError(errorText(err, 'Förfrågan kunde inte visas.'))
    }
  }, [locationId, requestId])

  useEffect(() => {
    let active = true
    void load(() => active)
    return () => {
      active = false
    }
  }, [load])

  // Levande: kundens svar, signeringar och ändringar från en kollega syns av sig
  // själva. Offerten du håller på med skrivs inte över: bara en orörd offert
  // följer med; annars visas en rad om att den ändrats på annat håll.
  useLiveRefresh(async () => {
    const startedAt = Date.now()
    const r = await getRequest(locationId, requestId)
    settleCatering(locationId, [r], startedAt)
    const prev = requestRef.current
    const draft = offerRef.current
    if (!prev || !draft || sameData(draft, offerFromRequest(prev))) {
      setOffer(offerFromRequest(r))
      setOfferBase(r)
    }
    setRequest((cur) => (sameData(cur, r) ? cur : r))
    setLoadError(null)
  }, { enabled: request !== null && !busy })

  // Paket och rätter att lägga till i offerten (bara ägaren redigerar).
  useEffect(() => {
    if (!isOwner) return
    let active = true
    Promise.all([listCateringDishes(locationId), listCateringPackages(locationId)])
      .then(([dishes, packages]) => {
        if (!active) return
        setMenu({ dishes, packages })
        setMenuError(null)
      })
      .catch((err) => active && setMenuError(errorText(err, 'Cateringmenyn kunde inte hämtas.')))
    return () => {
      active = false
    }
  }, [isOwner, locationId, menuTry])

  const signed = useCallback((r?: CateringRequest) => {
    // Kunden först: er signatur gör avtalet bindande.
    setNotice(r && (customerFirst(r) || r.status === 'signed') ? 'Klart. Avtalet är bindande.'
      : 'Signerad. Nu kan ni skicka offerten till kunden.')
    if (r) {
      // Signerad: raden "Kunden har signerat" går bort ur larmrutan direkt.
      settleCatering(locationId, [r])
      setRequest(r)
      setOffer(offerFromRequest(r))
      setOfferBase(r)
    } else void load(undefined, true)
  }, [load, locationId])

  async function openDocument(docId: 'offer' | 'signed' | 'signature') {
    setError(null)
    try {
      // Same tab: a window opened after an await is blocked by iOS Safari. The link lives 5 minutes.
      window.location.assign((await documentLink(locationId, requestId, docId)).url)
    } catch (err) {
      setError(errorText(err, docId === 'signature' ? 'Signaturbeviset kunde inte öppnas.' : 'Dokumentet kunde inte öppnas.'))
    }
  }

  /** Steg 3: felet står vid Skicka-knappen, inte längre ner i offerten. */
  async function sendToCustomer(version: number) {
    setBusy(true)
    setError(null)
    setNotice(null)
    setSendError(null)
    try {
      await sendOfferToCustomer(locationId, requestId, version)
    } catch (err) {
      setSendError(errorText(err, 'Offerten skickades inte.'))
    } finally {
      await load(undefined, true)
      setBusy(false)
    }
  }

  async function run<T>(action: () => Promise<T>, done: string | ((result: T) => string), onOk?: (result: T) => void) {
    setBusy(true)
    setError(null)
    setNotice(null)
    let onField = false
    let ok = false
    let result: T | undefined
    try {
      result = await action()
      ok = true
      setNotice(typeof done === 'function' ? done(result) : done)
      setConfirm(null)
    } catch (err) {
      setError(errorText(err))
      // Ett fel i ett fält: behåll det som skrivits, markera fältet och ge det fokus.
      onField = focusErrorField(err, OFFER_FIELD_IDS)
    } finally {
      if (!onField) await load(undefined, !ok)
      setBusy(false)
      if (ok) onOk?.(result as T)
    }
  }

  /** Bekräftat i rutan: stäng, ladda om och visa det nya läget (Händelser) överst. */
  async function confirmed<T>(action: () => Promise<T>, done: string) {
    await action()
    setConfirm(null)
    setError(null)
    setNotice(done)
    await load()
    window.setTimeout(() => {
      document.getElementById('catering-history')?.scrollIntoView?.({ behavior: 'auto', block: 'start' })
    }, 0)
  }

  // Nästa: signera: the signing step sits above the editor, so jump straight
  // to it and let it glow once; for the owner the BankID signing starts at once
  // (OfferSteps autoStart), otherwise focus lands on the step's button.
  const [landSigning, setLandSigning] = useState(false)
  const [signNow, setSignNow] = useState(false)
  useEffect(() => {
    if (!landSigning) return
    const card = document.getElementById(OFFER_STEPS_ID)
    if (!card) return
    card.scrollIntoView?.({ behavior: 'auto', block: 'start' })
    const target = card.querySelector<HTMLElement>('.offer-steps-actions button.primary:not(:disabled)') ?? card
    target.focus({ preventScroll: true })
    const off = window.setTimeout(() => setLandSigning(false), 2400)
    return () => window.clearTimeout(off)
  }, [landSigning, request?.currentOfferVersion, request?.status])
  // Owner opens an offer the customer has signed (SMS/email link): land once on the sign step.
  // Tracked per request id: an in-app link to another request lands again.
  const landedFor = useRef<string | null>(null)
  const loadedId = request?.requestId
  useEffect(() => {
    if (!loadedId || landedFor.current === loadedId || !isOwner || request?.status !== 'customer_signed') return
    landedFor.current = loadedId
    setLandSigning(true)
  }, [isOwner, loadedId, request?.status])

  if (loadError) {
    return (
      <>
        <AdminTopbar title="Catering" />
        <main className="admin-main">
          <div className="back-row"><BackButton to="/catering">Tillbaka till förfrågningarna</BackButton></div>
          <ErrorNote text={loadError} onRetry={() => { setLoadError(null); void load(undefined, true) }} />
        </main>
      </>
    )
  }
  if (!request || !offer) {
    return (
      <>
        <AdminTopbar title="Catering" />
        <main className="admin-main">
          <SkelPage label="Hämtar förfrågan">
            <div className="settings-row" aria-hidden="true">
              <SkelCard aside={false} lines={5} />
              <SkelCard aside={false} rows={4} cols={2} />
            </div>
            <SkelCard rows={4} cols={4} />
          </SkelPage>
        </main>
      </>
    )
  }

  const editable = EDITABLE.includes(request.status) && isOwner
  const perTray = trayFee(request)
  const totals = offerTotals(offer, request.deliveryDate, perTray)
  const company = request.customerType === 'company'
  const { today, signByMax, invoiceDueMin } = dateLimits(request, offer, nextCustomerFirst)
  const addFromMenu = (value: string) => {
    const [kind, id] = value.split(':')
    // Kunden fördelade mängden: rättens portioner från fördelningen, annars en per gäst.
    const fromSplit = kind === 'd' ? request.request.lines.find((l) => l.dishId === id && l.percent) : undefined
    const qty = fromSplit?.quantity ?? request.guests ?? 1
    const pkg = kind === 'p' ? menu.packages.find((p) => p.packageId === id) : undefined
    const dish = kind === 'd' ? menu.dishes.find((d) => d.dishId === id) : undefined
    const line = pkg ? { packageId: pkg.packageId, name: pkg.name, unitPrice: Number(pkg.pricePerGuest), quantity: qty }
      : dish ? { dishId: dish.dishId, name: dish.name, unitPrice: Number(dish.pricePerPortion), quantity: qty } : null
    if (line) setOffer({ ...offer, lines: [...offer.lines, line] })
  }
  const nextVersion = (request.currentOfferVersion ?? 0) + 1
  const paidWith = paidWithLabel(request.paidWith)
  const refundFailed = refundFailedText(request.refundFailed, kronor, 'kunden')
  const step = offerStep(request)
  const setLine = (i: number, patch: Partial<OfferInput['lines'][number]>) =>
    setOffer({ ...offer, lines: offer.lines.map((l, n) => (n === i ? { ...l, ...patch } : l)) })
  // Offerten sparades på annat håll medan du ändrade din: din står kvar, deras visas på en rad.
  const offerChangedThere = Boolean(offerBase) && offerBase !== request &&
    !sameData(offerFromRequest(request), offerFromRequest(offerBase as CateringRequest)) &&
    !sameData(offer, offerFromRequest(request))
  /** Leverans flyttas: datum som stod på förvalet följer med, ett för sent sista signeringsdatum flyttas in. */
  const moveDelivery = (deliveryDate: string) => {
    const before = { ...request, deliveryDate: offer.deliveryDate }
    const after = { ...request, deliveryDate }
    const valid = !offer.validUntil || offer.validUntil === defaultValidUntil(before) || offer.validUntil > lastSignDay(deliveryDate)
      ? defaultValidUntil(after) : offer.validUntil
    const bindsBy = lastBindingDay(valid ?? today, deliveryDate, nextCustomerFirst)
    const due = company && (!offer.invoiceDueDate || offer.invoiceDueDate === defaultInvoiceDue(before)
      || offer.invoiceDueDate <= bindsBy)
      ? defaultInvoiceDue(after, new Date(), bindsBy) : offer.invoiceDueDate
    setOffer({ ...offer, deliveryDate, validUntil: valid, ...(company ? { invoiceDueDate: due } : {}) })
  }
  const body = offerBody(offer, request)
  // The owner has to sign now: the steps come first on every screen size.
  const stepsOnTop = request.status === 'customer_signed' && isOwner
  const splitChip = (request.split || request.request.split) && (
    <span className="title-info">
      <span className="catering-split-chip">Fördelning från kunden</span>
      <InfoTooltip label="Fördelning från kunden">
        Kunden valde hur stor del av maten varje rätt ska vara. Portionerna är räknade på antalet gäster.
      </InfoTooltip>
    </span>
  )
  const due = deadline(request)
  const reply = due?.label === 'Svara senast' ? due : null
  const sentOffer = offerIsOut(request) ? request.offer! : null
  const agreed = ['signed', 'confirmed', 'delivered', 'closed'].includes(request.status)
    || (request.status === 'cancelled' && Boolean(request.signature))
  // En oändrad offert kan aldrig bli en ny version, inte heller när kunden har bett om ändringar.
  const unchanged = Boolean(request.offer) && sameData(offer, offerFromRequest({ ...request, draft: undefined }))
  const waitingForCustomer = request.status === 'offer_sent' || request.status === 'customer_signed'
  const editorOpen = editable && (!waitingForCustomer || Boolean(request.draft) || offerDirty || openedFor === request.requestId)
  // En fylld knapp i taget: med en ny version på gång är den gamla versionens knapp en kontur.
  const replacing = editorOpen && !unchanged
  const stepsBlock = step > 1 && EDITABLE.includes(request.status) && (
    <OfferSteps request={request} canAct={isOwner} returned={returnedFromSigning} onReturnChecked={returnChecked} onSigned={signed}
      sending={busy} sendError={sendError} landed={landSigning} quiet={replacing}
      signNow={signNow} onSignStarted={() => setSignNow(false)}
      onSend={() => void sendToCustomer(request.currentOfferVersion ?? 0)}
      onOpenPdf={() => void openDocument('offer')} />
  )
  const sendLabel = nextCustomerFirst
    ? nextVersion > 1 ? `Skicka v${nextVersion}` : 'Skicka offerten'
    : 'Nästa: signera'

  const send = async () => {
    if (request.status === 'customer_signed' && !(await ask({
      title: 'Ersätta signerad offert?', text: 'Kunden måste signera igen.',
      confirmLabel: `Skicka v${nextVersion}`, cancelLabel: `Behåll v${nextVersion - 1}`,
    }))) return
    await run(() => createOfferVersion(locationId, requestId, body),
      (r) => (r && customerFirst(r) ? sentMessage(r) : `v${nextVersion} är klar. Signera den med BankID.`),
      (r) => {
        setOpenedFor(null)
        // Den gamla ordningen: vidare till er signering. Kunden först: offerten är redan hos kunden.
        if (r && customerFirst(r)) return
        setLandSigning(true)
        setSignNow(isOwner)
      })
  }
  const submit = () => {
    if (intent.current === 'send') void send()
    else if (intent.current === 'draft') void run(() => saveDraft(locationId, requestId, body), 'Utkastet är sparat.')
    intent.current = null
  }
  const press = (what: 'send' | 'draft', form: HTMLFormElement | null) => {
    intent.current = what
    form?.requestSubmit()
  }
  const fieldError = (key: string) => check.errors[key] ? <p {...check.message(key)}>{check.errors[key]}</p> : null
  const priceFault = (i: number) => offer.lines[i].unitPrice > MAX_ITEM_PRICE_KR

  return (
    <>
      <AdminTopbar
        title={`Catering · ${request.companyName ?? request.customerName}`}
        subtitle={`${formatDate(request.deliveryDate)} kl ${request.deliveryTime} · ${
          request.fulfilment === 'delivery' ? 'Leverans' : 'Avhämtning'
        }`}
      />
      <main className="admin-main catering-request" data-dock-hide="">
        <div className="back-row"><BackButton to="/catering">Tillbaka till förfrågningarna</BackButton></div>
        {stepsOnTop && stepsBlock}
        <div className="settings-row">
          <section className="admin-card table-card">
            <div className="card-head">
              <h2 className="card-title">Kund</h2>
              <span className={`status-badge ${statusClass(request.status)}`}>{statusLabel(request)}</span>
            </div>
            <dl className="catering-facts">
              {reply && (
                <div className={`catering-fact-date${reply.soon ? ' catering-soon' : ''}`}>
                  <dt><Icon name="calendar" size={16} />Svara senast</dt>
                  <dd className="catering-nowrap">{reply.when}</dd>
                </div>
              )}
              <div className="catering-fact-date">
                <dt><Icon name="calendar" size={16} />Leverans</dt>
                <dd>
                  <strong className="catering-nowrap">{formatDate(request.deliveryDate)} kl {request.deliveryTime}</strong>
                  {request.fulfilment === 'pickup' ? ' · Avhämtning' : ''}
                </dd>
              </div>
              {request.validUntil && request.currentOfferVersion && !offerEnded(request) ? (
                <div className="catering-fact-date">
                  <dt><Icon name="note" size={16} />Sista dag att signera</dt>
                  <dd>
                    <span className="catering-nowrap">{formatDate(request.validUntil)}</span>
                    {customerHasSigned(request) ? ', kunden har signerat' : ''}
                  </dd>
                </div>
              ) : null}
              {request.currentOfferVersion && !offerEnded(request) ? (
                company ? (
                  (request.invoiceDueDate ?? request.offer?.invoiceDueDate) && (
                    <div className="catering-fact-date">
                      <dt><Icon name="receipt" size={16} />Fakturan ska vara betald senast</dt>
                      <dd className="catering-nowrap">{formatDate((request.invoiceDueDate ?? request.offer?.invoiceDueDate)!)}</dd>
                    </div>
                  )
                ) : (
                  <div className="catering-fact-date">
                    <dt><Icon name="receipt" size={16} />Betalning</dt>
                    <dd>Online när båda har signerat{request.payBy ? <>, senast <span className="catering-nowrap">{formatDate(request.payBy)}</span></> : ''}</dd>
                  </div>
                )
              ) : null}
              <div><dt>Namn</dt><dd>{request.customerName}</dd></div>
              {request.companyName && <div><dt>Företag</dt><dd>{request.companyName}{request.orgNumber ? ` (${request.orgNumber})` : ''}</dd></div>}
              {request.invoiceReference && <div><dt>Referens</dt><dd>{request.invoiceReference}</dd></div>}
              {request.signatory && (
                <div>
                  <dt>Signerar</dt>
                  <dd>
                    {request.signatory.name}, {request.signatory.role}
                    {request.signatory.authorityConfirmed ? ' (intygad behörighet)' : ''}
                  </dd>
                </div>
              )}
              <div><dt>E-post</dt><dd><a className="email-line" title={request.customerEmail} href={`mailto:${request.customerEmail}`}>{request.customerEmail}</a></dd></div>
              <div><dt>Telefon</dt><dd><a href={`tel:${request.customerPhone}`}>{request.customerPhone}</a></dd></div>
              {request.deliveryAddress && (
                <div>
                  <dt>Adress</dt>
                  <dd>
                    {request.deliveryAddress.street}, <span className="catering-nowrap">{request.deliveryAddress.postalCode}</span> {request.deliveryAddress.city}
                    {request.request.distanceKm != null
                      ? <> <span className="catering-nowrap">({String(request.request.distanceKm).replace('.', ',')} km)</span></>
                      : request.deliveryZone === 'beyond' ? ' (utanför området)' : ''}
                  </dd>
                </div>
              )}
              {request.guests && <div><dt>Gäster</dt><dd>{request.guests}</dd></div>}
              <div>
                <dt>Retur av utrustning</dt>
                <dd>
                  {request.equipmentReturn === 'not_cleaned'
                    ? <strong className="catering-return-flag">Ej rengjord: vi diskar och rengör</strong>
                    : 'Rengjord av kunden'}
                </dd>
              </div>
              {request.notes && <div><dt>Meddelande</dt><dd>{request.notes}</dd></div>}
              {request.capacityLeft !== null && (
                <div><dt>Kapacitet dagen</dt><dd>{request.capacityLeft} portioner kvar</dd></div>
              )}
            </dl>
          </section>

          {sentOffer ? (
            <section className={`admin-card table-card${agreed ? ' catering-agreed--signed' : ''}`}>
              <div className="card-head">
                <h2 className="card-title">{agreed ? 'Beställning' : `Offert v${sentOffer.version}`}</h2>
              </div>
              <OrderLines lines={sentOffer.lines} totals={sentOffer.totals} trays={sentOffer.cleaningTrays}
                perTray={sentOffer.cleaningFeePerTray} />
              <Disclosure title="Kundens förfrågan" className="ds-acc--line catering-original">
                {splitChip}
                <OrderLines lines={request.request.lines} totals={request.request} trays={request.request.cleaningTrays}
                  perTray={request.request.cleaningFeePerTray} manualDelivery={request.request.deliveryFeeManual}
                  tier={request.request.tierName} />
              </Disclosure>
            </section>
          ) : (
          <section className="admin-card table-card">
            <div className="card-head">
              <h2 className="card-title">Kundens kalkyl</h2>
              {splitChip}
            </div>
            <OrderLines lines={request.request.lines} totals={request.request} trays={request.request.cleaningTrays}
              perTray={request.request.cleaningFeePerTray} manualDelivery={request.request.deliveryFeeManual}
              tier={request.request.tierName} />
          </section>
          )}
        </div>

        {request.request.deliveryFeeManual && editable && (
          <p className="catering-callout" role="status">
            <strong>Leveransadressen hittades inte på kartan.</strong> Sätt leveranspriset i offerten.
          </p>
        )}

        {request.status === 'change_requested' && request.changeMessage && (
          <p className="catering-callout" role="status">
            <strong>Kunden vill ändra offerten:</strong> ”{request.changeMessage}”
          </p>
        )}
        {request.status === 'rejected' && (
          <p className="catering-callout">Kunden avböjde offerten{request.rejectReason ? `: ”${request.rejectReason}”` : '.'}</p>
        )}

        {!stepsOnTop && stepsBlock}

        {editable && !editorOpen && (
          <section className="admin-card table-card" aria-label="Ändra eller neka">
            <div className="offer-closed">
              <button type="button" className="btn outline square" onClick={() => setOpenedFor(request.requestId)}>
                Ändra offerten
              </button>
              <button type="button" className="link-action danger" disabled={busy} onClick={() => setConfirm('decline')}>
                Neka förfrågan
              </button>
            </div>
            <ErrorNote text={error} />
            {notice && <p className="save-notice" role="status">{notice}</p>}
          </section>
        )}

        {editorOpen && (
          <section ref={editorRef} tabIndex={-1} className="admin-card table-card offer-editor" aria-label={`Offert v${nextVersion}`}>
            <form {...check.form(submit)} onKeyDown={(e) => {
              // Retur i ett fält skickar aldrig offerten.
              if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault()
            }}>
            <div className="card-head">
              <div>
                <div className="title-info">
                  <h2 className="card-title">
                    {request.status === 'requested' ? 'Offert' : `Ny offertversion (v${nextVersion})`}
                  </h2>
                  {nextVersion > 1 && request.status === 'customer_signed' ? (
                    <>
                      <span className="offer-resign-chip"><Icon name="lock" size={14} />Kundens signatur gäller inte längre</span>
                      <InfoTooltip label="Kundens signatur gäller inte längre">
                        En ny version skickas till kunden. Kunden behöver signera igen.
                      </InfoTooltip>
                    </>
                  ) : nextVersion > 1 && nextCustomerFirst ? (
                    <>
                      <span className="offer-resign-chip"><Icon name="lock" size={14} />{`Ersätter v${nextVersion - 1}`}</span>
                      <InfoTooltip label={`Ersätter v${nextVersion - 1}`}>
                        {`Kunden får v${nextVersion} och kan inte längre signera v${nextVersion - 1}.`}
                      </InfoTooltip>
                    </>
                  ) : nextVersion > 1 && (
                    <>
                      <span className="offer-resign-chip"><Icon name="lock" size={14} />Ny signatur krävs</span>
                      <InfoTooltip label="Ny signatur krävs">
                        {`v${nextVersion} måste signeras av er med BankID innan den kan skickas. När v${nextVersion} är klar kan kunden inte längre signera v${nextVersion - 1}.`}
                      </InfoTooltip>
                    </>
                  )}
                </div>
                <p className="cell-muted">
                  Priser inkl. moms
                </p>
                {offerChangedThere && (
                  <ChangedNote
                    value={`offert på ${kronor(offerTotals(offerFromRequest(request), request.deliveryDate, perTray).total)}`}
                    onUse={() => {
                      setOffer(offerFromRequest(request))
                      setOfferBase(request)
                      setBlankDelivery(false)
                    }}
                  />
                )}
              </div>
            </div>
            {step === 1 && <div className="offer-steps-editor"><OfferStepList step={1} order={nextCustomerFirst ? 'customer_first' : 'legacy'} /></div>}
            <div className="table-scroll" tabIndex={0}>
              <table className="data-table offer-table">
                <thead>
                  <tr><th className="offer-name">Rad</th><th className="offer-price">À-pris (kr)</th><th className="offer-qty">Antal</th><th className="offer-sum">Summa</th><th className="offer-remove" /></tr>
                </thead>
                <tbody>
                  {offer.lines.map((l, i) => (
                    <tr key={i}>
                      <td className="offer-name"><textarea {...check.field(`name${i}`)} aria-label={`Rad ${i + 1} namn`} rows={1} maxLength={120} title={l.name} value={l.name} ref={fitHeight} onInput={(e) => fitHeight(e.currentTarget)}
                        onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }}
                        onChange={(e) => setLine(i, { name: e.target.value.replace(/\s*\n\s*/g, ' ') })} />{fieldError(`name${i}`)}</td>
                      <td className="offer-price" data-label="À-pris (kr)"><KronorInput allowEmpty {...check.field(`price${i}`)}
                        {...(priceFault(i) ? { 'aria-invalid': true, 'aria-describedby': `offer-price-high-${i}` } : {})}
                        {...(i === 0 && check.errors.total ? check.field('total') : {})}
                        aria-label={`Rad ${i + 1} pris`} value={l.unitPrice} onValue={(unitPrice) => setLine(i, { unitPrice })} />
                        {priceFault(i)
                          ? <p id={`offer-price-high-${i}`} className="field-error" role="alert">{TOO_HIGH}</p>
                          : fieldError(`price${i}`)}</td>
                      <td className="offer-qty" data-label="Antal"><input {...check.field(`qty${i}`)} aria-label={`Rad ${i + 1} antal`} inputMode="numeric"
                        value={l.quantity ? String(l.quantity) : ''}
                        onChange={(e) => setLine(i, { quantity: Number(e.target.value.replace(/\D/g, '')) || 0 })} />{fieldError(`qty${i}`)}</td>
                      <td className="offer-sum" data-label="Summa">{Number.isNaN(l.unitPrice) ? '-' : l.unitPrice === 0 ? 'Gratis'
                        : <Num>{kronor(Math.round(l.unitPrice * 100) * l.quantity)}</Num>}</td>
                      <td className="offer-remove">
                        <button type="button" className="link-action danger" aria-label={`Ta bort rad ${i + 1}`}
                          onClick={() => setOffer({ ...offer, lines: offer.lines.filter((_, n) => n !== i) })}>Ta bort</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="offer-add-row">
              {(menu.packages.length > 0 || menu.dishes.length > 0) && (
                <Select aria-label="Lägg till från cateringmenyn" value=""
                  onChange={(e) => addFromMenu(e.target.value)}>
                  <option value="">+ Lägg till från cateringmenyn</option>
                  {menu.packages.length > 0 && (
                    <optgroup label="Paket (per gäst)">
                      {menu.packages.map((p) => (
                        <option key={p.packageId} value={`p:${p.packageId}`}>{p.name} · {p.pricePerGuest} kr</option>
                      ))}
                    </optgroup>
                  )}
                  {menu.dishes.length > 0 && (
                    <optgroup label="Rätter (per portion)">
                      {menu.dishes.map((d) => (
                        <option key={d.dishId} value={`d:${d.dishId}`}>{d.name} · {d.pricePerPortion} kr</option>
                      ))}
                    </optgroup>
                  )}
                </Select>
              )}
              <button type="button" className="link-action"
                {...check.field('lines')}
                onClick={() => setOffer({ ...offer, lines: [...offer.lines, { name: '', unitPrice: NaN, quantity: 0 }] })}>
                + Lägg till egen rad (t.ex. personal, dukning)
              </button>
            </div>
            {fieldError('lines')}
            {menuError && <ErrorNote text={menuError} onRetry={() => setMenuTry((n) => n + 1)} />}
            <div style={{ height: 12 }} />
            <div className="form-grid">
              <div className="form-field">
                <label htmlFor="offer-discount">Rabatt (%)</label>
                <input id="offer-discount" inputMode="numeric" value={String(offer.discountPercent)}
                  onChange={(e) => setOffer({ ...offer, discountPercent: Math.min(50, Number(e.target.value.replace(/\D/g, '')) || 0) })} />
              </div>
              <div className="form-field">
                <label htmlFor="offer-delivery">Leverans (kr)</label>
                <KronorInput id="offer-delivery" value={offer.deliveryFee}
                  onValue={(deliveryFee) => setOffer({ ...offer, deliveryFee })} />
              </div>
              <div className="form-field">
                <label htmlFor="offer-return">Retur av utrustning</label>
                <Select id="offer-return" value={offer.equipmentReturn}
                  onChange={(e) => setOffer({ ...offer, equipmentReturn: e.target.value as EquipmentReturn })}>
                  <option value="cleaned">{EQUIPMENT_RETURN_LABEL.cleaned} (ingen avgift)</option>
                  <option value="not_cleaned">{EQUIPMENT_RETURN_LABEL.not_cleaned} (rengöringsavgift)</option>
                </Select>
              </div>
              {offer.equipmentReturn === 'not_cleaned' && (
                <div className="form-field">
                  <span className="form-field-label-row">
                    <label htmlFor="offer-bleck">Antal bleck</label>
                    <InfoTooltip label="Antal bleck">
                      Ett bleck räcker till cirka 14 portioner. Förifyllt, ändra vid behov.
                    </InfoTooltip>
                  </span>
                  <input id="offer-bleck" inputMode="numeric" value={String(offer.cleaningTrays)} aria-describedby="offer-bleck-sum"
                    onChange={(e) => setOffer({ ...offer, cleaningTrays: Math.min(MAX_TRAYS, Number(e.target.value.replace(/\D/g, '')) || 0) })} />
                  <p id="offer-bleck-sum" className="field-hint offer-bleck-sum">
                    {offer.cleaningTrays} bleck x {kronor(Math.round(perTray * 100))} = <Num>{kronor(totals.cleaningFee)}</Num>
                  </p>
                </div>
              )}
              <div className="form-field">
                <label htmlFor="offer-service">Moms</label>
                <Select id="offer-service" value={offer.serviceIncluded ? 'service' : 'food'}
                  onChange={(e) => setOffer({ ...offer, serviceIncluded: e.target.value === 'service' })}>
                  <option value="service">Med servering (12 %)</option>
                  <option value="food">Bara mat, utan servering ({vatRateFor(false, offer.deliveryDate || request.deliveryDate)} %)</option>
                </Select>
              </div>
            </div>
            <fieldset className="catering-dates" aria-describedby="catering-dates-help">
              <legend className="catering-dates-title">Datum</legend>
              <span id="catering-dates-help" className="sr-only">Tre olika datum: leverans, sista dag att signera och betalning.</span>
              <div className="catering-dates-grid">
              <div className="catering-date form-field">
                <span className="catering-date-head">
                  <Icon name="calendar" size={18} className="catering-date-icon" />
                  <label htmlFor="offer-delivery-date">Leverans</label>
                  <InfoTooltip label="Leverans">{DATE_INFO.leverans}</InfoTooltip>
                </span>
                <span className="catering-date-pair">
                  <DateInput {...check.field('date')} id="offer-delivery-date" value={blankDelivery ? '' : offer.deliveryDate} min={today} max={addDaysIso(today, 365)}
                    onChange={(e) => {
                      setBlankDelivery(!e.target.value)
                      if (e.target.value) moveDelivery(e.target.value)
                    }} />
                  <TimeInput {...check.field('time')} id="offer-delivery-time" aria-label="Leverans, tid" value={offer.deliveryTime}
                    onChange={(e) => setOffer({ ...offer, deliveryTime: e.target.value })} />
                </span>
                {fieldError('date')}
                {fieldError('time')}
              </div>
              <div className="catering-date form-field">
                <span className="catering-date-head">
                  <Icon name="note" size={18} className="catering-date-icon" />
                  <label htmlFor="offer-sign-by">Sista dag att signera</label>
                  <InfoTooltip label="Sista dag att signera">{DATE_INFO.signBy}</InfoTooltip>
                </span>
                <DateInput {...check.field('signBy')} id="offer-sign-by" value={offer.validUntil ?? ''} min={today} max={signByMax}
                  onChange={(e) => setOffer({ ...offer, validUntil: e.target.value || undefined })} />
                {fieldError('signBy')}
              </div>
              <div className="catering-date form-field">
                <span className="catering-date-head">
                  <Icon name="receipt" size={18} className="catering-date-icon" />
                  {company ? <label htmlFor="offer-invoice-due">Fakturan ska vara betald senast</label> : <span className="catering-date-label">Betalning</span>}
                  <InfoTooltip label={company ? 'Fakturan ska vara betald senast' : 'Betalning'}>
                    {company ? DATE_INFO.invoiceDue : DATE_INFO.payment}
                  </InfoTooltip>
                </span>
                {company ? (
                  <DateInput {...check.field('due')} id="offer-invoice-due" value={offer.invoiceDueDate ?? ''} min={invoiceDueMin}
                    max={addDaysIso(offer.deliveryDate || request.deliveryDate, 120)}
                    onChange={(e) => setOffer({ ...offer, invoiceDueDate: e.target.value || undefined })} />
                ) : (
                  <p className="catering-date-text">Kunden betalar online när båda har signerat.</p>
                )}
                {fieldError('due')}
              </div>
              </div>
            </fieldset>
            <div className="form-field">
              <label htmlFor="offer-message">Meddelande till kunden</label>
              <textarea id="offer-message" rows={3} maxLength={1000} value={offer.message}
                onChange={(e) => setOffer({ ...offer, message: e.target.value })} />
            </div>
            <ul className="catering-lines">
              <li><span>Delsumma</span><span><Num>{kronor(totals.subtotal)}</Num></span></li>
              {totals.discount > 0 && <li><span>Rabatt {totals.discountPercent} %</span><span><Num>{`-${kronor(totals.discount)}`}</Num></span></li>}
              {totals.deliveryFee > 0 && <li><span>Leverans</span><span><Num>{kronor(totals.deliveryFee)}</Num></span></li>}
              {(totals.cleaningFee ?? 0) > 0 && (
                <li><span>Rengöringsavgift ({offer.cleaningTrays} bleck x {kronor(Math.round(perTray * 100))})</span><span><Num>{kronor(totals.cleaningFee)}</Num></span></li>
              )}
              <li className="catering-lines-total"><span>Totalt inkl. moms</span><span><Num>{kronor(totals.total)}</Num></span></li>
              <li className="cell-muted"><span>varav moms {totals.vatRate} %</span><span><Num>{kronor(totals.vat)}</Num></span></li>
            </ul>
            {fieldError('total')}
            <ErrorNote text={error} />
            {notice && <p className="save-notice" role="status">{notice}</p>}
            <div className={`save-bar offer-bar${offerDirty ? ' save-bar--dirty' : ''}`}>
              {offerDirty && !busy && (
                <span className="save-bar-status" role="status">
                  <i className="save-bar-dot" aria-hidden="true" />
                  Osparade ändringar
                </span>
              )}
              {offerDirty && (
                <button type="button" className="btn outline square offer-bar-undo" disabled={busy} aria-label="Ångra ändringar"
                  onClick={() => {
                    if (offerBase) setOffer(offerFromRequest(offerBase))
                    setBlankDelivery(false)
                    setError(null)
                  }}>
                  <span>Ångra<span className="offer-bar-long"> ändringar</span></span>
                </button>
              )}
              {!offerDirty && (
                <button type="button" className="link-action danger offer-bar-decline" disabled={busy} onClick={() => setConfirm('decline')}>
                  Neka förfrågan
                </button>
              )}
              <button type="button" className="btn outline square offer-bar-draft" disabled={busy || !offerDirty}
                onClick={(e) => press('draft', e.currentTarget.form)}>
                Spara utkast
              </button>
              <button type="button" className="btn primary square offer-bar-send" disabled={busy || unchanged}
                onClick={(e) => press('send', e.currentTarget.form)}>
                {busy ? 'Sparar…' : <>{nextCustomerFirst && <Icon name="send" size={16} />}{sendLabel}</>}
              </button>
            </div>
            </form>
          </section>
        )}

        {request.offers.length > 0 && (
          <section className="admin-card table-card">
            <div className="card-head">
              <h2 className="card-title">Offertversioner</h2>
              {request.signing?.offerVersion === request.currentOfferVersion && (
                <button type="button" className="btn outline square" onClick={() => void openDocument('offer')}>
                  Offert v{request.currentOfferVersion} (PDF)
                </button>
              )}
            </div>
            <ul className="catering-versions">
              {[...request.offers].reverse().map((o) => (
                <li key={o.version}>
                  <strong>v{o.version}</strong> · <span className="catering-nowrap">{kronor(o.totals.total)}</span>
                  {o.equipmentReturn === 'not_cleaned' ? <> (varav rengöring <span className="catering-nowrap">{kronor(o.totals.cleaningFee)}</span>
                    {o.cleaningTrays != null ? <>, <span className="catering-nowrap">{o.cleaningTrays} bleck</span></> : ''})</> : ''}
                  {o.deliveryDate ? <> · leverans <span className="catering-nowrap">{formatDate(o.deliveryDate)}{o.deliveryTime ? ` kl ${o.deliveryTime}` : ''}</span></> : ''}
                  {' '}· signera senast <span className="catering-nowrap">{formatDate(o.validUntil)}</span>
                  {o.invoiceDueDate ? <> · faktura betald senast <span className="catering-nowrap">{formatDate(o.invoiceDueDate)}</span></> : ''}
                  {o.createdAt ? <> · skapad <span className="catering-nowrap">{o.createdAt.slice(0, 16).replace('T', ' ')}</span></> : ''}
                  {' · '}{versionState(request, o.version)}
                </li>
              ))}
            </ul>
          </section>
        )}

        {request.signature && (
          <section className="admin-card table-card">
            <h2 className="card-title">
              {request.signature.method === 'simple_acceptance' ? 'Godkänd av kunden (utan BankID)' : 'Signerad av båda parter'}
            </h2>
            <dl className="catering-facts">
              <div>
                <dt>Kunden</dt>
                <dd>
                  {request.signature.name}
                  {request.signature.role ? `, ${request.signature.role}` : ''}
                  {request.signature.personalNumberMasked ? ` (${request.signature.personalNumberMasked})` : ''}
                </dd>
              </div>
              <div><dt>Tid</dt><dd>{request.signature.signedAt.replace('T', ' ').slice(0, 16)}</dd></div>
              {request.signing?.restaurant && (
                <div>
                  <dt>Restaurangen</dt>
                  <dd>{request.signing.restaurant.name}{request.signing.restaurant.signedAt
                    ? ` · ${request.signing.restaurant.signedAt.replace('T', ' ').slice(0, 16)}` : ''}</dd>
                </div>
              )}
              <div><dt>Dokument-ID</dt><dd className="mono">{request.signature.pdfSha256 ?? request.signature.documentHash}</dd></div>
              <div>
                <dt>Betalning</dt>
                <dd>
                  {request.customerType === 'company'
                    ? request.stripeInvoiceId
                      ? <>Faktura {request.invoiceNumber} · {request.invoiceStatus === 'paid' || request.paid ? 'betald' : request.invoiceStatus ?? 'skickad'}
                          {request.paid && paidWith ? ` · ${paidWith}` : ''}
                          {!request.paid && request.invoiceDueDate ? ` · betald senast ${formatDate(request.invoiceDueDate)}` : ''}
                          {request.invoiceUrl && <> · <a href={request.invoiceUrl} target="_blank" rel="noreferrer">Visa faktura</a></>}</>
                      : 'Fakturan skapas…'
                    : request.paid ? `Betald online${paidWith ? ` · ${paidWith}` : ''}`
                      : `Väntar på kundens betalning${request.payBy ? `, senast ${formatDate(request.payBy)}` : ''}`}
                </dd>
              </div>
              {(request.refundedAmount ?? 0) > 0 && (
                <div>
                  <dt>Återbetalt</dt>
                  <dd>
                    <Num>{kronor(request.refundedAmount)}</Num>
                    {manualOwed(request) > 0 ? ` (${kronor(manualOwed(request))} betalas tillbaka för hand)` : ''}
                  </dd>
                </div>
              )}
            </dl>
            <span className="row-actions">
              {request.signedPdfKey && (
                <button type="button" className="btn outline square" onClick={() => void openDocument('signed')}>
                  Signerad offert (PDF)
                </button>
              )}
              <button type="button" className="btn outline square"
                onClick={() => void openDocument('signature')}>
                Ladda ner signaturbevis
              </button>
              {isOwner && request.stripeInvoiceId && !request.paid && request.status !== 'cancelled' && (
                <button type="button" className="btn outline square" disabled={busy}
                  onClick={() => void run(() => markInvoicePaid(locationId, request.stripeInvoiceId!), 'Fakturan markeras som betald.')}>
                  Markera faktura betald (Bankgiro)
                </button>
              )}
              {request.status === 'confirmed' && (
                <button type="button" className="btn primary square" disabled={busy}
                  onClick={() => void run(() => markDelivered(locationId, requestId), 'Markerad som levererad.')}>
                  Markera levererad
                </button>
              )}
              {isOwner && (request.refundable ?? 0) > 0 && (
                <button type="button" className="btn outline square" disabled={busy} onClick={() => setRefunding(true)}>
                  Återbetala
                </button>
              )}
              {isOwner && ['signed', 'confirmed', 'delivered'].includes(request.status) && (
                <button type="button" className="btn danger-outline square" disabled={busy} onClick={() => setConfirm('cancel')}>
                  Avboka
                </button>
              )}
            </span>
            {refunding && (
              <RefundDialog
                title="Återbetala cateringen"
                remaining={request.refundable ?? 0}
                manual={paidByBankgiro(request)}
                canNotify={Boolean(request.customerEmail || request.customerPhone)}
                onRefund={async (input) => {
                  let updated: CateringRequest
                  try {
                    updated = await refundRequest(locationId, requestId, input)
                  } catch (err) {
                    // Det senaste beloppet i dialogen (t.ex. efter 409), utan att röra offertformuläret.
                    await getRequest(locationId, requestId).then(setRequest, () => {})
                    throw err
                  }
                  setRequest(updated)
                  const last = updated.refunds?.[updated.refunds.length - 1]
                  const byHand = last ? Boolean(last.manual) : paidByBankgiro(request)
                  setNotice(byHand
                    ? `${kronor(input.amount)} att betala tillbaka för hand.`
                    : `${kronor(input.amount)} återbetalt.`)
                }}
                onDone={() => setRefunding(false)}
                onClose={() => {
                  setRefunding(false)
                  void load()
                }}
              />
            )}
            {request.refundNote === 'refund_manually' && (
              <p className="form-error">Fakturan betalades via Bankgiro. Betala tillbaka till kunden för hand.</p>
            )}
            {refundFailed && <p className="form-error">{refundFailed}</p>}
            {!editable && error && <ErrorNote text={error} />}
            {!editable && notice && <p className="save-notice" role="status">{notice}</p>}
          </section>
        )}

        <section id="catering-history" className="admin-card table-card">
          <h2 className="card-title">Händelser</h2>
          <ul className="catering-history">
            {request.history.map((h, i) => (
              <li key={i}>
                <span className="cell-muted">{historyTime(h.at, timezone)}</span>{' '}
                {typeof h.version === 'number' && request.offers.find((o) => o.version === h.version)?.signOrder === 'customer_first'
                  && CUSTOMER_FIRST_LABEL[h.action] ? CUSTOMER_FIRST_LABEL[h.action]
                  : h.action === 'offer_sent_to_customer' ? sentLabel(h) : ACTION_LABEL[h.action] ?? 'Händelse'}
                {typeof h.version === 'number' ? ` (v${h.version})` : ''}
                {h.action === 'refunded' && typeof h.amount === 'number' ? ` ${kronor(h.amount)}` : ''}
                {h.action === 'refunded' && h.manual ? ' (för hand)' : ''}
              </li>
            ))}
          </ul>
        </section>
        {confirm === 'decline' && (
          <ReasonDialog
            title="Neka förfrågan?"
            labels={[request.companyName || request.customerName, request.deliveryDate]}
            reasonLabel="Meddelande till kunden (valfritt)"
            confirmLabel="Ja, neka förfrågan"
            busyLabel="Nekar…"
            failText="Förfrågan nekades inte."
            onConfirm={(reason) => confirmed(() => declineRequest(locationId, requestId, reason), 'Förfrågan är nekad.')}
            onClose={() => setConfirm(null)}
          />
        )}
        {confirm === 'cancel' && (
          <ReasonDialog
            title="Avboka beställningen?"
            labels={[request.companyName || request.customerName, request.deliveryDate]}
            intro="Betald onlinebetalning återbetalas, en obetald faktura makuleras. Kunden får besked via mejl och sms."
            reasonLabel="Anledning (visas för kunden)"
            reasonRequired
            confirmLabel="Ja, avboka"
            busyLabel="Avbokar…"
            cancelLabel="Behåll"
            failText="Beställningen avbokades inte."
            onConfirm={(reason) => confirmed(() => cancelRequest(locationId, requestId, reason), 'Beställningen är avbokad.')}
            onClose={() => setConfirm(null)}
          />
        )}
        {confirmEl}
      </main>
    </>
  )
}

/** Booqy-support får en smalare vy utan offert, signering, betalning och belopp. */
export default function CateringRequestPage() {
  const { tenant } = useTenant()
  return tenant?.support ? <SupportCateringRequest /> : <OwnerCateringRequestPage />
}

/** En offerts eller kalkylens rader och summor. */
function OrderLines({ lines, totals, trays, perTray, manualDelivery, tier }: {
  lines: Line[]
  totals: Totals
  trays?: number
  perTray?: number
  manualDelivery?: boolean
  tier?: string | null
}) {
  return (
    <ul className="catering-lines">
      {lines.map((l, i) => (
        <li key={`${l.name}-${i}`}>
          <span>
            {l.quantity} × {l.name}
            {typeof l.percent === 'number' && <span className="catering-percent"> ({l.percent} %)</span>}
          </span>
          <span>{l.unitPrice === 0 ? 'Gratis' : <Num>{kronor(l.unitPrice * l.quantity)}</Num>}</span>
        </li>
      ))}
      {totals.discount > 0 && (
        <li><span>Rabatt {totals.discountPercent} %{tier ? ` (${tier})` : ''}</span>
          <span><Num>{`-${kronor(totals.discount)}`}</Num></span></li>
      )}
      {manualDelivery
        ? <li><span>Leverans</span><span>Sätt priset i offerten</span></li>
        : totals.deliveryFee > 0 && <li><span>Leverans</span><span><Num>{kronor(totals.deliveryFee)}</Num></span></li>}
      {(totals.cleaningFee ?? 0) > 0 && (
        <li>
          <span>Rengöringsavgift{trays != null && perTray != null ? ` (${trays} bleck x ${kronor(perTray)})` : ''}</span>
          <span><Num>{kronor(totals.cleaningFee)}</Num></span>
        </li>
      )}
      <li className="catering-lines-total"><span>Totalt inkl. moms</span><span><Num>{kronor(totals.total)}</Num></span></li>
      <li className="cell-muted"><span>varav moms {totals.vatRate ?? 12} %</span><span><Num>{kronor(totals.vat)}</Num></span></li>
    </ul>
  )
}

/** Radens namn växer på höjden med texten där field-sizing saknas (äldre Safari). */
function fitHeight(el: HTMLTextAreaElement | null) {
  if (!el || (typeof CSS !== 'undefined' && CSS.supports?.('field-sizing', 'content'))) return
  el.style.height = 'auto'
  el.style.height = `${el.scrollHeight}px`
}
