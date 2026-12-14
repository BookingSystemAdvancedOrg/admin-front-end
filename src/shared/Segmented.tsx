import { useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, ReactNode } from 'react'
import './segmented.css'
import { thumbParts } from './segmentedThumb'
import type { Thumb } from './segmentedThumb'

export interface SegOption<V extends string> {
  value: V
  label: ReactNode
  /** Fler klasser på knappen (t.ex. en prick för valda bord). */
  className?: string
  disabled?: boolean
}

/**
 * Det enda segmenterade reglaget (Bord/Beställningar/Köksskärm, Karta/Kort,
 * våningarna): role=tablist med rörlig fokus (vänster/höger, Home/End).
 * Ett enda märke (tummen) glider under den valda fliken (240 ms, --e-move)
 * i stället för att bakgrunden hoppar; texten byter färg på 140 ms. Bara
 * transform rör sig: tummen är två runda ändar som flyttas och en mitt som
 * flyttas och sträcks (scaleX), så att den förblir ett piller även när
 * flikarna är olika breda.
 * Innan tummen mätts (och i jsdom) har den valda fliken sin vanliga bakgrund.
 */
export function Segmented<V extends string>({
  options,
  value,
  onChange,
  label,
  className = '',
  kind = 'tabs',
}: {
  options: SegOption<V>[]
  value: V | null
  onChange: (next: V) => void
  label: string
  className?: string
  /** 'pressed': en omkopplare (role=group, aria-pressed), t.ex. 2D/3D. */
  kind?: 'tabs' | 'pressed'
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [thumb, setThumb] = useState<Thumb | null>(null)
  const [ready, setReady] = useState(false)
  const keys = options.map((o) => o.value).join('|')

  useLayoutEffect(() => {
    const box = ref.current
    if (!box) return
    const place = () => {
      const btn = box.querySelector<HTMLElement>(':scope > button.active')
      if (!btn || btn.offsetWidth === 0) {
        setThumb(null)
        return
      }
      const next: Thumb = { x: btn.offsetLeft, y: btn.offsetTop, w: btn.offsetWidth, h: btn.offsetHeight }
      setThumb((prev) => (prev && prev.x === next.x && prev.y === next.y && prev.w === next.w && prev.h === next.h ? prev : next))
    }
    place()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(place)
    ro.observe(box)
    box.querySelectorAll(':scope > button').forEach((b) => ro.observe(b))
    return () => ro.disconnect()
  }, [value, keys])

  // Första placeringen utan rörelse; därefter glider tummen.
  useLayoutEffect(() => {
    if (!thumb || ready) return
    const id = requestAnimationFrame(() => setReady(true))
    return () => cancelAnimationFrame(id)
  }, [thumb, ready])

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const enabled = options.filter((o) => !o.disabled)
    if (enabled.length === 0) return
    const at = Math.max(0, enabled.findIndex((o) => o.value === value))
    let next = -1
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (at + 1) % enabled.length
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (at - 1 + enabled.length) % enabled.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = enabled.length - 1
    if (next < 0) return
    e.preventDefault()
    const target = enabled[next]
    if (target.value !== value) onChange(target.value)
    Array.from(ref.current?.querySelectorAll<HTMLElement>('[data-seg]') ?? []).find((b) => b.dataset.seg === target.value)?.focus()
  }

  const hasSelected = options.some((o) => o.value === value)
  return (
    <div
      ref={ref}
      className={`segctl${thumb ? ' segctl--thumb' : ''}${ready ? ' segctl--ready' : ''}${className ? ` ${className}` : ''}`}
      role={kind === 'tabs' ? 'tablist' : 'group'}
      aria-label={label}
      onKeyDown={onKeyDown}
    >
      {thumb && (
        <span className="segctl-thumb" aria-hidden="true" style={{ '--seg-h': `${thumb.h}px` } as CSSProperties}>
          {thumbParts(thumb).map((transform, i) => (
            <i key={i} className={i === 1 ? 'segctl-thumb-mid' : 'segctl-thumb-cap'} style={{ transform }} />
          ))}
        </span>
      )}
      {options.map((o, i) => {
        const active = o.value === value
        return (
          <button
            key={o.value}
            type="button"
            role={kind === 'tabs' ? 'tab' : undefined}
            data-seg={o.value}
            aria-selected={kind === 'tabs' ? active : undefined}
            aria-pressed={kind === 'pressed' ? active : undefined}
            tabIndex={active || (!hasSelected && i === 0) ? 0 : -1}
            disabled={o.disabled}
            className={`${active ? 'active' : ''}${o.className ? ` ${o.className}` : ''}`.trim() || undefined}
            onClick={() => onChange(o.value)}
          >
            {o.label}
          </button>
        )
      })}
    </div>
  )
}
