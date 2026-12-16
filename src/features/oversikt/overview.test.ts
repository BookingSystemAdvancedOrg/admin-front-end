import { describe, expect, it } from 'vitest'
import { stepsFromServer } from './overview'
import { PHONE_SUB, serverChecklist } from './setupFixture'

describe('stepsFromServer', () => {
  it('shows the server steps for the chosen location, in its order and with its labels', () => {
    const steps = stepsFromServer(serverChecklist({ dpa: 'done', hours: 'done' }), 'loc-1')
    expect(steps.map((s) => s.id)).toEqual(['dpa', 'hours', 'menu', 'printers', 'layout', 'stripe', 'staff', 'google', 'phone'])
    expect(steps[0]).toMatchObject({ label: 'Godkänn personuppgiftsbiträdesavtalet', done: true, state: 'done', to: '/avtal', skippable: false })
    expect(steps[2]).toMatchObject({ id: 'menu', done: false, state: 'open', to: '/meny', locationId: 'loc-1', skippable: true })
    expect(steps[5].locationId).toBeUndefined()
  })

  it('counts skipped as finished and says how it was skipped', () => {
    const steps = stepsFromServer(serverChecklist({ stripe: 'skipped', printers: 'skipped', google: 'skipped' }, { skippedHere: ['stripe'] }), 'loc-1')
    const by = Object.fromEntries(steps.map((s) => [s.id, s]))
    expect(by.stripe).toMatchObject({ done: true, state: 'skipped', skippedHere: true, later: 'Överhoppat' })
    expect(by.printers).toMatchObject({ done: true, skippedHere: false, later: 'Inga skrivare än' })
    expect(by.google.later).toBe('Ingen Google-profil')
  })

  it('a step the server could not check is unknown, not done', () => {
    const step = stepsFromServer(serverChecklist({}, { unknown: ['menu'] }), 'loc-1').find((s) => s.id === 'menu')!
    expect(step.done).toBeNull()
    expect(step.state).toBeNull()
  })

  it('a location the server has not seen yet is open', () => {
    const step = stepsFromServer(serverChecklist({ hours: 'done' }), 'loc-new').find((s) => s.id === 'hours')!
    expect(step.done).toBeNull()
  })

  it('links the phone step to its first open sub-step and labels the sub-steps', () => {
    const list = serverChecklist()
    const phone = list.steps.find((s) => s.id === 'phone')!
    phone.locations![0].sub = PHONE_SUB.map((id, i) => ({ id, done: i < 2 }))
    const step = stepsFromServer(list, 'loc-1').find((s) => s.id === 'phone')!
    expect(step.to).toBe('/telefon?flik=installningar&steg=nummer')
    expect(step.sub?.map((x) => x.label)).toEqual(['Namn', 'Tider', 'Booqy-nummer', 'Vidarekoppling', 'Provsamtal'])
  })

  it('shows a step admin does not know yet with the server label', () => {
    const list = serverChecklist({})
    list.steps.push({ id: 'logo', label: 'Ladda upp logga', labelEn: 'Logo', scope: 'tenant', skippable: true, state: 'open', known: true })
    const step = stepsFromServer(list, 'loc-1').at(-1)!
    expect(step).toMatchObject({ label: 'Ladda upp logga', to: '/', done: false })
  })

  it('nothing without a list', () => {
    expect(stepsFromServer(null, 'loc-1')).toEqual([])
  })
})
