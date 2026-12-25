import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { StaffModal } from './StaffModal'
import type { User } from './usersApi'
import { chooseOption, optionTexts } from '../../test/select'

const LOCATIONS = [
  { locationId: 'loc-1', name: 'Hagastan' },
  { locationId: 'loc-2', name: 'Södermalm' },
]

const existingStaff: User = {
  cognitoSub: 'sub-1',
  role: 'staff',
  locationId: 'loc-2',
  name: 'Erik Lindqvist',
  email: 'erik@kallarestaurang.se',
  phone: '+46701234567',
  status: 'active',
  createdBy: 'sub-owner',
  createdAt: '2026-01-01T00:00:00Z',
}

async function fillValidInvite(user: ReturnType<typeof userEvent.setup>) {
  // userEvent.type simulates real keystrokes sequentially on one shared
  // session - running these concurrently via Promise.all interleaves
  // characters across fields, so they must be awaited one at a time.
  await user.type(screen.getByLabelText('Namn'), 'Ny Person')
  await user.type(screen.getByLabelText('E-post'), 'ny@kallarestaurang.se')
  await user.type(screen.getByLabelText('Telefon'), '+46709999999')
}

function renderInvite(overrides: Partial<Parameters<typeof StaffModal>[0]> = {}) {
  const props = {
    title: 'Bjud in personal',
    initial: null,
    callerGroups: ['owner_user'],
    lockRole: false,
    locations: LOCATIONS,
    defaultLocationId: 'loc-1',
    onSave: vi.fn().mockResolvedValue(undefined),
    onCancel: vi.fn(),
    ...overrides,
  }
  render(<StaffModal {...props} />)
  return props
}

