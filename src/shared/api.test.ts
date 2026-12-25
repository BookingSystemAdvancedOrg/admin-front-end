import { afterEach, describe, expect, it, vi } from 'vitest'

const auth = vi.hoisted(() => ({
  AuthUnavailableError: class AuthUnavailableError extends Error {},
  getAccessToken: vi.fn(() => Promise.resolve<string | null>('tok')),
  refreshAfterUnauthorized: vi.fn(() => Promise.resolve<string | null>('tok2')),
  signOutDisabled: vi.fn(),
}))

vi.mock('../features/auth/cognito', () => ({
  AuthUnavailableError: auth.AuthUnavailableError,
  getAccessToken: auth.getAccessToken,
  refreshAfterUnauthorized: auth.refreshAfterUnauthorized,
  signOutDisabled: auth.signOutDisabled,
}))

async function loadApi() {
  vi.resetModules()
  vi.stubEnv('VITE_API_BASE_URL', 'https://api.example.com')
  return import('./api')
}

const json = (code: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status: code, headers: { 'Content-Type': 'application/json', ...headers } })

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  auth.getAccessToken.mockClear()
  auth.refreshAfterUnauthorized.mockClear()
})

describe('apiFetch omförsök', () => {
  it('köksskärmen försöker igen när API:t är tillfälligt upptaget', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json(429, { message: 'Too Many Requests' }))
      .mockResolvedValueOnce(json(503, { error: 'x' }))
      .mockResolvedValueOnce(json(200, { items: [1] }))
    vi.stubGlobal('fetch', fetchMock)
    const { apiFetch } = await loadApi()

    await expect(apiFetch('/locations/l/orders')).resolves.toEqual({ items: [1] })
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer tok')
  })

  it('en statusändring (POST) försöker igen bara vid 429, aldrig vid 503', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json(429, {}))
      .mockResolvedValueOnce(json(503, { error: 'x' }))
    vi.stubGlobal('fetch', fetchMock)
    const { apiFetch } = await loadApi()

    await expect(apiFetch('/x', { method: 'POST', body: '{}' })).rejects.toMatchObject({ status: 503 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})

describe('apiFetch fel', () => {
  it('bär API:ts kod och fält, och servern markeras som källa', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      json(400, { error: 'partySize must be at most 50', code: 'invalid_value', field: 'partySize' })))
    const { apiFetch } = await loadApi()
    await expect(apiFetch('/x', { method: 'POST', body: '{}' })).rejects.toMatchObject({
      status: 400, code: 'invalid_value', field: 'partySize', fromServer: true, message: 'partySize must be at most 50',
    })
  })

  it('en kod i error-fältet är koden; gatewayens text och HTML får statusens kod', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json(409, { error: 'table_taken' }))
      .mockResolvedValueOnce(json(500, { message: 'Internal Server Error' }))
      .mockResolvedValueOnce(new Response('<html>502</html>', { status: 502 }))
    vi.stubGlobal('fetch', fetchMock)
    const { apiFetch } = await loadApi()
    await expect(apiFetch('/x', { method: 'POST' })).rejects.toMatchObject({ code: 'table_taken' })
    await expect(apiFetch('/x', { method: 'POST' })).rejects.toMatchObject({ code: 'internal_error' })
    await expect(apiFetch('/x', { method: 'POST' })).rejects.toMatchObject({ code: 'internal_error', status: 502 })
  })

  it('ett 404 utan error-fält (gatewayens egen väg saknas) är route_not_found, ett 404 från funktionen är not_found', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json(404, { message: 'Not Found' }))
      .mockResolvedValueOnce(new Response('', { status: 404 }))
      .mockResolvedValueOnce(json(404, { error: 'not found', code: 'not_found' }))
    vi.stubGlobal('fetch', fetchMock)
    const { apiFetch } = await loadApi()
    await expect(apiFetch('/x')).rejects.toMatchObject({ code: 'route_not_found', status: 404 })
    await expect(apiFetch('/x')).rejects.toMatchObject({ code: 'route_not_found', status: 404 })
    await expect(apiFetch('/x')).rejects.toMatchObject({ code: 'not_found', status: 404 })
  })

  it('ett tak (429) bär väntetiden från Retry-After eller kroppen, annars ingen', async () => {
    const { apiFetch } = await loadApi()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(429, { error: 'sms_limit' }, { 'Retry-After': '5400' })))
    await expect(apiFetch('/x', { method: 'POST' })).rejects.toMatchObject({ code: 'sms_limit', retryAfter: 5400 })
    // Huvudet syns inte i webbläsaren utan CORS expose: kroppens retryAfter räcker.
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => Promise.resolve(json(429, { error: 'sms_limit', retryAfter: 600 }))))
    await expect(apiFetch('/x', { method: 'POST' })).rejects.toMatchObject({ code: 'sms_limit', retryAfter: 600 })
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => Promise.resolve(json(429, { error: 'sms_limit' }))))
    const err = await apiFetch('/x', { method: 'POST' }).catch((e: unknown) => e)
    expect(err).toMatchObject({ code: 'sms_limit' })
    expect((err as { retryAfter?: number }).retryAfter).toBeUndefined()
  })

  it('ingen anslutning blir ett NetworkError med svensk text', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    const { apiFetch } = await loadApi()
    await expect(apiFetch('/x', { method: 'POST' })).rejects.toMatchObject({
      name: 'NetworkError', code: 'network', message: expect.stringMatching(/^Vi når inte Booqy just nu/),
    })
  })
})

