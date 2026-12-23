import { useCallback, useState } from 'react'

const FOCUSABLE = 'a[href], button, input:not([type="hidden"]), select, textarea, [tabindex], [contenteditable="true"]'

function focusable(el: HTMLElement): HTMLElement[] {
  return [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) =>
    n.tabIndex >= 0 && !n.matches(':disabled') && !n.closest('[hidden], [inert]') && (n.checkVisibility?.() ?? true))
}

/**
 * Tangentbordet i en formulärdialog (aria-modal): fokus flyttas in när den
 * öppnas, Tab stannar i rutan och fokus går tillbaka till knappen som öppnade
 * den. Sätt den returnerade ref:en på dialogrutan. Lyssnaren sitter på rutans
 * egen DOM, så en bekräftelse eller en lista som ritas utanför sköter sig själv.
 * Fokus hamnar på rutan, inte i första fältet: inget tangentbord fälls upp på
 * telefonen.
 */
export function useModalFocus(): (el: HTMLElement | null) => (() => void) | undefined {
  // Läses vid första ritningen, före autoFocus inne i dialogen.
  const [opener] = useState(() => document.activeElement as HTMLElement | null)
  return useCallback((el: HTMLElement | null) => {
    if (!el) return undefined
    el.tabIndex = -1
    el.style.outline = 'none'
    if (!el.contains(document.activeElement)) el.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return
      const items = focusable(el)
      if (!items.length) {
        e.preventDefault()
        return
      }
      const at = document.activeElement
      const edge = e.shiftKey ? items[0] : items[items.length - 1]
      if (at !== edge && !(e.shiftKey && at === el)) return
      e.preventDefault()
      items[e.shiftKey ? items.length - 1 : 0].focus()
    }
    el.addEventListener('keydown', onKey)
    return () => {
      el.removeEventListener('keydown', onKey)
      // Bara om fokus försvann med dialogen: ett tryck på en annan rad under stängningen behåller sitt.
      const now = document.activeElement
      const lost = !now || now === document.body || el.contains(now) || Boolean(now.closest('.modal--confirm'))
      if (lost && opener?.isConnected) opener.focus({ preventScroll: true })
    }
  }, [opener])
}
