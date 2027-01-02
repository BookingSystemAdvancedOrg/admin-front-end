import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, NetworkError } from '../../../shared/api'
import TakeOrderPage from './TakeOrderPage'
import { listTabs } from './tableOrderApi'
import type * as Api from './tableOrderApi'
import { resetMockReservations } from '../../bokningar/bookingsApi'
import type * as Bookings from '../../bokningar/bookingsApi'
import { mockOpen, resetMockStore } from './tableOrderMock'

const h = vi.hoisted(() => ({ real: null as unknown as typeof Api, phone: false, features: null as Record<string, boolean> | null }))
const { openTab, addItems, getReservation, listTabsSpy } = vi.hoisted(() => ({
  openTab: vi.fn(), addItems: vi.fn(), getReservation: vi.fn(), listTabsSpy: vi.fn(),
}))
const realBookings = vi.hoisted(() => ({ get: null as unknown as typeof Bookings.getReservation }))

vi.mock('../../bokningar/bookingsApi', async (orig) => {
  const mod = await orig<typeof Bookings>()
  realBookings.get = mod.getReservation
  return { ...mod, getReservation: (...a: Parameters<typeof mod.getReservation>) => getReservation(...a) }
})

const printStatus = vi.hoisted(() => vi.fn())
vi.mock('../printApi', async (orig) => ({
  ...(await orig<typeof import('../printApi')>()),
  getPrintStatus: (locationId: string) => printStatus(locationId),
}))

vi.mock('./tableOrderApi', async (orig) => {
  const mod = await orig<typeof Api>()
  h.real = mod
  return {
    ...mod,
    listTabs: (...a: Parameters<typeof mod.listTabs>) => listTabsSpy(...a),
    openTab: (...a: Parameters<typeof mod.openTab>) => openTab(...a),
    addItems: (...a: Parameters<typeof mod.addItems>) => addItems(...a),
  }
})
vi.mock('../../../shared/AdminTopbar', () => ({
  AdminTopbar: ({ title, actions }: { title: string; actions?: React.ReactNode }) => (
    <header>
      <h1>{title}</h1>
      {actions}
    </header>
  ),
}))
vi.mock('../../../shared/dock', async (orig) => ({
  ...(await orig<typeof import('../../../shared/dock')>()),
  usePhoneNav: () => h.phone,
}))
vi.mock('../../auth/useAuth', () => ({ useAuth: () => ({ sub: 'staff' }) }))
vi.mock('../../../shared/location', () => ({
  useLocationId: () => ({ locationId: 'loc-1', resolving: false, setLocationId: () => {} }),
}))
vi.mock('../../../shared/tenant', async (orig) => ({
  ...(await orig<typeof import('../../../shared/tenant')>()),
  useTenant: () => ({ tenant: { role: 'staff_user', ...(h.features ? { entitlements: { features: h.features } } : {}) } }),
}))

function Where() {
  const loc = useLocation()
  return <output data-testid="where">{loc.pathname + loc.search}</output>
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/bestallningar/bord/ny" element={<TakeOrderPage />} />
        <Route path="/bestallningar/bord/:tabId/lagg-till" element={<TakeOrderPage />} />
        <Route path="/bestallningar" element={<p>Bord-vyn</p>} />
      </Routes>
      <Where />
    </MemoryRouter>,
  )
}

