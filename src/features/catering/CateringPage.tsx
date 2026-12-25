import { useLiveRefresh } from '../../shared/live'
import { useEffect, useState } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'
import { StatTile } from '../../shared/motion/StatTile'
import { Num } from '../../shared/motion/Num'
import { Link, useNavigate } from 'react-router-dom'
import { Icon } from '../../shared/Icon'
import { AdminTopbar } from '../../shared/AdminTopbar'
import { useLocationId } from '../../shared/location'
import { useAuth } from '../auth/useAuth'
import { feedCatering } from '../../shared/orderAlert/store'
import { NEEDS_OWNER, deadline, formatDate, kronor, listRequests, statusClass, statusLabel } from './cateringApi'
import type { CateringStatus, RequestSummary } from './cateringApi'
import './catering.css'
import { SkelCard, SkelPage, SkelRows, SkelTiles } from '../../shared/Skeleton'
import { ErrorNote } from '../../shared/ErrorNote'
import { errorText } from '../../shared/errors'
import { Select } from '../../shared/Select'
import { pressClosedSelect } from '../../shared/selectPress'
import { NoLocation } from '../../shared/NoLocation'
import { currentLocation, useTenant } from '../../shared/tenant'
import { usePhoneNav } from '../../shared/dock'
import { addDays, todayIn } from '../bokningar/bookingsApi'

type Filter = 'vantar' | 'aktiva' | 'alla'
const ACTIVE: CateringStatus[] = ['requested', 'offer_sent', 'customer_signed', 'change_requested', 'signed', 'confirmed', 'delivered']

/**
 * Cateringförfrågningar för platsen. Förfrågningar som väntar på
 * restaurangen (nya, "ändring önskas" och "kunden har signerat") ligger först. Länken i ägarens
 * sms/mejl leder direkt till en förfrågan (/catering/<plats>/<id>).
 */
