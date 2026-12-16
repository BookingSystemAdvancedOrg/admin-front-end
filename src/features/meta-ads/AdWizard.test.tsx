import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import AdWizard from './AdWizard'
import { listMenuItems } from '../meny/menuApi'

vi.mock('../meny/menuApi', () => ({
  listMenuItems: vi.fn(),
  menuImageUrl: () => null,
}))
vi.mock('../meny/schedule', () => ({ effectiveActive: () => true }))

beforeEach(() => vi.clearAllMocks())

describe('AdWizard', () => {
  it('offers Försök igen on a network failure and reloads the dishes', async () => {
    // A TypeError is how fetch reports a dropped connection: the user's own network, not Booqys fault.
    vi.mocked(listMenuItems).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue([])
    render(<AdWizard locationId="loc-1" onClose={() => {}} onCreated={() => {}} />)
    expect(await screen.findByText(/wifi eller mobildata/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Försök igen/ }))
    await waitFor(() => expect(listMenuItems).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByText(/wifi eller mobildata/)).not.toBeInTheDocument())
  })
})
