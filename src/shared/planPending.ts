import { useSyncExternalStore } from 'react'

/**
 * Planen håller på att ändras. API:t svarade 403 `feature_not_in_plan`
 * (api.ts); skalet hämtar då restaurangen direkt (AdminLayout) och det som
 * inte ingår försvinner. Men varje Lambda läser planen ur sin egen cache i
 * upp till 60 s (application shared/tenant.py TENANT_CACHE_SECONDS), så ett
 * anrop kan säga "ingår inte" fast GET /tenant redan säger att det ingår,
 * till exempel strax efter att Booqy slog på funktionen.
 *
 * Under det fönstret visar felrutan (ErrorNote) laddning och hämtar om i
 * stället för rött fel eller "Booqys fel" med Rapportera: det är ingens
 * fel, det blir rätt av sig självt. Varje nytt sådant svar förlänger
 * fönstret; efter det visas felet som vanligt.
 */
export const PLAN_PENDING_MS = 65_000

let until = 0
let timer: ReturnType<typeof setTimeout> | null = null
const listeners = new Set<() => void>()

function notify() {
  for (const l of listeners) l()
}

/** Ett svar sa `feature_not_in_plan`: planen kan vara på väg att ändras. */
export function markPlanPending(now = Date.now()): void {
  const was = isPlanPending(now)
  until = now + PLAN_PENDING_MS
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    notify()
  }, PLAN_PENDING_MS + 50)
  if (!was) notify()
}

export function isPlanPending(now = Date.now()): boolean {
  return now < until
}

/** För tester. */
export function resetPlanPending(): void {
  until = 0
  if (timer) clearTimeout(timer)
  timer = null
  notify()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const snapshot = () => isPlanPending()

/** Är planen på väg att ändras just nu? Ritar om när fönstret börjar och slutar. */
export function usePlanPending(): boolean {
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}
