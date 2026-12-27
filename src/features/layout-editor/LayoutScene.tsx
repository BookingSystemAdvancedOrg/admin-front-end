import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react'
import type { Floor } from './data'
import type { TableView } from './FloorTabs'
import { HALF_H, HALF_W, TILT_DEG, TILT_MAX, TILT_MIN, drawnPoints, fitProjected, wallIsLowered } from './sceneGeometry'
import { OpeningEl, SceneTable, WallEl } from './sceneParts'
import { roomSide } from './openingSymbol'
import { FLOOR_VIEW_KEY } from '../../shared/storageRegistry'
import { WORKSPACE } from './data'
import './layout-editor.css'
import './floor-map.css'
import './layout-scene.css'
import { Segmented } from '../../shared/Segmented'

/**
 * 2D eller 3D som den här enheten senast valde. Utan val: 3D som i Layout,
 * men 2D i en telefon, där borden annars blir för små att läsa.
 */
const FIT_MARGIN = 16
const MIN_H = 140

function storedIs3d(): boolean {
  const fallback = typeof window === 'undefined' || window.innerWidth >= 700
  try {
    const v = window.localStorage.getItem(FLOOR_VIEW_KEY)
    return v === '3d' ? true : v === '2d' ? false : fallback
  } catch {
    return fallback
  }
}

function rememberIs3d(is3d: boolean) {
  try {
    window.localStorage.setItem(FLOOR_VIEW_KEY, is3d ? '3d' : '2d')
  } catch {
    // Utan lagring gäller valet bara tills sidan laddas om.
  }
}

/**
 * En våning av den publicerade planen, ritad exakt som i Layout (samma
 * golv, väggar, öppningar, bord och stolar, samma CSS) men bara för läsning:
 * borden är knappar för bokning, inget går att flytta. Passas in i sin ruta
 * (ingen sidled scroll) med en 2D/3D-omkopplare uppe till höger; valet
 * minns enheten. Vad ett bord visar och gör bestämmer sidan (`view`):
 * ledigt går att trycka på, för litet och fullbokat visar en stoppmarkering
 * när pekaren står på bordet. Pekaren byter aldrig utseende.
 */
