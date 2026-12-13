import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { StayExtend } from './StayExtend'
import type { TableGuest } from './types'

const START = Date.parse('2026-12-12T17:00:00Z')
const guest: TableGuest = {
  reservationId: 'r1', name: 'Anna', partySize: 2, startTime: '18:00', endTime: '20:00',
  startsAt: '2026-12-12T17:00:00Z', endsAt: '2026-12-12T19:00:00Z', status: 'arrived',
}

describe('StayExtend', () => {
  it('offers Förläng to those who may change bookings', () => {
    render(<StayExtend guest={guest} now={START + 30 * 60_000} onExtend={vi.fn()} />)
    expect(screen.getByRole('button', { name: /Förläng 15 minuter/ })).toBeEnabled()
  })

  it('shows only the time without Bokningar access', () => {
    render(<StayExtend guest={guest} now={START + 30 * 60_000} />)
    expect(screen.getByRole('group', { name: 'Bordstid' })).toHaveTextContent('1:30 h')
    expect(screen.queryByRole('button', { name: /Förläng/ })).toBeNull()
    expect(screen.queryByText('Förläng')).toBeNull()
  })
})
