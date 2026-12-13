import { describe, expect, it } from 'vitest'
import { noteServerTime, serverNow } from './serverClock'

describe('serverClock', () => {
  it('runs on the server time when the device clock is off', () => {
    const device = Date.now()
    // The server is 5 minutes ahead; the reply took 200 ms.
    noteServerTime(new Date(device + 100 + 300_000).toISOString(), device, device + 200)
    expect(Math.abs(serverNow() - (Date.now() + 300_000))).toBeLessThan(1000)
  })

  it('ignores a missing or broken serverTime', () => {
    const before = serverNow() - Date.now()
    noteServerTime(undefined, 0)
    noteServerTime('', 0)
    noteServerTime('nonsense', 0)
    expect(Math.abs(serverNow() - Date.now() - before)).toBeLessThan(50)
  })
})
