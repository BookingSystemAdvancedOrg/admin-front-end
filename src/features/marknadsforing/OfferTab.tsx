import { useEffect, useState } from 'react'
import { StatTile } from '../../shared/motion/StatTile'
import type { FormEvent } from 'react'
import { useTenant } from '../../shared/tenant'
import { listMenuItems, menuImageUrl } from '../meny/menuApi'
import { effectiveActive } from '../meny/schedule'
import type { MenuItem } from '../meny/menuApi'
import {
  errorText, getOfferSettings, kronorFromOre, offerErrors, offerState, saveOfferSettings, withPercent,
} from './marketingApi'
import type { OfferSettings, OfferView } from './marketingApi'
import { DateInput, formatDate } from '../../shared/DateInput'
import { SkelCard, SkelPage } from '../../shared/Skeleton'
import { ErrorNote } from '../../shared/ErrorNote'
import { InfoTooltip } from '../../shared/InfoTooltip'
import { Select } from '../../shared/Select'
import { SaveBar } from '../../shared/SaveBar'
import { useDirtyForm } from '../../shared/dirtyForm'

const PERCENTS = [5, 10, 15, 20, 25, 30, 40, 50]
const VALID_DAYS = [7, 14, 30, 60, 90]
const DELAYS = [0, 5, 10, 20, 30, 45, 60, 90, 120]
const SCROLLS = [0, 25, 40, 60, 80]

function toSettings(v: OfferView): OfferSettings {
  return {
    enabled: v.enabled,
    percent: v.percent,
    minOrderOre: v.minOrderOre,
    validDays: v.validDays,
    headline: v.headline,
    text: v.text,
    buttonLabel: v.buttonLabel,
    imageMenuItemId: v.imageMenuItemId,
    imageLocationId: v.imageLocationId,
    delaySeconds: v.delaySeconds,
    scrollPercent: v.scrollPercent,
    pages: v.pages,
    frequency: v.frequency,
    showOnMobile: v.showOnMobile,
    activeFrom: v.activeFrom,
    activeTo: v.activeTo,
  }
}

/** Det sparade läget: kortets etikett och kvittot efter Spara. */
function describeOffer(s: OfferSettings) {
  switch (offerState(s)) {
    case 'off':
      return { badge: 'invited', label: 'Avstängt', notice: 'Sparat. Erbjudandet är avstängt.' }
    case 'ended': {
      const label = `Slutade ${formatDate(s.activeTo ?? '')}`
      return { badge: 'cancelled', label, notice: 'Sparat, men visas inte: slutdatumet har passerat.' }
    }
    case 'upcoming': {
      const label = `Börjar ${formatDate(s.activeFrom ?? '')}`
      return { badge: 'waiting', label, notice: `Sparat. Erbjudandet visas från ${formatDate(s.activeFrom ?? '')}.` }
    }
    default:
      return { badge: 'arrived', label: 'Visas nu', notice: 'Sparat. Erbjudandet visas nu på er webbplats.' }
  }
}

/** En stillbild av kupongen som den ser ut på webbplatsen. */
function CardPreview({ s, image, restaurant }: { s: OfferSettings; image: string | null; restaurant: string }) {
  return (
    <div className="mk-offer-preview" aria-label="Förhandsvisning av erbjudandet">
      <div className="mk-offer-ticket">
        <div className="mk-offer-stub">
          <span className="mk-offer-percent">{s.percent}<small>%</small></span>
          <span className="mk-offer-label">rabatt</span>
        </div>
        <div className="mk-offer-body">
          {image && <img className="mk-offer-dish" src={image} alt="" width={56} height={56} />}
          <p className="mk-offer-headline">{withPercent(s.headline, s.percent) || 'Rubrik'}</p>
          <p className="mk-offer-text">{withPercent(s.text, s.percent) || 'Text'}</p>
          <span className="mk-offer-input">din@epost.se</span>
          <span className="mk-offer-consent">
            <i aria-hidden="true" /> Ja, skicka mig erbjudanden och nyheter från {restaurant} via e-post.
          </span>
          <span className="mk-offer-button">{withPercent(s.buttonLabel, s.percent) || 'Knapp'}</span>
          <span className="mk-offer-terms">
            Gäller en gång{s.minOrderOre ? `, vid beställning för minst ${kronorFromOre(s.minOrderOre)}` : ''}, koden gäller i{' '}
            {s.validDays} dagar.
          </span>
        </div>
      </div>
    </div>
  )
}

