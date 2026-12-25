import { AuthUnavailableError, getAccessToken, refreshAfterUnauthorized, signOutDisabled } from '../features/auth/cognito'
import { busyEnd, busyStart } from './motion/busy'
import { markPlanPending } from './planPending'
import { markSupportEnded } from './supportEnded'

/**
 * Bas-URL till backend-API:t. VITE_API_BASE_URL sätts i .env lokalt och i
 * .github/config/project.env för deploy - se docs/BACKEND-KOPPLING.md.
 * Så länge den inte är satt kör alla sidor på mockdata i respektive
 * features-mapps data.ts.
 *
 * I det deployade bygget går API:t alltid via /api på appens egen adress
 * (CloudFront skickar vidare till API Gateway). Samma origin är det som gör
 * att inloggningens refresh-token kan ligga i en HttpOnly-cookie, och appen
 * behöver ingen CORS. I `npm run dev` gör vite.config.ts samma sak med sin
 * proxy.
 */
const CONFIGURED_API = import.meta.env.VITE_API_BASE_URL as string | undefined

export const API_BASE_URL: string | undefined = CONFIGURED_API
  ? import.meta.env.PROD
    ? '/api'
    : CONFIGURED_API
  : undefined

export function isApiConfigured(): boolean {
  return Boolean(API_BASE_URL)
}

/**
 * Ett API-fel med statuskoden bevarad, så anropare kan skilja t.ex. 404
 * (finns inte) från 409 (redan finns) istället för att bara läsa text.
 * `message` är API:ts { error: string }-fält när det finns, annars råtext;
 * `code` är API:ts stabila kod (`code`, annars `error` när det är en kod,
 * annars en kod för statusen) och `field` fältet ett valideringsfel gäller.
 * `fromServer` skiljer API:ts råa svar från fel som features redan har
 * översatt till svenska (new ApiError(409, 'Bordet är upptaget.')).
 * Visa aldrig `message` från servern direkt: använd errorText (errors.ts).
 */
export class ApiError extends Error {
  status: number
  code: string
  field?: string
  fromServer: boolean
  /** API Gatewayns request id (svarshuvudet apigw-requestid), för Rapportera till Booqy. */
  requestId?: string
  /** Svarets hela JSON-kropp, för fel som bär mer än en text (t.ex. en lista bokningar). */
  details?: Record<string, unknown>
  /** Sekunder tills ett tak (429) släpper, när svaret säger det (Retry-After eller retryAfter i kroppen). */
  retryAfter?: number

  constructor(
    status: number,
    message: string,
    opts: { code?: string; field?: string; fromServer?: boolean; requestId?: string; details?: Record<string, unknown>; retryAfter?: number } = {},
  ) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = opts.code ?? (CODE.test(message) ? message : statusCode(status))
    this.field = opts.field
    this.fromServer = opts.fromServer ?? false
    if (opts.requestId) this.requestId = opts.requestId
    if (opts.details) this.details = opts.details
    if (opts.retryAfter !== undefined) this.retryAfter = opts.retryAfter
  }
}

/** Ingen kontakt med API:t (offline, DNS, CORS, avbruten anslutning). */
export class NetworkError extends ApiError {
  constructor() {
    super(0, 'Vi når inte Booqy just nu. Kolla att wifi eller mobildata är på och försök igen.', { code: 'network' })
    this.name = 'NetworkError'
  }
}

const CODE = /^[a-z][a-z0-9_]*$/

function statusCode(status: number): string {
  if (status === 0) return 'network'
  if (status === 401) return 'unauthorized'
  if (status === 403) return 'forbidden'
  if (status === 404) return 'not_found'
  if (status === 409) return 'conflict'
  if (status === 413) return 'too_large'
  if (status === 429) return 'too_many_requests'
  if (status >= 500) return 'internal_error'
  return 'invalid_request'
}

const REQUEST_ID = /^[A-Za-z0-9=_.:-]{1,100}$/

/** Anropets id hos API Gateway, så Booqy hittar det i loggarna. */
function requestIdOf(res: Response, body?: { requestId?: unknown }): string | undefined {
  const raw = res.headers?.get?.('apigw-requestid') ?? res.headers?.get?.('x-amzn-requestid')
    ?? (typeof body?.requestId === 'string' ? body.requestId : null)
  return raw && REQUEST_ID.test(raw) ? raw : undefined
}

/** Retry-After i sekunder (kroppens retryAfter om huvudet inte syns i webbläsaren), annars undefined. */
function retryAfterOf(res: Response, body?: { retryAfter?: unknown }): number | undefined {
  const raw = res.headers?.get?.('Retry-After') ?? body?.retryAfter
  if (raw == null || raw === '') return undefined
  const seconds = Number(raw)
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined
}

