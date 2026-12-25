import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CampaignsTab } from './CampaignsTab'
import * as api from './marketingApi'

vi.mock('../../shared/tenant', () => ({ useTenant: () => ({ tenant: { role: 'owner_user' }, locationId: 'loc-1' }) }))
vi.mock('./marketingApi', async (orig) => ({
  ...(await orig<typeof import('./marketingApi')>()),
  listCampaigns: vi.fn(), listTemplates: vi.fn(),
}))

describe('a stopped campaign (status paused)', () => {
  it.each([
    ['segment_unavailable', /Segmentet har gått ut/],
    ['tenant_inactive', /inte aktivt/],
    [undefined, /skickades inte klart/],
  ])('shows the status, what to do and Stoppa utskicket (%s)', async (pausedReason, text) => {
    vi.mocked(api.listTemplates).mockResolvedValue([])
    vi.mocked(api.listCampaigns).mockResolvedValue([{ campaignId: 'c1', name: 'Vår', templateId: 't', subject: null,
      audience: { type: 'all' }, status: 'paused', pausedReason, scheduledAt: null, startedAt: null, sentAt: null,
      finishedAt: null, createdAt: '', updatedAt: '', stats: null } as unknown as api.Campaign])
    render(<CampaignsTab onOpen={() => {}} />)
    expect(await screen.findByText('Stoppad')).toBeInTheDocument()
    expect(screen.getByText(text)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Åtgärder' }))
    expect(screen.getByRole('button', { name: 'Stoppa utskicket' })).toBeInTheDocument()
  })

  it('keeps Fortsätt in sight on a campaign paused by the daily limit', async () => {
    vi.mocked(api.listTemplates).mockResolvedValue([])
    vi.mocked(api.listCampaigns).mockResolvedValue([{ campaignId: 'c1', name: 'Vår', templateId: 't', subject: null,
      audience: { type: 'all' }, status: 'paused_limit', scheduledAt: null, startedAt: null, sentAt: null,
      finishedAt: null, createdAt: '', updatedAt: '', stats: null } as unknown as api.Campaign])
    render(<CampaignsTab onOpen={() => {}} />)
    expect(await screen.findByRole('button', { name: 'Fortsätt' })).toBeInTheDocument()
  })
})
