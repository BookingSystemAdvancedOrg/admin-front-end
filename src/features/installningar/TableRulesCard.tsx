import { errorText } from '../../shared/errors'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { tablesText, tableTitle, useTables } from '../../shared/tables'
import { getLocation, updateLocation } from './locationApi'
import type { TableCombination, TableRule } from './locationApi'
import {
  MAX_COMBINATION,
  MAX_PARTY,
  MIN_COMBINATION,
  rowsFor,
  rulesToSave,
  whole,
} from './bookingRules'
import type { ComboDraft, RowState } from './bookingRules'
import '../bokningar/bokningar.css'
import { SkelRows } from '../../shared/Skeleton'
import { ErrorNote } from '../../shared/ErrorNote'
import { booqyFaultText } from '../../shared/errors'
import { TitleInfo } from '../../shared/TitleInfo'
import { InfoTooltip } from '../../shared/InfoTooltip'
import { SaveBar } from '../../shared/SaveBar'
import { useDirtyForm } from '../../shared/dirtyForm'
import { ChangedNote } from '../../shared/ChangedNote'
import { useLiveForm } from '../../shared/live'

/**
 * Bord vid onlinebokning för den valda platsen (backend shared/booking_rules.py).
 *
 * Gästerna väljer själva bord på planritningen, men bara bord som passar
 * sällskapet: varje bord har ett spann (antal personer) och kan stängas för
 * onlinebokning. Utan egen regel erbjuds ett bord sällskap från halva
 * platserna (avrundat uppåt) till alla - en ensam gäst kan inte ta
 * tiobordet. Kombinationer är bord gästerna får boka tillsammans, med eget
 * spann. Personalen kan alltid boka och kombinera alla bord.
 *
 * Borden kommer från den gällande publicerade planritningen. Bara regler
 * som skiljer sig från standard sparas, så ändras ett bords platser i
 * ritningen följer standardspannet med.
 */

async function fetchRules(locationId: string) {
  const loc = await getLocation(locationId)
  return { rules: loc.tableRules ?? {}, combos: loc.tableCombinations ?? [] }
}

type Stored = Awaited<ReturnType<typeof fetchRules>>

