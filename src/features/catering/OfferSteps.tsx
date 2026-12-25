import { Icon } from '../../shared/Icon'
import { TitleInfo } from '../../shared/TitleInfo'
import { ErrorNote } from '../../shared/ErrorNote'
import { InfoTooltip } from '../../shared/InfoTooltip'
import { RestaurantSigning } from './RestaurantSigning'
import { customerFirst, formatDate, kronor, offerStep } from './cateringApi'
import type { CateringRequest, OfferStep } from './cateringApi'

/** Den gamla ordningen (offerter som redan är ute): ni signerar först. */
const OFFER_STEPS = ['Granska offerten', 'Signera med BankID', 'Skicka till kunden'] as const
/** Kunden signerar först, sedan ni. */
const CUSTOMER_FIRST_STEPS = ['Skicka offerten', 'Kunden signerar', 'Ni signerar', 'Klart'] as const

/** Stegen med det aktuella markerat och de klara bockade. */
export function OfferStepList({ step, order = 'legacy' }: { step: OfferStep; order?: 'customer_first' | 'legacy' }) {
  const steps = order === 'customer_first' ? CUSTOMER_FIRST_STEPS : OFFER_STEPS
  return (
    <ol className={`offer-steps${order === 'customer_first' ? ' offer-steps--four' : ''}`} aria-label="Steg">
      {steps.map((label, i) => {
        const n = i + 1
        // Klart är klart när man står på det.
        const done = step > n || (step === 4 && n === 4)
        const current = step === n && !done
        return (
          <li key={label} className={done ? 'is-done' : current ? 'is-current' : undefined}
            aria-current={current ? 'step' : undefined}>
            <span className="offer-step-dot" aria-hidden="true">{done ? <Icon name="check" size={16} /> : n}</span>
            <span className="offer-step-label">
              {label}
              {done && <span className="sr-only"> (klart)</span>}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

/** Staff see who acts at a signing step. */
function OwnerSigns() {
  return (
    <p className="offer-steps-wait" role="status">
      <Icon name="lock" size={16} />
      <span>Ägaren signerar med BankID</span>
    </p>
  )
}

/** Det man signerar, som ett kvitto. */
function SignReceipt({ request }: { request: CateringRequest }) {
  return (
    <dl className="sign-receipt">
      <div><dt>Kund</dt><dd>{request.companyName ?? request.customerName}</dd></div>
      <div><dt>Datum</dt><dd>{formatDate(request.deliveryDate)} kl {request.deliveryTime}</dd></div>
      {request.guests != null && <div><dt>Gäster</dt><dd>{request.guests}</dd></div>}
      <div className="sign-receipt-total"><dt>Totalt inkl. moms</dt><dd>{kronor(request.offer!.totals.total)}</dd></div>
    </dl>
  )
}

/** The steps card's id: Nästa: signera brings it into view. */
export const OFFER_STEPS_ID = 'offertens-steg'

/**
 * Offertens ordning, så enkel att ett barn förstår den.
 * Kunden först: 1 skicka offerten, 2 kunden signerar, 3 ni signerar med
 * BankID, 4 klart. Ni kan bara signera när kunden har signerat (servern nekar
 * också, 409 awaiting_customer).
 * Den gamla ordningen (offerter som redan är ute): 1 granska, 2 signera med
 * BankID, 3 skicka till kunden. Skicka är låst tills ni har signerat
 * (409 restaurant_signature_required). Varje ny version börjar om.
 */
export function OfferSteps({ request, canAct, returned, onReturnChecked, onSigned, onSend, sending, sendError, landed = false, quiet = false, signNow = false, onSignStarted, onOpenPdf }: {
  request: CateringRequest
  /** Ägaren: signerar och skickar. Personal ser bara stegen. */
  canAct: boolean
  /** Tillbaka från signeringstjänstens sida (?signering=klar). */
  returned: boolean
  /** The return check is over: the page drops ?signering=klar. */
  onReturnChecked?: () => void
  onSigned: (r?: CateringRequest) => void
  onSend: () => void
  sending: boolean
  /** Senaste Skicka misslyckades: vad som hände och vem som gör något. */
  sendError?: string | null
  /** Just after Nästa: signera: the card is scrolled to and glows once. */
  landed?: boolean
  /** En ny version är på gång i redigeraren: knappen här är en kontur. */
  quiet?: boolean
  /** Just after Nästa: signera: start the BankID signing without a second press. */
  signNow?: boolean
  onSignStarted?: () => void
  onOpenPdf?: () => void
}) {
  const step = offerStep(request)
  const version = request.currentOfferVersion
  if (customerFirst(request)) {
    return (
      <section id={OFFER_STEPS_ID} className={`admin-card table-card offer-steps-card${landed ? ' is-landed' : ''}`}
        aria-label="Offertens steg" tabIndex={-1}>
        <div className="card-head">
          <TitleInfo
            title={step === 3 ? 'Kunden har signerat' : `Offert v${version}`}
            info="Kunden signerar först. Sedan signerar ni med BankID. Då är avtalet bindande."
          />
        </div>
        {step === 3 && (
          <p className="offer-steps-compact" aria-hidden="true">
            <span>Steg 3 av 4: Ni signerar</span>
            <span className="offer-steps-dots"><i className="is-on" /><i className="is-on" /><i className="is-on" /><i /></span>
          </p>
        )}
        <OfferStepList step={step} order="customer_first" />
        {step === 2 && (
          <p className="offer-steps-wait" role="status">
            <Icon name="send" size={16} />
            <span>Skickad till kunden. Sista dag att signera: <strong className="catering-nowrap">{formatDate(request.validUntil ?? '')}</strong></span>
          </p>
        )}
        {step === 3 && (
          <>
            {request.countersignBy && (
              <p className="offer-steps-deadline">
                <span>Ni signerar senast <strong className="catering-nowrap">{formatDate(request.countersignBy)}</strong></span>
                <InfoTooltip label="Ni signerar senast">Sista dagen ni kan signera. Efter det går offerten ut.</InfoTooltip>
              </p>
            )}
            {canAct ? (
              <>
                {request.offer && <SignReceipt request={request} />}
                <div className="offer-steps-actions offer-steps-sign">
                  <RestaurantSigning request={request} quiet={quiet} onSigned={onSigned} returned={returned} onReturnChecked={onReturnChecked} />
                  {request.signing?.offerVersion === request.currentOfferVersion && onOpenPdf && (
                    <button type="button" className="btn outline square" onClick={onOpenPdf}>Visa offerten (PDF)</button>
                  )}
                </div>
              </>
            ) : <OwnerSigns />}
          </>
        )}
      </section>
    )
  }
  return (
    <section id={OFFER_STEPS_ID} className={`admin-card table-card offer-steps-card${landed ? ' is-landed' : ''}`}
      aria-label="Offertens steg" tabIndex={-1}>
      <div className="card-head">
        <TitleInfo
          title={step === 1 ? 'Offert' : `Offert v${version}`}
          info="Alltid i den här ordningen. Kunden får offerten först när ni har signerat den med BankID och skickat den. En ny version måste signeras igen. Sedan signerar kunden med BankID."
        />
      </div>
      <OfferStepList step={step} />
      {canAct && step < 4 && (
        <div className="offer-steps-actions">
          {step === 2 && <RestaurantSigning request={request} quiet={quiet} onSigned={onSigned} returned={returned} onReturnChecked={onReturnChecked} autoStart={signNow} onAutoStarted={onSignStarted} />}
          {step === 3 ? (
            <button type="button" className={`btn ${quiet ? 'outline' : 'primary'} square`} disabled={sending} onClick={onSend}>
              <Icon name="send" size={16} />
              {sending ? 'Skickar…' : 'Skicka till kunden'}
            </button>
          ) : (
            <span className="offer-send-locked">
              <button type="button" className="btn outline square" disabled aria-describedby="offer-send-lock">
                <Icon name="lock" size={16} />
                Skicka till kunden
              </button>
              <span id="offer-send-lock" className="offer-lock-reason">Signera med BankID först</span>
            </span>
          )}
        </div>
      )}
      {!canAct && step === 2 && <OwnerSigns />}
      {canAct && step === 3 && <ErrorNote text={sendError ?? null} />}
      {step === 4 && (
        <p className="offer-steps-done" role="status">
          <Icon name="check" size={16} />
          Skickad. Kunden signerar med BankID.
        </p>
      )}
    </section>
  )
}
