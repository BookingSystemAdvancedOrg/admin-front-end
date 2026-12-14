import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { claimListStagger } from './MotionScope'

/** Efter så många rader kommer resten samtidigt (ux-motion 3: 6 till 8). */
export const STAGGER_CAP = 7

/**
 * Ordningen i en lista som kommer in en rad i taget: `--i` för CSS:ens
 * `calc(var(--i) * steg)`. Rad 8 och framåt delar den sista fördröjningen,
 * så att hela kaskaden aldrig blir längre än STAGGER_CAP steg.
 */
export function staggerIndex(i: number, cap = STAGGER_CAP): number {
  return Math.max(0, Math.min(Math.floor(i), cap))
}

export function staggerStyle(i: number, cap = STAGGER_CAP): CSSProperties {
  return { '--i': staggerIndex(i, cap) } as CSSProperties
}

/**
 * En serie som hör ihop (staplar i ett diagram): i stället för att de
 * första åtta kommer i tur och ordning och resten samtidigt sprids hela
 * serien jämnt över samma STAGGER_CAP steg, så att kaskaden aldrig blir längre.
 */
export function spreadIndex(i: number, n: number, cap = STAGGER_CAP): number {
  if (n <= cap + 1) return staggerIndex(i, cap)
  return Math.round((Math.max(0, Math.min(i, n - 1)) * cap * 100) / (n - 1)) / 100
}

export function spreadStyle(i: number, n: number, cap = STAGGER_CAP): CSSProperties {
  return { '--i': spreadIndex(i, n, cap) } as CSSProperties
}

/**
 * Listan på en sida kommer in en rad i taget, men bara första gången den
 * ritas med data under ett sidbesök (claimListStagger). Omhämtningar och
 * levande uppdateringar kommer aldrig in i tur och ordning igen.
 * Ger `true` under den första ritningen och en stund till, sedan `false`,
 * så att rader som läggs till senare inte heller staggras.
 */
export const STAGGER_HOLD_MS = 700

export function useListStagger(id: string, ready: boolean): boolean {
  const [on, setOn] = useState(false)
  const claimed = useRef(false)
  // Före första målningen, så att raderna aldrig syns en bildruta innan de kommer in.
  useLayoutEffect(() => {
    if (!ready || claimed.current) return
    claimed.current = true
    if (claimListStagger(id)) setOn(true)
  }, [id, ready])
  useEffect(() => {
    if (!on) return
    const t = window.setTimeout(() => setOn(false), STAGGER_HOLD_MS)
    return () => window.clearTimeout(t)
  }, [on])
  return on
}

/** className och stil för rad i i en lista som staggras (tomt när den inte gör det). */
export function staggerItem(on: boolean, i: number): { className: string; style?: CSSProperties } {
  return on ? { className: ' m-stagger', style: staggerStyle(i) } : { className: '' }
}
