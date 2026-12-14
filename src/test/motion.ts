import { vi } from 'vitest'

/** matchMedia där "minska rörelse" är på eller av (allt annat svarar nej). */
export function mockReducedMotion(reduce: boolean): () => void {
  const before = window.matchMedia
  window.matchMedia = (query: string) =>
    ({
      matches: reduce && query.includes('prefers-reduced-motion: reduce'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList
  return () => {
    window.matchMedia = before
  }
}

/** Element.animate (jsdom har ingen): samlar alla anrop så att testet kan läsa nyckelbilderna. */
export function mockAnimate() {
  const calls: { el: Element; frames: Keyframe[] }[] = []
  const animate = vi.fn(function (this: Element, frames: Keyframe[]) {
    calls.push({ el: this, frames })
    return { onfinish: null, cancel: () => {}, finished: Promise.resolve() } as unknown as Animation
  })
  const proto = HTMLElement.prototype as unknown as { animate?: unknown }
  const before = proto.animate
  proto.animate = animate
  return {
    calls,
    /** Någon nyckelbild med transform (flytt) bland anropen? */
    moved: () => calls.some((c) => c.frames.some((f) => typeof f.transform === 'string' && f.transform !== 'none')),
    restore: () => {
      proto.animate = before
    },
  }
}
