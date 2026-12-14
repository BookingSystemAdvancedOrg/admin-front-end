import { useLayoutEffect, useRef } from 'react'
import { rollDigits } from './roll'

/**
 * Text vars siffror rullar när den ändras (nedräkningen på bordet): ingen
 * uppräkning, bara de siffror som bytts rullar (roll.ts). Första gången
 * står texten direkt.
 */
export function RollText({ children, className }: { children: string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  const shown = useRef(children)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || shown.current === children) return
    const from = shown.current
    shown.current = children
    return rollDigits(el, from, children)
  }, [children])
  return (
    <span ref={ref} className={className}>
      {children}
    </span>
  )
}
