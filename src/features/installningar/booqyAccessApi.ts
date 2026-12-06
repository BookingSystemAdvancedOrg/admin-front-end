import { apiFetch, isApiConfigured } from '../../shared/api'

/**
 * Booqy-åtkomst: vem hos Booqy som har tillgång till restaurangen, vilka pass
 * som är öppna och vad som gjorts (GET /tenant/booqy-access, ägare och
 * Booqy-support). Utan API (lokal utveckling) visas exempeldata.
 */

export interface BooqyGrant {
  name: string
  grantedAt: string
}
export interface BooqySession {
  name: string
  reason: string
  openedAt: string
  expiresAt: string
}
export interface BooqyLogEntry {
  at: string
  name: string
  reason: string
  method: string
  routeKey: string
  path: string
  outcome: string
}
export interface BooqyAccess {
  grants: BooqyGrant[]
  sessions: BooqySession[]
  log: BooqyLogEntry[]
}

function mockAccess(): BooqyAccess {
  const now = Date.now()
  const iso = (ms: number) => new Date(now + ms).toISOString()
  return {
    grants: [{ name: 'Anna Support', grantedAt: iso(-30 * 24 * 3600e3) }],
    sessions: [{ name: 'Anna Support', reason: 'Hjälp med öppettider', openedAt: iso(-20 * 60e3), expiresAt: iso(3 * 3600e3) }],
    log: [
      { at: iso(-12 * 60e3), name: 'Anna Support', reason: 'Hjälp med öppettider', method: 'PUT', routeKey: 'PUT /locations/{locationId}', path: '/locations/demo', outcome: 'allowed' },
      { at: iso(-18 * 60e3), name: 'Anna Support', reason: 'Hjälp med öppettider', method: 'GET', routeKey: 'GET /locations/{locationId}', path: '/locations/demo', outcome: 'allowed' },
      { at: iso(-19 * 60e3), name: 'Anna Support', reason: 'Hjälp med öppettider', method: 'GET', routeKey: 'GET /tenant/billing', path: '/tenant/billing', outcome: 'denied' },
    ],
  }
}

function list<T>(v: T[] | undefined | null): T[] {
  return Array.isArray(v) ? v : []
}

export async function getBooqyAccess(): Promise<BooqyAccess> {
  if (!isApiConfigured()) return mockAccess()
  const res = await apiFetch<Partial<BooqyAccess>>('/tenant/booqy-access')
  return { grants: list(res.grants), sessions: list(res.sessions), log: list(res.log) }
}
