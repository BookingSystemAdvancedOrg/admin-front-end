import { useState } from 'react'
import type { FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { AdminTopbar } from '../../shared/AdminTopbar'
import { ContactBooqy, SUPPORT_EMAIL } from '../../shared/contactBooqy'
import { Disclosure } from '../../shared/Disclosure'
import { roleAllows } from '../../shared/nav'
import { useTenant } from '../../shared/tenant'
import { askHelpChat, useHelpChatEnabled } from '../help/chatState'
import { useGuide } from './Guide'
import { stepsFor } from './steps'

/**
 * Hjälp: fråga Booqy, läs vad varje del av appen gör (samma texter som i
 * guiden), spela guiden, mejla Booqy och se cookies.
 */
export default function HjalpPage() {
  const { start } = useGuide()
  const { tenant } = useTenant()
  const askOn = useHelpChatEnabled()
  const [question, setQuestion] = useState('')
  const sections = stepsFor({
    isOwner: tenant?.role === 'owner_user',
    features: tenant?.entitlements.features ?? {},
    allows: (path) => roleAllows(path, tenant),
  }).filter((s) => s.section)

  const playGuide = () => start()

  function ask(e: FormEvent) {
    e.preventDefault()
    askHelpChat(question.trim())
    setQuestion('')
  }

  return (
    <>
      <AdminTopbar title="Hjälp" />
      <main className="admin-main">
        {askOn && (
          <section className="admin-card table-card">
            <h2 className="card-title">Fråga Booqy</h2>
            <form className="help-ask" onSubmit={ask}>
              <input
                type="text"
                aria-label="Din fråga"
                placeholder="Hur lägger jag till en rätt?"
                maxLength={500}
                autoComplete="off"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
              />
              <button type="submit" className="btn primary square">
                Fråga
              </button>
            </form>
          </section>
        )}

        <section className="admin-card table-card">
          <h2 className="card-title">Så fungerar appen</h2>
          <div className="help-sections">
            {sections.map((s) => (
              <Disclosure key={s.id} title={s.section} className="help-section">
                <p>{s.text}</p>
                <div className="help-section-actions">
                  <Link className="btn outline square" to={s.route!}>
                    Öppna {s.section}
                  </Link>
                  <button
                    type="button"
                    className="btn outline square"
                    aria-label={`Visa ${s.section}`}
                    onClick={() => start(s.group)}
                  >
                    Visa
                  </button>
                </div>
              </Disclosure>
            ))}
          </div>
        </section>

        <section className="admin-card table-card">
          <div className="card-head">
            <div>
              <h2 className="card-title">Guiden</h2>
            </div>
            {/* En fylld knapp per vy: Fråga, när assistenten är på. */}
            <button type="button" className={`btn ${askOn ? 'outline' : 'primary'} square help-start`} onClick={playGuide}>
              Starta guiden
            </button>
          </div>
        </section>

        <section className="admin-card table-card" data-help="hjalp:kontakt">
          <div className="card-head">
            <div>
              <h2 className="card-title">Frågor till Booqy</h2>
              {/* Adressen går att kopiera när datorn saknar ett mejlprogram. */}
              <p className="cell-muted">{SUPPORT_EMAIL}</p>
            </div>
            <ContactBooqy className="btn outline square help-start" />
          </div>
        </section>

        <section className="admin-card table-card">
          <h2 className="card-title">Cookies och lagring</h2>
          <p className="cell-muted">
            Appen sparar bara det som behövs för att du ska vara inloggad och för dina egna val.{' '}
            <Link className="card-link help-cookies-link" to="/cookies">
              Se vad som sparas
            </Link>
          </p>
        </section>
      </main>
    </>
  )
}
