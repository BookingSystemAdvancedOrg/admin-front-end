import { act, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { AuthProvider } from './AuthContext'
import { signOutDisabled } from './cognito'
import LoginPage from './LoginPage'

describe('ett avstängt konto', () => {
  it('visar inloggningen med en text om att ägaren kan öppna kontot', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })))
    render(
      <AuthProvider>
        <MemoryRouter>
          <LoginPage />
        </MemoryRouter>
      </AuthProvider>,
    )
    await act(async () => signOutDisabled())
    expect(screen.getByRole('alert')).toHaveTextContent('Ditt konto har ändrats eller stängts av. Logga in igen. Går det inte kan ägaren öppna kontot.')
    vi.unstubAllGlobals()
  })
})