export default function CateringPage() {
  const { sub } = useAuth()
  const { locationId, resolving } = useLocationId(sub)
  const [rows, setRows] = useState<RequestSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('aktiva')
  const tenantState = useTenant()
  const timezone = currentLocation(tenantState)?.timezone
  const navigate = useNavigate()
  const support = Boolean(tenantState.tenant?.support)
  const phone = usePhoneNav()

  // Hela raden öppnar förfrågan. Länken "Öppna" är radens enda tabbstopp
  // och sköter sig själv (Enter, cmd-klick); ett tryck på resten av raden
  // gör samma sak, utom när någon markerar text för att kopiera den eller
  // när trycket bara stängde en öppen rullista (filtret ligger över raderna).
  function openRow(e: MouseEvent<HTMLTableRowElement>, href: string) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    if ((e.target as Element).closest('a, button')) return
    if (window.getSelection()?.toString()) return
    if (pressClosedSelect()) return
    navigate(href)
  }
  // Mellanslag öppnar också, som på en knapp (en länk gör det inte själv).
  function spaceOpens(e: KeyboardEvent<HTMLAnchorElement>, href: string) {
    if (e.key !== ' ') return
    e.preventDefault()
    navigate(href)
  }

  useEffect(() => {
    if (!locationId) return
    let cancelled = false
    const startedAt = Date.now()
    listRequests(locationId)
      .then((r) => {
        if (cancelled) return
        setRows(r)
        // Samma lista som larmet (ljud och rutan Ny cateringförfrågan): skalet hämtar inget medan sidan gör det.
        feedCatering(locationId, r, 'page', { startedAt })
      })
      .catch((err) => !cancelled && setError(errorText(err, 'Förfrågningarna kunde inte visas.')))
    return () => {
      cancelled = true
    }
  }, [locationId])
  // Levande: nya förfrågningar och ändringar från kollegor syns av sig själva.
  useLiveRefresh(async () => {
    if (!locationId) return
    const startedAt = Date.now()
    const r = await listRequests(locationId)
    setRows(r)
    feedCatering(locationId, r, 'page', { startedAt })
    setError(null)
  }, { enabled: Boolean(locationId) })

  // Väntar på restaurangen överst, den som brådskar mest först; sedan efter leveransdag.
  const due = (r: RequestSummary) => (NEEDS_OWNER.includes(r.status) ? deadline(r)?.at ?? Number.MAX_SAFE_INTEGER : 0)
  const visible = (rows ?? [])
    .filter((r) => filter === 'alla' || (filter === 'vantar' ? NEEDS_OWNER : ACTIVE).includes(r.status))
    .sort((a, b) => {
      const wa = NEEDS_OWNER.includes(a.status) ? 0 : 1
      const wb = NEEDS_OWNER.includes(b.status) ? 0 : 1
      return wa - wb || due(a) - due(b) || a.deliveryDate.localeCompare(b.deliveryDate)
    })
  const waiting = (rows ?? []).filter((r) => NEEDS_OWNER.includes(r.status)).length
  const ongoing = (rows ?? []).filter((r) => ACTIVE.includes(r.status))
  // Platsens datum (Stockholm), inte UTC: strax efter midnatt är det redan i dag.
  const today = todayIn(timezone)
  const weekAhead = addDays(today, 7)
  const upcoming = ongoing.filter((r) => r.deliveryDate >= today && r.deliveryDate <= weekAhead).length
  const value = ongoing.reduce((sum, r) => sum + (r.total ?? 0), 0)
  const tiles = [
    { label: 'Väntar på dig', value: String(waiting), tone: waiting ? ('attention' as const) : undefined,
      onClick: () => setFilter('vantar') },
    { label: 'Pågående', value: String(ongoing.length) },
    { label: 'Kommande 7 dagar', value: String(upcoming) },
    ...(support ? [] : [{ label: 'Värde pågående', value: kronor(value) }]),
  ]

  return (
    <>
      <AdminTopbar
        title="Catering"
        subtitle={waiting ? `${waiting} väntar på dig` : undefined}
        actions={
          <Link className="btn outline square" to="/cateringkalkyl" data-tour="catering-settings">
            Inställningar
          </Link>
        }
      />
      <main className="admin-main">
        {!locationId ? (
          resolving ? (
            <SkelPage label="Hämtar platsen">
              <SkelTiles />
              <SkelCard rows={5} cols={4} />
            </SkelPage>
          ) : <NoLocation />
        ) : (
          <>
          <section className="stats-row catering-stats" aria-label="Cateringens siffror">
            {tiles.map((t, i) => (
              <StatTile key={t.label} {...t} loading={rows === null} index={i} />
            ))}
          </section>
          <section className="admin-card table-card catering-list" data-tour="catering-list">
            <div className="card-head">
              <h2 className="card-title">{phone ? 'Förfrågningar' : 'Förfrågningar och beställningar'}</h2>
              <Select className="compact-select" aria-label="Visa" value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
                <option value="vantar">Väntar på dig</option>
                <option value="aktiva">Pågående</option>
                <option value="alla">Alla</option>
              </Select>
            </div>
            {error && <ErrorNote text={error} />}
            {rows === null && !error && <SkelRows n={5} cols={4} />}
            {rows !== null && visible.length === 0 && (
              <p className="cell-muted">
                {filter === 'vantar' ? 'Inget väntar på dig.' : `Inga ${filter === 'aktiva' ? 'pågående ' : ''}förfrågningar.`}
              </p>
            )}
            {visible.length > 0 && (
              <div className="table-scroll" tabIndex={0}>
                <table className="data-table catering-list-table">
                  <thead>
                    <tr>
                      <th>Leverans</th>
                      <th>Kund</th>
                      <th>Gäster</th>
                      {!support && <th>Belopp</th>}
                      <th>Status</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((r) => {
                      const href = `/catering/${locationId}/${r.requestId}`
                      const who = r.companyName ? `${r.companyName}, ${r.customerName}` : r.customerName
                      const next = deadline(r)
                      const guests = r.guests != null ? <Num>{r.guests}</Num> : r.portions != null ? <><Num>{r.portions}</Num> port</> : '-'
                      const flag = r.equipmentReturn === 'not_cleaned' && <span className="catering-return-flag">ej rengjord retur</span>
                      return (
                        <tr key={r.requestId} className="catering-row" onClick={(e) => openRow(e, href)}>
                          <td className="cell-strong catering-when">
                            {formatDate(r.deliveryDate)} kl {r.deliveryTime}
                            <div className="cell-muted">
                              {r.fulfilment === 'delivery' ? 'Leverans' : 'Avhämtning'}
                              {phone && (r.guests != null || r.portions != null) && <> · {guests}{r.guests != null ? ' gäster' : ''}</>}
                              {!phone && flag && <> · {flag}</>}
                            </div>
                          </td>
                          <td className="catering-who">
                            {r.companyName ? `${r.companyName} · ` : ''}
                            {r.customerName}
                          </td>
                          <td className="catering-guests" data-label="Gäster">{guests}</td>
                          {!support && <td className="catering-amount" data-label="Belopp"><Num>{kronor(r.total)}</Num></td>}
                          <td className="catering-state">
                            <span className={`status-badge ${statusClass(r.status)}`}>{statusLabel(r)}</span>
                            {!support && r.paid && <span className="cell-muted"> · betald</span>}
                            {!support && (r.refundedAmount ?? 0) > 0 && (
                              <span className="cell-muted"> · återbetalt <Num>{kronor(r.refundedAmount)}</Num></span>
                            )}
                            {phone && flag && <span className="catering-mark"> · {flag}</span>}
                            {next && (
                              <span className={`catering-deadline${next.soon ? ' catering-deadline--soon' : ''}`}>
                                {next.soon && <Icon name="calendar" size={14} />}
                                {next.label} {next.when}
                              </span>
                            )}
                          </td>
                          <td className="catering-open">
                            <Link
                              className="catering-open-link"
                              to={href}
                              aria-label={`Öppna ${who}, ${formatDate(r.deliveryDate)} ${r.deliveryTime}`}
                              onKeyDown={(e) => spaceOpens(e, href)}
                            >
                              <span className="catering-open-text">Öppna</span>
                              <Icon name="arrow-right" size={16} className="catering-open-arrow" />
                            </Link>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          </>
        )}
      </main>
    </>
  )
}
