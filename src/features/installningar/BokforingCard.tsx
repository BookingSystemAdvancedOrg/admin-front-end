import { errorText as commonError } from '../../shared/errors'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError } from '../../shared/api'
import { Icon } from '../../shared/Icon'
import {
  ACCOUNT_ROLES,
  accountError,
  exportAccounting,
  getAccounting,
  saveAccounting,
  saveFile,
} from './accountingApi'
import type { AccountRole, Accounts, AccountingSettings, ExportFormat, ExportResult } from './accountingApi'
import './bokforing.css'
import { ErrorNote } from '../../shared/ErrorNote'
import { TitleInfo } from '../../shared/TitleInfo'
import { Select } from '../../shared/Select'
import { DateInput } from '../../shared/DateInput'
import { SkelPage, SkelRows } from '../../shared/Skeleton'
import { SaveBar } from '../../shared/SaveBar'

/**
 * Bokföring: dagens försäljning som en verifikation per dag, till Fortnox,
 * Visma eller ett annat bokföringsprogram.
 *
 *  - Exportera: en månad eller egen period som SIE-fil (SIE 4) eller CSV.
 *    Varningarna (t.ex. differens mot Stripe) visas efter nedladdningen.
 *  - Konton: BAS-konton per rad i verifikationen. Ägaren eller
 *    redovisningskonsulten ändrar dem; fyra siffror, återställ till standard.
 */

const GROUPS: { title: string; roles: AccountRole[] }[] = [
  { title: 'Försäljning', roles: ['sales25', 'sales12', 'sales6'] },
  { title: 'Utgående moms', roles: ['vat25', 'vat12', 'vat6'] },
  { title: 'Betalningar', roles: ['stripe', 'bank', 'receivables', 'advances'] },
  { title: 'Avgifter och övrigt', roles: ['cardFees', 'tips', 'refundsOwed', 'unclassified', 'rounding'] },
]

/** Cateringens konton (fakturor och förskott): bara när catering ingår i planen. */
const CATERING_ROLES: AccountRole[] = ['receivables', 'advances']

/** Visas bara när presentkort ingår i planen (giftCards). */
const GIFT_CARD_GROUP = { title: 'Presentkort', roles: ['giftCardLiability', 'giftCardBreakage'] as AccountRole[] }

const LABEL: Record<AccountRole, string> = {
  sales25: '25 % (alkohol)',
  sales12: '12 % (mat på plats)',
  sales6: '6 % (avhämtning)',
  vat25: '25 %',
  vat12: '12 %',
  vat6: '6 %',
  stripe: 'Stripe-avräkning',
  bank: 'Bank',
  receivables: 'Kundfordringar (cateringfakturor)',
  advances: 'Förskott från kunder (catering)',
  cardFees: 'Kortavgifter (Stripe)',
  tips: 'Dricks',
  refundsOwed: 'Återbetalningar att göra',
  unclassified: 'Oklart (OBS-konto)',
  rounding: 'Öresavrundning',
  giftCardLiability: 'Ej inlösta presentkort',
  giftCardBreakage: 'Övriga ersättningar och intäkter',
}

const MONTHS = ['januari', 'februari', 'mars', 'april', 'maj', 'juni', 'juli', 'augusti', 'september', 'oktober',
  'november', 'december']
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')
const CUSTOM = 'egen'

function iso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** De senaste 13 månaderna, nyast först: värde "yyyy-mm". */
function monthOptions(today = new Date()): { value: string; label: string }[] {
  return Array.from({ length: 13 }, (_, i) => {
    const d = new Date(today.getFullYear(), today.getMonth() - i, 1)
    return { value: iso(d).slice(0, 7), label: `${MONTHS[d.getMonth()]} ${d.getFullYear()}` }
  })
}

function monthRange(value: string): [string, string] {
  const [y, m] = value.split('-').map(Number)
  return [iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))]
}

