import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import type { Floor, TableElement } from '../../layout-editor/data'
import { Icon } from '../../../shared/Icon'
import { tableTitle } from '../../../shared/tables'
import { holdProgress, holdSpoken, holdText, holdWindow, useLiveNow } from './holdTimer'
import { canOrder, firstName, hhmm, legendStates, MAP_STATE_TEXT, seatedGuest, tableMapState } from './tableState'
import type { Tab, TableState } from './types'
import './takeOrder.css'

/**
 * The published floor plan with every table showing whether an order can go
 * there: a guest who has arrived and not ordered (green, ringed: the call to
 * action), an open order (baby blue), booked but not here (striped, off) and
 * free (faint, off). Only the first two can be tapped; each shows the
 * guest's first name. Used by the table picker and the Bord view.
 */

/** Whole minutes since an ISO time ("32 min", "1 h 5 min"). */
export function elapsed(iso: string, now: number): string {
  const min = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000))
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  return min % 60 ? `${h} h ${min % 60} min` : `${h} h`
}

/** Minutes since an ISO time, short enough for a table top ("32 min", "1:05 h"). */
export function elapsedShort(iso: string, now: number): string {
  const min = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000))
  if (min < 60) return `${min} min`
  return `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')} h`
}

/** The view box around everything drawn on a floor, with some air. */
function bounds(floor: Floor): { x: number; y: number; w: number; h: number } {
  const xs: number[] = []
  const ys: number[] = []
  for (const g of floor.grounds) {
    xs.push(g.x, g.x + g.w)
    ys.push(g.y, g.y + g.h)
  }
  for (const w of floor.walls) {
    xs.push(w.x, w.dir === 'h' ? w.x + w.length : w.x)
    ys.push(w.y, w.dir === 'v' ? w.y + w.length : w.y)
  }
  for (const t of floor.tables) {
    const r = Math.max(t.w, t.h) * 0.7 + 14
    xs.push(t.x - r, t.x + r)
    ys.push(t.y - r, t.y + r)
  }
  if (xs.length === 0) return { x: -200, y: -150, w: 400, h: 300 }
  const pad = 24
  const x = Math.min(...xs) - pad
  const y = Math.min(...ys) - pad
  return { x, y, w: Math.max(...xs) + pad - x, h: Math.max(...ys) + pad - y }
}

/*
 * Tables are real buttons laid over the drawn floor, sized in screen pixels:
 * the plan's geometry decides the size, but never below a size where the
 * number and seats sit with at least INSET px of air inside the shape. On a
 * narrow screen the plan never shrinks below the scale where two tables
 * would touch (minScale); it scrolls sideways instead.
 */
const INSET = 10
const MIN_ROUND = 84
const MIN_RECT_W = 80
const MIN_RECT_H = 60
/** Air between two tables on screen, at the smallest scale the plan may take. */
const GAP = 8
/** Height of the number + seats pair (number line, gap, seats line). */
const BLOCK_H = 34
/** The countdown pill hangs this far below a table: extra air between rows. */
const TIMER_DROP = 12

interface Drawn {
  /** Shape size on screen (before rotation). */
  w: number
  h: number
  /** Box the button takes on screen (the rotated shape's bounds). */
  boxW: number
  boxH: number
  /** Widest the label may be and still keep INSET from the edge. */
  textW: number
  numSize: number
}

export function drawnSize(t: Pick<TableElement, 'w' | 'h' | 'shape' | 'rotation'>, scale: number): Drawn {
  const round = t.shape === 'round'
  let w: number
  let h: number
  if (round) {
    w = h = Math.max(MIN_ROUND, Math.max(t.w, t.h) * scale)
  } else {
    w = Math.max(MIN_RECT_W, t.w * scale)
    h = Math.max(MIN_RECT_H, t.h * scale)
  }
  const a = ((t.rotation % 360) + 360) % 360
  const rad = (a * Math.PI) / 180
  const boxW = round ? w : Math.abs(w * Math.cos(rad)) + Math.abs(h * Math.sin(rad))
  const boxH = round ? h : Math.abs(w * Math.sin(rad)) + Math.abs(h * Math.cos(rad))
  let textW: number
  if (round) {
    // the widest line that keeps the whole text block INSET inside the circle
    const r = w / 2 - INSET
    textW = 2 * Math.sqrt(Math.max(0, r * r - (BLOCK_H / 2) ** 2))
  } else if (a % 180 === 0) {
    textW = w - 2 * INSET
  } else if (a % 90 === 0) {
    textW = h - 2 * INSET
  } else {
    textW = Math.min(w, h) - 2 * INSET
  }
  const inner = Math.min(w, h)
  const numSize = Math.round(Math.min(22, Math.max(16, inner * 0.3)))
  return { w, h, boxW, boxH, textW: Math.floor(textW), numSize }
}

