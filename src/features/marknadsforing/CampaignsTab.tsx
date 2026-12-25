import { Icon } from '../../shared/Icon'
import { useLiveRefresh } from '../../shared/live'
import { RowActions } from '../../shared/RowActions'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Num } from '../../shared/motion/Num'
import { PeakMoment } from '../../shared/motion/PeakSuccess'
import { useTenant } from '../../shared/tenant'
import {
  AUDIENCE_LABEL,
  CAMPAIGN_STATUS_CLASS,
  CAMPAIGN_STATUS_LABEL,
  DEFAULT_DISCOUNT,
  DISCOUNT_PERCENTS,
  DISCOUNT_VALID_DAYS,
  audienceSize,
  audienceText,
  cancelCampaign,
  pausedText,
  createCampaign,
  deleteCampaign,
  discountErrors,
  errorText,
  formatDateTime,
  kronorFromOre,
  listCampaigns,
  listTemplates,
  percent,
  previewTemplate,
  resumeCampaign,
  sendCampaign,
  sendTest,
  templateTexts,
  updateCampaign,
} from './marketingApi'
import type { Audience, AudienceType, Campaign, CampaignAudience, CampaignDiscount, CampaignInput, SegmentAudience, Template } from './marketingApi'
import { Slot } from '../../shared/slots'
import type { TabId } from './MarknadsforingPage'
import { useEscape } from '../../shared/useEscape'
import { DateTimeInput } from '../../shared/DateInput'
import { SkelRows } from '../../shared/Skeleton'
import { useModalFocus } from '../../shared/useModalFocus'
import ModalOverlay from '../../shared/ModalOverlay'
import { ErrorNote } from '../../shared/ErrorNote'
import { InfoTooltip } from '../../shared/InfoTooltip'
import { Select } from '../../shared/Select'
import { useConfirm } from '../../shared/ConfirmDialog'
import { useFormCheck } from '../../shared/useFormCheck'
import { emailPreviewDoc } from '../../shared/emailPreview'

const DAY_CHOICES = [30, 60, 90, 180, 365]
/** Väljarens värde när kampanjen har en sparad målgrupp (segment). */
const SEGMENT = '__segment'

