import { BRAND_TILE, MARK_PATH } from '../../shared/BrandMark'
import type { Drawing, Glyph, Row, Spot } from './install'

/**
 * Enkla teckningar av telefonen med rätt knapp markerad där den sitter.
 * Samma form som phoneApp/PhoneDrawing.tsx i Booqy Console. Texten bredvid
 * säger samma sak, så teckningen är dold för skärmläsare.
 */
const GLYPHS: Record<Glyph, string> = {
  share: 'M0-9V5M-4.5-4.5L0-9l4.5 4.5M-4-1h-3V10H7V-1H4',
  more: 'M-7 0h.01M0 0h.01M7 0h.01',
  page: 'M-8-9H8V1H-8zM-8 5.5H8M-8 10H3',
  dots: 'M0-7h.01M0 0h.01M0 7h.01',
  lines: 'M-8-6H8M-8 0H8M-8 6H8',
  plus: 'M-8-8H8V8H-8zM0-4V4M-4 0H4',
}

function Mark({ glyph, x, y, scale = 1, on }: { glyph: Glyph; x: number; y: number; scale?: number; on?: boolean }) {
  const dots = glyph === 'more' || glyph === 'dots'
  return (
    <path
      d={GLYPHS[glyph]}
      transform={`translate(${x} ${y}) scale(${scale})`}
      className={on ? 'pd-glyph pd-glyph--on' : 'pd-glyph'}
      strokeWidth={dots ? 4 : 1.9}
    />
  )
}

/** Knappens tecken för sig, t.ex. i "Min knapp ser ut så här". */
export function GlyphIcon({ glyph, size = 24 }: { glyph: Glyph; size?: number }) {
  return (
    <svg className="pd-icon" width={size} height={size} viewBox="-13 -13 26 26" aria-hidden="true" focusable="false">
      <Mark glyph={glyph} x={0} y={0} />
    </svg>
  )
}

function Lines({ y, widths }: { y: number; widths: number[] }) {
  return (
    <>
      {widths.map((w, i) => (
        <rect key={i} x={30} y={y + i * 18} width={w} height={8} rx={4} className="pd-line" />
      ))}
    </>
  )
}

function Label({ x, y, children, on, anchor = 'start', size }: { x: number; y: number; children: string; on?: boolean; anchor?: 'start' | 'middle'; size?: number }) {
  const fitted = size ?? (children.length > 24 ? 10.5 : children.length > 18 ? 12 : 13.5)
  return (
    <text x={x} y={y} textAnchor={anchor} dominantBaseline="central" fontSize={fitted} className={on ? 'pd-text pd-text--on' : 'pd-text'}>
      {children}
    </text>
  )
}

function AppIcon({ x, y, size }: { x: number; y: number; size: number }) {
  return (
    <svg x={x} y={y} width={size} height={size} viewBox="300 115 1400 1400">
      <rect x={300} y={115} width={1400} height={1400} rx={308} fill={BRAND_TILE} />
      <path d={MARK_PATH} fill="#fdfaf6" />
    </svg>
  )
}

