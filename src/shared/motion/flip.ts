import { useLayoutEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { reducedMotion } from './countUp'

/**
 * FLIP för listor (Bokningar, Beställningar): rader märkta `data-flip="<id>"`
 * inne i `ref` mäts efter varje rendering. Har ordningen eller raderna
 * ändrats sedan förra gången glider de som flyttat sig från sin gamla plats
 * (bara transform, 280 ms, --e-move; raderna den passerar 20 ms efter), och
 * nya rader matas ut som ett kvitto (clip-path + opacitet, 260 ms, --e-out)
 * och blinkar sedan där de landade (m-landed). Högst ett utmatat kvitto per
 * 400 ms; rader som kommer samtidigt matas ut tillsammans.
 * Ingenting blockerar input. Minskad rörelse: ingen mätning av flytten, nya
 * rader tonar bara in (150 ms).
 */
export const FLIP_MS = 280
export const FLIP_LAG_MS = 20
export const FEED_MS = 260
export const FEED_GAP_MS = 400
const E_MOVE = 'cubic-bezier(0.65, 0, 0.35, 1)'
const E_OUT = 'cubic-bezier(0.16, 1, 0.3, 1)'

type Pos = { x: number; y: number }
type Snapshot = { sig: string; tops: Map<string, Pos>; reset: unknown }

function measure(root: HTMLElement): { sig: string; tops: Map<string, Pos>; els: Map<string, HTMLElement> } {
  const box = root.getBoundingClientRect()
  const tops = new Map<string, Pos>()
  const els = new Map<string, HTMLElement>()
  const keys: string[] = []
  root.querySelectorAll<HTMLElement>('[data-flip]').forEach((el) => {
    const k = el.dataset.flip!
    keys.push(k)
    els.set(k, el)
    const r = el.getBoundingClientRect()
    tops.set(k, { x: r.left - box.left, y: r.top - box.top })
  })
  return { sig: keys.join('|'), tops, els }
}

function animate(el: HTMLElement, frames: Keyframe[], opts: KeyframeAnimationOptions): Animation | null {
  return typeof el.animate === 'function' ? el.animate(frames, opts) : null
}

export function useFlipList(
  ref: RefObject<HTMLElement | null>,
  opts: { feed?: boolean; reset?: unknown; enabled?: boolean } = {},
): void {
  const prev = useRef<Snapshot | null>(null)
  const lastFeed = useRef(0)
  const { feed = true, reset, enabled = true } = opts
  useLayoutEffect(() => {
    const root = ref.current
    if (!root || !enabled) {
      prev.current = null
      return
    }
    const now = measure(root)
    const before = prev.current
    prev.current = { sig: now.sig, tops: now.tops, reset }
    // Första ritningen, ny dag eller samma rader i samma ordning: ingen rörelse.
    if (!before || before.reset !== reset || before.sig === now.sig || before.tops.size === 0) return
    const reduce = reducedMotion()
    const entered = [...now.els.keys()].filter((k) => !before.tops.has(k))
    // Byttes nästan hela listan ut (sök, filter) är det inte en ankomst.
    const arrivals = feed && entered.length > 0 && entered.length <= Math.max(3, now.els.size / 3) ? entered : []
    if (!reduce) {
      let lead = 0
      const moved: [HTMLElement, number, number][] = []
      for (const [k, el] of now.els) {
        const from = before.tops.get(k)
        if (from === undefined) continue
        const to = now.tops.get(k)!
        const dx = from.x - to.x
        const dy = from.y - to.y
        if (Math.abs(dy) < 1 && Math.abs(dx) < 1) continue
        moved.push([el, dx, dy])
        lead = Math.max(lead, Math.hypot(dx, dy))
      }
      for (const [el, dx, dy] of moved) {
        animate(el, [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], {
          duration: FLIP_MS,
          easing: E_MOVE,
          // Den som flyttar längst leder; raderna den passerar följer strax efter.
          delay: Math.hypot(dx, dy) === lead ? 0 : FLIP_LAG_MS,
          fill: 'backwards',
        })
      }
    }
    if (arrivals.length === 0) return
    const t = typeof performance !== 'undefined' ? performance.now() : Date.now()
    const wait = Math.max(0, lastFeed.current + FEED_GAP_MS - t)
    lastFeed.current = t + wait
    for (const k of arrivals) {
      const el = now.els.get(k)!
      const a = reduce
        ? animate(el, [{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: 'linear', delay: wait, fill: 'backwards' })
        : animate(el, [
            { clipPath: 'inset(0 0 100% 0)', opacity: 0 },
            { clipPath: 'inset(0 0 0 0)', opacity: 1 },
          ], { duration: FEED_MS, easing: E_OUT, delay: wait, fill: 'backwards' })
      if (!reduce) {
        const land = () => {
          el.classList.remove('m-landed')
          void el.offsetWidth
          el.classList.add('m-landed')
          window.setTimeout(() => el.classList.remove('m-landed'), 650)
        }
        if (a) a.onfinish = land
      }
    }
  })
}
