import { afterEach, describe, expect, it, vi } from 'vitest'
import { NetworkError } from '../../shared/api'
import { SIGN_STATUS_TIMEOUT_MS, restaurantSignStatus } from './cateringApi'

const apiFetch = vi.fn()
vi.mock('../../shared/api', async (orig) => ({
  ...(await orig<typeof import('../../shared/api')>()),
  apiFetch: (...a: unknown[]) => apiFetch(...a),
}))

describe('restaurantSignStatus', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  it('a status question that hangs gives up as a lost answer (status 0) and aborts the fetch', async () => {
    vi.useFakeTimers()
    let signal: AbortSignal | undefined
    apiFetch.mockImplementation((_path: string, opts: { signal: AbortSignal }) => {
      signal = opts.signal
      return new Promise((_, reject) => opts.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))
    })
    const answer = restaurantSignStatus('loc-1', 'req-1')
    const result = expect(answer).rejects.toBeInstanceOf(NetworkError)
    vi.advanceTimersByTime(SIGN_STATUS_TIMEOUT_MS)
    await result
    await expect(answer).rejects.toMatchObject({ status: 0 })
    expect(signal?.aborted).toBe(true)
  })

  it('an answer in time is passed on, quiet, with qr=1 on QR-only ticks', async () => {
    apiFetch.mockResolvedValue({ state: 'pending', hint: 'userSign' })
    await expect(restaurantSignStatus('loc-1', 'req-1', true)).resolves.toEqual({ state: 'pending', hint: 'userSign' })
    expect(apiFetch).toHaveBeenCalledWith(expect.stringMatching(/\/restaurant-sign\/status\?qr=1$/), expect.objectContaining({ method: 'POST', quiet: true }))
  })
})
