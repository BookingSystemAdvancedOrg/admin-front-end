import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { sampleInsights } from '../statistik/insightsSample'
import type { Filters } from '../statistik/insights'
import { MonthCard } from './MonthCard'

vi.mock('../../shared/api', async (orig) => ({ ...(await orig<typeof import('../../shared/api')>()), isApiConfigured: () => true }))
const fetchInsights = vi.fn()
vi.mock('../statistik/insightsApi', () => ({ fetchInsights: (...a: unknown[]) => fetchInsights(...a) }))

const TODAY = '2026-11-28'

/** Månaden med bara gammal beställningsdata (beställning har stängts av), ingen omsättning. */
function oldOrdersOnly() {
  const r = sampleInsights({ preset: 'month', from: '2026-11-01', to: TODAY, locationId: 'loc-1', service: 'all', channel: 'all', compare: 'previous' } as Filters, TODAY, true)
  return { ...r, current: { ...r.current, bookings: 0, cancelled: 0, revenue: 0, orders: 4 } }
}

function renderCard(props: Partial<Parameters<typeof MonthCard>[0]>) {
  return render(
    <MemoryRouter>
      <MonthCard locationId="loc-1" today={TODAY} sample={false} showRevenue {...props} />
    </MemoryRouter>,
  )
}

beforeEach(() => fetchInsights.mockReset().mockResolvedValue(oldOrdersOnly()))

describe('MonthCard errors', () => {
  it('a failed month says who acts and offers Försök igen, which fetches again', async () => {
    fetchInsights.mockReset().mockRejectedValueOnce(new Error('boom')).mockResolvedValue(oldOrdersOnly())
    renderCard({ showBookings: false, showOrders: true })
    const retry = await screen.findByRole('button', { name: /Försök igen/ })
    fireEvent.click(retry)
    expect(await screen.findByText('Beställningar')).toBeInTheDocument()
    expect(fetchInsights).toHaveBeenCalledTimes(2)
  })
})

describe('MonthCard follows the plan', () => {
  it('catering only: empty month talks about revenue, not orders, and ignores old order counts', async () => {
    renderCard({ showBookings: false, showOrders: false })
    expect(await screen.findByText('Ingen omsättning än i november.')).toBeInTheDocument()
    expect(screen.queryByText(/beställning/i)).toBeNull()
  })

  it('bookings without ordering: empty text names only bookings', async () => {
    renderCard({ showBookings: true, showOrders: false, showRevenue: false })
    expect(await screen.findByText(/^Inga bokningar än i november\./)).toBeInTheDocument()
  })

  it('ordering on: the old orders count, so the month is not empty', async () => {
    renderCard({ showBookings: false, showOrders: true })
    expect(await screen.findByText('Beställningar')).toBeInTheDocument()
    expect(screen.queryByText(/än i november/)).toBeNull()
  })
})
