import type { KeyboardEvent } from 'react'

/**
 * Piltangenter i en radiogrupp: nästa eller förra alternativet väljs och får
 * fokus. Används tillsammans med `radioTabIndex` (bara det valda är ett
 * tabbstopp), som en vanlig radiogrupp beter sig.
 */
export function radioGroupKeys(e: KeyboardEvent<HTMLElement>) {
  const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
  if (!step) return
  const radios = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]:not(:disabled)')]
  const at = radios.indexOf(document.activeElement as HTMLElement)
  if (at < 0) return
  e.preventDefault()
  const next = radios[(at + step + radios.length) % radios.length]
  next.focus()
  next.click()
}

/** Tabbstopp i en radiogrupp: det valda alternativet, annars det första. */
export const radioTabIndex = (selected: boolean, anySelected: boolean, index: number) =>
  selected || (!anySelected && index === 0) ? 0 : -1
