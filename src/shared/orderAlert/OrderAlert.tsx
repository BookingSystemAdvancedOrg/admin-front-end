import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { clock, kronor } from '../../features/bestallningar/ordersApi'
import { ORDERS_PATH } from '../../features/bestallningar/table-order/links'
import type { Order } from '../../features/bestallningar/ordersApi'
import { formatDate } from '../../features/catering/cateringApi'
import type { RequestSummary } from '../../features/catering/cateringApi'
import { closeHelpChat } from '../../features/help/chatState'
import { canOpen } from '../access'
import { Icon } from '../Icon'
import ModalOverlay from '../ModalOverlay'
import { reducedMotion } from '../motion/countUp'
import { Num } from '../motion/Num'
import { hasFeature, useTenant } from '../tenant'
import { isSupportNow, useSupport } from '../support'
import { requestLeave } from '../unsaved'
import { unlockOrderAudio } from './alertSound'
import { isChangeRequest, isCustomerSigned, orderSummary, requestAlertAt, requestAlertId } from './queue'
import { acknowledgeKind, acknowledgeOrders, requestOrderFocus, setAlertEscape, setAlertScope, setCateringScope, useOrderAlerts } from './store'
import { useCateringWatch, useOrderWatch } from './watch'
import './orderAlert.css'

/** Ett tryck eller en tangent så här snart efter att rutan öppnats eller fått en ny rad räknas inte. */
const OK_GUARD_MS = 600

/**
 * Larmet för nya onlinebeställningar och cateringförfrågningar, i skalet (AdminLayout) så att det
 * syns på varje sida. Ett högt ljud och rutan "Ny beställning"; fler som
 * kommer innan någon trycker Stäng läggs överst i samma ruta, med ljud igen.
 * Stäng (eller Escape) stänger och tömmer; nästa nya öppnar en ny ruta. En rad
 * öppnar Beställningar med den beställningen markerad (och tömmer beställningarna i rutan:
 * alla nya står där under Nya; förfrågningarna står kvar). En cateringförfrågan har samma ljud och
 * ruta ("Ny cateringförfrågan") och öppnar förfrågan; likaså kundens ändringsönskan på en offert
 * ("Ändring önskas") och kundens signatur ("Kunden har signerat", nu signerar ni). Slagen larmar var för
 * sig efter plan och behörighet (Beställningar, Catering).
 */
export function OrderAlert({ guardMs = OK_GUARD_MS }: { guardMs?: number } = {}) {
  const { tenant, locationId, status } = useTenant()
  const ready = status === 'ready' && Boolean(locationId)
  const ordersEnabled = ready && hasFeature(tenant, 'ordering') && canOpen(tenant, 'bestallningar')
  const cateringEnabled = ready && hasFeature(tenant, 'catering') && canOpen(tenant, 'catering')
  useEffect(() => {
    // Medan restaurangen hämtas vet vi inget än: rör inte det fliken hade (en
    // omladdning ska få tillbaka en öppen ruta). Sedan: platsen, eller inget larm.
    if (status === 'idle' || status === 'loading') return
    setAlertScope(ordersEnabled ? locationId : null)
    setCateringScope(cateringEnabled ? locationId : null)
  }, [status, ordersEnabled, cateringEnabled, locationId])
  useOrderWatch(locationId, ordersEnabled)
  useCateringWatch(locationId, cateringEnabled)
  const { open, requests, muted, rev, latest } = useOrderAlerts()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const shownOrders = ordersEnabled ? open : []
  const shownRequests = cateringEnabled ? requests : []
  if (shownOrders.length + shownRequests.length === 0) return null
  function openOrder(orderId: string) {
    // Beställningarna stängs först (frågar sidan om osparat syns frågan, inte gömd under rutan); förfrågningarna står kvar.
    acknowledgeKind('orders')
    closeHelpChat()
    const go = () => {
      requestOrderFocus(orderId)
      if (window.location.pathname !== '/bestallningar') navigate(ORDERS_PATH)
    }
    if (pathname === '/bestallningar') go()
    else requestLeave(go)
  }
  return (
    <OrderAlertDialog
      orders={shownOrders}
      requests={shownRequests}
      muted={muted}
      rev={rev}
      latest={latest}
      guardMs={guardMs}
      onOk={acknowledgeOrders}
      // Flera: den nyaste markeras (sidan byter till listan även när den redan visar borden eller köket).
      onOpenAll={() => openOrder(shownOrders[0].orderId)}
      onOpen={openOrder}
      onOpenRequest={(requestId) => {
        acknowledgeKind('catering')
        closeHelpChat()
        const target = `/catering/${locationId}/${requestId}`
        if (pathname === target) return
        requestLeave(() => navigate(target))
      }}
    />
  )
}

