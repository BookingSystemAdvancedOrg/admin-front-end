import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { AuthContext } from './context'
import type { AuthStatus } from './context'
import type { PendingChallenge } from './cognito'
import {
  AuthUnavailableError,
  completeCode,
  completeNewPassword,
  getAccessToken,
  getCurrentSession,
  isAuthUnreachable,
  LoginExpiredError,
  onConnectionChange,
  onSessionRestored,
  onSignedOutElsewhere,
  signIn,
  signOut,
  startSessionKeeper,
} from './cognito'
import type { StoredSession } from './cognito'
import { ConnectionNotice } from './ConnectionNotice'
import {
  clearMockSession,
  getMockSessionEmail,
  isMockSupportSession,
  tryMockSignIn,
} from './mockAuth'
import { resetTenantStore } from '../../shared/tenant'
import { resetMotion } from '../../shared/motion/MotionScope'
import { forgetOrderAlerts } from '../../shared/orderAlert/store'
import { setSampleMode } from '../oversikt/sample'
import { clearInsightsCache } from '../statistik/insightsApi'

// Mock-inloggningen (bara i npm run dev) har ingen riktig Cognito-session, så
// den ges ägarrollen (den högsta en restauranganvändare kan ha) för att kunna
// testa hela gränssnittet lokalt. super_user finns inte längre: plattformens
// operatörer arbetar i operatörskonsolen (Booqy Console), inte i den här appen.
// Tomma i produktionsbygget, precis som uppgifterna i mockAuth.ts: identiteten
// kan ändå aldrig aktiveras där (getMockSessionEmail() är DEV-bunden).
const MOCK_SUB = import.meta.env.DEV ? 'mock-dev-sub' : ''
const MOCK_GROUPS = import.meta.env.DEV ? ['owner_user'] : []
// Förhandsvisningen av Booqy-support (support@test.se): rollen är super_user, som i en riktig token.
const mockGroups = () => (isMockSupportSession() ? ['super_user'] : MOCK_GROUPS)