async function toApiError(res: Response): Promise<ApiError> {
  const text = await res.text().catch(() => '')
  try {
    const body = JSON.parse(text) as { error?: string; message?: string; code?: string; field?: string; requestId?: unknown; retryAfter?: unknown }
    const message = body.error ?? body.message ?? text
    const code = typeof body.code === 'string' && CODE.test(body.code) ? body.code
      : typeof body.error === 'string' && CODE.test(body.error) ? body.error
        // API Gateways eget {"message":"Not Found"}: vägen finns inte (appen och API:t i otakt), inte posten.
        : res.status === 404 && body.error === undefined ? 'route_not_found'
          : statusCode(res.status)
    const details = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : undefined
    return new ApiError(res.status, message, { code, field: body.field, fromServer: true, requestId: requestIdOf(res, body), details, retryAfter: retryAfterOf(res, body) })
  } catch {
    // CloudFront/API Gateway kan svara med HTML eller tom text (502/504).
    return new ApiError(res.status, text || res.statusText, { code: res.status === 404 ? 'route_not_found' : statusCode(res.status), fromServer: true, requestId: requestIdOf(res) })
  }
}

/** 401 `account_disabled`: kontot är avstängt, en ny token hjälper inte. */
async function isAccountDisabled(res: Response): Promise<boolean> {
  try {
    const body = (await res.clone().json()) as { error?: string; code?: string }
    return body.code === 'account_disabled' || body.error === 'account_disabled'
  } catch {
    return false
  }
}

/**
 * Omförsök, så att ett tillfälligt "upptaget" inte blir ett fel för gästen:
 * - 429 utan lång Retry-After = API Gatewayns tak - anropet kördes aldrig,
 *   så alla metoder får försöka igen. Vår egen spärr per gäst (429 med
 *   lång Retry-After) försöks inte om.
 * - Läsningar (GET) försöker också igen vid 502/503/504 och tappad
 *   anslutning. Skrivanrop gör det inte - de kan redan ha gått igenom.
 */
export const RETRY_DELAYS_MS: readonly number[] = import.meta.env.MODE === 'test' ? [0, 0] : [400, 1200]
const MAX_RETRY_AFTER_MS = 3_000

function retryAfterMs(res: Response): number {
  const raw = res.headers?.get?.('Retry-After')
  if (raw == null || raw === '') return 0
  const seconds = Number(raw)
  return Number.isFinite(seconds) ? seconds * 1000 : Number.POSITIVE_INFINITY
}

function worthRetrying(method: string, res: Response): boolean {
  if (res.status === 429) return retryAfterMs(res) <= MAX_RETRY_AFTER_MS
  return method === 'GET' && (res.status === 502 || res.status === 503 || res.status === 504)
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function fetchWithRetry(method: string, send: () => Promise<Response>, retry = true): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const last = !retry || attempt >= RETRY_DELAYS_MS.length
    let res: Response
    try {
      res = await send()
    } catch (err) {
      // Bara en tappad anslutning (TypeError) på en läsning - inte timeout.
      if (last || method !== 'GET' || !(err instanceof TypeError)) throw err
      await wait(RETRY_DELAYS_MS[attempt])
      continue
    }
    if (last || res.ok || !worthRetrying(method, res)) return res
    await wait(Math.max(RETRY_DELAYS_MS[attempt], retryAfterMs(res)))
  }
}

/**
 * Anropar backend med inloggningens access-token i Authorization-headern
 * (API:ts JWT-authorizer validerar access-tokens, inte ID-tokens - se
 * backend-spec:ens 401-beskrivning).
 * Används när sidorna kopplas från mockdata till riktigt API, t.ex.:
 *
 *   const users = await apiFetch<{ items: User[] }>('/list-users')
 *   await apiFetch(`/locations/${id}/menu/items`, {
 *     method: 'POST',
 *     body: JSON.stringify(dish),
 *   })
 */
/**
 * Skickas på window efter varje lyckad skrivning (detail.path), och efter en
 * skrivning som fick 409 (detail.conflict), så att sidorna hämtar det
 * senaste direkt (shared/live.ts) och summor (Statistik, Översikt) räknar
 * om, utan att någon laddar om sidan.
 */
export const DATA_CHANGED_EVENT = 'booqy:data-changed'

