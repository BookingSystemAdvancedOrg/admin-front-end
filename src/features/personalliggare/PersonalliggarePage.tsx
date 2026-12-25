import { useLiveRefresh } from '../../shared/live'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Bar, Button, Card, Field, Input, Modal, toast } from '@booqy/brand'
import { BrandSelect as Select } from '../../shared/Select'
import { AdminTopbar } from '../../shared/AdminTopbar'
import { booqyFaultText, errorText, focusErrorField } from '../../shared/errors'
import { currentLocation, useTenant } from '../../shared/tenant'
import { NoLocation } from '../../shared/NoLocation'
import { PlanLocked } from '../../shared/PlanLocked'
import { Loading } from '../../shared/Loading'
import { useConfirm } from '../../shared/ConfirmDialog'
import { useUnsavedGuard } from '../../shared/unsaved'
import { SkelLines, SkelRows } from '../../shared/Skeleton'
import { InfoTooltip } from '../../shared/InfoTooltip'
import { listUsers, type User } from '../installningar/usersApi'
import {
  ERRORS,
  KIND_LABEL,
  checkIn,
  checkOut,
  clock,
  correct,
  exportLedger,
  getDay,
  getInspection,
  listPersons,
  methodLabel,
  newId,
  removeMyCode,
  removePersonCode,
  savePerson,
  setMyCode,
  setPersonCode,
  stockholmIso,
  today,
  type Day,
  type Inspection,
  type Kind,
  type Person,
  type Row,
} from './api'
import './personalliggare.css'
import { CodeCheckIn } from './CodeCheckIn'
import { CodeDialog } from './CodeDialog'
import { ErrorActions, ErrorNote } from '../../shared/ErrorNote'
import { DateInput, TimeInput } from '../../shared/DateInput'

type Tab = 'idag' | 'personer' | 'rattelser' | 'exportera'

/**
 * Personalliggare (planfunktionen "personalliggare"), under juridisk granskning:
 * in- och utcheckning, vilka som är på plats, visning vid kontrollbesök och,
 * för ägaren, personer, rättelser och export. Inget ändras i efterhand: varje
 * registrering och rättelse är en ny rad.
 */
export default function PersonalliggarePage() {
  const { tenant } = useTenant()
  const enabled = Boolean(tenant?.entitlements?.features?.personalliggare)

  return (
    <>
      {/* Granskningen står i bannern på sidan, inte i rubriken (som annars bryts på flera rader). */}
      <AdminTopbar title="Personalliggare" />
      <main className="admin-main">
        {enabled ? <Ledger /> : <PlanLocked />}
      </main>
    </>
  )
}

function Ledger() {
  const state = useTenant()
  const owner = state.tenant?.role === 'owner_user'
  const location = currentLocation(state)
  const [tab, setTab] = useState<Tab>('idag')
  const [persons, setPersons] = useState<Person[]>([])

  const loadPersons = useCallback(async () => {
    if (!owner) return
    try {
      setPersons(await listPersons())
    } catch (err) {
      toast(errorText(err, 'Personerna kunde inte visas.', ERRORS), { tone: 'danger' })
    }
  }, [owner])

  useEffect(() => { void loadPersons() }, [loadPersons])
  useLiveRefresh(async () => {
    if (owner) setPersons(await listPersons())
  }, { enabled: owner })

  // Restaurangen är hämtad men har ingen (eller en borttagen) plats: inget att vänta på.
  if (!location) return state.tenant ? <NoLocation /> : <Loading label="Hämtar" />
  const items = [
    { key: 'idag', label: 'Idag' },
    ...(owner ? [{ key: 'personer', label: 'Personer' }, { key: 'rattelser', label: 'Rättelser' }, { key: 'exportera', label: 'Exportera' }] : []),
  ]
  return (
    <>
      <Bar variant="banner" tone="warning">
        Under juridisk granskning. Fungerar inte appen? För liggaren på papper.
      </Bar>
      {owner ? (
        <div className="pl-section">
          <Bar variant="tab" kind="track" label="Personalliggare" items={items} value={tab} onChange={(k) => setTab(k as Tab)}
            panelId={(k) => `pl-panel-${k}`} />
        </div>
      ) : null}
      <div id={`pl-panel-${tab}`} role={owner ? 'tabpanel' : undefined}>
        {/* En annan plats börjar om: rader och påbörjade rättelser hör aldrig till två platser. */}
        {tab === 'idag' ? <Today key={location.locationId} locationId={location.locationId} zone={location.timezone} owner={owner} persons={persons} /> : null}
        {tab === 'personer' ? <Persons persons={persons} onSaved={loadPersons} /> : null}
        {tab === 'rattelser' ? <Corrections key={location.locationId} locationId={location.locationId} zone={location.timezone} persons={persons} /> : null}
        {tab === 'exportera' ? <Export locationId={location.locationId} /> : null}
      </div>
    </>
  )
}

