import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import PersonalPage from './PersonalPage'
import * as users from '../installningar/usersApi'
import type { User } from '../installningar/usersApi'
import { chooseOption } from '../../test/select'
import { ApiError } from '../../shared/api'

let tenant: Record<string, unknown>
vi.mock('../../shared/tenant', () => ({ useTenant: () => ({ tenant }) }))
vi.mock('../../shared/location', () => ({ useLocationId: () => ({ locationId: 'loc-1' }) }))
vi.mock('../auth/useAuth', () => ({ useAuth: () => ({ sub: 'owner-1', groups: ['owner_user'] }) }))
vi.mock('../../shared/AdminTopbar', () => ({
  AdminTopbar: ({ title, actions }: { title: string; actions?: React.ReactNode }) => (
    <header>
      <h1>{title}</h1>
      {actions}
    </header>
  ),
}))
vi.mock('../installningar/usersApi', async (orig) => ({
  ...(await orig<typeof import('../installningar/usersApi')>()),
  listUsers: vi.fn(),
  inviteUser: vi.fn(),
  deactivateUser: vi.fn(),
  deleteUser: vi.fn(),
  resendInvite: vi.fn(),
}))
const toast = vi.fn()
vi.mock('@booqy/brand', async (orig) => ({
  ...(await orig<typeof import('@booqy/brand')>()),
  toast: (...a: unknown[]) => toast(...a),
}))

const LOCATIONS = [
  { locationId: 'loc-1', name: 'Södermalm' },
  { locationId: 'loc-2', name: 'Vasastan' },
]
const OWNER: User = { cognitoSub: 'owner-1', role: 'owner_user', name: 'Olle Ägare', email: 'olle@example.com', phone: '+46701234567', status: 'active' } as User
const ANNA: User = { cognitoSub: 'staff-1', role: 'staff', locationId: 'loc-1', name: 'Anna Servis', email: 'anna@example.com', phone: '+46701234568', status: 'active' } as User
const BO: User = { cognitoSub: 'staff-2', role: 'staff', locationId: 'loc-2', name: 'Bo Kock', email: 'bo@example.com', phone: '+46701234569', status: 'disabled' } as User

function renderPage() {
  return render(
    <MemoryRouter>
      <PersonalPage />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  tenant = { role: 'owner_user', locations: LOCATIONS, entitlements: { features: {} } }
  vi.mocked(users.listUsers).mockResolvedValue([OWNER, ANNA, BO])
})

