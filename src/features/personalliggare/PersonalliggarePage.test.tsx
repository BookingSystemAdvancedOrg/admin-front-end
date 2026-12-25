import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PersonalliggarePage from './PersonalliggarePage'
import * as api from './api'
import { ApiError } from '../../shared/api'
import { chooseOption } from '../../test/select'
import { MemoryRouter } from 'react-router-dom'

let tenant: Record<string, unknown>
const BISTRO = { locationId: 'loc-1', name: 'Bistro', address: null, timezone: null }
let place: typeof BISTRO | null = BISTRO
vi.mock('../../shared/tenant', () => ({
  useTenant: () => ({ tenant, locationId: 'loc-1' }),
  currentLocation: () => place,
}))
vi.mock('../../shared/AdminTopbar', () => ({ AdminTopbar: ({ title }: { title: string }) => <h1>{title}</h1> }))
vi.mock('../installningar/usersApi', () => ({ listUsers: vi.fn().mockResolvedValue([]) }))
vi.mock('./api', async (orig) => ({
  ...(await orig<typeof import('./api')>()),
  getDay: vi.fn(), checkIn: vi.fn(), checkOut: vi.fn(), correct: vi.fn(), getInspection: vi.fn(),
  exportLedger: vi.fn(), listPersons: vi.fn(), savePerson: vi.fn(),
  setPersonCode: vi.fn(), removePersonCode: vi.fn(), setMyCode: vi.fn(), removeMyCode: vi.fn(), lookupCode: vi.fn(), registerWithCode: vi.fn(),
}))

const OWNER = { role: 'owner_user', entitlements: { maxLocations: null, features: { personalliggare: true } }, locations: [] }
const STAFF = { ...OWNER, role: 'staff_user' }
const ROW: api.Row = { seq: 1, kind: 'check_in', personId: 'p1', name: 'Sara', eventTime: '2026-11-05T07:00:00Z', recordedAt: '2026-11-05T07:00:00Z', recordedBy: { role: 'staff' } }
const day = (over: Partial<api.Day> = {}): api.Day => ({
  day: '2026-11-05', present: [], records: [], me: { personId: 'p1', name: 'Sara', present: false, worksHere: true }, ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  place = BISTRO
  vi.mocked(api.getDay).mockResolvedValue(day())
  vi.mocked(api.listPersons).mockResolvedValue([
    { personId: 'p1', name: 'Sara', personalIdentity: '19900101-0017', userSub: 's1', locationIds: [], active: true, version: 1 },
    { personId: 'p2', name: 'Hugo', personalIdentity: '19850709-1236', userSub: null, locationIds: ['loc-1'], active: true, version: 1 },
  ])
})

