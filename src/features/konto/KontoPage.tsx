import { useEffect, useState } from 'react'
import { AdminTopbar } from '../../shared/AdminTopbar'
import { ErrorNote } from '../../shared/ErrorNote'
import { errorText } from '../../shared/errors'
import { InfoTooltip } from '../../shared/InfoTooltip'
import { Loading } from '../../shared/Loading'
import { useAuth } from '../auth/useAuth'
import { TurnOffDialog, TurnOnDialog } from './TwoStepDialogs'
import { getTwoStep } from './twoStepApi'
import './konto.css'

/** Mitt konto: den inloggades egen inloggning, för både ägare och personal. */
export default function KontoPage() {
  const { email } = useAuth()
  const [on, setOn] = useState<boolean | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [dialog, setDialog] = useState(false)
  const [changed, setChanged] = useState<string | null>(null)

  const load = () => {
    setError(null)
    getTwoStep().then(setOn, (err) => setError(errorText(err, 'Mitt konto kunde inte visas.')))
  }
  useEffect(load, [])

  const done = (next: boolean) => {
    setOn(next)
    setDialog(false)
    setChanged(next ? 'Tvåstegsinloggning är på' : 'Tvåstegsinloggning är av')
  }

  return (
    <>
      <AdminTopbar title="Mitt konto" subtitle={email ?? undefined} />
      <main className="admin-main">
        <section className="admin-card table-card" aria-label="Inloggning">
          <h2 className="card-title">Inloggning</h2>
          {error ? (
            <ErrorNote text={error} onRetry={load} />
          ) : on === null ? (
            <Loading label="Hämtar" />
          ) : (
            <div className="appearance-rows">
              <div className="appearance-row two-step-row">
                <div className="title-info">
                  <p className="appearance-title" id="two-step-label">Tvåstegsinloggning</p>
                  <InfoTooltip label="Tvåstegsinloggning">
                    Valfritt. När du loggar in skriver du lösenordet och sedan en kod från en app på telefonen, till exempel
                    Google Authenticator eller Lösenord på iPhone. Ingen kommer in med bara lösenordet. Byter du telefon:
                    stäng av här först och slå på igen med den nya. Har du tappat bort den hjälper Booqy dig in.
                    Delar ni en inloggning behöver alla koden.
                  </InfoTooltip>
                </div>
                <button type="button" role="switch" className="switch" aria-checked={on} aria-labelledby="two-step-label"
                  aria-haspopup="dialog" onClick={() => setDialog(true)} />
              </div>
              {changed && <p className="two-step-changed" role="status">{changed}</p>}
            </div>
          )}
        </section>
      </main>
      {dialog && (on
        ? <TurnOffDialog onDone={() => done(false)} onClose={() => setDialog(false)} />
        : <TurnOnDialog onDone={() => done(true)} onClose={() => setDialog(false)} />)}
    </>
  )
}
