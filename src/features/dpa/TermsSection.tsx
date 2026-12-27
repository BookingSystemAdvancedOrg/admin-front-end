import { useState } from 'react'
import type { FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { ApiError } from '../../shared/api'
import { ErrorNote } from '../../shared/ErrorNote'
import { errorText } from '../../shared/errors'
import { Icon } from '../../shared/Icon'
import { replaceTenant, useTenant } from '../../shared/tenant'
import { acceptTerms, dpaPending } from './dpaApi'
import { formatDate } from './format'
import { NewVersionNote } from './NewVersionNote'
import { TERMS_INTRO, TERMS_SECTIONS, TERMS_TITLE, TERMS_VERSION } from './termsText'

/**
 * Allmänna villkor för restauranger på sidan Avtal, under
 * personuppgiftsbiträdesavtalet: pris, betalning i förskott, sen betalning
 * och uppsägning. Alla kan läsa; ägaren godkänner (POST /tenant/terms/accept).
 * Godkännandet stänger aldrig webbplatsen.
 *
 * Är inget kvar att godkänna går ägaren vidare till Översikt, som efter
 * avtalet. Är avtalet kvar står ägaren kvar, med en rad som säger det.
 */
export function TermsSection() {
  const { tenant, refresh } = useTenant()
  const [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [outdated, setOutdated] = useState(false)
  const [accepted, setAccepted] = useState(false)
  const navigate = useNavigate()
  const terms = tenant?.terms
  const isOwner = tenant?.role === 'owner_user'
  const upToDate = Boolean(terms?.upToDate)

  async function accept(e: FormEvent) {
    e.preventDefault()
    if (!tenant || !checked) return
    setBusy(true)
    setError(null)
    setOutdated(false)
    try {
      const updated = await acceptTerms(tenant)
      replaceTenant(updated)
      if (dpaPending(updated)) setAccepted(true)
      else navigate('/', { state: { termsAccepted: true } })
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        // Nyare villkor på servern än i appen: de kommer med nästa version.
        setChecked(false)
        setOutdated(true)
        void refresh()
        return
      }
      setError(errorText(err, 'Villkoren godkändes inte.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <article className="admin-card table-card dpa-text" aria-labelledby="terms-title">
        <h2 id="terms-title" className="card-title">{TERMS_TITLE}</h2>
        <p className="dpa-version">
          Version {TERMS_VERSION}
          {upToDate && terms?.acceptedAt ? `, godkänd ${formatDate(terms.acceptedAt)}` : ''}
        </p>
        <p>{TERMS_INTRO}</p>
        {TERMS_SECTIONS.map((section) => (
          <section key={section.title}>
            <h3>{section.title}</h3>
            {section.paragraphs.map((p) => <p key={p}>{p}</p>)}
          </section>
        ))}
      </article>
      {accepted && dpaPending(tenant) && (
        <div className="done-notice dpa-accept-card" role="status">
          <Icon name="check" size={18} />
          <span>Villkoren är godkända. Personuppgiftsbiträdesavtalet återstår.</span>
          <button
            type="button"
            className="link-action"
            onClick={() => document.getElementById('dpa-accept')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
          >
            Visa avtalet
          </button>
        </div>
      )}
      {terms && !upToDate && (
        <section className="admin-card table-card dpa-accept-card">
          {isOwner ? (
            <form className="dpa-accept" onSubmit={accept}>
              <label className="dpa-check">
                <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
                <span>Jag har läst villkoren och har rätt att godkänna dem för {tenant?.name ?? 'restaurangen'}.</span>
              </label>
              {outdated && <NewVersionNote what="villkoren" />}
              <ErrorNote text={error} />
              <div className="row-actions">
                <button type="submit" className="btn primary square" disabled={!checked || busy}>
                  {busy ? 'Sparar…' : 'Godkänn villkoren'}
                </button>
              </div>
            </form>
          ) : (
            <p className="cell-muted">Bara restaurangens ägare kan godkänna villkoren.</p>
          )}
        </section>
      )}
    </>
  )
}