export function TableRulesCard({
  locationId,
  isOwner,
}: {
  locationId: string | null
  isOwner: boolean
}) {
  const { tables, labels, error: tablesError } = useTables(locationId)
  const [saved, setSaved] = useState<{
    rules: Record<string, TableRule>
    combos: TableCombination[]
  } | null>(null)
  const [rows, setRows] = useState<Record<string, RowState>>({})
  const [combos, setCombos] = useState<TableCombination[]>([])
  const [draft, setDraft] = useState<ComboDraft>({ tableIds: [], min: '', max: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!locationId) return
    let cancelled = false
    fetchRules(locationId)
      .then((next) => {
        if (cancelled) return
        setSaved(next)
        setCombos(next.combos)
      })
      .catch((err: unknown) => !cancelled && setError(errorText(err, 'Bordsreglerna kunde inte visas.')))
    return () => {
      cancelled = true
    }
  }, [locationId])

  // Raderna byggs när både bord och sparade regler finns (och om efter sparning).
  const savedKey = saved ? JSON.stringify(saved.rules) : null
  const tablesKey = tables ? JSON.stringify(tables) : null
  const [rowsBuiltFor, setRowsBuiltFor] = useState<string | null>(null)
  const rowsKey = savedKey !== null && tablesKey !== null ? `${tablesKey}|${savedKey}` : null
  if (rowsKey !== null && rowsKey !== rowsBuiltFor && tables && saved) {
    setRowsBuiltFor(rowsKey)
    setRows(rowsFor(tables, saved.rules))
  }

  const name = (id: string) => labels?.get(id) ?? '?'
  const seatsOf = (ids: string[]) =>
    ids.reduce((sum, id) => sum + (tables?.find((t) => t.tableId === id)?.seats ?? 0), 0)
  const ready = Boolean(tables && saved)
  const disabled = !isOwner || busy || !ready

  const computed = tables ? rulesToSave(tables, rows) : { rules: {}, error: null }
  // Raderna och kombinationerna mot det sparade (utkastet "Ny kombination" räknas inte).
  const dirty = useDirtyForm(
    { rows, combos },
    tables && saved ? { rows: rowsFor(tables, saved.rules), combos: saved.combos } : null,
  )

  // Levande: det som sparas på en annan plats syns av sig själv så länge inget är ändrat här.
  const live = useLiveForm<Stored, { rows: Record<string, RowState>; combos: TableCombination[] }>({
    enabled: Boolean(locationId) && ready && !busy,
    fetch: () => fetchRules(locationId as string),
    saved,
    form: { rows, combos },
    toForm: (s) => ({ rows: rowsFor(tables ?? [], s.rules), combos: s.combos }),
    adopt: (s) => {
      setSaved(s)
      setRows(rowsFor(tables ?? [], s.rules))
      setCombos(s.combos)
    },
  })

  function setRow(id: string, patch: Partial<RowState>) {
    setRows((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }))
    setNotice(null)
    setFailed(false)
  }

  function discard() {
    if (!tables || !saved) return
    setRows(rowsFor(tables, saved.rules))
    setCombos(saved.combos)
    setDraft({ tableIds: [], min: '', max: '' })
    setError(null)
    setFailed(false)
  }

  function toggleDraftTable(id: string) {
    setDraft((d) => ({
      ...d,
      tableIds: d.tableIds.includes(id) ? d.tableIds.filter((t) => t !== id) : [...d.tableIds, id],
    }))
    setError(null)
  }

  function addCombination() {
    const ids = [...draft.tableIds].sort()
    const min = whole(draft.min)
    const max = whole(draft.max)
    const seats = seatsOf(ids)
    if (ids.length < MIN_COMBINATION || ids.length > MAX_COMBINATION) {
      return setError(`En kombination ska ha ${MIN_COMBINATION} till ${MAX_COMBINATION} bord. Välj fler eller färre bord.`)
    }
    if (min === null || max === null || min < 1 || max > MAX_PARTY || min > max) {
      return setError('Skriv antal personer för kombinationen, till exempel från 4 till 8.')
    }
    if (max > seats) return setError(`Kombinationen har bara ${seats} platser. Skriv högst ${seats} personer.`)
    if (combos.some((c) => c.tableIds.join() === ids.join())) {
      return setError('Den kombinationen finns redan.')
    }
    setCombos((prev) =>
      [...prev, { tableIds: ids, minParty: min, maxParty: max }].sort((a, b) =>
        a.tableIds.join().localeCompare(b.tableIds.join()),
      ),
    )
    setDraft({ tableIds: [], min: '', max: '' })
    setError(null)
    setNotice(null)
  }

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!locationId || !tables) return
    setError(null)
    setNotice(null)
    setFailed(false)
    if (computed.error) {
      setError(computed.error)
      setFailed(true)
      return
    }
    setBusy(true)
    try {
      const updated = await updateLocation(locationId, {
        tableRules: Object.keys(computed.rules).length ? computed.rules : null,
        tableCombinations: combos.length ? combos : null,
      })
      setSaved({ rules: updated.tableRules ?? {}, combos: updated.tableCombinations ?? [] })
      setCombos(updated.tableCombinations ?? [])
      live.forget()
      setNotice('Sparat. Gäller bokningssidan direkt.')
    } catch (err) {
      setError(errorText(err, 'Bordsreglerna sparades inte.', { owner_only: 'Bara restaurangens ägare kan ändra bordsreglerna. Be ägaren göra det.', forbidden: 'Bara restaurangens ägare kan ändra bordsreglerna. Be ägaren göra det.' }))
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section id="bord-online" className="admin-card table-card">
      <TitleInfo
        title="Bord vid onlinebokning"
        info="Gästerna väljer bord på planritningen, men bara bord som passar sällskapet. Personalen kan alltid boka och kombinera alla bord."
      />
      {dirty && live.there !== null && <ChangedNote onUse={live.takeThere} />}
      <div style={{ height: 16 }} />
      {!locationId ? (
        <p className="cell-muted">Välj en plats först.</p>
      ) : tablesError ? (
        <ErrorNote text={booqyFaultText('Planritningen kunde inte visas.')} />
      ) : !tables || !saved ? (
        <SkelRows n={3} cols={3} />
      ) : tables.length === 0 ? (
        <p className="cell-muted">Publicera en layout först.</p>
      ) : (
        <form onSubmit={save} className="notifications-form">
          <div className="table-scroll" tabIndex={0}>
            <table className="data-table rules-table">
              <thead>
                <tr>
                  <th>Bord</th>
                  <th>Platser</th>
                  <th>Online</th>
                  <th>Från (pers)</th>
                  <th>Till (pers)</th>
                </tr>
              </thead>
              <tbody>
                {tables.map((t) => {
                  const row = rows[t.tableId] ?? { online: true, min: '', max: '' }
                  return (
                    <tr key={t.tableId}>
                      <td className="cell-strong">{tableTitle(t.label)}</td>
                      <td>{t.seats}</td>
                      <td>
                        <label className="rules-online">
                          <input
                            type="checkbox"
                            aria-label={`${tableTitle(t.label)} bokas online`}
                            checked={row.online}
                            disabled={disabled}
                            onChange={(e) => setRow(t.tableId, { online: e.target.checked })}
                          />
                        </label>
                      </td>
                      <td>
                        <input
                          className="rules-number"
                          inputMode="numeric"
                          aria-label={`${tableTitle(t.label)} från antal personer`}
                          value={row.min}
                          disabled={disabled || !row.online}
                          onChange={(e) => setRow(t.tableId, { min: e.target.value })}
                        />
                      </td>
                      <td>
                        <input
                          className="rules-number"
                          inputMode="numeric"
                          aria-label={`${tableTitle(t.label)} till antal personer`}
                          value={row.max}
                          disabled={disabled || !row.online}
                          onChange={(e) => setRow(t.tableId, { max: e.target.value })}
                        />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          <div className="title-info">
            <p className="form-section-label">Kombinationer</p>
            <InfoTooltip label="Kombinationer">
              Bord som gästerna får boka tillsammans, t.ex. två fyrabord för 5-8 personer. Utan
              kombinationer bokar gästerna ett bord per bokning.
            </InfoTooltip>
          </div>
          {combos.length > 0 && (
            <ul className="combo-list">
              {combos.map((c) => {
                const missing = c.tableIds.some((id) => !labels?.has(id))
                return (
                  <li key={c.tableIds.join()}>
                    <span>
                      <span className="cell-strong">{tablesText(c.tableIds.map(name), (p) => p.join(' + '))}</span>
                      <span className="cell-muted">
                        {' '}
                        · {seatsOf(c.tableIds)} pl · {c.minParty}-{c.maxParty} pers
                      </span>
                      {missing && (
                        <span className="form-error">
                          {' '}
                          - ett bord finns inte i planritningen, kombinationen erbjuds inte
                        </span>
                      )}
                    </span>
                    <button
                      type="button"
                      className="link-btn"
                      disabled={disabled}
                      onClick={() => {
                        setCombos((prev) => prev.filter((p) => p !== c))
                        setNotice(null)
                        setFailed(false)
                      }}
                    >
                      Ta bort
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
          <fieldset className="combo-add" disabled={disabled}>
            <legend className="form-section-label">Ny kombination</legend>
            <div className="table-chips">
              {tables.map((t) => (
                <label
                  key={t.tableId}
                  className={`table-chip${draft.tableIds.includes(t.tableId) ? ' selected' : ''}`}
                >
                  <input
                    type="checkbox"
                    checked={draft.tableIds.includes(t.tableId)}
                    onChange={() => toggleDraftTable(t.tableId)}
                  />
                  {tableTitle(t.label)}
                  <span className="cell-muted"> · {t.seats} pl</span>
                </label>
              ))}
            </div>
            <div className="form-grid">
              <div className="form-field">
                <label htmlFor="combo-min">Från (pers)</label>
                <input
                  id="combo-min"
                  inputMode="numeric"
                  value={draft.min}
                  onChange={(e) => setDraft((d) => ({ ...d, min: e.target.value }))}
                />
              </div>
              <div className="form-field">
                <label htmlFor="combo-max">Till (pers)</label>
                <input
                  id="combo-max"
                  inputMode="numeric"
                  value={draft.max}
                  onChange={(e) => setDraft((d) => ({ ...d, max: e.target.value }))}
                />
              </div>
            </div>
            <button type="button" className="btn outline square" onClick={addCombination}>
              Lägg till kombination
            </button>
          </fieldset>

          {error && (
            <ErrorNote text={error} />
          )}
          {isOwner && (
            <SaveBar branch="bord"
              dirty={dirty}
              busy={busy}
              label="Spara bordsregler"
              notice={notice}
              failed={failed}
              disabled={disabled}
              onDiscard={discard}
            />
          )}
          {!isOwner && <p className="cell-muted">Bara ägaren kan ändra.</p>}
        </form>
      )}
    </section>
  )
}
