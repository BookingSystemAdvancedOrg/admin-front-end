import { useEffect, useRef } from 'react'
import { easeOutExpo, formatStatValue, parseStatValue, reducedMotion } from './countUp'
import { claimNumberReveal } from './MotionScope'
import { rollDigits } from './roll'

/** Första uppräkningen när sidan visas: syns, men läses direkt (iPad hela dagen). */
export const REVEAL_MS = 450
/** Sidor man arbetar i under servicen (Bokningar, Beställningar, Insläpp): alla tal på en gång. */
export const SERVICE_MS = 300
/** När värdet ändras senare (ny period, en rätt till): kortare, från där det stod. */
export const CHANGE_MS = 400

/**
 * Ett tal som räknas upp när det visas: rusar iväg från noll och saktar in
 * exponentiellt ju närmare det riktiga värdet det kommer. Varje gång en sida
 * visas (MotionScope.claimNumberReveal), som i Booqy Console; ändras värdet
 * senare (ny period, en rätt till på notan) räknar det vidare därifrån det stod.
 * Ändras ett heltal bara ett steg (Kommer 4 till 3) rullar siffran i stället
 * (roll.ts): bara den siffra som ändrats byts, och skärmläsaren får slutvärdet.
 *
 * Medan talet räknas upp första gången sätts `--count` (0 till 1, hur långt det kommit)
 * på elementet, så att ett grönt eller rött tal (shared/trend.css) börjar
 * i vanlig textfärg och får sin färg i takt med att siffran växer.
 *
 * `children` är den färdigformaterade texten ("1 250 kr", "12,50 kr",
 * "6,9 %"); prefix och suffix följer med och den sista bildrutan är exakt
 * den strängen, så inget ser annorlunda ut när rörelsen är klar.
 */
/**
 * Hur långt uppräkningen kommit, 0 till 1, mjukt i båda ändar. Färgen följer
 * tiden och inte värdet: värdet rusar till nästan slutet direkt, och då
 * skulle färgen bara blinka till i stället för att växa fram med talet.
 */
function growth(u: number): string {
  const t = Math.min(1, Math.max(0, u))
  return ((1 - Math.cos(Math.PI * t)) / 2).toFixed(3)
}

export type NumPace = 'service'

export function Num({ children, className, delayMs = 0, pace }: { children: string | number; className?: string; delayMs?: number; pace?: NumPace }) {
  const revealMs = pace === 'service' ? SERVICE_MS : REVEAL_MS
  const wait = pace === 'service' ? 0 : delayMs
  const text = String(children)
  const ref = useRef<HTMLSpanElement>(null)
  const shown = useRef<number | null>(null)
  const grown = useRef(false)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const parsed = parseStatValue(text)
    if (!parsed || reducedMotion() || typeof requestAnimationFrame !== 'function') {
      el.textContent = text
      shown.current = parsed?.value ?? null
      grown.current = true
      return
    }
    const to = parsed.value
    // Första gången: från noll, men bara medan sidan just visats; ett tal som
    // dyker upp senare (omhämtning, ny rad) står direkt där.
    const first = !grown.current
    if (first && shown.current === null && !claimNumberReveal()) {
      el.textContent = text
      shown.current = to
      grown.current = true
      return
    }
    const from = shown.current ?? 0
    if (from === to) {
      el.textContent = text
      shown.current = to
      grown.current = true
      return
    }
    // Ett steg upp eller ner (Kommer 4 till 3): siffran rullar i stället för att
    // räknas, så det läses som en ändring och inte som en omladdning.
    if (!first && parsed.decimals === 0 && Math.abs(to - from) === 1 && Number.isInteger(from)) {
      const prevText = formatStatValue(parsed, from)
      shown.current = to
      return rollDigits(el, prevText, text)
    }
    // Färgen växer bara fram första gången; senare uppräkningar behåller den.
    const colour = first
    grown.current = true
    const duration = first ? revealMs : Math.min(CHANGE_MS, revealMs)
    const start = performance.now() + wait
    let raf = 0
    let finished = false
    let current = from
    const frame = (now: number) => {
      const u = (now - start) / duration
      const p = easeOutExpo(u)
      if (p >= 1) {
        el.textContent = text
        el.style.removeProperty('--count')
        shown.current = to
        finished = true
        raf = 0
        return
      }
      current = from + (to - from) * p
      el.textContent = formatStatValue(parsed, current)
      if (colour) el.style.setProperty('--count', growth(u))
      raf = requestAnimationFrame(frame)
    }
    el.textContent = formatStatValue(parsed, from)
    if (colour) el.style.setProperty('--count', growth(0))
    raf = requestAnimationFrame(frame)
    return () => {
      if (raf) cancelAnimationFrame(raf)
      el.style.removeProperty('--count')
      // Avbruten innan målet (React StrictMode kör effekten två gånger i
      // utveckling, eller värdet ändrades): nästa körning räknar vidare
      // därifrån det var.
      if (!finished) {
        shown.current = current
        if (colour) grown.current = false
      }
    }
  }, [text, wait, revealMs])

  // Tal har alltid samma bredd per siffra, så raden inte hoppar medan det räknas.
  return (
    <span ref={ref} className={`count-num${className ? ` ${className}` : ''}`} style={{ fontVariantNumeric: 'tabular-nums' }}>
      {text}
    </span>
  )
}
