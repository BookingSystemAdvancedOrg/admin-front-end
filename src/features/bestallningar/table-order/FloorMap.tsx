import { useLayoutEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { CSSProperties } from 'react'
import type { Floor, TableElement } from '../../layout-editor/data'
import { Icon } from '../../../shared/Icon'
import { InfoTooltip } from '../../../shared/InfoTooltip'
import { FLOOR_VIEW_KEY } from '../../../shared/storageRegistry'
import { tableTitle } from '../../../shared/tables'
import { holdProgress, holdSpoken, holdText, holdWindow, useLiveNow } from './holdTimer'
import { canOrder, firstName, hhmm, legendStates, MAP_STATE_TEXT, READY_FOOD_TEXT, seatedGuest, tableMapState } from './tableState'
import { readyCourses, readyLabel } from '../tables-board/tabState'
import type { Tab, TableState } from './types'
import { DoorSwing, roomSide } from '../../layout-editor/openingSymbol'
import './takeOrder.css'
import { Segmented } from '../../../shared/Segmented'
import { RollText } from '../../../shared/motion/RollText'
import { useTicketFlight } from '../../../shared/motion/flight'

/**
 * The published floor plan with every table showing whether an order can go
 * there: a guest who has arrived and not ordered (green, ringed: the call to
 * action), an open order (baby blue), booked but not here (striped, off) and
 * free (faint, off). Only the first two can be tapped; each shows the
 * guest's first name. Used by the table picker and the Bord view.
 */

/** Under this map width the plan starts flat, from it tilted. */
const FLAT_BELOW = 900
/** Flat tables: room for number, name and time inside the shape (never under 52 px). */
const FLAT_ROUND = 68
const FLAT_W = 64
const FLAT_H = 62
/** Height of a standing sign: 3D tables keep this much apart so no sign covers one. */
const SIGN_H = 76

function savedMode(): '2d' | '3d' | null {
  try {
    const v = window.localStorage.getItem(FLOOR_VIEW_KEY)
    return v === '2d' || v === '3d' ? v : null
  } catch {
    return null
  }
}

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
/** Room for the chairs drawn around each table (3D view). */
const CHAIR_ROOM = 14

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

export function drawnSize(t: Pick<TableElement, 'w' | 'h' | 'shape' | 'rotation'>, scale: number, flat = false): Drawn {
  const round = t.shape === 'round'
  let w: number
  let h: number
  if (round) {
    w = h = Math.max(flat ? FLAT_ROUND : MIN_ROUND, Math.max(t.w, t.h) * scale)
  } else {
    w = Math.max(flat ? FLAT_W : MIN_RECT_W, t.w * scale)
    h = Math.max(flat ? FLAT_H : MIN_RECT_H, t.h * scale)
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

/**
 * Chairs around a drawn table (px, relative to the shape's top left, before
 * its rotation): evenly round a round table, split over the two long sides of
 * a rectangle. Drawn on the floor of the 3D map, so staff see the room.
 */
export function chairSpots(shape: 'round' | 'rect', w: number, h: number, seats: number): { x: number; y: number; a: number }[] {
  const n = Math.max(0, Math.min(16, Math.round(seats)))
  if (!n) return []
  const size = chairSize(w, h)
  if (shape === 'round') {
    const r = w / 2 + size * 0.75
    return Array.from({ length: n }, (_, i) => {
      const a = (i / n) * 2 * Math.PI - Math.PI / 2
      return { x: w / 2 + r * Math.cos(a), y: h / 2 + r * Math.sin(a), a: (a * 180) / Math.PI + 90 }
    })
  }
  const top = Math.ceil(n / 2)
  const bottom = n - top
  const row = (count: number, y: number, a: number) =>
    Array.from({ length: count }, (_, i) => ({ x: ((i + 0.5) * w) / count, y, a }))
  return [...row(top, -size * 0.75, 0), ...row(bottom, h + size * 0.75, 180)]
}

/**
 * The 3D view: the plan tilted back about its near (bottom) edge, seen with
 * perspective from there. A fixed angle (gentler on phones), so nothing moves
 * and nothing runs: cheap on an older iPad. Returns the tilt, the perspective
 * and how much of the plan's height it no longer takes on screen.
 */
export function tiltView(stageW: number, stageH: number): { tilt: number; persp: number; saved: number } {
  const tilt = stageW < 560 ? 30 : 40
  const persp = Math.max(1200, stageH * 3.2)
  const t = (tilt * Math.PI) / 180
  const shown = (stageH * Math.cos(t) * persp) / (persp + stageH * Math.sin(t))
  return { tilt, persp, saved: Math.max(0, Math.floor(stageH - shown)) }
}

export function chairSize(w: number, h: number): number {
  return Math.round(Math.min(18, Math.max(10, Math.min(w, h) * 0.2)))
}

/** The smallest scale at which no two drawn tables touch (GAP px apart). */
export function minScale(tables: Pick<TableElement, 'x' | 'y' | 'w' | 'h' | 'shape' | 'rotation'>[], flat = false): number {
  const chairs = flat ? 0 : CHAIR_ROOM
  let need = 0
  for (let pass = 0; pass < 3; pass++) {
    const s = Math.max(need, 0.05)
    const d = tables.map((t) => drawnSize(t, s, flat))
    let next = 0
    for (let i = 0; i < tables.length; i++) {
      for (let j = i + 1; j < tables.length; j++) {
        const dx = Math.abs(tables[i]!.x - tables[j]!.x)
        const dy = Math.abs(tables[i]!.y - tables[j]!.y)
        const sx = dx > 0 ? ((d[i]!.boxW + d[j]!.boxW) / 2 + GAP + chairs) / dx : Infinity
        const apart = (d[i]!.boxH + d[j]!.boxH) / 2 + GAP + chairs
        const tall = flat ? apart : Math.max(apart, SIGN_H + Math.max(d[i]!.boxH, d[j]!.boxH) / 2)
        const sy = dy > 0 ? tall / dy : Infinity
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
  /** Where the rooms, 2D/3D and (i) go, to share a row with the page's own controls. */
  tools?: HTMLElement | null
}

export function FloorMap({ floors, tables, tabs, now, onPick, selectedId, disabledIds, highlightIds, label = 'Bordskarta', arrivals = true, tools }: FloorMapProps) {
  const byId = useMemo(() => new Map(tables.map((t) => [t.tableId, t])), [tables])
  const tabById = useMemo(() => new Map(tabs.map((t) => [t.tabId, t])), [tabs])
  const drawn = floors.filter((f) => f.tables.length > 0)
  const has = (f: Floor, kind: 'ready' | 'open') => f.tables.some((t) => byId.has(t.id) && tableMapState(byId.get(t.id)!, arrivals) === kind)
  const initial = (drawn.find((f) => f.tables.some((t) => t.id === selectedId))
    ?? drawn.find((f) => has(f, 'ready')) ?? drawn.find((f) => has(f, 'open')) ?? drawn[0])?.id ?? null
  const [floorId, setFloorId] = useState<string | null>(initial)
  const floor = drawn.find((f) => f.id === floorId) ?? drawn[0]
  const seams = `fp-seams${useId().replace(/:/g, '')}`
  const view = floor ? bounds(floor) : null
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
  const [mode, setMode] = useState(savedMode)
  const flat = mode ? mode === '2d' : (wellW || (typeof window === 'undefined' ? 1200 : window.innerWidth)) < FLAT_BELOW
  const floorMin = useMemo(() => (floor ? minScale(floor.tables, flat) : 1), [floor, flat])
  const pickMode = (next: '2d' | '3d') => {
    setMode(next)
    try {
      window.localStorage.setItem(FLOOR_VIEW_KEY, next)
    } catch {
      /* private mode: the view is a convenience */
    }
  }
  // En väntande gäst som sätts vid bordet: lappen flyger dit.
  const mainRef = useRef<HTMLDivElement>(null)
  useTicketFlight(mainRef)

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

  // The plan fits the well's width and, tilted, about 64 % of the screen's
  // height, but never below the scale where tables would touch (then the
  // well scrolls sideways).
  const vh = typeof window === 'undefined' ? 800 : window.innerHeight
  const fit = flat ? wellW || view.w : Math.min(wellW || view.w, (vh * 1.05 * view.w) / view.h)
  const stageW = Math.max(fit, view.w * floorMin)
  const scale = stageW / view.w
  const stageH = (stageW * view.h) / view.w
  const view3d = flat ? { tilt: 0, persp: 1200, saved: 0 } : tiltView(stageW, stageH)
  const scrolls = wellW > 0 && stageW > wellW + 1

  const counts = (f: Floor) => f.tables.filter((t) => byId.has(t.id) && canOrder(byId.get(t.id)!, arrivals)).length
  // The guests waiting to order, by name, over every floor: no hunting on the map.
  const waiting = tables.filter((t) => tableMapState(t, arrivals) === 'ready' && !disabledIds?.has(t.tableId))

  // Food on the pass, first in the chips above the map.
  const food = tables.flatMap((t) => {
    const tab = t.tabId ? tabById.get(t.tabId) : undefined
    return tab && !disabledIds?.has(t.tableId) ? readyCourses(tab).map((course) => ({ table: t, course })) : []
  })

  function cell(t: TableElement) {
    const state = byId.get(t.id)
    if (!state) return null
    const kind = tableMapState(state, arrivals)
    const disabled = !canOrder(state, arrivals) || (disabledIds?.has(t.id) ?? false)
    const tab = state.tabId ? tabById.get(state.tabId) : undefined
    const d = drawnSize(t, scale, flat)
    const served = tab ? readyCourses(tab).length === 0 : true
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
          <span className="to-map-n">{state.seats}</span>{' '}
          <span className="to-map-unit">pl</span>
        </>
      )
    const name = tableTitle(state.label)
    // The visible text closes the accessible name (WCAG 2.5.3: "1 2 pl", "3 Åsa 1:20 h").
    const subText = typeof sub === 'string' ? sub : kind === 'booked' ? hhmm(state.guest!.startTime) : `${state.seats} pl`
    const visible = [state.label, served ? subText : 'Klar', hold ? holdText(hold, clock) : ''].filter(Boolean).join(' ')
    const aria = [
      name,
      served ? '' : READY_FOOD_TEXT,
      MAP_STATE_TEXT[kind],
      who,
      pers ? `${pers} pers` : `${state.seats} platser`,
      kind === 'booked' ? hhmm(state.guest!.startTime) : '',
      tab ? `öppen ${elapsed(tab.openedAt, now)}` : '',
      hold ? holdSpoken(hold, clock) : '',
      visible,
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
      '--chair': `${chairSize(d.w, d.h)}px`,
      ...(hold ? { '--late': late.toFixed(3) } : {}),
    } as CSSProperties
    return (
      <button
        key={t.id}
        type="button"
        data-ticket-target={t.id}
        className={`to-map-table is-${kind} is-${t.shape === 'round' ? 'round' : 'rect'}${served ? '' : ' is-klar'}${t.id === selectedId ? ' is-selected' : ''}${disabled ? ' is-disabled' : ''}${highlightIds?.has(t.id) ? ' is-highlight' : ''}${hold ? ' is-timed' : ''}${hold && late >= 1 ? ' is-over' : ''}${hold && hold.end - clock >= 0 && hold.end - clock < 10 * 60_000 ? ' is-soon' : ''}`}
        style={style}
        disabled={disabled}
        aria-pressed={t.id === selectedId}
        aria-label={aria}
        data-table={t.id}
        onClick={() => !disabled && onPick(state)}
      >
        <span className="to-map-floor" aria-hidden="true">
          {chairSpots(t.shape === 'round' ? 'round' : 'rect', d.w, d.h, state.seats).map((c, i) => (
            <span key={i} className="to-map-chair" style={{ left: `${c.x}px`, top: `${c.y}px`, '--chair-a': `${c.a}deg` } as CSSProperties} />
          ))}
        </span>
        <span className="to-map-edge" aria-hidden="true" />
        <span className="to-map-top" aria-hidden="true" />
        <span className="to-map-sign" aria-hidden="true">
          {!served && (
            <span className="to-map-klar">
              <Icon name="check" size={18} />
            </span>
          )}
          {served && (kind === 'ready' || kind === 'open') && (
            <span className="to-map-badge">
              <Icon name={kind === 'ready' ? 'plus' : 'receipt'} size={14} />
            </span>
          )}
          <span className="to-map-text">
            <span className="to-map-label">{state.label}</span>{' '}
            <span className="to-map-sub">{served ? sub : 'Klar'}</span>
          </span>{' '}
          {hold && <RollText className="to-map-timer">{holdText(hold, clock)}</RollText>}
        </span>
      </button>
    )
  }

  const controls = (
    <>
      {drawn.length > 1 && (
        <Segmented
          className="to-seg to-map-floors"
          label="Våning"
          value={floor.id}
          onChange={setFloorId}
          options={drawn.map((f) => ({
            value: f.id,
            label: (
              <>
                {f.name}
                {counts(f) > 0 && <span className="to-count">{counts(f)}</span>}
              </>
            ),
          }))}
        />
      )}
      <Segmented
        className="to-seg to-map-mode"
        kind="pressed"
        label="Kartvy"
        value={flat ? '2d' : '3d'}
        onChange={pickMode}
        options={[{ value: '2d', label: '2D' }, { value: '3d', label: '3D' }]}
      />
      <span className="to-map-info">
        <InfoTooltip label="Förklaring">
          <ul className="to-legend" aria-label="Förklaring">
            <li className="is-klar">
              <span className="to-legend-swatch" aria-hidden="true" />
              {READY_FOOD_TEXT}
            </li>
            {legendStates(arrivals).map((k) => (
              <li key={k} className={`is-${k}`}>
                <span className="to-legend-swatch" aria-hidden="true" />
                {MAP_STATE_TEXT[k]}
              </li>
            ))}
          </ul>
        </InfoTooltip>
      </span>
    </>
  )

  return (
    <div className={`to-map${arrivals ? '' : ' to-map--walkup'}${flat ? ' to-map--flat' : ''}`}>
      {tools ? createPortal(controls, tools) : <div className="to-map-tools">{controls}</div>}
      <div className="to-map-main" ref={mainRef}>
      {(food.length > 0 || waiting.length > 0) && (
        <div className={`to-waiting${food.length ? ' has-food' : ''}`} role="group" aria-label={food.length ? READY_FOOD_TEXT : 'Redo att beställa'}>
          {food.map(({ table: t, course }) => (
            <button key={`${t.tableId}-${course}`} type="button" className="to-waiting-guest to-waiting-klar" onClick={() => onPick(t)}>
              <Icon name="check" size={18} /> {tableTitle(t.label)} · {readyLabel(course)}
            </button>
          ))}
          {waiting.map((t) => (
            <button key={t.tableId} type="button" className="to-waiting-guest" data-ticket={t.tableId} onClick={() => onPick(t)}>
              <span className="to-waiting-name">{seatedGuest(t)!.name || 'Gäst'}</span>
              <span className="to-waiting-table">{tableTitle(t.label)}</span>
            </button>
          ))}
        </div>
      )}
      <div className={`to-map-well${scrolls ? ' is-scroll' : ''}`} ref={wellRef}>
        <div
          className="to-map-stage"
          role="group"
          aria-label={`${label}, ${floor.name}`}
          style={{
            width: `${stageW}px`,
            aspectRatio: `${view.w} / ${view.h}`,
            marginTop: `${-view3d.saved}px`,
            '--tilt': `${view3d.tilt}deg`,
            '--persp': `${Math.round(view3d.persp)}px`,
          } as CSSProperties}
        >
          <svg
            className="to-map-plan"
            viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
            preserveAspectRatio="none"
            aria-hidden="true"
            focusable="false"
          >
            <defs>
              <pattern id={seams} width={80} height={20} patternUnits="userSpaceOnUse">
                <path className="to-map-seam" d="M0 0H80M0 0V20" />
              </pattern>
            </defs>
            {floor.grounds.map((g) => (
              <g key={g.id}>
                <rect className="to-map-ground" x={g.x} y={g.y} width={g.w} height={g.h} rx={4} />
                <rect fill={`url(#${seams})`} x={g.x} y={g.y} width={g.w} height={g.h} />
              </g>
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
            {floor.openings.map((o) => {
              const w = floor.walls.find((x) => x.id === o.wallId)
              if (!w) return null
              const side = roomSide(floor.grounds, w, o)
              const at = w.dir === 'h' ? `1 0 0 ${side} ${w.x + o.offset} ${w.y}` : `0 1 ${side} 0 ${w.x} ${w.y + o.offset}`
              return (
                <g key={o.id} data-opening={o.kind} transform={`matrix(${at})`}>
                  {o.kind === 'window' ? (
                    <>
                      <rect className="to-map-window" x={0} y={-6} width={o.length} height={12} />
                      <line className="to-map-glass" x1={3} y1={-2} x2={o.length - 3} y2={-2} />
                      <line className="to-map-glass" x1={3} y1={2} x2={o.length - 3} y2={2} />
                    </>
                  ) : (
                    <>
                      <rect className="to-map-jamb" x={0} y={-6} width={o.length} height={12} />
                      <DoorSwing kind={o.kind} length={o.length} />
                    </>
                  )}
                </g>
              )
            })}
          </svg>
          {floor.walls.map((w) => (
            <span
              key={w.id}
              className="to-map-wall3d"
              aria-hidden="true"
              style={{
                left: `${((w.x - view.x) / view.w) * 100}%`,
                top: `${((w.y - view.y) / view.h) * 100}%`,
                width: `${w.length * scale}px`,
                '--wall-turn': w.dir === 'v' ? '90deg' : '0deg',
              } as CSSProperties}
            />
          ))}
          {floor.tables.map(cell)}
        </div>
      </div>
      </div>
    </div>
  )
}
