import { useEffect, useState } from 'react'
import { useLiveRefresh } from '../../shared/live'
import { isConflict, mergeEdits } from '../../shared/merge'
import { Bar, Button, Card, Field, Input, toast } from '@booqy/brand'
import { BrandSelect as Select } from '../../shared/Select'
import { errorText, focusErrorField, focusFieldById } from '../../shared/errors'
import { useTenant } from '../../shared/tenant'
import { without } from '../../shared/support'
import {
  deleteSegment,
  describeRules,
  listSegments,
  newId,
  previewSegment,
  saveSegment,
  draftFrom,
  rulesFrom,
  type Draft,
  type Segment,
  type SegmentTemplate,
} from './api'
import './gaster.css'
import { ErrorActions } from '../../shared/ErrorNote'
import { useConfirm } from '../../shared/ConfirmDialog'
import { SkelRows } from '../../shared/Skeleton'
import { useDirtyForm } from '../../shared/dirtyForm'
import { useUnsavedGuard } from '../../shared/unsaved'

/** Målgrupper på Marknadsföring > Mottagare (ägare): sparade regler, antal och "Använd i kampanj". */
/** Målgruppens fält: utkastets namn till inputens id (fel och krockar går tillbaka hit). */
const SEG_FIELDS = {
  name: 'seg-name',
  lapsedDays: 'seg-lapsed',
  birthdayWithinDays: 'seg-birthday',
  minSpendSek: 'seg-spend',
  minVisits: 'seg-visits',
}

