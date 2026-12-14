import type { MouseEvent, ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Icon } from './Icon'
import { usePageTransition } from './motion/viewTransition'
import './backButton.css'

/**
 * Den enda tillbaka-knappen: en tydlig sekundär pille med pil åt vänster,
 * överst till vänster på sidan eller kortet (i en dialogs knapprad längst
 * till vänster). `to` blir en länk (ny sida), annars en knapp (steg tillbaka
 * i en guide eller dialog). Lintest: backButton.test.ts.
 */
export function BackButton({
  to,
  onClick,
  children = 'Tillbaka',
  className = '',
  disabled,
  state,
}: {
  to?: string
  /** Skickas med länken (t.ex. e-postadressen till inloggningen). */
  state?: unknown
  onClick?: (e: MouseEvent) => void
  children?: ReactNode
  className?: string
  disabled?: boolean
}) {
  const cls = `btn outline back-btn ${className}`.trim()
  const inner = (
    <>
      <Icon name="arrow-left" size={18} className="back-btn-icon" />
      <span>{children}</span>
    </>
  )
  if (to !== undefined)
    return (
      <BackLink className={cls} to={to} state={state} onClick={onClick}>
        {inner}
      </BackLink>
    )
  return (
    <button type="button" className={cls} onClick={onClick} disabled={disabled}>
      {inner}
    </button>
  )
}

/** Tillbaka till en sida: samma vy-övergång som sidomenyn (motion/viewTransition). */
function BackLink({ to, state, onClick, className, children }: { to: string; state?: unknown; onClick?: (e: MouseEvent) => void; className: string; children: ReactNode }) {
  const go = usePageTransition()
  return (
    <Link
      className={className}
      to={to}
      state={state}
      data-vt="page"
      onClick={(e) => {
        onClick?.(e)
        go(to, { state })(e)
      }}
    >
      {children}
    </Link>
  )
}