const tile = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}, `) })
const summary = () => screen.getByRole('complementary', { name: 'Beställning' })

beforeEach(() => {
  h.phone = false
  h.features = null
  resetMockReservations()
  getReservation.mockReset()
  getReservation.mockImplementation((...a: Parameters<typeof realBookings.get>) => realBookings.get(...a))
  resetMockStore()
  localStorage.clear()
  openTab.mockReset()
  addItems.mockReset()
  listTabsSpy.mockReset()
  printStatus.mockReset()
  printStatus.mockResolvedValue({ printerConfigured: false })
  listTabsSpy.mockImplementation((...a: Parameters<typeof h.real.listTabs>) => h.real.listTabs(...a))
  openTab.mockImplementation((...a: Parameters<typeof h.real.openTab>) => h.real.openTab(...a))
  addItems.mockImplementation((...a: Parameters<typeof h.real.addItems>) => h.real.addItems(...a))
})

describe('TakeOrderPage', () => {
  it('says at the top when the kitchen is not printing', async () => {
    printStatus.mockResolvedValue({ printerConfigured: true, online: false, failed: 0, unprinted: 2 })
    renderAt('/bestallningar/bord/ny')
    expect(await screen.findByRole('group', { name: 'Skrivarfel' })).toHaveTextContent('2 bongar väntar')
  })

  it('picks a table, adds dishes, holds mains behind the starters and sends', async () => {
    const user = userEvent.setup()
    renderAt('/bestallningar/bord/ny')
    await user.click(await screen.findByRole('tab', { name: 'Lista' }))
    await user.click(screen.getByRole('button', { name: /^Bord 4/ }))
    // the guest is confirmed by name before anything is ordered
    const confirm = screen.getByRole('dialog', { name: 'Anna Berg' })
    expect(confirm).toHaveTextContent('Bord 4')
    await user.click(within(confirm).getByRole('button', { name: 'Ta beställning' }))
    expect(await screen.findByRole('region', { name: 'Du beställer för' })).toHaveTextContent('Anna BergBord 44 pers')

    await user.click(await screen.findByRole('button', { name: /^Toast Skagen, / }))
    // a second tap on a chosen dish adds nothing: the stepper does
    await user.click(tile('Toast Skagen'))
    const skagen = screen.getByRole('group', { name: 'Toast Skagen, antal' })
    expect(within(skagen).getByText('1')).toBeInTheDocument()
    await user.click(within(skagen).getByRole('button', { name: 'Lägg till en' }))
    expect(within(skagen).getByText('2')).toBeInTheDocument()
    await user.click(tile('Pilsner'))
    // Oxfilé needs Stekgrad first
    await user.click(tile('Oxfilé'))
    await user.click(await screen.findByRole('button', { name: 'Medium rare' }))
    await user.click(screen.getByRole('button', { name: 'Lägg till' }))

    const panel = summary()
    const mains = within(panel).getByRole('region', { name: 'Varmrätt' })
    expect(within(mains).getByRole('radio', { name: 'Vänta' })).toHaveAttribute('aria-checked', 'true')
    const starters = within(panel).getByRole('region', { name: 'Förrätt' })
    expect(within(starters).getByRole('radio', { name: 'Skicka nu' })).toHaveAttribute('aria-checked', 'true')
    expect(within(panel).getByText('Varmrätt 1')).toBeInTheDocument()
    expect(within(panel).getByText(/Att slå in/)).toBeInTheDocument()

    await user.click(within(panel).getByRole('button', { name: /^Skicka/ }))
    expect(openTab).toHaveBeenCalledTimes(1)
    const body = openTab.mock.calls[0][1]
    expect(body.tableId).toBe('mock-t4')
    expect(body.reservationId).toBe('mockres8')
    expect(body.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ menuItemId: 'm-skagen', quantity: 2, course: 'starters', hold: false }),
      expect.objectContaining({ menuItemId: 'm-pilsner', quantity: 1, course: 'drinks', hold: false }),
      expect.objectContaining({ menuItemId: 'm-oxfile', options: [{ group: 'Stekgrad', choice: 'Medium rare' }], course: 'mains', hold: true }),
    ]))
    expect(await screen.findByText('Skickat till Kök och Bar')).toBeInTheDocument()
    expect(screen.getByText('Bar har ingen skrivare, bongen skrevs ut i köket.')).toBeInTheDocument()
    const res = await listTabs('mock')
    if ('unchanged' in res) throw new Error('unexpected')
    expect(res.tables.find((t) => t.label === '4')!.tabId).toBeTruthy()
  })

  it('a network failure keeps the cart and retries with the same requestId', async () => {
    const user = userEvent.setup()
    openTab.mockRejectedValueOnce(new NetworkError())
    renderAt('/bestallningar/bord/ny?bord=mock-t4&bokning=mockres8')
    await user.click(await screen.findByRole('button', { name: /^Cola, / }))
    await user.click(within(summary()).getByRole('button', { name: /^Skicka/ }))
    expect(await screen.findByText(/Vi når inte Booqy just nu/)).toBeInTheDocument()
    const retry = within(summary()).getByRole('button', { name: /^Försök igen/ })
    expect(within(summary()).getByText('Cola')).toBeInTheDocument()
    await user.click(retry)
    expect(openTab).toHaveBeenCalledTimes(2)
    expect(openTab.mock.calls[1][1].requestId).toBe(openTab.mock.calls[0][1].requestId)
    expect(await screen.findByText('Skickat till Bar')).toBeInTheDocument()
  })

  it('flipping a course after a failed send makes the next send a new request with the new choice', async () => {
    const user = userEvent.setup()
    openTab.mockRejectedValueOnce(new NetworkError())
    renderAt('/bestallningar/bord/ny?bord=mock-t4&bokning=mockres8')
    await user.click(await screen.findByRole('button', { name: /^Cola, / }))
    await user.click(within(summary()).getByRole('button', { name: /^Skicka/ }))
    expect(await within(summary()).findByRole('button', { name: /^Försök igen/ })).toBeInTheDocument()
    const drinks = within(summary()).getByRole('region', { name: 'Dryck' })
    await user.click(within(drinks).getByRole('radio', { name: 'Vänta' }))
    await user.click(within(summary()).getByRole('button', { name: /^Skicka/ }))
    expect(openTab).toHaveBeenCalledTimes(2)
    expect(openTab.mock.calls[1][1].requestId).not.toBe(openTab.mock.calls[0][1].requestId)
    expect(openTab.mock.calls[1][1].items).toEqual([expect.objectContaining({ menuItemId: 'm-cola', hold: true })])
  })

  it('two quick taps on Skicka send once', async () => {
    const user = userEvent.setup()
    renderAt('/bestallningar/bord/ny?bord=mock-t4&bokning=mockres8')
    await user.click(await screen.findByRole('button', { name: /^Cola, / }))
    const send = within(summary()).getByRole('button', { name: /^Skicka/ })
    await user.dblClick(send)
    expect(openTab).toHaveBeenCalledTimes(1)
  })

  it('dishes tapped while the send is on its way stay in the cart, unsent', async () => {
    const user = userEvent.setup()
    let answer!: () => void
    const held = new Promise<void>((done) => { answer = done })
    openTab.mockImplementation(async (...a: Parameters<typeof h.real.openTab>) => {
      await held
      return h.real.openTab(...a)
    })
    renderAt('/bestallningar/bord/ny?bord=mock-t4&bokning=mockres8')
    await user.click(await screen.findByRole('button', { name: /^Cola, / }))
    await user.click(within(summary()).getByRole('button', { name: /^Skicka/ }))
    // one more of what is on its way, and a new dish
    await user.click(within(screen.getByRole('group', { name: 'Cola, antal' })).getByRole('button', { name: 'Lägg till en' }))
    await user.click(tile('Pilsner'))
    answer()

    expect(await screen.findByText(/inte skickade\. Tryck Skicka/)).toBeInTheDocument()
    expect(within(summary()).getByText('Pilsner')).toBeInTheDocument()
    // the sent cola has left the cart, the extra one has not
    expect(within(screen.getByRole('group', { name: 'Cola, antal' })).getByText('1')).toBeInTheDocument()
    const saved = Object.entries(localStorage).map(([, v]) => String(v)).find((v) => v.includes('Pilsner'))
    expect(saved).toBeDefined()
    expect(saved).not.toContain(openTab.mock.calls[0][1].requestId)
    expect(screen.getByTestId('where').textContent).toMatch(/lagg-till$/)
    await user.click(within(summary()).getByRole('button', { name: /^Skicka/ }))
    await waitFor(() => expect(addItems).toHaveBeenCalledTimes(1))
    expect(addItems.mock.calls[0][2].items).toEqual([
      expect.objectContaining({ menuItemId: 'm-cola', quantity: 1 }),
      expect.objectContaining({ quantity: 1 }),
    ])
  })

  it('a table another waiter just opened switches to add mode and keeps the cart', async () => {
    const user = userEvent.setup()
    renderAt('/bestallningar/bord/ny?bord=mock-t4&bokning=mockres8')
    await user.click(await screen.findByRole('button', { name: /^Cola, / }))
    // someone else opens Bord 5 meanwhile, on another device (no event on this one)
    await mockOpen({ requestId: h.real.newRequestId(), tableId: 'mock-t4', items: [{ menuItemId: 'm-vatten', quantity: 1 }] })
    await user.click(within(summary()).getByRole('button', { name: /^Skicka/ }))
    expect(await screen.findByText(/Bord 4 har redan en öppen beställning/)).toBeInTheDocument()
    // the router may apply the new location a render after the notice
    await waitFor(() => expect(screen.getByTestId('where').textContent).toMatch(/\/lagg-till$/))
    expect(await screen.findByRole('heading', { name: 'Lägg till på Bord 4' })).toBeInTheDocument()
    expect(within(summary()).getByText('Cola')).toBeInTheDocument()
    await user.click(within(summary()).getByRole('button', { name: /^Skicka/ }))
    expect(addItems).toHaveBeenCalledTimes(1)
    expect(addItems.mock.calls[0][2].items).toEqual([expect.objectContaining({ menuItemId: 'm-cola', quantity: 1 })])
  })

  it('a tab parked as Ej betald meanwhile keeps the cart for a new order', async () => {
    const user = userEvent.setup()
    renderAt('/bestallningar/bord/ny?bord=mock-t3')
    await user.click(within(await screen.findByRole('dialog', { name: 'Åsa Öberg' })).getByRole('button', { name: 'Lägg till' }))
    await user.click(await screen.findByRole('button', { name: /^Chokladfondant, / }))
    addItems.mockRejectedValueOnce(new ApiError(409, 'tab_parked'))
    await user.click(within(summary()).getByRole('button', { name: /^Skicka/ }))
    expect(await screen.findByText(/parkerad som Ej betald/)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('where').textContent).toMatch(/\/ny\?/))
    expect(within(summary()).getByText('Chokladfondant')).toBeInTheDocument()
  })

  it('adds to an open tab and shows what was already sent', async () => {
    const user = userEvent.setup()
    renderAt('/bestallningar/bord/ny?bord=mock-t3')
    // an address without a booking: the open order is confirmed by name first
    const confirm = await screen.findByRole('dialog', { name: 'Åsa Öberg' })
    expect(screen.queryByRole('button', { name: /^Chokladfondant, / })).toBeNull()
    await user.click(within(confirm).getByRole('button', { name: 'Lägg till' }))
    expect(await screen.findByRole('heading', { name: 'Lägg till på Bord 3' })).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: /^Chokladfondant, / }))
    const panel = summary()
    expect(within(panel).getByText(/Redan skickat/)).toBeInTheDocument()
    // the tab has starters and mains: desserts wait
    expect(within(within(panel).getByRole('region', { name: 'Efterrätt' })).getByRole('radio', { name: 'Vänta' }))
      .toHaveAttribute('aria-checked', 'true')
    await user.click(within(panel).getByRole('button', { name: /^Skicka/ }))
    expect(addItems).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('Sparat')).toBeInTheDocument()
  })

  it.each([['Karta'], ['Lista'], ['Nummer']])('a table with an open order is confirmed by name when picked (%s)', async (via) => {
    const user = userEvent.setup()
    renderAt('/bestallningar/bord/ny')
    const pick = async () => {
      if (via === 'Nummer') {
        await user.click(await screen.findByRole('button', { name: 'Skriv bordsnummer' }))
        await user.keyboard('3{Enter}')
      } else {
        await user.click(await screen.findByRole('tab', { name: via }))
        await user.click(await screen.findByRole('button', { name: /^Bord 3\b/ }))
      }
    }
    await pick()
    const confirm = screen.getByRole('dialog', { name: 'Åsa Öberg' })
    expect(confirm).toHaveTextContent('Bord 3')
    expect(confirm).toHaveTextContent('Har beställt')
    expect(screen.getByTestId('where').textContent).toBe('/bestallningar/bord/ny')
    await user.click(within(confirm).getByRole('button', { name: 'Fel bord' }))
    expect(screen.queryByRole('dialog', { name: 'Åsa Öberg' })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Cola, / })).toBeNull()
    await pick()
    await user.click(within(screen.getByRole('dialog', { name: 'Åsa Öberg' })).getByRole('button', { name: 'Lägg till' }))
    expect(await screen.findByRole('heading', { name: 'Lägg till på Bord 3' })).toBeInTheDocument()
    expect(screen.getByTestId('where').textContent).toMatch(/\/lagg-till$/)
  })

  it('keeps an unsent cart as a draft and restores it', async () => {
    const user = userEvent.setup()
    const first = renderAt('/bestallningar/bord/ny?bord=mock-t4&bokning=mockres8')
    await user.click(await screen.findByRole('button', { name: /^Cola, / }))
    first.unmount()
    renderAt('/bestallningar/bord/ny')
    await user.click(await screen.findByRole('button', { name: /Fortsätt där du var/ }))
    expect(await screen.findByText('Cola', { selector: '.to-line-name' })).toBeInTheDocument()
    expect(screen.getByTestId('where').textContent).toBe('/bestallningar/bord/ny?bord=mock-t4&bokning=mockres8')
  })

  it('the phone order sheet takes focus, closes on Escape and hands focus back', async () => {
    h.phone = true
    const user = userEvent.setup()
    renderAt('/bestallningar/bord/ny?bord=mock-t4&bokning=mockres8')
    await user.click(await screen.findByRole('button', { name: /^Cola, / }))
    await user.click(screen.getByRole('button', { name: /1 rätt/ }))
    const sheet = await screen.findByRole('dialog', { name: 'Beställning' })
    await waitFor(() => expect(within(sheet).getByRole('button', { name: 'Dölj beställningen' })).toHaveFocus())
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Beställning' })).toBeNull()
    await waitFor(() => expect(screen.getByRole('button', { name: /1 rätt/ })).toHaveFocus())
  })

  it.each([
    ['mock-t1', 'Bord 1 är ledigt. Lägg in en drop-in.'],
    ['mock-t7', 'Bord 7: Johan har inte kommit. Markera Anlänt i Bokningar.'],
  ])('does not take an order at %s from the address: says why, no menu', async (id, why) => {
    renderAt(`/bestallningar/bord/ny?bord=${id}`)
    expect(await screen.findByRole('alert')).toHaveTextContent(why)
    expect(screen.queryByRole('button', { name: /^Cola, / })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Skicka/ })).toBeNull()
  })

  it('a guest moved away after the confirm never lands on the new guest at the table', async () => {
    const user = userEvent.setup()
    renderAt('/bestallningar/bord/ny?bord=mock-t4&bokning=mockres8')
    await user.click(await screen.findByRole('button', { name: /^Cola, / }))
    // Meanwhile another host moves Anna to Bord 6's neighbour and seats Karim at Bord 4.
    const { updateReservation, mockDayReservations, todayIn } = await import('../../bokningar/bookingsApi')
    const day = mockDayReservations(todayIn('Europe/Stockholm'))
    const anna = day.find((r) => r.reservationId === 'mockres8')!
    await updateReservation('loc-1', anna.reservationId, { tableIds: ['mock-t5'] }, anna)
    const karim = day.find((r) => r.reservationId === 'mockres9')!
    await updateReservation('loc-1', karim.reservationId, { tableIds: ['mock-t4'] }, karim)
    await user.click(within(summary()).getByRole('button', { name: /^Skicka/ }))
    expect(openTab.mock.calls[0][1]).toMatchObject({ tableId: 'mock-t4', reservationId: 'mockres8' })
    expect(await screen.findByText('Gästen sitter vid ett annat bord nu. Välj bord igen.')).toBeInTheDocument()
    const res = await listTabs('mock')
    if ('unchanged' in res) throw new Error('unexpected')
    expect(res.tabs.filter((t) => t.status === 'open' && t.tableId === 'mock-t4')).toEqual([])
  })

  it('an address naming another guest than the one at the table takes no order', async () => {
    renderAt('/bestallningar/bord/ny?bord=mock-t4&bokning=mockres2')
    expect(await screen.findByRole('alert')).toHaveTextContent('Bord 4: gästen har inte markerats Anlänt.')
    expect(screen.queryByRole('button', { name: /^Cola, / })).toBeNull()
  })

  it('changing guest with unsent dishes asks first and names both', async () => {
    const user = userEvent.setup()
    renderAt('/bestallningar/bord/ny?bord=mock-t4&bokning=mockres8')
    await user.click(await screen.findByRole('button', { name: /^Cola, / }))
    expect(within(summary()).getByRole('button', { name: /^Skicka/ })).toHaveTextContent('Anna Berg · Bord 4')
    await user.click(screen.getByRole('button', { name: 'Byt bord' }))
    await user.click(await screen.findByRole('tab', { name: 'Lista' }))
    await user.click(screen.getByRole('button', { name: /^Bord 6/ }))
    const ask = screen.getByRole('alertdialog', { name: 'Byta gäst?' })
    expect(ask).toHaveTextContent('Anna Berg · Bord 4')
    expect(ask).toHaveTextContent('Karim Said · Bord 6')
    await user.click(within(ask).getByRole('button', { name: 'Stanna hos Anna' }))
    await user.click(screen.getByRole('button', { name: /^Bord 6/ }))
    await user.click(screen.getByRole('button', { name: 'Flytta rätterna till Karim' }))
    expect(await screen.findByRole('region', { name: 'Du beställer för' })).toHaveTextContent('Karim Said')
    expect(within(summary()).getByText('Cola')).toBeInTheDocument()
    await user.click(within(summary()).getByRole('button', { name: /^Skicka/ }))
    expect(openTab.mock.calls[0][1]).toMatchObject({ tableId: 'mock-t6', reservationId: 'mockres9' })
  })

  it('dropping the dishes on the way to another guest leaves nothing behind', async () => {
    const user = userEvent.setup()
    renderAt('/bestallningar/bord/ny?bord=mock-t4&bokning=mockres8')
    await user.click(await screen.findByRole('button', { name: /^Cola, / }))
    await user.click(screen.getByRole('button', { name: 'Byt bord' }))
    await user.click(await screen.findByRole('tab', { name: 'Lista' }))
    await user.click(screen.getByRole('button', { name: /^Bord 6/ }))
    await user.click(screen.getByRole('button', { name: 'Släng rätterna och byt' }))
    expect(await screen.findByRole('region', { name: 'Du beställer för' })).toHaveTextContent('Karim Said')
    expect(within(summary()).queryByText('Cola')).toBeNull()
    expect(localStorage.length).toBeLessThanOrEqual(1)
  })

  it('a saved draft is never moved to whoever sits at the table now', async () => {
    const user = userEvent.setup()
    const first = renderAt('/bestallningar/bord/ny?bord=mock-t4&bokning=mockres8')
    await user.click(await screen.findByRole('button', { name: /^Cola, / }))
    first.unmount()
    renderAt('/bestallningar/bord/ny?bord=mock-t6&bokning=mockres9')
    await user.click(await screen.findByRole('button', { name: /Fortsätt där du var/ }))
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/bestallningar/bord/ny?bord=mock-t4&bokning=mockres8'))
    expect(screen.getByRole('region', { name: 'Du beställer för' })).toHaveTextContent('Anna Berg')
  })

  it('a bookmarked ?bord= without a booking confirms the guest by name before the menu', async () => {
    const user = userEvent.setup()
    renderAt('/bestallningar/bord/ny?bord=mock-t4')
    const confirm = await screen.findByRole('dialog', { name: 'Anna Berg' })
    expect(confirm).toHaveTextContent('Bord 4')
    expect(screen.queryByRole('button', { name: /^Cola, / })).toBeNull()
    await user.click(within(confirm).getByRole('button', { name: 'Fel bord' }))
    expect(screen.queryByRole('dialog', { name: 'Anna Berg' })).toBeNull()
    expect(screen.getByTestId('where').textContent).toBe('/bestallningar/bord/ny')
    expect(screen.queryByRole('button', { name: /^Cola, / })).toBeNull()
  })

  it('confirming a bookmarked table goes to that guest booking', async () => {
    const user = userEvent.setup()
    renderAt('/bestallningar/bord/ny?bord=mock-t4')
    await user.click(within(await screen.findByRole('dialog', { name: 'Anna Berg' })).getByRole('button', { name: 'Ta beställning' }))
    expect(await screen.findByRole('button', { name: /^Cola, / })).toBeInTheDocument()
    expect(screen.getByTestId('where').textContent).toBe('/bestallningar/bord/ny?bord=mock-t4&bokning=mockres8')
  })

  it('an old nameless draft without a booking is not bound to whoever sits there now', async () => {
    const user = userEvent.setup()
    const first = renderAt('/bestallningar/bord/ny?bord=mock-t4&bokning=mockres8')
    await user.click(await screen.findByRole('button', { name: /^Cola, / }))
    first.unmount()
    const key = Object.keys(localStorage).find((k) => localStorage.getItem(k)!.includes('"lines"'))!
    const stored = JSON.parse(localStorage.getItem(key)!)
    delete stored.draft.reservationId
    delete stored.draft.who
    stored.draft.guestName = ''
    localStorage.setItem(key, JSON.stringify(stored))
    renderAt('/bestallningar/bord/ny?bord=mock-t4&bokning=mockres8')
    await user.click(await screen.findByRole('button', { name: /Fortsätt där du var/ }))
    expect(await screen.findByText('Välj bord för rätterna.')).toBeInTheDocument()
    expect(screen.getByTestId('where').textContent).toBe('/bestallningar/bord/ny')
    expect(screen.queryByRole('button', { name: /^Skicka/ })).toBeNull()
    // the waiter says whose they are
    await user.click(screen.getByRole('tab', { name: 'Lista' }))
    await user.click(screen.getByRole('button', { name: /^Bord 6/ }))
    await user.click(within(screen.getByRole('dialog', { name: 'Karim Said' })).getByRole('button', { name: 'Ta beställning' }))
    expect(await screen.findByRole('region', { name: 'Du beställer för' })).toHaveTextContent('Karim Said')
    expect(within(summary()).getByText('Cola')).toBeInTheDocument()
  })

  it('a booking that cannot be loaded is a load error with retry, not a missing arrival', async () => {
    const user = userEvent.setup()
    getReservation.mockRejectedValueOnce(new NetworkError())
    renderAt('/bestallningar/bord/ny?bord=mock-t1&bokning=mockres8')
    expect(await screen.findByText(/Vi når inte Booqy/)).toBeInTheDocument()
    expect(screen.queryByText(/markerats Anlänt/)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Försök igen' }))
    expect(await screen.findByText(/Anna Berg har flyttat till Bord 4\./)).toBeInTheDocument()
  })

  it('a booking that moved leads to the confirm card of its new table', async () => {
    const user = userEvent.setup()
    renderAt('/bestallningar/bord/ny?bord=mock-t1&bokning=mockres8')
    expect(await screen.findByRole('alert')).toHaveTextContent('Anna Berg har flyttat till Bord 4.')
    expect(screen.queryByRole('button', { name: /^Cola, / })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Visa gästens bord' }))
    const confirm = screen.getByRole('dialog', { name: 'Anna Berg' })
    expect(confirm).toHaveTextContent('Bord 4')
    await user.click(within(confirm).getByRole('button', { name: 'Ta beställning' }))
    expect(await screen.findByRole('region', { name: 'Du beställer för' })).toHaveTextContent('Anna Berg')
    expect(screen.getByTestId('where').textContent).toBe('/bestallningar/bord/ny?bord=mock-t4&bokning=mockres8')
  })

  it('without bookings a free table is picked straight away, with no guest to confirm', async () => {
    h.features = { ordering: true }
    const user = userEvent.setup()
    openTab.mockRejectedValueOnce(new NetworkError())
    renderAt('/bestallningar/bord/ny')
    await user.click(await screen.findByRole('button', { name: 'Skriv bordsnummer' }))
    await user.keyboard('1{Enter}')
    expect(screen.queryByRole('dialog', { name: /Gäst|Anna/ })).toBeNull()
    expect(screen.getByTestId('where').textContent).toBe('/bestallningar/bord/ny?bord=mock-t1')
    await user.click(await screen.findByRole('button', { name: /^Cola, / }))
    await user.click(within(summary()).getByRole('button', { name: /^Skicka/ }))
    expect(openTab.mock.calls[0][1]).toMatchObject({ tableId: 'mock-t1' })
    expect(openTab.mock.calls[0][1].reservationId).toBeUndefined()
  })
})

describe('phone', () => {
  const open = async () => {
    h.phone = true
    const user = userEvent.setup()
    renderAt('/bestallningar/bord/ny?bord=mock-t4&bokning=mockres8')
    await screen.findByRole('button', { name: /^Cola, / })
    return user
  }

  it('sends two colas from the menu in three presses', async () => {
    const user = await open()
    expect(screen.queryByRole('region', { name: 'Beställning' })).toBeNull()
    await user.click(screen.getByRole('button', { name: /^Cola, / }))
    await user.click(screen.getByRole('button', { name: 'Lägg till en' }))
    const bar = screen.getByRole('region', { name: 'Beställning' })
    expect(bar).toHaveTextContent('2 rätter')
    expect(bar).toHaveTextContent('Dryck 2')
    await user.click(within(bar).getByRole('button', { name: /^Skicka/ }))
    expect(openTab.mock.calls[0][1].items).toEqual([expect.objectContaining({ menuItemId: 'm-cola', quantity: 2 })])
  })

  it('adds an allergy to the line that is there, without adding one', async () => {
    const user = await open()
    await user.click(screen.getByRole('button', { name: /^Cola, / }))
    await user.click(screen.getByRole('button', { name: 'Allergi / notering, Cola' }))
    const field = screen.getByRole('textbox', { name: 'Vilken allergi?' })
    await waitFor(() => expect(field).toHaveFocus())
    await user.type(field, 'nötter')
    await user.click(screen.getByRole('button', { name: 'Spara' }))
    expect(await screen.findByRole('button', { name: 'Allergi: nötter, Cola' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Beställning' })).toHaveTextContent('1 rätt')
  })

  it('keeps the way to what was already sent, without Skicka', async () => {
    h.phone = true
    const user = userEvent.setup()
    renderAt('/bestallningar/bord/ny?bord=mock-t3')
    await user.click(within(await screen.findByRole('dialog', { name: 'Åsa Öberg' })).getByRole('button', { name: 'Lägg till' }))
    const bar = await screen.findByRole('region', { name: 'Beställning' })
    expect(within(bar).queryByRole('button', { name: /^Skicka/ })).toBeNull()
    await user.click(within(bar).getByRole('button', { name: /Redan skickat/ }))
    expect(within(screen.getByRole('dialog', { name: 'Beställning' })).getByText(/Redan skickat/)).toBeInTheDocument()
  })

  it('does not count a dish without a ticket on the Redan skickat bar', async () => {
    h.phone = true
    const user = userEvent.setup()
    const { mockGetTab, mockList } = await import('./tableOrderMock')
    const { tabs } = (await mockList()) as { tabs: { tabId: string; tableLabel: string }[] }
    const tab = await mockGetTab(tabs.find((t) => t.tableLabel === '3')!.tabId)
    const items = tab.items.filter((i) => i.state !== 'void')
    const total = items.reduce((n, i) => n + i.quantity, 0)
    const none = (t: Awaited<ReturnType<typeof h.real.getTab>>) => ({
      ...t, items: t.items.map((i) => (i.itemId === items[0].itemId ? { ...i, state: 'sent' as const, stationId: null } : i)),
    })
    listTabsSpy.mockImplementation(async (...a: Parameters<typeof h.real.listTabs>) => {
      const r = await h.real.listTabs(...a)
      return 'tabs' in r ? { ...r, tabs: r.tabs.map(none) } : r
    })
    renderAt('/bestallningar/bord/ny?bord=mock-t3')
    await user.click(within(await screen.findByRole('dialog', { name: 'Åsa Öberg' })).getByRole('button', { name: 'Lägg till' }))
    const bar = await screen.findByRole('region', { name: 'Beställning' })
    expect(bar).toHaveTextContent(`${total - items[0].quantity} rätter`)
  })

  it('says Ingen bong, not 0 rätter, on the bar of a tab with no ticket at all', async () => {
    h.phone = true
    const user = userEvent.setup()
    listTabsSpy.mockImplementation(async (...a: Parameters<typeof h.real.listTabs>) => {
      const r = await h.real.listTabs(...a)
      return 'tabs' in r
        ? { ...r, tabs: r.tabs.map((t) => ({ ...t, items: t.items.map((i) => ({ ...i, state: 'sent' as const, stationId: null })) })) }
        : r
    })
    renderAt('/bestallningar/bord/ny?bord=mock-t3')
    await user.click(within(await screen.findByRole('dialog', { name: 'Åsa Öberg' })).getByRole('button', { name: 'Lägg till' }))
    const bar = await screen.findByRole('region', { name: 'Beställning' })
    expect(bar).toHaveTextContent('Ingen bong')
    expect(bar).not.toHaveTextContent('0 rätter')
  })

  it('leaves the kitchen note only the room the allergy does not take', async () => {
    const user = await open()
    await user.click(screen.getByRole('button', { name: /^Cola, / }))
    await user.click(screen.getByRole('button', { name: 'Allergi / notering, Cola' }))
    await user.type(screen.getByRole('textbox', { name: 'Vilken allergi?' }), 'nötter')
    expect(screen.getByRole('textbox', { name: 'Notering till köket' })).toHaveAttribute('maxlength', '132')
  })
})

describe('an unanswered send survives leaving the page', () => {
  it('sends again with the same requestId after unmount and restore', async () => {
    const user = userEvent.setup()
    openTab.mockRejectedValueOnce(new NetworkError())
    const first = renderAt('/bestallningar/bord/ny?bord=mock-t4&bokning=mockres8')
    await user.click(await screen.findByRole('button', { name: /^Cola, / }))
    await user.click(within(summary()).getByRole('button', { name: /^Skicka/ }))
    await screen.findByText(/Vi når inte Booqy just nu/)
    first.unmount()
    renderAt('/bestallningar/bord/ny')
    await user.click(await screen.findByRole('button', { name: /Fortsätt där du var/ }))
    await user.click(await within(summary()).findByRole('button', { name: /^Försök igen/ }))
    await waitFor(() => expect(openTab).toHaveBeenCalledTimes(2))
    expect(openTab.mock.calls[1][1].requestId).toBe(openTab.mock.calls[0][1].requestId)
  })

  it('forgets the requestId after a definite answer', async () => {
    const user = userEvent.setup()
    openTab.mockRejectedValueOnce(new ApiError(400, 'invalid_request', { code: 'invalid_request', fromServer: true }))
    const first = renderAt('/bestallningar/bord/ny?bord=mock-t4&bokning=mockres8')
    await user.click(await screen.findByRole('button', { name: /^Cola, / }))
    await user.click(within(summary()).getByRole('button', { name: /^Skicka/ }))
    await waitFor(() => expect(openTab).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(Object.values(localStorage).join('')).not.toContain('requestId'))
    first.unmount()
  })

  // Walk-up tables: the server takes the order without a seated guest and the tab has no name.
  describe('without bookings, when the lost send did arrive', () => {
    const nameless = <T extends { guestName?: string | null; reservationId?: string | null }>(tab: T) =>
      ({ ...tab, guestName: null, reservationId: null })

    async function sendAndLoseTheAnswer(user: ReturnType<typeof userEvent.setup>) {
      h.features = { ordering: true }
      // The mock only takes orders for seated guests: store it for one, then hide the guest.
      const stored = (body: Parameters<typeof h.real.openTab>[1]) =>
        h.real.openTab('loc-1', { ...body, reservationId: 'mockres8' })
      openTab.mockImplementation(async (_loc: string, body: Parameters<typeof h.real.openTab>[1]) => {
        const res = await stored(body)
        return { ...res, tab: nameless(res.tab) }
      })
      openTab.mockImplementationOnce(async (_loc: string, body: Parameters<typeof h.real.openTab>[1]) => {
        await stored(body)
        throw new NetworkError()
      })
      listTabsSpy.mockImplementation(async (...a: Parameters<typeof h.real.listTabs>) => {
        const res = await h.real.listTabs(...a)
        if ('unchanged' in res) return res
        return { ...res, tabs: res.tabs.map(nameless), tables: res.tables.map((t) => ({ ...t, guest: null })) }
      })
      const view = renderAt('/bestallningar/bord/ny?bord=mock-t4')
      await user.click(await screen.findByRole('button', { name: /^Cola, / }))
      await user.click(within(summary()).getByRole('button', { name: /^Skicka/ }))
      await screen.findByText(/Vi når inte Booqy just nu/)
      return view
    }

    async function retrySends(user: ReturnType<typeof userEvent.setup>) {
      await within(summary()).findByText(/Redan skickat/)
      await user.click(within(summary()).getByRole('button', { name: /^Försök igen/ }))
      await waitFor(() => expect(openTab).toHaveBeenCalledTimes(2))
      expect(openTab.mock.calls[1][1].requestId).toBe(openTab.mock.calls[0][1].requestId)
      expect(addItems).not.toHaveBeenCalled()
      await waitFor(() => expect(screen.getByTestId('where').textContent).toMatch(/lagg-till$/))
    }

    it('restoring the draft sends the same request again, never a second ticket', async () => {
      const user = userEvent.setup()
      const first = await sendAndLoseTheAnswer(user)
      first.unmount()
      renderAt('/bestallningar/bord/ny')
      await user.click(await screen.findByRole('button', { name: /Fortsätt där du var/ }))
      await retrySends(user)
    })

    it('staying on the page while the new order shows up keeps the same request', async () => {
      const user = userEvent.setup()
      await sendAndLoseTheAnswer(user)
      window.dispatchEvent(new Event('focus'))
      await retrySends(user)
    })
  })
})
