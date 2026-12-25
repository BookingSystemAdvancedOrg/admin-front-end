import { Icon, type IconName } from './Icon'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { placeMenu } from './infoPlace'
import { centreOf, originFor } from './motion/origin'

/** Popover-API:t (översta lagret). Saknas bara i gamla webbläsare och i jsdom. */
const CAN_POPOVER = typeof HTMLElement !== 'undefined' && typeof HTMLElement.prototype.showPopover === 'function'

/**
 * Åtgärder på en rad i en tabell eller lista: lugna knappar utan kant
 * (className "row-action", "row-action danger" för det som tar bort). På
 * telefonen viks de ihop till en "…"-meny; menu="always" ger menyn på alla
 * bredder. Menyn ritar knapparna bara när den är öppen, så de finns aldrig
 * två gånger i sidan.
 *
 * Listan ritas i <body> (i dialogen om en <dialog> är öppen) i webbläsarens
 * översta lager: varken kortet, tabellen eller telefonens meny täcker den.
 */
export function RowActions({
  label,
  children,
  tour,
  menu = 'phone',
  icon = 'more',
}: {
  label: string
  children: ReactNode
  tour?: string
  menu?: 'phone' | 'always'
  /** Menyknappens ikon. */
  icon?: IconName
}) {
  const [host, setHost] = useState<Element | null>(null)
  const open = host !== null
  const toggle = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLSpanElement>(null)

  const close = useCallback(() => {
    toggle.current?.focus({ preventScroll: true })
    setHost(null)
  }, [])

  useLayoutEffect(() => {
    const panel = list.current
    const button = toggle.current
    if (!host || !panel || !button) return
    if (CAN_POPOVER && !panel.matches(':popover-open')) panel.showPopover()
    const css = getComputedStyle(panel)
    const px = (v: string) => parseFloat(v) || 0
    // Skärmens säkra yta och telefonens meny, se .row-menu-list (admin.css).
    const safe = {
      top: px(css.scrollMarginTop),
      right: px(css.scrollMarginRight),
      bottom: px(css.scrollMarginBottom),
      left: px(css.scrollMarginLeft),
    }
    const size = { width: panel.offsetWidth, height: panel.offsetHeight }
    const at = placeMenu(button.getBoundingClientRect(), size, document.documentElement.clientWidth, window.innerHeight, safe)
    panel.style.top = `${at.top}px`
    panel.style.left = `${at.left}px`
    panel.style.maxHeight = `${at.maxHeight}px`
    // Menyn växer ur "…"-knappen (motion.css).
    const from = centreOf(button)
    if (from) panel.style.transformOrigin = originFor({ left: at.left, top: at.top, ...size }, from)
    panel.querySelector<HTMLElement>('button:not(:disabled), a[href]')?.focus({ preventScroll: true })
  }, [host])

  useEffect(() => {
    if (!open) return
    const inside = (t: EventTarget | null) => t instanceof Node && !!list.current?.contains(t)
    const away = (e: Event) => {
      if (!inside(e.target) && !toggle.current?.contains(e.target as Node)) close()
    }
    const scroll = (e: Event) => {
      if (!inside(e.target)) close()
    }
    // Escape stänger bara menyn, inte dialogen den ligger i.
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopImmediatePropagation()
      close()
    }
    window.addEventListener('pointerdown', away, true)
    window.addEventListener('scroll', scroll, true)
    window.addEventListener('resize', close)
    window.addEventListener('keydown', esc, true)
    return () => {
      window.removeEventListener('pointerdown', away, true)
      window.removeEventListener('scroll', scroll, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('keydown', esc, true)
    }
  }, [open, close])

  // Listan står sist i dokumentet: Tabb förbi kanten går tillbaka till knappen.
  const tab = (e: ReactKeyboardEvent) => {
    if (e.key !== 'Tab') return
    const items = [...(list.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]') ?? [])]
    if (document.activeElement !== (e.shiftKey ? items[0] : items.at(-1))) return
    e.preventDefault()
    close()
  }

  return (
    <span className={menu === 'always' ? 'row-actions-box row-actions-box--menu' : 'row-actions-box'} data-tour={tour}>
      {menu === 'phone' && <span className="row-actions row-actions--inline">{children}</span>}
      <span className="row-menu">
        <button
          ref={toggle}
          type="button"
          className="row-action row-menu-toggle"
          aria-label={label}
          aria-expanded={open}
          onClick={() => (open ? close() : setHost(toggle.current?.closest('dialog[open]') ?? document.body))}
        >
          <Icon name={icon} size={18} />
        </button>
        {host &&
          createPortal(
            <span
              ref={list}
              className="row-menu-list"
              {...(CAN_POPOVER ? { popover: 'manual' as const } : {})}
              onKeyDown={tab}
              // React skickar tryck vidare till raden runt knappen: ett val här ska inte öppna den.
              onClick={(e) => {
                e.stopPropagation()
                close()
              }}
            >
              {children}
            </span>,
            host,
          )}
      </span>
    </span>
  )
}