/** The smallest scale at which no two drawn tables touch (GAP px apart). */
export function minScale(tables: Pick<TableElement, 'x' | 'y' | 'w' | 'h' | 'shape' | 'rotation'>[]): number {
  let need = 0
  for (let pass = 0; pass < 3; pass++) {
    const s = Math.max(need, 0.05)
    const d = tables.map((t) => drawnSize(t, s))
    let next = 0
    for (let i = 0; i < tables.length; i++) {
      for (let j = i + 1; j < tables.length; j++) {
        const dx = Math.abs(tables[i]!.x - tables[j]!.x)
        const dy = Math.abs(tables[i]!.y - tables[j]!.y)
        const sx = dx > 0 ? ((d[i]!.boxW + d[j]!.boxW) / 2 + GAP) / dx : Infinity
        const sy = dy > 0 ? ((d[i]!.boxH + d[j]!.boxH) / 2 + GAP + TIMER_DROP) / dy : Infinity
        next = Math.max(next, Math.min(sx, sy))
      }
    }
    if (next <= need + 0.001) break
    need = next
  }
  return Number.isFinite(need) ? need : 1
}

export interface FloorMapProps {
  floors: Floor[]
  tables: TableState[]
  /** Open tabs, for the minutes since a table's order opened. */
  tabs: Tab[]
  now: number
  onPick: (table: TableState) => void
  selectedId?: string | null
  /** Tables that cannot be picked (e.g. Flytta: tables with an open order). */
  disabledIds?: ReadonlySet<string>
  /** Tables to draw attention to (a new order, a course ready to fire). */
  highlightIds?: ReadonlySet<string>
  label?: string
  /** False: a restaurant without bookings, where every table takes an order. */
  arrivals?: boolean
}

