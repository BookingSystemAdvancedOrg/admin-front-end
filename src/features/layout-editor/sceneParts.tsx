import type { HTMLAttributes, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { tableTitle } from '../../shared/tables'
import { SEAT_D, SEAT_W, seatPositions, tableSize } from './data'
import type { Opening, TableElement, WallSegment } from './data'
import { DoorSwing, leaves } from './openingSymbol'
import { HALF_H, HALF_W, OPENING_THICKNESS, TABLE_HEIGHT, WALL_HEIGHT, WALL_LOW, WALL_THICKNESS } from './sceneGeometry'

/**
 * Delarna som ritar golvplanen i CSS-3D: väggar, öppningar och bord med
 * stolar. Både Layout (LayoutEditorPage, redigerbar) och bordskartan i
 * Bokningar (LayoutScene, bara läsning) importerar härifrån, så att de två
 * inte kan glida isär. Utseendet ligger i layout-editor.css.
 */

/** En hel vägg. Sänks mjukt till sockel när den skymmer rummet. */
export function WallEl({
  wall,
  lowered,
  selected = false,
  selId,
  showHandles = false,
  onPointerDown,
  onHandlePointerDown,
}: {
  wall: WallSegment & { draft?: boolean }
  lowered: boolean
  selected?: boolean
  /** Satt för väggar på våningen som går att markera med ruta. */
  selId?: string
  showHandles?: boolean
  onPointerDown?: (e: ReactPointerEvent) => void
  onHandlePointerDown?: (e: ReactPointerEvent, end: 'a' | 'b') => void
}) {
  const t = WALL_THICKNESS
  const horizontal = wall.dir === 'h'
  // Väggen ritas en halv tjocklek längre i båda ändar, så att två väggar som
  // möts i ett hörn täcker hela hörnet (annars syns golvet som en vit skåra).
  // Bara ritningen; väggens sparade läge och längd är oförändrade.
  const style = {
    left: wall.x - t / 2 + HALF_W,
    top: wall.y - t / 2 + HALF_H,
    width: horizontal ? Math.max(wall.length, 2) + t : t,
    height: horizontal ? t : Math.max(wall.length, 2) + t,
    ['--wh' as string]: `${lowered ? WALL_LOW : WALL_HEIGHT}px`,
    // handtagen sitter kvar på väggens riktiga ändpunkter
    ['--half-t' as string]: `${t / 2}px`,
  }
  const faceA = horizontal ? 'h-n' : 'v-w'
  const faceB = horizontal ? 'h-s' : 'v-e'
  // Gavlarna: väggen är en hel låda, så man aldrig ser in i den från änden.
  const endA = horizontal ? 'v-w' : 'h-n'
  const endB = horizontal ? 'v-e' : 'h-s'

  return (
    <div
      className={[
        'seg',
        'wall',
        lowered ? 'lowered' : '',
        selected ? 'selected' : '',
        wall.draft ? 'draft' : '',
      ].join(' ')}
      style={style}
      data-sel-kind={selId ? 'wall' : undefined}
      data-sel-id={selId}
      onPointerDown={onPointerDown}
    >
      <div className={`seg-face full ${faceA}`} />
      <div className={`seg-face full ${faceB}`} />
      <div className={`seg-face end ${endA}`} />
      <div className={`seg-face end ${endB}`} />
      <div className="seg-cap" />
      {showHandles && (
        <>
          <div
            className={`seg-handle ${horizontal ? 'h-a' : 'v-a'}`}
            title="Dra för att ändra längd"
            onPointerDown={(e) => onHandlePointerDown?.(e, 'a')}
          />
          <div
            className={`seg-handle ${horizontal ? 'h-b' : 'v-b'}`}
            title="Dra för att ändra längd"
            onPointerDown={(e) => onHandlePointerDown?.(e, 'b')}
          />
        </>
      )}
    </div>
  )
}

/** En öppning som sitter PÅ en vägg: fönster, entré eller kökets ingång. */
export function OpeningEl({
  opening,
  wall,
  lowered,
  side = 1,
  selected = false,
  showHandles = false,
  onPointerDown,
  onHandlePointerDown,
}: {
  /** Rummets sida av väggen (roomSide), dit dörren slår upp. */
  side?: 1 | -1
  opening: Opening & { draft?: boolean }
  wall: WallSegment
  lowered: boolean
  selected?: boolean
  showHandles?: boolean
  onPointerDown?: (e: ReactPointerEvent) => void
  onHandlePointerDown?: (e: ReactPointerEvent, end: 'a' | 'b') => void
}) {
  const t = OPENING_THICKNESS
  const horizontal = wall.dir === 'h'
  const x = horizontal ? wall.x + opening.offset : wall.x
  const y = horizontal ? wall.y : wall.y + opening.offset
  const style = {
    left: (horizontal ? x : x - t / 2) + HALF_W,
    top: (horizontal ? y - t / 2 : y) + HALF_H,
    width: horizontal ? Math.max(opening.length, 2) : t,
    height: horizontal ? t : Math.max(opening.length, 2),
    ['--wh' as string]: `${lowered ? WALL_LOW : WALL_HEIGHT}px`,
  }
  const faceA = horizontal ? 'h-n' : 'v-w'
  const faceB = horizontal ? 'h-s' : 'v-e'

  return (
    <div
      className={[
        'seg',
        opening.kind,
        horizontal ? 'is-h' : 'is-v',
        lowered ? 'lowered' : '',
        selected ? 'selected' : '',
        opening.draft ? 'draft' : '',
      ].join(' ')}
      style={style}
      data-sel-kind={opening.draft ? undefined : 'opening'}
      data-sel-id={opening.draft ? undefined : opening.id}
      onPointerDown={onPointerDown}
    >
      {opening.kind === 'window' && (
        <>
          {/* glasband som sitter i väggen - väggen bakom är kvar */}
          <div className={`seg-face glass ${faceA}`} />
          <div className={`seg-face glass ${faceB}`} />
          <div className="seg-cap glass-cap" />
        </>
      )}

      {/* Entré: dörr som slår inåt. Kök: pendeldörrar. */}
      {(opening.kind === 'kitchen' || opening.kind === 'entrance') && (
        <>
          <div className={`seg-face full ${faceA}`} />
          <div className={`seg-face full ${faceB}`} />
          <div className="seg-cap" />
          <svg
            className="fp-swing-box"
            aria-hidden="true"
            width={Math.max(opening.length, 2)}
            height={leaves(opening.length).r}
            style={{
              left: horizontal ? 0 : t / 2,
              top: horizontal ? t / 2 : 0,
              transform: `translateZ(0.5px) matrix(${horizontal ? `1, 0, 0, ${side}` : `0, 1, ${side}, 0`}, 0, 0)`,
            }}
          >
            <DoorSwing kind={opening.kind} length={opening.length} />
          </svg>
          <div className="seg-tag">
            <span>{opening.kind === 'kitchen' ? 'KÖK' : 'ENTRÉ'}</span>
          </div>
        </>
      )}

      {showHandles && (
        <>
          <div
            className={`seg-handle ${horizontal ? 'h-a' : 'v-a'}`}
            title="Dra för att ändra längd"
            onPointerDown={(e) => onHandlePointerDown?.(e, 'a')}
          />
          <div
            className={`seg-handle ${horizontal ? 'h-b' : 'v-b'}`}
            title="Dra för att ändra längd"
            onPointerDown={(e) => onHandlePointerDown?.(e, 'b')}
          />
        </>
      )}
    </div>
  )
}

type TableDomProps = HTMLAttributes<HTMLDivElement> & { [k: `data-${string}`]: string | undefined }

/**
 * Ett bord med stolar, sarg och bordsskiva med nummer och platser
 * ("3" och "4 pl", samma ord som i knappens namn "Bord 3, 4 pl, ledigt").
 * `className` läggs efter de vanliga ("selected", "overlap", läget i
 * bordskartan), `domProps` hamnar på bordets ruta (markering, tryck, roll)
 * och `children` (t.ex. storlekshandtag) ligger sist i rutan. `badge` ritas
 * på bordsskivan i samma vridna skylt som numret.
 */
export function SceneTable({
  table: t,
  label,
  className,
  domProps,
  badge,
  decorativeLabel = false,
  children,
}: {
  table: TableElement
  /** Numret på skivan; Layout visar bordets egen etikett. */
  label?: string
  className?: string
  domProps?: TableDomProps
  badge?: ReactNode
  /** Numret på skivan är bara bild (knappen har ett eget namn). */
  decorativeLabel?: boolean
  children?: ReactNode
}) {
  const size = tableSize(t)
  const text = label ?? t.label
  return (
    <div
      {...domProps}
      className={['table-el', t.shape, className].filter(Boolean).join(' ')}
      style={{
        left: t.x - size.w / 2 + HALF_W,
        top: t.y - size.h / 2 + HALF_H,
        width: size.w,
        height: size.h,
        ['--th' as string]: `${TABLE_HEIGHT}px`,
        ['--tw' as string]: `${size.w}px`,
        ['--tmin' as string]: `${Math.min(size.w, size.h)}px`,
      }}
    >
      {/* En stol per plats, inskjuten under bordet med ryggstödet
          utåt - antalet syns direkt i planen. Bara bild: inte klickbar. */}
      {seatPositions(t).map((s, i) => (
        <div
          key={i}
          className="table-seat"
          aria-hidden="true"
          style={{
            left: size.w / 2 + s.x - SEAT_W / 2,
            top: size.h / 2 + s.y - SEAT_D / 2,
            width: SEAT_W,
            height: SEAT_D,
            transform: `rotate(${s.rot}deg)`,
          }}
        >
          <div className="table-seat-top" />
          <div className="table-seat-back" />
        </div>
      ))}
      <div className="table-base" />
      <div className="table-body">
        {t.shape === 'square' ? (
          <>
            <div className="table-face back" />
            <div className="table-face left" />
            <div className="table-face right" />
            <div className="table-face front" />
          </>
        ) : (
          <div className="table-face side-ring" />
        )}
        <div className="table-top">
          <span className="table-labels" aria-hidden={decorativeLabel || undefined}>
            <span className="table-label" title={tableTitle(text)}>{text}</span>
            <span className="table-seats">{t.seats} pl</span>
            {badge}
          </span>
        </div>
      </div>
      {children}
    </div>
  )
}
