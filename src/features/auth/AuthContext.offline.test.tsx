import { readFileSync } from 'node:fs'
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

  it('makes room for itself on a phone instead of covering the header', () => {
    const css = readFileSync('src/features/auth/connection-notice.css', 'utf8')
    const phone = css.slice(css.indexOf('@media (max-width: 600px)'), css.indexOf('@media (prefers-reduced-motion'))
    expect(phone).toMatch(/body:has\(\.connection-notice\) \.admin-shell\s*\{\s*margin-top:\s*60px/)
  })

  it('lifts the help button and the toasts above itself instead of covering them', () => {
    const css = readFileSync('src/features/auth/connection-notice.css', 'utf8')
    expect(css).toMatch(/body:has\(\.connection-notice\) \.help-launcher,\s*body:has\(\.connection-notice\) \.bq-toaster\s*\{\s*bottom:/)
  })
})
