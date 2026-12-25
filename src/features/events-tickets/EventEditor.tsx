import { useEffect, useRef, useState } from 'react'
import { Bar, Button, Card, Field, Input, toast } from '@booqy/brand'
import { BrandSelect as Select } from '../../shared/Select'
import { errorText } from '../../shared/errors'
import { ChangedNote } from '../../shared/ChangedNote'
import { isConflict, mergeEdits, type FieldConflict } from '../../shared/merge'
import { ERRORS, VAT_OPTIONS, createEvent, newId, updateEvent, type EventDetail, type NewEvent, type TicketType, type VatRate } from './api'
import EventImageField from './EventImageField'
import { imageAltError, imageFields, initialImage, type EventImage } from './eventImage'
import { ErrorActions } from '../../shared/ErrorNote'
import { Disclosure } from '../../shared/Disclosure'
import { useFormCheck, type FieldRule } from '../../shared/useFormCheck'
import { MAX_PLACES, MAX_PRICE_KR, priceOre } from './edit'
import { InfoTooltip } from '../../shared/InfoTooltip'
import { DateInput, TimeInput } from '../../shared/DateInput'
import { useDirtyForm } from '../../shared/dirtyForm'
import { useUnsavedGuard } from '../../shared/unsaved'

interface TypeRow { typeId: string; name: string; priceKr: string; vatRate: VatRate; perOrderMax: string; capacity: string; includes: string }


/** Bilden i formuläret (redigeraren) från fusionens bildfält. */
function formImage(v: { key: string; alt: string }): EventImage {
  return { key: v.key || null, file: null, alt: v.alt }
}

function sameImage(cur: EventImage, v: { key: string; alt: string }): boolean {
  return !cur.file && (cur.key ?? '') === v.key && cur.alt.trim() === v.alt
}

/** Det andra bildvalet i klartext för raden under bilden. */
function imageLabel(v: { key: string; alt: string }): string {
  return v.key ? `en annan bild (${v.alt})` : 'ingen bild'
}

function newType(name = ''): TypeRow {
  return { typeId: newId(), name, priceKr: '', vatRate: 12, perOrderMax: '10', capacity: '', includes: '' }
}

/** "Kopiera": allt utom datum, id:n, försäljning och bild. */
function copyType(t: TicketType): TypeRow {
  return {
    typeId: newId(), name: t.name, priceKr: String(t.priceOre / 100).replace('.', ','), vatRate: t.vatRate,
    perOrderMax: String(t.perOrderMax), capacity: t.capacity ? String(t.capacity) : '', includes: t.includes ?? '',
  }
}

const clock = (iso: string | undefined, fallback: string) =>
  iso ? new Date(iso).toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' }) : fallback

/** Det som ändrats i de hopfällda raderna, för rubriken. */
const typeChanges = (t: TypeRow) => [
  t.perOrderMax !== '10' ? `max ${t.perOrderMax} per köp` : '',
  t.capacity ? `${t.capacity} st` : '',
  t.includes.trim(),
].filter(Boolean).join(' · ')

/**
 * Start och slut i lokal tid som ISO. Ett slut som inte ligger efter starten
 * (01:00 efter 21:00) är nästa dag: ett evenemang får sluta efter midnatt.
 */
export function occurrenceWindow(date: string, start: string, end: string): { startAt: string; endAt: string } {
  const startAt = new Date(`${date}T${start}:00`)
  const endAt = new Date(`${date}T${end}:00`)
  if (endAt <= startAt) endAt.setDate(endAt.getDate() + 1)
  return { startAt: startAt.toISOString(), endAt: endAt.toISOString() }
}

/**
 * Nytt evenemang (ägaren) eller ändring av titel, text och villkor. Biljettyper
 * och tillfällen skapas här; efter publicering ändras tillfällena ett och ett.
 * Momssatsen per biljettyp väljs ur en lista som revisorn ska godkänna.
 */
/** Fälten som ändras på ett befintligt evenemang (för att lägga ihop med en ändring på annat håll). */
interface EventForm {
  title: string; description: string; perOrderMax: string; transferAllowed: boolean; resaleAllowed: boolean; refundPolicy: string
  /** Bilden som ett fält: nyckel och alt-text hör ihop (tom nyckel = ingen bild). */
  image: { key: string; alt: string }
}

function imageOf(e: { imageKey?: string; imageAlt?: string }): EventForm['image'] {
  return e.imageKey ? { key: e.imageKey, alt: (e.imageAlt ?? '').trim() } : { key: '', alt: '' }
}

