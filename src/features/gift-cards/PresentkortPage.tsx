import { useLiveRefresh } from '../../shared/live'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Bar, Button, Card, Field, Input, Modal, toast } from '@booqy/brand'
import { AdminTopbar } from '../../shared/AdminTopbar'
import { RefundFailedNote } from '../../shared/RefundDialog'
import { errorText, focusErrorField } from '../../shared/errors'
import { useTenant } from '../../shared/tenant'
import { canOpen } from '../../shared/access'
import {
  ERRORS,
  KIND_LABEL,
  STATUS_LABEL,
  endOfStockholmDay,
  extendCard,
  getCard,
  getSettings,
  kr,
  listCards,
  newTxId,
  refundCard,
  resendCode,
  saveSettings,
  searchText,
  type CardDetail,
  type Card as GiftCard,
  type Listing,
  type Settings,
} from './api'
import { DateInput } from '../../shared/DateInput'
import { useConfirm } from '../../shared/ConfirmDialog'
import { ErrorNote } from '../../shared/ErrorNote'
import { Loading } from '../../shared/Loading'
import { PlanLocked } from '../../shared/PlanLocked'
import { SkelCard } from '../../shared/Skeleton'
import { SaveBar } from '../../shared/SaveBar'
import { useDirtyForm } from '../../shared/dirtyForm'
import { fetchAll } from '../../shared/fetchAll'
import { StatTile } from '../../shared/motion/StatTile'
import { Disclosure } from '../../shared/Disclosure'
import { DialogResult, type Outcome } from '../../shared/DialogResult'
import { formatDay } from '../../shared/dates'
import { shouldOpenRow } from '../meny/rowClick'
import './presentkort.css'

/**
 * Presentkort (planfunktionen "giftCards"): sålda kort, saldo, historik och
 * inställningar. Ägaren, och personal som ägaren gett området; återbetalning
 * och inställningar är bara ägarens.
 */
export default function PresentkortPage() {
  const { tenant } = useTenant()
  const enabled = Boolean(tenant?.entitlements?.features?.giftCards)
  const allowed = canOpen(tenant, 'presentkort')
  const owner = tenant?.role === 'owner_user'

  return (
    <>
      <AdminTopbar title="Presentkort" />
      <main className="admin-main">
        {!enabled ? <PlanLocked /> : !allowed ? (
          <section className="admin-card table-card">
            <p className="cell-muted">Du har inte behörighet till Presentkort. Be ägaren om behörighet.</p>
          </section>
        ) : <GiftCards owner={owner} />}
      </main>
    </>
  )
}

/** Fler än en sida: hela listan hämtas om mer sällan (varje sida läser allt på servern). */
const BIG_LIST = 50
const BIG_LIST_MS = 60_000

/** Alla kort (eller alla träffar), inte bara första sidan. Skulden står på första svaret. */
const allCards = async (term?: string) => {
  const { items, capped, first } = await fetchAll<Listing, GiftCard>((c) => listCards(undefined, c, term), (r) => r.cards)
  return { cards: items, capped, liabilityOre: first.liabilityOre }
}
type AllCards = Awaited<ReturnType<typeof allCards>>