/** Knappen i webbläsarens egen rad, förstorad, med en pil dit den sitter. */
function BarScene({ spot, glyph }: { spot: Spot; glyph: Glyph }) {
  const top = spot === 'top-right'
  const toolbar = spot === 'bottom-center'
  const x = spot === 'bottom-left' ? 40 : toolbar ? 110 : 180
  const y = top ? 46 : 318
  const big = { x: 110, y: top ? 178 : 176 }
  const address = toolbar ? { x: 26, y: 266, w: 168 } : spot === 'bottom-left' ? { x: 64, y: 306, w: 130 } : { x: 26, y: y - 12, w: 130 }
  const dx = x - big.x
  const dy = y - big.y
  const len = Math.hypot(dx, dy) || 1
  const from = { x: big.x + (dx / len) * 46, y: big.y + (dy / len) * 46 }
  const to = { x: x - (dx / len) * 25, y: y - (dy / len) * 25 }
  const head = Math.atan2(to.y - from.y, to.x - from.x)
  const tip = (a: number) => `${to.x - 11 * Math.cos(head + a)},${to.y - 11 * Math.sin(head + a)}`
  return (
    <>
      <Lines y={top ? 84 : 44} widths={[120, 160, 140]} />
      <rect x={16} y={top ? 26 : toolbar ? 258 : 298} width={188} height={toolbar ? 82 : 40} rx={14} className="pd-fill" />
      <rect x={address.x} y={address.y} width={address.w} height={24} rx={12} className="pd-screen" />
      <rect x={address.x + 14} y={address.y + 9} width={address.w - 50} height={6} rx={3} className="pd-line" />
      {toolbar && [34, 72, 148, 186].map((o) => <circle key={o} cx={o} cy={y} r={4.5} className="pd-line" />)}
      <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} className="pd-arrow" />
      <polyline points={`${tip(0.5)} ${to.x},${to.y} ${tip(-0.5)}`} className="pd-arrow" />
      <circle cx={x} cy={y} r={18} className="pd-pulse" />
      <circle cx={x} cy={y} r={18} className="pd-target" />
      <Mark glyph={glyph} x={x} y={y} scale={0.95} on />
      <circle cx={big.x} cy={big.y} r={42} className="pd-target" />
      <Mark glyph={glyph} x={big.x} y={big.y} scale={2.5} on />
    </>
  )
}

const ROW = 46

function ListScene({ from, rows, target }: { from: 'bottom' | 'top'; rows: Row[]; target: number }) {
  const height = rows.length * ROW + 26
  const top = from === 'bottom' ? 340 - height : 30
  return (
    <>
      <Lines y={from === 'bottom' ? 44 : top + height + 20} widths={[120, 160]} />
      <rect x={16} y={top} width={188} height={height} rx={20} className="pd-fill" />
      {from === 'bottom' && <rect x={94} y={top + 5} width={32} height={4} rx={2} className="pd-line" />}
      {rows.map((row, i) => {
        const y = top + 13 + i * ROW
        const on = i === target
        return (
          <g key={i}>
            <rect x={22} y={y + 3} width={176} height={40} rx={12} className={on ? 'pd-target' : 'pd-screen'} />
            {row === null ? (
              <rect x={34} y={y + 19} width={i % 2 ? 74 : 96} height={8} rx={4} className="pd-line" />
            ) : (
              <Label x={32} y={y + 23} on={on}>{row}</Label>
            )}
            {row === 'Lägg till på hemskärmen' && <Mark glyph="plus" x={184} y={y + 23} scale={0.72} on={on} />}
            {row === 'Dela' && <Mark glyph="share" x={180} y={y + 23} scale={0.9} on={on} />}
          </g>
        )
      })}
    </>
  )
}

/** iPhones ruta när man valt Lägg till på hemskärmen: knappen sitter uppe till höger. */
function AddScene({ toggle }: { toggle: boolean }) {
  return (
    <>
      <rect x={16} y={34} width={188} height={306} rx={20} className="pd-fill" />
      <circle cx={42} cy={64} r={14} className="pd-screen" />
      <rect x={108} y={44} width={88} height={40} rx={20} className="pd-pulse" />
      <rect x={108} y={44} width={88} height={40} rx={20} className="pd-target" />
      <Label x={152} y={64} anchor="middle" on>Lägg till</Label>
      <rect x={24} y={102} width={172} height={60} rx={14} className="pd-screen" />
      <AppIcon x={34} y={112} size={40} />
      <Label x={86} y={132}>Booqy Admin</Label>
      {toggle && (
        <>
          <rect x={24} y={174} width={172} height={50} rx={14} className="pd-screen" />
          <Label x={34} y={199} size={10.8}>Öppna som webbapp</Label>
          <rect x={156} y={189} width={34} height={20} rx={10} className="pd-on" />
          <circle cx={180} cy={199} r={7.5} className="pd-knob" />
        </>
      )}
    </>
  )
}

