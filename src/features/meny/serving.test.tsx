import { render, screen, within, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DishModal } from './DishModal'
import type { Dish } from './data'
import { dishChanges, dishAsCreate, toDish } from './menuApi'
import type { MenuItem } from './menuApi'
import { dishStatus, dishStatusLabel, matchesStatus } from './schedule'
import { DINNER, LUNCH, periodError, servedAt, servingLabel } from './serving'

const ZONE = 'Europe/Stockholm'
// Måndag 2026-12-07, Stockholm = UTC+1.
const at = (day: number, utc: string) => new Date(`2026-12-${String(day).padStart(2, '0')}T${utc}:00Z`)

// Testdatan har fasta datum: klockan står still, bara Date så att väntan går som vanligt.
beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-02T10:00:00Z') }))
afterEach(() => void vi.useRealTimers())

describe('servedAt', () => {
  it('is always served without periods', () => {
    expect(servedAt(null, at(7, '02:00'), ZONE)).toBe(true)
    expect(servedAt([], at(7, '02:00'), ZONE)).toBe(true)
  })

  it('includes the start and excludes the end, in the location timezone', () => {
    expect(servedAt([LUNCH], at(7, '09:59'), ZONE)).toBe(false)
    expect(servedAt([LUNCH], at(7, '10:00'), ZONE)).toBe(true)
    expect(servedAt([LUNCH], at(7, '12:59'), ZONE)).toBe(true)
    expect(servedAt([LUNCH], at(7, '13:00'), ZONE)).toBe(false)
    expect(servedAt([LUNCH], at(12, '11:00'), ZONE)).toBe(false) // lördag
    expect(servedAt([LUNCH, DINNER], at(12, '17:00'), ZONE)).toBe(true)
  })

  it('gives a period past midnight to the day it starts', () => {
    const night = [{ days: [5], from: '22:00', to: '02:00' }] // fredag
    expect(servedAt(night, at(11, '21:30'), ZONE)).toBe(true) // fre 22:30
    expect(servedAt(night, at(12, '00:59'), ZONE)).toBe(true) // lör 01:59
    expect(servedAt(night, at(12, '01:00'), ZONE)).toBe(false) // lör 02:00
    expect(servedAt(night, at(11, '00:30'), ZONE)).toBe(false) // fre 01:30
    const sunday = [{ days: [7], from: '20:00', to: '00:00' }]
    expect(servedAt(sunday, at(13, '22:59'), ZONE)).toBe(true) // sön 23:59
    expect(servedAt(sunday, at(13, '23:00'), ZONE)).toBe(false) // mån 00:00
  })
})

describe('servedAt across DST (same answers as application shared/menu.py)', () => {
  const early = [{ days: [7], from: '01:30', to: '03:30' }] // söndag natt
  it('never serves the skipped spring hour and serves the repeated autumn hour twice', () => {
    // 2026-03-29: 02:00 lokal tid blir 03:00.
    expect(servedAt(early, new Date('2026-03-29T00:45:00Z'), ZONE)).toBe(true) // 01:45
    expect(servedAt(early, new Date('2026-03-29T01:15:00Z'), ZONE)).toBe(true) // 03:15
    expect(servedAt(early, new Date('2026-03-29T01:30:00Z'), ZONE)).toBe(false) // 03:30
    // 2026-10-25: 02:00-03:00 lokal tid kommer två gånger.
    expect(servedAt(early, new Date('2026-10-25T00:30:00Z'), ZONE)).toBe(true) // 02:30 sommartid
    expect(servedAt(early, new Date('2026-10-25T01:30:00Z'), ZONE)).toBe(true) // 02:30 vintertid
    expect(servedAt(early, new Date('2026-10-25T02:30:00Z'), ZONE)).toBe(false) // 03:30
  })

  it('uses the location timezone, not the browser one', () => {
    // Måndag 12:00 i Stockholm är 06:00 i New York.
    expect(servedAt([LUNCH], at(7, '11:00'), ZONE)).toBe(true)
    expect(servedAt([LUNCH], at(7, '11:00'), 'America/New_York')).toBe(false)
  })
})

describe('servingLabel and periodError', () => {
  it('shortens days and times', () => {
    expect(servingLabel([LUNCH])).toBe('mån-fre 11-14')
    expect(servingLabel([DINNER])).toBe('alla dagar 17-22')
    expect(servingLabel([{ days: [6, 7, 1], from: '11:30', to: '14:00' }])).toBe('mån, lör, sön 11:30-14')
    expect(servingLabel(null)).toBe('')
  })

  it('refuses no days, missing times and equal times', () => {
    expect(periodError({ ...LUNCH, days: [] })?.field).toBe('days')
    expect(periodError({ ...LUNCH, to: '' })?.field).toBe('time')
    expect(periodError({ ...LUNCH, to: '11:00' })?.text).toBe('Start och slut kan inte vara samma tid.')
    expect(periodError(LUNCH)).toBeNull()
  })
})

describe('dish status with serving hours', () => {
  const dish = { active: true, serving: [LUNCH] }
  it('says Inte nu outside the hours; pause and date window win', () => {
    expect(dishStatus(dish, at(7, '11:00'), ZONE)).toBe('active')
    expect(dishStatus(dish, at(7, '15:00'), ZONE)).toBe('resting')
    expect(dishStatusLabel(dish, at(7, '15:00'), ZONE)).toBe('Inte nu')
    expect(dishStatus({ ...dish, active: false }, at(7, '11:00'), ZONE)).toBe('off')
    expect(dishStatus({ ...dish, availableUntil: '2026-12-01T00:00:00Z' }, at(7, '11:00'), ZONE)).toBe('expired')
    expect(matchesStatus('active', 'resting')).toBe(false)
    expect(matchesStatus('resting', 'resting')).toBe(true)
  })
})

