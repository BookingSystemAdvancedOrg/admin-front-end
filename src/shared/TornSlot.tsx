import type { ReactNode } from 'react'

/**
 * En plats i nyckeltalsraden för ett kvitto med riven nederkant (brand.css).
 * Skuggan är ett eget, stilla lager bakom kvittot (förritad oskärpa i
 * tändernas form) i stället för ett filter över hela raden: talen som räknas
 * upp, vätskan och krusningarna i rutan ritar då aldrig om skuggan.
 */
export function TornSlot({ children }: { children: ReactNode }) {
  return (
    <div className="torn-slot">
      <span className="torn-shadow" aria-hidden="true" />
      {children}
    </div>
  )
}
