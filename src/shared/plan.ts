import type { FeatureKey } from './contracts'
import { NAV_GROUPS, onItem } from './nav'
import type { Tenant } from './tenant'

/**
 * Restaurangens plan (GET /tenant `entitlements.features`, satt i Booqy
 * Console) avgör vad admin visar. Det som inte ingår syns inte alls: ingen
 * länk, ingen sida, ingen ruta, inget steg i guiden. Den här filen är den
 * enda kartan från sida (och inställningsgren) till funktion; menyn
 * (nav.ts) står för sidorna i menyn, resten står här.
 *
 * Samma krav som API:t (application shared/tenant.py require_feature):
 * Bokningar, Ny bokning och bordskartans bokningar kräver `reservations`,
 * Layout `reservations` eller `ordering` (bordskartan används av båda).
 */

/** En funktion, eller en lista där minst en av dem räcker (som i menyn). */
export type FeatureNeed = FeatureKey | FeatureKey[]

/** Sidor utanför menyn och vad de kräver. */
const EXTRA_PAGES: { to: string; feature: FeatureNeed }[] = [
  // Cateringinställningar och rabatter nås från Catering.
  { to: '/cateringkalkyl', feature: 'catering' },
]

/** Inställningarnas grenar (#bord ...) som bara gäller med en funktion. */
export const BRANCH_FEATURE: Partial<Record<string, FeatureNeed>> = {
  bord: 'reservations',
  avbokning: 'reservations',
  bestallning: 'ordering',
  skrivare: 'ordering',
  google: 'googleBusiness',
}

type Features = Record<string, boolean | undefined> | null | undefined

/** Ingår minst en av funktionerna i `features`? */
export function featuresHave(features: Features, need: FeatureNeed | undefined | null): boolean {
  if (!need) return true
  return (Array.isArray(need) ? need : [need]).some((k) => Boolean(features?.[k]))
}

/** Funktionen sidan kräver (undersidor räknas till sin sida), eller undefined. */
export function pageFeature(pathname: string): FeatureNeed | undefined {
  const extra = EXTRA_PAGES.find((p) => pathname === p.to || pathname.startsWith(`${p.to}/`))
  if (extra) return extra.feature
  return NAV_GROUPS.flatMap((g) => g.items).find((i) => i.feature && onItem(pathname, i))?.feature
}

/**
 * Får en adress visas med de här funktionerna? `path` kan ha #gren
 * (/installningar#bord) och ?fråga.
 */
export function pathAllowedBy(features: Features, path: string): boolean {
  const [beforeHash, hash = ''] = path.split('#')
  const pathname = beforeHash.split('?')[0] || '/'
  if (!featuresHave(features, pageFeature(pathname))) return false
  if (pathname === '/installningar' && hash && !featuresHave(features, BRANCH_FEATURE[hash])) return false
  return true
}

/**
 * Ingår sidan i restaurangens plan? Utan laddad restaurang: ja (skalet visar
 * då ändå bara skelettet).
 */
export function planAllows(path: string, tenant: Pick<Tenant, 'entitlements'> | null | undefined): boolean {
  if (!tenant) return true
  return pathAllowedBy(tenant.entitlements.features, path)
}