describe('apiFetch och ett 401', () => {
  it('förnyar tokenen en gång och försöker anropet igen, utan att logga ut', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json(401, { message: 'Unauthorized' }))
      .mockResolvedValueOnce(json(200, { ok: true }))
    vi.stubGlobal('fetch', fetchMock)
    const { apiFetch } = await loadApi()

    await expect(apiFetch('/tenant')).resolves.toEqual({ ok: true })
    expect(auth.refreshAfterUnauthorized).toHaveBeenCalledTimes(1)
    expect(auth.refreshAfterUnauthorized).toHaveBeenCalledWith('tok')
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe('Bearer tok2')
  })

  it('försöker bara en gång: ett nytt 401 efter förnyelsen blir felet', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(401, { message: 'Unauthorized' }))
    vi.stubGlobal('fetch', fetchMock)
    const { apiFetch } = await loadApi()

    await expect(apiFetch('/tenant')).rejects.toMatchObject({ status: 401 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(auth.refreshAfterUnauthorized).toHaveBeenCalledTimes(1)
  })

  it('utloggad på riktigt: inget nytt anrop', async () => {
    auth.refreshAfterUnauthorized.mockResolvedValueOnce(null)
    const fetchMock = vi.fn().mockResolvedValue(json(401, { message: 'Unauthorized' }))
    vi.stubGlobal('fetch', fetchMock)
    const { apiFetch } = await loadApi()

    await expect(apiFetch('/tenant')).rejects.toMatchObject({ status: 401 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('ett avstängt konto loggas ut direkt, utan förnyelse och utan nytt anrop', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(401, { error: 'account_disabled' }))
    vi.stubGlobal('fetch', fetchMock)
    const { apiFetch } = await loadApi()

    await expect(apiFetch('/tenant')).rejects.toMatchObject({ status: 401, code: 'account_disabled' })
    expect(auth.signOutDisabled).toHaveBeenCalledTimes(1)
    expect(auth.signOutDisabled).toHaveBeenCalledWith('tok')
    expect(auth.refreshAfterUnauthorized).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('servern nås inte för att förnya: nätverksfel, inte utloggad', async () => {
    auth.getAccessToken.mockRejectedValueOnce(new auth.AuthUnavailableError())
    vi.stubGlobal('fetch', vi.fn())
    const { apiFetch, NetworkError } = await loadApi()

    await expect(apiFetch('/tenant')).rejects.toBeInstanceOf(NetworkError)
  })
})

describe('apiFetch quiet', () => {
  it('ingen strimma, ingen data-changed och inget omförsök (Fråga Booqy)', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json(429, {}, { 'Retry-After': '1' }))
      .mockResolvedValueOnce(json(200, { answer: 1 }))
    vi.stubGlobal('fetch', fetchMock)
    const { apiFetch, DATA_CHANGED_EVENT } = await loadApi()
    const busy = await import('./motion/busy')
    const start = vi.spyOn(busy, 'busyStart')
    const changed = vi.fn()
    window.addEventListener(DATA_CHANGED_EVENT, changed)

    await expect(apiFetch('/x', { method: 'POST', body: '{}', quiet: true })).rejects.toMatchObject({ status: 429 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][1]).not.toHaveProperty('quiet')

    fetchMock.mockReset().mockImplementation(async () => json(200, { answer: 1 }))
    await expect(apiFetch('/x', { method: 'POST', body: '{}', quiet: true })).resolves.toEqual({ answer: 1 })
    expect(start).not.toHaveBeenCalled()
    expect(changed).not.toHaveBeenCalled()

    await apiFetch('/x', { method: 'POST', body: '{}' })
    expect(start).toHaveBeenCalledTimes(1)
    expect(changed).toHaveBeenCalledTimes(1)
    window.removeEventListener(DATA_CHANGED_EVENT, changed)
  })
})