const FOCUSABLE = 'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'

/** "Hämtas 18:00" för en beställning till senare i dag, annars tomt. */
const pickupText = (order: Order) => (order.pickupAt ? `Hämtas ${clock(order.pickupAt)}` : '')

/** "#12, Åsa Öberg, 18:40, hämtas 20:00, 460 kr, allergi": samma ord som raden läses upp med. */
function slipLabel(order: Order): string {
  const allergy = order.lines.some((l) => l.allergy)
  return [`#${order.number ?? ''}`, order.customerName, clock(order.confirmedAt ?? order.createdAt), pickupText(order).toLowerCase(), isSupportNow() ? '' : kronor(order.totalAmount), allergy ? 'allergi' : '']
    .filter(Boolean)
    .join(', ')
}

/** "Åsa Öberg, Berg & Co, tor 12 dec 17:00, 40 gäster, Leverans": samma ord som raden läses upp med. */
function requestLabel(r: RequestSummary): string {
  const who = r.customerType === 'company' && r.companyName ? `${r.companyName}, ${r.customerName}` : r.customerName
  return [who, [formatDate(r.deliveryDate), r.deliveryTime].filter(Boolean).join(' '), r.guests ? `${r.guests} gäster` : '', fulfilmentLabel(r)]
    .filter(Boolean)
    .join(', ')
}

const fulfilmentLabel = (r: RequestSummary) => (r.fulfilment === 'pickup' ? 'Avhämtning' : 'Leverans')

type Entry = { kind: 'order'; id: string; at: string; order: Order } | { kind: 'request'; id: string; at: string; request: RequestSummary }

/** Båda slagen i en lista, det som kom senast överst (annars ligger en gammal beställning över en ny förfrågan). */
function entries(orders: readonly Order[], requests: readonly RequestSummary[]): Entry[] {
  const all: Entry[] = [
    ...orders.map((order): Entry => ({ kind: 'order', id: order.orderId, at: order.confirmedAt ?? order.createdAt ?? '', order })),
    ...requests.map((request): Entry => ({ kind: 'request', id: requestAlertId(request), at: requestAlertAt(request), request })),
  ]
  // Stabil: inom ett slag gäller redan ordningen från kön.
  return all
    .map((e, i) => ({ e, i }))
    .sort((a, b) => (a.e.at === b.e.at ? a.i - b.i : a.e.at < b.e.at ? 1 : -1))
    .map((x) => x.e)
}

