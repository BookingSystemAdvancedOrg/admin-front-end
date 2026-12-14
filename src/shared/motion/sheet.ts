import { useCallback, useRef } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { reducedMotion } from './countUp'

/**
 * Telefonens ark (bokningen): dra i handtaget för att stänga. Neråt följer
 * arket fingret; uppåt gummibandar det, offset = (1 - 1/(d*0.55/h + 1)) * h.
 * Släpps det efter 30 % av höjden eller snabbare än 0,5 px/ms stängs det
 * (160 ms), annars fjädrar det tillbaka (240 ms, --e-spring). Allt med
 * transition, så att ett nytt tag mitt i rörelsen fortsätter därifrån.
 */
export const SHEET_CLOSE_MS = 160
export const SHEET_BACK_MS = 240

export function rubberBand(d: number, size: number): number {
  return (1 - 1 / ((d * 0.55) / size + 1)) * size
}

export function useSheetDrag(onClose: () => void) {
  const drag = useRef<{ id: number; y0: number; t0: number; last: number; lastT: number; el: HTMLElement } | null>(null)
  const onPointerDown = useCallback((e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return
    const el = e.currentTarget.closest<HTMLElement>('.modal')
    if (!el) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    el.style.transition = 'none'
    drag.current = { id: e.pointerId, y0: e.clientY, t0: e.timeStamp, last: e.clientY, lastT: e.timeStamp, el }
  }, [])
  const onPointerMove = useCallback((e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    const dy = e.clientY - d.y0
    const h = d.el.offsetHeight || 1
    const y = dy >= 0 ? dy : -rubberBand(-dy, h)
    d.el.style.translate = `0 ${y}px`
    d.last = e.clientY
    d.lastT = e.timeStamp
  }, [])
  const end = useCallback((e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    drag.current = null
    const dy = e.clientY - d.y0
    const h = d.el.offsetHeight || 1
    const dt = Math.max(1, e.timeStamp - d.t0)
    const v = dy / dt
    const reduce = reducedMotion()
    if (dy > h * 0.3 || v > 0.5) {
      d.el.style.transition = reduce ? `opacity 150ms linear` : `translate ${SHEET_CLOSE_MS}ms cubic-bezier(0.7, 0, 0.84, 0)`
      if (reduce) d.el.style.opacity = '0'
      else d.el.style.translate = `0 ${h}px`
      window.setTimeout(onClose, reduce ? 150 : SHEET_CLOSE_MS)
      return
    }
    d.el.style.transition = reduce ? 'none' : `translate ${SHEET_BACK_MS}ms var(--e-spring)`
    d.el.style.translate = '0 0'
  }, [onClose])
  return { onPointerDown, onPointerMove, onPointerUp: end, onPointerCancel: end }
}