describe('PersonalliggarePage', () => {
  it('says the feature is not in the plan while it is off, and never calls the API', () => {
    tenant = { role: 'owner_user', entitlements: { maxLocations: null, features: {} } }
    render(<MemoryRouter><PersonalliggarePage /></MemoryRouter>)
    expect(screen.getByRole('heading', { level: 1, name: 'Personalliggare' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Ingår inte i er plan' })).toBeInTheDocument()
    expect(api.getDay).not.toHaveBeenCalled()
  })

  it('shows the no-location card instead of waiting forever', () => {
    tenant = STAFF
    place = null
    render(<MemoryRouter><PersonalliggarePage /></MemoryRouter>)
    expect(screen.getByRole('heading', { name: 'Ingen plats än' })).toBeInTheDocument()
    expect(api.getDay).not.toHaveBeenCalled()
  })

  it('a failed day load shows the error with Försök igen, which loads again', async () => {
    tenant = STAFF
    vi.mocked(api.getDay).mockRejectedValueOnce(new ApiError(500, 'internal_error', { code: 'internal_error', fromServer: true }))
    render(<MemoryRouter><PersonalliggarePage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: 'Försök igen' }))
    expect(await screen.findByRole('button', { name: 'Checka in' })).toBeInTheDocument()
    expect(screen.queryByText(/Kunde inte hämta liggaren/)).not.toBeInTheDocument()
  })

  it('lets staff check in themselves and shows the paper fallback', async () => {
    tenant = STAFF
    vi.mocked(api.checkIn).mockResolvedValue(ROW)
    render(<MemoryRouter><PersonalliggarePage /></MemoryRouter>)
    expect(screen.getByText(/För liggaren på papper/)).toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: 'Checka in' }))
    await waitFor(() => expect(api.checkIn).toHaveBeenCalledWith('loc-1', undefined))
    expect(screen.queryByRole('tab', { name: 'Personer' })).not.toBeInTheDocument()  // owner tabs hidden
    expect(api.listPersons).not.toHaveBeenCalled()
  })

  it('shows check-out when present and the corrected row beside the original', async () => {
    tenant = STAFF
    vi.mocked(api.getDay).mockResolvedValue(day({
      me: { personId: 'p1', name: 'Sara', present: true, worksHere: true },
      present: [{ personId: 'p1', name: 'Sara', since: '2026-11-05T07:00:00Z', checkInSeq: 1 }],
      records: [{ ...ROW, eventTime: '2026-11-05T06:30:00Z', reason: 'Glömde', correctedBySeq: 2, original: ROW }],
    }))
    render(<MemoryRouter><PersonalliggarePage /></MemoryRouter>)
    expect(await screen.findByRole('button', { name: 'Checka ut' })).toBeInTheDocument()
    expect(screen.getByText(/Rättad \(var In 08:00\): Glömde/)).toBeInTheDocument()
  })

  it('tells a login without a person what to do', async () => {
    tenant = STAFF
    vi.mocked(api.getDay).mockResolvedValue(day({ me: null }))
    render(<MemoryRouter><PersonalliggarePage /></MemoryRouter>)
    expect(await screen.findByText(/Be ägaren lägga till dig/)).toBeInTheDocument()
  })

  it('opens the inspection view with identity numbers', async () => {
    tenant = STAFF
    vi.mocked(api.getInspection).mockResolvedValue({
      day: '2026-11-05', employer: { legalName: 'Bistro AB', orgNumber: '556677-8899' }, premises: { name: 'Bistro', address: 'Storgatan 1' },
      present: [{ personId: 'p1', name: 'Sara', since: '2026-11-05T07:00:00Z', checkInSeq: 1, personalIdentity: '19900101-0017' }],
      records: [{ ...ROW, personalIdentity: '19900101-0017' }], generatedAt: '2026-11-05T08:00:00Z',
    })
    render(<MemoryRouter><PersonalliggarePage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: 'Visa för Skatteverket' }))
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findAllByText('19900101-0017')).toHaveLength(2)
    expect(within(dialog).getByText(/Bistro AB \(556677-8899\)/)).toBeInTheDocument()
  })

  it('lets the owner record for someone else', async () => {
    tenant = OWNER
    vi.mocked(api.checkIn).mockResolvedValue({ ...ROW, personId: 'p2', name: 'Hugo' })
    render(<MemoryRouter><PersonalliggarePage /></MemoryRouter>)
    chooseOption(await screen.findByLabelText('Registrera för någon annan'), 'p2')
    fireEvent.click(screen.getByRole('button', { name: 'Checka in Hugo' }))
    await waitFor(() => expect(api.checkIn).toHaveBeenCalledWith('loc-1', 'p2'))
  })

  it('saves a correction with a reason from the Rättelser tab', async () => {
    tenant = OWNER
    vi.mocked(api.getDay).mockResolvedValue(day({ records: [ROW] }))
    vi.mocked(api.correct).mockResolvedValue({ ...ROW, seq: 2, kind: 'correction' })
    render(<MemoryRouter><PersonalliggarePage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('tab', { name: 'Rättelser' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Rätta' }))
    fireEvent.change(screen.getByLabelText(/Rätt tid/), { target: { value: '07:45' } })
    fireEvent.change(screen.getByLabelText(/Orsak/), { target: { value: 'Kom tidigare' } })
    fireEvent.click(screen.getByRole('button', { name: 'Spara rättelse' }))
    await waitFor(() => expect(api.correct).toHaveBeenCalled())
    const [loc, body] = vi.mocked(api.correct).mock.calls[0]
    expect(loc).toBe('loc-1')
    expect(body).toMatchObject({ personId: 'p1', kind: 'check_in', correctsSeq: 1, reason: 'Kom tidigare' })
  })

  it('shows the API reason when a person is refused', async () => {
    tenant = OWNER
    vi.mocked(api.savePerson).mockRejectedValue(new ApiError(400, 'invalid_personal_identity', { fromServer: true }))
    render(<MemoryRouter><PersonalliggarePage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('tab', { name: 'Personer' }))
    fireEvent.click(screen.getByRole('button', { name: 'Lägg till person' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText(/Namn/), { target: { value: 'Ny' } })
    fireEvent.change(within(dialog).getByLabelText(/Personnummer/), { target: { value: '811228-9875' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Spara' }))
    expect(await within(dialog).findByText(api.ERRORS.invalid_personal_identity)).toBeInTheDocument()
  })

  it('reports the chain check after an export', async () => {
    tenant = OWNER
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    vi.mocked(api.exportLedger).mockResolvedValue({ filename: 'p.csv', format: 'csv', count: 4, chainOk: false, firstBadSeq: 3, content: 'x' })
    render(<MemoryRouter><PersonalliggarePage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('tab', { name: 'Exportera' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ladda ner CSV' }))
    expect(await screen.findByText(/Liggaren ser ändrad ut från rad 3\. Lämna inte ut filen\./)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Rapportera till Booqy' })).toBeInTheDocument()
  })

  it('downloads the simple CSV and the full control file (JSON) under the server file names', async () => {
    tenant = OWNER
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    const names: string[] = []
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download) })
    vi.mocked(api.exportLedger).mockImplementation(async (_l, from, to, format = 'csv') => (
      format === 'json'
        ? { filename: `Personalliggare_Anar_${from}_${to}.json`, format: 'json', count: 1, chainOk: true, records: [{ seq: 1, hash: 'h' }] }
        : { filename: `Personalliggare_Anar_${from}_${to}.csv`, format: 'csv', count: 1, chainOk: true, content: '\ufeffDatum;Tid\r\n' }))
    render(<MemoryRouter><PersonalliggarePage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('tab', { name: 'Exportera' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ladda ner CSV' }))
    await waitFor(() => expect(names).toHaveLength(1))
    fireEvent.click(screen.getByRole('button', { name: 'Fullständig kontrollfil (JSON)' }))
    await waitFor(() => expect(names).toHaveLength(2))
    expect(names[0]).toMatch(/^Personalliggare_Anar_\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.csv$/)
    expect(names[1]).toMatch(/\.json$/)
    expect(vi.mocked(api.exportLedger).mock.calls.map((c) => c[3] ?? 'csv')).toEqual(['csv', 'json'])
    click.mockRestore()
  })
})

describe('stockholmIso', () => {
  it('turns Stockholm local time into UTC across daylight saving', () => {
    expect(api.stockholmIso('2026-11-05', '08:15')).toBe('2026-11-05T07:15:00Z')
    expect(api.stockholmIso('2026-07-01', '08:15')).toBe('2026-07-01T06:15:00Z')
  })

  it('asks before a tap outside throws away a changed person; untouched closes at once', async () => {
    tenant = OWNER
    render(<MemoryRouter><PersonalliggarePage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('tab', { name: 'Personer' }))
    fireEvent.click(screen.getByRole('button', { name: 'Lägg till person' }))
    let dialog = await screen.findByRole('dialog')
    fireEvent.mouseDown(dialog)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.queryByText('Släng ändringarna?')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Lägg till person' }))
    dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText(/Namn/), { target: { value: 'Ny' } })
    fireEvent.mouseDown(dialog)
    expect(await screen.findByText('Släng ändringarna?')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Fortsätt redigera' }))
    await waitFor(() => expect(screen.queryByText('Släng ändringarna?')).not.toBeInTheDocument())
    expect(within(dialog).getByLabelText(/Namn/)).toHaveValue('Ny')
    fireEvent.keyDown(dialog, { key: 'Escape' })
    fireEvent.click(await screen.findByRole('button', { name: 'Släng' }))
    await waitFor(() => expect(screen.queryByLabelText(/Personnummer/)).not.toBeInTheDocument())
  })
})

describe('personal code', () => {
  it('shows the Checka in med kod card with the keypad and a Kioskläge button, also for staff', async () => {
    tenant = STAFF
    render(<MemoryRouter><PersonalliggarePage /></MemoryRouter>)
    expect(await screen.findByRole('heading', { name: 'Checka in med kod' })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Kod: 0 av 6 siffror' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Kioskläge' })).toBeInTheDocument()
  })

  it('lets a device user check in someone else by code (the logged in person is only the device)', async () => {
    tenant = STAFF
    vi.mocked(api.lookupCode).mockResolvedValue({ ticket: 't', name: 'Hugo Berg', present: false })
    vi.mocked(api.registerWithCode).mockResolvedValue({ name: 'Hugo Berg', kind: 'check_in', eventTime: '2026-11-05T07:02:00Z' })
    render(<MemoryRouter><PersonalliggarePage /></MemoryRouter>)
    await screen.findByRole('heading', { name: 'Checka in med kod' })
    const card = screen.getByRole('group', { name: 'Checka in med kod' })
    for (const d of '482913') fireEvent.click(within(card).getByRole('button', { name: d }))
    expect(await within(card).findByRole('heading', { name: 'Hugo Berg' })).toBeInTheDocument()
    fireEvent.click(within(card).getByRole('button', { name: 'Checka in' }))
    expect(await within(card).findByText('Hugo Berg incheckad 08:02')).toBeInTheDocument()
    expect(api.registerWithCode).toHaveBeenCalledWith('loc-1', expect.objectContaining({ ticket: 't', kind: 'check_in' }))
    expect(api.checkIn).not.toHaveBeenCalled()
  })

  it('the owner creates a code in the person form: shown once with Kopiera, then gone', async () => {
    tenant = OWNER
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    vi.mocked(api.setPersonCode).mockResolvedValue({ code: '482913', setAt: '2026-11-05T07:00:00Z' })
    render(<MemoryRouter><PersonalliggarePage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('tab', { name: 'Personer' }))
    expect(screen.getAllByText('Saknas')).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'Hugo' }))
    const form = await screen.findByRole('dialog')
    expect(within(form).getByText('Saknas')).toBeInTheDocument()
    fireEvent.click(within(form).getByRole('button', { name: 'Skapa kod' }))
    await waitFor(() => expect(api.setPersonCode).toHaveBeenCalledWith('p2'))
    const dialogs = await screen.findAllByRole('dialog')
    const codeDialog = dialogs[dialogs.length - 1]
    expect(codeDialog).toHaveTextContent('482 913')
    fireEvent.click(within(codeDialog).getByRole('button', { name: 'Kopiera' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('482913'))
    fireEvent.click(within(codeDialog).getByRole('button', { name: 'Klar' }))
    await waitFor(() => expect(document.body.textContent).not.toContain('482 913'))
    // the form now says there is a code, and offers to change or remove it
    expect(within(form).getByText('Finns')).toBeInTheDocument()
    expect(within(form).getByRole('button', { name: 'Byt kod' })).toBeInTheDocument()
    expect(within(form).getByRole('button', { name: 'Ta bort kod' })).toBeInTheDocument()
    // listing again never carries the code itself
    expect(document.body.textContent).not.toContain('482913')
  })

  it('removes a code after asking', async () => {
    tenant = OWNER
    vi.mocked(api.listPersons).mockResolvedValue([
      { personId: 'p2', name: 'Hugo', personalIdentity: '19850709-1236', userSub: null, locationIds: [], active: true, version: 1, hasCode: true },
    ])
    vi.mocked(api.removePersonCode).mockResolvedValue(undefined)
    render(<MemoryRouter><PersonalliggarePage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('tab', { name: 'Personer' }))
    fireEvent.click(screen.getByRole('button', { name: 'Hugo' }))
    const form = await screen.findByRole('dialog')
    fireEvent.click(within(form).getByRole('button', { name: 'Ta bort kod' }))
    expect(api.removePersonCode).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('button', { name: 'Ta bort' }))
    await waitFor(() => expect(api.removePersonCode).toHaveBeenCalledWith('p2'))
  })

  it('cannot make a code for a person who has left', async () => {
    tenant = OWNER
    vi.mocked(api.listPersons).mockResolvedValue([
      { personId: 'p3', name: 'Lisa', personalIdentity: '19850709-1236', userSub: null, locationIds: [], active: false, version: 1 },
    ])
    render(<MemoryRouter><PersonalliggarePage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('tab', { name: 'Personer' }))
    fireEvent.click(screen.getByRole('button', { name: 'Lisa' }))
    expect(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Skapa kod' })).toBeDisabled()
  })

  it('a new person has no code row until it is saved', async () => {
    tenant = OWNER
    render(<MemoryRouter><PersonalliggarePage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('tab', { name: 'Personer' }))
    fireEvent.click(screen.getByRole('button', { name: 'Lägg till person' }))
    expect(within(await screen.findByRole('dialog')).queryByRole('group', { name: 'Personlig kod' })).not.toBeInTheDocument()
  })

  it('lets me make my own code from the check in card, and says to sign in again when the server asks', async () => {
    tenant = STAFF
    vi.mocked(api.setMyCode).mockRejectedValueOnce(new ApiError(403, 'recent_login_required', { fromServer: true }))
    vi.mocked(api.setMyCode).mockResolvedValueOnce({ code: '593017', setAt: '2026-11-05T07:00:00Z' })
    render(<MemoryRouter><PersonalliggarePage /></MemoryRouter>)
    const mine = await screen.findByRole('group', { name: 'Min kod' })
    fireEvent.click(within(mine).getByRole('button', { name: 'Skapa kod' }))
    expect(await within(mine).findByText(api.ERRORS.recent_login_required)).toBeInTheDocument()
    fireEvent.click(within(mine).getByRole('button', { name: 'Skapa kod' }))
    expect(await screen.findByRole('dialog')).toHaveTextContent('593 017')
  })

  it('shows the method of every row in the Skatteverket view', async () => {
    tenant = STAFF
    vi.mocked(api.getInspection).mockResolvedValue({
      day: '2026-11-05', employer: { legalName: 'Bistro AB', orgNumber: '556677-8899' }, premises: { name: 'Bistro', address: 'Storgatan 1' },
      present: [], generatedAt: '2026-11-05T08:00:00Z',
      records: [{ ...ROW, personalIdentity: '19900101-0017', method: 'code' }, { ...ROW, seq: 2, kind: 'check_out', personalIdentity: '19900101-0017' }],
    })
    render(<MemoryRouter><PersonalliggarePage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: 'Visa för Skatteverket' }))
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByRole('columnheader', { name: 'Metod' })).toBeInTheDocument()
    expect(within(dialog).getByText('Kod')).toBeInTheDocument()
    expect(within(dialog).getByText('Egen inloggning')).toBeInTheDocument()
  })
})

describe('the day follows the clock in the restaurant time zone', () => {
  // 23:59 in Stockholm on 5 November; the live tick is the window getting focus.
  const BEFORE = '2026-11-05T22:59:00Z'
  const AFTER = '2026-11-05T23:01:00Z'
  const at = (iso: string) => vi.setSystemTime(new Date(iso))
  const tick = (iso: string) => act(async () => {
    at(iso)
    window.dispatchEvent(new Event('focus'))
  })
  const INSPECTION = { employer: { legalName: 'Bistro AB', orgNumber: '' }, premises: { name: 'Bistro', address: '' }, present: [], records: [], generatedAt: BEFORE }
  const dayField = () => screen.getByLabelText(/^Dag/) as HTMLInputElement

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    at(BEFORE)
    tenant = OWNER
    vi.mocked(api.getDay).mockImplementation(async (_l, d) => day({ day: d, records: [ROW] }))
    vi.mocked(api.getInspection).mockImplementation(async (_l, d) => ({ ...INSPECTION, day: d }))
  })
  afterEach(() => void vi.useRealTimers())

  it('Liggaren goes on to the new day after midnight', async () => {
    render(<MemoryRouter><PersonalliggarePage /></MemoryRouter>)
    await screen.findByRole('button', { name: 'Checka in' })
    expect(dayField()).toHaveValue('05/11/2026')
    await tick(AFTER)
    await waitFor(() => expect(api.getDay).toHaveBeenLastCalledWith('loc-1', '2026-11-06'))
    expect(dayField()).toHaveValue('06/11/2026')
  })

  it('a chosen older day stays; choosing today follows the clock again', async () => {
    render(<MemoryRouter><PersonalliggarePage /></MemoryRouter>)
    await screen.findByRole('button', { name: 'Checka in' })
    fireEvent.change(dayField(), { target: { value: '01/11/2026' } })
    await tick(AFTER)
    expect(dayField()).toHaveValue('01/11/2026')
    fireEvent.change(dayField(), { target: { value: '06/11/2026' } })
    await tick('2026-11-06T23:01:00Z')
    await waitFor(() => expect(dayField()).toHaveValue('07/11/2026'))
  })

  it('Visa för Skatteverket shows today, also when it is left open over midnight', async () => {
    render(<MemoryRouter><PersonalliggarePage /></MemoryRouter>)
    await screen.findByRole('button', { name: 'Checka in' })
    fireEvent.click(screen.getByRole('button', { name: 'Visa för Skatteverket' }))
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('2026-11-05')).toBeInTheDocument()
    await tick(AFTER)
    expect(await within(dialog).findByText('2026-11-06')).toBeInTheDocument()
    expect(within(dialog).queryByText('2026-11-05')).not.toBeInTheDocument()
  })

  it('opened after midnight on a screen left overnight, the inspection asks for the new day', async () => {
    render(<MemoryRouter><PersonalliggarePage /></MemoryRouter>)
    await screen.findByRole('button', { name: 'Checka in' })
    await tick(AFTER)
    fireEvent.click(screen.getByRole('button', { name: 'Visa för Skatteverket' }))
    await waitFor(() => expect(api.getInspection).toHaveBeenLastCalledWith('loc-1', '2026-11-06'))
  })

  it('uses the restaurant time zone', async () => {
    place = { ...BISTRO, timezone: 'Europe/Helsinki' } as unknown as typeof BISTRO
    render(<MemoryRouter><PersonalliggarePage /></MemoryRouter>)
    await screen.findByRole('button', { name: 'Checka in' })
    expect(api.getDay).toHaveBeenLastCalledWith('loc-1', '2026-11-06')
  })

  it('Rättelser follows the clock while clean', async () => {
    render(<MemoryRouter><PersonalliggarePage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('tab', { name: 'Rättelser' }))
    await screen.findByRole('button', { name: 'Rätta' })
    await tick(AFTER)
    await waitFor(() => expect(dayField()).toHaveValue('06/11/2026'))
    expect(api.getDay).toHaveBeenLastCalledWith('loc-1', '2026-11-06')
  })

  it('Rättelser keeps the day of a form being filled in, and saves on that day', async () => {
    vi.mocked(api.correct).mockResolvedValue({ ...ROW, seq: 2, kind: 'correction' })
    render(<MemoryRouter><PersonalliggarePage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('tab', { name: 'Rättelser' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Rätta' }))
    fireEvent.change(screen.getByLabelText(/Orsak/), { target: { value: 'Kom tidigare' } })
    await tick(AFTER)
    expect(dayField()).toHaveValue('05/11/2026')
    fireEvent.change(screen.getByLabelText(/Rätt tid/), { target: { value: '07:45' } })
    fireEvent.click(screen.getByRole('button', { name: 'Spara rättelse' }))
    await waitFor(() => expect(api.correct).toHaveBeenCalled())
    expect(vi.mocked(api.correct).mock.calls[0][1].eventTime).toBe('2026-11-05T06:45:00Z')
    // Saved, the form is clean again and the day catches up.
    await waitFor(() => expect(dayField()).toHaveValue('06/11/2026'))
  })

  it('a row pressed just after midnight, before the next tick, is corrected on the day it was shown under', async () => {
    render(<MemoryRouter><PersonalliggarePage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('tab', { name: 'Rättelser' }))
    const fix = await screen.findByRole('button', { name: 'Rätta' })
    at(AFTER)
    fireEvent.click(fix)
    expect(dayField()).toHaveValue('05/11/2026')
    await tick(AFTER)
    expect(dayField()).toHaveValue('05/11/2026')
  })

  it('another location never shows the first one\'s rows, also when its answer comes last', async () => {
    let late!: (d: api.Day) => void
    vi.mocked(api.getDay).mockImplementation((loc) => loc === 'loc-1'
      ? new Promise((resolve) => { late = resolve })
      : Promise.resolve(day({ records: [{ ...ROW, name: 'Hugo' }] })))
    const view = render(<MemoryRouter><PersonalliggarePage /></MemoryRouter>)
    await waitFor(() => expect(api.getDay).toHaveBeenCalledWith('loc-1', '2026-11-05'))
    place = { ...BISTRO, locationId: 'loc-2' }
    view.rerender(<MemoryRouter><PersonalliggarePage /></MemoryRouter>)
    expect((await screen.findAllByText(/Hugo/)).length).toBeGreaterThan(0)
    await act(async () => late(day({ records: [ROW] })))
    expect(screen.queryByText(/Sara/, { selector: 'td, td *' })).not.toBeInTheDocument()
    expect(screen.getAllByText(/Hugo/).length).toBeGreaterThan(0)
  })
})
