import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { AdminTopbar } from '../../shared/AdminTopbar'
import { BackButton } from '../../shared/BackButton'
import { ErrorNote } from '../../shared/ErrorNote'
import { Icon } from '../../shared/Icon'
import { SkelCard, SkelPage } from '../../shared/Skeleton'
import { useLiveRefresh } from '../../shared/live'
import { formatPhoneNational } from '../../shared/phone'
import { ReasonDialog } from './ReasonDialog'
import {
  EQUIPMENT_RETURN_LABEL,
  declineRequest,
  errorText,
  formatDate,
  getRequest,
  markDelivered,
  statusClass,
  statusLabel,
} from './cateringApi'
import type { CateringRequest } from './cateringApi'
import './catering.css'

/**
 * En cateringförfrågan för Booqy-support: kunden, leveransen och vad kunden
 * bad om, med status. Offert, signering, dokument, betalning och belopp finns
 * inte här (servern tar bort dem). Support kan neka och markera levererad.
 */
export function SupportCateringRequest() {
  const { locationId = '', requestId = '' } = useParams()
  const [request, setRequest] = useState<CateringRequest | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [declining, setDeclining] = useState(false)

  const load = useCallback(async () => {
    try {
      setRequest(await getRequest(locationId, requestId))
      setLoadError(null)
    } catch (err) {
      setLoadError(errorText(err, 'Förfrågan kunde inte visas.'))
    }
  }, [locationId, requestId])

  useEffect(() => {
    void load()
  }, [load])
  useLiveRefresh(load, { enabled: request !== null && !busy })

  if (loadError) {
    return (
      <>
        <AdminTopbar title="Catering" />
        <main className="admin-main">
          <div className="back-row"><BackButton to="/catering">Tillbaka till förfrågningarna</BackButton></div>
          <ErrorNote text={loadError} onRetry={() => { setLoadError(null); void load() }} />
        </main>
      </>
    )
  }
  if (!request) {
    return (
      <>
        <AdminTopbar title="Catering" />
        <main className="admin-main">
          <SkelPage label="Hämtar förfrågan">
            <SkelCard aside={false} lines={5} />
          </SkelPage>
        </main>
      </>
    )
  }

  const company = request.customerType === 'company'
  const lines = request.request?.lines ?? []
  const canDecline = ['requested', 'change_requested'].includes(request.status)

  async function markDone() {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await markDelivered(locationId, requestId)
      setNotice('Markerad som levererad.')
    } catch (err) {
      setError(errorText(err))
    } finally {
      await load()
      setBusy(false)
    }
  }

  return (
    <>
      <AdminTopbar
        title={`Catering · ${request.companyName ?? request.customerName}`}
        subtitle={`${formatDate(request.deliveryDate)} kl ${request.deliveryTime} · ${
          request.fulfilment === 'delivery' ? 'Leverans' : 'Avhämtning'
        }`}
      />
      <main className="admin-main catering-request">
        <div className="back-row"><BackButton to="/catering">Tillbaka till förfrågningarna</BackButton></div>
        <ErrorNote text={error} />
        {notice && <p className="catering-callout" role="status">{notice}</p>}
        <div className="settings-row">
          <section className="admin-card table-card">
            <div className="card-head">
              <h2 className="card-title">Kund</h2>
              <span className={`status-badge ${statusClass(request.status)}`}>{statusLabel(request)}</span>
            </div>
            <dl className="catering-facts">
              <div className="catering-fact-date">
                <dt><Icon name="calendar" size={16} />Leverans</dt>
                <dd>
                  <strong className="catering-nowrap">{formatDate(request.deliveryDate)} kl {request.deliveryTime}</strong>
                  {request.fulfilment === 'pickup' ? ' · Avhämtning' : ''}
                </dd>
              </div>
              <div><dt>Namn</dt><dd>{request.customerName}</dd></div>
              {request.companyName && <div><dt>Företag</dt><dd>{request.companyName}</dd></div>}
              {company && request.signatory && <div><dt>Kontakt</dt><dd>{request.signatory.name}</dd></div>}
              {request.customerEmail && <div><dt>E-post</dt><dd><a href={`mailto:${request.customerEmail}`}>{request.customerEmail}</a></dd></div>}
              {request.customerPhone && <div><dt>Telefon</dt><dd><a href={`tel:${request.customerPhone}`}>{formatPhoneNational(request.customerPhone)}</a></dd></div>}
              {request.deliveryAddress && (
                <div>
                  <dt>Adress</dt>
                  <dd>{request.deliveryAddress.street}, {request.deliveryAddress.postalCode} {request.deliveryAddress.city}</dd>
                </div>
              )}
              {request.guests ? <div><dt>Gäster</dt><dd>{request.guests}</dd></div> : null}
              {request.equipmentReturn && (
                <div><dt>Retur av utrustning</dt><dd>{EQUIPMENT_RETURN_LABEL[request.equipmentReturn] ?? request.equipmentReturn}</dd></div>
              )}
              {request.notes && <div><dt>Meddelande</dt><dd>{request.notes}</dd></div>}
              {request.capacityLeft != null && (
                <div><dt>Kapacitet dagen</dt><dd>{request.capacityLeft} portioner kvar</dd></div>
              )}
            </dl>
          </section>
          <section className="admin-card table-card">
            <div className="card-head"><h2 className="card-title">Kundens kalkyl</h2></div>
            <ul className="catering-lines">
              {lines.map((l, i) => (
                <li key={`${l.name}-${i}`}>
                  <span>
                    {l.quantity} × {l.name}
                    {typeof l.percent === 'number' && <span className="catering-percent"> ({l.percent} %)</span>}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>
        {request.status === 'change_requested' && request.changeMessage && (
          <p className="catering-callout" role="status"><strong>Kunden vill ändra offerten:</strong> ”{request.changeMessage}”</p>
        )}
        {request.status === 'rejected' && (
          <p className="catering-callout">Kunden avböjde offerten{request.rejectReason ? `: ”${request.rejectReason}”` : '.'}</p>
        )}
        {(canDecline || request.status === 'confirmed') && (
          <section className="admin-card table-card">
            <div className="save-bar">
              {request.status === 'confirmed' && (
                <button type="button" className="btn primary square" disabled={busy} onClick={() => void markDone()}>
                  Markera levererad
                </button>
              )}
              {canDecline && (
                <button type="button" className="btn danger-outline square" disabled={busy} onClick={() => setDeclining(true)}>
                  Neka förfrågan
                </button>
              )}
            </div>
          </section>
        )}
        {declining && (
          <ReasonDialog
            title="Neka förfrågan?"
            labels={[request.companyName || request.customerName, request.deliveryDate]}
            reasonLabel="Meddelande till kunden (valfritt)"
            confirmLabel="Ja, neka förfrågan"
            busyLabel="Nekar…"
            failText="Förfrågan nekades inte."
            onConfirm={async (reason) => {
              await declineRequest(locationId, requestId, reason)
              setDeclining(false)
              setNotice('Förfrågan är nekad.')
              await load()
            }}
            onClose={() => setDeclining(false)}
          />
        )}
      </main>
    </>
  )
}