export default function SegmentsPanel() {
  const { tenant } = useTenant()
  const locations = tenant?.locations ?? []
  // Booqy-support sätter inga belopp i regler (servern tar bort dem och vägrar dem i en sparning).
  const support = Boolean(tenant?.support)
  const [segments, setSegments] = useState<Segment[] | null>(null)
  const [templates, setTemplates] = useState<SegmentTemplate[]>([])
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraftState] = useState<Draft | null>(null)
  /** Målgruppen som formuläret öppnades med (dina ändringar räknas mot den). */
  const [draftBase, setDraftBase] = useState<Draft | null>(null)
  /** Öppnar eller stänger formuläret: utgångsläget följer med. */
  const setDraft = (next: Draft | null) => {
    setDraftState(next)
    setDraftBase(next)
  }
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  // Spara följer ändringarna; en ny målgrupp (även från en färdig mall) går att spara som den är.
  const changed = useDirtyForm(draft, draftBase)
  const isNew = Boolean(draft && !draft.version)
  useUnsavedGuard(changed)
  const [counts, setCounts] = useState<Record<string, { total: number; reachable: number }>>({})
  const [confirmEl, ask] = useConfirm()

  async function load() {
    setError(null)
    try {
      const out = await listSegments()
      setSegments(out.segments)
      setTemplates(out.templates)
    } catch (err) {
      setError(errorText(err, 'Målgrupperna kunde inte visas.'))
    }
  }

  useEffect(() => { void load() }, [])
  // Levande: målgrupper som en kollega ändrar syns av sig själva (formuläret du skriver i rörs inte).
  useLiveRefresh(async () => {
    const out = await listSegments()
    setSegments(out.segments)
    setTemplates(out.templates)
  }, { enabled: segments !== null && !saving })

  async function count(segmentId: string) {
    try {
      const p = await previewSegment(segmentId)
      setCounts((c) => ({ ...c, [segmentId]: { total: p.total, reachable: p.reachable } }))
    } catch (err) {
      toast(errorText(err, 'Kunderna kunde inte räknas.'), { tone: 'danger' })
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!draft || !(isNew || changed)) return
    setSaving(true)
    setFailed(false)
    const send = (d: Draft) => saveSegment(d.segmentId, {
      name: d.name.trim(), rules: support ? without(rulesFrom(d), 'minSpendSek') : rulesFrom(d), ...(d.version ? { version: d.version } : {}),
    })
    try {
      let saved
      try {
        saved = await send(draft)
      } catch (err) {
        if (!isConflict(err) || !draftBase) throw err
        // Någon annan sparade målgruppen emellan: dina ändrade fält ovanpå den senaste, en gång till.
        const latest = (await listSegments()).segments.find((x) => x.segmentId === draft.segmentId)
        if (!latest) throw err
        const theirs = draftFrom(latest.segmentId, latest.name, latest.rules, latest.version)
        const { merged, conflicts } = mergeEdits(draftBase, draft, theirs, ['version', 'segmentId'])
        const next = { ...merged, version: latest.version }
        if (conflicts.length) {
          setFailed(true)
          setDraftState(next)
          setDraftBase(theirs)
          toast('Någon annan ändrade samma regel nyss. Dina värden står kvar. Spara igen för att använda dem.', { tone: 'danger' })
          const first = conflicts.map((c) => SEG_FIELDS[String(c.field) as keyof typeof SEG_FIELDS]).find(Boolean)
          // Efter omritningen: fältet med krocken.
          window.setTimeout(() => focusFieldById(first), 0)
          return
        }
        saved = await send(next)
      }
      setDraft(null)
      await load()
      void count(saved.segmentId)
      toast('Målgruppen är sparad.', { tone: 'success' })
    } catch (err) {
      setFailed(true)
      toast(errorText(err, 'Målgruppen sparades inte.', {
        invalid_rules: 'En regel ser fel ut. Kolla siffrorna, till exempel minst 7 dagar sedan senaste besöket.',
        changed_retry: 'Någon annan ändrade målgruppen samtidigt. Nu visas det senaste. Spara igen om det behövs.',
      }, { name: 'namnet' }), { tone: 'danger' })
      focusErrorField(err, { ...SEG_FIELDS, rules: SEG_FIELDS.lapsedDays }, { invalid_rules: SEG_FIELDS.lapsedDays })
    } finally {
      setSaving(false)
    }
  }

  async function remove(segment: Segment) {
    if (!(await ask({ title: `Ta bort ${segment.name}?`, confirmLabel: 'Ta bort', cancelLabel: 'Behåll', danger: true }))) return
    try {
      await deleteSegment(segment.segmentId)
      await load()
    } catch (err) {
      toast(errorText(err, 'Målgruppen togs inte bort.'), { tone: 'danger' })
    }
  }

  const locationName = (id: string) => locations.find((l) => l.locationId === id)?.name ?? ''
  const set = (patch: Partial<Draft>) => setDraftState((d) => (d ? { ...d, ...patch } : d))

  return (
    <Card title="Målgrupper" actions={
      <Button size="sm" variant="secondary" onClick={() => setDraft(draftFrom(newId(), '', {}))}>Ny målgrupp</Button>
    }>
      {confirmEl}
      {error ? <Bar variant="banner" tone="danger" action={<ErrorActions text={error} onRetry={() => void load()} />}>{error}</Bar> : null}
      {segments === null && !error ? (
        <div role="status" aria-label="Hämtar målgrupper" aria-busy="true"><SkelRows n={3} cols={2} /></div>
      ) : null}
      {segments && segments.length === 0 && !draft ? (
        <div className="gaster-seg-starters">
          {templates.map((t) => (
            <Button key={t.templateId} size="sm" variant="secondary"
              onClick={() => setDraft(draftFrom(newId(), t.name, t.rules))}>
              {t.name}
            </Button>
          ))}
        </div>
      ) : null}
      {segments && segments.length > 0 ? (
        <ul className="gaster-segments">
          {segments.map((s) => (
            <li key={s.segmentId}>
              <div>
                <strong>{s.name}</strong>
                <p className="cell-muted">{describeRules(s.rules, locationName)}</p>
                {counts[s.segmentId] ? (
                  <p className="cell-muted">
                    {counts[s.segmentId].total} kunder, {counts[s.segmentId].reachable} kan få utskick
                  </p>
                ) : null}
              </div>
              <div className="row-actions">
                <Button size="sm" variant="ghost" onClick={() => void count(s.segmentId)}>Räkna</Button>
                <Button size="sm" variant="ghost" onClick={() => setDraft(draftFrom(s.segmentId, s.name, s.rules, s.version))}>Ändra</Button>
                <Button size="sm" variant="danger" onClick={() => void remove(s)}>Ta bort</Button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {draft ? (
        <form className="form-grid" onSubmit={save} aria-label="Målgrupp">
          <Field label="Namn" required>
            <Input id={SEG_FIELDS.name} value={draft.name} maxLength={60} required onChange={(e) => set({ name: e.target.value })} />
          </Field>
          <Field label="Inte varit här på (dagar)" hint="Tomt = ingen regel">
            <Input id={SEG_FIELDS.lapsedDays} type="number" min={7} max={3650} value={draft.lapsedDays} onChange={(e) => set({ lapsedDays: e.target.value })} />
          </Field>
          <Field label="Fyller år inom (dagar)">
            <Input id={SEG_FIELDS.birthdayWithinDays} type="number" min={1} max={60} value={draft.birthdayWithinDays} onChange={(e) => set({ birthdayWithinDays: e.target.value })} />
          </Field>
          {!support && (
            <Field label="Handlat för minst (kr)">
              <Input id={SEG_FIELDS.minSpendSek} type="number" min={1} value={draft.minSpendSek} onChange={(e) => set({ minSpendSek: e.target.value })} />
            </Field>
          )}
          <Field label="Minst antal besök">
            <Input id={SEG_FIELDS.minVisits} type="number" min={1} max={1000} value={draft.minVisits} onChange={(e) => set({ minVisits: e.target.value })} />
          </Field>
          {locations.length > 1 ? (
            <Field label="Restaurang">
              <Select value={draft.locationId} onChange={(e) => set({ locationId: e.target.value })}>
                <option value="">Alla</option>
                {locations.map((l) => <option key={l.locationId} value={l.locationId}>{l.name ?? l.locationId}</option>)}
              </Select>
            </Field>
          ) : null}
          <div className="toggle-row toggle-row--field">
            <span className="toggle-row-label" id="gaster-seg-optin-label">Vill ha erbjudanden</span>
            <button type="button" role="switch" aria-checked={Boolean(draft.optedIn)} aria-labelledby="gaster-seg-optin-label"
              className="switch" onClick={() => set({ optedIn: !draft.optedIn })} />
          </div>
          <Bar variant="action" label="Spara målgrupp" sticky={changed || isNew} status={changed && !saving ? 'Osparade ändringar' : undefined}>
            <Button type="button" variant="secondary" onClick={() => { setDraft(null); setFailed(false) }}>Avbryt</Button>
            <Button type="submit" busy={saving} busyLabel="Sparar…"
              disabled={!(isNew || changed) || !draft.name.trim() || Object.keys(support ? without(rulesFrom(draft), 'minSpendSek') : rulesFrom(draft)).length === 0}>
              {failed ? 'Spara igen' : 'Spara'}
            </Button>
          </Bar>
        </form>
      ) : null}
    </Card>
  )
}