/**
 * Skickas på window när API:t svarar 403 `feature_not_in_plan`: Booqy har
 * tagit bort funktionen ur planen sedan restaurangen hämtades. Skalet
 * (AdminLayout) hämtar då restaurangen direkt, så sidan och länkarna
 * försvinner i stället för att felet blir kvar på skärmen.
 */
export const PLAN_CHANGED_EVENT = 'booqy:plan-changed'

/**
 * `quiet`: ett anrop som inte ändrar något på sidorna (Fråga Booqy). Ingen
 * strimma överst, ingen DATA_CHANGED_EVENT (sidorna hämtar inte om) och
 * inget omförsök (ett 429 spenderar inte en plats till i taket).
 */
export type ApiFetchOptions = RequestInit & { quiet?: boolean; timeoutMs?: number }

/** Ett anrop som inte svarar ges upp, annars stannar den levande hämtningen för gott. */
export const DEFAULT_TIMEOUT_MS = 35_000
/** De tätaste hämtningarna (beställningar, bongar, bord). */
export const POLL_TIMEOUT_MS = 10_000

/** En signal per försök: vår tidsgräns eller anroparens avbrott, tills svaret är läst. */
function attemptSignal(ms: number, caller?: AbortSignal | null) {
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, ms)
  const abort = () => controller.abort(caller?.reason)
  if (caller?.aborted) abort()
  else caller?.addEventListener('abort', abort, { once: true })
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    stop() {
      clearTimeout(timer)
      caller?.removeEventListener('abort', abort)
    },
  }
}

export async function apiFetch<T>(
  path: string,
  { quiet = false, timeoutMs = DEFAULT_TIMEOUT_MS, ...options }: ApiFetchOptions = {},
): Promise<T> {
  if (!API_BASE_URL) {
    throw new Error(
      'VITE_API_BASE_URL är inte satt - appen kör på mockdata. Se docs/BACKEND-KOPPLING.md.',
    )
  }
  const method = (options.method ?? 'GET').toUpperCase()
  // Skrivningar syns som en strimma överst (shared/motion/BusyBar) tills de är klara.
  const writing = method !== 'GET' && !quiet
  if (writing) busyStart()
  let attempt: ReturnType<typeof attemptSignal> | undefined
  const send = (token: string | null) => fetchWithRetry(method, () => {
    attempt?.stop()
    attempt = attemptSignal(timeoutMs, options.signal)
    return fetch(`${API_BASE_URL}${path}`, {
      ...options,
      signal: attempt.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...options.headers,
      },
    })
  }, !quiet)
  let res: Response
  let ok = false
  try {
    // Servern nås inte för att förnya tokenen: samma fel som ett tappat
    // anrop, aldrig "utloggad" (sessionen gäller fortfarande).
    let token = await getAccessToken()
    res = await send(token)
    // Ett 401 loggar inte ut direkt: förnya en gång och försök igen. Bara om
    // servern säger att sessionen är slut visas inloggningen (AuthContext).
    if (res.status === 401 && token && !(await isAccountDisabled(res))) {
      const fresh = await refreshAfterUnauthorized(token)
      if (fresh) {
        token = fresh
        res = await send(fresh)
      }
    }
    if (res.status === 401 && token && (await isAccountDisabled(res))) signOutDisabled(token)
    ok = res.ok
  } catch (err) {
    attempt?.stop()
    // fetch() avvisar bara när svaret aldrig kom (offline, tappad anslutning, vår tidsgräns).
    if (attempt?.timedOut() || err instanceof TypeError || err instanceof AuthUnavailableError) throw new NetworkError()
    throw err
  } finally {
    if (writing) busyEnd(ok)
  }
  if (!res.ok) {
    const err = await toApiError(res)
    attempt?.stop()
    if (res.status === 403 && err.code === 'feature_not_in_plan' && typeof window !== 'undefined') {
      markPlanPending()
      window.dispatchEvent(new CustomEvent(PLAN_CHANGED_EVENT, { detail: { path } }))
    }
    // Booqy-supportens pass är slut (servern kollar varje anrop): skärmen "Passet är slut".
    if (res.status === 403 && err.code === 'super_session_ended') markSupportEnded()
    // Någon annan sparade emellan: sidorna hämtar det senaste direkt (shared/live.ts).
    if (writing && res.status === 409 && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(DATA_CHANGED_EVENT, { detail: { path, conflict: true } }))
    }
    throw err
  }
  if (writing && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(DATA_CHANGED_EVENT, { detail: { path } }))
  try {
    if (res.status === 204) return undefined as T
    return (await res.json()) as T
  } catch (err) {
    if (attempt?.timedOut()) throw new NetworkError()
    throw err
  } finally {
    attempt?.stop()
  }
}
