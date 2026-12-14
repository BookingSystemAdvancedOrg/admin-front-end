import { useLayoutEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { reducedMotion } from './countUp'

/**
 * En lapp som flyger till sitt bord (Bordskartan: gästen som väntar sätts
 * vid bordet). Lappar märkta `data-ticket="<bord>"` mäts efter varje
 * rendering; försvinner en och bordet `data-ticket-target="<bord>"` finns
 * kvar, flyger en kopia dit i en båge (x med --e-out, y med --e-in, 360 ms)
 * och landar med en kort klämning (120 ms). Kopian tar inga tryck och tas
 * bort efteråt. Minskad rörelse: ingen flygning.
 */
export const FLIGHT_MS = 360
export const LAND_MS = 120

export function useTicketFlight(ref: RefObject<HTMLElement | null>): void {
  const last = useRef(new Map<string, { rect: DOMRect; html: string; className: string }>())
  useLayoutEffect(() => {
    const root = ref.current
    if (!root) {
      last.current.clear()
      return
    }
    const now = new Map<string, { rect: DOMRect; html: string; className: string }>()
    root.querySelectorAll<HTMLElement>('[data-ticket]').forEach((el) => {
      now.set(el.dataset.ticket!, { rect: el.getBoundingClientRect(), html: el.innerHTML, className: el.className })
    })
    const gone = [...last.current.entries()].filter(([k]) => !now.has(k))
    last.current = now
    if (gone.length === 0 || reducedMotion()) return
    for (const [key, from] of gone) {
      const target = Array.from(root.querySelectorAll<HTMLElement>('[data-ticket-target]')).find((t) => t.dataset.ticketTarget === key)
      if (!target || typeof document.body.animate !== 'function') continue
      const to = target.getBoundingClientRect()
      const dx = to.left + to.width / 2 - (from.rect.left + from.rect.width / 2)
      const dy = to.top + to.height / 2 - (from.rect.top + from.rect.height / 2)
      // Yttre lagret flyttar i x, det inre i y: två kurvor ger bågen.
      const outer = document.createElement('div')
      outer.setAttribute('aria-hidden', 'true')
      Object.assign(outer.style, {
        position: 'fixed',
        left: `${from.rect.left}px`,
        top: `${from.rect.top}px`,
        width: `${from.rect.width}px`,
        height: `${from.rect.height}px`,
        zIndex: '60',
        pointerEvents: 'none',
      })
      const inner = document.createElement('div')
      inner.className = `${from.className} is-flying`
      inner.innerHTML = from.html
      Object.assign(inner.style, { width: '100%', height: '100%', margin: '0' })
      outer.append(inner)
      document.body.append(outer)
      outer.animate([{ transform: 'translateX(0)' }, { transform: `translateX(${dx}px)` }], {
        duration: FLIGHT_MS, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'forwards',
      })
      const fly = inner.animate([
        { transform: 'translateY(0) scale(1)', opacity: 1 },
        { transform: `translateY(${dy}px) scale(0.6)`, opacity: 1 },
      ], { duration: FLIGHT_MS, easing: 'cubic-bezier(0.7, 0, 0.84, 0)', fill: 'forwards' })
      fly.onfinish = () => {
        outer.remove()
        target.animate([
          { transform: 'scale(1.06, 0.94)' },
          { transform: 'none' },
        ], { duration: LAND_MS, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' })
      }
    }
  })
}
