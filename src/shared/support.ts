import { useSyncExternalStore } from 'react'
import { getTenantState, subscribeTenant } from './tenant'
import type { Tenant } from './tenant'

/**
 * Booqy-support: Booqys personal inne hos en restaurang (application
 * docs/SUPER-ACCESS.md). Kan allt en ägare kan utom pengar, andra
 * användares konton och juridiken. Servern är facit (den svarar 403
 * `super_forbidden`, och tar bort varje beloppsfält ur svaren); här döljs det
 * som ändå inte går, och inget som saknas visas som 0 kr eller NaN.
 *
 * Flaggan kommer från GET /tenant: `support: {name, expiresAt}` finns bara
 * för supportanvändaren (rollen är då "owner_user"). Alla sidor frågar
 * useSupport() / isSupportNow() här, inget annat ställe avgör det.
 */

export interface SupportInfo {
  name: string | null
  expiresAt: string | null
}

export function supportOf(tenant: Pick<Tenant, 'support'> | null | undefined): SupportInfo | null {
  return tenant?.support ?? null
}

/** Är den inloggade Booqy-support? Läser bara det som redan är laddat. */
export function useSupport(): SupportInfo | null {
  return useSyncExternalStore(
    subscribeTenant,
    () => supportOf(getTenantState().tenant),
    () => null,
  )
}

/** Samma fråga utanför React (API-klienter som bygger en request). */
export function isSupportNow(): boolean {
  return supportOf(getTenantState().tenant) !== null
}

/** Sidor som supportanvändaren inte har: adressen leder till startsidan. */
const HIDDEN_PAGES = ['/presentkort', '/personalliggare', '/avtal', '/personal', '/settings/payments', '/konto']

/** Grenar i Inställningar som handlar om pengar, konton eller juridik. */
export const SUPPORT_HIDDEN_BRANCHES = [
  'abonnemang',
  'betalningar',
  'bokforing',
  'statistik',
  'behorighet',
  'avbokning',
] as const

/** Får supportanvändaren öppna sidan? */
export function supportAllowsPath(pathname: string): boolean {
  return !HIDDEN_PAGES.some((p) => pathname === p || pathname.startsWith(`${p}/`))
}

/** Sidor och delar utan ägarrätt för support, för kommandopaletten och guiden. */
export function supportAllowsTo(to: string): boolean {
  const [path, hash = ''] = to.split('#')
  const pathname = path.split('?')[0] || '/'
  if (!supportAllowsPath(pathname)) return false
  if (pathname === '/installningar' && (SUPPORT_HIDDEN_BRANCHES as readonly string[]).includes(hash)) return false
  return true
}

/* --- Beloppsnycklar ---------------------------------------------------------
   Servern (shared/super_access.py) tar bort varje nyckel vars camelCase-ord är
   ett av de här orden ur svaren och vägrar en skrivning som sätter en. Samma
   regel här, så att tester kan slå fast att en sparning inte bär något. */

const MONEY_WORDS = new Set([
  'amount', 'balance', 'billing', 'budget', 'card', 'charge', 'charged', 'chargeable', 'checkout', 'cost',
  'cpc', 'cpm', 'deposit', 'discount', 'fee', 'gift', 'giftcard', 'guarantee', 'invoice', 'liability',
  'margin', 'ore', 'paid', 'pay', 'payable', 'payment', 'payout', 'payroll', 'price', 'refund',
  'refundable', 'refunded', 'revenue', 'sale', 'sek', 'spend', 'spent', 'stripe', 'swish', 'total',
  'turnover', 'vat',
])
const MONEY_KEYS = new Set(['avgorder', 'avgcatering'])

function words(key: string): string[] {
  const found = key.match(/[A-Z]+(?=[A-Z][a-z]|[^A-Za-z]|$)|[A-Z]?[a-z]+|[A-Z]+/g) ?? []
  return found.map((w) => {
    const word = w.toLowerCase()
    return word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word
  })
}

export function isMoneyKey(key: string, keep: readonly string[] = []): boolean {
  if (MONEY_KEYS.has(key.toLowerCase())) return true
  return words(key).some((w) => MONEY_WORDS.has(w) && !keep.includes(w))
}

/** De listpriser en restaurang har på det den säljer (kvar i svar och sparningar). */
export const PRICE_WORDS = ['price', 'vat', 'ore', 'sek'] as const

/** Nycklarna i en kropp (på alla nivåer) som satt ett värde och är beloppsnycklar. */
export function moneyKeysIn(value: unknown, keep: readonly string[] = [], echo: readonly string[] = [], prefix = ''): string[] {
  const out: string[] = []
  if (Array.isArray(value)) {
    for (const item of value) out.push(...moneyKeysIn(item, keep, echo, prefix))
  } else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (echo.includes(key) || item === null || item === '' || item === undefined) continue
      if (Array.isArray(item) && item.length === 0) continue
      if (isMoneyKey(key, keep)) out.push(prefix + key)
      else out.push(...moneyKeysIn(item, keep, echo, `${prefix}${key}.`))
    }
  }
  return out
}

/** Kroppen utan nycklarna (tar bort på toppnivån). */
export function without<T extends object>(body: T, ...keys: string[]): Partial<T> {
  const copy = { ...body } as Record<string, unknown>
  for (const key of keys) delete copy[key]
  return copy as Partial<T>
}
