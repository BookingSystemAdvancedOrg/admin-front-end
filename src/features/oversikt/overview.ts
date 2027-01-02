import type { Reservation } from '../bokningar/bookingsApi'
import { isLater } from '../bestallningar/ordersApi'
import type { Order } from '../bestallningar/ordersApi'
import type { RequestSummary } from '../catering/cateringApi'
import { printFault } from '../bestallningar/printApi'
import type { PrintStatus } from '../bestallningar/printApi'
import { ORDERS_PATH } from '../bestallningar/table-order/links'
import { STEPS, type Step } from '../phone-agent/setup'
import { SETUP } from '../phone-agent/api'
import type { SetupChecklist, SetupState } from './setupApi'

/**
 * Ren logik för Översikten - utan React, så den går att testa direkt.
 * Allt som visas på sidan räknas fram ur riktig data från API:t.
 */

export type SetupStepId = 'dpa' | 'hours' | 'menu' | 'printers' | 'layout' | 'stripe' | 'staff' | 'google' | 'phone'

/** Vart varje steg i Kom igång leder. Ett nytt steg från servern utan rad här leder till Översikt. */
export const SETUP_LINKS: Record<SetupStepId, string> = {
  dpa: '/avtal',
  hours: '/installningar#dagar',
  menu: '/meny',
  printers: '/installningar#skrivare',
  layout: '/layout',
  stripe: '/installningar#betalningar',
  staff: '/personal',
  google: '/installningar#google',
  phone: '/telefon?flik=installningar',
}

/** Stegets egna sätt att hoppa över (inte "Hoppa över"-knappen). */
const OWN_SKIP: Partial<Record<SetupStepId, string>> = {
  printers: 'Inga skrivare än',
  google: 'Ingen Google-profil',
}

export interface SetupStep {
  id: SetupStepId
  label: string
  /** true = klart eller överhoppat, false = kvar, null = kunde inte kontrolleras. */
  done: boolean | null
  state: SetupState | null
  skippable: boolean
  /** Överhoppat med "Hoppa över": kan ångras här. */
  skippedHere: boolean
  /** Platsen ett platssteg gäller (för "Hoppa över"). */
  locationId?: string
  /** Överhoppat: texten som visas i stället för "Klart". */
  later?: string
  to: string
  /** Delstegen (telefonassistentens fem steg), visas under raden. */
  sub?: { id: Step; label: string; done: boolean }[]
}

/**
 * Kom igång för den valda platsen ur serverns lista: tenant-steg som de är,
 * platssteg för platsen. Ordningen och etiketterna är serverns, så ett nytt
 * steg syns här utan ändring i admin.
 */
export function stepsFromServer(checklist: SetupChecklist | null, locationId: string | null): SetupStep[] {
  if (!checklist) return []
  return checklist.steps.map((s) => {
    const place = s.scope === 'location' ? s.locations?.find((p) => p.locationId === locationId) : undefined
    const state: SetupState = s.scope === 'location' ? place?.state ?? 'open' : s.state
    const known = s.scope === 'location' ? place?.known ?? false : s.known
    const skippedHere = Boolean(s.scope === 'location' ? place?.skippedHere : s.skippedHere)
    const id = s.id as SetupStepId
    const sub = place?.sub
      ? place.sub
        .filter((x) => (STEPS as string[]).includes(x.id))
        .map((x) => ({ id: x.id as Step, label: SETUP.STEP_LABEL[STEPS.indexOf(x.id as Step)], done: x.done }))
      : undefined
    const next = sub?.find((x) => !x.done)?.id
    const to = id === 'phone' && next ? `${SETUP_LINKS.phone}&steg=${next}` : SETUP_LINKS[id] ?? '/'
    return {
      id,
      label: s.label,
      done: state !== 'open' ? true : known ? false : null,
      state: state !== 'open' || known ? state : null,
      skippable: s.skippable,
      skippedHere,
      ...(s.scope === 'location' && locationId ? { locationId } : {}),
      ...(state === 'skipped' ? { later: skippedHere ? 'Överhoppat' : OWN_SKIP[id] ?? 'Överhoppat' } : {}),
      to,
      ...(sub ? { sub } : {}),
    }
  })
}

