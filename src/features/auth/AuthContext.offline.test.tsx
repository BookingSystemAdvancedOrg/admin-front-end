import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from './AuthContext'
import { MOCK_EMAIL, MOCK_PASSWORD, clearMockSession, tryMockSignIn } from './mockAuth'

function setOnline(value: boolean) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(value)
  act(() => {
    window.dispatchEvent(new Event(value ? 'online' : 'offline'))
  })
}

afterEach(() => {
  vi.restoreAllMocks()
  clearMockSession()
})

describe('AuthProvider offline', () => {
  it('shows the connection notice while the device is offline', async () => {
    tryMockSignIn(MOCK_EMAIL, MOCK_PASSWORD)
    render(<AuthProvider><p>app</p></AuthProvider>)
    await act(async () => {})
    const notice = () => screen.queryByText(/Vi når inte Booqy/)
    expect(notice()).toBeNull()
    setOnline(false)
    expect(notice()).not.toBeNull()
    setOnline(true)
    expect(notice()).toBeNull()
  })
})
