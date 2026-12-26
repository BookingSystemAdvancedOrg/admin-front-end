import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, NetworkError } from './api'
import { ErrorNote } from './ErrorNote'
import { booqyFaultText, errorText } from './errors'
import { PLAN_PENDING_MS, markPlanPending, resetPlanPending } from './planPending'

describe('ErrorNote', () => {
  afterEach(() => {
    vi.useRealTimers()
    act(() => resetPlanPending())
  })

  it('Booqys fel: Försök igen och Rapportera till Booqy, med kvitto', async () => {
    const text = errorText(new ApiError(500, 'boom', { fromServer: true }), 'Kunde inte spara.')
    const retry = vi.fn()
    render(<MemoryRouter><ErrorNote text={text} onRetry={retry} /></MemoryRouter>)
    expect(screen.getByRole('alert')).toHaveTextContent('Felet ligger hos Booqy')
    fireEvent.click(screen.getByRole('button', { name: /Försök igen/ }))
    expect(retry).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /Rapportera till Booqy/ }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Booqy har fått rapporten'), { timeout: 2000 })
    expect(screen.queryByRole('button', { name: /Rapportera/ })).toBeNull()
  })

  it('användarens fel med en plats: en länk dit, ingen rapportknapp', () => {
    const text = errorText(new ApiError(403, 'dpa_version_outdated', { fromServer: true }))
    render(<MemoryRouter><ErrorNote text={text} /></MemoryRouter>)
    expect(screen.getByRole('link', { name: /Öppna Avtal/ })).toHaveAttribute('href', '/avtal')
    expect(screen.queryByRole('button', { name: /Rapportera/ })).toBeNull()
  })

  it('"Kontakta Booqy" i texten: knappen öppnar ett mejl, också för en text sidan skrivit själv', () => {
    const { unmount } = render(<MemoryRouter><ErrorNote text="Booqy har inte startat ert avtal än. Kontakta Booqy så lägger vi upp det." /></MemoryRouter>)
    expect(screen.getByRole('link', { name: 'Kontakta Booqy' }).getAttribute('href')).toMatch(/^mailto:support@ithjalparna\.se\?/)
    expect(screen.queryByRole('button')).toBeNull()
    unmount()
    const text = errorText(new ApiError(403, 'tenant_inactive', { fromServer: true }))
    render(<MemoryRouter><ErrorNote text={text} /></MemoryRouter>)
    expect(screen.getByRole('link', { name: 'Kontakta Booqy' })).toBeInTheDocument()
  })

  it('en vanlig regel får ingen kontaktknapp', () => {
    render(<MemoryRouter><ErrorNote text="Fyll i namn." /></MemoryRouter>)
    expect(screen.getByRole('alert')).toHaveTextContent('Fyll i namn.')
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('medan planen ändras: laddning i stället för "ingår inte", hämtar om, aldrig rött', () => {
    vi.useFakeTimers()
    markPlanPending()
    const text = errorText(new ApiError(403, 'feature_not_in_plan', { fromServer: true }), 'Bokningarna kunde inte visas.')
    const retry = vi.fn()
    render(<MemoryRouter><ErrorNote text={text} onRetry={retry} /></MemoryRouter>)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('status')).toBeInTheDocument()
    expect(screen.queryByText(/ingår inte/)).toBeNull()
    act(() => void vi.advanceTimersByTime(10_000))
    expect(retry).toHaveBeenCalledTimes(1)
  })

  it('medan planen ändras: inte heller Booqys fel med Rapportera (sidor som fångar allt som fel)', () => {
    markPlanPending()
    render(<MemoryRouter><ErrorNote text={booqyFaultText('Förfrågningarna kunde inte visas.')} /></MemoryRouter>)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('button', { name: /Rapportera/ })).toBeNull()
    expect(screen.getByRole('status')).toBeInTheDocument()
  })

  it('användarens egna fel visas som vanligt medan planen ändras', () => {
    markPlanPending()
    render(<ErrorNote text="Fyll i namn." />)
    expect(screen.getByRole('alert')).toHaveTextContent('Fyll i namn.')
  })

  it('efter fönstret: oenighet om planen blir Booqys fel, aldrig "ingår inte i ert abonnemang"', () => {
    vi.useFakeTimers()
    markPlanPending()
    const text = errorText(new ApiError(403, 'feature_not_in_plan', { fromServer: true }), 'Bokningarna kunde inte visas.')
    render(<MemoryRouter><ErrorNote text={text} /></MemoryRouter>)
    expect(screen.queryByRole('alert')).toBeNull()
    act(() => void vi.advanceTimersByTime(PLAN_PENDING_MS + 100))
    expect(screen.getByRole('alert')).toHaveTextContent('Sidan kunde inte visas.')
    expect(screen.getByRole('alert')).not.toHaveTextContent(/abonnemang/)
    expect(screen.getByRole('button', { name: /Rapportera/ })).toBeInTheDocument()
  })

  it('en sidas egen text visas som förut', () => {
    render(<ErrorNote text="Fyll i namn." />)
    expect(screen.getByRole('alert').tagName).toBe('P')
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('alwaysRetry: Försök igen också utan nät, ingen rapportknapp', () => {
    const text = errorText(new NetworkError(), 'Kunde inte hämta.')
    const retry = vi.fn()
    const { rerender } = render(<ErrorNote text={text} onRetry={retry} />)
    expect(screen.queryByRole('button')).toBeNull()
    rerender(<ErrorNote text={text} onRetry={retry} alwaysRetry />)
    expect(screen.getByRole('alert')).toHaveTextContent('Vi når inte Booqy just nu')
    fireEvent.click(screen.getByRole('button', { name: /Försök igen/ }))
    expect(retry).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: /Rapportera/ })).toBeNull()
  })

  it('alwaysRetry finns kvar bredvid Kontakta Booqy', () => {
    const retry = vi.fn()
    const text = errorText(new ApiError(403, 'tenant_inactive', { fromServer: true }))
    render(<ErrorNote text={text} onRetry={retry} alwaysRetry />)
    expect(screen.getByRole('link', { name: 'Kontakta Booqy' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Försök igen/ }))
    expect(retry).toHaveBeenCalledTimes(1)
  })

  it('ingenting utan text', () => {
    const { container } = render(<ErrorNote text={null} />)
    expect(container).toBeEmptyDOMElement()
  })
})
