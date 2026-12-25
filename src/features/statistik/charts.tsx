import { useContext, useEffect, useId, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { ChartTip } from '../../shared/ChartTip'
import { useChartTip } from '../../shared/chartTipState'
import type { TipContent } from '../../shared/chartTipState'
import { reducedMotion } from '../../shared/motion/countUp'
import { spreadStyle, staggerStyle } from '../../shared/motion/stagger'
import { axisTicks, heatStep, niceMax, tickLabel } from './chartScale'
import { ChartTableView } from './chartView'
import { fmtPct } from './stats'

/**
 * Små SVG-diagram i admin-panelens tryckstil, utan beroenden: bläck på
 * papper, skrivarens röda för det som sticker ut, stål för förra perioden.
 * Varje diagram ritas i kortets verkliga bredd (texten behåller sin
 * storlek på mobil), namnger sina värden för skärmläsare och kan visas som
 * tabell (kortets knapp Tabell). Staplarna växer upp en gång; med "minska
 * rörelse" står allt stilla. Varje punkt visar ett verktygstips vid hovring,
 * tryck och tangentbord (ChartTip).
 */

const H = 220
const PAD = { top: 16, right: 12, bottom: 30, left: 52 }

function useWidth(fallback = 640): [RefObject<HTMLElement | null>, number] {
  const ref = useRef<HTMLElement | null>(null)
  const [width, setWidth] = useState(fallback)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const measure = () => setWidth(Math.max(260, Math.round(el.getBoundingClientRect().width) || fallback))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [fallback])
  return [ref, width]
}

/**
 * Tabellen bakom varje diagram, för den som vill ha siffrorna. Långa tabeller
 * rullar inom sig själva med rubrikraden (och i en matris även första
 * kolumnen) kvar på plats.
 */
