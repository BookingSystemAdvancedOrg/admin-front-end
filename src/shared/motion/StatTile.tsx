import { helpSlug } from '../helpId'
import type { CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import { Num, REVEAL_MS, SERVICE_MS } from './Num'
import type { NumPace } from './Num'
import { staggerIndex } from './stagger'
import { TrendBadge } from '../TrendBadge'
import { useTrendPop } from './useTrendPop'
import { toneClass } from '../trend'
import type { Trend } from '../trend'

const NUM_STAGGER_MS = 40

export interface StatTileProps {
  label: string
  /** Färdigformaterat värde ("12", "1 250 kr", "-"). Räknas upp när det kommer. */
  value: string
  /** Med `to` blir hela rutan en länk. */
  to?: string
  onClick?: () => void
  tone?: 'attention'
  /** Datan är inte här än: rutan står tom och väntar. */
  loading?: boolean
  /** Hämtningen misslyckades: "-" i stället för ett tal som inte stämmer. */
  failed?: boolean
  /** "service": talen står klara på 300 ms, alla på en gång (Num.tsx). */
  pace?: NumPace
  /** Ordningsnummer i raden: varje ruta börjar lite efter den förra. */
  index?: number
  /** Hur det går mot jämförelsen (shared/trend): talet blir grönt eller rött och förändringen står uppe till höger. */
  trend?: Trend
  className?: string
}

/**
 * Nyckeltalsruta som ett kvitto (receiptTile.css): rubrik, streckad linje och
 * siffra (och ev. trendchip). Siffran räknas upp till det riktiga värdet.
 */
export function StatTile({
  label,
  value,
  to,
  onClick,
  tone,
  loading = false,
  failed = false,
  pace,
  index = 0,
  trend,
  className = '',
}: StatTileProps) {
  const text = failed ? '-' : value
  const shownTrend = loading || failed ? undefined : trend
  const trendTone = shownTrend?.tone ?? 'neutral'
  const landed = pace === 'service' ? SERVICE_MS : staggerIndex(index) * NUM_STAGGER_MS + REVEAL_MS
  // Lyser upp när talet nästan landat och blivit grönt.
  const valueRef = useTrendPop<HTMLParagraphElement>(trendTone, landed - 200)
  const help = { 'data-help': `kpi:${helpSlug(label)}` }
  // "Att hantera" är blå bara när det finns något att hantera; vid 0 är den papper.
  const shownTone = tone === 'attention' && !loading && (failed || /^\D*0(?![\d,])/.test(value.trim())) ? undefined : tone
  const classes = `admin-card stat-tile${to || onClick ? ' stat-tile--link' : ''}${shownTone ? ` stat-tile--${shownTone}` : ''} ${className}`
  const body = (
    <>
      <p className="stat-tile-label">{label}</p>
      <p
        ref={valueRef}
        className={`stat-tile-value${toneClass(trendTone)}`}
        style={{ '--stat-len': Math.max(text.length, 3) } as CSSProperties}
      >
        {loading ? '…' : <Num pace={pace} delayMs={staggerIndex(index) * NUM_STAGGER_MS}>{text}</Num>}
      </p>
      {shownTrend && <TrendBadge trend={shownTrend} chip className="stat-tile-delta" />}
    </>
  )

  if (to) {
    return (
        <Link to={to} className={classes} {...help}>
          {body}
        </Link>
    )
  }
  if (onClick) {
    return (
        <button type="button" className={classes} onClick={onClick} {...help}>
          {body}
        </button>
    )
  }
  return (
      <div className={classes} {...help}>
        {body}
      </div>
  )
}
