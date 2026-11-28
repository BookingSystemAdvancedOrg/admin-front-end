import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../shared/api'
import { BokforingCard } from './BokforingCard'
import type { AccountingSettings } from './accountingApi'
import { chooseOption } from '../../test/select'

const defaults = {
  sales25: '3001', sales12: '3002', sales6: '3003', vat25: '2611', vat12: '2621', vat6: '2631',
  stripe: '1580', bank: '1930', receivables: '1510', advances: '2420', cardFees: '6570',
  tips: '2890', refundsOwed: '2890', unclassified: '2999', rounding: '3740',
}
const settings: AccountingSettings = {
  accounts: { ...defaults, stripe: '1581' }, defaults, names: { ...defaults, stripe: 'Fordringar för kontokort' },
  series: 'B', fiscalYearStartMonth: 1, costCenter: 'SODER', defaultCostCenter: 'LOC1', version: 3,
}

const saveAccounting = vi.fn()
const exportAccounting = vi.fn()
const saveFile = vi.fn()
vi.mock('./accountingApi', async (orig) => ({
  ...(await orig<typeof import('./accountingApi')>()),
  getAccounting: async () => structuredClone(settings),
  saveAccounting: (...args: unknown[]) => saveAccounting(...args),
  exportAccounting: (...args: unknown[]) => exportAccounting(...args),
  saveFile: (...args: unknown[]) => saveFile(...args),
}))