function eventForm(e: EventDetail): EventForm {
  return {
    title: e.title, description: e.description ?? '', perOrderMax: String(e.settings.perOrderMax ?? 10),
    transferAllowed: e.settings.transferAllowed ?? true, resaleAllowed: e.settings.resaleAllowed ?? false, refundPolicy: e.settings.refundPolicy ?? '',
    image: imageOf(e),
  }
}

export default function EventEditor({ locationId, existing, copy, fetchLatest, onSaved, onCancel, support = false }: {
  locationId: string
  /** Booqy-support: ingen vidareförsäljning och inga återbetalningsvillkor (servern tar dem inte emot). */
  support?: boolean
  /** Evenemanget som det såg ut när ändringen började. */
  existing?: EventDetail
  /** Evenemanget som kopieras till ett nytt utkast. */
  copy?: EventDetail
  /** Det senaste sparade (efter 409 changed_retry): dina fält läggs ovanpå och sparas igen. */
  fetchLatest?: () => Promise<EventDetail>
  onSaved: (e: EventDetail) => void
  onCancel: () => void
}) {
  // Evenemanget som dina ändringar utgår från (byts mot det senaste efter en krock).
  const [base, setBase] = useState(existing)
  const [clashes, setClashes] = useState<FieldConflict[]>([])
  const clash = (field: keyof EventForm) => clashes.find((c) => c.field === field)
  const imageClash = clash('image')
  const source = existing ?? copy
  const first = copy?.occurrences[0]
  const [title, setTitle] = useState(source?.title ?? '')
  const [description, setDescription] = useState(source?.description ?? '')
  const [date, setDate] = useState('')
  const [start, setStart] = useState(() => clock(first?.startAt, '19:00'))
  const [end, setEnd] = useState(() => clock(first?.endAt, '22:00'))
  const [capacity, setCapacity] = useState(String(first?.capacity ?? 40))
  const [repeat, setRepeat] = useState<'' | 'weekly' | 'monthly'>(existing?.series?.freq ?? '')
  const [until, setUntil] = useState(existing?.series?.until ?? '')
  const [types, setTypes] = useState<TypeRow[]>(() => (copy?.ticketTypes.length ? copy.ticketTypes.map(copyType) : [newType('Biljett')]))
  const [perOrderMax, setPerOrderMax] = useState(String(source?.settings.perOrderMax ?? 10))
  const [transferAllowed, setTransferAllowed] = useState(source?.settings.transferAllowed ?? true)
  const [resaleAllowed, setResaleAllowed] = useState(source?.settings.resaleAllowed ?? false)
  const [refundPolicy, setRefundPolicy] = useState(source?.settings.refundPolicy ?? '')
  const [image, setImage] = useState(() => initialImage(existing))
  const [showErrors, setShowErrors] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [eventId] = useState(() => existing?.eventId ?? newId())
  // Spara följer ändringarna: avstängd tills något skiljer sig från det som öppnades.
  const form = {
    title, description, date, start, end, capacity, repeat, until, types, perOrderMax, transferAllowed, resaleAllowed, refundPolicy,
    image: { key: image.key, alt: image.alt, file: image.file ? [image.file.name, image.file.size] : null },
  }
  const [opened] = useState(form)
  const dirty = useDirtyForm(form, opened)
  useUnsavedGuard(dirty)

  // Kopian saknar bara datumet: börja där.
  const dateRef = useRef<HTMLDivElement>(null)
  useEffect(() => { if (copy) dateRef.current?.querySelector('input')?.focus() }, [copy])

  const rules: Record<string, FieldRule> = {
    title: { name: 'namnet', value: title },
    perOrderMax: { name: 'max biljetter per köp', value: perOrderMax, kind: 'number', min: 1, max: 20 },
  }
  // Bilden visar felet själv (showErrors); här för att det ska räknas och få fokus som de andra.
  const altProblem = imageAltError(image)
  if (altProblem) rules.imageAlt = { name: 'bildtexten', value: 'bild', fault: altProblem }
  if (repeat) rules.until = { name: 'slutdatumet', value: until, kind: 'date' }
  if (!existing) {
    rules.date = { name: 'datumet', value: date, kind: 'date' }
    rules.start = { name: 'starttiden', value: start }
    rules.end = { name: 'sluttiden', value: end }
    rules.capacity = { name: 'antalet platser', value: capacity, kind: 'number', min: 1, max: MAX_PLACES }
    for (const t of types) {
      const price = priceOre(t.priceKr)
      rules[`${t.typeId}.name`] = { name: 'biljettens namn', value: t.name }
      rules[`${t.typeId}.price`] = {
        name: 'priset', value: t.priceKr,
        fault: price === null ? 'Skriv priset i kronor, till exempel 495 eller 495,50.'
          : price > MAX_PRICE_KR * 100 && `Priset får vara högst ${MAX_PRICE_KR.toLocaleString('sv-SE')} kr.`,
      }
      rules[`${t.typeId}.max`] = { name: 'max per köp', value: t.perOrderMax, kind: 'number', min: 1, max: 20 }
      rules[`${t.typeId}.cap`] = { name: 'antalet', value: t.capacity, kind: 'number', min: 1, required: false }
    }
  }
  const check = useFormCheck(rules)
  // En hopfälld rad med fel öppnas och står sedan kvar öppen medan man rättar.
  const wrong = useRef(new Set<string>())
  const opens = (key: string, ...fields: string[]) => {
    if (fields.some((f) => check.errors[f])) wrong.current.add(key)
    return wrong.current.has(key)
  }

  function setType(i: number, patch: Partial<TypeRow>) {
    setTypes((rows) => rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  }

  // Uppladdad bild behålls vid fel i själva sparandet: ett nytt försök laddar inte upp den igen.
  function keepUploaded(key: string) { setImage((cur) => ({ ...cur, key, file: null })) }

  async function save() {
    setError(null)
    const settings = {
      perOrderMax: Number(perOrderMax), transferAllowed, resaleAllowed, ...(support ? {} : { refundPolicy: refundPolicy.trim() || undefined }),
      ...(copy?.settings.tablePick ? { tablePick: true } : {}),
    }
    setBusy(true)
    try {
      if (existing && base) {
        const pictured = await imageFields(locationId, image, keepUploaded)
        const mine: EventForm = { title, description, perOrderMax, transferAllowed, resaleAllowed, refundPolicy, image: imageOf(pictured) }
        // Ingen bild = inga fält (servern tar bort bilden), så bilden följer fusionen som de andra fälten.
        const send = (v: EventForm, on: EventDetail) => updateEvent(locationId, existing.eventId, {
          title: v.title.trim(), description: v.description, version: on.version,
          settings: { perOrderMax: Number(v.perOrderMax), transferAllowed: v.transferAllowed, resaleAllowed: v.resaleAllowed, ...(support ? {} : { refundPolicy: v.refundPolicy.trim() || undefined }) },
          ...(v.image.key ? { imageKey: v.image.key, imageAlt: v.image.alt } : {}),
          ...(on.status === 'draft' && repeat && until ? { series: { freq: repeat, until } } : {}),
        })
        setClashes([])
        try {
          onSaved(await send(mine, base))
        } catch (err) {
          if (!isConflict(err) || !fetchLatest) throw err
          // Någon annan sparade emellan: dina ändrade fält ovanpå det senaste, en gång till.
          const latest = await fetchLatest()
          const { merged, conflicts } = mergeEdits(eventForm(base), mine, eventForm(latest))
          if (conflicts.length) {
            // Fält du inte rört tar det senaste; dina står kvar och nästa sparning går mot den nya versionen.
            setTitle(merged.title)
            setDescription(merged.description)
            setPerOrderMax(merged.perOrderMax)
            setTransferAllowed(merged.transferAllowed)
            setResaleAllowed(merged.resaleAllowed)
            setRefundPolicy(merged.refundPolicy)
            setImage(formImage(merged.image))
            setBase(latest)
            setClashes(conflicts)
            setError('Någon annan ändrade samma fält nyss. Välj vilket värde som ska gälla och spara igen.')
            return
          }
          onSaved(await send(merged, latest))
        }
      } else {
        const pictured = await imageFields(locationId, image, keepUploaded)
        const body: NewEvent = {
          eventId, title: title.trim(), description, ...pictured,
          occurrences: [{ ...occurrenceWindow(date, start, end), capacity: Number(capacity) }],
          ticketTypes: types.map((t, i) => ({
            typeId: t.typeId, name: t.name.trim(), priceOre: Math.round(Number(t.priceKr.replace(',', '.')) * 100),
            vatRate: t.vatRate, perOrderMax: Number(t.perOrderMax), sortOrder: i,
            ...(t.capacity ? { capacity: Number(t.capacity) } : {}), ...(t.includes.trim() ? { includes: t.includes.trim() } : {}),
          })),
          settings,
          ...(repeat && until ? { series: { freq: repeat, until } } : {}),
        }
        onSaved(await createEvent(locationId, body))
      }
      toast('Evenemanget är sparat.', { tone: 'success' })
    } catch (err) {
      setError(errorText(err, 'Evenemanget sparades inte.', ERRORS))
    } finally {
      setBusy(false)
    }
  }

  const submit = check.form(() => { void save() })
  const changedRules = [
    perOrderMax !== '10' ? `max ${perOrderMax} per köp` : '',
    transferAllowed ? '' : 'kan inte ges bort',
    resaleAllowed && !support ? 'vidareförsäljning' : '',
    refundPolicy.trim() && !support ? 'villkor' : '',
    repeat === 'weekly' ? 'varje vecka' : repeat === 'monthly' ? 'varje månad' : '',
  ].filter(Boolean).join(' · ')

  return (
    <Card title={existing ? 'Ändra evenemanget' : 'Nytt evenemang'}>
      <form className="evenemang-form" {...submit} onSubmit={(e) => { setShowErrors(true); submit.onSubmit(e) }}>
        <Field label="Namn" required error={check.errors.title} hint={clash('title') && title !== clash('title')?.theirs
          ? <ChangedNote as="span" value={String(clash('title')?.theirs)} onUse={() => setTitle(String(clash('title')?.theirs))} />
          : undefined}>
          <Input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <EventImageField value={image} onChange={(next) => { setImage(next); if (error) setError(null) }} showErrors={showErrors}
          note={imageClash && !sameImage(image, imageClash.theirs as EventForm['image'])
            ? <ChangedNote value={imageLabel(imageClash.theirs as EventForm['image'])} onUse={() => setImage(formImage(imageClash.theirs as EventForm['image']))} />
            : undefined} />
        <Field label="Beskrivning" hint={clash('description') && description !== clash('description')?.theirs
          ? <ChangedNote as="span" value={String(clash('description')?.theirs)} onUse={() => setDescription(String(clash('description')?.theirs))} />
          : 'Visas på er webbplats. Gör ni reklam för alkohol är det ert ansvar att följa alkohollagen.'}>
          <textarea className="evenemang-text" value={description} maxLength={4000} rows={3}
            onChange={(e) => setDescription(e.target.value)} />
        </Field>
        {!existing ? (
          <>
            <div className="evenemang-row evenemang-when">
              <div ref={dateRef} className="evenemang-date">
                <Field label="Datum" required error={check.errors.date}><DateInput inputClassName="bq-input" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
              </div>
              <Field label="Börjar" required error={check.errors.start}><TimeInput inputClassName="bq-input" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
              <Field label="Slutar" required error={check.errors.end} hint="Före starten = nästa dag">
                <TimeInput inputClassName="bq-input" value={end} onChange={(e) => setEnd(e.target.value)} />
              </Field>
              <Field label="Platser" required error={check.errors.capacity}><Input type="number" min={1} max={MAX_PLACES} value={capacity} onChange={(e) => setCapacity(e.target.value)} /></Field>
            </div>
            <fieldset className="evenemang-fieldset">
              <legend>Biljettyper</legend>
              {types.map((t, i) => (
                <div className="evenemang-new-type" key={t.typeId}>
                  <div className="evenemang-row evenemang-when">
                    <Field label="Namn" required error={check.errors[`${t.typeId}.name`]}><Input value={t.name} maxLength={80} onChange={(e) => setType(i, { name: e.target.value })} /></Field>
                    <Field label="Pris (kr inkl. moms)" required error={check.errors[`${t.typeId}.price`]}>
                      <Input inputMode="decimal" value={t.priceKr} onChange={(e) => setType(i, { priceKr: e.target.value })} />
                    </Field>
                  </div>
                  <Field label="Moms" hint="Revisorn ska godkänna momssatsen.">
                    <Select value={String(t.vatRate)} onChange={(e) => setType(i, { vatRate: Number(e.target.value) as VatRate })}>
                      {VAT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </Select>
                  </Field>
                  <Disclosure title="Fler val" meta={typeChanges(t)} className="ds-acc--line evenemang-more"
                    defaultOpen={opens(t.typeId, `${t.typeId}.max`, `${t.typeId}.cap`)}>
                    <div className="evenemang-row evenemang-when">
                      <Field label="Max per köp" required error={check.errors[`${t.typeId}.max`]}><Input type="number" min={1} max={20} value={t.perOrderMax} onChange={(e) => setType(i, { perOrderMax: e.target.value })} /></Field>
                      <Field label="Antal av typen" error={check.errors[`${t.typeId}.cap`]} hint="Tomt = så många som platserna räcker till.">
                        <Input type="number" min={1} value={t.capacity} onChange={(e) => setType(i, { capacity: e.target.value })} />
                      </Field>
                    </div>
                    <Field label="Ingår"><Input value={t.includes} maxLength={300} onChange={(e) => setType(i, { includes: e.target.value })} /></Field>
                  </Disclosure>
                  {types.length > 1 ? (
                    <Button type="button" variant="ghost" size="sm" onClick={() => setTypes((rows) => rows.filter((_, j) => j !== i))}>Ta bort</Button>
                  ) : null}
                </div>
              ))}
              <Button type="button" variant="secondary" size="sm" onClick={() => setTypes((rows) => [...rows, newType()])}>Lägg till biljettyp</Button>
            </fieldset>
          </>
        ) : null}
        <Disclosure title="Regler" meta={changedRules} className="ds-acc--line evenemang-more" defaultOpen={opens('rules', 'perOrderMax', 'until')}>
          {!existing || existing.status === 'draft' ? (
            <div className="evenemang-row">
              <Field label="Upprepa">
                <Select value={repeat} onChange={(e) => setRepeat(e.target.value as '' | 'weekly' | 'monthly')}>
                  <option value="">Ingen upprepning</option>
                  <option value="weekly">Varje vecka</option>
                  <option value="monthly">Varje månad (samma veckodag)</option>
                </Select>
              </Field>
              {repeat ? (
                <Field label="Till och med" required error={check.errors.until} hint="Högst ett år framåt.">
                  <DateInput inputClassName="bq-input" value={until} onChange={(e) => setUntil(e.target.value)} />
                </Field>
              ) : null}
            </div>
          ) : null}
          <div className="evenemang-row">
            <Field label="Max biljetter per köp" required error={check.errors.perOrderMax}><Input type="number" min={1} max={20} value={perOrderMax} onChange={(e) => setPerOrderMax(e.target.value)} /></Field>
            <label className="evenemang-check">
              <input type="checkbox" checked={transferAllowed} onChange={(e) => setTransferAllowed(e.target.checked)} />
              Gästen får ge bort sin biljett (stänger 2 timmar före start)
            </label>
          </div>
          {!support && <div className="evenemang-check-block">
            <label className="evenemang-check">
              <input type="checkbox" checked={resaleAllowed} onChange={(e) => setResaleAllowed(e.target.checked)} />
              Gästen får sälja sin biljett vidare
            </label>
            <InfoTooltip label="Vidareförsäljning">
              Via er webbplats, stänger 2 timmar före start. Alltid till samma pris som gästen betalade, aldrig mer. Köparen betalar till ert Stripe-konto och säljaren får
              pengarna tillbaka automatiskt; ni behåller intäkten och bokföringen går jämnt ut. Stripes avgifter för båda
              betalningarna står ni för.
            </InfoTooltip>
          </div>}
          {!support && <Field label="Villkor för återbetalning" hint="Visas vid köpet">
            <textarea className="evenemang-text" value={refundPolicy} maxLength={1000} rows={2} onChange={(e) => setRefundPolicy(e.target.value)} />
          </Field>}
        </Disclosure>
        {error ? <Bar variant="banner" tone="danger" action={<ErrorActions text={error} onRetry={() => { void save() }} />}>{error}</Bar> : null}
        <Bar variant="action" label="Spara evenemanget" sticky={dirty} status={dirty && !busy ? 'Osparade ändringar' : undefined}>
          <Button type="button" variant="secondary" onClick={onCancel}>Avbryt</Button>
          {/* Nytt: alltid tryckbar (felen visas i fälten). Ändring: först när något skiljer sig. */}
          <Button type="submit" variant="primary" busy={busy} busyLabel="Sparar…" disabled={Boolean(existing) && !dirty}>
            {existing ? (error ? 'Spara igen' : 'Spara') : 'Spara utkast'}
          </Button>
        </Bar>
      </form>
    </Card>
  )
}