export function FloorMap({ floors, tables, tabs, now, onPick, selectedId, disabledIds, highlightIds, label = 'Bordskarta', arrivals = true }: FloorMapProps) {
  const byId = useMemo(() => new Map(tables.map((t) => [t.tableId, t])), [tables])
  const tabById = useMemo(() => new Map(tabs.map((t) => [t.tabId, t])), [tabs])
  const drawn = floors.filter((f) => f.tables.length > 0)
  const has = (f: Floor, kind: 'ready' | 'open') => f.tables.some((t) => byId.has(t.id) && tableMapState(byId.get(t.id)!, arrivals) === kind)
  const initial = (drawn.find((f) => f.tables.some((t) => t.id === selectedId))
    ?? drawn.find((f) => has(f, 'ready')) ?? drawn.find((f) => has(f, 'open')) ?? drawn[0])?.id ?? null
  const [floorId, setFloorId] = useState<string | null>(initial)
  const floor = drawn.find((f) => f.id === floorId) ?? drawn[0]
  const view = floor ? bounds(floor) : null
  const floorMin = useMemo(() => (floor ? minScale(floor.tables) : 1), [floor])
  // The guest whose booking holds the table: on an open order only the same booking.
  const holder = (state: TableState) => {
    if (!arrivals || !state.guest) return null
    const tab = state.tabId ? tabById.get(state.tabId) : undefined
    return !tab || state.guest.reservationId === tab.reservationId ? state.guest : null
  }
  const timed = tables.some((t) => holdWindow(holder(t), now) !== null || (t.guest && !t.guest.upcoming))
  const clock = useLiveNow(now, timed)
  const wellRef = useRef<HTMLDivElement>(null)
  const [wellW, setWellW] = useState(0)

  useLayoutEffect(() => {
    const el = wellRef.current
    if (!el) return
    const measure = () => setWellW(el.clientWidth)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  if (!floor || !view) return null

  // The plan fits the well's width and at most 64 % of the screen's height,
  // but never below the scale where tables would touch (then the well
  // scrolls sideways).
  const vh = typeof window === 'undefined' ? 800 : window.innerHeight
  const fit = Math.min(wellW || view.w, (vh * 0.64 * view.w) / view.h)
  const stageW = Math.max(fit, view.w * floorMin)
  const scale = stageW / view.w

  const counts = (f: Floor) => f.tables.filter((t) => byId.has(t.id) && canOrder(byId.get(t.id)!, arrivals)).length
  // The guests waiting to order, by name, over every floor: no hunting on the map.
  const waiting = tables.filter((t) => tableMapState(t, arrivals) === 'ready' && !disabledIds?.has(t.tableId))

  function cell(t: TableElement) {
    const state = byId.get(t.id)
    if (!state) return null
    const kind = tableMapState(state, arrivals)
    const disabled = !canOrder(state, arrivals) || (disabledIds?.has(t.id) ?? false)
    const tab = state.tabId ? tabById.get(state.tabId) : undefined
    const d = drawnSize(t, scale)
    const hold = holdWindow(holder(state), clock)
    const late = hold ? holdProgress(hold, clock) : 0
    // On an open order the tab says who; the booking only when it is the same one.
    const guest = !tab ? state.guest : state.guest && state.guest.reservationId === tab.reservationId ? state.guest : null
    const who = tab ? tab.guestName ?? guest?.name : arrivals ? state.guest?.name : undefined
    const pers = tab ? tab.covers : arrivals ? state.guest?.partySize : undefined
    const sub =
      kind === 'ready' || kind === 'open' ? (
        firstName(who) || (pers ? `${pers} pers` : tab ? elapsedShort(tab.openedAt, now) : hhmm(state.guest!.startTime))
      ) : kind === 'booked' ? (
        <span className="to-map-n">{hhmm(state.guest!.startTime)}</span>
      ) : (
        <>
          <span className="to-map-n">{state.seats}</span>
          <span className="to-map-unit">pl</span>
        </>
      )
    const name = tableTitle(state.label)
    const aria = [
      name,
      MAP_STATE_TEXT[kind],
      who,
      pers ? `${pers} pers` : `${state.seats} platser`,
      kind === 'booked' ? hhmm(state.guest!.startTime) : '',
      tab ? `öppen ${elapsed(tab.openedAt, now)}` : '',
      hold ? holdSpoken(hold, clock) : '',
    ].filter(Boolean).join(', ')
    const style = {
      left: `${((t.x - view!.x) / view!.w) * 100}%`,
      top: `${((t.y - view!.y) / view!.h) * 100}%`,
      width: `${d.boxW}px`,
      height: `${d.boxH}px`,
      '--shape-w': `${d.w}px`,
      '--shape-h': `${d.h}px`,
      '--rot': `${t.rotation}deg`,
      '--text-w': `${d.textW}px`,
      '--num': `${d.numSize}px`,
      ...(hold ? { '--late': late.toFixed(3) } : {}),
    } as CSSProperties
    return (
      <button
        key={t.id}
        type="button"
        className={`to-map-table is-${kind} is-${t.shape === 'round' ? 'round' : 'rect'}${t.id === selectedId ? ' is-selected' : ''}${disabled ? ' is-disabled' : ''}${highlightIds?.has(t.id) ? ' is-highlight' : ''}${hold ? ' is-timed' : ''}${hold && late >= 1 ? ' is-over' : ''}`}
        style={style}
        disabled={disabled}
        aria-pressed={t.id === selectedId}
        aria-label={aria}
        data-table={t.id}
        onClick={() => !disabled && onPick(state)}
      >
        <span className="to-map-top" aria-hidden="true" />
        {(kind === 'ready' || kind === 'open') && (
          <span className="to-map-badge" aria-hidden="true">
            <Icon name={kind === 'ready' ? 'plus' : 'receipt'} size={14} />
          </span>
        )}
        {hold && (
          <span className="to-map-timer" aria-hidden="true">{holdText(hold, clock)}</span>
        )}
        <span className="to-map-text" aria-hidden="true">
          <span className="to-map-label">{state.label}</span>
          <span className="to-map-sub">{sub}</span>
        </span>
      </button>
    )
  }

  return (
    <div className={`to-map${arrivals ? '' : ' to-map--walkup'}`}>
      <ul className="to-legend" aria-label="Förklaring">
        {legendStates(arrivals).map((k) => (
          <li key={k} className={`is-${k}`}>
            <span className="to-legend-swatch" aria-hidden="true" />
            {MAP_STATE_TEXT[k]}
          </li>
        ))}
      </ul>
      <div className="to-map-main">
      {waiting.length > 0 && (
        <div className="to-waiting" role="group" aria-label="Redo att beställa">
          {waiting.map((t) => (
            <button key={t.tableId} type="button" className="to-waiting-guest" onClick={() => onPick(t)}>
              <span className="to-waiting-name">{seatedGuest(t)!.name || 'Gäst'}</span>
              <span className="to-waiting-table">{tableTitle(t.label)}</span>
            </button>
          ))}
        </div>
      )}
      {drawn.length > 1 && (
        <div className="to-seg to-map-floors" role="tablist" aria-label="Våning">
          {drawn.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={f.id === floor.id}
              className={f.id === floor.id ? 'active' : ''}
              onClick={() => setFloorId(f.id)}
            >
              {f.name}
              {counts(f) > 0 && <span className="to-count">{counts(f)}</span>}
            </button>
          ))}
        </div>
      )}
      <div className="to-map-well" ref={wellRef}>
        <div
          className="to-map-stage"
          role="group"
          aria-label={`${label}, ${floor.name}`}
          style={{ width: `${stageW}px`, aspectRatio: `${view.w} / ${view.h}` }}
        >
          <svg
            className="to-map-plan"
            viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
            preserveAspectRatio="none"
            aria-hidden="true"
            focusable="false"
          >
            {floor.grounds.map((g) => (
              <rect key={g.id} className="to-map-ground" x={g.x} y={g.y} width={g.w} height={g.h} rx={10} />
            ))}
            {floor.walls.map((w) => (
              <line
                key={w.id}
                className="to-map-wall"
                x1={w.x}
                y1={w.y}
                x2={w.dir === 'h' ? w.x + w.length : w.x}
                y2={w.dir === 'v' ? w.y + w.length : w.y}
              />
            ))}
          </svg>
          {floor.tables.map(cell)}
        </div>
      </div>
      </div>
    </div>
  )
}
