import { describe, expect, it, vi } from 'vitest'

vi.mock('../../shared/api', async (orig) => ({ ...(await orig<typeof import('../../shared/api')>()), isApiConfigured: () => false }))

import { getSetup } from './setupApi'

describe('Kom igång without an API (mock mode)', () => {
  it('shows example steps instead of an error with an env var name', async () => {
    const list = await getSetup()
    expect(list.steps.length).toBeGreaterThan(0)
    expect(list.steps.some((s) => s.state === 'open')).toBe(true)
    expect(JSON.stringify(list)).not.toMatch(/VITE_|BACKEND-KOPPLING/)
  })
})
