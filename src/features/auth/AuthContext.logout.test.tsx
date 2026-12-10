import { act, render } from '@testing-library/react'
import { useContext } from 'react'
import { describe, expect, it } from 'vitest'
import { AuthProvider } from './AuthContext'
import { AuthContext } from './context'
import type { AuthContextValue } from './context'
import { sampleModeOn, setSampleMode } from '../oversikt/sample'

describe('logging out', () => {
  it('turns example data off so the next person sees real numbers', () => {
    let auth: AuthContextValue | null = null
    function Grab() {
      auth = useContext(AuthContext)
      return null
    }
    render(
      <AuthProvider>
        <Grab />
      </AuthProvider>,
    )
    setSampleMode(true)
    act(() => auth!.logout())
    expect(sampleModeOn()).toBe(false)
  })
})
