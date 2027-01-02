import type { ReactNode } from 'react'
import { useLocationSummary } from './location'
import { PaletteTrigger } from './CommandPalette'
import { NavLink } from 'react-router-dom'
import { Icon } from './Icon'
import { SoundToggle } from './SoundToggle'
import { ThemeToggle } from './ThemeToggle'
import { openHelpChat, useHelpChatEnabled } from '../features/help/chatState'

/** Postnumret (118 46) delas aldrig av en radbrytning. */
const POSTCODE = /\b(\d{3}) (\d{2})\b/

/** Så lång rubrik ryms inte bredvid verktygen på en stående surfplatta (ds.css). */
const LONG_TITLE = 18

/** Formaterar dagens datum som "Idag, mån 17 augusti 2026". */
function todayLabel(): string {
  const s = new Intl.DateTimeFormat('sv-SE', {
    weekday: 'short',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date())
  return `Idag, ${s}`
}

/** Sidhuvud i högerkolumnen. */
export function AdminTopbar({
  title,
  subtitle,
  actions,
  keepDate = false,
}: {
  title: string
  subtitle?: string
  actions?: ReactNode
  /** Datumet står kvar även med en knapp i sidhuvudet (Översikt). */
  keepDate?: boolean
}) {
  // Underrubriken är den valda platsen från API:t, tom innan någon plats finns.
  const location = useLocationSummary()
  // Bara delarna som finns: en plats utan adress får inget hängande " ·".
  const text = subtitle ?? (location ? [location.name, location.address].filter(Boolean).join(' · ') : '').replace(POSTCODE, '$1\u00a0$2')

  return (
    <header className={`admin-topbar${title.length >= LONG_TITLE ? ' admin-topbar--long' : ''}`}>
      <div className="admin-topbar-titles">
        <h1>{title}</h1>
        {/* En egen underrubrik (t.ex. "2 väntar på dig") står kvar på telefonen; platsraden göms där (ds.css). */}
        {text && <p className={subtitle ? 'admin-topbar-sub--keep' : undefined}>{text}</p>}
      </div>
      {/* Datum, verktyg och knappar hålls ihop till höger på datorn. På
          surfplattan (ds.css) står verktygen som ikoner bredvid rubriken och
          sidans knappar på raden under, med datumet till höger. */}
      <div className="admin-topbar-side">
        {(!actions || keepDate) && <span className="admin-topbar-date">{todayLabel()}</span>}
        <div className="admin-topbar-tools">
          <PaletteTrigger />
          <TopbarTools />
        </div>
        {actions && <div className="admin-topbar-actions">{actions}</div>}
      </div>
    </header>
  )
}

/**
 * Telefonen: sök och hjälp ligger i den översta raden med märket
 * (AdminLayout), så att sidans huvud bara har rubriken och huvudknappen.
 * Ljud och tema finns bara i Mer (MoreSheet): platsens namn får rummet.
 */
export function MobilebarTools() {
  return (
    <span className="mobilebar-tools">
      <PaletteTrigger />
      <HelpTool />
    </span>
  )
}

/** En enda väg till hjälp: assistenten när den är på, annars Hjälp-sidan. */
function HelpTool() {
  const askOn = useHelpChatEnabled()
  return askOn ? (
    <button type="button" className="topbar-tool topbar-help" title="Fråga Booqy" aria-label="Fråga Booqy" aria-haspopup="dialog" onClick={() => openHelpChat()}>
      <Icon name="help" size={18} />
      <span className="topbar-tool-text">Fråga Booqy</span>
    </button>
  ) : (
    <NavLink to="/hjalp" className="topbar-tool topbar-help" title="Hjälp och guider">
      <Icon name="help" size={18} />
      <span className="topbar-tool-text">Hjälp</span>
    </NavLink>
  )
}

/**
 * Hjälp, klickljud och ljust/mörkt läge: alltid uppe till höger, på varje
 * sida (dator och surfplatta). Samma lagring som i Inställningar (booqy-theme och
 * ljudvalet i press.ts); varje knapp har ett verktygstips som säger vad den gör.
 */
export function TopbarTools() {
  return (
    <span className="topbar-tools" role="group" aria-label="Hjälp, ljud och utseende">
      <HelpTool />
      <SoundToggle className="topbar-tool" />
      <ThemeToggle className="topbar-tool" />
    </span>
  )
}
