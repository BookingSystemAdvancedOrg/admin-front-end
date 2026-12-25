import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../shared/api', async (orig) => ({ ...(await orig<typeof import('../../shared/api')>()), API_BASE_URL: 'https://api.test' }))

import { AuthProvider } from './AuthContext'
import LoginPage from './LoginPage'
import { signOut } from './cognito'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const idToken = `x.${btoa(JSON.stringify({ sub: 'u1', email: 'anna@roma.se', 'cognito:groups': ['owner_user'] }))}.x`
const signedIn = {
  status: 'authenticated',
  authenticationResult: { AccessToken: 'access', IdToken: idToken, ExpiresIn: 3600, TokenType: 'Bearer' },
}

// Hela vägen: sidan, AuthContext och cognito.ts mot svaren från /auth/*.
describe('logging in with two-step login', () => {
  let challenge: Response[]
  const sent: { path: string; body: unknown }[] = []

  beforeEach(() => {
    sent.length = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      const path = url.replace('https://api.test', '')
      sent.push({ path, body: JSON.parse(String(init.body)) })
      if (path === '/auth/login') {
        return json(200, {
          status: 'challenge', challengeName: 'SOFTWARE_TOKEN_MFA', challengeParameters: {}, session: 's1', challengeUsername: 'u1',
        })
      }
      if (path === '/auth/challenge') return challenge.shift()!
      return json(401, { error: 'unauthorized' })
    }))
  })
  afterEach(async () => {
    await signOut()
    vi.unstubAllGlobals()
  })

  async function toCodeStep() {
    const user = userEvent.setup()
    render(
      <MemoryRouter initialEntries={['/logga-in']}>
        <AuthProvider>
          <Routes>
            <Route path="/logga-in" element={<LoginPage />} />
            <Route path="/" element={<p>Inne</p>} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    )
    await user.type(await screen.findByLabelText('E-post'), 'anna@roma.se')
    await user.type(screen.getByLabelText('Lösenord'), 'hemligt123')
    await user.click(screen.getByRole('button', { name: 'Logga in' }))
    await screen.findByLabelText('Kod')
    return user
  }

  it('a wrong code, then the right one, with the same login', async () => {
    challenge = [json(400, { error: 'invalid code' }), json(200, signedIn)]
    const user = await toCodeStep()
    expect(screen.queryByText('Inne')).toBeNull()

    await user.type(screen.getByLabelText('Kod'), '000000')
    await user.click(screen.getByRole('button', { name: 'Logga in' }))
    expect(await screen.findByText(/Koden stämmer inte/)).toBeInTheDocument()

    await user.clear(screen.getByLabelText('Kod'))
    await user.type(screen.getByLabelText('Kod'), '123456')
    await user.click(screen.getByRole('button', { name: 'Logga in' }))
    expect(await screen.findByText('Inne')).toBeInTheDocument()
    expect(sent.filter((r) => r.path === '/auth/challenge').at(-1)?.body).toEqual({
      challengeName: 'SOFTWARE_TOKEN_MFA', session: 's1', username: 'u1', responses: { SOFTWARE_TOKEN_MFA_CODE: '123456' },
    })
  })

  it.each([
    [400, 'code already used', /Vänta på nästa kod/],
    [429, 'too many attempts', /Vänta en kvart/],
    [403, 'account_disabled', /avstängt/],
    [502, 'authentication service unavailable', /Felet ligger hos Booqy/],
  ])('%s %s is said in plain words', async (status, error, text) => {
    challenge = [json(status, { error })]
    const user = await toCodeStep()
    await user.type(screen.getByLabelText('Kod'), '123456')
    await user.click(screen.getByRole('button', { name: 'Logga in' }))
    expect(await screen.findByText(text)).toBeInTheDocument()
  })

  it('an expired login starts over from the password', async () => {
    challenge = [json(401, { error: 'session expired' })]
    const user = await toCodeStep()
    await user.type(screen.getByLabelText('Kod'), '123456')
    await user.click(screen.getByRole('button', { name: 'Logga in' }))
    expect(await screen.findByText(/tog för lång tid/)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByLabelText('Lösenord')).toBeInTheDocument())
  })
})