function GiftCards({ owner }: { owner: boolean }) {
  const [listing, setListing] = useState<AllCards | null>(null)
  const [search, setSearch] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  // Stängs kortet går fokus tillbaka till raden det öppnades från.
  const opener = useRef<HTMLElement | null>(null)
  const openCard = (id: string) => { opener.current = document.getElementById(`gc-${id}`); setOpenId(id) }
  const closeCard = () => { setOpenId(null); window.setTimeout(() => opener.current?.focus(), 0) }

  const load = useCallback(async () => {
    try {
      setListing(await allCards())
      setLoadError(null)
    } catch (err) {
      setLoadError(errorText(err, 'Presentkorten kunde inte visas.', ERRORS))
    }
  }, [])

  useEffect(() => { void load() }, [load])
  // Sökningen görs av servern (alla kort, inte bara första sidan); senaste sökningen vinner.
  const term = searchText(search)
  const [found, setFound] = useState<(AllCards & { term: string }) | null>(null)
  const [searchError, setSearchError] = useState<string | null>(null)
  const latest = useRef('')
  const runSearch = useCallback(async (t: string) => {
    latest.current = t
    try {
      const res = await allCards(t)
      if (latest.current === t) { setFound({ term: t, ...res }); setSearchError(null) }
    } catch (err) {
      if (latest.current === t) setSearchError(errorText(err, 'Sökningen misslyckades.', ERRORS))
    }
  }, [])
  useEffect(() => {
    if (!term) { latest.current = ''; setFound(null); setSearchError(null); return }
    const id = window.setTimeout(() => { void runSearch(term) }, 250)
    return () => window.clearTimeout(id)
  }, [term, runSearch])
  // Levande: kort som säljs eller löses in på en annan plats syns av sig själva.
  useLiveRefresh(async () => {
    setListing(await allCards())
    if (latest.current) await runSearch(latest.current)
  }, { everyMs: (listing?.cards.length ?? 0) > BIG_LIST ? BIG_LIST_MS : undefined })

  // Säljs det inte står inställningarna först.
  const [selling, setSelling] = useState(true)

  const searching = term !== ''
  const searchDone = searching && found?.term === term
  const cards = searching ? (searchDone ? found.cards : []) : (listing?.cards ?? [])
  const failed = Boolean(loadError && !listing)
  const settings = owner ? <SettingsCard key="settings" onSelling={setSelling} /> : null
  const list = (
    <Card key="list" title="Sålda presentkort">
      <Field label="Sök">
        <Input value={search} placeholder="Kod, namn eller e-post" maxLength={80} inputMode="text" autoComplete="off" spellCheck={false}
          onChange={(e) => setSearch(e.target.value)} />
      </Field>
      {!listing ? (loadError ? <ErrorNote text={loadError} onRetry={() => { setLoadError(null); void load() }} /> : <Loading variant="inline" label="Hämtar presentkorten" />) : null}
      {searching && searchError ? <ErrorNote text={searchError} onRetry={() => void runSearch(term)} /> : null}
      {searching && !searchDone && !searchError ? <Loading variant="inline" label="Söker" /> : null}
      {searchDone && cards.length === 0 ? <p className="admin-empty">Inga presentkort matchar</p> : null}
      {!searching && listing && cards.length === 0 ? <p className="admin-empty">Inga presentkort än.</p> : null}
      {cards.length ? (
        <div className="table-scroll" tabIndex={0}>
          <table className="data-table keep-table presentkort-table">
            <thead><tr><th scope="col">Kort</th><th scope="col">Mottagare</th><th scope="col">Köpare</th><th scope="col">Saldo</th><th scope="col">Status</th><th scope="col">Gäller till</th></tr></thead>
            <tbody>
              {cards.map((c) => (
                <tr key={c.cardId} className="presentkort-row" onClick={(e) => { if (shouldOpenRow(e.target, e.currentTarget)) openCard(c.cardId) }}>
                  <td><button type="button" id={`gc-${c.cardId}`} className="card-link presentkort-open" onClick={() => openCard(c.cardId)}>****{c.last4}</button></td>
                  <td data-label="Mottagare" className="presentkort-who" data-buyer={c.recipientName ? undefined : c.buyerEmail}>{c.recipientName || <span className="presentkort-nobody">-</span>}</td>
                  <td data-label="Köpare" className="presentkort-buyer">{c.buyerEmail || '-'}</td>
                  <td data-label="Saldo" className="presentkort-balance-cell"><span className="presentkort-amount">{c.balanceSek.toLocaleString('sv-SE')}</span><span className="presentkort-initial"> av <span className="presentkort-amount">{c.initialSek.toLocaleString('sv-SE')}</span></span> <span className="presentkort-amount">kr</span></td>
                  <td data-label="Status" className="presentkort-state"><span className="status-badge">{STATUS_LABEL[c.status]}</span>{c.refundFailed ? <> <RefundFailedNote /></> : null}</td>
                  <td data-label="Gäller till" className="presentkort-date">{formatDay(c.expiresAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {(searching ? searchDone && found.capped : listing?.capped) ? (
        <p className="cell-muted">Visar de {cards.length.toLocaleString('sv-SE')} senaste korten. Sök på kod, namn eller e-post för att hitta äldre.</p>
      ) : null}
    </Card>
  )
  return (
    <>
      <div className="presentkort-tiles">
        <StatTile label="Presentkortsskuld" value={listing ? kr(listing.liabilityOre) : '-'} loading={!listing && !failed}
          failed={failed} pace="service" index={0} />
        <StatTile label="Aktiva kort" value={listing ? `${listing.cards.filter((c) => c.status === 'active').length}${listing.capped ? '+' : ''}` : '-'}
          loading={!listing && !failed} failed={failed} pace="service" index={1} />
      </div>
      {selling ? [list, settings] : [settings, list]}
      {openId ? <CardModal cardId={openId} owner={owner} onClose={closeCard} onChanged={() => void load()} /> : null}
    </>
  )
}

const REFUND_FAILED = 'Pengarna betalades inte tillbaka.'

function CardModal({ cardId, owner, onClose, onChanged }: { cardId: string; owner: boolean; onClose: () => void; onChanged: () => void }) {
  const [card, setCard] = useState<CardDetail | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [extendTo, setExtendTo] = useState('')
  const [reason, setReason] = useState('')
  const [action, setAction] = useState<'extend' | 'resend' | 'refund' | null>(null)
  const [result, setResult] = useState<Outcome | null>(null)
  const sending = useRef(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [confirmEl, ask] = useConfirm()

  const load = useCallback(async () => {
    try {
      const next = await getCard(cardId)
      setCard(next)
      setLoadError(null)
      return next
    } catch (err) {
      setLoadError(errorText(err, 'Presentkortet kunde inte visas.', ERRORS))
      return null
    }
  }, [cardId])

  useEffect(() => { void load() }, [load])
  useLiveRefresh(async () => setCard(await getCard(cardId)))

  /**
   * Svaret står kvar i dialogen. `again` = får försöka igen, prövat mot kortet
   * som det ser ut efter felet. Samma txId vid varje försök, så inget sker två gånger.
   */
  async function run(name: string, fn: () => Promise<unknown>, ok: string, failed: string, again: (fresh: CardDetail) => boolean = () => true) {
    if (sending.current) return
    sending.current = true
    setBusy(name)
    setResult(null)
    let error: string | null = null
    try {
      await fn()
      setAction(null)
      setReason('')
    } catch (err) {
      error = errorText(err, failed, ERRORS)
    }
    // Även efter ett fel: kortet kan redan vara makulerat fast pengarna inte gick iväg.
    const settle = async () => {
      const fresh = await load()
      if (!error) setResult({ ok })
      // Kortet gick inte att läsa om: nästa tryck läser det igen, det skickar ingenting.
      else if (!fresh) setResult({ error, retry: () => { void settle() } })
      else setResult({ error, retry: again(fresh) ? () => { void run(name, fn, ok, failed, again) } : undefined })
    }
    await settle()
    onChanged()
    sending.current = false
    setBusy(null)
  }

  const refundable = (c: CardDetail) => c.status === 'active' || Boolean(c.refundPending)
  const open = (next: typeof action) => { setAction(next); setResult(null) }

  function retryRefund(cardId: string) {
    const txId = newTxId()
    void run('retry', () => refundCard(cardId, 'Nytt försök att återbetala', txId), 'Återbetalningen är skickad till köparen.', REFUND_FAILED, refundable)
  }

  async function refund(c: CardDetail) {
    // Äldre server utan fältet: hela saldot går tillbaka.
    const amount = c.refundAmountOre ?? c.balanceOre
    const earlier = c.partialRefundOre ? `${kr(c.partialRefundOre)} av köpet har redan återbetalats. ` : ''
    const sure = await ask({
      title: amount > 0 ? `Återbetala ${kr(amount)}?` : 'Makulera kortet?',
      text: earlier + (amount > 0
        ? `${kr(amount)} återbetalas till köparen och kortet slutar gälla. Det går inte att ångra.`
        : 'Inget mer betalas tillbaka. Kortet slutar gälla och det går inte att ångra.'),
      confirmLabel: amount > 0 ? 'Återbetala' : 'Makulera',
      cancelLabel: 'Behåll kortet',
      danger: true,
    })
    if (!sure) return
    const txId = newTxId()
    const why = reason.trim()
    await run('refund', () => refundCard(c.cardId, why, txId),
      amount > 0 ? 'Pengarna är återbetalda till köparen.' : 'Kortet är makulerat.', REFUND_FAILED, refundable)
  }

  function extend(c: CardDetail) {
    const txId = newTxId()
    const until = endOfStockholmDay(extendTo)
    const why = reason.trim()
    void run('extend', () => extendCard(c.cardId, until, why, txId), 'Giltigheten är förlängd.', 'Giltigheten förlängdes inte.')
  }

  function resend(c: CardDetail) {
    void run('resend', () => resendCode(c.cardId, c.recipientEmail ? 'recipient' : 'buyer'), 'En ny kod är skickad. Den gamla koden fungerar inte längre.', 'Den nya koden skickades inte.')
  }

  return (
    <Modal open title={card ? `Presentkort ****${card.last4}` : 'Presentkort'} onClose={onClose} size="wide">
      {confirmEl}
      {!card ? (loadError ? <ErrorNote text={loadError} onRetry={() => { setLoadError(null); void load() }} /> : <Loading variant="inline" label="Hämtar kortet" />) : (
        <>
          <p className="presentkort-balance"><strong>{kr(card.balanceOre)}</strong> <span>kvar av {card.initialSek.toLocaleString('sv-SE')} kr</span></p>
          <dl className="presentkort-facts">
            <dt>Status</dt><dd>{STATUS_LABEL[card.status]}{card.refundFailed ? <> <RefundFailedNote /></> : null}</dd>
            <dt>Gäller till</dt><dd>{formatDay(card.expiresAt)}</dd>
            {card.recipientName ? <><dt>Till</dt><dd>{card.recipientName}</dd></> : null}
          </dl>
          <h3 className="presentkort-sub">Historik</h3>
          <ul className="presentkort-history">
            {card.transactions.map((t) => (
              <li key={t.txId}>
                <span>{formatDay(t.at)} {KIND_LABEL[t.kind] ?? t.kind}</span>
                <span>{t.amountOre ? kr(t.amountOre) : ''}</span>
              </li>
            ))}
          </ul>
          <DialogResult result={result} />
          {owner && card.status === 'void' && card.refundPending ? (
            <div className="presentkort-confirm">
              <p role="status">Kortet är makulerat, men pengarna har inte nått köparen.</p>
              <Bar variant="action" label="Återbetalningen">
                <Button variant="primary" busy={busy === 'retry'} onClick={() => retryRefund(card.cardId)}>
                  Försök återbetala igen
                </Button>
              </Bar>
            </div>
          ) : null}
          {card.status === 'active' && !action ? (
            <Bar variant="action" label="Presentkortet" className="presentkort-actions">
              <Button variant="secondary" onClick={() => open('extend')}>Förläng</Button>
              <Button variant="secondary" onClick={() => open('resend')}>Skicka ny kod</Button>
              {owner && <button type="button" className="presentkort-refund" onClick={() => open('refund')}>Återbetala</button>}
            </Bar>
          ) : null}
          {card.status === 'active' && (action === 'extend' || action === 'refund') ? (
            <div className="form-grid">
              {action === 'extend' ? (
                <Field label="Förläng till" required><DateInput inputClassName="bq-input" value={extendTo} onChange={(e) => setExtendTo(e.target.value)} /></Field>
              ) : null}
              <Field label="Anledning" hint="Sparas i historiken." required><Input value={reason} maxLength={200} disabled={action === 'refund' && Boolean(result?.error)} onChange={(e) => setReason(e.target.value)} /></Field>
              <Bar variant="action" label={action === 'extend' ? 'Förläng' : 'Återbetalningen'} className="presentkort-actions">
                <Button variant="ghost" onClick={() => open(null)}>Avbryt</Button>
                {action === 'extend' ? (
                  <Button variant="primary" disabled={!extendTo || !reason.trim()} busy={busy === 'extend'} onClick={() => extend(card)}>Förläng</Button>
                ) : result?.error ? null : (
                  // Efter ett fel ligger nästa försök i felrutan: aldrig två knappar som skickar pengar.
                  <Button variant="danger" disabled={!reason.trim()} busy={busy === 'refund'} onClick={() => { void refund(card) }}>Återbetala</Button>
                )}
              </Bar>
            </div>
          ) : null}
          {card.status === 'active' && action === 'resend' ? (
            <div className="presentkort-confirm" role="alertdialog" aria-labelledby="presentkort-confirm-text">
              <p id="presentkort-confirm-text">
                En ny kod mejlas till {card.recipientEmail ? 'mottagaren' : 'köparen'}. Den gamla koden
                (****{card.last4}) slutar fungera direkt, även om den redan är utskriven eller vidareskickad.
              </p>
              <Bar variant="action" label="Skicka ny kod">
                <Button variant="ghost" onClick={() => open(null)}>Behåll koden</Button>
                <Button variant="danger" busy={busy === 'resend'} busyLabel="Skickar…" onClick={() => resend(card)}>
                  Ja, skicka ny kod
                </Button>
              </Bar>
            </div>
          ) : null}
        </>
      )}
    </Modal>
  )
}

/** Inställningarnas fält: API:ts namn till inputens id (fel går tillbaka hit). */
const GC_FIELDS = { amountsSek: 'gc-amounts', customMinSek: 'gc-min', customMaxSek: 'gc-max', validityMonths: 'gc-validity' }

function SettingsCard({ onSelling }: { onSelling: (on: boolean) => void }) {
  const [draft, setDraft] = useState<Settings | null>(null)
  const [amounts, setAmounts] = useState('')
  const [saved, setSaved] = useState<Settings | null>(null)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  const load = useCallback(() => {
    setLoadError(null)
    // Platsen på sidan bestäms när den öppnas: kortet flyttar sig inte när man sparar.
    getSettings().then((s) => { setDraft(s); setSaved(s); setAmounts(s.amountsSek.join(', ')); onSelling(s.enabled) })
      .catch((err) => setLoadError(errorText(err, 'Inställningarna för presentkort kunde inte visas.', ERRORS)))
  }, [onSelling])

  useEffect(() => { load() }, [load])
  // Spara följer ändringarna (beloppen jämförs som tal: "250,500" = "250, 500").
  const dirty = useDirtyForm(
    draft && { ...draft, amountsSek: amounts.split(/[,\s]+/).filter(Boolean).map(Number) },
    saved,
  )

  if (!draft) {
    return loadError
      ? <Card title="Inställningar"><ErrorNote text={loadError} onRetry={load} /></Card>
      : <SkelCard rows={3} cols={2} aside={false} />
  }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!draft) return
    setSaving(true)
    setFailed(false)
    setNotice(null)
    try {
      const list = amounts.split(/[,\s]+/).filter(Boolean).map(Number)
      const next = await saveSettings({ ...draft, amountsSek: list })
      setDraft(next)
      setSaved(next)
      setAmounts(next.amountsSek.join(', '))
      setNotice('Sparat')
    } catch (err) {
      setFailed(true)
      toast(errorText(err, 'Inställningarna för presentkort sparades inte.', ERRORS), { tone: 'danger' })
      focusErrorField(err, GC_FIELDS, { invalid_validity: GC_FIELDS.validityMonths, invalid_amount: GC_FIELDS.amountsSek })
    } finally {
      setSaving(false)
    }
  }

  const summary = saved?.enabled
    ? `Säljs på hemsidan · ${saved.amountsSek.map((n) => n.toLocaleString('sv-SE')).join(', ')} kr`
    : 'Säljs inte på hemsidan'
  return (
    <Disclosure title="Inställningar" className="admin-card presentkort-settings"
      meta={<><span>{summary}</span> <span className="presentkort-change">{saved?.enabled ? 'Ändra' : 'Börja sälja'}</span></>}>
      <form className="form-grid" onSubmit={save} aria-label="Presentkortsinställningar">
        <label className="presentkort-check">
          <input type="checkbox" checked={draft.enabled} onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} />
          Sälj presentkort på hemsidan
        </label>
        <Field label="Färdiga belopp (kr)" hint="Till exempel 250, 500, 1000" required>
          <Input id={GC_FIELDS.amountsSek} value={amounts} onChange={(e) => setAmounts(e.target.value)} />
        </Field>
        <Field label="Eget belopp, lägst (kr)" required>
          <Input id={GC_FIELDS.customMinSek} type="number" min={100} max={5000} value={String(draft.customMinSek)} onChange={(e) => setDraft({ ...draft, customMinSek: Number(e.target.value) })} />
        </Field>
        <Field label="Eget belopp, högst (kr)" required>
          <Input id={GC_FIELDS.customMaxSek} type="number" min={100} max={5000} value={String(draft.customMaxSek)} onChange={(e) => setDraft({ ...draft, customMaxSek: Number(e.target.value) })} />
        </Field>
        <Field label="Giltighet (månader)" hint="Minst 12" required>
          <Input id={GC_FIELDS.validityMonths} type="number" min={12} max={60} value={String(draft.validityMonths)} onChange={(e) => setDraft({ ...draft, validityMonths: Number(e.target.value) })} />
        </Field>
        <SaveBar dirty={dirty} busy={saving} notice={notice} failed={failed}
          onDiscard={() => { if (saved) { setDraft(saved); setAmounts(saved.amountsSek.join(', ')) } setFailed(false) }} />
      </form>
    </Disclosure>
  )
}
