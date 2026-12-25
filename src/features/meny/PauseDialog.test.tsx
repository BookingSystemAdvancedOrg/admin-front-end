import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PauseDialog } from './PauseDialog'
import { ApiError } from '../../shared/api'

const TZ = 'Europe/Stockholm'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-01T20:00:00Z'))
})
afterEach(() => vi.useRealTimers())

function setup(over: Partial<Parameters<typeof PauseDialog>[0]> = {}) {
  const props = {
    dishName: 'Toast Skagen',
    timeZone: TZ,
    onSave: vi.fn().mockResolvedValue(undefined),
    onCancel: vi.fn(),
    ...over,
  }
  render(<PauseDialog {...props} />)
  return { ...props, user: userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) }) }
}

describe('PauseDialog', () => {
  it('turns a dish off in one tap, and each row says when it is on again', async () => {
    const { user, onSave } = setup()
    expect(screen.getByRole('heading', { name: 'Stäng av Toast Skagen' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Stäng av' })).toBeNull()
    expect(screen.getByRole('button', { name: /^Tills vidare tills du slår på/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Resten av dagen på igen ons 05:00/ })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^Tills vidare/ }))
    expect(onSave).toHaveBeenCalledWith(null)
  })

  it('before 05:00 the rest of the day ends the same morning, after it the next', async () => {
    vi.setSystemTime(new Date('2026-12-04T01:00:00Z')) // fre 02:00
    const a = setup()
    expect(screen.getByRole('button', { name: /^Resten av dagen på igen fre 05:00/ })).toBeInTheDocument()
    await a.user.click(screen.getByRole('button', { name: /^Hela morgondagen på igen lör 05:00/ }))
    expect(a.onSave).toHaveBeenCalledWith('2026-12-05T04:00:00Z')
    cleanup()
    vi.setSystemTime(new Date('2026-12-04T05:00:00Z')) // fre 06:00
    const b = setup()
    await b.user.click(screen.getByRole('button', { name: /^Resten av dagen på igen lör 05:00/ }))
    expect(b.onSave).toHaveBeenCalledWith('2026-12-05T04:00:00Z')
  })

  it('arrow keys move through the options when editing a pause', async () => {
    const { user } = setup({ edit: true })
    screen.getByRole('radio', { name: 'Tills vidare' }).focus()
    await user.keyboard('{ArrowDown}')
    expect(screen.getByRole('radio', { name: 'Resten av dagen' })).toHaveAttribute('aria-checked', 'true')
    await user.keyboard('{ArrowUp}{ArrowUp}')
    expect(screen.getByRole('radio', { name: 'Välj datum och tid' })).toHaveAttribute('aria-checked', 'true')
  })

  it('custom reveals the date and time fields and rejects an empty or past time', async () => {
    const { user, onSave } = setup()
    await user.click(screen.getByRole('button', { name: 'Välj datum och tid' }))
    const date = screen.getByLabelText('Datum')
    const time = screen.getByLabelText('Klockslag')
    // starts one hour ahead, so it is valid straight away
    expect(screen.getByRole('button', { name: 'Stäng av' })).toBeEnabled()
    await user.clear(date)
    expect(screen.getByRole('button', { name: 'Stäng av' })).toBeDisabled()
    expect(screen.getByRole('alert')).toHaveTextContent(/Välj/)
    await user.type(date, '01122026')
    await user.clear(time)
    await user.type(time, '10:00')
    expect(screen.getByRole('alert')).toHaveTextContent(/passerat/)
    expect(screen.getByRole('button', { name: 'Stäng av' })).toBeDisabled()
    await user.clear(date)
    await user.type(date, '03122026')
    expect(screen.queryByRole('alert')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Stäng av' }))
    expect(onSave).toHaveBeenCalledWith('2026-12-03T09:00:00Z')
  })

  it('rejects more than 366 days ahead', async () => {
    const { user } = setup()
    await user.click(screen.getByRole('button', { name: 'Välj datum och tid' }))
    const date = screen.getByLabelText('Datum')
    await user.clear(date)
    await user.type(date, '01012028')
    expect(screen.getByRole('alert')).toHaveTextContent(/366/)
    expect(screen.getByRole('button', { name: 'Stäng av' })).toBeDisabled()
  })

  it('stays open on failure, and Försök igen repeats the same choice', async () => {
    const onSave = vi.fn().mockRejectedValueOnce(new ApiError(500, 'boom')).mockResolvedValue(undefined)
    const { user, onCancel } = setup({ onSave })
    await user.click(screen.getByRole('button', { name: /^Hela morgondagen/ }))
    const retry = await screen.findByRole('button', { name: 'Försök igen' })
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(onCancel).not.toHaveBeenCalled()
    await user.click(retry)
    expect(onSave.mock.calls).toEqual([['2026-12-03T04:00:00Z'], ['2026-12-03T04:00:00Z']])
  })

  it('Escape and Avbryt cancel', async () => {
    const { user, onCancel } = setup()
    await user.keyboard('{Escape}')
    expect(onCancel).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole('button', { name: 'Avbryt' }))
    expect(onCancel).toHaveBeenCalledTimes(2)
  })

  it('edit mode preselects the saved option and the button says Spara', async () => {
    const { user, onSave } = setup({ edit: true, inactiveUntil: '2026-12-05T10:00:00Z' })
    expect(screen.getByRole('radio', { name: 'Välj datum och tid' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByLabelText('Datum')).toHaveValue('05/12/2026')
    expect(screen.getByLabelText('Klockslag')).toHaveValue('11:00')
    await user.click(screen.getByRole('button', { name: 'Spara' }))
    expect(onSave).toHaveBeenCalledWith('2026-12-05T10:00:00Z')
  })

  it('edit mode on an indefinite pause preselects Tills vidare', () => {
    setup({ edit: true, inactiveUntil: null })
    expect(screen.getByRole('radio', { name: 'Tills vidare' })).toHaveAttribute('aria-checked', 'true')
  })
})

describe('PauseDialog focus', () => {
  it('keeps focus when the parent re-renders with a new onCancel', async () => {
    const base = { dishName: 'Toast Skagen', timeZone: TZ, onSave: vi.fn().mockResolvedValue(undefined) }
    const { rerender } = render(<PauseDialog {...base} onCancel={() => {}} />)
    const cancel = screen.getByRole('button', { name: 'Avbryt' })
    cancel.focus()
    rerender(<PauseDialog {...base} onCancel={() => {}} />)
    expect(cancel).toHaveFocus()
  })
})

describe('PauseDialog after a failed save', () => {
  it('puts focus on Försök igen, and a new choice drops the old retry', async () => {
    const onSave = vi.fn().mockRejectedValue(new Error('nej'))
    const { user } = setup({ onSave })
    await user.click(screen.getByRole('button', { name: /^Resten av dagen/ }))
    expect(await screen.findByRole('button', { name: /Försök igen/ })).toHaveFocus()
    // Ett annat val får inte göra om det gamla.
    await user.click(screen.getByRole('button', { name: 'Välj datum och tid' }))
    expect(screen.queryByRole('button', { name: /Försök igen/ })).toBeNull()
  })
})