export function CampaignForm({
  campaign,
  templates,
  onSaved,
  onClose,
  support = false,
}: {
  /** Booqy-support väljer inga målgrupper (exporten är inte tillåten). */
  support?: boolean
  campaign: Campaign | null
  templates: Template[]
  /** send: ägaren tryckte "Fortsätt till utskick". */
  onSaved: (c: Campaign, send: boolean) => void
  onClose: () => void
}) {
  const dialogRef = useModalFocus()
  const { tenant } = useTenant()
  const locations = tenant?.locations ?? []
  const [name, setName] = useState(campaign?.name ?? '')
  const [templateId, setTemplateId] = useState(campaign?.templateId ?? templates[0]?.templateId ?? '')
  const [subject, setSubject] = useState(campaign?.subject ?? '')
  // En sparad målgrupp (segment) är ett eget fall: väljarna nedan står kvar på Alla.
  const saved = campaign?.audience
  const savedSegment = saved?.type === 'segment' ? saved : null
  const plain = saved && saved.type !== 'segment' ? saved : null
  const [type, setType] = useState<AudienceType>(plain?.type ?? 'all')
  const [days, setDays] = useState<number>(plain?.days ?? 90)
  const [loc, setLoc] = useState<string>(plain?.locationId ?? '')
  const [counted, setCounted] = useState<{ key: string; n: number } | null>(null)
  // Ett kundsegment från Kunder (guestCrm) ersätter målgruppen ovan när det är valt.
  const [segment, setSegment] = useState<SegmentAudience | null>(savedSegment)
  // Rabattkod: av = null. Den som sparats visas igen, och en ny börjar på standardvärdena.
  const [discount, setDiscount] = useState<CampaignDiscount | null>(campaign?.discount ?? null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const audience: Audience = {
    type,
    ...(type !== 'all' ? { days } : {}),
    ...(loc ? { locationId: loc } : {}),
  }
  const audienceKey = JSON.stringify(segment ?? audience)
  const count = counted?.key === audienceKey ? counted.n : null
  // En målgrupp som valts här visar sitt eget antal i väljaren; en sparad räknas här.
  const pickedSegment = segment !== null && segment.exportId !== savedSegment?.exportId

  useEffect(() => {
    let cancelled = false
    audienceSize(JSON.parse(audienceKey) as CampaignAudience)
      .then((n) => !cancelled && setCounted({ key: audienceKey, n }))
      .catch(() => !cancelled && setCounted({ key: audienceKey, n: -1 }))
    return () => {
      cancelled = true
    }
  }, [audienceKey])

  const template = templates.find((t) => t.templateId === templateId)

  // Ändrat något i formuläret? Då frågar ett klick utanför eller Escape först.
  const snapshot = JSON.stringify([name, templateId, subject, type, days, loc, segment, discount])
  const [initialSnapshot] = useState(snapshot)
  // Spara följer ändringarna: avstängd tills något skiljer sig från det som öppnades.
  const dirty = snapshot !== initialSnapshot
  const [confirmEl, ask] = useConfirm()
  const closeRef = useRef<() => void>(() => {})
  closeRef.current = () => {
    if (saving) return
    if (!dirty) {
      onClose()
      return
    }
    void ask({ title: 'Släng ändringarna?', confirmLabel: 'Släng', cancelLabel: 'Fortsätt redigera', danger: true }).then(
      (ok) => ok && onClose(),
    )
  }
  const requestClose = useCallback(() => closeRef.current(), [])
  useEscape(requestClose, !saving)

  // Vilken knapp som skickade formuläret.
  const send = useRef(false)
  // Mallen eller ämnet får inte säga en annan procentsats än koden ger.
  const percentFault = discount ? discountErrors({ ...discount, minOrderOre: 0 }, templateTexts(subject, template))[0] : undefined
  const check = useFormCheck({
    name: { name: 'namnet', value: name },
    template: { name: 'mallen', value: templateId },
    percent: { name: 'rabatten', value: discount?.percent, required: false, fault: percentFault },
    min: { name: 'minsta beställning', kind: 'number', value: discount ? discount.minOrderOre / 100 : null, required: false, min: 0, max: 5000 },
  })

  const save = async () => {
    const forward = send.current
    // Inget ändrat: direkt till utskicket utan att spara om.
    if (!dirty) {
      if (campaign && forward) onSaved(campaign, true)
      return
    }
    setSaving(true)
    setError(null)
    const input: CampaignInput = { name, templateId, subject, audience: segment ?? audience, discount }
    try {
      onSaved(campaign ? await updateCampaign(campaign.campaignId, input) : await createCampaign(input), forward)
    } catch (err) {
      setError(errorText(err, 'Kampanjen sparades inte.'))
      setSaving(false)
    }
  }
  const { ref: checkRef, ...formProps } = check.form(() => void save())
  const formRef = useCallback((el: HTMLFormElement | null) => {
    checkRef.current = el
    return dialogRef(el)
  }, [checkRef, dialogRef])

  return (
    <>
    <ModalOverlay onPointerDown={(e) => e.target === e.currentTarget && requestClose()}>
      <form {...formProps} ref={formRef} className="modal mk-modal" role="dialog" aria-modal="true" aria-label="Kampanj">
        <h2>{campaign ? 'Redigera kampanj' : 'Ny kampanj'}</h2>
        <div className="form-field">
          <label htmlFor="mk-c-name">Namn (syns i statistiken och länkarna)</label>
          <input id="mk-c-name" autoFocus value={name} maxLength={80} placeholder="t.ex. Vårmeny 2026" onChange={(e) => setName(e.target.value)} {...check.field('name')} />
          {check.errors.name && <p {...check.message('name')}>{check.errors.name}</p>}
        </div>
        <div className="form-field">
          <label htmlFor="mk-c-tpl">Mall</label>
          <Select id="mk-c-tpl" value={templateId} onChange={(e) => setTemplateId(e.target.value)} {...check.field('template')}>
            {templates.map((t) => (
              <option key={t.templateId} value={t.templateId}>{t.name}</option>
            ))}
          </Select>
          {check.errors.template && <p {...check.message('template')}>{check.errors.template}</p>}
        </div>
        <div className="form-field">
          <label htmlFor="mk-c-subject">Ämnesrad (tom = mallens)</label>
          <input id="mk-c-subject" value={subject} maxLength={120} placeholder={template?.subject ?? ''} onChange={(e) => setSubject(e.target.value)} />
        </div>

        <p className="form-section-label">
          Rabattkod
          <InfoTooltip label="Rabattkod">
            Varje mottagare får en egen kod i mejlet, före första knappen. Koden fungerar bara med mottagarens
            e-postadress, en gång, och ändras inte efter att kampanjen skickats. Skriv inte någon annan procentsiffra
            i mejlet än rabattens.
          </InfoTooltip>
        </p>
        <div className="toggle-row">
          <div>
            <p className="toggle-row-label" id="mk-c-code-on">Personlig rabattkod</p>
          </div>
          <button type="button" role="switch" aria-checked={discount !== null} aria-labelledby="mk-c-code-on" className="switch"
            onClick={() => setDiscount(discount ? null : DEFAULT_DISCOUNT)} />
        </div>
        {discount && (
          <div className="mk-field-row">
            <div className="form-field">
              <label htmlFor="mk-c-pct">Rabatt</label>
              <Select id="mk-c-pct" value={discount.percent} onChange={(e) => setDiscount({ ...discount, percent: Number(e.target.value) })} {...check.field('percent')}>
                {DISCOUNT_PERCENTS.map((p) => <option key={p} value={p}>{p} %</option>)}
              </Select>
              {check.errors.percent && <p {...check.message('percent')}>{check.errors.percent}</p>}
            </div>
            <div className="form-field">
              <label htmlFor="mk-c-min">Minsta beställning (kr)</label>
              <input id="mk-c-min" type="number" min={0} max={5000} step={10} inputMode="numeric"
                value={discount.minOrderOre / 100}
                onChange={(e) => setDiscount({ ...discount, minOrderOre: Math.round(Number(e.target.value || 0) * 100) })} {...check.field('min')} />
              {check.errors.min && <p {...check.message('min')}>{check.errors.min}</p>}
            </div>
            <div className="form-field">
              <label htmlFor="mk-c-valid">Koden gäller</label>
              <Select id="mk-c-valid" value={discount.validDays} onChange={(e) => setDiscount({ ...discount, validDays: Number(e.target.value) })}>
                {DISCOUNT_VALID_DAYS.map((d) => <option key={d} value={d}>{d} dagar</option>)}
              </Select>
            </div>
          </div>
        )}

        <p className="form-section-label">Målgrupp</p>
        <div className="form-field">
          <label htmlFor="mk-c-aud">Vilka får utskicket</label>
          <Select id="mk-c-aud" value={segment ? SEGMENT : type} onChange={(e) => {
              if (e.target.value === SEGMENT) return
              setType(e.target.value as AudienceType)
              setSegment(null)
            }}>
            {segment && <option value={SEGMENT}>Sparad målgrupp</option>}
            {(Object.keys(AUDIENCE_LABEL) as AudienceType[]).map((a) => (
              <option key={a} value={a}>{AUDIENCE_LABEL[a]}</option>
            ))}
          </Select>
        </div>
        {type !== 'all' && !segment && (
          <div className="form-field">
            <label htmlFor="mk-c-days">{type === 'recent' ? 'Senaste besöket inom' : 'Inget besök på minst'}</label>
            <Select id="mk-c-days" value={days} onChange={(e) => {
              setDays(Number(e.target.value))
              setSegment(null)
            }}>
              {DAY_CHOICES.map((d) => (
                <option key={d} value={d}>{d} dagar</option>
              ))}
            </Select>
          </div>
        )}
        {locations.length > 1 && !segment && (
          <div className="form-field">
            <label htmlFor="mk-c-loc">Plats</label>
            <Select id="mk-c-loc" value={loc} onChange={(e) => {
              setLoc(e.target.value)
              setSegment(null)
            }}>
              <option value="">Alla platser</option>
              {locations.map((l) => (
                <option key={l.locationId} value={l.locationId}>{l.name || 'Namnlös plats'}</option>
              ))}
            </Select>
          </div>
        )}
        {!support && <Slot id="marketing.kampanjer.audience" props={{ value: segment, onChange: setSegment }} />}
        <p className="mk-audience-count" aria-live="polite" hidden={pickedSegment}>
          {count === null ? 'Räknar mottagare…' : count < 0 ? 'Mottagarna kunde inte räknas.' : `${count} mottagare just nu`}
        </p>
        <p className="field-hint">Bara gäster som sagt ja till erbjudanden.</p>

        <ErrorNote text={error} />
        <div className="modal-actions modal-actions--pinned">
          <button type="button" className="btn outline square" onClick={onClose} disabled={saving}>Avbryt</button>
          <button type="submit" className={`btn square ${support ? 'primary' : 'outline'}`} disabled={saving || (campaign !== null && !dirty)}
            onClick={() => { send.current = false }}>
            {saving ? 'Sparar…' : error ? 'Spara igen' : 'Spara utkast'}
          </button>
          {!support && (
            <button type="submit" className="btn primary square" disabled={saving} onClick={() => { send.current = true }}>
              Fortsätt till utskick
            </button>
          )}
        </div>
      </form>
    </ModalOverlay>
    {confirmEl}
    </>
  )
}

function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function SendDialog({ campaign, templates, onDone, onClose }: { campaign: Campaign; templates: Template[]; onDone: (msg: string, later: boolean) => void; onClose: () => void }) {
  const dialogRef = useModalFocus()
  const [when, setWhen] = useState<'now' | 'later'>('now')
  const [at, setAt] = useState(() => {
    const d = new Date(Date.now() + 24 * 3600 * 1000)
    d.setHours(10, 0, 0, 0)
    return toLocalInput(d)
  })
  const [count, setCount] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [test, setTest] = useState<{ busy?: boolean; text?: string }>({})
  const template = templates.find((t) => t.templateId === campaign.templateId)
  const rawSubject = campaign.subject?.trim() || template?.subject || ''
  // undefined: hämtas. null: kunde inte visas (stoppar inte utskicket).
  const [preview, setPreview] = useState<{ subject: string; html: string } | null | undefined>(template ? undefined : null)

  useEffect(() => {
    if (!template) return
    let cancelled = false
    previewTemplate({ ...template, subject: rawSubject }, campaign.discount)
      .then((p) => !cancelled && setPreview(p))
      .catch(() => !cancelled && setPreview(null))
    return () => {
      cancelled = true
    }
    // Levande hämtningar byter mall-objekten: hämta bara om för en annan kampanj.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaign.campaignId])

  useEffect(() => {
    let cancelled = false
    audienceSize(campaign.audience).then((n) => !cancelled && setCount(n)).catch(() => !cancelled && setCount(-1))
    return () => {
      cancelled = true
    }
  }, [campaign.audience])

  useEscape(onClose, !busy)

  const testMe = async () => {
    setTest({ busy: true })
    setError(null)
    try {
      setTest({ text: `Ett testmejl är skickat till ${(await sendTest(campaign.campaignId)).sentTo}.` })
    } catch (err) {
      setTest({})
      setError(errorText(err, 'Testmejlet skickades inte.'))
    }
  }

  const d = campaign.discount
  const guests = count === null || count < 0 ? 'gäster' : count === 1 ? '1 gäst' : `${count} gäster`

  const go = async () => {
    const later = when === 'later' ? new Date(at) : null
    if (later && (Number.isNaN(later.getTime()) || later.getTime() < Date.now() - 60_000)) {
      setError('Välj ett datum och en tid framåt i tiden.')
      return
    }
    if (campaign.discount) {
      // Mallen kan ha ändrats sedan kampanjen sparades: kontrollera igen innan något skickas.
      const tpl = templates.find((t) => t.templateId === campaign.templateId)
      const problems = discountErrors(campaign.discount, templateTexts(campaign.subject ?? '', tpl))
      if (problems.length > 0) {
        setError(problems[0])
        return
      }
    }
    setBusy(true)
    setError(null)
    try {
      const scheduledAt = later ? later.toISOString() : null
      const out = await sendCampaign(campaign.campaignId, scheduledAt)
      onDone(
        when === 'later'
          ? `Kampanjen skickas ${formatDateTime(out.scheduledAt)} till ${out.audienceSize} mottagare.`
          : `Kampanjen skickas nu till ${out.audienceSize} mottagare. Det tar några minuter.`,
        when === 'later',
      )
    } catch (err) {
      setError(errorText(err, 'Kampanjen skickades inte.'))
      setBusy(false)
    }
  }

  return (
    <ModalOverlay onPointerDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div ref={dialogRef} className="modal mk-modal" role="dialog" aria-modal="true" aria-labelledby="mk-send-title">
        <h2 id="mk-send-title">Skicka {campaign.name}</h2>
        <dl className="mk-send-facts">
          <dt>Till:</dt>
          <dd>
            {count === null ? 'räknar mottagare…' : count < 0 ? 'Mottagarna kunde inte räknas.' : `${count} mottagare`}
            <span className="cell-muted"> {audienceText(campaign.audience)}</span>
          </dd>
          <dt>Ämne:</dt>
          <dd>{preview?.subject ?? rawSubject}</dd>
          <dt>Rabatt:</dt>
          <dd>{d ? `${d.percent} %${d.minOrderOre ? `, minst ${kronorFromOre(d.minOrderOre)}` : ''}, gäller ${d.validDays} dagar` : 'Ingen'}</dd>
        </dl>
        {preview ? (
          <iframe className="mk-send-preview" title="Förhandsvisning av mejlet" sandbox="" srcDoc={emailPreviewDoc(preview.html)} />
        ) : (
          <p className="mk-send-preview cell-muted">{preview === null ? 'Förhandsvisningen kunde inte visas.' : 'Hämtar förhandsvisningen…'}</p>
        )}
        <div className="mk-send-test">
          <button type="button" className="link-btn" disabled={test.busy || busy} onClick={() => void testMe()}>
            {test.busy ? 'Skickar testet…' : 'Skicka test till mig'}
          </button>
          {test.text && <span role="status">{test.text}</span>}
        </div>
        <div className="mk-radio-row" role="radiogroup" aria-label="När">
          <label className="check-row">
            <input type="radio" name="mk-when" checked={when === 'now'} onChange={() => setWhen('now')} /> Skicka nu
          </label>
          <label className="check-row">
            <input type="radio" name="mk-when" checked={when === 'later'} onChange={() => setWhen('later')} /> Schemalägg
          </label>
        </div>
        {when === 'later' && (
          <div className="form-field">
            <label htmlFor="mk-send-at">Datum och tid</label>
            <DateTimeInput id="mk-send-at" timeLabel="Tid" value={at} min={toLocalInput(new Date())} onChange={(e) => setAt(e.target.value)} />
          </div>
        )}
        <ErrorNote text={error} />
        <div className="modal-actions modal-actions--pinned">
          <button type="button" className="btn outline square" onClick={onClose} disabled={busy}>Avbryt</button>
          <button type="button" className="btn primary square" onClick={() => void go()} disabled={busy || count === 0}>
            {busy ? 'Skickar…' : `${when === 'later' ? 'Schemalägg' : 'Skicka'} till ${guests}`}
          </button>
        </div>
      </div>
    </ModalOverlay>
  )
}

/** `support`: Booqy-support skickar inte och fortsätter inga utskick och ser ingen omsättning (servern vägrar). */
export function CampaignsTab({ onOpen, support = false }: { onOpen: (tab: TabId) => void; support?: boolean }) {
  const [campaigns, setCampaigns] = useState<Campaign[] | null>(null)
  const [templates, setTemplates] = useState<Template[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [form, setForm] = useState<{ campaign: Campaign | null } | null>(null)
  const [sending, setSending] = useState<Campaign | null>(null)
  // En kampanj ute hos gästerna händer sällan: det får ett eget ögonblick (PeakMoment).
  const [peak, setPeak] = useState<{ text: string; sub: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [confirmEl, ask] = useConfirm()
  // Efter "Fortsätt till utskick" finns knappen som öppnade rutan inte kvar:
  // tangentbordet går då till kampanjens rad i stället för att tappas bort.
  const sentRow = useRef<string | null>(null)
  useEffect(() => {
    if (sending) {
      sentRow.current = sending.campaignId
    } else if (sentRow.current && document.activeElement === document.body) {
      document.querySelector<HTMLElement>(`tr[data-campaign="${sentRow.current}"] .mk-c-actions button`)?.focus()
      sentRow.current = null
    }
  }, [sending, campaigns])
  // Det som misslyckades sist: Försök igen hämtar listan, eller gör om åtgärden (utan ny fråga).
  const retryRef = useRef<() => void>(() => {})

  const load = useCallback(() => {
    setError(null)
    Promise.all([listCampaigns(), listTemplates()])
      .then(([c, t]) => {
        setCampaigns(c)
        setTemplates(t)
      })
      .catch((err: unknown) => {
        retryRef.current = load
        setError(errorText(err, 'Kampanjerna kunde inte visas.'))
      })
  }, [])

  useEffect(load, [load])

  // Levande: utskick som pågår och kampanjer en kollega ändrar syns av sig själva
  // (formuläret du skriver i rörs inte; det har sin egen kopia).
  useLiveRefresh(async () => {
    const [c, t] = await Promise.all([listCampaigns(), listTemplates()])
    setCampaigns(c)
    setTemplates(t)
  }, { enabled: campaigns !== null && busy === null })

  const act = async (c: Campaign, what: 'test' | 'cancel' | 'resume' | 'delete', confirmed = false) => {
    if (what === 'cancel' && !confirmed && !(await ask({
      title: `Stoppa ${c.name}?`,
      text: 'Det som redan skickats kan inte tas tillbaka, och utskicket går inte att starta igen.',
      confirmLabel: 'Stoppa utskicket',
      cancelLabel: 'Behåll',
      danger: true,
    }))) return
    if (what === 'delete' && !confirmed && !(await ask({
      title: `Ta bort ${c.name}?`,
      confirmLabel: 'Ta bort',
      cancelLabel: 'Behåll',
      danger: true,
    }))) return
    setBusy(`${c.campaignId}:${what}`)
    setError(null)
    setNotice(null)
    try {
      if (what === 'test') {
        const out = await sendTest(c.campaignId)
        setNotice(`Ett testmejl är skickat till ${out.sentTo}.`)
      } else if (what === 'cancel') {
        await cancelCampaign(c.campaignId)
        setNotice('Utskicket är stoppat. Det som redan skickats kan inte tas tillbaka.')
      } else if (what === 'resume') {
        await resumeCampaign(c.campaignId)
        setNotice('Kampanjen fortsätter. Ingen får den två gånger.')
      } else {
        await deleteCampaign(c.campaignId)
        setNotice('Utkastet är borttaget.')
      }
      load()
    } catch (err) {
      retryRef.current = () => void act(c, what, true)
      setError(errorText(err, 'Ändringen av kampanjen gick inte.'))
    } finally {
      setBusy(null)
    }
  }

  const noTemplates = templates !== null && templates.length === 0
  const withCodes = (campaigns ?? []).some((c) => c.discount)

  return (
    <div className="mk-stack">
      {notice && <p className="save-notice" role="status">{notice}</p>}
      {confirmEl}
      <ErrorNote text={error} onRetry={() => retryRef.current()} />

      <section className="admin-card table-card">
        <div className="card-head">
          <h2 className="card-title">Kampanjer</h2>
          <button type="button" className="btn primary square" disabled={!templates || noTemplates} onClick={() => setForm({ campaign: null })}>
            Ny kampanj
          </button>
        </div>
        {noTemplates && (
          <p className="cell-muted">
            Skapa en mall först.{' '}
            <button type="button" className="link-btn" onClick={() => onOpen('mallar')}>Till mallarna <Icon name="arrow-right" size={16} /></button>
          </p>
        )}
        {campaigns === null && !error && <SkelRows n={4} cols={4} />}
        {campaigns !== null && campaigns.length === 0 && !noTemplates && (
          <p className="cell-muted">Inga kampanjer än.</p>
        )}
        {campaigns && campaigns.length > 0 && (
          <div className="table-scroll mk-camp-scroll" tabIndex={0}>
            <table className="data-table mk-campaigns">
              <thead>
                <tr>
                  <th>Kampanj</th>
                  <th>Status</th>
                  <th>Skickade</th>
                  <th>Klick</th>
                  <th>Bokningar</th>
                  {!support && <th>Omsättning</th>}
                  {withCodes && (
                    <th aria-label="Rabattkoder">
                      Rabattkoder
                      <InfoTooltip label="Rabattkoder">
                        Skickade koder, hur många som använts, vad de ordrarna omsatte och hur mycket rabatt som getts.
                      </InfoTooltip>
                    </th>
                  )}
                  <th />
                </tr>
              </thead>
              <tbody>
                {campaigns.map((c) => {
                  const s = c.stats ?? {}
                  const sent = s.sent ?? 0
                  const isBusy = (w: string) => busy === `${c.campaignId}:${w}`
                  const stoppable = c.status === 'scheduled' || c.status === 'sending' || c.status === 'paused_limit' || c.status === 'paused'
                  const hasMenu = c.status === 'draft' || stoppable
                  return (
                    <tr key={c.campaignId} data-status={c.status} data-campaign={c.campaignId}>
                      <td className="cell-strong">
                        {c.name}
                        <div className="cell-muted">{audienceText(c.audience)}</div>
                      </td>
                      <td className="mk-c-status">
                        <span className={`status-badge ${CAMPAIGN_STATUS_CLASS[c.status]}`}>{CAMPAIGN_STATUS_LABEL[c.status]}</span>
                        {c.status === 'scheduled' && <div className="cell-muted">{formatDateTime(c.scheduledAt)}</div>}
                        {c.status === 'sent' && <div className="cell-muted">{formatDateTime(c.sentAt ?? c.finishedAt)}</div>}
                        {c.status === 'paused' && <div className="cell-muted mk-paused">{pausedText(c.pausedReason)}</div>}
                      </td>
                      <td className="mk-c-num" data-label="Skickade">
                        <Num>{sent}</Num>
                        {(s.bounced ?? 0) + (s.failed ?? 0) > 0 && (
                          <div className="cell-muted">{(s.bounced ?? 0) + (s.failed ?? 0)} kom inte fram</div>
                        )}
                      </td>
                      <td className="mk-c-num" data-label="Klick">
                        <Num>{s.clicked ?? 0}</Num>
                        <div className="cell-muted mk-c-rate">{percent(s.clicked ?? 0, sent)}</div>
                      </td>
                      <td className="mk-c-num" data-label="Bokningar">
                        <Num>{s.bookings ?? 0}</Num>
                        {(s.guests ?? 0) > 0 && <div className="cell-muted">{s.guests} gäster</div>}
                      </td>
                      {!support && (
                        <td className="mk-c-num" data-label="Omsättning">
                          <Num>{kronorFromOre(s.revenueOre ?? 0)}</Num>
                          {(s.unsubscribed ?? 0) > 0 && <div className="cell-muted">{s.unsubscribed} avregistrerade</div>}
                        </td>
                      )}
                      {withCodes && (
                        <td className={c.discount ? 'mk-c-codes' : 'mk-c-codes mk-c-none'} data-label="Rabattkoder">
                          {c.discount ? (
                            <>
                              <span><Num>{s.codesRedeemed ?? 0}</Num></span>
                              <div className="cell-muted">av <Num>{s.codes ?? 0}</Num> skickade</div>
                              {!support && (s.codesRedeemed ?? 0) > 0 && (
                                <div className="cell-muted">
                                  <Num>{kronorFromOre(s.codeRevenueOre ?? 0)}</Num> omsatt, <Num>{kronorFromOre(s.codeDiscountOre ?? 0)}</Num> rabatt
                                </div>
                              )}
                            </>
                          ) : '-'}
                        </td>
                      )}
                      <td className="right mk-c-actions">
                        {c.status === 'draft' && !support && (
                          <button type="button" className="btn outline square mk-small" onClick={() => setSending(c)}>Skicka</button>
                        )}
                        {c.status === 'paused_limit' && !support && (
                          <button type="button" className="btn outline square mk-small" disabled={isBusy('resume')} onClick={() => void act(c, 'resume')}>Fortsätt</button>
                        )}
                        {hasMenu && <RowActions label="Åtgärder" menu="always">
                          {c.status === 'draft' && (
                            <>
                              <button type="button" className="link-action" onClick={() => setForm({ campaign: c })}>Redigera</button>
                              <button type="button" className="link-action" disabled={isBusy('test')} onClick={() => void act(c, 'test')}>
                                {isBusy('test') ? 'Skickar…' : 'Testa'}
                              </button>
                              <button type="button" className="link-action danger" disabled={isBusy('delete')} onClick={() => void act(c, 'delete')}>Ta bort</button>
                            </>
                          )}
                          {stoppable && (
                            <button type="button" className="link-action danger" disabled={isBusy('cancel')} onClick={() => void act(c, 'cancel')}>Stoppa utskicket</button>
                          )}
                        </RowActions>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="mk-footnote cell-muted">
        Om siffrorna
        <InfoTooltip label="Om siffrorna">
          Klick räknas per mottagare. Bokningar och omsättning räknas när en gäst bokar eller beställer efter att ha
          klickat i utskicket. Öppningar mäts inte. Rabattkoder räknas när ordern är betald.
        </InfoTooltip>
      </div>

      {form && templates && (
        <CampaignForm
          support={support}
          campaign={form.campaign}
          templates={templates}
          onClose={() => setForm(null)}
          onSaved={(c, send) => {
            setForm(null)
            if (send) setSending(c)
            else setNotice('Utkastet är sparat. Skicka ett test till dig själv innan du skickar till gästerna.')
            load()
          }}
        />
      )}
      {peak && <PeakMoment text={peak.text} sub={peak.sub} onDone={() => setPeak(null)} />}
      {sending && (
        <SendDialog
          campaign={sending}
          templates={templates ?? []}
          onClose={() => setSending(null)}
          onDone={(msg, later) => {
            setPeak({ text: later ? 'Kampanjen är schemalagd' : 'Kampanjen är på väg', sub: sending.name })
            setSending(null)
            setNotice(msg)
            load()
          }}
        />
      )}
    </div>
  )
}
