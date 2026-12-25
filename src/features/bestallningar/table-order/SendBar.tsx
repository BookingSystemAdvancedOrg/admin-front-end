import { createPortal } from 'react-dom'
import type { CSSProperties, ReactNode } from 'react'
import { Icon } from '../../../shared/Icon'
import { Num } from '../../../shared/motion/Num'
import { kronor } from '../ordersApi'
import { useSupport } from '../../../shared/support'

/**
 * Phones and tablets in portrait: the order lives in a sheet, and this bar
 * at the bottom shows how much is in it and opens it, with Skicka beside it.
 * Rendered in <body>
 * so it stays at the bottom of the screen (the page's glass would make
 * position: fixed relative to the content area).
 */
export function SendBar({
  count,
  total,
  open,
  onToggle,
  send,
  label,
  style,
  phone = false,
  courses = '',
}: {
  count: number
  total: number
  open: boolean
  onToggle: () => void
  send: ReactNode
  label: string
  style?: CSSProperties
  phone?: boolean
  /** Phones: "Dryck 1 · Förrätt 1", or what waits. */
  courses?: string
}) {
  const support = useSupport() !== null
  const summary = (
    <>{count === 1 ? '1 rätt' : `${count} rätter`}{!support && <> · <Num>{kronor(total)}</Num></>}</>
  )
  return createPortal(
    <div className={`to-sendbar${phone ? ' to-sendbar--phone' : ''}${open ? ' is-open' : ''}`} style={style} role="region" aria-label="Beställning">
      <button type="button" className="to-sendbar-sum" onClick={onToggle} aria-expanded={open} aria-controls="to-sheet">
        {phone ? (
          <>
            <span className="to-sendbar-count">{count ? summary : 'Redan skickat'}</span>
            <span className="to-sendbar-courses">{courses}</span>
            <span className="to-sendbar-open">
              <Icon name="chevron-down" size={20} className="to-flip" />
            </span>
          </>
        ) : (
          <>
            <span className="to-sendbar-label">{label}</span>
            <span className="to-sendbar-count">{summary}</span>
            <span className="to-sendbar-open">
              {open ? 'Dölj' : 'Visa'}
              <Icon name="chevron-down" size={16} className={open ? '' : 'to-flip'} />
            </span>
          </>
        )}
      </button>
      {send}
    </div>,
    document.body,
  )
}
