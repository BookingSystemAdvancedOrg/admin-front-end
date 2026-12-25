import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { getTwoStep } from '../konto/twoStepApi'

/**
 * Kom igång påminner ägaren om tvåstegsinloggning. Valfritt och personligt:
 * raden räknas inte bland stegen och gör aldrig en klar lista oklar. Syns bara
 * när svaret säkert är "av".
 */
export function TwoStepReminder() {
  const [off, setOff] = useState(false)
  useEffect(() => {
    let gone = false
    getTwoStep().then((on) => { if (!gone) setOff(!on) }, () => undefined)
    return () => { gone = true }
  }, [])
  if (!off) return null
  return (
    <div className="activity-item setup-step">
      <div className="setup-step__row">
        <Link to="/konto" className="setup-step__link">
          <span className="setup-check" aria-hidden="true" />
          <span className="setup-step__text">
            <span className="activity-text setup-step__label">Tvåstegsinloggning</span>
            <span className="activity-time setup-status">Valfritt</span>
          </span>
        </Link>
      </div>
    </div>
  )
}
