import { useRef } from 'react'
import { helpSlug } from '../helpId'
import type { CSSProperties, PointerEvent } from 'react'
import { Link } from 'react-router-dom'
import { Num, REVEAL_MS, SERVICE_MS } from './Num'
import type { NumPace } from './Num'
import { staggerIndex } from './stagger'
import { useLiquidFill } from './useLiquidFill'
import { useMotionAllowed } from './MotionScope'
import { TrendBadge } from '../TrendBadge'
import { useTrendPop } from './useTrendPop'
import { toneClass } from '../trend'
import { TornSlot } from '../TornSlot'
import type { Trend } from '../trend'

/** Vätskan (en gång per inloggning) får ta sin tid; talen (varje besök) inte. */
const LIQUID_STAGGER_MS = 140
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
 * Nyckeltalsruta, bara rubrik och siffra (och ev. trendchip), som fylls med vätska när siffran kommer (samma vatten som
 * Översikt): strålen häller i från ovan, ytan gungar och siffran räknas upp
 * exponentiellt till det riktiga värdet. Pekaren rör vid ytan. Texten
 * ligger alltid ovanpå. Bara första gången sidan visas i fliken
 * (MotionScope); sedan, och med "minska rörelse", visas slutläget direkt.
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
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const tileRef = useRef<HTMLElement>(null)
  const allowed = useMotionAllowed()
  const text = failed ? '-' : value
  const shownTrend = loading || failed ? undefined : trend
  const trendTone = shownTrend?.tone ?? 'neutral'
  const landed = pace === 'service' ? SERVICE_MS : staggerIndex(index) * NUM_STAGGER_MS + REVEAL_MS
  // Lyser upp när talet nästan landat och blivit grönt.
  const valueRef = useTrendPop<HTMLParagraphElement>(trendTone, landed - 200)
  const liquid = useLiquidFill(tileRef, canvasRef, { active: !loading, enabled: allowed, index, staggerMs: LIQUID_STAGGER_MS, reveal: true })

  const touch = (e: PointerEvent<HTMLElement>, force: number) => {
    const tile = tileRef.current
    if (!tile) return
    const rect = tile.getBoundingClientRect()
    liquid.touch((e.clientX - rect.left) / rect.width, force)
  }
  const handlers = {
    onPointerEnter: (e: PointerEvent<HTMLElement>) => touch(e, 3.5),
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      if (Math.random() < 0.25) touch(e, 0.35)
    },
    onPointerLeave: (e: PointerEvent<HTMLElement>) => touch(e, -2),
  }
  const help = { 'data-help': `kpi:${helpSlug(label)}` }
  // "Att hantera" är blå bara när det finns något att hantera; vid 0 är den papper.
  const shownTone = tone === 'attention' && !loading && (failed || /^\D*0(?![\d,])/.test(value.trim())) ? undefined : tone
  const classes = `admin-card stat-tile${to || onClick ? ' stat-tile--link' : ''}${shownTone ? ` stat-tile--${shownTone}` : ''} ${className}`
  const body = (
    <>
      <canvas ref={canvasRef} className="stat-tile-liquid" aria-hidden="true" />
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
      <TornSlot>
        <Link ref={tileRef as React.RefObject<HTMLAnchorElement>} to={to} className={classes} {...help} {...handlers}>
          {body}
        </Link>
      </TornSlot>
    )
  }
  if (onClick) {
    return (
      <TornSlot>
        <button ref={tileRef as React.RefObject<HTMLButtonElement>} type="button" className={classes} onClick={onClick} {...help} {...handlers}>
          {body}
        </button>
      </TornSlot>
    )
  }
  return (
    <TornSlot>
      <div ref={tileRef as React.RefObject<HTMLDivElement>} className={classes} {...help} {...handlers}>
        {body}
      </div>
    </TornSlot>
  )
}
