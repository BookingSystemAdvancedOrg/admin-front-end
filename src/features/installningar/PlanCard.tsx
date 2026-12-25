import { useEffect, useState } from 'react'
import { ApiError } from '../../shared/api'
import { FEATURE_KEYS, FEATURE_LABELS } from '../../shared/contracts'
import { InfoTooltip } from '../../shared/InfoTooltip'
import { TitleInfo } from '../../shared/TitleInfo'
import { ErrorNote } from '../../shared/ErrorNote'
import { errorText } from '../../shared/errors'
import { Loading } from '../../shared/Loading'
import { SmsNotice, SmsUsageLine } from '../../shared/smsUsage'
import type { Tenant } from '../../shared/tenant'
import { type BooqyBilling, createCardSession, getBooqyBilling } from './billingApi'
import './planCard.css'

const MONTHS = [
  'januari', 'februari', 'mars', 'april', 'maj', 'juni',
  'juli', 'augusti', 'september', 'oktober', 'november', 'december',
]

const PLAN_NAMES: Record<string, string> = { starter: 'Bas', plus: 'Plus', growth: 'Pro' }

/** "2027-02-14" -> "14 februari 2027" (datumet som det står, ingen tidszon). */
export function svDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  if (!y || !m || !d || m > 12) return iso
  return `${d} ${MONTHS[m - 1]} ${y}`
}

/** Planens namn: "Gratis till 14 februari 2027", "Gratis", "Bas", "Plus", "Pro" */
export function planLabel(tenant: Pick<Tenant, 'planId' | 'free'>): string {
  if (tenant.planId === 'free') {
    const until = tenant.free?.until
    return until ? `Gratis till ${svDate(until)}` : 'Gratis'
  }
  if (!tenant.planId) return 'Inget abonnemang'
  return PLAN_NAMES[tenant.planId] ?? tenant.planId.charAt(0).toUpperCase() + tenant.planId.slice(1)
}

/** 1237.5 -> "1 237,50 kr" */
export function svKr(amount: number): string {
  return `${amount.toLocaleString('sv-SE', { minimumFractionDigits: amount % 1 ? 2 : 0, maximumFractionDigits: 2 })} kr`
}

type PlanTenant = Pick<Tenant, 'planId' | 'free'> & Partial<Pick<Tenant, 'billing' | 'role' | 'smsUsage' | 'entitlements'>>

/**
 * Restaurangens abonnemang hos Booqy. Planen ändras av Booqy; ägaren ser
 * priset, vad som ingår, lägger till kortet som månadsavgiften dras från
 * (Stripe, Booqys eget konto) och ser fakturorna.
 */
export function PlanCard({ tenant }: { tenant: PlanTenant }) {
  const free = tenant.planId === 'free'
  const billing = tenant.billing ?? null
  const isOwner = tenant.role === 'owner_user'
  const price = !free && tenant.role !== 'staff_user' ? billing?.priceSek : undefined
  const features = FEATURE_KEYS.filter((k) => tenant.entitlements?.features[k])
  const cardDone = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('kort') === 'klart'
  return (
    <section className="admin-card table-card plan-card" aria-labelledby="plan-card-title">
      <div className="card-head">
        <h2 className="card-title" id="plan-card-title">Abonnemang</h2>
      </div>
      <div className="plan-card-head">
        <p className="plan-card-name">{planLabel(tenant)}</p>
        {price !== undefined && (
          <p className="plan-card-price">
            <strong>{svKr(price)}/mån</strong>
            <span>exkl. moms</span>
          </p>
        )}
      </div>
      <div className="plan-card-smsrow">
        {tenant.smsUsage ? <SmsUsageLine usage={tenant.smsUsage} /> : <p className="cell-muted">{free ? 'Gratis · SMS ingår' : 'SMS ingår'}</p>}
      </div>
      <SmsNotice usage={tenant.smsUsage} className="plan-card-sms" link={false} />
      {features.length > 0 && (
        <div className="plan-card-section">
          <h3 className="plan-card-label">Ingår</h3>
          <ul className="plan-card-features">
            {features.map((k) => <li key={k}>{FEATURE_LABELS[k].sv}</li>)}
          </ul>
        </div>
      )}
      {isOwner && billing?.customer && <PaymentSection billing={billing} free={free} cardDone={cardDone} />}
    </section>
  )
}

