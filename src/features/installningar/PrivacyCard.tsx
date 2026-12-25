import { useEffect, useRef, useState } from 'react'
import { useEscape } from '../../shared/useEscape'
import type { FormEvent } from 'react'
import { errorText as sharedErrorText } from '../../shared/errors'
import { useConfirm } from '../../shared/ConfirmDialog'
import { PhoneInput } from '../../shared/PhoneInput'
import {
  NOTICE_MAX,
  downloadJson,
  eraseGuest,
  eraseSummary,
  exportGuest,
  getPrivacyNotice,
  lookupConsent,
  resetPrivacyNotice,
  savePrivacyNotice,
  withdrawConsent,
} from './privacyApi'
import type {
  ChannelConsent,
  ConsentChannel,
  ConsentLookup,
  ConsentRecord,
  EraseResult,
  KeptItem,
  PrivacyNotice,
} from './privacyApi'
import './privacy.css'
import ModalOverlay from '../../shared/ModalOverlay'
import { ErrorNote } from '../../shared/ErrorNote'
import { InfoTooltip } from '../../shared/InfoTooltip'
import { SkelLines, SkelPage } from '../../shared/Skeleton'
import { SaveBar } from '../../shared/SaveBar'

/**
 * Integritet: restaurangen är personuppgiftsansvarig för sina gäster.
 *
 * 1. Integritetspolicyn gästerna ser på sajten. Startar från en mall med
 *    restaurangens namn, org.nr, adress, kontakt och lagringstider; ägaren
 *    kan skriva om den. Vanlig text: "## " rubrik, "- " punkt.
 * 2. Samtycken till erbjudanden: slå upp en gäst (e-post och/eller
 *    telefon), se historiken och återkalla samtycket åt gästen. Påverkar
 *    bara erbjudanden, aldrig bekräftelser eller kvitton. Inget skrivs över:
 *    en återkallelse är en ny rad i loggen.
 * 3. Gästens uppgifter: exportera allt som finns sparat (JSON) eller radera
 *    det när gästen ber om det. Kvitton finns kvar utan kontaktuppgifter och
 *    påskrivna avtal låsta med undertecknarens uppgifter (bokföringslagen);
 *    pågående bokningar och beställningar behålls tills de är avbokade.
 */

const CHANNEL_LABEL: Record<ConsentChannel, string> = { email: 'E-post', sms: 'SMS' }
const STATE_LABEL: Record<ChannelConsent['state'], string> = {
  granted: 'Samtycke gäller',
  withdrawn: 'Återkallat',
  none: 'Inget samtycke',
}
const SOURCE_LABEL: Record<string, string> = {
  booking: 'bokning',
  order: 'beställning',
  catering: 'cateringförfrågan',
  welcome_offer: 'välkomsterbjudande',
  withdraw_page: 'gästens egen länk',
  unsubscribe_link: 'avregistreringslänk i mejl',
  admin: 'restaurangen',
  complaint: 'markerat som skräppost',
  legacy: 'före samtyckesloggen',
  erasure: 'radering på gästens begäran',
}

const KEPT_KIND: Record<KeptItem['kind'], string> = {
  booking: 'Bokning', order: 'Beställning', catering: 'Catering', ticketOrder: 'Biljettköp', ticket: 'Biljett', giftCard: 'Presentkort',
}
// Det som behålls vid radering pågår oftast (se guest-privacy); annars står det vad som behövs.
const KEPT_REASON: Record<NonNullable<KeptItem['reason']>, string> = {
  fee_open: 'avgiften är inte avslutad, radera igen när den är det',
  stripe_unavailable: 'kortet kunde inte raderas hos Stripe, radera igen om en stund',
  stripe_refused: 'Stripe raderade inte kortet, radera igen och kontakta Booqy om det inte går',
}
const KEPT_STATUS: Record<string, string> = {
  reserved: 'bokad',
  pending: 'väntar på kortgaranti',
  pending_payment: 'väntar på betalning',
  confirmed: 'bekräftad',
  preparing: 'tillagas',
  ready: 'klar att hämta',
  requested: 'ny förfrågan',
  offer_sent: 'offert skickad',
  change_requested: 'ändring begärd',
  signed: 'påskriven',
  paid: 'betald',
  partly_refunded: 'delvis återbetald',
  refunded: 'återbetald',
  valid: 'giltig',
  checked_in: 'insläppt',
}