export function OrderAlertDialog({
  orders,
  requests = [],
  muted,
  rev,
  latest,
  onOk,
  onOpen,
  onOpenAll,
  onOpenRequest,
  guardMs = OK_GUARD_MS,
}: {
  orders: readonly Order[]
  requests?: readonly RequestSummary[]
  muted: boolean
  rev: number
  latest: readonly string[]
  onOk: () => void
  onOpen: (orderId: string) => void
  onOpenAll?: () => void
  onOpenRequest?: (requestId: string) => void
  guardMs?: number
}) {
  const boxRef = useRef<HTMLDivElement>(null)
  const okRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLOListElement>(null)
  const [firstRev] = useState(rev)
  // Där fokus var innan rutan kom, läst medan den ritas: ovanpå en <dialog>
  // flyttar showModal fokus in i rutan innan effekterna körs.
  const [opener] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null))
  /** När rutan öppnades eller fick en ny rad (vakten mot ett tryck som var på väg någon annanstans). */
  const armedAt = useRef(0)
  const onOkRef = useRef(onOk)
  useEffect(() => {
    onOkRef.current = onOk
  })
  // En tangent (Enter, mellanslag, Escape) får längre vakt: den som skrev i ett fält skriver vidare en stund.
  const keyGuardMs = guardMs * 2.5
  const guarded = (e: { detail: number }) => performance.now() - armedAt.current < (e.detail === 0 ? keyGuardMs : guardMs)

  useEffect(() => {
    armedAt.current = performance.now()
    okRef.current?.focus({ preventScroll: true })
    const box = boxRef.current
    // Sidan bakom går inte att nå medan rutan är öppen (rutan ligger i <body>, sidan i #root).
    const root = document.getElementById('root')
    const wasInert = root?.inert ?? false
    if (root && box && !root.contains(box)) root.inert = true
    // Tar något bakom fokus (en dialog som fokuserar sig själv igen) går det tillbaka till OK.
    const onFocusIn = (e: FocusEvent) => {
      if (box && e.target instanceof Node && !box.contains(e.target)) okRef.current?.focus({ preventScroll: true })
    }
    document.addEventListener('focusin', onFocusIn)
    const onEscape = () => {
      if (performance.now() - armedAt.current < keyGuardMs) return
      onOkRef.current()
    }
    const shared = setAlertEscape(onEscape)
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopImmediatePropagation()
      e.preventDefault()
      onEscape()
    }
    if (!shared) window.addEventListener('keydown', onKey, true)
    return () => {
      setAlertEscape(null)
      if (!shared) window.removeEventListener('keydown', onKey, true)
      document.removeEventListener('focusin', onFocusIn)
      if (root) root.inert = wasInert
      if (opener?.isConnected) opener.focus({ preventScroll: true })
    }
  }, [keyGuardMs, opener])

  // En ny rad: överst i listan, som syns (listan rullar upp till den).
  useLayoutEffect(() => {
    if (rev === firstRev) return
    armedAt.current = performance.now()
    const list = listRef.current
    if (list && list.scrollTop > 0) {
      if (typeof list.scrollTo === 'function') list.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' })
      else list.scrollTop = 0
    }
  }, [rev, firstRev])

  // Ljudknappen försvinner när ljudet går: fokus stannar i rutan, på OK.
  useLayoutEffect(() => {
    const box = boxRef.current
    if (!muted && box && !box.contains(document.activeElement)) okRef.current?.focus({ preventScroll: true })
  }, [muted])

  const list = entries(orders, requests)
  const count = list.length

  // En rad gick bort (besvarad på annat håll): raderna under flyttar upp, så
  // ett tryck som var på väg räknas inte, och fokus på raden går till OK.
  const prevCount = useRef(count)
  useLayoutEffect(() => {
    const dropped = count < prevCount.current
    prevCount.current = count
    if (!dropped) return
    armedAt.current = performance.now()
    const box = boxRef.current
    if (box && !box.contains(document.activeElement)) okRef.current?.focus({ preventScroll: true })
  }, [count])
  const onlyRequests = orders.length === 0
  const onlyChanges = onlyRequests && requests.every(isChangeRequest)
  const onlySigned = onlyRequests && requests.every(isCustomerSigned)
  const mixed = orders.length > 0 && requests.length > 0
  const appended = rev !== firstRev
  const fresh = new Set(appended ? latest : [])
  const entryLabel = (e: Entry) => (e.kind === 'order' ? slipLabel(e.order) : requestLabel(e.request))
  const announce = appended
    ? list
        .filter((e) => fresh.has(e.id))
        .map((e) => `${e.kind === 'order' ? 'Ny beställning' : isChangeRequest(e.request) ? 'Ändring önskas'
          : isCustomerSigned(e.request) ? 'Kunden har signerat' : 'Ny cateringförfrågan'} ${entryLabel(e)}`)
        .join('. ')
    : ''
  const title = mixed
    ? 'Nya ärenden'
    : onlyChanges
      ? count === 1 ? 'Ändring önskas' : 'Ändringar önskas'
      : onlySigned
        ? 'Kunden har signerat'
      : onlyRequests
        ? count === 1 ? 'Ny cateringförfrågan' : 'Nya cateringförfrågningar'
      : count === 1 ? 'Ny beställning' : 'Nya beställningar'
  const listLabel = mixed
    ? 'Beställningar och cateringförfrågningar, nyaste först'
    : onlyRequests ? 'Cateringförfrågningar, nyaste först' : 'Beställningar, nyaste först'

  const trapTab = (e: ReactKeyboardEvent) => {
    if (e.key !== 'Tab' || !boxRef.current) return
    const items = [...boxRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)]
    if (!items.length) return
    const first = items[0]
    const last = items[items.length - 1]
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }

  const ok = (e: ReactMouseEvent) => {
    if (guarded(e)) {
      e.preventDefault()
      return
    }
    onOk()
  }

  // Ett enda steg vidare: beställningen, förfrågan eller offerten. Blandat har bara lapparna.
  const primary = mixed
    ? null
    : count > 1
      ? onlyRequests ? null : { label: 'Visa beställningarna', run: () => onOpenAll?.() }
      : list[0].kind === 'order'
        ? { label: 'Visa beställningen', run: () => onOpen(list[0].id) }
        : {
            label: isChangeRequest(list[0].request) || isCustomerSigned(list[0].request) ? 'Visa offerten' : 'Visa förfrågan',
            run: () => onOpenRequest?.((list[0] as Extract<Entry, { kind: 'request' }>).request.requestId),
          }

  return (
    <ModalOverlay className="order-alert-overlay">
      <div
        ref={boxRef}
        className="modal order-alert"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="order-alert-title"
        aria-describedby="order-alert-desc"
        onKeyDown={trapTab}
      >
        <header className="order-alert-head">
          <span key={rev} className="order-alert-badge" aria-hidden="true">
            <Icon name={onlyRequests ? 'tray' : 'bag'} size={22} />
          </span>
          <h2 id="order-alert-title" className="order-alert-title">
            {title}{' '}
            {count > 1 && (
              <span className="order-alert-count">
                <Num>{count}</Num>
              </span>
            )}
          </h2>
        </header>
        <p id="order-alert-desc" className="sr-only">
          {count === 1 ? entryLabel(list[0]) : `Senaste ${entryLabel(list[0])}`}
        </p>
        {muted && (
          <button
            type="button"
            className="order-alert-sound"
            onClick={() => {
              // Trycket väcker ljudet; larmet som inte hördes spelas då (store.ts).
              unlockOrderAudio()
              okRef.current?.focus({ preventScroll: true })
            }}
          >
            <Icon name="sound" size={20} />
            Tryck för att slå på ljudet
          </button>
        )}
        <ol ref={listRef} className="order-alert-list" aria-label={listLabel}>
          {list.map((e) => (
            <li key={`${e.kind}:${e.id}`} className={fresh.has(e.id) ? 'order-alert-item is-new' : 'order-alert-item'}>
              <div className="order-alert-cell">
                {e.kind === 'order' ? (
                  <OrderSlip order={e.order} onOpen={onOpen} guarded={guarded} />
                ) : (
                  <RequestSlip request={e.request} onOpen={(id) => onOpenRequest?.(id)} guarded={guarded} />
                )}
              </div>
            </li>
          ))}
        </ol>
        <p className="sr-only" aria-live="assertive">
          {announce}
        </p>
        <div className="modal-actions order-alert-actions">
          <button ref={okRef} type="button" className="btn outline square order-alert-ok" onClick={ok}>
            Stäng
          </button>
          {primary && (
            <button
              type="button"
              className="btn primary square order-alert-show"
              onClick={(e) => {
                if (guarded(e)) e.preventDefault()
                else primary.run()
              }}
            >
              {primary.label}
            </button>
          )}
        </div>
      </div>
    </ModalOverlay>
  )
}

