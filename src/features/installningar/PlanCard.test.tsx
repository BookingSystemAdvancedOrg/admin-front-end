import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TenantBilling } from '../../shared/tenant'
import { MemoryRouter } from 'react-router-dom'
import { PlanCard, planLabel, svDate, svKr } from './PlanCard'

const api = vi.hoisted(() => ({ getBooqyBilling: vi.fn(), createCardSession: vi.fn() }))
vi.mock('./billingApi', () => api)

const noCard: TenantBilling = {
  customer: true, hasCard: false, cardBrand: null, cardLast4: null,
  collection: 'invoice', preference: 'card', daysUntilDue: 10, pastDue: false,
}

beforeEach(() => {
  vi.clearAllMocks()
  api.getBooqyBilling.mockResolvedValue({ billing: noCard, invoices: [] })
})

describe('PlanCard', () => {
  it('shows a limited free period with its last day', () => {
    render(<PlanCard tenant={{ planId: 'free', free: { until: '2027-02-14' } }} />)
    expect(screen.getByText('Gratis till 14 februari 2027')).toBeInTheDocument()
    expect(screen.getByText('Gratis · SMS ingår')).toBeInTheDocument()
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('shows Gratis without an end date, and paid plans by name', () => {
    expect(planLabel({ planId: 'free', free: { until: null } })).toBe('Gratis')
    expect(planLabel({ planId: 'free' })).toBe('Gratis')
    expect(planLabel({ planId: 'starter' })).toBe('Bas')
    expect(planLabel({ planId: 'growth', free: null })).toBe('Pro')
    expect(planLabel({ planId: 'plus' })).toBe('Plus')
    expect(planLabel({ planId: null })).toBe('Inget abonnemang')
    render(<PlanCard tenant={{ planId: 'growth' }} />)
    expect(screen.getByText(/SMS ingår/)).toBeInTheDocument()
  })

  it('writes Swedish dates and amounts without a time zone shift', () => {
    expect(svDate('2027-01-01')).toBe('1 januari 2027')
    expect(svDate('2026-12-31T23:00:00Z')).toBe('31 december 2026')
    expect(svKr(1237.5)).toMatch(/^1\s237,50 kr$/)
    expect(svKr(990)).toMatch(/^990 kr$/)
  })

  it('asks the owner to add a card and opens Stripe', async () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign, search: '' })
    api.createCardSession.mockResolvedValue({ url: 'https://checkout.stripe.com/c/cs_1' })
    const user = userEvent.setup()
    render(<PlanCard tenant={{ planId: 'starter', role: 'owner_user', billing: noCard }} />)
    expect(screen.queryByText(/Utan kort skickas fakturan/)).toBeNull()
    await user.click(screen.getByRole('button', { name: /Betalning/ }))
    expect(screen.getByText(/Lägg till kort så dras månadsavgiften automatiskt. Utan kort skickas fakturan med 10 dagars betalningstid./))
      .toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.getByText('Inget kort sparat')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Lägg till kort' }))
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://checkout.stripe.com/c/cs_1'))
    expect(await screen.findByText('Inga obetalda fakturor.')).toBeInTheDocument()
    vi.unstubAllGlobals()
  })

  it('shows the card that is charged and the overdue invoice with its payment link', async () => {
    api.getBooqyBilling.mockResolvedValue({
      billing: noCard,
      invoices: [{ number: 'F-0007', amountDueSek: 1237.5, dueDate: '2026-11-10', overdue: true, collection: 'card',
                   url: 'https://invoice.stripe.com/i/7', description: null }],
    })
    render(<PlanCard tenant={{ planId: 'starter', role: 'owner_user', billing: {
      ...noCard, hasCard: true, cardBrand: 'visa', cardLast4: '4242', collection: 'card', daysUntilDue: null } }} />)
    expect(screen.getByText('Dras automatiskt från kortet (VISA som slutar på 4242)')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Byt kort' })).toBeInTheDocument()
    expect(screen.queryByText(/Lägg till kort så dras/)).toBeNull()
    expect(await screen.findByText('Försenad')).toBeInTheDocument()
    expect(screen.getByText(/Faktura F-0007 · förföll 10 november 2026/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Betala' })).toHaveAttribute('href', 'https://invoice.stripe.com/i/7')
  })

  it('tells the owner to contact Booqy before the agreement exists, and staff see the plan only', async () => {
    const user = userEvent.setup()
    const { ApiError } = await import('../../shared/api')
    api.createCardSession.mockRejectedValue(new ApiError(409, 'no_billing_customer', { code: 'no_billing_customer' }))
    const { unmount } = render(<PlanCard tenant={{ planId: 'starter', role: 'owner_user', billing: noCard }} />)
    await user.click(screen.getByRole('button', { name: 'Lägg till kort' }))
    expect(await screen.findByText(/Booqy har inte startat ert avtal än/)).toBeInTheDocument()
    unmount()
    render(<PlanCard tenant={{ planId: 'starter', role: 'staff_user', billing: null }} />)
    expect(screen.queryByRole('button')).toBeNull()
  })
})

describe('PlanCard pris och fakturor', () => {
  const entitlements = { maxLocations: 1, features: { reservations: true, ordering: true, catering: false } }
  const paidCard = { ...noCard, priceSek: 4695 }

  it('shows the monthly price from the API, what is included and no Byt plan', async () => {
    render(<PlanCard tenant={{ planId: 'plus', role: 'owner_user', billing: paidCard, entitlements }} />)
    expect(screen.getByText(/4\s695 kr\/mån/)).toBeInTheDocument()
    expect(screen.getByText('exkl. moms')).toBeInTheDocument()
    expect(screen.getByText('Bokningar')).toBeInTheDocument()
    expect(screen.queryByText('Catering')).toBeNull()
    expect(screen.queryByText(/Byt plan/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Lägg till kort' })).toBeInTheDocument()
    expect(await screen.findByText('Inga obetalda fakturor.')).toBeInTheDocument()
  })

  it('free without a customer: no price, no Betalning, no Fakturor', () => {
    render(<PlanCard tenant={{ planId: 'free', role: 'owner_user', billing: { ...paidCard, customer: false } }} />)
    expect(screen.queryByText(/kr\/mån/)).toBeNull()
    expect(screen.queryByText('Betalning')).toBeNull()
    expect(screen.queryByText('Fakturor')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
    expect(api.getBooqyBilling).not.toHaveBeenCalled()
  })

  it('free with a customer: Betalning and Fakturor, no price and no push for a card', async () => {
    render(<PlanCard tenant={{ planId: 'free', role: 'owner_user', billing: paidCard }} />)
    expect(screen.queryByText(/kr\/mån/)).toBeNull()
    expect(screen.getByText('Betalning')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Lägg till kort' })).not.toHaveClass('primary')
    expect(await screen.findByText('Fakturor')).toBeInTheDocument()
  })

  it('lists the paid invoices with Kvitto, at most 12', async () => {
    const paid = Array.from({ length: 13 }, (_, i) => ({ number: `B-${i}`, amountSek: 100, date: '2026-10-01', url: `https://invoice.stripe.com/p/${i}` }))
    api.getBooqyBilling.mockResolvedValue({ billing: paidCard, invoices: [], paid })
    render(<PlanCard tenant={{ planId: 'plus', role: 'owner_user', billing: paidCard }} />)
    expect(await screen.findAllByRole('link', { name: 'Kvitto' })).toHaveLength(12)
  })

  it('staff see no price', () => {
    render(<PlanCard tenant={{ planId: 'plus', role: 'staff_user', billing: paidCard }} />)
    expect(screen.queryByText(/kr\/mån/)).toBeNull()
  })
})

describe('PlanCard SMS i månaden', () => {
  const usage = (used: number, limit = 300) => ({ month: '2026-12', used, limit, fellBack: 0, resetsOn: '2027-01-01' })
  const show = (used: number) =>
    render(<MemoryRouter><PlanCard tenant={{ planId: 'growth', smsUsage: usage(used) }} /></MemoryRouter>)

  it('shows used and limit without a notice below 80 %', () => {
    show(239)
    expect(screen.getByText('SMS i månaden')).toBeInTheDocument()
    expect(screen.getByText(/239/)).toBeInTheDocument()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('warns at 80 % and says guests get e-mail at 100 %, without a link to where you already are', () => {
    const first = show(240)
    expect(screen.getByRole('status')).toHaveTextContent('Nästan slut på SMS i månaden.')
    first.unmount()
    show(300)
    expect(screen.getByRole('status')).toHaveTextContent('Gästmeddelanden går med e-post till den 1:a')
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('shows nothing when the API sends no usage', () => {
    render(<MemoryRouter><PlanCard tenant={{ planId: 'starter' }} /></MemoryRouter>)
    expect(screen.queryByText('SMS i månaden')).toBeNull()
  })
})