function kr(ore: number): string {
  return (ore / 100).toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

const ERRORS: Record<string, string> = {
  stripe_refused: 'Stripe ville inte visa avgifter och utbetalningar. Kontakta Booqy så hjälper vi er.',
  stripe_unavailable: 'Stripe svarar inte just nu. Det är inte ert fel. Försök igen om en stund.',
  changed_retry: 'Någon annan sparade samtidigt. Nu visas det senaste. Spara igen om det behövs.',
}

const FIELDS: Record<string, string> = {
  accounts: 'kontonumren (fyra siffror, 1000-8999)', series: 'verifikationsserien (en bokstav A-Z)',
  fiscalYearStartMonth: 'räkenskapsårets första månad', costCenter: 'kostnadsstället (1-10 versaler eller siffror)',
  from: 'perioden', to: 'perioden', format: 'formatet',
}

function message(err: unknown, fallback: string): string {
  if (err instanceof ApiError && err.status === 400 && /^(from must not be after|the period is at most)/.test(err.message)) {
    return 'Perioden går inte ihop. Välj ett slutdatum efter startdatumet, högst ett år senare.'
  }
  return commonError(err, fallback, ERRORS, FIELDS)
}

/** "25 %" bryts aldrig så att procenttecknet hamnar ensamt på nästa rad. */
function keepPercent(text: string | undefined): string | undefined {
  return text?.replace(/ %/g, '\u00a0%')
}

export function BokforingCard({
  locationId,
  giftCards = false,
  catering = false,
}: {
  locationId: string | null
  giftCards?: boolean
  catering?: boolean
}) {
  const base = catering ? GROUPS : GROUPS.map((g) => ({ ...g, roles: g.roles.filter((r) => !CATERING_ROLES.includes(r)) }))
  const groups = giftCards ? [...base, GIFT_CARD_GROUP] : base
  // Bara kontona som visas kontrolleras; en dold grupp får inte stoppa Spara.
  const shown = groups.flatMap((g) => g.roles)
  const months = monthOptions()
  const [period, setPeriod] = useState(months[1].value)
  const [from, setFrom] = useState(monthRange(months[1].value)[0])
  const [to, setTo] = useState(monthRange(months[1].value)[1])
  const [format, setFormat] = useState<ExportFormat>('sie')
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const [result, setResult] = useState<ExportResult | null>(null)

  const [settings, setSettings] = useState<AccountingSettings | null>(null)
  const [accounts, setAccounts] = useState<Accounts | null>(null)
  const [series, setSeries] = useState('B')
  const [yearStart, setYearStart] = useState(1)
  const [costCenter, setCostCenter] = useState('')
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [touched, setTouched] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!locationId) return
    let cancelled = false
    getAccounting(locationId)
      .then((s) => {
        if (cancelled) return
        setSettings(s)
        setAccounts(s.accounts)
        setSeries(s.series)
        setYearStart(s.fiscalYearStartMonth)
        setCostCenter(s.costCenter)
      })
      .catch((err: unknown) => !cancelled && setLoadError(commonError(err, 'Kontona kunde inte visas.')))
    return () => {
      cancelled = true
    }
  }, [locationId])

  const errors = accounts
    ? Object.fromEntries(shown.map((r) => [r, accountError(accounts[r] ?? '')]))
    : {}
  const costCenterError = /^[A-Z0-9]{1,10}$/.test(costCenter) ? null : 'Använd högst tio stora bokstäver eller siffror, till exempel SODER.'
  const invalid = Object.values(errors).some(Boolean) || Boolean(settings && costCenterError)
  const dirty = Boolean(
    settings && accounts &&
      (ACCOUNT_ROLES.some((r) => accounts[r] !== settings.accounts[r]) ||
        series !== settings.series || yearStart !== settings.fiscalYearStartMonth || costCenter !== settings.costCenter),
  )
  const isDefault = Boolean(settings && accounts && ACCOUNT_ROLES.every((r) => accounts[r] === settings.defaults[r]))
  const rangeError = period === CUSTOM && (!from || !to || from > to) ? 'Välj ett från-datum före till-datumet.' : null

  function choosePeriod(value: string) {
    setPeriod(value)
    setResult(null)
    if (value !== CUSTOM) {
      const [f, t] = monthRange(value)
      setFrom(f)
      setTo(t)
    }
  }

  async function download(e: FormEvent) {
    e.preventDefault()
    if (!locationId || rangeError) return
    setExporting(true)
    setExportError(null)
    setResult(null)
    try {
      const res = await exportAccounting(locationId, from, to, format)
      saveFile(res)
      setResult(res)
    } catch (err) {
      setExportError(message(err, 'Filen skapades inte.'))
    } finally {
      setExporting(false)
    }
  }

  async function save(e: FormEvent) {
    e.preventDefault()
    setTouched(true)
    if (!locationId || !settings || !accounts) return
    if (invalid) {
      setFailed(true)
      return
    }
    setSaving(true)
    setSaveError(null)
    setNotice(null)
    setFailed(false)
    try {
      const next = await saveAccounting(locationId, {
        accounts, series, fiscalYearStartMonth: yearStart, costCenter, version: settings.version,
      })
      setSettings(next)
      setAccounts(next.accounts)
      setCostCenter(next.costCenter)
      setNotice('Sparat.')
    } catch (err) {
      setSaveError(message(err, 'Bokföringsinställningarna sparades inte.'))
      setFailed(true)
    } finally {
      setSaving(false)
    }
  }

  function setAccount(role: AccountRole, value: string) {
    setAccounts((prev) => (prev ? { ...prev, [role]: value.replace(/\D/g, '').slice(0, 4) } : prev))
    edited()
  }

  function edited() {
    setNotice(null)
    setFailed(false)
  }

  function discard() {
    if (!settings) return
    setAccounts(settings.accounts)
    setSeries(settings.series)
    setYearStart(settings.fiscalYearStartMonth)
    setCostCenter(settings.costCenter)
    setTouched(false)
    setSaveError(null)
    setFailed(false)
  }

  if (!locationId) {
    return (
      <section id="bokforing" className="admin-card table-card bokforing-card">
        <h2 className="card-title">Bokföring</h2>
        <p className="cell-muted">Välj en plats först.</p>
      </section>
    )
  }

  return (
    <>
      <section id="bokforing" className="admin-card table-card bokforing-card">
        <TitleInfo
          title="Exportera till bokföringen"
          info="En verifikation per dag med försäljning per momssats, betalningar, återbetalningar, Stripes avgifter och utbetalningar till banken. Läs in SIE-filen i Fortnox, Visma eller ett annat bokföringsprogram."
        />
        <div style={{ height: 16 }} />
        <form onSubmit={download} className="notifications-form">
          <div className="form-grid">
            <div className="form-field">
              <label htmlFor="bokforing-period">Period</label>
              <Select id="bokforing-period" value={period} onChange={(e) => choosePeriod(e.target.value)}>
                {months.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
                <option value={CUSTOM}>Egen period</option>
              </Select>
            </div>
            <div className="form-field">
              <label htmlFor="bokforing-format">Filformat</label>
              <Select id="bokforing-format" value={format} onChange={(e) => setFormat(e.target.value as ExportFormat)}>
                <option value="sie">SIE-fil (Fortnox, Visma m.fl.)</option>
                <option value="csv">CSV (Excel)</option>
              </Select>
            </div>
            {period === CUSTOM && (
              <>
                <div className="form-field">
                  <label htmlFor="bokforing-from">Från och med</label>
                  <DateInput id="bokforing-from" value={from} max={to || undefined}
                    onChange={(e) => setFrom(e.target.value)} />
                </div>
                <div className="form-field">
                  <label htmlFor="bokforing-to">Till och med</label>
                  <DateInput id="bokforing-to" value={to} min={from || undefined}
                    onChange={(e) => setTo(e.target.value)} />
                </div>
              </>
            )}
          </div>
          <ErrorNote text={rangeError} />
          <ErrorNote text={exportError} />
          <span className="row-actions">
            <button type="submit" className="btn primary square" disabled={exporting || Boolean(rangeError)}>
              <Icon name="download" />
              {exporting ? 'Skapar filen…' : format === 'sie' ? 'Ladda ner SIE-fil' : 'Ladda ner CSV-fil'}
            </button>
          </span>
        </form>

        {result && (
          <div className="bokforing-result" role="status">
            <p className="bokforing-result-title">
              <Icon name="check" size={16} /> {result.filename}
            </p>
            {result.summary.locations.length > 1 && (
              <p className="cell-muted">
                Restaurangerna delar Stripe-konto, så filen gäller{' '}
                {result.summary.locations.map((l) => l.name || l.locationId).join(' och ')}: en verifikation per
                restaurang och dag med kostnadsställe, och en för Stripes avgifter och utbetalningar.
              </p>
            )}
            <dl className="bokforing-facts">
              <div>
                <dt>Verifikationer</dt>
                <dd>{result.summary.verifications} ({result.summary.bookedDays} av {result.summary.days} dagar)</dd>
              </div>
              <div>
                <dt>Försäljning exkl. moms</dt>
                <dd>{kr(result.summary.sales)} kr</dd>
              </div>
              <div>
                <dt>Utgående moms</dt>
                <dd>{kr(result.summary.vat)} kr</dd>
              </div>
            </dl>
            {result.summary.warnings.length > 0 && (
              <>
                <p className="bokforing-warn-title">Att stämma av med redovisningskonsulten</p>
                <ul className="bokforing-warnings">
                  {result.summary.warnings.map((w, i) => (
                    <li key={i}>
                      {w.date && <span className="bokforing-warn-date">{w.date}</span>}
                      {w.text}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
      </section>

      <section className="admin-card table-card bokforing-card">
        <TitleInfo
          title="Konton"
          info="Standardkonton enligt BAS-kontoplanen. Stäm av dem med er redovisningskonsult och ändra det som ska bokas på andra konton."
        />
        <div style={{ height: 16 }} />
        <ErrorNote text={loadError} />
        {!accounts && !loadError && (
          <SkelPage label="Hämtar kontona">
            <SkelRows n={6} cols={2} />
          </SkelPage>
        )}
        {accounts && settings && (
          <form onSubmit={save} className="notifications-form" noValidate>
            {groups.map((group) => (
              <fieldset key={group.title} className="bokforing-group">
                <legend>{group.title}</legend>
                {group.roles.map((role) => {
                  const error = touched || (accounts[role] ?? '').length === 4 ? errors[role] : null
                  return (
                    <div key={role} className="bokforing-row">
                      <label htmlFor={`konto-${role}`}>
                        <span className="bokforing-row-label">{LABEL[role]}</span>
                        <span className="bokforing-row-hint">
                          {accounts[role] === settings.defaults[role]
                            ? keepPercent(settings.names[role])
                            : `Standard ${settings.defaults[role]}`}
                        </span>
                      </label>
                      <div className="bokforing-input">
                        <input
                          id={`konto-${role}`}
                          inputMode="numeric"
                          autoComplete="off"
                          maxLength={4}
                          value={accounts[role] ?? ''}
                          aria-invalid={Boolean(error)}
                          aria-describedby={error ? `konto-${role}-fel` : undefined}
                          onChange={(e) => setAccount(role, e.target.value)}
                          onBlur={() => accounts[role] && setTouched(true)}
                          disabled={saving}
                        />
                        {error && (
                          <span id={`konto-${role}-fel`} className="bokforing-input-error">
                            {error}
                          </span>
                        )}
                      </div>
                    </div>
                  )
                })}
              </fieldset>
            ))}

            <div className="form-grid">
              <div className="form-field">
                <label htmlFor="bokforing-serie">Verifikationsserie</label>
                <Select id="bokforing-serie" value={series} disabled={saving}
                  onChange={(e) => { setSeries(e.target.value); edited() }}>
                  {LETTERS.map((l) => (
                    <option key={l} value={l}>
                      {l}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="form-field">
                <label htmlFor="bokforing-ar">Räkenskapsåret börjar</label>
                <Select id="bokforing-ar" value={yearStart} disabled={saving}
                  onChange={(e) => { setYearStart(Number(e.target.value)); edited() }}>
                  {MONTHS.map((m, i) => (
                    <option key={m} value={i + 1}>
                      1 {m}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="form-field">
                <label htmlFor="bokforing-kst">Kostnadsställe</label>
                <input id="bokforing-kst" value={costCenter} maxLength={10} autoComplete="off" disabled={saving}
                  aria-invalid={Boolean(costCenterError)} aria-describedby="bokforing-kst-hint"
                  onChange={(e) => { setCostCenter(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '')); edited() }} />
                <p id="bokforing-kst-hint" className={costCenterError ? 'form-error' : 'cell-muted'}>
                  {costCenterError ?? 'Används när flera restauranger delar Stripe-konto: försäljningen märks med koden.'}
                </p>
              </div>
            </div>

            <ErrorNote text={saveError} />
            <span className="row-actions">
              <button
                type="button"
                className="btn outline square"
                disabled={saving || isDefault}
                onClick={() => {
                  setAccounts({ ...settings.defaults })
                  edited()
                }}
              >
                Återställ standardkonton
              </button>
            </span>
            <SaveBar branch="bokforing" dirty={dirty} busy={saving} notice={notice} failed={failed} onDiscard={discard} />
          </form>
        )}
      </section>
    </>
  )
}