describe('BokforingCard', () => {
  beforeEach(() => {
    saveAccounting.mockReset().mockImplementation(async (_id, body) => ({ ...settings, ...body, version: 4 }))
    exportAccounting.mockReset().mockResolvedValue({
      from: '2026-09-01', to: '2026-09-30', format: 'sie', filename: 'booqy-roma-2026-09-01-2026-09-30.se',
      mediaType: 'application/octet-stream', content: '',
      summary: { days: 30, bookedDays: 2, verifications: 6, sales: 1234500, vat: 148140, balanced: true,
        locations: [{ locationId: 'loc-1', name: 'Söder' }, { locationId: 'loc-2', name: 'Kungsholmen' }],
        warnings: [{ date: '2026-09-12', text: 'Stripe visar 10,00 kr i kortbetalningar.' }] },
    })
    saveFile.mockReset()
  })

  it('downloads a month as a SIE file and shows the summary and warnings', async () => {
    const user = userEvent.setup()
    render(<BokforingCard locationId="loc-1" />)
    const period = screen.getByLabelText('Period')
    const lastMonth = (period as HTMLSelectElement).value
    await user.click(screen.getByRole('button', { name: 'Ladda ner SIE-fil' }))
    const [y, m] = lastMonth.split('-').map(Number)
    const lastDay = new Date(y, m, 0).getDate()
    expect(exportAccounting).toHaveBeenCalledWith('loc-1', `${lastMonth}-01`, `${lastMonth}-${lastDay}`, 'sie')
    expect(saveFile).toHaveBeenCalled()
    const result = await screen.findByText('booqy-roma-2026-09-01-2026-09-30.se')
    const box = result.closest('.bokforing-result') as HTMLElement
    expect(within(box).getByText('12 345,00 kr')).toBeInTheDocument()
    expect(within(box).getByText('Stripe visar 10,00 kr i kortbetalningar.')).toBeInTheDocument()
    expect(within(box).getByText(/filen gäller Söder och Kungsholmen/)).toBeInTheDocument()
    expect(within(box).getByText('6 (2 av 30 dagar)')).toBeInTheDocument()
  })

  it('exports a custom period as CSV and refuses a backwards range', async () => {
    const user = userEvent.setup()
    render(<BokforingCard locationId="loc-1" />)
    await chooseOption(screen.getByLabelText('Period'), 'egen')
    await chooseOption(screen.getByLabelText('Filformat'), 'csv')
    const from = screen.getByLabelText('Från och med')
    const to = screen.getByLabelText('Till och med')
    await user.clear(from)
    await user.type(from, '10102026')
    await user.clear(to)
    await user.type(to, '01102026')
    expect(screen.getByRole('button', { name: 'Ladda ner CSV-fil' })).toBeDisabled()
    await user.clear(to)
    await user.type(to, '20102026')
    await user.click(screen.getByRole('button', { name: 'Ladda ner CSV-fil' }))
    expect(exportAccounting).toHaveBeenCalledWith('loc-1', '2026-10-10', '2026-10-20', 'csv')
  })

  it('validates four digits, saves and resets to the BAS defaults', async () => {
    const user = userEvent.setup()
    render(<BokforingCard locationId="loc-1" />)
    const stripe = await screen.findByLabelText(/Stripe-avräkning/)
    expect(stripe).toHaveValue('1581')
    expect(screen.getByText('Standard 1580')).toBeInTheDocument()
    await user.clear(stripe)
    await user.type(stripe, '15a')
    expect(stripe).toHaveValue('15')
    await user.click(screen.getByRole('button', { name: 'Spara' }))
    expect(screen.getByText('Kontot ska vara fyra siffror från 1000 till 8999, till exempel 3001.')).toBeInTheDocument()
    expect(saveAccounting).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Återställ standardkonton' }))
    expect(stripe).toHaveValue('1580')
    await user.click(screen.getByRole('button', { name: 'Spara' }))
    expect(saveAccounting).toHaveBeenCalledWith('loc-1', {
      accounts: defaults, series: 'B', fiscalYearStartMonth: 1, costCenter: 'SODER', version: 3,
    })
    expect(await screen.findByText('Sparat.')).toBeInTheDocument()
  })

  it('lists the catering accounts only with catering in the plan, and keeps them on save', async () => {
    const user = userEvent.setup()
    const first = render(<BokforingCard locationId="loc-1" />)
    await screen.findByLabelText(/Stripe-avräkning/)
    expect(screen.queryByLabelText(/Kundfordringar/)).toBeNull()
    expect(screen.queryByLabelText(/Förskott från kunder/)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Återställ standardkonton' }))
    await user.click(screen.getByRole('button', { name: 'Spara' }))
    expect(saveAccounting).toHaveBeenCalledWith('loc-1', expect.objectContaining({ accounts: defaults }))
    first.unmount()
    render(<BokforingCard locationId="loc-1" catering />)
    expect(await screen.findByLabelText(/Kundfordringar \(cateringfakturor\)/)).toBeInTheDocument()
    expect(screen.getByLabelText(/Förskott från kunder \(catering\)/)).toBeInTheDocument()
  })

  it('explains a Stripe refusal in Swedish', async () => {
    exportAccounting.mockRejectedValue(new ApiError(502, 'stripe_refused'))
    const user = userEvent.setup()
    render(<BokforingCard locationId="loc-1" />)
    await user.click(screen.getByRole('button', { name: 'Ladda ner SIE-fil' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Stripe ville inte visa')
  })
})

describe('BokforingCard cost centre', () => {
  it('upper-cases the code and refuses an empty one', async () => {
    const user = userEvent.setup()
    saveAccounting.mockReset().mockImplementation(async (_id, body) => ({ ...settings, ...body, version: 4 }))
    render(<BokforingCard locationId="loc-1" />)
    const field = await screen.findByLabelText('Kostnadsställe')
    expect(field).toHaveValue('SODER')
    await user.clear(field)
    expect(screen.getByText(/högst tio stora bokstäver/)).toBeInTheDocument()
    await user.type(field, 'kung-1')
    expect(field).toHaveValue('KUNG1')
    await user.click(screen.getByRole('button', { name: 'Spara' }))
    expect(saveAccounting).toHaveBeenCalledWith('loc-1', expect.objectContaining({ costCenter: 'KUNG1' }))
  })
})
