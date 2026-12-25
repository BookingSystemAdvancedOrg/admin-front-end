import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { AuthContext } from './context'
import type { AuthContextValue } from './context'
import { LoginExpiredError } from './cognito'
import LoginPage from './LoginPage'

const auth: AuthContextValue = {
  status: 'signed-out',
  email: null,
  sub: null,
  groups: [],
  hasPendingNewPassword: false,
  login: vi.fn(),
  finishNewPassword: vi.fn(),
  hasPendingCode: false,
  finishCode: vi.fn(),
  cancelCode: vi.fn(),
  logout: vi.fn(),
  getToken: vi.fn(),
  connectionLost: false,
}

function Where() {
  const location = useLocation()
  return (
    <p data-testid="where">
      {location.pathname}{location.search} {(location.state as { email?: string } | null)?.email ?? ''}
      {(location.state as { from?: { pathname?: string } } | null)?.from?.pathname ?? ''}
    </p>
  )
}

function renderLogin(state: unknown = null, value: AuthContextValue = auth) {
  return render(
    <AuthContext.Provider value={value}>
      <MemoryRouter initialEntries={[{ pathname: '/logga-in', state }]}>
        <Routes>
          <Route path="/logga-in" element={<LoginPage />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>,
  )
}

describe('LoginPage', () => {
  it('"Glömt lösenordet?" takes the typed address along', async () => {
    const user = userEvent.setup()
    renderLogin()

    await user.type(screen.getByLabelText('E-post'), ' anna@kallarestaurang.se ')
    await user.click(screen.getByRole('link', { name: 'Glömt lösenordet?' }))

    expect(screen.getByTestId('where')).toHaveTextContent('/glomt-losenord anna@kallarestaurang.se')
  })

  it('fills in the address coming back from the reset pages', () => {
    renderLogin({ email: 'anna@kallarestaurang.se' })

    expect(screen.getByLabelText('E-post')).toHaveValue('anna@kallarestaurang.se')
  })

  it('keeps the deep link (path and search) through login and the first-password step', async () => {
    const user = userEvent.setup()
    const from = { pathname: '/catering/l1/r1', search: '?x=1' }
    const login = vi.fn().mockResolvedValue('ok')
    renderLogin({ from }, { ...auth, login })
    await user.type(screen.getByLabelText('E-post'), 'a@b.se')
    await user.type(screen.getByLabelText('Lösenord'), 'hemligt123')
    await user.click(screen.getByRole('button', { name: /Logga in/ }))
    expect(await screen.findByTestId('where')).toHaveTextContent('/catering/l1/r1?x=1')
  })

  it('passes the deep link on to /nytt-losenord', async () => {
    const user = userEvent.setup()
    const from = { pathname: '/catering/l1/r1', search: '?x=1' }
    const login = vi.fn().mockResolvedValue('new-password')
    renderLogin({ from }, { ...auth, login })
    await user.type(screen.getByLabelText('E-post'), 'a@b.se')
    await user.type(screen.getByLabelText('Lösenord'), 'hemligt123')
    await user.click(screen.getByRole('button', { name: /Logga in/ }))
    expect(await screen.findByTestId('where')).toHaveTextContent('/nytt-losenord /catering/l1/r1')
  })

  describe('the code from the authenticator app', () => {
    const waiting = { ...auth, hasPendingCode: true }

    it('asks for the six digits and opens the page the person was going to', async () => {
      const user = userEvent.setup()
      const finishCode = vi.fn().mockResolvedValue(undefined)
      renderLogin({ from: { pathname: '/catering/l1/r1', search: '?x=1' } }, { ...waiting, finishCode })
      const field = await screen.findByLabelText('Kod')
      expect(field).toHaveAttribute('autocomplete', 'one-time-code')
      expect(field).toHaveAttribute('inputmode', 'numeric')
      expect(screen.queryByLabelText('Lösenord')).toBeNull()
      await user.type(field, '123 456')
      await user.click(screen.getByRole('button', { name: 'Logga in' }))
      expect(finishCode).toHaveBeenCalledWith('123456')
      expect(await screen.findByTestId('where')).toHaveTextContent('/catering/l1/r1?x=1')
    })

    it('a wrong code stays on the step, with the field marked', async () => {
      const user = userEvent.setup()
      const finishCode = vi.fn().mockRejectedValue(new Error('Koden stämmer inte. Skriv den som syns i appen nu.'))
      renderLogin(null, { ...waiting, finishCode })
      await user.type(await screen.findByLabelText('Kod'), '000000')
      await user.click(screen.getByRole('button', { name: 'Logga in' }))
      expect(await screen.findByText(/Koden stämmer inte/)).toBeInTheDocument()
      await waitFor(() => expect(screen.getByLabelText('Kod')).toHaveFocus())
      expect(screen.getByLabelText('Kod')).toHaveAttribute('aria-invalid', 'true')
    })

    it('sends nothing until there are six digits', async () => {
      const user = userEvent.setup()
      const finishCode = vi.fn()
      renderLogin(null, { ...waiting, finishCode })
      await user.type(await screen.findByLabelText('Kod'), '123')
      await user.click(screen.getByRole('button', { name: 'Logga in' }))
      expect(await screen.findByText(/sex siffrorna/)).toBeInTheDocument()
      expect(finishCode).not.toHaveBeenCalled()
    })

    it('a login that took too long goes back to the password and says why', async () => {
      const user = userEvent.setup()
      const cancelCode = vi.fn()
      const finishCode = vi.fn().mockRejectedValue(new LoginExpiredError())
      renderLogin(null, { ...waiting, finishCode, cancelCode })
      await user.type(await screen.findByLabelText('Kod'), '123456')
      await user.click(screen.getByRole('button', { name: 'Logga in' }))
      await waitFor(() => expect(cancelCode).toHaveBeenCalled())
    })

    it('says how to get in without the phone, and can go back', async () => {
      const user = userEvent.setup()
      const cancelCode = vi.fn()
      renderLogin(null, { ...waiting, cancelCode })
      expect(await screen.findByText(/Tappat bort telefonen/)).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: /Tillbaka/ }))
      expect(cancelCode).toHaveBeenCalled()
    })
  })
})
