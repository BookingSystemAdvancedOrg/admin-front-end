import { errorText } from '../../shared/errors'
import { useRef, useState } from 'react'
import { shake } from '../../shared/motion/shake'
import type { FormEvent } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { isMockAuthEnabled, MOCK_EMAIL, MOCK_PASSWORD, MOCK_SUPPORT_EMAIL } from './mockAuth'
import { useAuth } from './useAuth'
import { AuthLayout } from './AuthLayout'
import { ErrorNote } from '../../shared/ErrorNote'
import { BackButton } from '../../shared/BackButton'
import { CODE_MISSING, CodeField, sixDigits } from '../../shared/CodeField'
import { accountDisabled, LoginExpiredError } from './cognito'

/** Figma: personal-inloggning-page (41:2). */
export default function LoginPage() {
  const { status, login, hasPendingCode, finishCode, cancelCode } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const state = location.state as {
    from?: { pathname?: string; search?: string }
    email?: string
  } | null
  // Adressen följer med från "Glömt lösenordet?"-sidorna.
  const [email, setEmail] = useState(() => state?.email ?? '')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const passwordRef = useRef<HTMLInputElement>(null)

  // Servern svarar likadant när kontot är avstängt och när ägaren har bytt roll eller plats: då räcker en ny inloggning.
  const notice = accountDisabled() ? 'Ditt konto har ändrats eller stängts av. Logga in igen. Går det inte kan ägaren öppna kontot.' : null

  // Sidan användaren försökte nå innan RequireAuth skickade hit dem.
  const from = state?.from?.pathname ? state.from.pathname + (state.from.search ?? '') : '/'

  // Redan inloggad? Gå direkt till admin-panelen.
  if (status === 'signed-in') {
    return <Navigate to={from} replace />
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setError(null)
    setBusy(true)
    try {
      const result = await login(email, password)
      if (result === 'new-password') {
        navigate('/nytt-losenord', { state: { from: state?.from } })
      } else if (result === 'ok') {
        navigate(from, { replace: true })
      }
    } catch (err) {
      setError(errorText(err, 'Inloggningen gick inte.'))
      // Lösenordsfältet skakar och får fokus: där rättar man oftast (ux-motion 9).
      const field = passwordRef.current
      shake(field)
      field?.select()
    } finally {
      setBusy(false)
    }
  }

  if (hasPendingCode) {
    return (
      <CodeStep
        finish={finishCode}
        onDone={() => navigate(from, { replace: true })}
        onBack={(why) => {
          cancelCode()
          setPassword('')
          setError(why ?? null)
        }}
      />
    )
  }

  return (
    <AuthLayout>
      <div className="auth-heading">
        <h1>Logga in</h1>
        {/* Ingen restaurang namnges här: sidan visas utloggad, så platsens
            riktiga uppgifter går inte att hämta ännu. */}
        <p>Personal &amp; ägare</p>
      </div>

      <form className="auth-form" onSubmit={handleSubmit}>
        <div className="auth-fields">
          <div className="auth-field">
            <label htmlFor="login-email">E-post</label>
            <input
              id="login-email"
              type="email"
              autoComplete="email"
              placeholder="namn@domän.se"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
          <div className="auth-field">
            <label htmlFor="login-password">Lösenord</label>
            <input
              ref={passwordRef}
              id="login-password"
              type="password"
              autoComplete="current-password"
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>
        </div>

        {(error ?? notice) && (
          <ErrorNote className="auth-error" text={error ?? notice} />
        )}

        <button className="auth-submit" type="submit" disabled={busy}>
          {busy ? 'Loggar in…' : 'Logga in'}
        </button>
      </form>

      <Link className="auth-link" to="/glomt-losenord" state={{ email: email.trim() }}>
        Glömt lösenordet?
      </Link>

      {isMockAuthEnabled() ? (
        <p className="auth-hint">
          Utveckling: {MOCK_EMAIL} / {MOCK_PASSWORD}
          <br />
          Support: {MOCK_SUPPORT_EMAIL} / {MOCK_PASSWORD}
        </p>
      ) : (
        <p className="auth-hint">
          Första gången? Lösenordet finns i inbjudan.
        </p>
      )}

      <Link className="auth-link auth-link--quiet" to="/cookies">
        Cookies och lagring
      </Link>
    </AuthLayout>
  )
}

/** Andra steget för den som har slagit på tvåstegsinloggning i Mitt konto. */
function CodeStep({ finish, onDone, onBack }: {
  finish: (code: string) => Promise<void>
  onDone: () => void
  onBack: (why?: string) => void
}) {
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const field = useRef<HTMLInputElement>(null)

  function fail(text: string) {
    setError(text)
    shake(field.current)
    field.current?.select()
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const digits = sixDigits(code)
    if (!digits) return fail(CODE_MISSING)
    setError(null)
    setBusy(true)
    try {
      await finish(digits)
      onDone()
    } catch (err) {
      if (err instanceof LoginExpiredError) onBack(err.message)
      else fail(errorText(err, 'Inloggningen gick inte.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthLayout>
      <div className="back-row"><BackButton onClick={() => onBack()}>Tillbaka till inloggningen</BackButton></div>
      <div className="auth-heading">
        <h1>Skriv koden</h1>
        <p>Sex siffror från autentiseringsappen</p>
      </div>
      <form className="auth-form" onSubmit={submit} noValidate>
        <CodeField id="login-code" label="Kod" className="auth-field" value={code} onChange={setCode}
          inputRef={field} autoFocus invalid={error ? 'login-code-error' : undefined} />
        {error && <ErrorNote id="login-code-error" className="auth-error" text={error} />}
        <button className="auth-submit" type="submit" disabled={busy}>
          {busy ? 'Loggar in…' : 'Logga in'}
        </button>
      </form>
      <p className="auth-hint">
        Tappat bort telefonen? <a className="auth-link" href="mailto:support@ithjalparna.se">Mejla Booqy</a>, så stänger vi av koden.
      </p>
    </AuthLayout>
  )
}
