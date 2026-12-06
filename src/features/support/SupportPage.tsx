import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AuthLayout } from '../auth/AuthLayout'
import { useAuth } from '../auth/useAuth'
import { ErrorNote } from '../../shared/ErrorNote'
import { randomPassword, readSupportLink, type SupportLogin } from './supportLink'

const USED = 'Länken fungerar inte. Den kan bara användas en gång: öppna en ny i Booqy Console.'

/** Engångsinloggningen för Booqys supportpersonal (docs: application/docs/SUPER-ACCESS.md). */
export default function SupportPage() {
  const { login, finishNewPassword, logout, status } = useAuth()
  const navigate = useNavigate()
  const [link] = useState<SupportLogin | null>(() => readSupportLink(window.location.hash))
  const [error, setError] = useState<string | null>(link ? null : USED)
  const [busy, setBusy] = useState(false)

  // Bort ur adressfältet och historiken direkt.
  useEffect(() => {
    if (window.location.hash) window.history.replaceState(window.history.state, '', window.location.pathname)
  }, [])

  async function open() {
    if (!link || busy) return
    setBusy(true)
    setError(null)
    try {
      if (status === 'signed-in') logout()
      const result = await login(link.username, link.password)
      if (result !== 'new-password') throw new Error(USED)
      await finishNewPassword(randomPassword())
      navigate('/', { replace: true })
    } catch {
      setError(USED)
      setBusy(false)
    }
  }

  return (
    <AuthLayout>
      <div className="auth-heading">
        <h1>Booqy-support</h1>
        <p>Betalningar och ekonomi är stängda.</p>
      </div>
      <div className="auth-form">
        {error && <ErrorNote className="auth-error" text={error} />}
        <button className="auth-submit" type="button" onClick={() => void open()} disabled={!link || busy}>
          {busy ? 'Öppnar…' : 'Öppna restaurangen'}
        </button>
      </div>
    </AuthLayout>
  )
}