/**
 * Välkomsterbjudandet: kupongen i hörnet på restaurangens webbplats där
 * gäster lämnar sin e-post och får en rabattkod. Här ställer ägaren in
 * rabatten, texten, bilden och när och hur ofta kortet visas, och ser
 * resultatet.
 */
export function OfferTab() {
  const { tenant, locationId } = useTenant()
  const [view, setView] = useState<OfferView | null>(null)
  const [draft, setDraft] = useState<OfferSettings | null>(null)
  const [dishes, setDishes] = useState<MenuItem[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [showErrors, setShowErrors] = useState(false)
  const hasOrdering = Boolean(tenant?.entitlements.features.ordering)
  // Spara följer ändringarna mot det som är sparat.
  const saved = view ? toSettings(view) : null
  const dirty = useDirtyForm(draft, saved)

  useEffect(() => {
    let cancelled = false
    getOfferSettings()
      .then((v) => {
        if (cancelled) return
        setView(v)
        setDraft(toSettings(v))
      })
      .catch((err: unknown) => !cancelled && setError(errorText(err, 'Erbjudandet kunde inte visas.')))
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!locationId) return
    let cancelled = false
    listMenuItems(locationId)
      .then((items) => !cancelled && setDishes(items.filter((d) => effectiveActive(d, new Date()) && d.imageKey).sort((a, b) => a.name.localeCompare(b.name, 'sv'))))
      .catch(() => !cancelled && setDishes([]))
    return () => {
      cancelled = true
    }
  }, [locationId])

  if (!view || !draft) {
    return error ? <ErrorNote text={error} /> : (
      <SkelPage label="Hämtar erbjudandet">
        <SkelCard aside={false} lines={6} />
      </SkelPage>
    )
  }

  const set = <K extends keyof OfferSettings>(key: K, value: OfferSettings[K]) => {
    setNotice(null)
    setDraft({ ...draft, [key]: value })
  }
  const problems = offerErrors(draft)
  const chosenDish = dishes?.find((d) => d.menuItemId === draft.imageMenuItemId)
  const image = chosenDish ? menuImageUrl(chosenDish.imageKey) : draft.imageMenuItemId === view.imageMenuItemId ? view.imageUrl : null
  const st = view.stats
  const current = describeOffer(toSettings(view))
  const passed = draft.enabled && offerState(draft) === 'ended'

  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (problems.length) {
      setShowErrors(true)
      return
    }
    setSaving(true)
    setError(null)
    try {
      const saved = await saveOfferSettings(draft)
      setView(saved)
      setDraft(toSettings(saved))
      setShowErrors(false)
      setNotice(describeOffer(toSettings(saved)).notice)
    } catch (err) {
      setError(errorText(err, 'Erbjudandet sparades inte.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mk-stack">
      <section className="stats-row" aria-label="Resultat">
        {[
          { label: 'Visningar', value: st.views.toLocaleString('sv-SE') },
          { label: 'Anmälningar', value: st.signups.toLocaleString('sv-SE') },
          { label: 'Använda koder', value: st.redeemed.toLocaleString('sv-SE') },
          { label: 'Omsättning', value: kronorFromOre(st.revenueOre) },
        ].map((t, i) => (
          <StatTile key={t.label} label={t.label} value={t.value} index={i} />
        ))}
      </section>

      {!hasOrdering && (
        <p className="form-error" role="alert">
          Onlinebeställning ingår inte i er plan, så koden kan inte användas.
        </p>
      )}

      <form className="admin-card table-card mk-offer" onSubmit={(e) => void save(e)}>
        <div className="card-head">
          <h2 className="card-title">Välkomsterbjudande</h2>
          <span className={`status-badge ${current.badge}`} data-testid="offer-state">{current.label}</span>
        </div>

        <div className="mk-editor-grid">
          <div className="mk-editor-form">
            <div className="toggle-row">
              <div>
                <p className="toggle-row-label" id="mk-o-on">Visa på webbplatsen</p>
              </div>
              <button type="button" role="switch" aria-checked={draft.enabled} aria-labelledby="mk-o-on" className="switch"
                onClick={() => set('enabled', !draft.enabled)} />
            </div>

            <p className="form-section-label">Rabatten</p>
            <div className="mk-field-row">
              <div className="form-field">
                <label htmlFor="mk-o-pct">Rabatt</label>
                <Select id="mk-o-pct" value={draft.percent} onChange={(e) => set('percent', Number(e.target.value))}>
                  {PERCENTS.map((p) => <option key={p} value={p}>{p} %</option>)}
                </Select>
              </div>
              <div className="form-field">
                <label htmlFor="mk-o-min">Minsta beställning (kr)</label>
                <input id="mk-o-min" type="number" min={0} max={5000} step={10} inputMode="numeric"
                  value={draft.minOrderOre / 100}
                  onChange={(e) => set('minOrderOre', Math.round(Number(e.target.value || 0) * 100))} />
              </div>
              <div className="form-field">
                <label htmlFor="mk-o-days">Koden gäller</label>
                <Select id="mk-o-days" value={draft.validDays} onChange={(e) => set('validDays', Number(e.target.value))}>
                  {VALID_DAYS.map((d) => <option key={d} value={d}>{d} dagar</option>)}
                </Select>
              </div>
            </div>

            <p className="form-section-label">Texten</p>
            <div className="form-field">
              <label htmlFor="mk-o-head">Rubrik</label>
              <input id="mk-o-head" value={draft.headline} maxLength={60} onChange={(e) => set('headline', e.target.value)} />
              <p className="field-hint">{'{procent}'} byts mot rabatten, så siffran stämmer även om ni ändrar den.</p>
            </div>
            <div className="form-field">
              <label htmlFor="mk-o-text">Text</label>
              <textarea id="mk-o-text" rows={3} value={draft.text} maxLength={180} onChange={(e) => set('text', e.target.value)} />
            </div>
            <div className="form-field">
              <label htmlFor="mk-o-btn">Knapptext</label>
              <input id="mk-o-btn" value={draft.buttonLabel} maxLength={30} onChange={(e) => set('buttonLabel', e.target.value)} />
            </div>
            <div className="form-field">
              <label htmlFor="mk-o-dish">Bild från menyn</label>
              <Select
                id="mk-o-dish"
                value={draft.imageMenuItemId ?? ''}
                disabled={!dishes}
                onChange={(e) =>
                  setDraft({ ...draft, imageMenuItemId: e.target.value || null, imageLocationId: e.target.value ? locationId : null })
                }
              >
                <option value="">Ingen bild</option>
                {(dishes ?? []).map((d) => <option key={d.menuItemId} value={d.menuItemId}>{d.name}</option>)}
              </Select>
            </div>

            <p className="form-section-label">När och hur ofta</p>
            <div className="mk-field-row">
              <div className="form-field">
                <label htmlFor="mk-o-delay">Visa efter</label>
                <Select id="mk-o-delay" value={draft.delaySeconds} onChange={(e) => set('delaySeconds', Number(e.target.value))}>
                  {DELAYS.map((d) => <option key={d} value={d}>{d === 0 ? 'Direkt' : `${d} sekunder`}</option>)}
                </Select>
              </div>
              <div className="form-field">
                <label htmlFor="mk-o-scroll">Eller när besökaren scrollat</label>
                <Select id="mk-o-scroll" value={draft.scrollPercent} onChange={(e) => set('scrollPercent', Number(e.target.value))}>
                  {SCROLLS.map((d) => <option key={d} value={d}>{d === 0 ? 'Används inte' : `${d} % av sidan`}</option>)}
                </Select>
              </div>
            </div>
            <fieldset className="mk-radios">
              <legend>Var</legend>
              <label className="check-row">
                <input type="radio" name="mk-o-pages" checked={draft.pages === 'all'} onChange={() => set('pages', 'all')} />
                Alla sidor (aldrig vid bokning, beställning eller betalning)
              </label>
              <label className="check-row">
                <input type="radio" name="mk-o-pages" checked={draft.pages === 'menu'} onChange={() => set('pages', 'menu')} />
                Bara startsidan och menyn
              </label>
            </fieldset>
            <fieldset className="mk-radios">
              <legend>Hur ofta</legend>
              <label className="check-row">
                <input type="radio" name="mk-o-freq" checked={draft.frequency === 'visit'} onChange={() => set('frequency', 'visit')} />
                En gång (byter gästen sida blir kortet en liten flik i kanten)
              </label>
              <label className="check-row">
                <input type="radio" name="mk-o-freq" checked={draft.frequency === 'page'} onChange={() => set('frequency', 'page')} />
                På varje sida tills gästen stänger det
              </label>
            </fieldset>
            <div className="toggle-row">
              <div>
                <p className="toggle-row-label" id="mk-o-mobile">Visa i mobilen</p>
              </div>
              <button type="button" role="switch" aria-checked={draft.showOnMobile} aria-labelledby="mk-o-mobile"
                className="switch" onClick={() => set('showOnMobile', !draft.showOnMobile)} />
            </div>
            <div className="mk-field-row">
              <div className="form-field">
                <label htmlFor="mk-o-from">Från (valfritt)</label>
                <DateInput id="mk-o-from" value={draft.activeFrom ?? ''} onChange={(e) => set('activeFrom', e.target.value || null)} />
              </div>
              <div className="form-field">
                <label htmlFor="mk-o-to">Till (valfritt)</label>
                <DateInput id="mk-o-to" value={draft.activeTo ?? ''} onChange={(e) => set('activeTo', e.target.value || null)}
                  aria-describedby={passed ? 'mk-o-to-passed' : undefined} />
                {passed && (
                  <p className="field-hint error" id="mk-o-to-passed">Datumet har passerat. Rensa fältet eller välj ett nytt.</p>
                )}
              </div>
            </div>
            <div className="field-hint mk-footnote">
              Så visas det
              <InfoTooltip label="Så visas det">
                Stänger gästen kortet, eller tar erbjudandet, visas det inte igen under besöket. Ett nytt besök (ny flik)
                visar det igen, eftersom webbplatsen inte sparar något mellan besöken och därför inte behöver någon
                cookieruta. En person kan bara få en kod, och koden gäller bara med den e-postadressen.
              </InfoTooltip>
            </div>

            {showErrors && problems.length > 0 && (
              <ul className="form-error mk-errors" role="alert">
                {problems.map((p) => <li key={p}>{p}</li>)}
              </ul>
            )}
          </div>

          <div className="mk-preview">
            <p className="form-section-label">Så ser det ut</p>
            <CardPreview s={draft} image={image} restaurant={tenant?.name ?? 'restaurangen'} />
            <div className="field-hint mk-footnote">
              Samtycke
              <InfoTooltip label="Samtycke">
                Gästen kryssar själv i att hen vill ha erbjudanden. Koden skickas med e-post och dras av när gästen betalar. Gästen
                blir mottagare av era utskick först när hen bekräftat i mejlet eller använt koden (dubbel bekräftelse).
                Till dess står hen under Mottagare som "Väntar på bekräftelse".
              </InfoTooltip>
            </div>
          </div>
        </div>
        <ErrorNote text={error} />
        <SaveBar dirty={dirty} busy={saving} notice={notice} failed={Boolean(error) || (showErrors && problems.length > 0)}
          onDiscard={() => { if (saved) setDraft(saved); setError(null); setShowErrors(false) }} />
      </form>
    </div>
  )
}
