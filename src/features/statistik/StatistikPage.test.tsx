import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import StatistikPage from './StatistikPage'
import { sampleInsights } from './insightsSample'
import type { Filters } from './insights'
import { chooseOption } from '../../test/select'

const fetchInsights = vi.hoisted(() => vi.fn())
vi.mock('./insightsApi', () => ({
  fetchInsights: (...a: unknown[]) => fetchInsights(...a),
  insightsQuery: (f: Filters & { ahead?: number }) =>
    `/insights?${f.from}|${f.to}|${f.locationId}|${f.service}|${f.channel}|${f.compare}|${f.ahead ?? 0}`,
}))

/** Anropen för perioden, inte veckorna och de kommande dagarna (ahead). */
const periodCalls = () => fetchInsights.mock.calls.filter((c) => !c[0].ahead)
vi.mock('../../shared/api', async (orig) => ({ ...(await orig<typeof import('../../shared/api')>()), isApiConfigured: () => true }))
vi.mock('../../shared/AdminTopbar', () => ({
  AdminTopbar: ({ title, subtitle }: { title: string; subtitle?: string }) => (
    <header>
      <h1>{title}</h1>
      <p data-testid="scope">{subtitle}</p>
    </header>
  ),
}))
vi.mock('../bokningar/bookingsApi', () => ({ todayIn: () => '2026-10-22' }))

// Datum skrivs med år när det inte är i år: klockan står på sidans "idag".
beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-22T12:00:00') })
})
afterAll(() => {
  vi.useRealTimers()
})

let tenant: Record<string, unknown>
let sidebar = 'loc-1'
vi.mock('../../shared/tenant', async (orig) => {
  const real = await orig<typeof import('../../shared/tenant')>()
  return {
    ...real,
    useTenant: () => ({ tenant, locationId: sidebar }),
    currentLocation: () => ({ locationId: 'loc-1', name: 'Roma', timezone: 'Europe/Stockholm' }),
  }
})

const locations = [
  { locationId: 'loc-1', name: 'Roma', address: null, timezone: 'Europe/Stockholm' },
  { locationId: 'loc-2', name: 'Roma Söder', address: null, timezone: 'Europe/Stockholm' },
]

function Where() {
  const l = useLocation()
  return <output data-testid="where">{l.search}</output>
}

const loadedPage = () => screen.findByRole('button', { name: 'Förklaring: Gäster' })
const openFilter = () => userEvent.click(screen.getByRole('button', { name: /^Filter/ }))
const section = (title: string) => screen.getByText(title, { selector: '.ds-acc-title' }).closest('details')!

function renderAt(path = '/statistik') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/statistik"
          element={
            <>
              <StatistikPage />
              <Where />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  localStorage.clear()
  sidebar = 'loc-1'
  fetchInsights.mockReset()
  fetchInsights.mockImplementation(async (f: Filters) => sampleInsights(f, '2026-10-22', tenant.role === 'owner_user'))
  tenant = { role: 'owner_user', locations, entitlements: { features: { reservations: true, ordering: true, catering: true, marketing: true } } }
})

