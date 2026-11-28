import { describe, expect, it } from 'vitest'
import { featuresHave, pageFeature, pathAllowedBy, planAllows } from './plan'
import type { Tenant } from './tenant'

const plan = (features: Record<string, boolean>) => ({ entitlements: { maxLocations: null, features } }) as unknown as Tenant

describe('plan: page to feature', () => {
  it('knows what every gated page needs, sub-pages included', () => {
    expect(pageFeature('/bokningar')).toBe('reservations')
    expect(pageFeature('/bokningar/ny')).toBe('reservations')
    expect(pageFeature('/bestallningar/bord/ny')).toBe('ordering')
    expect(pageFeature('/catering/loc/req')).toBe('catering')
    expect(pageFeature('/cateringkalkyl')).toBe('catering')
    expect(pageFeature('/layout')).toEqual(['reservations', 'ordering'])
    expect(pageFeature('/telefon/samtal/c1')).toBe('phoneAgent')
    expect(pageFeature('/evenemang/e1/inslapp/o1')).toBe('events')
    expect(pageFeature('/kunder')).toBe('guestCrm')
    for (const free of ['/', '/statistik', '/meny', '/personal', '/installningar', '/hjalp', '/avtal']) expect(pageFeature(free), free).toBeUndefined()
  })

  it('stops pages outside the plan and lets the rest through', () => {
    const none = plan({})
    for (const p of ['/bokningar', '/bokningar/ny', '/bestallningar', '/catering', '/cateringkalkyl', '/layout', '/kunder', '/presentkort', '/marknadsforing']) {
      expect(planAllows(p, none), p).toBe(false)
    }
    for (const p of ['/', '/meny', '/statistik', '/installningar']) expect(planAllows(p, none), p).toBe(true)
    expect(planAllows('/layout', plan({ ordering: true }))).toBe(true)
    expect(planAllows('/bokningar?datum=2026-11-28', plan({ reservations: true }))).toBe(true)
    expect(planAllows('/marknadsforing', plan({ socialPosting: true }))).toBe(true)
  })

  it('checks settings branches in the hash', () => {
    expect(pathAllowedBy({}, '/installningar#bord')).toBe(false)
    expect(pathAllowedBy({}, '/installningar#avbokning')).toBe(false)
    expect(pathAllowedBy({ reservations: true }, '/installningar#bord')).toBe(true)
    expect(pathAllowedBy({}, '/installningar#skrivare')).toBe(false)
    expect(pathAllowedBy({}, '/installningar#profil')).toBe(true)
  })

  it('waits while the restaurant loads', () => {
    expect(planAllows('/bokningar', null)).toBe(true)
  })

  it('reads a list as any one of them', () => {
    expect(featuresHave({ ordering: true }, ['reservations', 'ordering'])).toBe(true)
    expect(featuresHave({}, ['reservations', 'ordering'])).toBe(false)
    expect(featuresHave({}, undefined)).toBe(true)
  })
})
