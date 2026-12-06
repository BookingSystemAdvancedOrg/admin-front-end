import { useEffect, useState } from 'react'
import { errorText } from '../../shared/errors'
import { ErrorNote } from '../../shared/ErrorNote'
import { Loading } from '../../shared/Loading'
import { TitleInfo } from '../../shared/TitleInfo'
import { getBooqyAccess } from './booqyAccessApi'
import type { BooqyAccess } from './booqyAccessApi'

const WHEN = new Intl.DateTimeFormat('sv-SE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const DAY = new Intl.DateTimeFormat('sv-SE', { day: 'numeric', month: 'short', year: 'numeric' })

function when(iso: string, fmt = WHEN): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : fmt.format(d)
}

function outcomeText(outcome: string): string {
  return outcome === 'allowed' ? 'Utfört' : outcome === 'denied' ? 'Stoppat' : outcome
}

/**
 * Booqy-åtkomst (ägare och Booqy-support): vilka hos Booqy som har tillgång,
 * öppna pass med skäl och sluttid, och de senaste åtgärderna (hopfällda).
 */
export function BooqyAccessCard() {
  const [data, setData] = useState<BooqyAccess | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    getBooqyAccess()
      .then((d) => {
        if (!cancelled) setData(d)
      })
      .catch((err) => {
        if (!cancelled) setError(errorText(err, 'Booqy-åtkomsten kunde inte visas.'))
      })
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <section id="booqy" className="admin-card table-card booqy-access-card">
      <TitleInfo
        title="Booqy-åtkomst"
        info="Här ser du vem hos Booqy som kan öppna restaurangen, vilka pass som pågår och vad som gjorts. Booqy-support kan inte se eller ändra pengar, konton eller avtal."
      />
      <div style={{ height: 16 }} />
      {error ? (
        <ErrorNote text={error} />
      ) : !data ? (
        <Loading />
      ) : (
        <div className="booqy-access">
          <h3 className="card-subtitle">Har åtkomst</h3>
          {data.grants.length === 0 ? (
            <p className="cell-muted">Ingen</p>
          ) : (
            <ul className="booqy-access-list">
              {data.grants.map((g) => (
                <li key={`${g.name}:${g.grantedAt}`}>
                  <span>{g.name}</span>
                  <span className="cell-muted">sedan {when(g.grantedAt, DAY)}</span>
                </li>
              ))}
            </ul>
          )}

          <h3 className="card-subtitle">Öppna pass</h3>
          {data.sessions.length === 0 ? (
            <p className="cell-muted">Inga</p>
          ) : (
            <ul className="booqy-access-list">
              {data.sessions.map((s) => (
                <li key={`${s.name}:${s.openedAt}`}>
                  <span>
                    {s.name}
                    {s.reason ? <span className="cell-muted">, {s.reason}</span> : null}
                  </span>
                  <span className="cell-muted">till {when(s.expiresAt)}</span>
                </li>
              ))}
            </ul>
          )}

          <details className="booqy-access-log">
            <summary>Senaste åtgärderna ({data.log.length})</summary>
            {data.log.length === 0 ? (
              <p className="cell-muted">Inga</p>
            ) : (
              <ul className="booqy-access-list">
                {data.log.map((l, i) => (
                  <li key={`${l.at}:${i}`}>
                    <span>
                      {l.name}
                      <span className="cell-muted">
                        , {l.method} {l.path}
                      </span>
                    </span>
                    <span className="cell-muted">
                      {outcomeText(l.outcome)} {when(l.at)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </details>
        </div>
      )}
    </section>
  )
}