/**
 * Steget knappen i Kom igång leder till: det första som är kvar. På en liten
 * skärm går planen inte att rita, så då väljs hellre ett annat steg.
 */
export function nextSetupStep(steps: readonly SetupStep[], smallScreen: boolean): SetupStep | undefined {
  const open = steps.filter((s) => s.done === false)
  return (smallScreen ? open.find((s) => s.id !== 'layout') : undefined) ?? open[0] ?? steps.find((s) => s.done === null)
}

/* --- Nyckeltalen överst på Översikt ---------------------------------------- */

/** "HH:MM" just nu i platsens tidszon. */
export function clockIn(timezone: string | null, now: Date = new Date()): string {
  const fmt = (tz: string) =>
    new Intl.DateTimeFormat('sv-SE', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(now)
  try {
    return fmt(timezone || 'Europe/Stockholm')
  } catch {
    return fmt('Europe/Stockholm')
  }
}

const ACTIVE_RESERVATION = new Set(['pending', 'reserved', 'arrived'])

/** Bokningar idag: antal, gäster och nästa gäst som ska komma (inte anlänt). */
export function bookingsToday(
  today: Reservation[] | null,
  nowClock: string,
): { count: number; guests: number; next: Reservation | null } | null {
  if (!today) return null
  const active = today.filter((r) => ACTIVE_RESERVATION.has(r.status))
  const upcoming = active
    .filter((r) => r.status !== 'arrived' && r.startTime >= nowClock)
    .sort((a, b) => a.startTime.localeCompare(b.startTime))
  return {
    count: active.length,
    guests: active.reduce((sum, r) => sum + r.partySize, 0),
    next: upcoming[0] ?? null,
  }
}

/** Dagens omsättning i öre: betalda beställningar som inte avbrutits eller
 * återbetalats helt; en delvis återbetald räknas med det som är kvar. Betald
 * för sent ska tillbaka till gästen och räknas inte. */
export function revenueToday(orders: Order[] | null): { amount: number; count: number } | null {
  if (!orders) return null
  const paid = orders.filter(
    (o) => (o.paymentStatus === 'paid' || o.paymentStatus === 'partly_refunded')
      && o.status !== 'cancelled' && o.status !== 'failed' && !o.paidLate,
  )
  return { amount: paid.reduce((sum, o) => sum + o.totalAmount - (o.refund?.amount ?? 0) - (o.giftCard?.refundedOre ?? 0) - (o.giftCard?.unreturnedOre ?? 0), 0), count: paid.length }
}

/**
 * Omsättningen i öre en annan dag fram till samma klockslag som nu (platsens
 * tid), så att dagen hittills jämförs rättvist med samma veckodag förra
 * veckan: klockan tolv mot klockan tolv, inte mot hela kvällen.
 * Beställningar utan tid räknas inte.
 */
export function revenueUntil(orders: Order[] | null, nowClock: string, timezone: string | null): number | null {
  if (!orders) return null
  const before = orders.filter((o) => o.createdAt && clockIn(timezone, new Date(o.createdAt)) <= nowClock)
  return revenueToday(before)?.amount ?? 0
}

const IN_PROGRESS = new Set(['confirmed', 'preparing', 'ready'])

/** Aktiva beställningar: betalda men inte klara/hämtade. De till senare i dag räknas när köket ska börja. */
export function activeOrders(
  orders: Order[] | null,
): { count: number; fresh: number; preparing: number; ready: number } | null {
  if (!orders) return null
  const active = orders.filter((o) => IN_PROGRESS.has(o.status) && !o.paidLate && !isLater(o, Date.now()))
  return {
    count: active.length,
    fresh: active.filter((o) => o.status === 'confirmed').length,
    preparing: active.filter((o) => o.status === 'preparing').length,
    ready: active.filter((o) => o.status === 'ready').length,
  }
}

/** Det som väntar på personalen, i den ordning det bör tas. */
export interface TodoItem {
  id: 'prints' | 'payments' | 'late' | 'catering' | 'unconfirmed' | 'callbacks'
  /** 0 = raden har inget antal (ett skrivarfel utan väntande bongar): bara label. */
  count: number
  /** Ord före antalet ("Ring upp 2 gäster"). */
  lead?: string
  label: string
  to: string
  /** Bokningen som öppnas direkt när det bara är en. */
  open?: string
  action: 'Visa' | 'Öppna' | 'Svara'
}

const CATERING_WAITING = new Set(['requested', 'change_requested'])

/**
 * Att hantera: skrivarfel och bongar som inte kom ut (köket vet inte om beställningen),
 * misslyckade kortdragningar (avgifter), beställningar som betalades för sent
 * (gästen ska ha pengarna tillbaka), cateringförfrågningar som väntar på
 * svar, bokningar där gästen inte lagt in kortet än och gäster att ringa upp.
 * Det mest brådskande först. Skrivarraden följer den röda raden på
 * Beställningar (printFault): samma antal och samma ord. null = inget gick att
 * hämta.
 */
export function todoQueue(
  today: Reservation[] | null,
  catering: RequestSummary[] | null,
  print: PrintStatus | null = null,
  callbacks = 0,
  late = 0,
): { total: number; items: TodoItem[] } | null {
  // Skrivarfelet räknas med: kökspersonal utan bokningar och catering ska också se det.
  const fault = printFault(print)
  if (!today && !catering && !callbacks && !late && !fault) return null
  const failed = (today ?? []).filter((r) => r.payment?.status === 'failed')
  const waitingCatering = (catering ?? []).filter((c) => CATERING_WAITING.has(c.status)).length
  const unconfirmed = (today ?? []).filter((r) => r.status === 'pending')
  const booking = (rows: Reservation[]) =>
    rows.length === 1
      ? { count: 1, to: '/bokningar', open: rows[0].reservationId, action: 'Öppna' as const }
      : { count: rows.length, to: '/bokningar', action: 'Visa' as const }
  const all: TodoItem[] = [
    {
      id: 'prints',
      count: fault?.waiting ?? 0,
      ...(fault?.waiting ? { lead: `${fault.before} ·`, label: fault.unit } : { label: fault?.text ?? '' }),
      to: '/bestallningar?vy=kok',
      action: 'Visa',
    },
    { id: 'payments', ...booking(failed), label: failed.length === 1 ? 'misslyckad betalning' : 'misslyckade betalningar' },
    { id: 'late', count: late, label: late === 1 ? 'beställning betald för sent' : 'beställningar betalda för sent', to: ORDERS_PATH, action: 'Visa' },
    { id: 'catering', count: waitingCatering, label: waitingCatering === 1 ? 'cateringförfrågan' : 'cateringförfrågningar', to: '/catering', action: 'Svara' },
    { id: 'unconfirmed', ...booking(unconfirmed), label: unconfirmed.length === 1 ? 'obekräftad bokning' : 'obekräftade bokningar' },
    { id: 'callbacks', count: callbacks, lead: 'Ring upp', label: callbacks === 1 ? 'gäst' : 'gäster', to: '/telefon?flik=uppringningar', action: 'Visa' },
  ]
  const items = all.filter((i) => i.count > 0 || (i.id === 'prints' && fault))
  return { total: items.reduce((sum, i) => sum + i.count, 0), items }
}

/* --- Näst på tur ------------------------------------------------------- */

/** Senare än så räknas gästen inte längre som på väg. */
const GIVE_UP_MIN = 90

const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5))

/** Dagens gäster som inte kommit än, tidigast först, och hur många som sitter här. */
export function nextGuests(today: Reservation[], nowClock: string): { rows: Reservation[]; here: number; waiting: number } {
  const coming = today.filter((r) => r.status === 'reserved' || r.status === 'pending')
  const rows = coming
    .filter((r) => minutes(nowClock) - minutes(r.startTime) <= GIVE_UP_MIN)
    .sort((a, b) => a.startTime.localeCompare(b.startTime))
  return { rows, here: today.filter((r) => r.status === 'arrived' && !r.leftAt).length, waiting: coming.length }
}
