import { reducedMotion } from './countUp'

/**
 * Sifferrullning: när ett värde ändras ett steg (Kommer 4 till 3, nedräkningens
 * minut) rullar bara de siffror som ändrats. Den gamla siffran går upp och ut
 * (120 ms, --e-in), den nya kommer in underifrån (220 ms, --e-out), i ett
 * fönster en rad högt med tabellsiffror. Oförändrade tecken står still.
 * Skärmläsare får bara slutvärdet (rullningen är aria-hidden, och när den är
 * klar står bara texten kvar i elementet). Minskad rörelse: byts direkt.
 */
export const ROLL_MS = 240

/**
 * Tecken för tecken, högerjusterat. `was` är det gamla tecknet för en siffra
 * som rullar ('' när den inte fanns), null för tecken som står still.
 * `ch` '' betyder en siffra som rullar bort (10 till 9).
 */
export function rollPlan(from: string, to: string): { ch: string; was: string | null }[] {
  const n = Math.max(from.length, to.length)
  const a = from.padStart(n, '\0')
  const b = to.padStart(n, '\0')
  const out: { ch: string; was: string | null }[] = []
  for (let i = 0; i < n; i++) {
    const was = a[i] === '\0' ? '' : a[i]
    const ch = b[i] === '\0' ? '' : b[i]
    if (was === ch) out.push({ ch, was: null })
    else if (/\d/.test(ch) || (ch === '' && /\d/.test(was))) out.push({ ch, was })
    else if (ch !== '') out.push({ ch, was: null })
  }
  return out
}

/** Rullar `el` från `from` till `to`. Ger en funktion som avbryter (och visar slutvärdet). */
export function rollDigits(el: HTMLElement, from: string, to: string): () => void {
  if (from === to || reducedMotion()) {
    el.textContent = to
    return () => {}
  }
  const doc = el.ownerDocument
  el.textContent = ''
  const sr = doc.createElement('span')
  sr.className = 'sr-only'
  sr.textContent = to
  const vis = doc.createElement('span')
  vis.className = 'roll'
  vis.setAttribute('aria-hidden', 'true')
  for (const part of rollPlan(from, to)) {
    if (part.was === null) {
      vis.append(part.ch)
      continue
    }
    const cell = doc.createElement('span')
    cell.className = 'roll-cell'
    const old = doc.createElement('span')
    old.className = 'roll-old'
    old.textContent = part.was
    const next = doc.createElement('span')
    next.className = 'roll-new'
    next.textContent = part.ch
    cell.append(old, next)
    vis.append(cell)
  }
  el.append(sr, vis)
  const t = window.setTimeout(() => {
    el.textContent = to
  }, ROLL_MS)
  return () => {
    window.clearTimeout(t)
    el.textContent = to
  }
}
