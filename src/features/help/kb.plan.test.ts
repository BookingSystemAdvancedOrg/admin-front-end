import { describe, expect, it } from 'vitest'
import type { Tenant } from '../../shared/tenant'
import { KB, actionAllowed, entryVisible, viewOf } from './kb'

const owner = (features: Record<string, boolean>) =>
  ({ role: 'owner_user', entitlements: { maxLocations: null, features } }) as unknown as Tenant

const entry = (id: string) => KB.entries.find((e) => e.id === id)!

describe('help follows the plan', () => {
  it('hides booking and layout texts without reservations (layout comes back with ordering)', () => {
    const off = viewOf(owner({}))
    for (const id of ['bokning-ny', 'bokning-andra', 'bokning-ko', 'inst-bord', 'inst-avbokning', 'gast-boka', 'live-bokningar-idag', 'layout-rita', 'kom-igang-layout']) {
      expect(entryVisible(entry(id), off), id).toBe(false)
    }
    expect(entryVisible(entry('layout-rita'), viewOf(owner({ ordering: true })))).toBe(true)
    const on = viewOf(owner({ reservations: true }))
    for (const id of ['bokning-ny', 'inst-bord', 'layout-rita']) expect(entryVisible(entry(id), on), id).toBe(true)
    expect(entryVisible(entry('meny-ny-ratt'), off)).toBe(true)
  })

  it('drops buttons to pages and settings branches outside the plan', () => {
    const off = owner({ ordering: true })
    expect(actionAllowed({ id: 'a', label: 'Ny bokning', to: '/bokningar/ny', pageAction: 'new-booking' }, off)).toBe(false)
    expect(actionAllowed({ id: 'b', label: 'Bokning', to: '/installningar', hash: 'bord' }, off)).toBe(false)
    expect(actionAllowed({ id: 'c', label: 'Catering', to: '/cateringkalkyl' }, off)).toBe(false)
    expect(actionAllowed({ id: 'd', label: 'Skrivare', to: '/installningar', hash: 'skrivare' }, off)).toBe(true)
    expect(actionAllowed({ id: 'e', label: 'Layout', to: '/layout' }, off)).toBe(true)
    const on = owner({ reservations: true, catering: true })
    expect(actionAllowed({ id: 'a', label: 'Ny bokning', to: '/bokningar/ny', pageAction: 'new-booking' }, on)).toBe(true)
    expect(actionAllowed({ id: 'c', label: 'Catering', to: '/cateringkalkyl' }, on)).toBe(true)
  })
})