/**
 * Håller hela inloggningsläget för appen: vem som är inloggad, om ett
 * nytt lösenord krävs (Cognitos NEW_PASSWORD_REQUIRED-utmaning), och
 * funktionerna sidorna anropar för att logga in/ut. Wrappas runt hela
 * appen i main.tsx så att useAuth() fungerar överallt.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>(() =>
    getMockSessionEmail() ? 'signed-in' : 'loading',
  )
  const [email, setEmail] = useState<string | null>(() => getMockSessionEmail())
  const [sub, setSub] = useState<string | null>(() =>
    getMockSessionEmail() ? MOCK_SUB : null,
  )
  const [groups, setGroups] = useState<string[]>(() =>
    getMockSessionEmail() ? mockGroups() : [],
  )
  const [hasPendingNewPassword, setHasPendingNewPassword] = useState(false)
  const [hasPendingCode, setHasPendingCode] = useState(false)
  // Utmaningens session + username måste hållas i minnet mellan login-sidan
  // och nytt-lösenord-sidan tills /auth/challenge slutförs.
  const pendingChallenge = useRef<PendingChallenge | null>(null)

  // Ingen kontakt med servern: sessionen finns kvar, appen försöker igen.
  const [connectionLost, setConnectionLost] = useState(isAuthUnreachable)

  // Utan nät hämtar de levande sidorna ingenting, så inget anrop misslyckas: säg det.
  const [offline, setOffline] = useState(() => navigator.onLine === false)
  useEffect(() => {
    const update = () => setOffline(navigator.onLine === false)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])

  const applySession = useCallback((session: StoredSession) => {
    setEmail(session.email)
    setSub(session.sub || null)
    setGroups(session.groups)
    setStatus('signed-in')
  }, [])

  useEffect(() => {
    if (getMockSessionEmail()) return
    let cancelled = false
    const stopKeeper = startSessionKeeper()
    const offConnection = onConnectionChange((lost) => {
      if (!cancelled) setConnectionLost(lost)
    })
    // Kontakten kom tillbaka efter en start utan nät: in i appen direkt.
    const offRestored = onSessionRestored((session) => {
      if (!cancelled) applySession(session)
    })
    getCurrentSession().then(
      (session) => {
        if (cancelled) return
        if (session) applySession(session)
        else setStatus('signed-out')
      },
      (err: unknown) => {
        if (cancelled) return
        // Servern nås inte (t.ex. datorn vaknade före Wi-Fi): kvar i
        // laddningsläget, aldrig inloggningen. Bakgrunden försöker igen.
        if (err instanceof AuthUnavailableError) return
        setStatus('signed-out')
      },
    )
    return () => {
      cancelled = true
      stopKeeper()
      offConnection()
      offRestored()
    }
  }, [applySession])

  const login = useCallback(
    async (loginEmail: string, password: string) => {
      if (tryMockSignIn(loginEmail, password)) {
        resetMotion()
        pendingChallenge.current = null
        setHasPendingNewPassword(false)
        setEmail(loginEmail.trim())
        setSub(MOCK_SUB)
        setGroups(mockGroups())
        setStatus('signed-in')
        return 'ok' as const
      }
      const result = await signIn(loginEmail, password)
      if (result.kind === 'code-required') {
        pendingChallenge.current = result.pending
        setHasPendingCode(true)
        return 'code' as const
      }
      if (result.kind === 'new-password-required') {
        pendingChallenge.current = result.pending
        setEmail(loginEmail.trim())
        setHasPendingNewPassword(true)
        return 'new-password' as const
      }
      resetMotion()
      pendingChallenge.current = null
      setHasPendingNewPassword(false)
      setEmail(result.session.email ?? loginEmail.trim())
      setSub(result.session.sub || null)
      setGroups(result.session.groups)
      setStatus('signed-in')
      return 'ok' as const
    },
    [],
  )

  const finishNewPassword = useCallback(async (newPassword: string) => {
    const pending = pendingChallenge.current
    if (!pending) {
      throw new Error('Inloggningen tog för lång tid. Logga in igen.')
    }
    const session = await completeNewPassword(pending, newPassword)
    resetMotion()
    pendingChallenge.current = null
    setHasPendingNewPassword(false)
    setEmail((prev) => session.email ?? prev)
    setSub(session.sub || null)
    setGroups(session.groups)
    setStatus('signed-in')
  }, [])

  const cancelCode = useCallback(() => {
    pendingChallenge.current = null
    setHasPendingCode(false)
  }, [])

  const finishCode = useCallback(async (code: string) => {
    const pending = pendingChallenge.current
    if (!pending) throw new LoginExpiredError()
    const session = await completeCode(pending, code)
    resetMotion()
    cancelCode()
    applySession(session)
  }, [applySession, cancelCode])

  const forgetUser = useCallback(() => {
    // Nästa inloggning (kanske en annan restaurang) börjar från noll.
    resetTenantStore()
    resetMotion()
    forgetOrderAlerts()
    // Exempeldata och sparad statistik hör till den som loggade ut.
    setSampleMode(false)
    clearInsightsCache()
    cancelCode()
    setHasPendingNewPassword(false)
    setEmail(null)
    setSub(null)
    setGroups([])
    setStatus('signed-out')
  }, [cancelCode])

  const logout = useCallback(() => {
    clearMockSession()
    // Inte väntat på: sidan visar utloggat direkt. Når anropet inte servern
    // loggar cognito.ts ut vid nästa start i stället för att logga in igen.
    void signOut()
    forgetUser()
  }, [forgetUser])

  // Utloggad i en annan flik: visa inloggningen här också.
  useEffect(() => onSignedOutElsewhere(forgetUser), [forgetUser])

  // Access-tokenen, inte ID-tokenen - det är den API:ts authorizer godtar.
  const getToken = useCallback(async () => {
    if (getMockSessionEmail()) return 'mock-dev-token'
    return getAccessToken()
  }, [])

  return (
    <AuthContext.Provider
      value={{
        status,
        email,
        sub,
        groups,
        hasPendingNewPassword,
        hasPendingCode,
        login,
        finishNewPassword,
        finishCode,
        cancelCode,
        logout,
        getToken,
        connectionLost,
      }}
    >
      {children}
      {(connectionLost || offline) && status !== 'signed-out' ? <ConnectionNotice /> : null}
    </AuthContext.Provider>
  )
}
