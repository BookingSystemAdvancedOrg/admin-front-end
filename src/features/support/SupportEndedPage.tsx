import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { AuthLayout } from '../auth/AuthLayout'
import { useAuth } from '../auth/useAuth'
import type { ReactNode } from 'react'
import { resetSupportEnded, useSupportEnded } from '../../shared/supportEnded'

/**
 * Passet är slut (servern svarade `super_session_ended`, eller tiden gick
 * ut). Skärmen ersätter appen, och inloggningen avslutas direkt här.
 */
export default function SupportEndedPage() {
  const { logout } = useAuth()
  const navigate = useNavigate()

  useEffect(() => {
    logout()
    // Bara en gång när skärmen visas.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function toLogin() {
    resetSupportEnded()
    navigate('/logga-in', { replace: true })
  }

  return (
    <AuthLayout>
      <div className="auth-heading" role="alert">
        <h1>Passet är slut</h1>
        <p>Booqy-support är utloggad.</p>
      </div>
      <div className="auth-form">
        <button className="auth-submit" type="button" onClick={toLogin}>
          Till inloggningen
        </button>
      </div>
    </AuthLayout>
  )
}

/** Ersätter hela appen så länge passet är slut. */
export function SupportEndedGate({ children }: { children: ReactNode }) {
  return useSupportEnded() ? <SupportEndedPage /> : <>{children}</>
}
