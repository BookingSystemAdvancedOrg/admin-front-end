import { useSyncExternalStore } from 'react'

/**
 * Booqy-supportens pass är slut (servern svarade 403 `super_session_ended`,
 * eller tiden gick ut). Inget beroende av resten av appen: api.ts anropar den
 * här, och main.tsx visar skärmen "Passet är slut" i stället för appen.
 */
let ended = false
const listeners = new Set<() => void>()

export function supportEnded(): boolean {
  return ended
}

export function markSupportEnded(): void {
  if (ended) return
  ended = true
  listeners.forEach((l) => l())
}

/** Efter "Till inloggningen", och i tester. */
export function resetSupportEnded(): void {
  if (!ended) return
  ended = false
  listeners.forEach((l) => l())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useSupportEnded(): boolean {
  return useSyncExternalStore(subscribe, supportEnded, supportEnded)
}
