import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { infoMaxWidth, placeInfo } from './infoPlace'
import { originFor } from './motion/origin'
import './infoTooltip.css'

/** Popover-API:t (översta lagret). Saknas bara i gamla webbläsare och i jsdom. */
const CAN_POPOVER = typeof HTMLElement !== 'undefined' && typeof HTMLElement.prototype.showPopover === 'function'

/**
 * Litet infoikon-uppslag: klick öppnar en förklarande bubbla, stängs via X,
 * Escape, eller klick utanför. Tänkt att stå bredvid en <label> - placera den
 * som syskon, aldrig inuti <label>, annars triggar klicket både knappen och
 * labelns "fokusera fältet"-beteende.
 *
 * Bubblan ritas i <body> (i dialogen om en <dialog> är öppen) och i
 * webbläsarens översta lager: inget kort, ingen rullande ruta och ingen
 * kvittokant kan klippa den, och den ärver inte kortets textfärg.
 */
export function InfoTooltip({
  label,
  children,
}: {
  /** Fältets namn, används som bubblans aria-label. */
  label: string
  children: ReactNode
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [host, setHost] = useState<Element | null>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)

  const toggle = () => {
    setHost(triggerRef.current?.closest('dialog[open]') ?? document.body)
    setOpen((o) => !o)
  }

  // Placeras vid i:et innan den ritas, och följer med när sidan rullar eller fönstret ändras.
  useLayoutEffect(() => {
    const panel = panelRef.current
    const trigger = triggerRef.current
    if (!open || !panel || !trigger) return
    if (CAN_POPOVER && !panel.matches(':popover-open')) panel.showPopover()

    const place = () => {
      const css = getComputedStyle(panel)
      const px = (v: string) => parseFloat(v) || 0
      // Skärmens säkra yta (hack, hemstreck), se infoTooltip.css.
      const safe = {
        top: px(css.scrollMarginTop),
        right: px(css.scrollMarginRight),
        bottom: px(css.scrollMarginBottom),
        left: px(css.scrollMarginLeft),
      }
      const vw = document.documentElement.clientWidth
      const vh = window.innerHeight
      const body = panel.querySelector('.info-tooltip-body')
      const scrolled = body?.scrollTop ?? 0
      panel.style.maxWidth = `${infoMaxWidth(vw, safe)}px`
      panel.style.maxHeight = ''
      // På pekskärm har knappen en osynlig tryckkant (tapTargets.css): räkna från cirkeln.
      const r = trigger.getBoundingClientRect()
      const rim = trigger.clientTop
      const anchor = { top: r.top + rim, bottom: r.bottom - rim, left: r.left + rim, right: r.right - rim }
      const size = { width: panel.offsetWidth, height: panel.offsetHeight }
      const at = placeInfo(anchor, size, vw, vh, safe)
      panel.style.maxHeight = `${at.maxHeight}px`
      panel.style.top = `${at.top}px`
      panel.style.left = `${at.left}px`
      if (body) body.scrollTop = scrolled
      // Bubblan växer ur i:et (motion.css).
      panel.style.transformOrigin = originFor(
        { left: at.left, top: at.top, ...size },
        { x: (anchor.left + anchor.right) / 2, y: (anchor.top + anchor.bottom) / 2 },
      )
    }
    const onScroll = (e: Event) => {
      if (!(e.target instanceof Node && panel.contains(e.target))) place()
    }
    place()
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', place)
    // Rullar i:et ur bild stängs bubblan, i stället för att sväva utan ägare.
    let seen = false
    const watch =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver((entries) => {
            const visible = entries[entries.length - 1].isIntersecting
            if (seen && !visible) setOpen(false)
            seen ||= visible
          })
    watch?.observe(trigger)
    return () => {
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', place)
      watch?.disconnect()
    }
  }, [open, host])

  useEffect(() => {
    if (!open) return
    const outside = (e: Event) => {
      const t = e.target
      if (t instanceof Node && (triggerRef.current?.contains(t) || panelRef.current?.contains(t))) return
      setOpen(false)
    }
    // Escape stänger bara bubblan, inte dialogen den ligger i.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopImmediatePropagation()
      if (panelRef.current?.contains(document.activeElement)) triggerRef.current?.focus({ preventScroll: true })
      setOpen(false)
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('focusin', outside)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('focusin', outside)
    }
  }, [open])

  // Bubblan står sist i dokumentet: Tabb går ändå från i:et till krysset och tillbaka.
  const tabTo = (e: ReactKeyboardEvent, to: HTMLElement | null) => {
    e.preventDefault()
    e.stopPropagation()
    to?.focus({ preventScroll: true })
  }

  return (
    <span className="info-tooltip">
      <button
        ref={triggerRef}
        type="button"
        className="info-tooltip-trigger"
        aria-label={`Förklaring: ${label}`}
        aria-expanded={open}
        aria-describedby={open ? `${id}-text` : undefined}
        onClick={toggle}
        onKeyDown={(e) => {
          if (open && e.key === 'Tab' && !e.shiftKey) tabTo(e, closeRef.current)
        }}
      >
        i
      </button>
      {open &&
        host &&
        createPortal(
          <div
            className="info-tooltip-panel"
            ref={panelRef}
            role="dialog"
            aria-label={label}
            {...(CAN_POPOVER ? { popover: 'manual' as const } : {})}
            // React skickar händelser vidare till kortet runt i:et: ett tryck här ska inte öppna det.
            onClick={(e) => e.stopPropagation()}
          >
            <div className="info-tooltip-body" id={`${id}-text`}>
              {children}
            </div>
            <button
              ref={closeRef}
              type="button"
              className="info-tooltip-close"
              aria-label="Stäng"
              onClick={() => {
                triggerRef.current?.focus({ preventScroll: true })
                setOpen(false)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Tab') tabTo(e, triggerRef.current)
              }}
            >
              ×
            </button>
          </div>,
          host,
        )}
    </span>
  )
}