export function LayoutScene({
  floor,
  view,
  className = '',
}: {
  floor: Floor
  view: (t: Floor['tables'][number]) => TableView
  className?: string
}) {
  const [is3d, setIs3d] = useState(storedIs3d)
  const [size, setSize] = useState({ w: 600, h: 420 })
  // Första måttet ska inte glida in från standardstorleken.
  const [settled, setSettled] = useState(false)
  // Fönstrets höjd: taket för kartans höjd (cirka 70 %) på stora skärmar.
  const [viewH, setViewH] = useState(() => (typeof window === 'undefined' ? 900 : window.innerHeight))
  const ref = useRef<HTMLDivElement>(null)
  // Kameran i 3D: klicka och håll på kartan och dra för att se alla håll.
  const [spin, setSpin] = useState(0)
  const [tilt, setTilt] = useState(TILT_DEG)
  const [orbiting, setOrbiting] = useState(false)
  const orbit = useRef<{ x: number; y: number; spin: number; tilt: number; live: boolean } | null>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => {
      if (el.clientWidth > 0 && el.clientHeight > 0) {
        setSize((s) =>
          s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight },
        )
      }
    }
    measure()
    const onResize = () => setViewH(window.innerHeight)
    window.addEventListener('resize', onResize)
    const raf = requestAnimationFrame(() => setSettled(true))
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    ro?.observe(el)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', onResize)
      ro?.disconnect()
    }
  }, [])

  const spinRad = (spin * Math.PI) / 180
  const viewDir = { x: Math.sin(spinRad), y: Math.cos(spinRad) }
  const lowered = useMemo(
    () => new Map(floor.walls.map((w) => [w.id, is3d && wallIsLowered(floor, w, viewDir)])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [floor, is3d, spin],
  )
  const pts = useMemo(() => drawnPoints(floor, lowered), [floor, lowered])
  // Rutans höjd följer rummets proportioner vid full bredd (inga tomma band),
  // med tak och golv; passningen sker sedan mot rutans verkliga mått.
  const heightCap = Math.max(260, Math.round(viewH * 0.7))
  const wanted = useMemo(() => {
    const byWidth = fitProjected(pts, { w: size.w, h: null }, is3d, FIT_MARGIN)
    return Math.round(byWidth.h + FIT_MARGIN * 2)
  }, [pts, size.w, is3d])
  const boxH = Math.min(heightCap, Math.max(MIN_H, wanted))
  const fit = useMemo(
    () => fitProjected(pts, { w: size.w, h: size.h }, is3d, FIT_MARGIN, 4, is3d ? spin : 0, tilt),
    [pts, size.w, size.h, is3d, spin, tilt],
  )
  const zoom = fit.zoom
  const tx = -fit.cx
  const ty = -fit.cy

  function onOrbitDown(e: ReactPointerEvent) {
    if (!is3d || e.button !== 0 || (e.target as Element).closest('[data-table]')) return
    orbit.current = { x: e.clientX, y: e.clientY, spin, tilt, live: false }
  }

  function onOrbitMove(e: ReactPointerEvent) {
    const o = orbit.current
    if (!o) return
    const dx = e.clientX - o.x
    const dy = e.clientY - o.y
    if (!o.live) {
      if (Math.abs(dx) + Math.abs(dy) < 4) return
      o.live = true
      setOrbiting(true)
      e.currentTarget.setPointerCapture?.(e.pointerId)
    }
    setSpin(o.spin - dx * 0.4)
    // Pekare med touch lutar inte (lodrätt drag scrollar sidan).
    if (e.pointerType !== 'touch') setTilt(Math.min(TILT_MAX, Math.max(TILT_MIN, o.tilt - dy * 0.3)))
  }

  function onOrbitUp() {
    orbit.current = null
    setOrbiting(false)
  }

  function choose(next: boolean) {
    setIs3d(next)
    rememberIs3d(next)
  }

  return (
    <div className="scene-ro-wrap">
      <div className="scene-bar">
        <Segmented
          kind="pressed"
          className="view-toggle"
          label="Vy"
          value={is3d ? '3d' : '2d'}
          onChange={(v) => choose(v === '3d')}
          options={[
            { value: '2d', label: '2D' },
            { value: '3d', label: '3D' },
          ]}
        />
      </div>
      <div
        className={`floor-scene scene-ro${is3d ? ' is-orbitable' : ''}${className ? ` ${className}` : ''}`}
        ref={ref}
        onPointerDown={onOrbitDown}
        onPointerMove={onOrbitMove}
        onPointerUp={onOrbitUp}
        onPointerCancel={onOrbitUp}
        role="group"
        aria-label={`Bord på ${floor.name}`}
        style={{ height: boxH }}
      >
        <div
          className={['floor-world', is3d && 'is-3d', (!settled || orbiting) && 'no-anim'].filter(Boolean).join(' ')}
          style={{
            ['--tilt' as string]: is3d ? `${tilt}deg` : '0deg',
            ['--spin' as string]: is3d ? `${spin}deg` : '0deg',
            ['--zoom' as string]: zoom,
            ['--pan-x' as string]: `${fit.panX}px`,
            ['--pan-y' as string]: `${fit.panY}px`,
          }}
        >
          <div
            className="floor-plane"
            style={{
              width: WORKSPACE.w,
              height: WORKSPACE.h,
              transform: `translate(${tx}px, ${ty}px)`,
            }}
          >
            {floor.grounds.map((g) => (
              <div
                key={g.id}
                className="ground"
                style={{
                  left: g.x + HALF_W,
                  top: g.y + HALF_H,
                  width: g.w,
                  height: g.h,
                }}
              />
            ))}
            {floor.walls.map((w) => (
              <WallEl key={w.id} wall={w} lowered={lowered.get(w.id) ?? false} />
            ))}
            {floor.openings.map((o) => {
              const host = floor.walls.find((w) => w.id === o.wallId)
              if (!host) return null
              return <OpeningEl key={o.id} side={roomSide(floor.grounds, host, o)} opening={o} wall={host} lowered={lowered.get(host.id) ?? false} />
            })}
            {floor.tables.map((t) => {
              const v = view(t)
              return (
                <SceneTable
                  key={t.id}
                  table={t}
                  className={`scene-table is-${v.state}${v.selected ? ' selected' : ''}${v.disabled ? ' is-blocked' : ''}${v.extra ?? ''}`}
                  decorativeLabel
                  badge={<span className="scene-stop" aria-hidden="true" />}
                  domProps={{
                    role: 'button',
                    tabIndex: v.focusable ? 0 : -1,
                    'aria-disabled': v.disabled || undefined,
                    'aria-pressed': v.selected,
                    'aria-label': v.name,
                    'data-table': t.id,
                    onClick: v.onPick,
                    onKeyDown: (e: ReactKeyboardEvent) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        v.onPick()
                      }
                    },
                  }}
                />
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}
