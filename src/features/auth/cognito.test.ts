import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../shared/api', () => ({ API_BASE_URL: 'https://api.test' }))

function makeIdToken(payload: Record<string, unknown>): string {
  const header = btoa(JSON.stringify({ alg: 'none', typ: 'JWT' }))
  const body = btoa(JSON.stringify(payload))
  return `${header}.${body}.signature`
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

const idToken = makeIdToken({
  sub: 'user-sub-1',
  email: 'anna@kallarestaurang.se',
  'cognito:groups': ['owner_user'],
})

describe('cognito.ts (backend /auth/* client)', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.stubGlobal('fetch', vi.fn())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('signIn posts { username, password } to /auth/login', async () => {
    const { signIn } = await import('./cognito')
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse(200, {
        status: 'authenticated',
        authenticationResult: {
          AccessToken: 'access',
          IdToken: idToken,
          RefreshToken: 'refresh',
          ExpiresIn: 3600,
          TokenType: 'Bearer',
        },
      }),
    )

    const result = await signIn(' anna@kallarestaurang.se ', 'pw')

    expect(fetch).toHaveBeenCalledWith(
      'https://api.test/auth/login',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
        headers: expect.objectContaining({ 'X-Booqy-Session': 'cookie' }),
        body: JSON.stringify({
          username: 'anna@kallarestaurang.se',
          password: 'pw',
        }),
      }),
    )
    expect(result.kind).toBe('success')
    if (result.kind === 'success') {
      expect(result.session.email).toBe('anna@kallarestaurang.se')
      expect(result.session.sub).toBe('user-sub-1')
      expect(result.session.groups).toEqual(['owner_user'])
    }
  })

  it('signIn surfaces a NEW_PASSWORD_REQUIRED challenge, falling back to the login username', async () => {
    const { signIn } = await import('./cognito')
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse(200, {
        status: 'challenge',
        challengeName: 'NEW_PASSWORD_REQUIRED',
        challengeParameters: {},
        session: 'challenge-session',
        // challengeUsername intentionally absent
      }),
    )

    const result = await signIn('anna@kallarestaurang.se', 'temp-pw')

    expect(result.kind).toBe('new-password-required')
    if (result.kind === 'new-password-required') {
      expect(result.pending).toEqual({
        challengeName: 'NEW_PASSWORD_REQUIRED',
        session: 'challenge-session',
        username: 'anna@kallarestaurang.se',
      })
    }
  })

  it('signIn maps a 401 to a Swedish "wrong credentials" message', async () => {
    const { signIn } = await import('./cognito')
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse(401, { error: 'invalid username or password' }),
    )

    await expect(signIn('anna@kallarestaurang.se', 'wrong')).rejects.toThrow(
      'E-postadressen eller lösenordet stämmer inte.',
    )
  })

  it('signIn maps a network/CORS failure to a friendly message instead of "Failed to fetch"', async () => {
    const { signIn } = await import('./cognito')
    vi.mocked(fetch).mockRejectedValue(new TypeError('Failed to fetch'))

    await expect(signIn('anna@kallarestaurang.se', 'pw')).rejects.toThrow(
      'Vi når inte inloggningen just nu',
    )
  })

  it('getCurrentSession asks the server (cookie) and is signed out on 401', async () => {
    const { getCurrentSession } = await import('./cognito')
    vi.mocked(fetch).mockResolvedValue(jsonResponse(401, { error: 'not signed in' }))

    await expect(getCurrentSession()).resolves.toBeNull()
    expect(fetch).toHaveBeenCalledWith(
      'https://api.test/auth/refresh',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
        headers: expect.objectContaining({ 'X-Booqy-Session': 'cookie' }),
        body: '{}',
      }),
    )
  })

  it('getCurrentSession returns the in-memory session without refreshing when still valid', async () => {
    const { signIn, getCurrentSession } = await import('./cognito')
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse(200, {
        status: 'authenticated',
        authenticationResult: { AccessToken: 'access', IdToken: idToken, ExpiresIn: 3600, TokenType: 'Bearer' },
      }),
    )
    await signIn('anna@kallarestaurang.se', 'pw')
    vi.mocked(fetch).mockClear()

    const session = await getCurrentSession()

    expect(fetch).not.toHaveBeenCalled()
    expect(session?.idToken).toBe(idToken)
  })

  it('never writes anything about the session to web storage', async () => {
    const { signIn, getCurrentSession } = await import('./cognito')
    vi.mocked(fetch).mockImplementation(async () =>
      jsonResponse(200, {
        status: 'authenticated',
        authenticationResult: {
          AccessToken: 'access',
          IdToken: idToken,
          // An old API answering with the token in the body: still not stored.
          RefreshToken: 'refresh',
          ExpiresIn: -10,
          TokenType: 'Bearer',
        },
      }),
    )
    const setItem = vi.spyOn(Storage.prototype, 'setItem')

    const result = await signIn('anna@kallarestaurang.se', 'pw')
    await getCurrentSession()

    expect(setItem).not.toHaveBeenCalled()
    expect(result.kind === 'success' && result.session.refreshToken).toBeNull()
    expect(localStorage.length).toBe(0)
    expect(sessionStorage.length).toBe(0)
    setItem.mockRestore()
  })

  it('removes a session an older version left in localStorage', async () => {
    localStorage.setItem('admin-auth-session', JSON.stringify({ refreshToken: 'old' }))
    await import('./cognito')
    expect(localStorage.getItem('admin-auth-session')).toBeNull()
  })

  it('refreshes an expired access token through the cookie', async () => {
    const { signIn, getCurrentSession } = await import('./cognito')
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse(200, {
        status: 'authenticated',
        authenticationResult: { AccessToken: 'access', IdToken: idToken, ExpiresIn: -10, TokenType: 'Bearer' },
      }),
    )
    await signIn('anna@kallarestaurang.se', 'pw')
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse(200, {
        status: 'authenticated',
        authenticationResult: { AccessToken: 'new-access', IdToken: idToken, ExpiresIn: 3600, TokenType: 'Bearer' },
      }),
    )

    const session = await getCurrentSession()

    expect(fetch).toHaveBeenLastCalledWith('https://api.test/auth/refresh', expect.objectContaining({ body: '{}' }))
    expect(session?.accessToken).toBe('new-access')
  })

  it('shares one refresh between concurrent callers (rotation-safe)', async () => {
    const { getAccessToken } = await import('./cognito')
    let resolve!: (r: Response) => void
    vi.mocked(fetch).mockReturnValue(new Promise<Response>((r) => (resolve = r)))

    const a = getAccessToken()
    const b = getAccessToken()
    resolve(
      jsonResponse(200, {
        status: 'authenticated',
        authenticationResult: { AccessToken: 'one', IdToken: idToken, ExpiresIn: 3600, TokenType: 'Bearer' },
      }),
    )

    await expect(Promise.all([a, b])).resolves.toEqual(['one', 'one'])
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('signOut forgets the tokens and asks the server to revoke the cookie', async () => {
    const { signIn, signOut, getAccessToken } = await import('./cognito')
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse(200, {
        status: 'authenticated',
        authenticationResult: { AccessToken: 'access', IdToken: idToken, ExpiresIn: 3600, TokenType: 'Bearer' },
      }),
    )
    await signIn('anna@kallarestaurang.se', 'pw')
    vi.mocked(fetch).mockResolvedValue(jsonResponse(200, { status: 'signed_out' }))

    await signOut()

    expect(fetch).toHaveBeenCalledWith(
      'https://api.test/auth/logout',
      expect.objectContaining({ method: 'POST', headers: expect.objectContaining({ 'X-Booqy-Session': 'cookie' }) }),
    )
    vi.mocked(fetch).mockResolvedValue(jsonResponse(401, { error: 'not signed in' }))
    await expect(getAccessToken()).resolves.toBeNull()
  })

  it('a refresh still in flight when signing out cannot sign the user back in', async () => {
    const { getCurrentSession, signOut } = await import('./cognito')
    let resolveRefresh!: (r: Response) => void
    vi.mocked(fetch).mockImplementation((url) =>
      String(url).endsWith('/auth/refresh')
        ? new Promise<Response>((r) => (resolveRefresh = r))
        : Promise.resolve(jsonResponse(200, { status: 'signed_out' })),
    )

    const pending = getCurrentSession()
    const out = signOut()
    resolveRefresh(
      jsonResponse(200, {
        status: 'authenticated',
        authenticationResult: { AccessToken: 'late', IdToken: idToken, ExpiresIn: 3600, TokenType: 'Bearer' },
      }),
    )

    await expect(pending).resolves.toBeNull()
    await expect(out).resolves.toBe(true)
    // The logout call went out after the refresh finished.
    const calls = vi.mocked(fetch).mock.calls.map((c) => String(c[0]))
    expect(calls).toEqual(['https://api.test/auth/refresh', 'https://api.test/auth/logout'])
  })

  it('a logout that cannot reach the server finishes on the next start instead of signing back in', async () => {
    const { signOut } = await import('./cognito')
    vi.mocked(fetch).mockRejectedValue(new TypeError('Failed to fetch'))

    await expect(signOut()).resolves.toBe(false)
    expect(localStorage.getItem('booqy-logout-pending')).toBe('1')

    vi.resetModules()
    vi.mocked(fetch).mockReset()
    vi.mocked(fetch).mockResolvedValue(jsonResponse(200, { status: 'signed_out' }))
    const fresh = await import('./cognito')

    await expect(fresh.getCurrentSession()).resolves.toBeNull()
    expect(vi.mocked(fetch).mock.calls.map((c) => String(c[0]))).toEqual(['https://api.test/auth/logout'])
    expect(localStorage.getItem('booqy-logout-pending')).toBeNull()
  })

  it('a fresh login drops a logout that never reached the server, so the next start keeps the new session', async () => {
    const { signIn, signOut } = await import('./cognito')
    vi.mocked(fetch).mockRejectedValue(new TypeError('Failed to fetch'))
    await expect(signOut()).resolves.toBe(false)
    expect(localStorage.getItem('booqy-logout-pending')).toBe('1')

    vi.mocked(fetch).mockReset()
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse(200, {
        status: 'authenticated',
        authenticationResult: { AccessToken: 'access', IdToken: idToken, ExpiresIn: 3600, TokenType: 'Bearer' },
      }),
    )
    await signIn('anna@kallarestaurang.se', 'pw')
    expect(localStorage.getItem('booqy-logout-pending')).toBeNull()

    vi.resetModules()
    vi.mocked(fetch).mockReset()
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse(200, {
        status: 'authenticated',
        authenticationResult: { AccessToken: 'again', IdToken: idToken, ExpiresIn: 3600, TokenType: 'Bearer' },
      }),
    )
    const fresh = await import('./cognito')
    await expect(fresh.getAccessToken()).resolves.toBe('again')
    expect(vi.mocked(fetch).mock.calls.map((c) => String(c[0]))).toEqual(['https://api.test/auth/refresh'])
  })

  it('a login that finishes while a failing logout is still running keeps its session', async () => {
    const { signIn, signOut, getAccessToken } = await import('./cognito')
    let failLogout!: () => void
    vi.mocked(fetch).mockImplementation((url) =>
      String(url).endsWith('/auth/logout')
        ? new Promise<Response>((_, reject) => (failLogout = () => reject(new TypeError('Failed to fetch'))))
        : Promise.resolve(
            jsonResponse(200, {
              status: 'authenticated',
              authenticationResult: { AccessToken: 'new', IdToken: idToken, ExpiresIn: 3600, TokenType: 'Bearer' },
            }),
          ),
    )
    const out = signOut()
    await signIn('anna@kallarestaurang.se', 'pw')
    failLogout()
    await expect(out).resolves.toBe(false)
    // Inget andra utloggningsförsök efter inloggningen: den nya cookien får vara kvar.
    expect(vi.mocked(fetch).mock.calls.filter((c) => String(c[0]).endsWith('/auth/logout'))).toHaveLength(1)
    expect(localStorage.getItem('booqy-logout-pending')).toBeNull()
    await expect(getAccessToken()).resolves.toBe('new')
  })

  it('a login that finishes while logout waits on a refresh sends no logout', async () => {
    const { signIn, signOut, getCurrentSession, getAccessToken } = await import('./cognito')
    const auth = (access: string, expiresIn: number) =>
      jsonResponse(200, {
        status: 'authenticated',
        authenticationResult: { AccessToken: access, IdToken: idToken, ExpiresIn: expiresIn, TokenType: 'Bearer' },
      })
    vi.mocked(fetch).mockResolvedValue(auth('old', -10))
    await signIn('anna@kallarestaurang.se', 'pw')
    let finishRefresh!: () => void
    vi.mocked(fetch).mockImplementation((url) =>
      String(url).endsWith('/auth/refresh')
        ? new Promise<Response>((resolve) => (finishRefresh = () => resolve(jsonResponse(401, { error: 'x' }))))
        : Promise.resolve(auth('new', 3600)),
    )
    const refresh = getCurrentSession()
    await new Promise((r) => setTimeout(r, 0))
    const out = signOut()
    await signIn('anna@kallarestaurang.se', 'pw')
    finishRefresh()
    await refresh
    await expect(out).resolves.toBe(false)
    expect(vi.mocked(fetch).mock.calls.filter((c) => String(c[0]).endsWith('/auth/logout'))).toHaveLength(0)
    await expect(getAccessToken()).resolves.toBe('new')
  })

  it('getCurrentSession clears the session when refresh fails', async () => {
    const { signIn, getCurrentSession, getIdToken, getAccessToken } =
      await import('./cognito')
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse(200, {
        status: 'authenticated',
        authenticationResult: { AccessToken: 'access', IdToken: idToken, ExpiresIn: -10, TokenType: 'Bearer' },
      }),
    )
    await signIn('anna@kallarestaurang.se', 'pw')

    vi.mocked(fetch).mockResolvedValue(jsonResponse(401, { error: 'invalid refresh token' }))

    const session = await getCurrentSession()
    expect(session).toBeNull()
    await expect(getIdToken()).resolves.toBeNull()
    await expect(getAccessToken()).resolves.toBeNull()
  })
})

