import { sameData, useLiveRefresh } from '../../shared/live'
import { useCallback, useEffect, useState } from 'react'
import { Bar, Card, Field, Input, StatTile, toast } from '@booqy/brand'
import { errorText, focusErrorField } from '../../shared/errors'
import { currentLocation, useTenant } from '../../shared/tenant'
import {
  ERRORS,
  getConnection,
  getLocationView,
  saveReviewSettings,
  type Channel,
  type LocationView,
  type ReviewSettings,
  type Source,
} from './api'
import { SaveBar } from '../../shared/SaveBar'
import { useDirtyForm } from '../../shared/dirtyForm'
import './google.css'
import { ErrorActions } from '../../shared/ErrorNote'
import { InfoTooltip } from '../../shared/InfoTooltip'
import { NoLocation } from '../../shared/NoLocation'
import { SkelCard, SkelTiles } from '../../shared/Skeleton'

const SOURCES: { id: Source; label: string }[] = [
  { id: 'booking', label: 'Efter bordsbokning (när gästen har kommit)' },
  { id: 'order', label: 'Efter beställning (när den är klar)' },
]
const CHANNELS: { id: Channel; label: string }[] = [
  { id: 'email', label: 'E-post' },
  { id: 'sms', label: 'SMS' },
]

/** Marknadsföring > Omdömen: be gäster om ett omdöme på Google efter besöket. */
export default function OmdomenTab() {
  const location = currentLocation(useTenant())
  const locationId = location?.locationId
  const [view, setView] = useState<LocationView | null>(null)
  const [connected, setConnected] = useState(false)
  const [draft, setDraft] = useState<ReviewSettings | null>(null)
  const [saved, setSaved] = useState<ReviewSettings | null>(null)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Spara följer ändringarna (kryssen jämförs utan ordning).
  const norm = (r: ReviewSettings | null) => r && { ...r, sources: [...r.sources].sort(), channels: [...r.channels].sort() }
  const dirty = useDirtyForm(norm(draft), norm(saved))

  const load = useCallback(async () => {
    if (!locationId) return
    setError(null)
    try {
      const [c, v] = await Promise.all([getConnection(), getLocationView(locationId)])
      setConnected(c.status === 'connected')
      setView(v)
      setDraft(v.reviewSettings)
      setSaved(v.reviewSettings)
    } catch (err) {
      setError(errorText(err, 'Inställningarna för omdömen kunde inte visas.', ERRORS))
    }
  }, [locationId])

  useEffect(() => { void load() }, [load])
  // Levande: nya omdömen syns av sig själva; inställningarna du ändrar i skrivs inte över.
  useLiveRefresh(async () => {
    if (!locationId) return
    const [c, v] = await Promise.all([getConnection(), getLocationView(locationId)])
    setConnected(c.status === 'connected')
    if (draft && saved && sameData(draft, saved)) {
      setDraft(v.reviewSettings)
      setSaved(v.reviewSettings)
    }
    setView(v)
  }, { enabled: Boolean(locationId) && view !== null && !saving })

  if (!locationId) return <NoLocation />
  if (error) {
    // Stäng och Försök igen hämtar om: utan data finns inget annat att visa.
    const retry = () => void load()
    return <Bar variant="banner" tone="danger" onDismiss={retry} dismissLabel="Stäng" action={<ErrorActions text={error} onRetry={retry} />}>{error}</Bar>
  }
  if (!view || !draft) {
    return (
      <div className="skel" role="status" aria-label="Hämtar omdömen" aria-busy="true">
        <SkelTiles n={2} />
        <SkelCard rows={4} cols={1} aside={false} />
      </div>
    )
  }

  function toggle<T extends string>(list: T[], value: T): T[] {
    return list.includes(value) ? list.filter((v) => v !== value) : [...list, value]
  }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!draft || !locationId) return
    setSaving(true)
    setFailed(false)
    setNotice(null)
    try {
      const next = await saveReviewSettings(locationId, draft)
      setDraft(next)
      setSaved(next)
      setNotice('Sparat')
    } catch (err) {
      setFailed(true)
      toast(errorText(err, 'Inställningarna för omdömen sparades inte.', ERRORS), { tone: 'danger' })
      focusErrorField(err, { delayMinutes: 'omdomen-delay', minDaysBetween: 'omdomen-days' }, { invalid_delay: 'omdomen-delay', invalid_days: 'omdomen-days' })
    } finally {
      setSaving(false)
    }
  }

  const hours = Math.round(draft.delayMinutes / 60)
  return (
    <>
      {!connected || !view.link ? (
        <Bar variant="banner" tone="warning">
          Koppla er Google-profil under Inställningar, Restaurangen, Google-profil först, annars vet vi inte vart gästen ska skriva omdömet.
        </Bar>
      ) : null}
      <div className="omdomen-stats">
        <StatTile label="Skickade (30 dagar)" value={String(view.stats.sent30d)} index={0} />
        <StatTile label="Inte skickade (30 dagar)" value={String(view.stats.skipped30d)}
          index={1} />
      </div>
      <Card title="Be om omdömen på Google" actions={
        <InfoTooltip label="Be om omdömen">
          Gäster som har sagt ja till utskick från er får ett meddelande efter besöket med en länk till ert
          Google-omdöme. Alla får samma meddelande, utan frågor om betyg och utan erbjudanden, och kan avregistrera
          sig med ett klick. Inte skickade: saknat samtycke, nyligen frågad eller utebliven gäst.
        </InfoTooltip>
      }>
        <form className="form-grid" onSubmit={save} aria-label="Omdömesförfrågningar">
          <fieldset className="omdomen-checks">
            <legend>Skicka förfrågningar</legend>
            <label>
              <input type="checkbox" checked={draft.enabled}
                onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} />
              På
            </label>
          </fieldset>
          <fieldset className="omdomen-checks">
            <legend>När</legend>
            {SOURCES.map((s) => (
              <label key={s.id}>
                <input type="checkbox" checked={draft.sources.includes(s.id)}
                  onChange={() => setDraft({ ...draft, sources: toggle(draft.sources, s.id) })} />
                {s.label}
              </label>
            ))}
          </fieldset>
          <fieldset className="omdomen-checks">
            <legend>Hur</legend>
            {CHANNELS.map((c) => (
              <label key={c.id}>
                <input type="checkbox" checked={draft.channels.includes(c.id)}
                  onChange={() => setDraft({ ...draft, channels: toggle(draft.channels, c.id) })} />
                {c.label}
              </label>
            ))}
          </fieldset>
          <Field label="Fördröjning (timmar)" hint="1-72" required>
            <Input id="omdomen-delay" type="number" min={1} max={72} value={String(hours)} required
              onChange={(e) => setDraft({ ...draft, delayMinutes: Math.max(30, Number(e.target.value) * 60) })} />
          </Field>
          <Field label="Högst en gång per (dagar)" hint="30-365" required>
            <Input id="omdomen-days" type="number" min={30} max={365} value={String(draft.minDaysBetween)} required
              onChange={(e) => setDraft({ ...draft, minDaysBetween: Number(e.target.value) })} />
          </Field>
          <SaveBar dirty={dirty} busy={saving} notice={notice} failed={failed} disabled={!draft.channels.length}
            onDiscard={() => { setDraft(saved); setFailed(false) }} />
        </form>
      </Card>
    </>
  )
}