function keptText(k: KeptItem): string {
  if (k.kind === 'giftCard') return 'saldo kvar, återbetala det eller radera igen när det är förbrukat'
  if (k.kind === 'ticketOrder' && k.status === 'pending') return KEPT_STATUS.pending_payment
  return (k.reason && KEPT_REASON[k.reason]) ?? (k.status && KEPT_STATUS[k.status]) ?? k.status ?? 'okänd status'
}

function when(iso: string | null): string {
  if (!iso) return ''
  return new Date(iso).toLocaleString('sv-SE', { dateStyle: 'medium', timeStyle: 'short' })
}

const FIELD_LABELS = { email: 'e-posten', phone: 'telefonnumret', body: 'texten' }
const errorText = (err: unknown, action: string) => sharedErrorText(err, action, {}, FIELD_LABELS)

function recordLabel(r: ConsentRecord): string {
  const source = SOURCE_LABEL[r.source] ?? r.source
  if (r.action === 'grant') return `Samtycke lämnat (${source})`
  if (r.action === 'withdraw') return `Återkallat (${source})`
  return 'Bara spärr kvar (uppgifterna raderade)'
}

/** Samtyckeshistoriken för en kanal, nyast först. */
export function ConsentHistory({ history }: { history: ConsentRecord[] }) {
  return (
    <ol className="consent-history">
      {history.map((r, i) => (
        <li key={`${r.at}-${i}`}>
          <span className="consent-when">{when(r.at)}</span>
          <span>{recordLabel(r)}</span>
          {r.text && (
            <details>
              <summary>Ordalydelse ({r.textVersion})</summary>
              <p>{r.text}</p>
            </details>
          )}
        </li>
      ))}
    </ol>
  )
}

export function KeptList({ items }: { items: KeptItem[] }) {
  if (!items.length) return null
  return (
    <ul className="privacy-kept">
      {items.map((k) => (
        <li key={`${k.kind}-${k.id}`}>
          {KEPT_KIND[k.kind] ?? 'Post'} {k.date ?? ''} <span className="cell-muted">({keptText(k)})</span>
        </li>
      ))}
    </ul>
  )
}

