import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useWakeLock } from './useWakeLock'

const withLock = (request: () => Promise<unknown>) =>
  Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } })
afterEach(() => { Reflect.deleteProperty(navigator, 'wakeLock') })

describe('useWakeLock', () => {
  it('holds the screen on, asks again when the tab comes back and lets go on leave', async () => {
    const release = vi.fn(() => Promise.resolve())
    const request = vi.fn(() => Promise.resolve({ release }))
    withLock(request)
    const { result, unmount } = renderHook(() => useWakeLock())
    await act(async () => {})
    expect(result.current).toBe(false)
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    expect(request).toHaveBeenCalledTimes(2)
    await act(async () => {})
    unmount()
    expect(release).toHaveBeenCalled()
  })

  it('says so when the browser refuses', async () => {
    withLock(() => Promise.reject(new Error('NotAllowedError')))
    const { result } = renderHook(() => useWakeLock())
    await waitFor(() => expect(result.current).toBe(true))
  })
})
