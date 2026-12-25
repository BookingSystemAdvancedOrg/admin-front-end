import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { NoLocation } from './NoLocation'

describe('NoLocation', () => {
  it('sends the owner to the settings', () => {
    render(<MemoryRouter><NoLocation /></MemoryRouter>)
    expect(screen.getByRole('link', { name: 'Fyll i restaurangens uppgifter' })).toHaveAttribute('href', '/installningar#profil')
  })

  it('tells staff to ask the owner, with no link they cannot use', () => {
    render(<MemoryRouter><NoLocation staff /></MemoryRouter>)
    expect(screen.getByText('Fråga ägaren.')).toBeInTheDocument()
    expect(screen.queryByRole('link')).toBeNull()
  })
})