describe('staying signed in (transient failures, proactive refresh)', () => {
  const authenticated = (access: string, expiresIn = 3600) =>
    jsonResponse(200, {
      status: 'authenticated',
      authenticationResult: { AccessToken: access, IdToken: idToken, ExpiresIn: expiresIn, TokenType: 'Bearer' },
    })
  const refreshCalls = () =>
    vi.mocked(fetch).mock.calls.filter((c) => String(c[0]).endsWith('/auth/refresh')).length

  beforeEach(() => {
    localStorage.clear()
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn())
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  async function signedInWithExpiredToken() {
    const mod = await import('./cognito')
    vi.mocked(fetch).mockResolvedValue(authenticated('old', -10))
    await mod.signIn('anna@kallarestaurang.se', 'pw')
    vi.mocked(fetch).mockReset()
    return mod
  }

  it('a network error keeps the session: unreachable, never signed out', async () => {
    const mod = await signedInWithExpiredToken()
    const signedOut = vi.fn()
    mod.onSignedOutElsewhere(signedOut)
    vi.mocked(fetch).mockRejectedValue(new TypeError('Failed to fetch'))

    const result = mod.getCurrentSession()
    const settled = expect(result).rejects.toBeInstanceOf(mod.AuthUnavailableError)
    await vi.advanceTimersByTimeAsync(10_000)
    await settled

    expect(mod.isAuthUnreachable()).toBe(true)
    expect(signedOut).not.toHaveBeenCalled()
  })

  it.each([500, 502, 503, 504, 429, 404])('a %i from /auth/refresh is transient, not a sign-out', async (status) => {
    const mod = await signedInWithExpiredToken()
    vi.mocked(fetch).mockResolvedValue(jsonResponse(status, { error: 'x' }))

    const settled = expect(mod.getCurrentSession()).rejects.toBeInstanceOf(mod.AuthUnavailableError)
    await vi.advanceTimersByTimeAsync(10_000)
    await settled
    expect(mod.isAuthUnreachable()).toBe(true)
  })

  it.each([400, 401, 403])('a %i from /auth/refresh signs out and tells the app', async (status) => {
    const mod = await signedInWithExpiredToken()
    const signedOut = vi.fn()
    mod.onSignedOutElsewhere(signedOut)
    vi.mocked(fetch).mockResolvedValue(jsonResponse(status, { error: 'not signed in' }))

    await expect(mod.getCurrentSession()).resolves.toBeNull()
    expect(signedOut).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('retries quickly, inside the rotation grace period, when a refresh response is lost', async () => {
    const mod = await signedInWithExpiredToken()
    vi.mocked(fetch)
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(authenticated('new'))
    const started = Date.now()

    const result = mod.getCurrentSession()
    await vi.advanceTimersByTimeAsync(mod.REFRESH_RETRY_DELAYS_MS[0])
    const session = await result

    expect(session?.accessToken).toBe('new')
    expect(refreshCalls()).toBe(2)
    // Cognito's retry_grace_period_seconds is 60; the first retry lands well inside it.
    expect(Date.now() - started).toBeLessThan(10_000)
    expect(mod.isAuthUnreachable()).toBe(false)
  })

  it('logging out during the in-lock retries marks the logout at once and does not wait for the backoff', async () => {
    const mod = await signedInWithExpiredToken()
    vi.mocked(fetch).mockRejectedValue(new TypeError('Failed to fetch'))

    const refresh = mod.getCurrentSession()
    await vi.advanceTimersByTimeAsync(0)
    expect(refreshCalls()).toBe(1)

    const out = mod.signOut()
    // The marker is there before anything is awaited: quitting now still logs out on the next start.
    expect(localStorage.getItem('booqy-logout-pending')).toBe('1')
    await vi.advanceTimersByTimeAsync(0)

    await expect(refresh).resolves.toBeNull()
    await expect(out).resolves.toBe(false)
    // No retry after the logout: only the first refresh, then the two logout tries.
    expect(refreshCalls()).toBe(1)
    expect(localStorage.getItem('booqy-logout-pending')).toBe('1')
  })

  it('refreshes in the background a few minutes before the access token expires', async () => {
    const mod = await import('./cognito')
    const stop = mod.startSessionKeeper()
    vi.mocked(fetch).mockResolvedValue(authenticated('first'))
    await mod.signIn('anna@kallarestaurang.se', 'pw')
    vi.mocked(fetch).mockReset()
    vi.mocked(fetch).mockResolvedValue(authenticated('second'))

    await vi.advanceTimersByTimeAsync(3600_000 - mod.REFRESH_AHEAD_MS - 1_000)
    expect(refreshCalls()).toBe(0)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(refreshCalls()).toBe(1)
    await expect(mod.getAccessToken()).resolves.toBe('second')
    stop()
  })

  it('keeps retrying in the background and restores the session when the network is back', async () => {
    const mod = await import('./cognito')
    const stop = mod.startSessionKeeper()
    const restored = vi.fn()
    mod.onSessionRestored(restored)
    vi.mocked(fetch).mockRejectedValue(new TypeError('Failed to fetch'))

    // App start before Wi-Fi is up.
    const first = expect(mod.getCurrentSession()).rejects.toBeInstanceOf(mod.AuthUnavailableError)
    await vi.advanceTimersByTimeAsync(10_000)
    await first
    expect(mod.isAuthUnreachable()).toBe(true)

    vi.mocked(fetch).mockResolvedValue(authenticated('back'))
    window.dispatchEvent(new Event('online'))
    await vi.advanceTimersByTimeAsync(0)

    expect(restored).toHaveBeenCalledWith(expect.objectContaining({ accessToken: 'back' }))
    expect(mod.isAuthUnreachable()).toBe(false)
    stop()
  })

  it('after an API 401 it refreshes once even though the token looked valid', async () => {
    const mod = await import('./cognito')
    vi.mocked(fetch).mockResolvedValue(authenticated('stale'))
    await mod.signIn('anna@kallarestaurang.se', 'pw')
    vi.mocked(fetch).mockReset()
    vi.mocked(fetch).mockResolvedValue(authenticated('fresh'))

    await expect(mod.refreshAfterUnauthorized('stale')).resolves.toBe('fresh')
    expect(refreshCalls()).toBe(1)
    // A second caller that used the stale token reuses the fresh one.
    await expect(mod.refreshAfterUnauthorized('stale')).resolves.toBe('fresh')
    expect(refreshCalls()).toBe(1)
  })

  it('a refresh whose body stalls is given up, so the calls waiting for it go on', async () => {
    const mod = await signedInWithExpiredToken()
    vi.mocked(fetch).mockImplementationOnce(async (_url, init) => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"status":'))
        init?.signal?.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError')))
      },
    }), { status: 200 }))
    vi.mocked(fetch).mockResolvedValue(authenticated('new'))
    let token: string | null = null
    void mod.getAccessToken().then((t) => { token = t })
    await vi.advanceTimersByTimeAsync(20_000)
    expect(token).toBe('new')
  })

  it('a disabled account signs out, but a late answer to the previous login does not touch the new one', async () => {
    const mod = await import('./cognito')
    vi.mocked(fetch).mockResolvedValue(authenticated('second'))
    await mod.signIn('anna@kallarestaurang.se', 'pw')
    const signedOut = vi.fn()
    mod.onSignedOutElsewhere(signedOut)

    mod.signOutDisabled('first')
    expect(signedOut).not.toHaveBeenCalled()
    expect(mod.accountDisabled()).toBe(false)
    await expect(mod.getAccessToken()).resolves.toBe('second')

    mod.signOutDisabled('second')
    expect(signedOut).toHaveBeenCalledTimes(1)
    expect(mod.accountDisabled()).toBe(true)
    expect(refreshCalls()).toBe(0)
  })
})