/** En rad i rutan: en lapp med nummer, tid, total, gästen och vad som beställts. */
function OrderSlip({
  order,
  onOpen,
  guarded,
}: {
  order: Order
  onOpen: (orderId: string) => void
  guarded: (e: { detail: number }) => boolean
}) {
  const time = clock(order.confirmedAt ?? order.createdAt)
  const allergy = order.lines.some((l) => l.allergy)
  // Booqy-support ser inga belopp.
  const support = useSupport() !== null
  const total = support ? '' : kronor(order.totalAmount)
  return (
    <button
      type="button"
      className="order-alert-slip"
      aria-label={`Öppna ${slipLabel(order)}`}
      onClick={(e) => {
        if (guarded(e)) {
          e.preventDefault()
          return
        }
        onOpen(order.orderId)
      }}
    >
      <span className="order-alert-top">
        <span className="order-alert-number">#{order.number ?? '-'}</span>
        {time && <span className="order-alert-time">{time}</span>}
        {!support && (
          <span className="order-alert-total">
            <Num>{total}</Num>
          </span>
        )}
      </span>
      <span className="order-alert-who">
        {order.customerName && <span className="order-alert-name">{order.customerName}</span>}
        {order.pickupAt && <span className="order-alert-pickup">{pickupText(order)}</span>}
        {allergy && <span className="order-alert-allergy">Allergi</span>}
      </span>
      <span className="order-alert-what">{orderSummary(order)}</span>
      <Icon name="chevron-right" size={20} className="order-alert-go" />
    </button>
  )
}