describe('serving in the API client', () => {
  const item = {
    menuItemId: 'd1', name: 'Buffé', description: '', price: 135, category: 'mains', imageKey: null, active: true,
    createdBy: 'a', createdAt: '', updatedBy: 'a', updatedAt: '',
  } as MenuItem

  it('sends only a real change, and null to clear', () => {
    const base = toDish({ ...item, serving: [{ to: '14:00', from: '11:00', days: [2, 1] }] })
    expect(dishChanges(base, dishAsCreate(base))).toEqual({})
    expect(dishChanges(base, { ...dishAsCreate(base), serving: null })).toEqual({ serving: null })
    expect(dishChanges(base, { ...dishAsCreate(base), serving: [] })).toEqual({ serving: null })
    expect(dishChanges(toDish(item), { ...dishAsCreate(toDish(item)), serving: [LUNCH] })).toEqual({ serving: [LUNCH] })
  })
})

describe('DishModal Serveringstider', () => {
  const DISH: Dish = {
    id: 'd1', name: 'Buffé', description: '', category: 'mains', price: 135, active: true, alcohol: false,
    imageKey: '', image: null, imageFocus: null, availableFrom: null, availableUntil: null,
  }
  function open(initial: Dish = DISH) {
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(
      <DishModal title="Redigera rätt" initial={initial} timeZone={ZONE}
        categories={[{ categoryId: 'mains', name: 'Varmrätter' }]} onSave={onSave} onCancel={vi.fn()} />,
    )
    fireEvent.click(screen.getByRole('button', { name: /^Tider/ }))
    return onSave
  }
  const save = () => screen.getByRole('button', { name: 'Spara ändringar' })
  const radio = (group: string, name: string) => within(screen.getByRole('radiogroup', { name: group })).getByRole('radio', { name })
  afterEach(() => vi.useRealTimers())

  it('is Alltid and Tills vidare by default', () => {
    open()
    expect(radio('Serveringstider', 'Alltid')).toBeChecked()
    expect(radio('Gäller', 'Tills vidare')).toBeChecked()
    expect(screen.queryByLabelText('Visas till')).toBeNull()
  })

  it('adds Lunch and Middag with one tap each and saves them', async () => {
    const user = userEvent.setup()
    const onSave = open()
    await user.click(radio('Serveringstider', 'Valda dagar och tider'))
    await user.click(save())
    expect(onSave).not.toHaveBeenCalled()
    expect(screen.getByText('Välj minst en tid.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Lunch' }))
    await user.click(screen.getByRole('button', { name: 'Middag' }))
    await user.click(save())
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ serving: [LUNCH, DINNER], availableUntil: null }))
  })

  it('shows what is wrong next to the field and saves nothing', async () => {
    const user = userEvent.setup()
    const onSave = open({ ...DISH, serving: [LUNCH] })
    const to = screen.getByLabelText('Till')
    await user.clear(to)
    await user.type(to, '1100')
    expect(screen.getByText('Start och slut kan inte vara samma tid.')).toBeInTheDocument()
    await user.click(save())
    expect(onSave).not.toHaveBeenCalled()
    await user.clear(to)
    await user.type(to, '0100')
    expect(screen.getByLabelText('Till (nästa dag)')).toBeInTheDocument()
    for (const day of ['Mån', 'Tis', 'Ons', 'Tor', 'Fre']) await user.click(screen.getByRole('button', { name: day }))
    expect(screen.getByText('Välj minst en dag.')).toBeInTheDocument()
    await user.click(save())
    expect(onSave).not.toHaveBeenCalled()
  })

  it('allows at most six periods, and Alltid clears them', async () => {
    const user = userEvent.setup()
    const onSave = open({ ...DISH, serving: Array.from({ length: 6 }, () => LUNCH) })
    expect(screen.queryByRole('button', { name: 'Egen tid' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Ta bort tid 1' }))
    expect(screen.getByRole('button', { name: 'Egen tid' })).toBeInTheDocument()
    await user.click(radio('Serveringstider', 'Alltid'))
    await user.click(save())
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ serving: null }))
  })

  it('keeps stored dates of an old dish, and Tills vidare removes only the end', async () => {
    const user = userEvent.setup()
    const onSave = open({ ...DISH, availableFrom: '2026-11-01T10:00:00Z', availableUntil: '2027-03-01T10:00:00Z' })
    expect(radio('Gäller', 'Till datum')).toBeChecked()
    expect(screen.getByLabelText('Visas från')).toHaveValue('01/11/2026')
    await user.click(radio('Gäller', 'Tills vidare'))
    await user.click(save())
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ availableFrom: '2026-11-01T10:00:00Z', availableUntil: null }))
  })

  it('Till datum needs a date', async () => {
    const user = userEvent.setup()
    const onSave = open()
    await user.click(radio('Gäller', 'Till datum'))
    expect(screen.getByText('Välj datum och tid.')).toBeInTheDocument()
    await user.click(save())
    expect(onSave).not.toHaveBeenCalled()
    await user.type(screen.getByLabelText('Visas till'), '01032030')
    await user.type(screen.getByLabelText('Visas till, tid'), '1400')
    await user.click(save())
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ availableUntil: '2030-03-01T13:00:00Z' }))
  })
})
