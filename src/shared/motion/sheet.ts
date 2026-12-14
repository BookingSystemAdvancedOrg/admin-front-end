import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { reducedMotion } from './countUp'

/**
 * Telefonens ark (bokningen): dra i handtaget för att stänga. Neråt följer
 * arket fingret; uppåt gummibandar det, offset = (1 - 1/(d*0.55/h + 1)) * h.
 * Släpps det efter 30 % av höjden eller snabbare än 0,5 px/ms stängs det
 * (useSheetExit: glider ned därifrån fingret släppte, 200 ms), annars
 * fjädrar det tillbaka (240 ms, --e-spring). Allt med transition, så att ett
 * nytt tag mitt i rörelsen fortsätter därifrån.
 */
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
      // Stängningen (useSheetExit) tar över härifrån: arket glider ned från
      // där det släpptes, med minskad rörelse tonar det där det står.
      d.el.style.transition = ''
      onClose()
      return
    }
    d.el.style.transition = reduce ? 'none' : `translate ${SHEET_BACK_MS}ms var(--e-spring)`
    d.el.style.translate = '0 0'
  }, [onClose])
  return { onPointerDown, onPointerMove, onPointerUp: end, onPointerCancel: end }
}

/**
 * Lådan och arket stänger med en rörelse (motion.css, .is-closing): lådan
 * glider ut till höger och arket ned på 200 ms (--e-out) medan slöjan tonar;
 * med minskad rörelse en kort toning. Innehållet avmonteras först när
 * rörelsen är klar (onClose anropas då). Utan CSS (jsdom) stängs det direkt.
 * Fokus går in i panelen när den öppnas och tillbaka till det som öppnade den.
 */
export function useSheetExit(onClose: () => void) {
  const panel = useRef<HTMLDivElement>(null)
  const [closing, setClosing] = useState(false)
  const done = useRef(onClose)
  useLayoutEffect(() => {
    done.current = onClose
  })

  useEffect(() => {
    const el = panel.current
    const active = document.activeElement
    const opener = active instanceof HTMLElement && active !== document.body && !el?.contains(active) ? active : null
    if (el && !el.contains(document.activeElement)) el.focus({ preventScroll: true })
    return () => {
      // Bara om fokus fortfarande är i panelen (eller försvann med den):
      // ett tryck på en annan rad under stängningen behåller sitt fokus.
      const now = document.activeElement
      const lost = !now || now === document.body || Boolean(el?.contains(now))
      if (lost && opener?.isConnected) opener.focus({ preventScroll: true })
    }
  }, [])

  useLayoutEffect(() => {
    if (!closing) return
    const el = panel.current
    const overlay = el?.parentElement
    if (!el || !overlay) {
      done.current()
      return
    }
    // Ett tag i handtaget kan ha lämnat egna stilar: CSS tar över, från där
    // arket står (med minskad rörelse står det kvar och tonar).
    el.style.transition = ''
    el.style.opacity = ''
    if (!reducedMotion()) el.style.translate = ''
    const ms = Math.max(transitionMs(el), transitionMs(overlay))
    if (ms <= 0) {
      done.current()
      return
    }
    const t = window.setTimeout(() => done.current(), ms + 20)
    return () => window.clearTimeout(t)
  }, [closing])

  const close = useCallback(() => setClosing(true), [])
  return { panel, closing, close }
}

/** Längsta transition (tid + fördröjning) på elementet, i ms. */
export function transitionMs(el: Element): number {
  const cs = getComputedStyle(el)
  const list = (v: string | undefined) =>
    (v || '0s').split(',').map((x) => {
      const t = x.trim()
      const n = parseFloat(t)
      if (!Number.isFinite(n)) return 0
      return t.endsWith('ms') ? n : n * 1000
    })
  const dur = list(cs.transitionDuration)
  const delay = list(cs.transitionDelay)
  return Math.max(0, ...dur.map((d, i) => d + (delay[i % delay.length] ?? 0)))
}
