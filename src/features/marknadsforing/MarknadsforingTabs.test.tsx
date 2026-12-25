import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import MarknadsforingPage from './MarknadsforingPage'
import { openOptions } from '../../test/select'

let tenant: Record<string, unknown>
vi.mock('../../shared/tenant', () => ({ useTenant: () => ({ tenant, locationId: 'loc-1' }) }))
vi.mock('../../shared/AdminTopbar', () => ({ AdminTopbar: ({ title }: { title: string }) => <h1>{title}</h1> }))
vi.mock('./OverviewTab', () => ({ OverviewTab: () => null }))
vi.mock('../meta-ads/AnnonserTab', () => ({ default: () => <p>Annonsfliken</p> }))

const owner = (features: Record<string, boolean>, role = 'owner_user') => {
  tenant = { role, primaryDomain: null, locations: [], entitlements: { maxLocations: null, features } }
}

describe('MarknadsforingPage feature tabs', () => {
  it('shows a tenant with only metaAds the Annonser tab alone, opened by default', async () => {
    owner({ metaAds: true })
    render(<MemoryRouter><MarknadsforingPage /></MemoryRouter>)
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Annonser'])
    expect(screen.getByRole('tab', { name: 'Annonser' })).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByText('Annonsfliken')).toBeInTheDocument()
  })

  it('orders the tabs by group, the same in the phone list, and hides empty groups', () => {
    owner({ marketing: true, metaAds: true, socialPosting: true })
    render(<MemoryRouter><MarknadsforingPage /></MemoryRouter>)
    const names = ['Översikt', 'Kampanjer', 'Mallar', 'Mottagare', 'Välkomsterbjudande', 'Länkar och QR', 'Inlägg', 'Annonser']
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(names)
    const list = openOptions(screen.getByRole('combobox', { name: 'Del av marknadsföringen' }))
    expect(within(list).getAllByRole('option').map((o) => o.textContent)).toEqual(names)
    expect(within(list).getByText('Google och sociala medier')).toBeInTheDocument()
  })

  it('keeps Annonser as the default without the marketing feature', () => {
    owner({ metaAds: true, socialPosting: true })
    render(<MemoryRouter><MarknadsforingPage /></MemoryRouter>)
    expect(screen.getByRole('tab', { name: 'Annonser' })).toHaveAttribute('aria-selected', 'true')
    expect(openOptions(screen.getByRole('combobox', { name: 'Del av marknadsföringen' }))).not.toHaveTextContent('Utskick')
  })

  it('keeps the guard for staff and for a plan without any of the four', () => {
    owner({ metaAds: true }, 'staff_user')
    const { unmount } = render(<MemoryRouter><MarknadsforingPage /></MemoryRouter>)
    expect(screen.getByText(/Be ägaren om behörighet/)).toBeInTheDocument()
    unmount()
    owner({ giftCards: true })
    render(<MemoryRouter><MarknadsforingPage /></MemoryRouter>)
    expect(screen.getByRole('heading', { name: 'Ingår inte i er plan' })).toBeInTheDocument()
  })
})