/** Bekräftelse innan en gästs uppgifter raderas. */
export function EraseGuestDialog({ who, busy, onCancel, onConfirm }: {
  who: string
  busy: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  useEscape(onCancel, !busy)
  return (
    <ModalOverlay onPointerDown={(e) => e.target === e.currentTarget && !busy && onCancel()}>
      <div className="modal modal--confirm" role="dialog" aria-modal="true" aria-label="Radera gästens uppgifter">
        <h2>Radera uppgifterna om {who}?</h2>
        <p className="modal-text">
          Gästen tas bort från mottagarlistan och samtycket till erbjudanden återkallas. Namn, e-post, telefon och
          meddelanden tas bort från bokningar, beställningar och cateringförfrågningar. Kvitton finns kvar utan
          kontaktuppgifter. Påskrivna avtal sparas låsta med undertecknarens uppgifter (namn och, med BankID,
          personnummer) tills bokföringstiden är slut (bokföringslagen). Kommande bokningar och pågående beställningar behålls
          tills de är avbokade. Det går inte att ångra.
        </p>
        <div className="modal-actions">
          <button type="button" className="btn outline square" autoFocus disabled={busy} onClick={onCancel}>Avbryt</button>
          <button type="button" className="btn danger-outline square" disabled={busy} onClick={onConfirm}>
            {busy ? 'Raderar…' : 'Radera'}
          </button>
        </div>
      </div>
    </ModalOverlay>
  )
}

function NoticeEditor() {
  const [saved, setSaved] = useState<PrivacyNotice | null>(null)
  const [template, setTemplate] = useState('')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [confirmEl, ask] = useConfirm()
  const [attempt, setAttempt] = useState(0)
  // Det som misslyckades, så att Försök igen gör om just det (utan ny fråga).
  const [retry, setRetry] = useState<(() => void) | null>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const [failed, setFailed] = useState(false)

  function fail(text: string, again: () => void) {
    setError(text)
    setRetry(() => again)
  }

  useEffect(() => {
    let live = true
    getPrivacyNotice()
      .then((r) => {
        if (!live) return
        setSaved(r.notice)
        setTemplate(r.template)
        setText(r.notice.body)
      })
      .catch((err) => {
        if (live) fail(errorText(err, 'Integritetspolicyn kunde inte visas.'), () => {
          setError(null)
          setAttempt((n) => n + 1)
        })
      })
    return () => {
      live = false
    }
  }, [attempt])

  async function save(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setNotice(null)
    setFailed(false)
    if (!text.trim()) {
      setError('Texten är tom. Skriv en text, eller återställ mallen.')
      setFailed(true)
      return
    }
    setBusy(true)
    try {
      const n = await savePrivacyNotice(text.trim())
      setSaved(n)
      setText(n.body)
      setNotice('Sparat. Gästerna ser den nya texten direkt.')
    } catch (err) {
      fail(errorText(err, 'Integritetspolicyn sparades inte.'), () => formRef.current?.requestSubmit())
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  async function reset() {
    if (!(await ask({ title: 'Ersätta texten med standardmallen?', text: 'Din egen text sparas inte.', confirmLabel: 'Återställ', danger: true }))) return
    await doReset()
  }

  async function doReset() {
    setError(null)
    setNotice(null)
    setFailed(false)
    setBusy(true)
    try {
      const n = await resetPrivacyNotice()
      setSaved(n)
      setText(n.body)
      setNotice('Standardmallen används igen.')
    } catch (err) {
      fail(errorText(err, 'Mallen kunde inte återställas.'), () => void doReset())
    } finally {
      setBusy(false)
    }
  }

  const dirty = saved !== null && text !== saved.body
  return (
    <section className="admin-card table-card" aria-labelledby="privacy-notice-title">
      <div className="title-info">
        <h2 className="card-title" id="privacy-notice-title">Integritetspolicy för gäster</h2>
        <InfoTooltip label="Integritetspolicy för gäster">
          Ni är personuppgiftsansvariga för era gästers uppgifter. Texten visas på sajtens sida
          Integritetspolicy och länkas från varje boknings-, beställnings- och cateringformulär. Tabellen
          över cookies och lagring läggs alltid till automatiskt.
        </InfoTooltip>
      </div>
      {saved && (
        <p className="privacy-status" role="status">
          {saved.custom ? `Egen text, version ${saved.version}, sparad ${when(saved.updatedAt)}` : 'Standardmallen (ingen egen text sparad)'}
        </p>
      )}
      {!saved ? (
        error ? (
          <ErrorNote text={error} onRetry={retry ?? undefined} />
        ) : (
          <SkelPage label="Hämtar texten">
            <SkelLines n={6} />
          </SkelPage>
        )
      ) : (
        <form ref={formRef} onSubmit={save} className="privacy-form">
          <div className="form-field">
            <label htmlFor="privacy-body">Text</label>
            <textarea
              id="privacy-body"
              className="privacy-textarea"
              rows={18}
              maxLength={NOTICE_MAX}
              value={text}
              disabled={busy}
              spellCheck
              aria-invalid={(failed && !text.trim()) || undefined}
              onChange={(e) => {
                setText(e.target.value)
                setNotice(null)
                setFailed(false)
              }}
            />
            <p className="cell-muted privacy-hint">
              Rader som börjar med <code>## </code> blir rubriker, <code>- </code> blir punkter. {text.length.toLocaleString('sv-SE')} av{' '}
              {NOTICE_MAX.toLocaleString('sv-SE')} tecken.
            </p>
          </div>
          {error && <ErrorNote text={error} onRetry={retry ?? undefined} />}
          {confirmEl}
          <span className="row-actions">
            <button
              type="button"
              className="btn outline square"
              disabled={busy || (!saved.custom && text === template)}
              onClick={reset}
            >
              Återställ mallen
            </button>
          </span>
          <SaveBar branch="integritet"
            dirty={dirty}
            busy={busy}
            label="Spara text"
            notice={notice}
            failed={failed}
            onDiscard={() => {
              setText(saved.body)
              setError(null)
              setFailed(false)
            }}
          />
        </form>
      )}
    </section>
  )
}

function ConsentTool() {
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [asked, setAsked] = useState<{ email?: string; phone?: string } | null>(null)
  const [result, setResult] = useState<ConsentLookup | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [confirmErase, setConfirmErase] = useState(false)
  const [erased, setErased] = useState<EraseResult | null>(null)
  const [confirmEl, ask] = useConfirm()
  const [retry, setRetry] = useState<(() => void) | null>(null)
  const formRef = useRef<HTMLFormElement>(null)

  function fail(text: string, again: () => void) {
    setError(text)
    setRetry(() => again)
  }

  async function search(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setNotice(null)
    const q = { email: email.trim() || undefined, phone: phone.trim() || undefined }
    if (!q.email && !q.phone) {
      setError('Fyll i gästens e-post, telefonnummer eller båda.')
      return
    }
    setBusy(true)
    setErased(null)
    try {
      setResult(await lookupConsent(q.email, q.phone))
      setAsked(q)
    } catch (err) {
      setResult(null)
      fail(errorText(err, 'Sökningen gick inte.'), () => formRef.current?.requestSubmit())
    } finally {
      setBusy(false)
    }
  }

  async function withdraw(channel: ConsentChannel) {
    if (!asked) return
    const label = CHANNEL_LABEL[channel].toLowerCase()
    if (!(await ask({ title: `Återkalla samtycket via ${label}?`, text: 'Gäller bara erbjudanden. Bekräftelser och kvitton påverkas inte.', confirmLabel: 'Återkalla' }))) return
    await doWithdraw(channel)
  }

  async function doWithdraw(channel: ConsentChannel) {
    if (!asked) return
    const label = CHANNEL_LABEL[channel].toLowerCase()
    setError(null)
    setNotice(null)
    setBusy(true)
    try {
      const r = await withdrawConsent([channel], asked.email, asked.phone)
      setResult(r)
      setNotice(r.withdrawn.length ? `Samtycket via ${label} är återkallat.` : 'Det fanns inget samtycke att återkalla.')
    } catch (err) {
      fail(errorText(err, 'Samtycket återkallades inte.'), () => void doWithdraw(channel))
    } finally {
      setBusy(false)
    }
  }

  async function doExport() {
    if (!asked) return
    setError(null)
    setNotice(null)
    setBusy(true)
    try {
      downloadJson(await exportGuest(asked.email, asked.phone), `gastdata-${new Date().toISOString().slice(0, 10)}.json`)
      setNotice('Filen är nedladdad. Skicka den till gästen på ett säkert sätt.')
    } catch (err) {
      fail(errorText(err, 'Filen med gästens uppgifter skapades inte.'), () => void doExport())
    } finally {
      setBusy(false)
    }
  }

  async function doErase() {
    if (!asked) return
    setError(null)
    setNotice(null)
    setBusy(true)
    try {
      const r = await eraseGuest(asked.email, asked.phone)
      setConfirmErase(false)
      setErased(r)
      setResult(await lookupConsent(asked.email, asked.phone))
    } catch (err) {
      setConfirmErase(false)
      fail(errorText(err, 'Gästens uppgifter raderades inte.'), () => setConfirmErase(true))
    } finally {
      setBusy(false)
    }
  }

  const channels = (Object.keys(CHANNEL_LABEL) as ConsentChannel[]).filter((c) => result?.[c])
  return (
    <section className="admin-card table-card" aria-labelledby="privacy-consent-title">
      <div className="title-info">
        <h2 className="card-title" id="privacy-consent-title">Gästens uppgifter och samtycken</h2>
        <InfoTooltip label="Gästens uppgifter och samtycken">
          Om en gäst ber er sluta skicka erbjudanden: sök på e-post eller telefonnummer och återkalla
          samtycket här. Det gäller bara erbjudanden. Bekräftelser, påminnelser och kvitton skickas som vanligt.
          Vill gästen veta vad ni har sparat, eller bli raderad, exporterar eller raderar ni det också här.
        </InfoTooltip>
      </div>
      <form ref={formRef} onSubmit={search} className="privacy-search">
        <div className="form-field">
          <label htmlFor="consent-email">E-post</label>
          <input
            id="consent-email"
            type="email"
            autoComplete="off"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div className="form-field">
          <label htmlFor="consent-phone">Telefon</label>
          <PhoneInput id="consent-phone" value={phone} onChange={setPhone} />
        </div>
        <button type="submit" className="btn outline square" disabled={busy}>
          {busy && !result ? 'Söker…' : 'Sök'}
        </button>
      </form>
      {error && (
        <ErrorNote text={error} onRetry={retry ?? undefined} />
      )}
      {notice && (
        <p className="save-notice" role="status">
          {notice}
        </p>
      )}
      {erased && (
        <div className="save-notice privacy-erased" role="status">
          <p>{eraseSummary(erased)}</p>
          <KeptList items={erased.kept} />
        </div>
      )}
      {result && asked && (
        <div className="privacy-guest-actions">
          <button type="button" className="btn outline square" disabled={busy} onClick={() => void doExport()}>
            Exportera (JSON)
          </button>
          <button type="button" className="btn danger-outline square" disabled={busy} onClick={() => setConfirmErase(true)}>
            Radera gästens uppgifter
          </button>
        </div>
      )}
      {confirmEl}
      {confirmErase && asked && (
        <EraseGuestDialog
          who={[asked.email, asked.phone].filter(Boolean).join(' / ')}
          busy={busy}
          onCancel={() => setConfirmErase(false)}
          onConfirm={() => void doErase()}
        />
      )}
      {result && (
        <div className="consent-results">
          {channels.map((c) => {
            const info = result[c]!
            return (
              <article key={c} className="consent-channel" aria-label={CHANNEL_LABEL[c]}>
                <header className="consent-channel-head">
                  <h3>{CHANNEL_LABEL[c]}</h3>
                  <span className={`consent-state is-${info.state}`}>{STATE_LABEL[info.state]}</span>
                  {info.state === 'granted' && (
                    <button type="button" className="btn outline square" disabled={busy} onClick={() => withdraw(c)}>
                      Återkalla samtycke
                    </button>
                  )}
                </header>
                {info.history.length === 0 ? (
                  <p className="cell-muted">Inga uppgifter om samtycke för {asked?.[c === 'email' ? 'email' : 'phone']}.</p>
                ) : (
                  <ConsentHistory history={info.history} />
                )}
              </article>
            )
          })}
        </div>
      )}
    </section>
  )
}

export function PrivacyCard() {
  return (
    <div className="privacy-stack">
      <NoticeEditor />
      <ConsentTool />
    </div>
  )
}
