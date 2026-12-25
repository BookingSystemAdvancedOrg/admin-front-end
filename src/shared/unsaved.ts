import { useEffect, useId, useRef, useSyncExternalStore } from 'react'

/**
 * Osparade ändringar i hela adminen. En sida med ett osparat utkast
 * registrerar sig med useUnsavedGuard, och uppdateringsrutan frågar då
 * innan den laddar om ("Du har osparade ändringar"). Ingen beforeunload här:
 * vanliga omladdningar och stängningar beter sig som förut.
 */

const guards = new Map<string, () => boolean>()

/** Har någon sida osparade ändringar just nu? */
export function hasUnsaved(): boolean {
  for (const dirty of guards.values()) if (dirty()) return true
  return false
}

// ------------------------------------------------ osparade grenar (Inställningar)
let branches: ReadonlyMap<string, string> = new Map()
const listeners = new Set<() => void>()

function setBranch(id: string, branch: string | null): void {
  const next = new Map(branches)
  if (branch === null) next.delete(id)
  else next.set(id, branch)
  branches = next
  listeners.forEach((l) => l())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Har grenen (SaveBar branch) något osparat just nu? */
export function useBranchDirty(branch: string): boolean {
  return useSyncExternalStore(subscribe, () => [...branches.values()].includes(branch))
}

/** Alla grenar med något osparat, var och en en gång. */
export function useDirtyBranches(): string[] {
  const map = useSyncExternalStore(subscribe, () => branches)
  return [...new Set(map.values())]
}

/**
 * `dirty` är ett värde eller en funktion som läses först när någon frågar
 * (bra för en editor där jämförelsen kostar, eller där läget ligger i en ref).
 * `branch` är grenen i Inställningar, för märket vid dess rad (useBranchDirty).
 */
export function useUnsavedGuard(dirty: boolean | (() => boolean), branch?: string): void {
  const id = useId()
  const latest = useRef(dirty)
  useEffect(() => {
    latest.current = dirty
  })
  useEffect(() => {
    guards.set(id, () => {
      const d = latest.current
      return typeof d === 'function' ? d() : d
    })
    return () => {
      guards.delete(id)
    }
  }, [id])
  const marked = dirty === true ? branch : undefined
  useEffect(() => {
    if (!marked) return
    setBranch(id, marked)
    return () => setBranch(id, null)
  }, [id, marked])
}

// ------------------------------------------------------------ lämna sidan
type Ask = (go: () => void) => void
let asker: Ask | null = null

/** LeaveGuard registrerar frågan här (en i hela adminen). */
export function setLeaveAsker(ask: Ask | null): void {
  asker = ask
}

/**
 * Gå vidare (`go`) direkt när inget är osparat; annars frågar LeaveGuard
 * först och går bara vidare om man väljer att lämna utan att spara.
 */
export function requestLeave(go: () => void): void {
  if (!hasUnsaved() || !asker) go()
  else asker(go)
}