describe('StaffModal - invite mode', () => {
  it('lets an owner invite staff only (owners are added by the platform)', () => {
    renderInvite()
    const roleSelect = screen.getByRole('combobox', { name: 'Roll' })
    // Bara ett val, och det går inte att ändra.
    expect(roleSelect).toHaveTextContent('Personal')
    expect(roleSelect).toBeDisabled()
  })

  it('picks the location by name, defaulting to the one selected in the app', () => {
    renderInvite()
    const locationSelect = screen.getByRole('combobox', { name: 'Plats' })
    expect(optionTexts(locationSelect)).toEqual([
      'Hagastan',
      'Södermalm',
    ])
    expect(locationSelect).toHaveValue('loc-1')
    // Ingen intern UUID visas för användaren.
    expect(screen.queryByText(/Plats-ID/)).not.toBeInTheDocument()
  })

  it('calls onSave with the exact form shape on submit', async () => {
    const user = userEvent.setup()
    const { onSave } = renderInvite()
    await fillValidInvite(user)
    await chooseOption(screen.getByLabelText('Plats'), 'Södermalm')
    await user.click(screen.getByRole('button', { name: 'Skicka inbjudan' }))

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        name: 'Ny Person',
        email: 'ny@kallarestaurang.se',
        phone: '+46709999999',
        group: 'staff_user',
        locationId: 'loc-2',
      }),
    )
  })

  it('blocks submit when the restaurant has no location yet', async () => {
    const user = userEvent.setup()
    const { onSave } = renderInvite({ locations: [], defaultLocationId: undefined })
    await fillValidInvite(user)

    expect(screen.getByLabelText('Plats')).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Skicka inbjudan' }))
    expect(screen.getByText('Välj vilken plats personalen ska jobba på.')).toBeInTheDocument()
    expect(onSave).not.toHaveBeenCalled()
  })

  it('names every gap on an empty submit, and drops each text when it is filled in', async () => {
    const user = userEvent.setup()
    const { onSave } = renderInvite({ locations: [], defaultLocationId: undefined })
    const send = screen.getByRole('button', { name: 'Skicka inbjudan' })
    expect(send).toBeEnabled()
    await user.click(send)
    expect(screen.getByText('Skriv ett namn.')).toBeInTheDocument()
    expect(screen.getByText(/Skriv en e-postadress/)).toBeInTheDocument()
    expect(screen.getByText(/Skriv ett telefonnummer/)).toBeInTheDocument()
    expect(screen.getByText('Välj vilken plats personalen ska jobba på.')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByLabelText('Namn')).toHaveFocus())
    expect(onSave).not.toHaveBeenCalled()
    await user.type(screen.getByLabelText('Namn'), 'Eva')
    expect(screen.queryByText('Skriv ett namn.')).toBeNull()
  })

  it('says Skickar… while the invitation is sent, and shows a server fault under its field', async () => {
    const user = userEvent.setup()
    let fail: (e: unknown) => void = () => {}
    renderInvite({ onSave: vi.fn(() => new Promise<void>((_, reject) => { fail = reject })) })
    await fillValidInvite(user)
    await user.click(screen.getByRole('button', { name: 'Skicka inbjudan' }))
    expect(screen.getByRole('button', { name: 'Skickar…' })).toBeDisabled()
    fail(Object.assign(new Error('Det finns redan en användare med den e-postadressen.'), { field: 'email' }))
    expect(await screen.findByText(/redan en användare/)).toHaveClass('field-error')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('asks before Avbryt throws typed changes away', async () => {
    const user = userEvent.setup()
    const { onCancel } = renderInvite()
    await user.type(screen.getByLabelText('Namn'), 'Eva')
    await user.click(screen.getByRole('button', { name: 'Avbryt' }))
    expect(await screen.findByText('Släng ändringarna?')).toBeInTheDocument()
    expect(onCancel).not.toHaveBeenCalled()
  })

  it('rejects an invalid phone number and blocks submit', async () => {
    const user = userEvent.setup()
    const { onSave } = renderInvite()
    await user.type(screen.getByLabelText('Namn'), 'Ny Person')
    await user.type(screen.getByLabelText('E-post'), 'ny@kallarestaurang.se')
    await user.type(screen.getByLabelText('Telefon'), '070') // far too short
    await user.click(screen.getByRole('button', { name: 'Skicka inbjudan' }))

    expect(screen.getByLabelText('Telefon')).toHaveAttribute('aria-invalid', 'true')
    expect(onSave).not.toHaveBeenCalled()
  })

  it('accepts a national number - the field turns it into +46', async () => {
    const user = userEvent.setup()
    renderInvite()
    await user.type(screen.getByLabelText('Namn'), 'Ny Person')
    await user.type(screen.getByLabelText('E-post'), 'ny@kallarestaurang.se')
    await user.type(screen.getByLabelText('Telefon'), '0709999999')

    expect(screen.getByLabelText('Telefon')).toHaveValue('+46 70 999 99 99')
    expect(screen.getByRole('button', { name: 'Skicka inbjudan' })).toBeEnabled()
  })

  it('shows the server error message when onSave rejects', async () => {
    const user = userEvent.setup()
    renderInvite({ onSave: vi.fn().mockRejectedValue(new Error('E-postadressen finns redan.')) })
    await fillValidInvite(user)
    await user.click(screen.getByRole('button', { name: 'Skicka inbjudan' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('E-postadressen finns redan.')
  })

  it('calls onCancel on Escape', async () => {
    const user = userEvent.setup()
    const { onCancel } = renderInvite()
    await user.keyboard('{Escape}')
    expect(onCancel).toHaveBeenCalled()
  })
})

describe('StaffModal - edit mode', () => {
  it('prefills fields and keeps the user on their own location', () => {
    renderInvite({ title: 'Redigera användare', initial: existingStaff })
    expect(screen.getByLabelText('Namn')).toHaveValue('Erik Lindqvist')
    expect(screen.getByLabelText('E-post')).toHaveValue('erik@kallarestaurang.se')
    expect(screen.getByLabelText('Plats')).toHaveValue('loc-2')
  })

  it('enables Spara ändringar only while something differs from the opened values', async () => {
    const user = userEvent.setup()
    renderInvite({ title: 'Redigera användare', initial: existingStaff })
    const save = screen.getByRole('button', { name: 'Spara ändringar' })
    expect(save).toBeDisabled()
    await user.type(screen.getByLabelText('Namn'), 'x')
    expect(save).toBeEnabled()
    await user.type(screen.getByLabelText('Namn'), '{Backspace}')
    expect(save).toBeDisabled()
  })

  it('moves a user whose location was deleted to the selected one', () => {
    renderInvite({
      title: 'Redigera användare',
      initial: { ...existingStaff, locationId: 'loc-deleted' },
    })
    expect(screen.getByLabelText('Plats')).toHaveValue('loc-1')
    // The move is a change: it can be saved straight away.
    expect(screen.getByRole('button', { name: 'Spara ändringar' })).toBeEnabled()
  })

  it('disables the role select when lockRole is set', () => {
    renderInvite({ title: 'Redigera användare', initial: existingStaff, lockRole: true })
    expect(screen.getByLabelText('Roll')).toBeDisabled()
    expect(screen.getByText('Du kan inte ändra din egen roll.')).toBeInTheDocument()
  })
})

describe('StaffModal - closing by mistake', () => {
  it('asks before Escape throws typed changes away, and takes focus', async () => {
    const onCancel = vi.fn()
    renderInvite({ onCancel })
    expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement)
    fireEvent.change(screen.getByLabelText('Namn'), { target: { value: 'Eva Ek' } })
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(await screen.findByText('Släng ändringarna?')).toBeInTheDocument()
    expect(onCancel).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Släng' }))
    await waitFor(() => expect(onCancel).toHaveBeenCalledTimes(1))
  })

  it('closes at once when nothing changed', () => {
    const onCancel = vi.fn()
    renderInvite({ onCancel })
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onCancel).toHaveBeenCalledTimes(1)
  })
})
