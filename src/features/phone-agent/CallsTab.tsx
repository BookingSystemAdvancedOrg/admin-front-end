import { useLiveRefresh } from '../../shared/live'
import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Card, toast } from '@booqy/brand'
import { ErrorNote } from '../../shared/ErrorNote'
import { SkelRows } from '../../shared/Skeleton'
import { errorText } from '../../shared/errors'
import { isRowOpenKey, shouldOpenRow } from '../meny/rowClick'
import { COUNTER_LABEL, ERRORS, OUTCOME_LABEL, REFUSED_LABEL, daysAgo, listCalls, today, when, type CallRow, type Outcome } from './api'
import { Icon } from '../../shared/Icon'
import { callLength, callTime } from './callTime'

const TONE: Partial<Record<Outcome, string>> = { callback: 'warning', error: 'danger', booked: 'success', moved: 'success' }

/** Telefon > Samtal: veckans samtal, senaste först, med utfall och om assistenten erbjöd något annat. */
export default function CallsTab({ locationId, owner }: { locationId: string; owner: boolean }) {
  const [calls, setCalls] = useState<CallRow[] | null>(null)
  const [cursor, setCursor] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const navigate = useNavigate()

  const [paged, setPaged] = useState(false)
  const load = useCallback(async (after?: string | null) => {
    setPaged(Boolean(after))
    setBusy(true)
    if (!after) setError(null)
    try {
      const page = await listCalls(locationId, daysAgo(6), today(), after)
      setCalls((prev) => (after ? [...(prev ?? []), ...page.calls] : page.calls))
      setCursor(page.cursor)
    } catch (err) {
      const text = errorText(err, 'Samtalen kunde inte visas.', ERRORS)
      // Första sidan: felet i kortet, inte en tom lista. "Visa fler": en toast, listan står kvar.
      if (after) toast(text, { tone: 'danger' })
      else setError(text)
    } finally {
      setBusy(false)
    }
  }, [locationId])

  useEffect(() => { void load() }, [load])
  // Levande bara för första sidan (inte efter "Visa fler").
  // Har första hämtningen misslyckats (t.ex. offline) försöker den igen av
  // sig själv, även när nätet kommer tillbaka; felrutan står kvar tills dess.
  useLiveRefresh(async () => {
    const page = await listCalls(locationId, daysAgo(6), today(), null)
    setCalls(page.calls)
    setCursor(page.cursor)
    setError(null)
  }, { enabled: (calls !== null || error !== null) && !busy && !paged })

  return (
    <Card title="Samtal senaste veckan">
      {error ? <ErrorNote text={error} onRetry={() => void load()} /> : !calls ? (
        <div role="status" aria-label="Hämtar samtalen"><SkelRows n={4} cols={4} /></div>
      ) : calls.length === 0 ? (
        <p className="admin-empty">Inga samtal senaste veckan.</p>
      ) : (
        <div className="table-scroll telefon-calls-wrap" tabIndex={0}>
          <table className="data-table keep-table telefon-calls">
            <thead>
              <tr>
                <th scope="col">När</th><th scope="col">Sammanfattning</th><th scope="col">Utfall</th>
                {owner ? <th scope="col">Från</th> : null}<th scope="col">Längd</th>
              </tr>
            </thead>
            <tbody>
              {calls.map((c) => (
                // Hela raden öppnar samtalet (klick eller Enter).
                <tr
                  key={c.callId}
                  className="person-row"
                  tabIndex={0}
                  aria-label={`Samtal ${when(c.startedAt)}, öppna`}
                  onClick={(e) => { if (shouldOpenRow(e.target, e.currentTarget)) navigate(`/telefon/samtal/${encodeURIComponent(c.callId)}`) }}
                  onKeyDown={(e) => { if (isRowOpenKey(e)) { e.preventDefault(); navigate(`/telefon/samtal/${encodeURIComponent(c.callId)}`) } }}
                >
                  <td className="telefon-calls__when">{callTime(c.startedAt)}</td>
                  <td className="telefon-calls__summary" lang="sv">
                    <span>{c.summary || 'Samtal utan sammanfattning'}</span>
                    <Icon name="chevron-right" size={18} className="telefon-calls__chevron" />
                  </td>
                  <td className="telefon-calls__outcome">
                    <span className={`status-badge telefon-tone telefon-tone--${(c.outcome && TONE[c.outcome]) || 'neutral'}`}>{c.outcome ? OUTCOME_LABEL[c.outcome] : 'Pågår'}</span>
                    {c.counterOffer !== 'none' ? <span className="cell-muted">{COUNTER_LABEL[c.counterOffer]}</span> : null}
                    {c.outcome === 'refused' && c.refusedReason ? <span className="cell-muted">({REFUSED_LABEL[c.refusedReason] ?? c.refusedReason})</span> : null}
                  </td>
                  {owner ? <td className={`telefon-calls__from telefon-mono${c.from ? '' : ' is-unknown'}`}>{c.from ?? '-'}</td> : null}
                  <td className="telefon-calls__len">{callLength(c.durationSec)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {cursor && !error ? <Button variant="secondary" busy={busy} busyLabel="Hämtar…" onClick={() => void load(cursor)}>Visa fler</Button> : null}
    </Card>
  )
}
