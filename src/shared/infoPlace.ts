/** Infobubblans placering (shared/InfoTooltip.tsx), skild från komponenten så att den kan testas. */

const GAP = 8
const EDGE = 8

export type Insets = { top: number; right: number; bottom: number; left: number }
export type InfoPlace = { top: number; left: number; maxWidth: number; maxHeight: number; above: boolean }

const NONE: Insets = { top: 0, right: 0, bottom: 0, left: 0 }

/** Så bred får bubblan bli i fönstret (skärmens rundade hörn och hack borträknade). */
export function infoMaxWidth(vw: number, safe: Insets = NONE): number {
  return Math.min(320, vw - safe.left - safe.right - 2 * EDGE)
}

/**
 * Under i:et, ovanför om det saknas plats där och finns mer ovanför; mitt för
 * i:et i sidled men alltid inom fönstret. Får den inte plats åt något håll
 * begränsas höjden, och texten rullar i bubblan.
 */
export function placeInfo(
  anchor: Pick<DOMRect, 'top' | 'bottom' | 'left' | 'right'>,
  size: { width: number; height: number },
  vw: number,
  vh: number,
  safe: Insets = NONE,
): InfoPlace {
  const minTop = safe.top + EDGE
  const maxBottom = vh - safe.bottom - EDGE
  const below = maxBottom - anchor.bottom - GAP
  const over = anchor.top - GAP - minTop
  const above = below < size.height && over > below
  const maxHeight = Math.max(96, Math.floor(above ? over : below))
  const height = Math.min(size.height, maxHeight)
  const minLeft = safe.left + EDGE
  const centred = (anchor.left + anchor.right) / 2 - size.width / 2
  const left = Math.max(minLeft, Math.min(centred, vw - safe.right - EDGE - size.width))
  const top = above ? anchor.top - GAP - height : anchor.bottom + GAP
  return {
    top: Math.round(Math.max(minTop, Math.min(top, maxBottom - height))),
    left: Math.round(left),
    maxWidth: infoMaxWidth(vw, safe),
    maxHeight,
    above,
  }
}

/** "…"-menyns plats (shared/RowActions.tsx): som infobubblan, men med högerkanten i linje med knappens. */
export function placeMenu(
  anchor: Pick<DOMRect, 'top' | 'bottom' | 'left' | 'right'>,
  size: { width: number; height: number },
  vw: number,
  vh: number,
  safe: Insets = NONE,
): InfoPlace {
  const minLeft = safe.left + EDGE
  const left = Math.max(minLeft, Math.min(anchor.right - size.width, vw - safe.right - EDGE - size.width))
  return { ...placeInfo(anchor, size, vw, vh, safe), left: Math.round(left) }
}