/** Dagens datum, som går vidare med klockan (skärmen står ofta på över midnatt). */
function useToday(zone?: string | null): string {
  const [seen, setSeen] = useState(() => today(zone))
  // Byts bara på pulsen, aldrig mitt i ett tryck: raden man rättar hör till dagen som syntes.
  useLiveRefresh(async () => setSeen(today(zone)))
  return seen
}

// --- Idag -------------------------------------------------------------------------------------

function Today({ locationId, zone, owner, persons }: { locationId: string; zone?: string | null; owner: boolean; persons: Person[] }) {
  const now = useToday(zone)
  // Bara en annan dag än idag hålls kvar.
  const [picked, setPicked] = useState<string | null>(null)
  const day = picked ?? now
  const [loaded, setLoaded] = useState<{ day: string; data: Day } | null>(null)
  const asked = useRef(day)
  const data = loaded?.data ?? null
  const [busy, setBusy] = useState<string | null>(null)
  const [forPerson, setForPerson] = useState('')
  const [inspecting, setInspecting] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const navigate = useNavigate()

  const fetchDay = useCallback(async () => {
    asked.current = day
    const next = await getDay(locationId, day)
    // Ett svar för en dag som inte längre visas skriver inte över.
    if (asked.current !== day) return
    setLoaded({ day, data: next })
    setLoadError(null)
  }, [locationId, day])
  const load = useCallback(async () => {
    try {
      await fetchDay()
    } catch (err) {
      setLoadError(errorText(err, 'Liggaren kunde inte visas.', ERRORS))
    }
  }, [fetchDay])

  useEffect(() => { void load() }, [load])
  // Levande: in- och utcheckningar från en annan enhet syns av sig själva.
  useLiveRefresh(fetchDay, { enabled: busy === null })

  async function register(kind: Kind, personId?: string) {
    setBusy(`${kind}:${personId ?? 'me'}`)
    try {
      const row = await (kind === 'check_in' ? checkIn : checkOut)(locationId, personId)
      toast(`${row.name || 'Personen'} är ${kind === 'check_in' ? 'incheckad' : 'utcheckad'} ${clock(row.eventTime)}.`, { tone: 'success' })
      await load()
    } catch (err) {
      toast(errorText(err, 'Registreringen sparades inte.', ERRORS), { tone: 'danger' })
    } finally {
      setBusy(null)
    }
  }

  const me = data?.me
  const here = (personId: string) => Boolean(data?.present.some((p) => p.personId === personId))
  const others = persons.filter((p) => p.active && (p.locationIds.length === 0 || p.locationIds.includes(locationId)))
  const chosen = others.find((p) => p.personId === forPerson)

  return (
    <>
      {loadError ? <ErrorNote text={loadError} onRetry={() => void load()} /> : null}
      <Card title="Checka in eller ut">
        {me ? (
          <div className="pl-me">
            <p className="pl-me__status">
              {me.name}: {me.present ? 'du är incheckad.' : 'du är inte incheckad.'}
            </p>
            {me.present ? (
              <Button size="md" variant="secondary" wide busy={busy === 'check_out:me'} busyLabel="Checkar ut…"
                onClick={() => void register('check_out')}>Checka ut</Button>
            ) : (
              <Button size="md" wide busy={busy === 'check_in:me'} busyLabel="Checkar in…" disabled={!me.worksHere}
                onClick={() => void register('check_in')}>Checka in</Button>
            )}
            {!me.worksHere ? <p className="cell-muted">Du är inte kopplad till den här platsen.</p> : null}
            <MyCode locationId={locationId} name={me.name} hasCode={Boolean(me.hasCode)} onChanged={load} />
          </div>
        ) : data ? (
          <p className="cell-muted">
            {owner ? 'Din inloggning är inte kopplad till någon i liggaren. Lägg till dig själv under Personer.'
              : 'Din inloggning är inte kopplad till någon i liggaren. Be ägaren lägga till dig.'}
          </p>
        ) : null}
        {owner && others.length ? (
          <div className="pl-for">
            <Field label="Registrera för någon annan">
              <Select value={forPerson} onChange={(e) => setForPerson(e.target.value)}>
                <option value="">Välj person</option>
                {others.map((p) => <option key={p.personId} value={p.personId}>{p.name}</option>)}
              </Select>
            </Field>
            {chosen ? (
              here(chosen.personId) ? (
                <Button variant="secondary" busy={busy === `check_out:${chosen.personId}`} busyLabel="Checkar ut…"
                  onClick={() => void register('check_out', chosen.personId)}>Checka ut {chosen.name}</Button>
              ) : (
                <Button busy={busy === `check_in:${chosen.personId}`} busyLabel="Checkar in…"
                  onClick={() => void register('check_in', chosen.personId)}>Checka in {chosen.name}</Button>
              )
            ) : null}
          </div>
        ) : null}
      </Card>

      <Card
        title="Checka in med kod"
        actions={
          <span className="pl-card-actions">
            <InfoTooltip label="Checka in med kod">
              Alla med en personlig kod kan checka in och ut här, även när någon annan är inloggad på enheten. Ägaren skapar koden under Personer.
            </InfoTooltip>
            <Button size="sm" variant="secondary" onClick={() => navigate('/personalliggare/kiosk')}>Kioskläge</Button>
          </span>
        }
      >
        <CodeCheckIn locationId={locationId} onRegistered={() => void load()} />
      </Card>

      <Card title="På plats nu" actions={<Button variant="secondary" onClick={() => setInspecting(true)}>Visa för Skatteverket</Button>}>
        {!data ? (loadError ? null : <div role="status" aria-label="Hämtar liggaren"><SkelRows n={3} cols={2} /></div>) : data.present.length === 0 ? <p className="admin-empty">Ingen incheckad.</p> : (
          <ul className="pl-present">
            {data.present.map((p) => <li key={p.personId}><span>{p.name}</span><span className="cell-muted">sedan {clock(p.since)}</span></li>)}
          </ul>
        )}
      </Card>

      <Card title="Liggaren">
        <Field label="Dag">
          <DateInput inputClassName="bq-input" value={day} max={now}
            onChange={(e) => e.target.value && setPicked(e.target.value === today(zone) ? null : e.target.value)} />
        </Field>
        {loaded?.day === day ? <Rows rows={loaded.data.records} /> : loadError ? null : <div role="status" aria-label="Hämtar dagen"><SkelRows n={3} cols={2} /></div>}
      </Card>

      {inspecting ? <InspectionView locationId={locationId} day={day} onClose={() => setInspecting(false)} /> : null}
    </>
  )
}

