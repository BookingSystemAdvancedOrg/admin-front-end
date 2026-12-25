import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { AuthContext } from './context'
import type { AuthContextValue } from './context'
import NewPasswordPage from './NewPasswordPage'

function auth(): AuthContextValue {
  return {
    status: 'signed-out', email: null, sub: null, groups: [], hasPendingNewPassword: true,
    login: vi.fn(), finishNewPassword: vi.fn().mockResolvedValue(undefined), logout: vi.fn(), getToken: vi.fn(), connectionLost: false,
    hasPendingCode: false, finishCode: vi.fn(), cancelCode: vi.fn(),
  }
}

function Where() {
  const l = useLocation()
  return <p data-testid="where">{l.pathname}{l.search}</p>
}

async function submit(state: unknown) {
  const user = userEvent.setup()
  render(
    <AuthContext.Provider value={auth()}>
      <MemoryRouter initialEntries={[{ pathname: '/nytt-losenord', state }]}>
        <Routes>
          <Route path="/nytt-losenord" element={<NewPasswordPage />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>,
  )
  await user.type(screen.getByLabelText('Nytt lösenord'), 'Hemligt-Losen123!')
  await user.type(screen.getByLabelText('Bekräfta lösenord'), 'Hemligt-Losen123!')
  await user.click(screen.getByRole('button', { name: 'Aktivera konto' }))
  return screen.findByTestId('where')
}

describe('NewPasswordPage', () => {
  it('goes to the deep link the user came from, with its search', async () => {
    expect(await submit({ from: { pathname: '/catering/l1/r1', search: '?x=1' } })).toHaveTextContent('/catering/l1/r1?x=1')
  })

  it('goes to the start page without a deep link', async () => {
    expect(await submit(null)).toHaveTextContent(/^\/$/)
  })
})