export function ChartTable({ caption, head, rows, rowHeaders = false }: {
  caption: string
  head: string[]
  rows: (string | number)[][]
  /** Första cellen i varje rad är radens rubrik (veckodagen i en matris). */
  rowHeaders?: boolean
}) {
  return (
    <div className="sk-table">
      <div className="sk-table-scroll" tabIndex={0} role="region" aria-label={`${caption}, tabell`}>
        <table className={rowHeaders ? 'sk-table-matrix' : undefined}>
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              {head.map((h) => (
                <th key={h} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {r.map((c, j) =>
                  rowHeaders && j === 0 ? (
                    <th key={j} scope="row">
                      {c}
                    </th>
                  ) : (
                    <td key={j}>{c}</td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function Empty({ text }: { text: string }) {
  return <p className="sk-empty">{text}</p>
}

export interface ColumnPoint {
  key: string
  /** Kort etikett under stapeln. */
  label: string
  value: number
  /** Samma mått i förra perioden (ritas som en stålgrå linje). */
  previous?: number
  /** Vilka dagar det förra värdet gäller, i verktygstipset (annars hela jämförelsens datum). */
  previousHeading?: string
  /** Hela meningen, för skärmläsare. */
  title: string
  /** Extra rad i verktygstipset, t.ex. "i 12 bokningar". */
  detail?: string
  /** Verktygstipsets rubrik när etiketten inte räcker ("v.52, hittills"). */
  heading?: string
  /** Stapeln som kortets rubrik nämner. */
  highlight?: boolean
}

/** Stående staplar per dag, förra perioden som en grå linje över samma dagar. */
export function ColumnChart({
  points,
  unit,
  format,
  ariaLabel,
  seriesLabel,
  previousLabel,
  tableHead,
  tableRows,
}: {
  points: ColumnPoint[]
  unit: 'kr' | 'count'
  format: (v: number) => string
  ariaLabel: string
  seriesLabel: string
  previousLabel?: string
  tableHead: string[]
  tableRows: (string | number)[][]
}) {
  const id = useId()
  const [ref, W] = useWidth()
  const tip = useChartTip(points.length)
  const asTable = useContext(ChartTableView)
  if (asTable) return <ChartTable caption={ariaLabel} head={tableHead} rows={tableRows} />
  if (points.length === 0 || points.every((p) => p.value === 0 && !p.previous)) return <Empty text="Inget att visa i perioden." />
  const hasPrev = points.some((p) => p.previous !== undefined)
  const max = niceMax(Math.max(...points.map((p) => Math.max(p.value, p.previous ?? 0)), 1))
  const ticks = axisTicks(max, unit)
  // The y axis is as wide as its longest label ("18,8 tkr"): mono, about 6,4 px per character.
  const left = Math.max(36, Math.ceil(Math.max(...ticks.map((t) => tickLabel(t, unit).length)) * 6.4) + 14)
  const innerW = W - left - PAD.right
  const innerH = H - PAD.top - PAD.bottom
  const slot = innerW / points.length
  // bars never overlap: a long period (a year of days) gets thin bars, not a solid block
  const barW = Math.min(30, Math.max(slot * 0.62, Math.min(4, slot * 0.85)))
  const y = (v: number) => PAD.top + innerH - (Math.max(0, v) / max) * innerH
  const x = (i: number) => left + slot * i + slot / 2
  // mono, about 6,4 px per character: "Mån" fits seven across a phone, "25 nov" fewer
  const labelW = Math.max(...points.map((p) => p.label.length)) * 6.4 + 10
  const labelEvery = Math.ceil(points.length / Math.max(3, Math.floor(innerW / labelW)))
  const peak = points.reduce((best, p, i) => (p.value > points[best].value ? i : best), 0)
  // over its bar, and inside the chart: half the text's own width (bold mono, about 6,6 px per character)
  const peakHalf = (format(points[peak].value).length * 6.6) / 2 + 2
  const line = hasPrev
    ? points
        .map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.previous ?? 0).toFixed(1)}`)
        .join(' ')
    : ''
  const a = tip.active
  const ap = a !== null ? points[a] : null
  const content: TipContent | null = ap
    ? {
        heading: ap.heading ?? ap.label,
        rows: [
          { label: seriesLabel, value: format(ap.value), tone: 'ink' },
          ...(hasPrev && ap.previous !== undefined ? [{ label: ap.previousHeading ?? previousLabel ?? 'Förra perioden', value: format(ap.previous), tone: 'line' as const }] : []),
        ],
        note: ap.detail,
      }
    : null
  return (
    <figure className="sk-chart sk-columns chart-tip-host" ref={ref as RefObject<HTMLElement>}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width={W}
        height={H}
        role="img"
        aria-labelledby={`${id}-t`}
        className="sk-svg chart-tip-surface"
        {...tip.surface}
      >
        <title id={`${id}-t`}>{ariaLabel}</title>
        {a !== null && <rect x={left + slot * a} y={PAD.top} width={slot} height={innerH} className="chart-band" />}
        {ticks.map((t) => (
          <g key={t}>
            <line x1={left} x2={W - PAD.right} y1={y(t)} y2={y(t)} className="sk-grid" />
            <text x={left - 8} y={y(t) + 4} textAnchor="end" className="sk-tick">
              {tickLabel(t, unit)}
            </text>
          </g>
        ))}
        {points.map((p, i) => (
          <g key={p.key}>
            <rect
              x={x(i) - barW / 2}
              y={y(p.value)}
              width={barW}
              height={Math.max(0, PAD.top + innerH - y(p.value))}
              rx={2}
              className={`sk-bar sk-bar--grow${p.highlight ? ' sk-bar--peak' : ''}`}
              style={spreadStyle(i, points.length)}
            />
            {i % labelEvery === 0 && (
              <text x={x(i)} y={H - 10} textAnchor="middle" className="sk-tick">
                {p.label}
              </text>
            )}
          </g>
        ))}
        {hasPrev && <path d={line} className="sk-line sk-line--draw" />}
        {points[peak].value > 0 && (
          <text
            x={Math.min(Math.max(x(peak), left + peakHalf), W - PAD.right - peakHalf)}
            y={Math.max(12, y(points[peak].value) - 6)}
            textAnchor="middle"
            className="sk-value sk-value--halo"
          >
            {format(points[peak].value)}
          </text>
        )}
        {points.map((p, i) => (
          <rect key={p.key} x={left + slot * i} y={PAD.top} width={slot} height={innerH + PAD.bottom} className="chart-hit" {...tip.hit(i)} />
        ))}
      </svg>
      <ChartTip
        tip={tip}
        at={ap ? { x: x(a!), y: Math.min(y(ap.value), hasPrev ? y(ap.previous ?? 0) : Infinity) } : null}
        content={content}
      />
      {hasPrev && previousLabel && (
        <figcaption className="sk-legend">
          <span>
            <i className="sk-swatch sk-swatch--bar" aria-hidden="true" />
            {seriesLabel}
          </span>
          <span>
            <i className="sk-swatch sk-swatch--line" aria-hidden="true" />
            {previousLabel}
          </span>
        </figcaption>
      )}
    </figure>
  )
}

export interface BarRow {
  key: string
  label: string
  value: number
  /** Hela meningen, för skärmläsare. */
  title: string
  /** Etiketten i verktygstipset när den korta etiketten inte räcker ("Förfr." blir "Förfrågningar"). */
  heading?: string
  /** Extra rad i verktygstipset, t.ex. "8 gäster". */
  detail?: string
  /** Stapeln som kortets rubrik nämner (lika stora märks båda). */
  highlight?: boolean
}

/** Liggande staplar (timmar, veckodagar): värdet vid spetsen. */
export function BarChart({ rows, format, seriesLabel, ariaLabel, tableHead, tableRows }: {
  rows: BarRow[]
  format: (v: number) => string
  /** Vad värdet är ("Bokningar", "Beläggning"), i verktygstipset. */
  seriesLabel: string
  ariaLabel: string
  tableHead: string[]
  tableRows: (string | number)[][]
}) {
  const id = useId()
  const [ref, W] = useWidth()
  const tip = useChartTip(rows.length)
  const asTable = useContext(ChartTableView)
  if (asTable) return <ChartTable caption={ariaLabel} head={tableHead} rows={tableRows} />
  if (rows.length === 0 || rows.every((r) => r.value === 0)) return <Empty text="Inget att visa i perioden." />
  const max = Math.max(...rows.map((r) => r.value), 1)
  const rowH = 26
  // Etiketterna får plats ("Samma dag", "Större bord"); mono, ungefär 7,5 px per tecken.
  const labelW = Math.min(120, Math.max(44, Math.max(...rows.map((r) => r.label.length)) * 7.5 + 10))
  const valueW = 56
  const h = rows.length * rowH + 6
  const innerW = Math.max(40, W - labelW - valueW - 8)
  const a = tip.active
  const ar = a !== null ? rows[a] : null
  const cyOf = (i: number) => i * rowH + rowH / 2 + 3
  return (
    <figure className="sk-chart chart-tip-host" ref={ref as RefObject<HTMLElement>}>
      <svg
        viewBox={`0 0 ${W} ${h}`}
        width={W}
        height={h}
        role="img"
        aria-labelledby={`${id}-t`}
        className="sk-svg chart-tip-surface"
        {...tip.surface}
      >
        <title id={`${id}-t`}>{ariaLabel}</title>
        {a !== null && <rect x={0} y={a * rowH + 3} width={W} height={rowH} rx={2} className="chart-band" />}
        {rows.map((r, i) => {
          const w = (r.value / max) * innerW
          const cy = cyOf(i)
          return (
            <g key={r.key}>
              <text x={labelW - 8} y={cy + 4} textAnchor="end" className="sk-tick">
                {r.label}
              </text>
              <rect
                x={labelW}
                y={cy - 8}
                width={Math.max(r.value > 0 ? 3 : 0, w)}
                height={16}
                rx={2}
                className={`sk-bar sk-bar--row${r.highlight ? ' sk-bar--peak' : ''}`}
                style={staggerStyle(i)}
              />
              <text x={labelW + Math.max(r.value > 0 ? 3 : 0, w) + 8} y={cy + 4} className="sk-value">
                {r.value > 0 ? format(r.value) : ''}
              </text>
            </g>
          )
        })}
        {rows.map((r, i) => (
          <rect key={r.key} x={0} y={i * rowH + 3} width={W} height={rowH} className="chart-hit" {...tip.hit(i)} />
        ))}
      </svg>
      <ChartTip
        tip={tip}
        at={ar ? { x: labelW + Math.max(ar.value > 0 ? 3 : 0, (ar.value / max) * innerW) / 2, y: cyOf(a!) - 8 } : null}
        content={ar ? { heading: ar.heading ?? ar.label, rows: [{ label: seriesLabel, value: format(ar.value), tone: 'ink' }], note: ar.detail } : null}
      />
    </figure>
  )
}

/* --- Ringen ---------------------------------------------------------------- */

export type RingTone = 'ink' | 'red' | 'danger' | 'steel' | 'muted'

export interface RingSegment {
  key: string
  label: string
  value: number
  tone: RingTone
}

const SIZE = 150

/** Delar en tom-text i två rader vid mellanrummet närmast mitten ("Inget betalt" / "än"). */
function ringLines(text: string): string[] {
  if (text.length <= 10 || !text.includes(' ')) return [text]
  const mid = text.length / 2
  let at = -1
  for (let i = 0; i < text.length; i++) if (text[i] === ' ' && (at < 0 || Math.abs(i - mid) < Math.abs(at - mid))) at = i
  return [text.slice(0, at), text.slice(at + 1)]
}
const R = 58
const C = 2 * Math.PI * R

/**
 * En ring som delar en helhet i några delar, med den första delens andel i
 * mitten och en förklaring som skriver ut varje andel, så att färgen aldrig
 * är enda signalen. Bågarna växer in en gång när ringen visas.
 */
export function Ring({ title, segments, total, centerLabel, empty, format, valueLabel = 'Antal' }: {
  title: string
  segments: RingSegment[]
  total: number
  centerLabel: string
  empty: string
  format: (n: number) => string
  /** Vad värdet är i verktygstipset ("Antal", "Belopp"). */
  valueLabel?: string
}) {
  const id = useId()
  const [grown, setGrown] = useState(() => reducedMotion())
  const tip = useChartTip(total > 0 ? segments.length : 0)
  useEffect(() => {
    if (grown) return
    const t = requestAnimationFrame(() => setGrown(true))
    return () => cancelAnimationFrame(t)
  }, [grown])
  const shares = segments.map((s) => ({ ...s, share: total > 0 ? Math.max(0, Math.min(1, Math.max(0, s.value) / total)) : 0 }))
  const hero = shares[0]
  // Varje båge börjar där den förra slutade.
  const starts = shares.reduce<number[]>((acc, _s, i) => [...acc, (acc[i - 1] ?? 0) + (i > 0 ? C * shares[i - 1].share : 0)], [])
  const arcs = shares.map((s, i) => {
    const length = grown ? C * s.share : 0
    return { ...s, dash: `${length} ${Math.max(0, C - length)}`, offset: -starts[i] }
  })
  // Bågen under pekaren: vinkeln från mitten (medurs från klockan tolv) och
  // avståndet till ringen, så att mitten och hörnen inte räknas.
  const pick = (e: { clientX: number; clientY: number }) => {
    const svg = tip.svg
    if (!svg || total <= 0) return
    const r = svg.getBoundingClientRect()
    const dx = ((e.clientX - r.left) / r.width) * SIZE - SIZE / 2
    const dy = ((e.clientY - r.top) / r.height) * SIZE - SIZE / 2
    const dist = Math.hypot(dx, dy)
    if (dist < R - 16 || dist > R + 16) return tip.set(null)
    const turn = ((Math.atan2(dy, dx) + Math.PI / 2 + 2 * Math.PI) % (2 * Math.PI)) / (2 * Math.PI)
    const i = shares.findIndex((_s, k) => turn * C >= starts[k] && turn * C < starts[k] + C * shares[k].share)
    tip.set(i >= 0 ? i : null)
  }
  const a = tip.active
  const as = a !== null ? shares[a] : null
  const mid = as ? ((starts[a!] + (C * as.share) / 2) / C) * 2 * Math.PI - Math.PI / 2 : 0
  return (
    <figure className="sk-ring chart-tip-host" aria-labelledby={`${id}-t`}>
      <figcaption className="sr-only" id={`${id}-t`}>
        {title}
      </figcaption>
      <svg
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        className="sk-ring-svg chart-tip-surface"
        role="img"
        aria-label={`${title}: ${shares.map((s) => `${s.label} ${total > 0 ? fmtPct(s.share * 100) : '-'}`).join(', ')}`}
        {...tip.surface}
        onPointerMove={pick}
        onPointerDown={pick}
      >
        <circle cx={SIZE / 2} cy={SIZE / 2} r={R} className="sk-ring-track" />
        <g transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}>
          {arcs.map((arc, i) => (
            <circle
              key={arc.key}
              cx={SIZE / 2}
              cy={SIZE / 2}
              r={R}
              className={`sk-ring-seg sk-ring-seg--${arc.tone}${a === i ? ' sk-ring-seg--on' : ''}`}
              strokeDasharray={arc.dash}
              strokeDashoffset={arc.offset}
            />
          ))}
        </g>
        {total > 0 && hero ? (
          <>
            <text x={SIZE / 2} y={SIZE / 2 - 2} textAnchor="middle" className="sk-ring-value">
              {fmtPct(hero.share * 100)}
            </text>
            <text x={SIZE / 2} y={SIZE / 2 + 18} textAnchor="middle" className="sk-ring-center">
              {centerLabel}
            </text>
          </>
        ) : (
          // two short lines, so the words stay inside the ring
          <text x={SIZE / 2} y={SIZE / 2 + 4} textAnchor="middle" className="sk-ring-center">
            {ringLines(empty).map((l, i, all) => (
              <tspan key={i} x={SIZE / 2} dy={i === 0 ? (all.length - 1) * -7 : 14}>
                {l}
              </tspan>
            ))}
          </text>
        )}
      </svg>
      <ChartTip
        tip={tip}
        at={as ? { x: SIZE / 2 + Math.cos(mid) * R, y: SIZE / 2 + Math.sin(mid) * R - 8 } : null}
        content={
          as
            ? {
                heading: as.label,
                rows: [
                  { label: 'Andel', value: fmtPct(as.share * 100), tone: as.tone === 'danger' ? 'red' : as.tone },
                  { label: valueLabel, value: format(as.value) },
                ],
              }
            : null
        }
      />
      <ul className="sk-ring-legend">
        {shares.map((s) => (
          <li key={s.key}>
            <i className={`sk-swatch sk-swatch--${s.tone}`} aria-hidden="true" />
            <span className="sk-ring-label">{s.label}</span>
            <span className="sk-ring-pct">{total > 0 ? fmtPct(s.share * 100) : '-'}</span>
            <span className="sk-ring-amount">{format(s.value)}</span>
          </li>
        ))}
      </ul>
    </figure>
  )
}

/* --- Värmekartan: veckodag x timme ------------------------------------------- */

export interface HeatCell {
  row: number
  col: number
  value: number | null
  title: string
}

/**
 * Beläggning per veckodag och timme. Varje ruta skriver ut sitt värde, så
 * styrkan aldrig är enda signalen; tabellen ligger bakom "Visa som tabell".
 */
export function Heatmap({ rows, cols, cells, ariaLabel, tableHead, tableRows }: {
  rows: string[]
  cols: string[]
  cells: HeatCell[]
  ariaLabel: string
  /** Matrisen: första kolumnen är raden (veckodagen), sedan en kolumn per timme. */
  tableHead: string[]
  tableRows: (string | number)[][]
}) {
  const id = useId()
  const [ref, W] = useWidth()
  const tip = useChartTip(rows.length * cols.length, cols.length)
  const asTable = useContext(ChartTableView)
  if (asTable) return <ChartTable caption={ariaLabel} head={tableHead} rows={tableRows} rowHeaders />
  if (cells.length === 0 || cols.length === 0) return <Empty text="Inga öppettider eller bord att räkna på i perioden." />
  const labelW = 40
  const top = 22
  const gap = 2
  const cellW = Math.max(18, Math.floor((W - labelW) / cols.length) - gap)
  const cellH = 28
  const width = labelW + cols.length * (cellW + gap)
  const height = top + rows.length * (cellH + gap)
  const byKey = new Map(cells.map((c) => [`${c.row}|${c.col}`, c]))
  const showValues = cellW >= 26
  const labelEvery = cellW >= 30 ? 1 : 2
  const a = tip.active
  const ar = a !== null ? Math.floor(a / cols.length) : 0
  const ac = a !== null ? a % cols.length : 0
  const acell = a !== null ? byKey.get(`${ar}|${ac}`) : undefined
  const avalue = acell && acell.value !== null ? fmtPct(acell.value) : 'Stängt'
  return (
    <figure className="sk-chart sk-heat chart-tip-host" ref={ref as RefObject<HTMLElement>}>
      <div className="sk-heat-scroll">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          width={width}
          height={height}
          role="img"
          aria-labelledby={`${id}-t`}
          className="sk-svg chart-tip-surface"
          {...tip.surface}
        >
          <title id={`${id}-t`}>{ariaLabel}</title>
          {cols.map((c, j) =>
            j % labelEvery === 0 ? (
              <text key={c} x={labelW + j * (cellW + gap) + cellW / 2} y={14} textAnchor="middle" className="sk-tick">
                {c}
              </text>
            ) : null,
          )}
          {rows.map((r, i) => (
            <g key={r}>
              <text x={labelW - 8} y={top + i * (cellH + gap) + cellH / 2 + 4} textAnchor="end" className="sk-tick">
                {r}
              </text>
              {cols.map((c, j) => {
                const cell = byKey.get(`${i}|${j}`)
                const step = heatStep(cell?.value ?? null)
                const x = labelW + j * (cellW + gap)
                const y = top + i * (cellH + gap)
                return (
                  <g key={c}>
                    <rect
                      x={x}
                      y={y}
                      width={cellW}
                      height={cellH}
                      rx={2}
                      className={`sk-heat-cell sk-heat-cell--${step < 0 ? 'none' : step}${a === i * cols.length + j ? ' sk-heat-cell--on' : ''}`}
                      {...tip.hit(i * cols.length + j)}
                    />
                    {showValues && cell && cell.value !== null && (
                      <text x={x + cellW / 2} y={y + cellH / 2 + 4} textAnchor="middle" className={`sk-heat-value${step >= 3 ? ' sk-heat-value--on' : ''}`}>
                        {Math.round(cell.value)}
                      </text>
                    )}
                  </g>
                )
              })}
            </g>
          ))}
        </svg>
      </div>
      <ChartTip
        tip={tip}
        at={a !== null ? { x: labelW + ac * (cellW + gap) + cellW / 2, y: top + ar * (cellH + gap) } : null}
        content={a !== null ? { heading: `${rows[ar]} kl. ${cols[ac]}`, rows: [{ label: 'Beläggning', value: avalue }] } : null}
      />
      <figcaption className="sk-legend sk-heat-legend">
        <span className="sk-heat-legend-label">Beläggning</span>
        {['0-19', '20-39', '40-59', '60-79', '80-100'].map((label, i) => (
          <span key={label}>
            <i className={`sk-swatch sk-heat-cell--${i}`} aria-hidden="true" />
            {label}&nbsp;%
          </span>
        ))}
      </figcaption>
    </figure>
  )
}