/** En cateringförfrågan (eller kundens ändringsönskan på offerten) i rutan: kund, när och var, antal gäster. */
function RequestSlip({
  request,
  onOpen,
  guarded,
}: {
  request: RequestSummary
  onOpen: (requestId: string) => void
  guarded: (e: { detail: number }) => boolean
}) {
  const change = isChangeRequest(request)
  const signedByCustomer = isCustomerSigned(request)
  const time = clock(requestAlertAt(request))
  const who = request.customerType === 'company' && request.companyName ? request.companyName : request.customerName
  return (
    <button
      type="button"
      className="order-alert-slip"
      aria-label={`${change ? 'Öppna ändringsönskan' : signedByCustomer ? 'Signera offerten' : 'Öppna cateringförfrågan'} ${requestLabel(request)}`}
      onClick={(e) => {
        if (guarded(e)) {
          e.preventDefault()
          return
        }
        onOpen(request.requestId)
      }}
    >
      <span className="order-alert-top">
        <span className="order-alert-number order-alert-kind">{change ? 'Ändring' : signedByCustomer ? 'Signerad' : 'Catering'}</span>
        {time && <span className="order-alert-time">{time}</span>}
        {request.guests ? (
          <span className="order-alert-total order-alert-guests">
            <Num>{`${request.guests} gäster`}</Num>
          </span>
        ) : null}
      </span>
      <span className="order-alert-who">
        <span className="order-alert-name">{who}</span>
      </span>
      <span className="order-alert-what">
        {signedByCustomer ? 'Signera offerten · ' : ''}
        {[formatDate(request.deliveryDate), request.deliveryTime].filter(Boolean).join(' ')}, {fulfilmentLabel(request)}
      </span>
      <Icon name="chevron-right" size={20} className="order-alert-go" />
    </button>
  )
}
