import { useEffect } from 'react'
import { Icon } from '../../shared/Icon'
import { InfoTooltip } from '../../shared/InfoTooltip'
import { markSupportEnded } from '../../shared/supportEnded'
import type { SupportInfo } from '../../shared/support'
import './support.css'

/** Klockslaget passet slutar ("14:30"), i webbläsarens tid; "idag" utelämnas, ett annat datum står med. */
export function endsText(expiresAt: string | null, now = new Date()): string | null {
  if (!expiresAt) return null
  const end = new Date(expiresAt)
  if (Number.isNaN(end.getTime())) return null
  const clock = new Intl.DateTimeFormat('sv-SE', { hour: '2-digit', minute: '2-digit' }).format(end)
  if (end.toDateString() === now.toDateString()) return clock
  const day = new Intl.DateTimeFormat('sv-SE', { day: 'numeric', month: 'short' }).format(end)
  return `${day} ${clock}`
}

/**
 * Den fasta remsan överst medan Booqys personal arbetar i restaurangen: vem
 * och när passet slutar, och Logga ut. Den ligger överst, så den aldrig
 * täcker menyn längst ner på telefonen, och skalet reserverar plats för den
 * (--support-bar-h i support.css). När tiden går ut visas "Passet är slut"
 * (servern stänger ändå varje anrop).
 */
export function SupportBar({ support, onLogout }: { support: SupportInfo; onLogout: () => void }) {
  const ends = endsText(support.expiresAt)

  useEffect(() => {
    document.documentElement.classList.add('has-support-bar')
    return () => document.documentElement.classList.remove('has-support-bar')
  }, [])

  // Klientens klocka är bara en genväg till skärmen: servern avgör.
  useEffect(() => {
    if (!support.expiresAt) return
    const left = new Date(support.expiresAt).getTime() - Date.now()
    if (!Number.isFinite(left)) return
    if (left <= 0) {
      markSupportEnded()
      return
    }
    // setTimeout klarar högst ~24 dygn.
    const timer = window.setTimeout(markSupportEnded, Math.min(left + 1000, 2_000_000_000))
    return () => window.clearTimeout(timer)
  }, [support.expiresAt])

  return (
    <div className="support-bar" role="region" aria-label="Booqy-support">
      <span className="support-bar-icon" aria-hidden="true">
        <Icon name="lock" size={16} />
      </span>
      <span className="support-bar-text">
        <strong>Booqy-support</strong>
        {support.name ? <span className="support-bar-who">{support.name}</span> : null}
        {ends ? <span className="support-bar-until">till {ends}</span> : null}
      </span>
      <InfoTooltip label="Booqy-support">
        Booqys personal arbetar i restaurangen under ett begränsat pass. Allt som rör pengar, andra användares konton och avtal är stängt, och
        det som görs loggas under Inställningar, Booqy-åtkomst.
      </InfoTooltip>
      <button type="button" className="support-bar-out" onClick={onLogout}>
        <Icon name="logout" size={16} />
        <span>Logga ut</span>
      </button>
    </div>
  )
}
