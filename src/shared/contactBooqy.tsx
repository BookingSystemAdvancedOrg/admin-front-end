import { Icon } from './Icon'
import { appVersion } from './supportReport'

/** Booqys adress för frågor (står också på inloggningen). */
export const SUPPORT_EMAIL = 'support@ithjalparna.se'

/**
 * Mejlet till Booqy: sidan och appens version står redan i det. Bara sidans
 * första del av adressen: resten kan vara ett id för en gäst, ett samtal
 * eller en förfrågan, och följer aldrig med.
 */
export function contactHref(pathname: string = window.location.pathname): string {
  const page = `/${pathname.split(/[/?#]/)[1] ?? ''}`
  const body = `\n\n\nSida: ${page}\nVersion: ${appVersion()}`
  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('Fråga om Booqy Admin')}&body=${encodeURIComponent(body.replace(/\n/g, '\r\n'))}`
}

/** Ber texten användaren att höra av sig till Booqy? Då hör knappen till. */
export function asksContact(text: string | null | undefined): boolean {
  return /[Kk]ontakta Booqy|Be Booqy/.test(text ?? '')
}

/** Knappen Kontakta Booqy: öppnar ett mejl. */
export function ContactBooqy({ className = 'btn outline square' }: { className?: string }) {
  return (
    <a className={className} href={contactHref()} title={SUPPORT_EMAIL}>
      <Icon name="mail" size={16} />
      Kontakta Booqy
    </a>
  )
}
