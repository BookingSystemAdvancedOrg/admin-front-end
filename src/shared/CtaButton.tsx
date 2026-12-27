import { useRef, useState } from 'react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { Icon, type IconName } from './Icon'

/**
 * Sidans enda huvudknapp. Med musen över byter texten till en kort
 * vinnarfras ("Kör!", "Klart!") och pappersplanet flyger ut uppåt till höger
 * och in igen, om och om, tills musen går; då landar det färdigt i sin
 * slinga i stället för att hoppa. Minska rörelse: planet står still och
 * texten byts utan glidning (ds.css). Skärmläsare hör bara knappens text.
 * Efter ett klick visas knappens riktiga text igen tills musen lämnat den:
 * vinnarfrasen ("Klart!") får aldrig se ut som ett svar på ett sparande
 * som misslyckades.
 * Knappar som lägger till något visar ett plus (icon="plus") som snurrar ett
 * kvarts varv i stället för att flyga; planet hör till det som skickas.
 */
export function CtaButton({
  label,
  win = 'Kör!',
  icon = 'send',
  className = '',
  onPointerEnter,
  onPointerLeave,
  onClick,
  ...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & { label: ReactNode; win?: string; icon?: IconName }) {
  const [flying, setFlying] = useState(false)
  const [clicked, setClicked] = useState(false)
  const stopping = useRef(false)
  return (
    <button
      type="button"
      {...rest}
      className={`btn ${className.split(' ').includes('outline') ? '' : 'primary '}cta${icon === 'send' ? '' : ' cta-turn'}${flying ? ' is-flying' : ''}${clicked ? ' is-clicked' : ''} ${className}`.trim()}
      onClick={(e) => {
        setClicked(true)
        onClick?.(e)
      }}
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse') {
          stopping.current = false
          setFlying(true)
        }
        onPointerEnter?.(e)
      }}
      onPointerLeave={(e) => {
        stopping.current = true
        setClicked(false)
        onPointerLeave?.(e)
      }}
    >
      <span className="cta-plane" aria-hidden="true">
        <span
          className="cta-plane-fly"
          onAnimationIteration={() => {
            if (stopping.current) setFlying(false)
          }}
        >
          <Icon name={icon} size={16} />
        </span>
      </span>
      <span className="cta-label">
        <span className="cta-text">{label}</span>
        <span className="cta-win" aria-hidden="true">
          {win}
        </span>
      </span>
    </button>
  )
}
