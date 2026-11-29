/**
 * Skrivbordsappen och glaset. Fönstret är ett vanligt, helt fönster: glaset
 * ritas av webbappen själv (shared/liquidGlass) över appens egen bakgrund,
 * precis som i webbläsaren. Äldre skal skickar fortfarande
 * "BooqyGlass/<läge>" i user agent (vibrancy, acrylic, tint); det läses men
 * gör ingenting längre, sidan målar sin bakgrund över deras genomskinliga
 * fönster.
 */
import { installGlassBackdrop } from './glassBackdrop'

export type DesktopGlass = 'vibrancy' | 'acrylic' | 'tint'

/** Läget ett äldre skal skickar (bara för felsökning; ingen stil hänger på det). */
export function desktopGlassMode(userAgent: string): DesktopGlass | null {
  const m = /\bBooqyGlass\/(vibrancy|acrylic|tint)\b/.exec(userAgent)
  return m ? (m[1] as DesktopGlass) : null
}

export function installDesktopGlass(): void {
  installGlassBackdrop()
  // Den borttagna Bakgrund-inställningen sparade en bild här; städa bort den.
  try {
    localStorage.removeItem('booqy-backdrop')
  } catch {
    // ingen lagring, inget att städa
  }
  if (typeof document === 'undefined') return
  // Ett gammalt skal: inga genomskinliga lager, appens egen bakgrund syns.
  const root = document.documentElement
  root.classList.remove('is-desktop-glass')
  delete root.dataset.desktopGlass
}
