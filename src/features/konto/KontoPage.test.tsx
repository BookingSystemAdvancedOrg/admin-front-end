import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../shared/api'
import KontoPage from './KontoPage'

const api = vi.hoisted(() => ({ getTwoStep: vi.fn(), startTwoStep: vi.fn(), verifyTwoStep: vi.fn(), turnOffTwoStep: vi.fn() }))
vi.mock('./twoStepApi', () => api)
vi.mock('../../shared/AdminTopbar', () => ({ AdminTopbar: ({ title }: { title: string }) => <h1>{title}</h1> }))
vi.mock('../auth/useAuth', () => ({ useAuth: () => ({ email: 'anna@roma.se' }) }))
const toDataURL = vi.hoisted(() => vi.fn(async () => 'data:image/png;base64,QR'))
vi.mock('qrcode', () => ({ default: { toDataURL } }))

const URI = 'otpauth://totp/Booqy:anna%40roma.se?secret=ABCDEFGHIJKLMNOP&issuer=Booqy'
const serverError = (status: number, message: string, code: string) => new ApiError(status, message, { code, fromServer: true })
const show = () => render(<MemoryRouter><KontoPage /></MemoryRouter>)
const toggle = () => screen.findByRole('switch', { name: 'Tvåstegsinloggning' })

beforeEach(() => {
  vi.clearAllMocks()
  api.getTwoStep.mockResolvedValue(false)
  api.startTwoStep.mockResolvedValue({ secret: 'ABCDEFGHIJKLMNOP', otpauthUri: URI })
})

describe('Mitt konto: tvåstegsinloggning', () => {
  it('is off until the person turns it on: QR code drawn here, then the code', async () => {
    const user = userEvent.setup()
    api.verifyTwoStep.mockResolvedValue(undefined)
    show()
    expect(await toggle()).toHaveAttribute('aria-checked', 'false')
    await user.click(await toggle())

    const dialog = await screen.findByRole('dialog', { name: 'Slå på tvåstegsinloggning' })
    expect(await within(dialog).findByRole('img', { name: /QR-kod/ })).toHaveAttribute('src', 'data:image/png;base64,QR')
    expect(toDataURL).toHaveBeenCalledWith(URI, expect.anything())
    expect(within(dialog).getByText('ABCD EFGH IJKL MNOP')).toBeInTheDocument()
    // Inget är på förrän koden är kontrollerad.
    expect(await toggle()).toHaveAttribute('aria-checked', 'false')

    await user.type(within(dialog).getByLabelText('Kod från appen'), '123456')
    await user.click(within(dialog).getByRole('button', { name: 'Slå på' }))
    expect(await within(dialog).findByText('Skriv ditt lösenord.')).toBeInTheDocument()
    expect(api.verifyTwoStep).not.toHaveBeenCalled()
    await user.type(within(dialog).getByLabelText('Lösenord'), 'hemligt123')
    await user.click(within(dialog).getByRole('button', { name: 'Slå på' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(api.verifyTwoStep).toHaveBeenCalledWith('hemligt123', '123456')
    await waitFor(async () => expect(await toggle()).toHaveAttribute('aria-checked', 'true'))
    expect(screen.getByRole('status')).toHaveTextContent('Tvåstegsinloggning är på')
  })

  it('a wrong code keeps the dialog, the field marked and two-step login off', async () => {
    const user = userEvent.setup()
    api.verifyTwoStep.mockRejectedValue(serverError(400, 'invalid code', 'invalid_code'))
    show()
    await user.click(await toggle())
    const field = await screen.findByLabelText('Kod från appen')
    await user.type(field, '000000')
    await user.type(screen.getByLabelText('Lösenord'), 'hemligt123')
    await user.click(screen.getByRole('button', { name: 'Slå på' }))
    expect(await screen.findByText(/Koden stämmer inte/)).toBeInTheDocument()
    await waitFor(() => expect(field).toHaveFocus())
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(await toggle()).toHaveAttribute('aria-checked', 'false')
  })

  it('turning on with a wrong password points at the password, two-step login stays off', async () => {
    const user = userEvent.setup()
    api.verifyTwoStep.mockRejectedValue(serverError(400, 'wrong password', 'wrong_password'))
    show()
    await user.click(await toggle())
    await user.type(await screen.findByLabelText('Kod från appen'), '123456')
    await user.type(screen.getByLabelText('Lösenord'), 'fel')
    await user.click(screen.getByRole('button', { name: 'Slå på' }))
    expect(await screen.findByText(/Lösenordet stämmer inte/)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByLabelText('Lösenord')).toHaveFocus())
    expect(await toggle()).toHaveAttribute('aria-checked', 'false')
  })

  it('turning off takes the password and a code', async () => {
    const user = userEvent.setup()
    api.getTwoStep.mockResolvedValue(true)
    api.turnOffTwoStep.mockResolvedValue(undefined)
    show()
    expect(await toggle()).toHaveAttribute('aria-checked', 'true')
    await user.click(await toggle())
    const dialog = await screen.findByRole('dialog', { name: 'Stäng av tvåstegsinloggning' })
    await user.click(within(dialog).getByRole('button', { name: 'Stäng av' }))
    expect(await within(dialog).findByText('Skriv ditt lösenord.')).toBeInTheDocument()
    expect(api.turnOffTwoStep).not.toHaveBeenCalled()

    await user.type(within(dialog).getByLabelText('Lösenord'), 'hemligt123')
    await user.type(within(dialog).getByLabelText('Kod från appen'), '654 321')
    await user.click(within(dialog).getByRole('button', { name: 'Stäng av' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(api.turnOffTwoStep).toHaveBeenCalledWith('hemligt123', '654321')
    await waitFor(async () => expect(await toggle()).toHaveAttribute('aria-checked', 'false'))
  })

  it('a wrong password points at the password', async () => {
    const user = userEvent.setup()
    api.getTwoStep.mockResolvedValue(true)
    api.turnOffTwoStep.mockRejectedValue(serverError(400, 'wrong password', 'wrong_password'))
    show()
    await user.click(await toggle())
    await user.type(await screen.findByLabelText('Lösenord'), 'fel')
    await user.type(screen.getByLabelText('Kod från appen'), '123456')
    await user.click(screen.getByRole('button', { name: 'Stäng av' }))
    expect(await screen.findByText(/Lösenordet stämmer inte/)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByLabelText('Lösenord')).toHaveFocus())
    expect(screen.getByLabelText('Lösenord')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByLabelText('Kod från appen')).not.toHaveAttribute('aria-invalid')
  })

  it('shows no switch when the state is unknown', async () => {
    api.getTwoStep.mockRejectedValue(serverError(502, 'x', 'authentication_service_unavailable'))
    show()
    expect(await screen.findByText(/Felet ligger hos Booqy/)).toBeInTheDocument()
    expect(screen.queryByRole('switch')).toBeNull()
  })

  it('a key that could not be fetched can be tried again', async () => {
    const user = userEvent.setup()
    api.startTwoStep.mockRejectedValueOnce(serverError(502, 'x', 'authentication_service_unavailable'))
    show()
    await user.click(await toggle())
    await user.click(await screen.findByRole('button', { name: 'Försök igen' }))
    expect(await screen.findByLabelText('Kod från appen')).toBeInTheDocument()
  })

  it('without a network the dialog offers a new try and a way out', async () => {
    const user = userEvent.setup()
    api.startTwoStep.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    show()
    await user.click(await toggle())
    expect(await screen.findByRole('button', { name: 'Försök igen' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Avbryt' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})