describe('StatistikPage', () => {
  it('puts the figures first: tickets, revenue, the coming days, the rest folded', async () => {
    renderAt()
    await loadedPage()
    expect(await screen.findByRole('region', { name: 'Omsättning per dag' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Kommande bokningar' })).toBeInTheDocument()
    expect(document.querySelectorAll('.sk-kpi')).toHaveLength(6)
    expect(screen.queryByRole('heading', { name: 'Fördjupning' })).toBeNull()
    expect(screen.queryByRole('navigation', { name: 'Avsnitt' })).toBeNull()
    // Åtta veckor bakåt och sju dagar framåt, alltid live; diagrammen ligger under Gäster.
    expect(fetchInsights).toHaveBeenCalledWith(
      expect.objectContaining({ from: '2026-08-31', to: '2026-10-22', compare: 'none', ahead: 7 }),
      expect.anything(),
    )
    for (const title of ['Gäster och bokningar', 'Beläggning']) expect(section(title)).not.toHaveAttribute('open')
    for (const name of ['Gäster per vecka', 'Uteblivna']) {
      expect(section('Gäster och bokningar').querySelector(`section[aria-label="${name}"]`)).not.toBeNull()
    }
    expect(section('Gäster och bokningar').textContent).toContain('Senaste 8 veckorna, oavsett vald period')
  })

  it('follows the location in the sidebar unless the address says otherwise', async () => {
    const first = renderAt()
    await loadedPage()
    expect(periodCalls().at(-1)?.[0]).toMatchObject({ locationId: 'loc-1', compare: 'previous' })
    expect(screen.getByTestId('scope')).toHaveTextContent('Roma')
    first.unmount()
    sidebar = 'loc-2'
    const second = renderAt()
    await loadedPage()
    expect(periodCalls().at(-1)?.[0]).toMatchObject({ locationId: 'loc-2' })
    expect(screen.getByTestId('scope')).toHaveTextContent('Roma Söder')
    second.unmount()
    renderAt('/statistik?loc=all')
    await loadedPage()
    expect(periodCalls().at(-1)?.[0]).toMatchObject({ locationId: 'all' })
    expect(screen.getByTestId('scope')).toHaveTextContent('Alla platser')
  })

  it('has yesterday one press away and names the real dates of the comparison', async () => {
    const user = userEvent.setup()
    renderAt()
    await loadedPage()
    await user.click(screen.getByRole('button', { name: 'Igår' }))
    await waitFor(() => expect(periodCalls().at(-1)?.[0]).toMatchObject({ from: '2026-10-21', to: '2026-10-21' }))
    const card = await screen.findByRole('region', { name: 'Omsättning per dag' })
    await waitFor(() => expect(card.textContent).toContain('14 okt'))
  })

  it('swaps a chart for its table with one button', async () => {
    const user = userEvent.setup()
    renderAt()
    await loadedPage()
    const card = within(await screen.findByRole('region', { name: 'Kommande bokningar' }))
    expect(card.queryByRole('table')).toBeNull()
    await user.click(card.getByRole('button', { name: 'Tabell' }))
    expect(card.getByRole('table')).toBeInTheDocument()
    expect(card.queryByRole('img')).toBeNull()
    expect(card.getByRole('region', { name: /tabell$/ })).toHaveAttribute('tabindex', '0')
  })

  it('shows nothing about bookings without reservations in the plan, even with old data', async () => {
    tenant = { ...tenant, entitlements: { features: { ordering: true } } }
    renderAt()
    expect(await screen.findByRole('region', { name: 'Omsättning per dag' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Kommande bokningar' })).toBeNull()
    for (const title of ['Gäster och bokningar', 'Beläggning', 'Catering', 'Hemsidan']) {
      expect(screen.queryByText(title, { selector: '.ds-acc-title' })).toBeNull()
    }
    expect(screen.getByText('Beställningar och meny', { selector: '.ds-acc-title' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Förklaring: Bokningar' })).toBeNull()
    expect(screen.queryByRole('link', { name: /Till bokningarna/ })).toBeNull()
  })

  it('has no booking channel filter without reservations, and ignores an old ?channel=', async () => {
    tenant = { ...tenant, entitlements: { features: { ordering: true } } }
    renderAt('/statistik?channel=phone')
    await screen.findByRole('region', { name: 'Omsättning per dag' })
    await openFilter()
    expect(screen.queryByLabelText('Bokningskanal')).toBeNull()
    expect(screen.getByLabelText('Pass')).toBeInTheDocument()
    expect(periodCalls().every((c) => c[0].channel === 'all')).toBe(true)
  })

  it('shows Hemsidan figures only for what the plan has', async () => {
    tenant = { ...tenant, entitlements: { features: { ordering: true, marketing: true } } }
    renderAt()
    const web = (await screen.findByText('Hemsidan', { selector: '.ds-acc-title' })).closest('details')!
    expect(web.querySelector('dl')?.textContent).toContain('Beställningar')
    expect(web.querySelector('dl')?.textContent).not.toContain('Bokningar')
    expect(web.textContent).not.toMatch(/bokning/i)
    expect(web.querySelector('[data-label="Bokningar"]')).toBeNull()
  })

  it('has the booking channel filter and Hemsidan bookings with reservations', async () => {
    renderAt()
    await loadedPage()
    await openFilter()
    expect(screen.getByRole('combobox', { name: /Bokningskanal/ })).toBeInTheDocument()
    expect(section('Hemsidan').querySelector('dl')?.textContent).toContain('Bokningar')
  })

  it('remembers which sections are open', async () => {
    const user = userEvent.setup()
    const first = renderAt()
    await user.click(await screen.findByText('Beläggning', { selector: '.ds-acc-title' }))
    await waitFor(() => expect(screen.getByText('Beläggning', { selector: '.ds-acc-title' }).closest('details')).toHaveAttribute('open'))
    first.unmount()
    renderAt()
    expect((await screen.findByText('Beläggning', { selector: '.ds-acc-title' })).closest('details')).toHaveAttribute('open')
    expect(section('Gäster och bokningar')).not.toHaveAttribute('open')
  })

  it('counts again right after a booking is saved', async () => {
    renderAt()
    await loadedPage()
    const before = fetchInsights.mock.calls.length
    act(() => {
      window.dispatchEvent(new CustomEvent('booqy:data-changed', { detail: { path: '/locations/loc-1/reservations' } }))
    })
    await waitFor(() => expect(fetchInsights.mock.calls.length).toBeGreaterThanOrEqual(before + 2))
    expect(fetchInsights.mock.calls.slice(before).every((c) => c[1]?.fresh === true)).toBe(true)
  })

  it('puts the filters in the address and asks again', async () => {
    const user = userEvent.setup()
    renderAt()
    await loadedPage()
    await user.click(screen.getByRole('button', { name: 'Denna månad' }))
    await openFilter()
    await chooseOption(screen.getByLabelText('Pass'), 'lunch')
    await chooseOption(screen.getByLabelText('Jämför med'), 'year')
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('?period=month&service=lunch&compare=year'))
    expect(periodCalls().at(-1)?.[0]).toMatchObject({ from: '2026-10-01', to: '2026-10-22', service: 'lunch', compare: 'year' })
    expect(screen.getByRole('button', { name: 'Filter (2)' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Rensa filter' }))
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('?period=month'))
  })

  it('opens a custom period from the address', async () => {
    renderAt('/statistik?period=custom&from=2026-01-01&to=2026-06-30&loc=loc-2')
    await loadedPage()
    expect(periodCalls()[0][0]).toMatchObject({ from: '2026-01-01', to: '2026-06-30', locationId: 'loc-2' })
    expect(screen.getByLabelText('Från')).toHaveValue('01/01/2026')
  })

  it('shows staff the operations figures without amounts', async () => {
    tenant = { ...tenant, role: 'staff_user', locations: [locations[0]], insights: { staffAccess: 'operations' } }
    renderAt()
    expect(await screen.findByText(/Belopp visas bara för ägaren/)).toBeInTheDocument()
    expect(screen.queryAllByText(/Omsättning|kr$/)).toHaveLength(0)
    expect(screen.getAllByText('Tillagningstid').length).toBeGreaterThan(0)
    expect(screen.getByRole('region', { name: 'Gäster per dag' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /kortgaranti|bordstid|tillagningstid|avbokningsreglerna/i })).toBeNull()
    await openFilter()
    expect(screen.queryByLabelText('Plats')).not.toBeInTheDocument()
  })

  it('tells staff when the owner has closed it', async () => {
    tenant = { ...tenant, role: 'staff_user', insights: { staffAccess: 'none' } }
    renderAt()
    expect(screen.getByRole('heading', { name: 'Bara för ägaren' })).toBeInTheDocument()
    expect(fetchInsights).not.toHaveBeenCalled()
  })

  it('names late cancellations beside the fees, and leaves catering out of Lunch in words', async () => {
    fetchInsights.mockImplementation(async (f: Filters) => {
      const r = sampleInsights(f, '2026-10-22', true)
      return { ...r, current: { ...r.current, noShows: 0, feeCount: 1, feesCharged: 50000 } }
    })
    const first = renderAt()
    await loadedPage()
    await userEvent.click(screen.getAllByRole('button', { name: 'Förklaring: Uteblivna' })[0])
    expect(document.body.textContent).toMatch(/0 uteblivna · 500\skr i avgifter \(även sena avbokningar\)/)
    expect(document.body.textContent).toContain('levererad catering, även före betald faktura')
    expect(document.body.textContent).not.toContain('räknas inte med')
    first.unmount()
    renderAt('/statistik?service=lunch')
    await loadedPage()
    const text = () => document.querySelector('.sk-note')?.textContent ?? ''
    await waitFor(() => expect(text()).toContain('Catering delas inte på lunch och middag och räknas inte med.'))
    expect(text()).not.toContain('levererad catering')
    // Inte heller förklaringar, tabeller eller ringen får säga att catering räknas.
    await userEvent.click(screen.getAllByRole('button', { name: 'Förklaring: Omsättning' })[0])
    expect(document.body.textContent).not.toContain('levererad catering')
    expect(screen.queryByRole('columnheader', { name: 'Catering', hidden: true })).toBeNull()
  })

  it('offers the sample when there is nothing in the period', async () => {
    fetchInsights.mockImplementation(async (f: Filters) => {
      const r = sampleInsights(f, '2026-10-22', true)
      const zero = { ...r.current, bookings: 0, cancelled: 0, orders: 0, catering: { ...r.current.catering, requests: 0 } }
      return { ...r, current: zero }
    })
    renderAt()
    expect(await screen.findByRole('heading', { name: 'Inget i perioden' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Visa med exempeldata' })).toBeInTheDocument()
  })

  it('says once that the figures cannot be fetched, and tries everything again', async () => {
    const user = userEvent.setup()
    fetchInsights.mockRejectedValue(new Error('nope'))
    renderAt()
    expect(await screen.findByRole('alert')).toHaveTextContent('Siffrorna kunde inte visas.')
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(screen.getByRole('combobox', { name: 'Ladda ner' })).toBeDisabled()
    fetchInsights.mockImplementation(async (f: Filters) => sampleInsights(f, '2026-10-22', true))
    await user.click(screen.getByRole('button', { name: 'Försök igen' }))
    await loadedPage()
    expect(await screen.findByRole('region', { name: 'Kommande bokningar' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('keeps the old figures, dimmed, while a new period is fetched', async () => {
    const user = userEvent.setup()
    renderAt()
    await loadedPage()
    let answer: () => void = () => {}
    fetchInsights.mockImplementation(
      (f: Filters) => new Promise((resolve) => (answer = () => resolve(sampleInsights(f, '2026-10-22', true)))),
    )
    await user.click(screen.getByRole('button', { name: 'Förra veckan' }))
    await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).not.toBeNull())
    expect(screen.getByRole('button', { name: 'Förklaring: Gäster' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Ladda ner' })).toBeDisabled()
    act(() => answer())
    await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull())
  })

  it('says each tip once and writes no stray signs in the (i)', async () => {
    const user = userEvent.setup()
    renderAt()
    await loadedPage()
    await user.click(screen.getByRole('button', { name: 'Förklaring: Bokningar per timme' }))
    expect(document.body.textContent?.match(/Bemanna efter topparna/g)).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Förklaring: Hemsidan' }))
    expect(document.body.textContent).toContain('få bokningar och beställningar')
    expect(document.body.textContent).not.toContain('få $')
  })

  it('names nothing as highest or lowest when everything is equal', async () => {
    fetchInsights.mockImplementation(async (f: Filters) => {
      const r = sampleInsights(f, '2026-10-22', true)
      const byHour = [11, 12, 13, 18, 19].map((hour) => ({ hour, bookings: 2, guests: 4 }))
      const byWeekday = r.current.byWeekday.map((d) => ({ ...d, occupancy: 20 }))
      const bySize = r.current.bySize.map((x) => ({ ...x, occupancy: 20 }))
      return { ...r, current: { ...r.current, byHour, byWeekday, bySize } }
    })
    renderAt()
    await loadedPage()
    expect(screen.getByText('När gästerna kommer')).toBeInTheDocument()
    expect(screen.getByText('Beläggning per veckodag', { selector: 'h3' })).toBeInTheDocument()
    expect(screen.getByText('Beläggning per bordsstorlek', { selector: 'h3' })).toBeInTheDocument()
    expect(section('Beläggning').querySelectorAll('.sk-bar--peak')).toHaveLength(0)
  })

  it('does not flash an old error when going back to a period that failed before', async () => {
    const user = userEvent.setup()
    renderAt()
    await loadedPage()
    fetchInsights.mockRejectedValue(new Error('nope'))
    await user.click(screen.getByRole('button', { name: 'Förra veckan' }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    fetchInsights.mockImplementation(async (f: Filters) => sampleInsights(f, '2026-10-22', true))
    await user.click(screen.getByRole('button', { name: '30 dagar' }))
    await loadedPage()
    fetchInsights.mockImplementation(() => new Promise(() => {}))
    await user.click(screen.getByRole('button', { name: 'Förra veckan' }))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('says that table and drop-in orders are not in the revenue', async () => {
    renderAt()
    await loadedPage()
    expect(await screen.findByText(/Bord och drop-in betalas i er kassa och räknas inte här/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Idag' })).toBeInTheDocument()
  })

  it('names the one day a bar is compared with in its tip, not the whole period', async () => {
    renderAt()
    await loadedPage()
    const card = await screen.findByRole('region', { name: 'Omsättning per dag' })
    // 30 dagar till 22 okt: första stapeln (23 sep) jämförs med 19 aug, fem veckor tidigare.
    fireEvent.pointerDown(card.querySelector('.chart-hit')!)
    const rows = [...card.querySelectorAll('.chart-tip-label')].map((e) => e.textContent)
    expect(rows).toEqual(['Omsättning', '19 aug'])
  })
})