describe('forgot password (backend /auth/forgot-password and /auth/reset-password)', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    vi.resetModules()
  })

  it('asks for the reset email with the trimmed address', async () => {
    const { requestPasswordReset } = await import('./cognito')
    vi.mocked(fetch).mockResolvedValue(jsonResponse(202, { status: 'sent' }))

    await requestPasswordReset('  anna@kallarestaurang.se ')

    expect(fetch).toHaveBeenCalledWith(
      'https://api.test/auth/forgot-password',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ username: 'anna@kallarestaurang.se' }),
      }),
    )
  })

  it('sends the code without spaces with the new password', async () => {
    const { confirmPasswordReset } = await import('./cognito')
    vi.mocked(fetch).mockResolvedValue(jsonResponse(200, { status: 'reset' }))

    await confirmPasswordReset('anna@kallarestaurang.se', '123 456', ' Nytt-Lösen1 ')

    expect(fetch).toHaveBeenCalledWith(
      'https://api.test/auth/reset-password',
      expect.objectContaining({
        body: JSON.stringify({
          username: 'anna@kallarestaurang.se',
          code: '123456',
          newPassword: ' Nytt-Lösen1 ',
        }),
      }),
    )
  })

  it.each([
    [400, 'invalid code', /fungerar inte längre/, true],
    [400, 'code expired', /gått ut/, true],
    [400, 'invalid reset request', /passar inte ihop med kontot/, true],
    [400, 'password does not meet requirements', /följer inte reglerna/, false],
    [400, 'username must be an email address', /namn@restaurang\.se/, false],
    [403, 'account_disabled', /avstängt/, false],
    [429, 'too many attempts', /för många försök/, false],
    [502, 'authentication service unavailable', /svarar inte just nu/, false],
  ])('turns %i %s into a Swedish message', async (status, code, text, needsNewLink) => {
    const { PasswordResetError, confirmPasswordReset } = await import('./cognito')
    vi.mocked(fetch).mockResolvedValue(jsonResponse(status, { error: code }))

    const error = await confirmPasswordReset('a@b.se', '123456', 'Aa1!aaaa').catch((e: unknown) => e)

    expect(error).toBeInstanceOf(PasswordResetError)
    expect((error as Error).message).toMatch(text)
    expect((error as InstanceType<typeof PasswordResetError>).needsNewLink).toBe(needsNewLink)
  })

  it('says so when the service cannot be reached', async () => {
    const { requestPasswordReset } = await import('./cognito')
    vi.mocked(fetch).mockRejectedValue(new TypeError('Failed to fetch'))

    await expect(requestPasswordReset('a@b.se')).rejects.toThrow('Vi når inte inloggningen just nu')
  })

  it('points a sign-in that needs a reset to "Glömt lösenordet?"', async () => {
    const { signIn } = await import('./cognito')
    vi.mocked(fetch).mockResolvedValue(jsonResponse(403, { error: 'password reset required' }))

    await expect(signIn('a@b.se', 'pw')).rejects.toThrow('Glömt lösenordet?')
  })

  it('explains a disabled account in Swedish', async () => {
    const { signIn } = await import('./cognito')
    vi.mocked(fetch).mockResolvedValue(jsonResponse(403, { error: 'account_disabled' }))

    await expect(signIn('a@b.se', 'pw')).rejects.toThrow('Ditt konto är avstängt')
  })

  it('says who acts when the temporary password has expired', async () => {
    const { signIn } = await import('./cognito')
    vi.mocked(fetch).mockResolvedValue(jsonResponse(401, { error: 'invalid username or password', code: 'invite_expired' }))

    await expect(signIn('anna@kallarestaurang.se', 'pw')).rejects.toThrow(
      'Det tillfälliga lösenordet har gått ut. Be restaurangens ägare trycka Skicka igen under Personal. Är du ägare, kontakta Booqy: support@ithjalparna.se.',
    )
  })
})
