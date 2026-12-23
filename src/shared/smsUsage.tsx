import { Link } from 'react-router-dom'
import { InfoTooltip } from './InfoTooltip'
import { Num } from './motion/Num'
import type { SmsUsage } from './tenant'
import './smsUsage.css'

export type SmsLevel = 'ok' | 'warn' | 'full'

/** Hur långt månadens SMS har gått: 80 % ger en notis, 100 % att meddelandena går med e-post. */
export function smsLevel(usage: Pick<SmsUsage, 'used' | 'limit'> | null | undefined): SmsLevel {
  if (!usage || usage.limit <= 0) return 'ok'
  if (usage.used >= usage.limit) return 'full'
  return usage.used * 5 >= usage.limit * 4 ? 'warn' : 'ok'
}

/** "SMS i månaden: 240 / 300", siffrorna räknar upp (Num). */
export function SmsUsageLine({ usage }: { usage: SmsUsage }) {
  const level = smsLevel(usage)
  return (
    <p className={`sms-usage sms-usage--${level}`} data-level={level}>
      <span className="sms-usage-label">SMS i månaden</span>
      <span className="sms-usage-value">
        <Num>{usage.used}</Num> / <Num>{usage.limit}</Num>
      </span>
      <InfoTooltip label="SMS i månaden">
        Gästernas SMS räknas per kalendermånad och börjar om den 1:a. När gränsen är nådd skickas
        samma meddelande med e-post i stället, om gästen har lämnat en adress.
      </InfoTooltip>
    </p>
  )
}

/** Notisen vid 80 % och 100 %; inget alls under det. Länken leder till abonnemanget (`link={false}` där man redan är). */
export function SmsNotice({ usage, className, link = true }: { usage: SmsUsage | null | undefined; className?: string; link?: boolean }) {
  const level = smsLevel(usage)
  if (level === 'ok') return null
  const text = level === 'full'
    ? 'SMS-gränsen är nådd. Gästmeddelanden går med e-post till den 1:a.'
    : 'Nästan slut på SMS i månaden.'
  return (
    <div className={`sms-notice sms-notice--${level}${className ? ` ${className}` : ''}`} role="status">
      <span>{text}</span>
      {link && <Link className="link-action" to="/installningar#abonnemang">Se abonnemang</Link>}
    </div>
  )
}