function Rows({ rows, identity = false }: { rows: Row[]; identity?: boolean }) {
  if (rows.length === 0) return <p className="admin-empty">Inga registreringar.</p>
  return (
    <div className="table-scroll pl-scroll" tabIndex={0}>
      <table className="data-table pl-table">
        <thead>
          <tr>
            <th scope="col">Tid</th><th scope="col">Namn</th>{identity ? <th scope="col">Personnummer</th> : null}
            <th scope="col">In/ut</th>{identity ? <th scope="col">Metod</th> : null}<th scope="col">Anmärkning</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.seq}-${r.correctedBySeq ?? 0}`}>
              <td data-label="Tid">{clock(r.eventTime)}</td>
              <td className="pl-name">{r.name}</td>
              {identity ? <td className="pl-mono" data-label="Personnummer">{r.personalIdentity}</td> : null}
              <td data-label="In/ut">{KIND_LABEL[r.kind as Kind] ?? r.kind}</td>
              {identity ? <td className="pl-method" data-label="Metod">{methodLabel(r.method)}</td> : null}
              <td className="pl-note" data-label="Anmärkning">
                {r.original ? `Rättad (var ${KIND_LABEL[r.original.kind as Kind] ?? r.original.kind} ${clock(r.original.eventTime)}): ${r.reason}` : null}
                {r.late ? `Efterregistrerad: ${r.reason}` : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function InspectionView({ locationId, day, onClose }: { locationId: string; day: string; onClose: () => void }) {
  const [loaded, setLoaded] = useState<{ day: string; view: Inspection } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const view = loaded?.day === day ? loaded.view : null

  useEffect(() => {
    let live = true
    getInspection(locationId, day).then(
      (next) => {
        if (!live) return
        setLoaded({ day, view: next })
        setError(null)
      },
      (err) => live && setError(errorText(err, 'Liggaren kunde inte visas.', ERRORS)),
    )
    return () => {
      live = false
    }
  }, [locationId, day, attempt])

  return (
    <Modal open size="wide" title="Personalliggare" onClose={onClose} closeLabel="Stäng">
      {error ? <Bar variant="banner" tone="danger" action={<ErrorActions text={error} onRetry={() => { setError(null); setAttempt((n) => n + 1) }} />}>{error}</Bar> : !view ? (
        <div role="status" aria-label="Hämtar liggaren"><SkelLines n={6} /></div>
      ) : (
        <div className="pl-inspection">
          <dl className="pl-facts">
            <dt>Arbetsgivare</dt><dd>{view.employer.legalName} ({view.employer.orgNumber || 'organisationsnummer saknas'})</dd>
            <dt>Arbetsplats</dt><dd>{[view.premises.name, view.premises.address].filter(Boolean).join(', ')}</dd>
            <dt>Dag</dt><dd>{view.day}</dd>
            <dt>Visad</dt><dd>{new Date(view.generatedAt).toLocaleString('sv-SE', { timeZone: 'Europe/Stockholm' })}</dd>
          </dl>
          <h3 className="pl-sub">På plats nu</h3>
          {view.present.length === 0 ? <p>Ingen incheckad.</p> : (
            <ul className="pl-present">
              {view.present.map((p) => (
                <li key={p.personId}><span>{p.name}</span><span className="pl-mono">{p.personalIdentity}</span><span>sedan {clock(p.since)}</span></li>
              ))}
            </ul>
          )}
          <h3 className="pl-sub">Hela dagen</h3>
          <Rows rows={view.records} identity />
        </div>
      )}
    </Modal>
  )
}

// --- Personer (ägaren) ----------------------------------------------------------------------------

function Persons({ persons, onSaved }: { persons: Person[]; onSaved: () => Promise<void> }) {
  const [editing, setEditing] = useState<Person | null>(null)
  const blank: Person = { personId: '', name: '', personalIdentity: '', userSub: null, locationIds: [], active: true, version: 0 }
  return (
    <Card title="Personer" actions={<Button onClick={() => setEditing(blank)}>Lägg till person</Button>}>
      {persons.length === 0 ? <p className="admin-empty">Inga personer än.</p> : (
        <div className="table-scroll pl-scroll" tabIndex={0}>
          <table className="data-table pl-table">
            <thead><tr><th scope="col">Namn</th><th scope="col">Personnummer</th><th scope="col">Inloggning</th><th scope="col">Kod</th><th scope="col">Status</th></tr></thead>
            <tbody>
              {persons.map((p) => (
                <tr key={p.personId}>
                  <td className="pl-name"><button type="button" className="card-link pl-open" onClick={() => setEditing(p)}>{p.name}</button></td>
                  <td className="pl-mono" data-label="Personnummer">{p.personalIdentity}</td>
                  <td data-label="Inloggning">{p.userSub ? 'Kopplad' : 'Ingen'}</td>
                  <td data-label="Kod">{p.hasCode ? 'Finns' : 'Saknas'}</td>
                  <td data-label="Status"><span className="status-badge">{p.active ? 'Aktiv' : 'Slutat'}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing ? <PersonForm person={editing} onClose={() => setEditing(null)} onCodeChanged={onSaved} onSaved={async () => { setEditing(null); await onSaved() }} /> : null}
    </Card>
  )
}

function PersonForm({ person, onClose, onSaved, onCodeChanged }: { person: Person; onClose: () => void; onSaved: () => Promise<void>; onCodeChanged: () => Promise<void> }) {
  const { tenant } = useTenant()
  const locations = tenant?.locations ?? []
  const [draft, setDraft] = useState(person)
  const [users, setUsers] = useState<User[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => { listUsers().then(setUsers).catch(() => setUsers([])) }, [])

  // Ändrat något? Då frågar klick utanför, Escape och Stäng först. Avbryt stänger direkt.
  const [initialSnapshot] = useState(() => JSON.stringify(person))
  const [confirmEl, ask] = useConfirm()
  // Spara följer ändringarna: avstängd tills något skiljer sig från det sparade.
  const dirty = JSON.stringify(draft) !== initialSnapshot
  useUnsavedGuard(dirty)
  const requestClose = () => {
    if (saving) return
    if (!dirty) {
      onClose()
      return
    }
    void ask({ title: 'Släng ändringarna?', confirmLabel: 'Släng', cancelLabel: 'Fortsätt redigera', danger: true }).then(
      (ok) => ok && onClose(),
    )
  }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      await savePerson(draft.personId || newId(), {
        name: draft.name.trim(), personalIdentity: (draft.personalIdentity ?? '').trim(), userSub: draft.userSub,
        locationIds: draft.locationIds, active: draft.active, version: draft.version,
      })
      toast('Sparat.', { tone: 'success' })
      await onSaved()
    } catch (err) {
      setError(errorText(err, 'Personen sparades inte.', ERRORS))
    } finally {
      setSaving(false)
    }
  }

  function toggleLocation(id: string) {
    const list = draft.locationIds.includes(id) ? draft.locationIds.filter((x) => x !== id) : [...draft.locationIds, id]
    setDraft({ ...draft, locationIds: list })
  }

  return (
    <>
    <Modal open title={person.personId ? person.name : 'Ny person'} onClose={requestClose} closeLabel="Stäng">
      <form className="form-grid" onSubmit={save} aria-label="Person">
        {error ? <Bar variant="banner" tone="danger" action={<ErrorActions text={error} />}>{error}</Bar> : null}
        <Field label="Namn" required>
          <Input value={draft.name} maxLength={80} autoComplete="off" onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
        </Field>
        <Field label="Personnummer eller samordningsnummer" hint="ÅÅÅÅMMDD-XXXX" required>
          <Input value={draft.personalIdentity ?? ''} inputMode="numeric" autoComplete="off" maxLength={13}
            onChange={(e) => setDraft({ ...draft, personalIdentity: e.target.value })} />
        </Field>
        <Field label="Inloggning" hint="Med en inloggning kan personen checka in själv.">
          <Select value={draft.userSub ?? ''} onChange={(e) => setDraft({ ...draft, userSub: e.target.value || null })}>
            <option value="">Ingen inloggning</option>
            {users.map((u) => <option key={u.cognitoSub} value={u.cognitoSub}>{u.name || u.email}</option>)}
          </Select>
        </Field>
        {locations.length > 1 ? (
          <fieldset className="pl-locations">
            <legend>Arbetar på (inget val = alla platser)</legend>
            {locations.map((l) => (
              <label key={l.locationId} className="pl-check">
                <input type="checkbox" checked={draft.locationIds.includes(l.locationId)} onChange={() => toggleLocation(l.locationId)} />
                {l.name ?? l.locationId}
              </label>
            ))}
          </fieldset>
        ) : null}
        <label className="pl-check">
          <input type="checkbox" checked={draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} />
          Arbetar här nu
        </label>
        {person.personId ? <PersonCode person={person} onChanged={onCodeChanged} /> : null}
        <Bar variant="action" label="Spara person" sticky={dirty}>
          <Button variant="secondary" type="button" onClick={onClose}>Avbryt</Button>
          <Button type="submit" busy={saving} busyLabel="Sparar…" disabled={!dirty || !draft.name.trim() || !(draft.personalIdentity ?? '').trim()}>{error ? 'Spara igen' : 'Spara'}</Button>
        </Bar>
      </form>
    </Modal>
    {confirmEl}
    </>
  )
}

/** Personens kod i personformuläret: skapa, byt eller ta bort. Koden visas en enda gång. */
function PersonCode({ person, onChanged }: { person: Person; onChanged: () => Promise<void> }) {
  const [has, setHas] = useState(Boolean(person.hasCode))
  const [shown, setShown] = useState<string | null>(null)
  const [busy, setBusy] = useState<'set' | 'remove' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmEl, ask] = useConfirm()

  async function set() {
    setBusy('set')
    setError(null)
    try {
      const res = await setPersonCode(person.personId)
      setHas(true)
      setShown(res.code)
      await onChanged()
    } catch (err) {
      setError(errorText(err, 'Koden sparades inte.', ERRORS))
    } finally {
      setBusy(null)
    }
  }

  async function remove() {
    if (!(await ask({ title: `Ta bort koden för ${person.name}?`, confirmLabel: 'Ta bort', danger: true }))) return
    setBusy('remove')
    setError(null)
    try {
      await removePersonCode(person.personId)
      setHas(false)
      toast('Koden är borttagen.', { tone: 'success' })
      await onChanged()
    } catch (err) {
      setError(errorText(err, 'Koden togs inte bort.', ERRORS))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="pl-codebox" role="group" aria-label="Personlig kod">
      <span className="pl-codebox__label">
        Personlig kod{' '}
        <InfoTooltip label="Personlig kod">
          Sex siffror som personen slår in för att checka in och ut på en delad enhet. Koden visas bara när den skapas.
        </InfoTooltip>
      </span>
      <span>{has ? 'Finns' : 'Saknas'}</span>
      <Button type="button" size="sm" variant="secondary" busy={busy === 'set'} busyLabel="Skapar…" disabled={!person.active || busy !== null}
        onClick={() => void set()}>{has ? 'Byt kod' : 'Skapa kod'}</Button>
      {has ? (
        <Button type="button" size="sm" variant="ghost" busy={busy === 'remove'} busyLabel="Tar bort…" disabled={busy !== null}
          onClick={() => void remove()}>Ta bort kod</Button>
      ) : null}
      <ErrorNote text={error} />
      {shown ? <CodeDialog code={shown} name={person.name} onClose={() => setShown(null)} /> : null}
      {confirmEl}
    </div>
  )
}

/** Min egen kod, i rutan där man checkar in. Ny kod kräver nyligen inloggning (servern säger till). */
function MyCode({ locationId, name, hasCode, onChanged }: { locationId: string; name: string; hasCode: boolean; onChanged: () => Promise<void> }) {
  const [shown, setShown] = useState<string | null>(null)
  const [busy, setBusy] = useState<'set' | 'remove' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmEl, ask] = useConfirm()

  async function set() {
    setBusy('set')
    setError(null)
    try {
      setShown((await setMyCode(locationId)).code)
      await onChanged()
    } catch (err) {
      setError(errorText(err, 'Koden sparades inte.', ERRORS))
    } finally {
      setBusy(null)
    }
  }

  async function remove() {
    if (!(await ask({ title: 'Ta bort din kod?', confirmLabel: 'Ta bort', danger: true }))) return
    setBusy('remove')
    setError(null)
    try {
      await removeMyCode(locationId)
      toast('Koden är borttagen.', { tone: 'success' })
      await onChanged()
    } catch (err) {
      setError(errorText(err, 'Koden togs inte bort.', ERRORS))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="pl-codebox" role="group" aria-label="Min kod">
      <span className="pl-codebox__label">Min kod</span>
      <Button size="sm" variant="secondary" busy={busy === 'set'} busyLabel="Skapar…" disabled={busy !== null} onClick={() => void set()}>
        {hasCode ? 'Byt kod' : 'Skapa kod'}
      </Button>
      {hasCode ? <Button size="sm" variant="ghost" busy={busy === 'remove'} busyLabel="Tar bort…" disabled={busy !== null} onClick={() => void remove()}>Ta bort</Button> : null}
      <ErrorNote text={error} />
      {shown ? <CodeDialog code={shown} name={name} onClose={() => setShown(null)} /> : null}
      {confirmEl}
    </div>
  )
}

// --- Rättelser (ägaren) -----------------------------------------------------------------------------

function Corrections({ locationId, zone, persons }: { locationId: string; zone?: string | null; persons: Person[] }) {
  const now = useToday(zone)
  const [picked, setPicked] = useState<string | null>(null)
  // Ett påbörjat formulär behåller sin dag, också över midnatt.
  const [held, setHeld] = useState<string | null>(null)
  const day = picked ?? held ?? now
  const [loaded, setLoaded] = useState<{ day: string; data: Day } | null>(null)
  const asked = useRef(day)
  const data = loaded?.day === day ? loaded.data : null
  const [target, setTarget] = useState<Row | null>(null)
  const [personId, setPersonId] = useState('')
  const [kind, setKind] = useState<Kind>('check_in')
  const [time, setTime] = useState('')
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  // Ifyllt men inte sparat: Spara följer med och adminen frågar innan man lämnar.
  const dirty = Boolean(target || personId || time || reason.trim())
  useUnsavedGuard(dirty)
  if (dirty !== (held !== null)) setHeld(dirty ? day : null)

  const fetchDay = useCallback(async () => {
    asked.current = day
    const next = await getDay(locationId, day)
    if (asked.current !== day) return
    setLoaded({ day, data: next })
    setLoadError(null)
  }, [locationId, day])
  const load = useCallback(async () => {
    try {
      await fetchDay()
    } catch (err) {
      setLoadError(errorText(err, 'Liggaren kunde inte visas.', ERRORS))
    }
  }, [fetchDay])

  useEffect(() => { void load() }, [load])
  useLiveRefresh(fetchDay, { enabled: !saving })

  function pick(row: Row | null) {
    setTarget(row)
    setPersonId(row?.personId ?? '')
    setKind((row?.kind as Kind) ?? 'check_in')
    setTime(row ? clock(row.eventTime) : '')
  }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setFailed(false)
    try {
      await correct(locationId, { personId, kind, eventTime: stockholmIso(day, time), reason: reason.trim(),
        ...(target ? { correctsSeq: target.seq } : {}) })
      toast('Rättelsen är sparad. Den ursprungliga registreringen finns kvar bredvid.', { tone: 'success' })
      pick(null)
      setReason('')
      await load()
    } catch (err) {
      setFailed(true)
      toast(errorText(err, 'Rättelsen sparades inte.', ERRORS), { tone: 'danger' })
      focusErrorField(err, { reason: 'pl-fix-reason', eventTime: 'pl-fix-time' }, { reason_required: 'pl-fix-reason', invalid_event_time: 'pl-fix-time' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <Card title="Rätta eller efterregistrera">
        <p className="cell-muted">Välj en rad nedan, eller fyll i för att efterregistrera.</p>
        <form className="form-grid" onSubmit={save} aria-label="Rättelse">
          <Field label="Dag" required>
            <DateInput inputClassName="bq-input" value={day} max={now} onChange={(e) => {
              if (!e.target.value) return
              setPicked(e.target.value === today(zone) ? null : e.target.value)
              setHeld(null)
              pick(null)
            }} />
          </Field>
          <Field label="Person" required>
            <Select value={personId} onChange={(e) => setPersonId(e.target.value)}>
              <option value="">Välj person</option>
              {persons.map((p) => <option key={p.personId} value={p.personId}>{p.name}</option>)}
            </Select>
          </Field>
          <Field label="In eller ut" required>
            <Select value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
              <option value="check_in">Incheckning</option>
              <option value="check_out">Utcheckning</option>
            </Select>
          </Field>
          <Field label="Rätt tid" required>
            <TimeInput id="pl-fix-time" inputClassName="bq-input" value={time} onChange={(e) => setTime(e.target.value)} />
          </Field>
          <Field label="Orsak" hint="5-300 tecken. Sparas i liggaren." required>
            <Input id="pl-fix-reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <Bar variant="action" label="Spara rättelse" sticky={dirty}
            status={target ? `Rättar ${KIND_LABEL[target.kind as Kind] ?? target.kind} ${clock(target.eventTime)} för ${target.name}` : 'Efterregistrering'}>
            {dirty ? <Button variant="secondary" type="button" onClick={() => { pick(null); setReason(''); setFailed(false) }}>Ångra ändringar</Button> : null}
            <Button type="submit" busy={saving} busyLabel="Sparar…" disabled={!personId || !time || reason.trim().length < 5}>{failed ? 'Spara igen' : 'Spara rättelse'}</Button>
          </Bar>
        </form>
      </Card>
      <Card title="Registreringar den dagen">
        <ErrorNote text={loadError} onRetry={() => void load()} />
        {!data ? (loadError ? null : <div role="status" aria-label="Hämtar registreringarna"><SkelRows n={3} cols={2} /></div>) : data.records.length === 0 ? <p className="admin-empty">Inga registreringar.</p> : (
          <ul className="pl-present">
            {data.records.map((r) => (
              <li key={`${r.seq}-${r.correctedBySeq ?? 0}`}>
                <span>{clock(r.eventTime)} {KIND_LABEL[r.kind as Kind] ?? r.kind} {r.name}{r.original || r.late ? ' (rättad)' : ''}</span>
                {r.late ? null : <Button size="sm" variant="secondary" onClick={() => pick(r)}>Rätta</Button>}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  )
}

// --- Exportera (ägaren) -----------------------------------------------------------------------------

function Export({ locationId }: { locationId: string }) {
  const [from, setFrom] = useState(() => `${today().slice(0, 7)}-01`)
  const [to, setTo] = useState(today)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ count: number; chainOk: boolean; firstBadSeq?: number } | null>(null)
  // Kedjan bröts: Booqys fel, med Försök igen och Rapportera till Booqy.
  const [broken, setBroken] = useState<string | null>(null)

  const [format, setFormat] = useState<'csv' | 'json'>('csv')

  async function run(e?: React.FormEvent, as: 'csv' | 'json' = 'csv') {
    e?.preventDefault()
    setFormat(as)
    setBusy(true)
    try {
      const file = await exportLedger(locationId, from, to, as)
      const body = as === 'json' ? JSON.stringify(file, null, 2) : (file.content ?? '')
      const url = URL.createObjectURL(new Blob([body], { type: as === 'json' ? 'application/json;charset=utf-8' : 'text/csv;charset=utf-8' }))
      const a = document.createElement('a')
      a.href = url
      a.download = file.filename
      a.click()
      URL.revokeObjectURL(url)
      setResult(file)
      setBroken(file.chainOk ? null : booqyFaultText(`Liggaren ser ändrad ut från rad ${file.firstBadSeq ?? '?'}. Lämna inte ut filen.`, 'ledger_chain_broken'))
    } catch (err) {
      toast(errorText(err, 'Exporten blev inte klar.', ERRORS), { tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card title="Exportera">
      <p className="cell-muted">Innehåller personnummer: spara filen säkert.</p>
      <form className="form-grid" onSubmit={(e) => void run(e, 'csv')} aria-label="Exportera liggaren">
        <Field label="Från" required><DateInput inputClassName="bq-input" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="Till" required><DateInput inputClassName="bq-input" value={to} max={today()} onChange={(e) => setTo(e.target.value)} /></Field>
        <Bar variant="action" label="Exportera">
          <Button type="submit" busy={busy && format === 'csv'} busyLabel="Exporterar…" disabled={!from || !to || busy}>Ladda ner CSV</Button>
          <Button type="button" variant="ghost" busy={busy && format === 'json'} busyLabel="Exporterar…" disabled={!from || !to || busy} onClick={() => void run(undefined, 'json')}>Fullständig kontrollfil (JSON)</Button>
          <InfoTooltip label="Fullständig kontrollfil">Med kontrollkedjan som visar att inget ändrats. För revision.</InfoTooltip>
        </Bar>
      </form>
      {result ? (
        result.chainOk
          ? <Bar variant="banner" tone="success">{result.count} rader. Kontrollen visar att inget i liggaren har ändrats.</Bar>
          : <Bar variant="banner" tone="danger" action={<ErrorActions text={broken} onRetry={() => void run(undefined, format)} />}>{result.count} rader. {broken}</Bar>
      ) : null}
    </Card>
  )
}