function DialogScene({ other, button }: { other: Row; button: string }) {
  return (
    <>
      <Lines y={44} widths={[120, 160, 140]} />
      <rect x={18} y={118} width={184} height={178} rx={22} className="pd-fill" />
      <AppIcon x={34} y={134} size={38} />
      <Label x={84} y={153}>Booqy Admin</Label>
      <rect x={32} y={188} width={156} height={40} rx={20} className="pd-screen" />
      {other === null ? <rect x={78} y={204} width={64} height={8} rx={4} className="pd-line" /> : <Label x={110} y={208} anchor="middle">{other}</Label>}
      <rect x={32} y={238} width={156} height={44} rx={22} className="pd-pulse" />
      <rect x={32} y={238} width={156} height={44} rx={22} className="pd-target" />
      <Label x={110} y={260} anchor="middle" on>{button}</Label>
    </>
  )
}

/** Booqy i Safari eller Chrome: kortet på Översikt med knappen. */
function PageScene({ button }: { button: string }) {
  return (
    <>
      <rect x={16} y={28} width={188} height={36} rx={14} className="pd-fill" />
      <rect x={26} y={34} width={168} height={24} rx={12} className="pd-screen" />
      <rect x={42} y={43} width={96} height={6} rx={3} className="pd-line" />
      <rect x={18} y={86} width={184} height={150} rx={22} className="pd-fill" />
      <AppIcon x={34} y={102} size={44} />
      <rect x={92} y={112} width={92} height={8} rx={4} className="pd-line" />
      <rect x={92} y={128} width={64} height={8} rx={4} className="pd-line" />
      <rect x={32} y={172} width={156} height={46} rx={16} className="pd-pulse" />
      <rect x={32} y={172} width={156} height={46} rx={16} className="pd-target" />
      <Label x={110} y={195} anchor="middle" on>{button}</Label>
      <Lines y={258} widths={[120, 160, 140]} />
    </>
  )
}

function HomeScene() {
  return (
    <>
      {Array.from({ length: 12 }, (_, i) => i)
        .filter((i) => ![4, 5, 7, 8].includes(i))
        .map((i) => (
          <rect key={i} x={32 + (i % 3) * 60} y={42 + Math.floor(i / 3) * 74} width={36} height={36} rx={10} className="pd-fill" />
        ))}
      <rect x={95} y={122} width={82} height={82} rx={24} className="pd-ring" />
      <AppIcon x={104} y={131} size={64} />
      <Label x={136} y={218} anchor="middle">Booqy Admin</Label>
    </>
  )
}

export function PhoneDrawing({ drawing, tablet }: { drawing: Drawing; tablet: boolean }) {
  return (
    <svg
      className={tablet ? 'pd pd--tablet' : 'pd'}
      viewBox="0 0 220 360"
      aria-hidden="true"
      focusable="false"
      data-kind={drawing.kind}
      data-spot={drawing.kind === 'bar' ? drawing.spot : undefined}
    >
      <rect x={6} y={6} width={208} height={348} rx={tablet ? 20 : 34} className="pd-frame" />
      {drawing.kind === 'bar' && <BarScene spot={drawing.spot} glyph={drawing.glyph} />}
      {drawing.kind === 'list' && <ListScene from={drawing.from} rows={drawing.rows} target={drawing.target} />}
      {drawing.kind === 'addsheet' && <AddScene toggle={drawing.toggle} />}
      {drawing.kind === 'dialog' && <DialogScene other={drawing.other} button={drawing.button} />}
      {drawing.kind === 'page' && <PageScene button={drawing.button} />}
      {drawing.kind === 'home' && <HomeScene />}
      {!tablet && <rect x={82} y={13} width={56} height={7} rx={3.5} className="pd-ink" />}
    </svg>
  )
}
