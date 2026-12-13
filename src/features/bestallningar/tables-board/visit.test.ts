import { describe, expect, it } from 'vitest'
import type { Course, Tab, TabItem } from '../table-order/types'
import { nextAction, visitStep } from './visit'

const item = (course: Course, state: TabItem['state'] = 'sent'): TabItem =>
  ({ itemId: `${course}-${state}`, name: course, quantity: 1, unitPrice: 100, course, state, options: [], round: 1 }) as unknown as TabItem
const tab = (items: TabItem[], extra: Partial<Tab> = {}): Tab =>
  ({ tabId: 't', tableId: 'b', tableLabel: '4', status: 'open', items, rounds: [], openedAt: '', version: 1, ...extra }) as unknown as Tab

describe('where the visit stands', () => {
  it('arrived, then drinks, food, pay and left in that order', () => {
    expect(visitStep({ arrived: false })).toBe('arrived')
    expect(visitStep({ arrived: true })).toBe('drinks')
    expect(visitStep({ arrived: true, tab: tab([item('drinks')]) })).toBe('food')
    expect(visitStep({ arrived: true, tab: tab([item('drinks'), item('mains')]) })).toBe('pay')
    expect(visitStep({ arrived: true, tab: tab([], { status: 'closed' }) })).toBe('left')
  })

  it('food without drinks never sends staff back for drinks', () => {
    expect(visitStep({ arrived: true, tab: tab([item('mains')]) })).toBe('pay')
  })

  it('a held course is ordered but not sent: the rail stays on it', () => {
    expect(visitStep({ arrived: true, tab: tab([item('drinks', 'held')]) })).toBe('drinks')
    expect(visitStep({ arrived: true, tab: tab([item('drinks'), item('mains', 'held')]) })).toBe('food')
  })

  it('Betala only once nothing is cooking', () => {
    const cookingTab = tab([item('mains')], { rounds: [{ round: 1, tickets: [{ stationId: 'k', status: 'preparing' }] }] as unknown as Tab['rounds'] })
    const k = { ...cookingTab, items: cookingTab.items.map((i) => ({ ...i, stationId: 'k' })) } as Tab
    expect(visitStep({ arrived: true, tab: k })).toBe('food')
    expect(nextAction(k)).toEqual({ kind: 'add', label: 'Lägg till' })
  })

  it('a voided drink does not count', () => {
    expect(visitStep({ arrived: true, tab: tab([item('drinks', 'void')]) })).toBe('drinks')
  })
})

describe('the one next step on an open tab', () => {
  it('sends what is waiting first', () => {
    expect(nextAction(tab([item('drinks'), item('mains', 'held')]))).toEqual({ kind: 'fire', label: 'Skicka varmrätt', course: 'mains' })
  })

  it('takes the order, then the food, then the payment', () => {
    expect(nextAction(tab([]))).toEqual({ kind: 'add', label: 'Ta beställning' })
    expect(nextAction(tab([item('drinks')]))).toEqual({ kind: 'add', label: 'Beställ mat' })
    expect(nextAction(tab([item('drinks'), item('desserts')]))).toEqual({ kind: 'pay', label: 'Betald' })
  })

  it('an unpaid tab off its table only waits for the payment', () => {
    expect(nextAction(tab([item('mains', 'held')], { parkedAt: '2026-12-13T20:00:00Z' }))).toEqual({ kind: 'pay', label: 'Betald' })
  })
})