describe('PersonalPage', () => {
  it('lists the staff with their place and filters by place', async () => {
    renderPage()
    expect(await screen.findByText('Anna Servis')).toBeInTheDocument()
    expect(screen.getByText('Bo Kock')).toBeInTheDocument()
    chooseOption(screen.getByLabelText('Plats'), 'loc-1')
    expect(screen.queryByText('Bo Kock')).not.toBeInTheDocument()
    expect(screen.getByText('Anna Servis')).toBeInTheDocument()
  })

  it('counts everyone in the list, the owner too', async () => {
    renderPage()
    await screen.findByText('Olle Ägare')
    const tile = (label: string) =>
      [...document.querySelectorAll('.stat-tile')].find((t) => t.querySelector('.stat-tile-label')?.textContent === label)
    await waitFor(() => expect(tile('Medarbetare')).toHaveTextContent('3'))
    await waitFor(() => expect(tile('Aktiva')).toHaveTextContent('2'))
    await waitFor(() => expect(tile('Inaktiva')).toHaveTextContent('1'))
  })

  it('never offers actions on the owner themself except editing the profile', async () => {
    renderPage()
    const row = (await screen.findByText('Olle Ägare')).closest('tr') as HTMLElement
    expect(within(row).getByRole('button', { name: 'Redigera' })).toBeInTheDocument()
    expect(within(row).queryByRole('button', { name: 'Ta bort' })).not.toBeInTheDocument()
    expect(within(row).queryByRole('button', { name: 'Inaktivera' })).not.toBeInTheDocument()
  })

  it('asks in the Booqy confirm dialog before removing a staff member', async () => {
    const native = vi.spyOn(window, 'confirm')
    vi.mocked(users.deleteUser).mockResolvedValue(undefined as never)
    renderPage()
    const row = (await screen.findByText('Anna Servis')).closest('tr') as HTMLElement
    fireEvent.click(within(row).getByRole('button', { name: 'Ta bort' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Ta bort Anna Servis?' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Avbryt' }))
    expect(users.deleteUser).not.toHaveBeenCalled()
    fireEvent.click(within(row).getByRole('button', { name: 'Ta bort' }))
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Ta bort' }))
    await waitFor(() => expect(screen.queryByText('Anna Servis')).not.toBeInTheDocument())
    expect(users.deleteUser).toHaveBeenCalledWith('staff-1')
    expect(native).not.toHaveBeenCalled()
  })

  it('Försök igen redoes a failed removal without asking again', async () => {
    vi.mocked(users.deleteUser).mockRejectedValueOnce(new ApiError(500, 'internal_error')).mockResolvedValueOnce(undefined as never)
    renderPage()
    const row = (await screen.findByText('Anna Servis')).closest('tr') as HTMLElement
    fireEvent.click(within(row).getByRole('button', { name: 'Ta bort' }))
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Ta bort' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Försök igen' }))
    await waitFor(() => expect(screen.queryByText('Anna Servis')).not.toBeInTheDocument())
    expect(users.deleteUser).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('deactivates a staff member', async () => {
    vi.mocked(users.deactivateUser).mockResolvedValue({ ...ANNA, status: 'disabled' })
    renderPage()
    const row = (await screen.findByText('Anna Servis')).closest('tr') as HTMLElement
    fireEvent.click(within(row).getByRole('button', { name: 'Inaktivera' }))
    await waitFor(() => expect(within(row).getByText('Inaktiv')).toBeInTheDocument())
    expect(users.deactivateUser).toHaveBeenCalledWith('staff-1')
  })

  it('invites staff to the chosen place', async () => {
    vi.mocked(users.inviteUser).mockResolvedValue({ ...ANNA, cognitoSub: 'staff-3', name: 'Cia Ny', email: 'cia@example.com' })
    renderPage()
    await screen.findByText('Anna Servis')
    fireEvent.click(screen.getByRole('button', { name: /Bjud in personal/ }))
    const dialog = screen.getByRole('dialog', { name: 'Bjud in personal' })
    fireEvent.change(within(dialog).getByLabelText('Namn'), { target: { value: 'Cia Ny' } })
    fireEvent.change(within(dialog).getByLabelText('E-post'), { target: { value: 'cia@example.com' } })
    fireEvent.change(within(dialog).getByLabelText('Telefon'), { target: { value: '+46701234560' } })
    chooseOption(within(dialog).getByLabelText('Plats'), 'loc-2')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Skicka inbjudan' }))
    await waitFor(() => expect(screen.getByText('Cia Ny')).toBeInTheDocument())
    expect(users.inviteUser).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Cia Ny', email: 'cia@example.com', group: 'staff_user', locationId: 'loc-2' }),
    )
  })

  it('opens Redigera when an editable row is clicked, or Enter on it', async () => {
    renderPage()
    fireEvent.click(await screen.findByText('anna@example.com'))
    expect(screen.getByRole('dialog', { name: 'Redigera medarbetare' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Avbryt' }))
    const row = screen.getByText('Bo Kock').closest('tr') as HTMLElement
    expect(row).toHaveAttribute('tabindex', '0')
    fireEvent.keyDown(row, { key: 'Enter' })
    expect(screen.getByRole('dialog', { name: 'Redigera medarbetare' })).toBeInTheDocument()
  })

  it('leaves a row the owner may not edit unclickable (another owner)', async () => {
    const OTHER = { ...OWNER, cognitoSub: 'owner-2', name: 'Ylva Ägare', email: 'ylva@example.com' } as User
    vi.mocked(users.listUsers).mockResolvedValue([OWNER, OTHER, ANNA])
    renderPage()
    const row = (await screen.findByText('Ylva Ägare')).closest('tr') as HTMLElement
    expect(row).not.toHaveClass('person-row')
    expect(row).not.toHaveAttribute('tabindex')
    fireEvent.click(row.querySelector('td') as HTMLElement)
    fireEvent.keyDown(row, { key: 'Enter' })
    expect(screen.queryByRole('dialog', { name: 'Redigera medarbetare' })).not.toBeInTheDocument()
  })

  it('opens the profile picture, not the editor, from the avatar', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Visa profilbilden för Anna Servis' }))
    const box = screen.getByRole('dialog', { name: 'Profilbild: Anna Servis' })
    expect(box.querySelector('.avatar--xl .avatar-initials')?.getAttribute('data-initials')).toBe('AS')
    expect(within(box).getByText('anna@example.com')).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Redigera medarbetare' })).not.toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: /Profilbild/ })).not.toBeInTheDocument()
  })

  it('keeps the row actions to themselves', async () => {
    vi.mocked(users.deactivateUser).mockResolvedValue({ ...ANNA, status: 'disabled' })
    renderPage()
    const row = (await screen.findByText('Anna Servis')).closest('tr') as HTMLElement
    fireEvent.click(within(row).getByRole('button', { name: 'Inaktivera' }))
    await waitFor(() => expect(users.deactivateUser).toHaveBeenCalledWith('staff-1'))
    expect(screen.queryByRole('dialog', { name: 'Redigera medarbetare' })).not.toBeInTheDocument()
  })

  it('toasts and highlights the new row after an invite', async () => {
    vi.mocked(users.inviteUser).mockResolvedValue({ ...ANNA, cognitoSub: 'staff-3', name: 'Cia Ny' })
    renderPage()
    await screen.findByText('Anna Servis')
    fireEvent.click(screen.getByRole('button', { name: /Bjud in personal/ }))
    const dialog = screen.getByRole('dialog', { name: 'Bjud in personal' })
    fireEvent.change(within(dialog).getByLabelText('Namn'), { target: { value: 'Cia Ny' } })
    fireEvent.change(within(dialog).getByLabelText('E-post'), { target: { value: 'cia@example.com' } })
    fireEvent.change(within(dialog).getByLabelText('Telefon'), { target: { value: '+46701234560' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Skicka inbjudan' }))
    await waitFor(() => expect(screen.getByText('Cia Ny').closest('tr')).toHaveClass('person-new'))
    expect(toast).toHaveBeenCalledWith('Inbjudan skickad', { tone: 'success' })
  })

  it('shows Inbjuden and Skicka igen only until the person has logged in', async () => {
    vi.mocked(users.resendInvite).mockResolvedValue(undefined)
    vi.mocked(users.listUsers).mockResolvedValue([OWNER, { ...ANNA, invited: true }, BO])
    renderPage()
    const row = (await screen.findByText('Anna Servis')).closest('tr') as HTMLElement
    expect(within(row).getByText('Inbjuden')).toBeInTheDocument()
    fireEvent.click(within(row).getByRole('button', { name: 'Skicka igen' }))
    await waitFor(() => expect(users.resendInvite).toHaveBeenCalledWith('staff-1'))
    expect(screen.getAllByRole('button', { name: 'Skicka igen' })).toHaveLength(1)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('shows both error buttons and no zeros when the list fails, and reloads', async () => {
    vi.mocked(users.listUsers).mockRejectedValueOnce(new ApiError(500, 'internal_error', { code: 'internal_error' }))
    renderPage()
    const retry = await screen.findByRole('button', { name: 'Försök igen' })
    expect(screen.getByRole('button', { name: 'Rapportera till Booqy' })).toBeInTheDocument()
    const figures = screen.getByRole('region', { name: 'Personalens siffror' })
    expect(within(figures).getAllByText('-')).toHaveLength(3)
    expect(screen.queryByRole('columnheader')).toBeNull()
    fireEvent.click(retry)
    expect(await screen.findByText('Anna Servis')).toBeInTheDocument()
  })

  it('shows staff a note and never loads the list', () => {
    tenant = { role: 'staff_user', locations: LOCATIONS, entitlements: { features: {} } }
    renderPage()
    expect(screen.getByText(/Be ägaren om behörighet/)).toBeInTheDocument()
    expect(users.listUsers).not.toHaveBeenCalled()
  })
})