describe('apiFetch och planen', () => {
  it('säger till skalet när en funktion inte längre ingår i planen (403 feature_not_in_plan)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(403, { error: 'feature_not_in_plan' })))
    const { apiFetch, PLAN_CHANGED_EVENT } = await loadApi()
    const heard = vi.fn()
    window.addEventListener(PLAN_CHANGED_EVENT, heard)
    await expect(apiFetch('/locations/l/reservations')).rejects.toMatchObject({ status: 403, code: 'feature_not_in_plan' })
    window.removeEventListener(PLAN_CHANGED_EVENT, heard)
    expect(heard).toHaveBeenCalledTimes(1)
    // Samma modulinstans som api.ts fick efter resetModules.
    const { isPlanPending, resetPlanPending } = await import('./planPending')
    expect(isPlanPending()).toBe(true)
    resetPlanPending()
  })

  it('ett annat 403 säger ingenting om planen', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(403, { error: 'no_access' })))
    const { apiFetch, PLAN_CHANGED_EVENT } = await loadApi()
    const heard = vi.fn()
    window.addEventListener(PLAN_CHANGED_EVENT, heard)
    await expect(apiFetch('/locations/l/reservations')).rejects.toMatchObject({ status: 403 })
    window.removeEventListener(PLAN_CHANGED_EVENT, heard)
    expect(heard).not.toHaveBeenCalled()
    const { isPlanPending } = await import('./planPending')
    expect(isPlanPending()).toBe(false)
  })
})

describe('Booqy-support: passet är slut', () => {
  it('super_session_ended på ett anrop markerar passet som slut, super_forbidden gör det inte', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(403, { error: 'x', code: 'super_forbidden' })))
    const { apiFetch } = await loadApi()
    const ended = await import('./supportEnded')
    ended.resetSupportEnded()
    await expect(apiFetch('/tenant/billing')).rejects.toMatchObject({ status: 403 })
    expect(ended.supportEnded()).toBe(false)

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(403, { error: 'x', code: 'super_session_ended' })))
    await expect(apiFetch('/tenant')).rejects.toMatchObject({ status: 403 })
    expect(ended.supportEnded()).toBe(true)
    ended.resetSupportEnded()
  })
})

describe('apiFetch tidsgräns', () => {
  afterEach(() => vi.useRealTimers())
  /** Ett svar som aldrig kommer, men avbryts av signalen som riktiga fetch. */
  const hang = (_url: string, init: RequestInit) => new Promise<Response>((_, reject) => {
    init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
  })
  /** Ett svar vars kropp stannar halvvägs. */
  const stall = async (_url: string, init: RequestInit) => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"items":'))
      init.signal?.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError')))
    },
  }), { status: 200 })
  const settled = (p: Promise<unknown>) => {
    const state: { error?: unknown; done: boolean } = { done: false }
    p.then(() => { state.done = true }, (error: unknown) => Object.assign(state, { done: true, error }))
    return state
  }

  it('en hämtning som aldrig får svar ges upp efter sin tid, och nästa går ut', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn(hang)
    vi.stubGlobal('fetch', fetchMock)
    const { apiFetch, NetworkError, POLL_TIMEOUT_MS } = await loadApi()
    const first = settled(apiFetch('/locations/l/orders', { timeoutMs: POLL_TIMEOUT_MS }))
    await vi.advanceTimersByTimeAsync(9_999)
    expect(first.done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(first.error).toBeInstanceOf(NetworkError)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    fetchMock.mockImplementationOnce(async () => json(200, { orders: [] }))
    await expect(apiFetch('/locations/l/orders', { timeoutMs: POLL_TIMEOUT_MS })).resolves.toEqual({ orders: [] })
  })

  it('allt annat har 35 sekunder, och en skrivning som fått tidsgräns skickas en gång', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn(hang)
    vi.stubGlobal('fetch', fetchMock)
    const { apiFetch, NetworkError } = await loadApi()
    const post = settled(apiFetch('/x', { method: 'POST', body: '{}' }))
    await vi.advanceTimersByTimeAsync(34_999)
    expect(post.done).toBe(false)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(post.error).toBeInstanceOf(NetworkError)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('ett svar vars kropp stannar ges också upp', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn(stall))
    const { apiFetch, NetworkError } = await loadApi()
    const read = settled(apiFetch('/x', { timeoutMs: 10_000 }))
    await vi.advanceTimersByTimeAsync(10_000)
    expect(read.error).toBeInstanceOf(NetworkError)
  })

  it('anroparens avbrott är inget nätverksfel', async () => {
    vi.stubGlobal('fetch', vi.fn(hang))
    const { apiFetch, NetworkError } = await loadApi()
    const caller = new AbortController()
    const call = apiFetch('/x', { signal: caller.signal }).catch((e: unknown) => e)
    await new Promise((resolve) => setTimeout(resolve, 0))
    caller.abort()
    const err = await call
    expect(err).not.toBeInstanceOf(NetworkError)
    expect((err as Error).name).toBe('AbortError')
  })
})
