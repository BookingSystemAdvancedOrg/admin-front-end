import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { NextGuests } from './NextGuests'
import type { Reservation } from '../bokningar/bookingsApi'

const res = (id: string, startTime: string, over: Partial<Reservation> = {}) =>
  ({ reservationId: id, locationId: 'l', date: '2026-12-23', startTime, endTime: '23:00', tableIds: [], partySize: 6,
    status: 'reserved', customerName: id, ...over }) as Reservation

function renderCard(today: Reservation[], nowClock: string) {
  const onOpen = vi.fn()
  const onArrive = vi.fn()
  render(
    <MemoryRouter>
      <NextGuests today={today} now={new Date(`2026-12-23T${nowClock}:00+01:00`)} timeZone="Europe/Stockholm" labelsFor={() => null} sample={false} busy={false} arriving={null} onOpen={onOpen} onArrive={onArrive} />
    </MemoryRouter>,
  )
  return { onOpen, onArrive }
}

describe('Näst på tur', () => {
  it('by the evening the next guest is first; arrived and very late are left out', () => {
    const lunch = Array.from({ length: 12 }, (_, i) => res(`lunch${i}`, '12:00', { status: 'arrived' }))
    renderCard([...lunch, res('Gammal', '18:29'), res('Sen', '19:48'), res('Snart', '20:15')], '20:00')
    const rows = screen.getAllByRole('listitem')
    expect(rows.map((r) => r.querySelector('.next-name')!.textContent)).toEqual(['Sen', 'Snart'])
    expect(rows[0]).toHaveTextContent('Sen 12 min')
    expect(rows[0]).toHaveTextContent('6 pers')
    expect(screen.getByText('Här nu', { exact: false })).toHaveTextContent('Här nu 12')
  })

  it('shows six and says how many more; the row opens, Anlänt only on booked', () => {
    const many = Array.from({ length: 8 }, (_, i) => res(`g${i}`, `20:0${i}`, i === 0 ? { status: 'pending' } : {}))
    const { onOpen, onArrive } = renderCard(many, '19:00')
    expect(screen.getAllByRole('listitem')).toHaveLength(6)
    expect(screen.getByRole('link', { name: '+ 2 till' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Anlänt: g0 20:00' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'g1' }))
    expect(onOpen).toHaveBeenCalledWith(many[1])
    fireEvent.click(screen.getByRole('button', { name: 'Anlänt: g1 20:01' }))
    expect(onArrive).toHaveBeenCalledWith(many[1])
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('says when everyone has arrived', () => {
    renderCard([res('a', '18:00', { status: 'arrived' })], '19:00')
    expect(screen.getByText('Alla har kommit')).toBeInTheDocument()
  })
})