function PaymentSection({ billing, free, cardDone }: { billing: NonNullable<Tenant['billing']>; free: boolean; cardDone: boolean }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function addCard() {
    setBusy(true)
    setError(null)
    try {
      const { url } = await createCardSession()
      window.location.assign(url)
    } catch (err) {
      setBusy(false)
      setError(
        err instanceof ApiError && err.status === 409
          ? 'Booqy har inte startat ert avtal än. Kontakta Booqy så lägger vi upp det.'
          : errorText(err, 'Sidan för kortet gick inte att öppna.'),
      )
    }
  }

  const cardText = billing.hasCard
    ? `${(billing.cardBrand ?? 'Kort').toUpperCase()} som slutar på ${billing.cardLast4 ?? '****'}`
    : 'Inget kort sparat'
  return (
    <>
      <div className="plan-card-pay plan-card-section">
        {cardDone && !billing.hasCard && (
          <p className="plan-card-note" role="status">Kortet är sparat hos Stripe. Det syns här inom en minut.</p>
        )}
        <div className="plan-card-row">
          <div>
            <div className="title-info">
              <h3 className="plan-card-label">Betalning</h3>
              <InfoTooltip label="Betalning">
                Månadsavgiften faktureras i förskott den 1:a varje månad.
                {!free && !billing.hasCard && billing.preference === 'card' &&
                  ' Lägg till kort så dras månadsavgiften automatiskt. Utan kort skickas fakturan med 10 dagars betalningstid.'}
              </InfoTooltip>
            </div>
            <p className="plan-card-value">
              {billing.collection === 'card'
                ? `Dras automatiskt från kortet (${cardText})`
                : billing.preference === 'invoice'
                  ? `Faktura med e-post, ${billing.daysUntilDue ?? 30} dagars betalningstid`
                  : cardText}
            </p>
          </div>
          <button type="button" className={`btn square${billing.hasCard || free ? ' outline' : ' primary'}`} onClick={addCard} disabled={busy}>
            {busy ? 'Öppnar…' : billing.hasCard ? 'Byt kort' : 'Lägg till kort'}
          </button>
        </div>
        {busy && <Loading variant="inline" label="Öppnar Stripe" />}
        <ErrorNote text={error} onRetry={addCard} />
      </div>
      <Invoices />
    </>
  )
}

function Invoices() {
  const [data, setData] = useState<BooqyBilling | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    getBooqyBilling()
      .then((r) => { if (active) setData(r) })
      .catch((err) => { if (active) setError(errorText(err, 'Fakturorna kunde inte visas.')) })
    return () => { active = false }
  }, [attempt])

  return (
    <div className="plan-card-section">
      <TitleInfo title="Fakturor" level={3} className="plan-card-label" />
      {error ? (
        <ErrorNote text={error} onRetry={() => { setError(null); setAttempt((n) => n + 1) }} />
      ) : !data ? (
        <Loading variant="inline" label="Hämtar fakturor" />
      ) : (
        <>
          {data.invoices.length === 0 ? (
            <p className="cell-muted plan-card-none">Inga obetalda fakturor.</p>
          ) : (
            <ul className="plan-card-invoices" aria-label="Obetalda fakturor från Booqy">
              {data.invoices.map((inv, i) => (
                <li key={inv.number ?? i} className={inv.overdue ? 'is-overdue' : undefined}>
                  <span className="plan-card-inv-main">
                    <strong>{svKr(inv.amountDueSek)}</strong>
                    <span className="cell-muted">
                      {inv.number ? `Faktura ${inv.number}` : 'Faktura'}
                      {inv.dueDate ? ` · ${inv.overdue ? 'förföll' : 'förfaller'} ${svDate(inv.dueDate)}` : ''}
                    </span>
                  </span>
                  {inv.overdue && <span className="plan-card-badge">Försenad</span>}
                  {inv.url && (
                    <a className="btn outline square" href={inv.url} target="_blank" rel="noreferrer">Betala</a>
                  )}
                </li>
              ))}
            </ul>
          )}
          {data.paid && data.paid.length > 0 && (
            <ul className="plan-card-invoices" aria-label="Betalda fakturor från Booqy">
              {data.paid.slice(0, 12).map((inv, i) => (
                <li key={inv.number ?? i}>
                  <span className="plan-card-inv-main">
                    <strong>{inv.amountSek === undefined ? 'Betald' : svKr(inv.amountSek)}</strong>
                    <span className="cell-muted">
                      {inv.number ? `Faktura ${inv.number}` : 'Faktura'}
                      {inv.date ? ` · betald ${svDate(inv.date)}` : ''}
                    </span>
                  </span>
                  {inv.url && (
                    <a className="btn outline square" href={inv.url} target="_blank" rel="noreferrer">Kvitto</a>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  )
}
