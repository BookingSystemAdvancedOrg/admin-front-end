import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { AuthContext } from './context'
import type { AuthContextValue } from './context'
import LoginPage from './LoginPage'

const auth: AuthContextValue = {
  status: 'signed-out',
  email: null,
  sub: null,
  groups: [],
  hasPendingNewPassword: false,
  login: vi.fn(),
  finishNewPassword: vi.fn(),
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
})
