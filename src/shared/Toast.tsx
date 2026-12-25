import { Toaster } from '@booqy/brand'
import { useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import './toast.css'

const MODAL = typeof CSS !== 'undefined' && CSS.supports?.('selector(:modal)') ? 'dialog:modal' : 'dialog[open]'

/**
 * Flyttar notiserna till den översta öppna dialogen (allt utanför den går
 * varken att se eller trycka på) och tillbaka till `home` när ingen är öppen.
 * Samma element flyttas, så att inget ritas om eller försvinner. Notiser som
 * redan lästs upp slutar vara levande regioner, annars läses de upp igen.
 */
function followDialogs(host: HTMLElement, home: HTMLElement): () => void {
  let open: Element[] = []
  const move = () => {
    const now = [...document.querySelectorAll(MODAL)]
    open = [...open.filter((d) => now.includes(d)), ...now.filter((d) => !open.includes(d))]
    const target = open.at(-1) ?? home
    if (host.parentElement === target) return
    for (const live of host.querySelectorAll('[role="alert"], [role="status"], [aria-live]')) {
      live.setAttribute('role', 'group')
      live.setAttribute('aria-live', 'off')
    }
    for (const item of host.querySelectorAll('li')) item.dataset.moved = ''
    if (host.contains(document.activeElement)) (document.activeElement as HTMLElement).blur()
    target.append(host)
    // Översta lagret: dialogens egen rullning och rundade hörn klipper dem inte.
    if (target === home) host.removeAttribute('popover')
    else {
      host.setAttribute('popover', 'manual')
      host.showPopover?.()
    }
  }
  move()
  const watch = new MutationObserver((records) => {
    if (!host.isConnected || records.some((r) => r.type === 'attributes')) move()
  })
  watch.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] })
  return () => {
    watch.disconnect()
    host.remove()
  }
}

/**
 * Notiserna (toast() från @booqy/brand, som Presentkort, Evenemang, Kön och
 * Radera evenemang använder): en kvittolapp nere i mitten ovanför menyn i
 * telefonen och nere till höger på datorn. Matas in på 200 ms (--e-out); högst
 * tre syns, de äldre krymper lite bakom. Försvinner av sig själva, väntar när
 * pekaren eller fokus är på dem; fel läses upp direkt (role=alert).
 * Monteras en gång i skalet (AdminLayout) och följer med in i öppna dialoger.
 */
export function Toasts() {
  const [host] = useState(() => {
    const el = document.createElement('div')
    el.className = 'toast-host'
    return el
  })
  useLayoutEffect(() => followDialogs(host, document.body), [host])
  return createPortal(<Toaster label="Aviseringar" dismissLabel="Stäng" />, host)
}
