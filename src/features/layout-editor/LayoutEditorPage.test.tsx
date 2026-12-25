import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../shared/api'
import LayoutEditorPage from './LayoutEditorPage'
import type { LayoutElement, LayoutElementCreate } from './layoutApi'

const place = vi.hoisted(() => ({ id: 'loc-1' }))
vi.mock('../../shared/api', async (orig) => ({
  ...(await orig<typeof import('../../shared/api')>()),
  apiFetch: vi.fn(),
}))
vi.mock('../auth/useAuth', () => ({
  useAuth: () => ({ email: 'a@example.se', sub: 's1', groups: ['owner_user'] }),
}))
vi.mock('../../shared/location', async (orig) => ({
  ...(await orig<typeof import('../../shared/location')>()),
  useLocationId: () => ({ locationId: place.id, resolving: false, setLocationId: () => {} }),
  getStoredLocationId: () => 'loc-1',
}))
vi.mock('../../shared/tenant', async (orig) => ({
  ...(await orig<typeof import('../../shared/tenant')>()),
  useTenant: () => ({ tenant: null }),
}))
vi.mock('../../shared/AdminTopbar', () => ({
  AdminTopbar: ({ actions }: { actions?: ReactNode }) => <div>{actions}</div>,
}))

const stamp = { updatedBy: 's1', updatedAt: '2026-12-01T10:00:00Z' }
const element = (el: Partial<LayoutElement>): LayoutElement =>
  ({ elementId: 'x', type: 'table', x: 0, y: 0, z: 0, width: 1, height: 0.8, depth: 1, rotationY: 0, ...stamp, ...el })

/** Ett litet layout-API: listan, skapa, ändra, ta bort och publicera. */
let server: LayoutElement[]
let calls: string[]
/** Den publicerade versionens innehåll (annars samma som utkastet). */
let liveElements: LayoutElement[] | null
let posts: number
let listFails: boolean
/** Håller versionslistan tills den släpps. */
let versionsGate: Promise<void> | null
/** Håller nästa svar på listan, med innehållet från när den frågades. */
let listGate: Promise<void> | null
/** Håller varje POST (sparning och publicering) tills den släpps. */
let postGate: Promise<void> | null
/** Vilket POST i ordningen som går fel, och om det hann sparas innan svaret tappades. */
let failPost: { nth: number; stored: boolean } | null
/** Ett PUT eller DELETE på elementet som går fel, och om det hann gå fram innan svaret tappades. */
let failWrite: { id: string; stored: boolean } | null

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  server = [
    element({ elementId: 'floor-s', type: 'floor', name: 'Våning 1', level: 0 }),
    element({ elementId: 't-old', x: 4, z: 4, shape: 'rect', seats: 4, floorId: 'floor-s' }),
  ]
  calls = []
  posts = 0
  listFails = false
  failPost = null
  failWrite = null
  versionsGate = null
  listGate = null
  liveElements = null
  postGate = null
  place.id = 'loc-1'
  vi.mocked(api.apiFetch).mockReset()
  vi.mocked(api.apiFetch).mockImplementation((async (path: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    calls.push(`${method} ${path}`)
    if (path.endsWith('/layout-elements/items')) {
      if (method === 'GET') {
        if (listFails) throw new api.ApiError(504, 'timeout')
        const items = [...server]
        await listGate
        return { items }
      }
      await postGate
      posts += 1
      const saved = element({ ...(JSON.parse(String(init?.body)) as LayoutElementCreate), elementId: `new-${posts}` })
      const fails = failPost?.nth === posts ? failPost : null
      if (!fails || fails.stored) server.push(saved)
      if (fails) throw new api.ApiError(504, 'timeout')
      return saved
    }
    const id = path.split('/layout-elements/items/')[1]
    const lost = id && method !== 'GET' && failWrite?.id === id ? failWrite : null
    if (lost && !lost.stored) throw new api.ApiError(504, 'timeout')
    if (id && method === 'DELETE') server = server.filter((e) => e.elementId !== id)
    if (id && method === 'PUT') server = server.map((e) => (e.elementId === id ? { ...e, ...JSON.parse(String(init?.body)) } : e))
    if (lost) throw new api.ApiError(504, 'timeout')
    if (id && method === 'PUT') return server.find((e) => e.elementId === id)
    if (path.endsWith('/layout/versions')) {
      await versionsGate
      return { items: [{ version: 1, label: 'Version 1', isCurrent: true, elements: liveElements ?? [...server] }] }
    }
    if (path.endsWith('/layout/publish')) await postGate
    if (path.endsWith('/layout/publish')) return { version: 1, label: 'Version 1', elements: server }
    return { items: [] }
  }) as typeof api.apiFetch)
})

const open = () => render(<MemoryRouter><LayoutEditorPage /></MemoryRouter>)
const writes = () => calls.filter((c) => !c.startsWith('GET '))
const tables = () => server.filter((e) => e.type === 'table')
const drawnTables = () => new Set([...document.querySelectorAll('[data-sel-kind="table"]')].map((el) => el.getAttribute('data-sel-id'))).size
const button = (name: string) => screen.getByRole('button', { name })
// Verktygsradens Fyrkant; den första träffen.
const addTable = () => fireEvent.click(screen.getAllByRole('button', { name: /^Fyrkant/ })[0])

describe('LayoutEditorPage, layouten kunde inte hämtas', () => {
  it('does not publish an empty editor over the saved tables', async () => {
    listFails = true
    open()
    await screen.findByRole('button', { name: 'Försök igen' })
    expect(button('Publicera layout')).toBeDisabled()

    listFails = false
    fireEvent.click(button('Publicera layout'))
    addTable()
    expect(button('Spara utkast')).toBeDisabled()
    expect(writes()).toEqual([])
    expect(tables()).toHaveLength(1)
  })

  it('loads on Försök igen', async () => {
    const user = userEvent.setup()
    listFails = true
    open()
    const retry = await screen.findByRole('button', { name: 'Försök igen' })
    listFails = false
    await user.click(retry)
    await waitFor(() => expect(button('Publicera layout')).toBeEnabled())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('loads by itself when the network is back', async () => {
    listFails = true
    open()
    await screen.findByRole('alert')
    listFails = false
    fireEvent(window, new Event('online'))
    await waitFor(() => expect(button('Publicera layout')).toBeEnabled())
  })
})

describe('LayoutEditorPage, Se live och utkastet', () => {
  const tick = () => act(() => new Promise<void>((r) => setTimeout(r, 0)))
  const backToDraft = () => {
    const back = screen.queryByRole('button', { name: 'Se utkast' })
    if (back) fireEvent.click(back)
  }
  const publishDraft = async () => {
    await waitFor(() => expect(button('Publicera layout')).toBeEnabled())
    fireEvent.click(button('Publicera layout'))
    await waitFor(() => expect(calls.some((c) => c.includes('/layout/publish'))).toBe(true))
  }

  it('never puts the unloaded editor back over the saved tables', async () => {
    listFails = true
    open()
    await screen.findByRole('button', { name: 'Försök igen' })
    fireEvent.click(button('Se live'))
    await tick()
    listFails = false
    fireEvent(window, new Event('online'))
    await tick()
    backToDraft()
    await publishDraft()
    expect(writes().filter((c) => c.startsWith('DELETE'))).toEqual([])
    expect(tables()).toHaveLength(1)
  })

  it('keeps a draft that loads during live view', async () => {
    const view = open()
    await waitFor(() => expect(button('Se live')).toBeEnabled())
    fireEvent.click(button('Se live'))
    await screen.findByRole('button', { name: 'Se utkast' })
    // Platsen byts medan den publicerade versionen visas.
    server = [
      element({ elementId: 'floor-2', type: 'floor', name: 'Våning 1', level: 0 }),
      element({ elementId: 't-2', x: 6, z: 6, shape: 'rect', seats: 2, floorId: 'floor-2' }),
    ]
    place.id = 'loc-2'
    view.rerender(<MemoryRouter><LayoutEditorPage /></MemoryRouter>)
    await tick()
    backToDraft()
    await publishDraft()
    expect(writes().filter((c) => c.startsWith('DELETE'))).toEqual([])
    expect(tables().map((t) => t.elementId)).toEqual(['t-2'])
  })

  it('keeps a table added while the live version was loading', async () => {
    let release = () => {}
    versionsGate = new Promise((r) => (release = r))
    open()
    await waitFor(() => expect(button('Se live')).toBeEnabled())
    fireEvent.click(button('Se live'))
    addTable()
    release()
    await screen.findByRole('button', { name: 'Se utkast' })
    backToDraft()
    await publishDraft()
    expect(tables()).toHaveLength(2)
  })

  it('cannot open the live version while saving or publishing', async () => {
    let release = () => {}
    const hold = () => (postGate = new Promise((r) => (release = r)))
    open()
    await waitFor(() => expect(button('Se live')).toBeEnabled())
    addTable()
    hold()
    fireEvent.click(button('Spara utkast'))
    expect(button('Se live')).toBeDisabled()
    release()
    await waitFor(() => expect(button('Se live')).toBeEnabled())

    hold()
    fireEvent.click(button('Publicera layout'))
    await screen.findByRole('button', { name: 'Publicerar…' })
    expect(button('Se live')).toBeDisabled()
    release()
    await waitFor(() => expect(button('Se live')).toBeEnabled())
  })

  it('cannot save or publish while the live version is on its way', async () => {
    let release = () => {}
    versionsGate = new Promise((r) => (release = r))
    open()
    await waitFor(() => expect(button('Se live')).toBeEnabled())
    addTable()
    expect(button('Spara utkast')).toBeEnabled()
    fireEvent.click(button('Se live'))
    expect(button('Spara utkast')).toBeDisabled()
    expect(button('Publicera layout')).toBeDisabled()
    release()
    await screen.findByRole('button', { name: 'Se utkast' })
  })

  it('puts a refresh that lands during live view in the draft, not on the live canvas', async () => {
    let release = () => {}
    open()
    await waitFor(() => expect(button('Se live')).toBeEnabled())
    // En kollega lägger till ett bord; hämtningen av det pågår när live öppnas.
    const published = server
    server = [...server, element({ elementId: 't-colleague', x: 9, z: 9, shape: 'rect', seats: 2, floorId: 'floor-s' })]
    listGate = new Promise((r) => (release = r))
    fireEvent(window, new Event('online'))
    await tick()
    liveElements = published
    fireEvent.click(button('Se live'))
    await screen.findByRole('button', { name: 'Se utkast' })
    expect(drawnTables()).toBe(1)
    release()
    await tick()
    expect(drawnTables()).toBe(1)
    fireEvent.click(button('Se utkast'))
    await waitFor(() => expect(drawnTables()).toBe(2))
    listGate = null
    addTable()
    await publishDraft()
    expect(writes().filter((c) => c.startsWith('DELETE'))).toEqual([])
    expect(tables().map((t) => t.elementId)).toContain('t-colleague')
  })
})

describe('LayoutEditorPage, sparningen avbröts halvvägs', () => {
  async function saveTwice(stored: boolean) {
    const user = userEvent.setup()
    open()
    await waitFor(() => expect(button('Publicera layout')).toBeEnabled())
    addTable()
    addTable()
    addTable()
    failPost = { nth: 2, stored }
    await user.click(button('Spara utkast'))
    await screen.findAllByRole('alert')
    await waitFor(() => expect(button('Spara utkast')).toBeEnabled())
    await user.click(button('Spara utkast'))
    await waitFor(() => expect(button('Spara utkast')).toBeDisabled())
  }

  it('creates only the remaining tables on the next try', async () => {
    await saveTwice(false)
    expect(tables()).toHaveLength(4)
    // Tre nya plus det misslyckade försöket.
    expect(posts).toBe(4)
  })

  it('does not duplicate a table whose response was lost', async () => {
    await saveTwice(true)
    expect(tables()).toHaveLength(4)
    expect(posts).toBe(3)
  })

  it('does not publish when the saved draft has tables on top of each other', async () => {
    const user = userEvent.setup()
    open()
    await waitFor(() => expect(button('Publicera layout')).toBeEnabled())
    // Sparat på annat håll efter inläsningen: två bord ovanpå varandra.
    server.push(
      element({ elementId: 't-a', x: 9, z: 9, floorId: 'floor-s' }),
      element({ elementId: 't-b', x: 9, z: 9, floorId: 'floor-s' }),
    )
    addTable()
    await user.click(button('Publicera layout'))
    await screen.findAllByText(/publicera igen/)
    expect(calls.filter((c) => c.includes('/layout/publish'))).toEqual([])
  })
})

describe('LayoutEditorPage, ångra efter en sparning som avbröts halvvägs', () => {
  const tableEl = (id: string) => document.querySelector(`[data-sel-id="${id}"]`)!
  const remove = (id: string) => {
    fireEvent.pointerDown(tableEl(id), { button: 0 })
    fireEvent.pointerUp(tableEl(id))
    fireEvent.keyDown(window, { key: 'Delete' })
  }
  const moveAll = () => {
    fireEvent.keyDown(window, { key: 'a', metaKey: true })
    fireEvent.keyDown(window, { key: 'ArrowRight' })
  }
  const ready = async () => {
    // Som editorn själv sparar borden: annars skrivs de om av varje sparning och döljer felet.
    server = server.map((e) => (e.type === 'table' ? { ...e, height: 0.75, zone: 'Mitten' } : e))
    open()
    await waitFor(() => expect(button('Publicera layout')).toBeEnabled())
  }
  const saveFails = async () => {
    fireEvent.click(button('Spara utkast'))
    await screen.findAllByRole('alert')
    await waitFor(() => expect(button('Publicera layout')).toBeEnabled())
    failPost = null
    failWrite = null
  }
  const publishNow = async () => {
    fireEvent.click(button('Publicera layout'))
    await waitFor(() => expect(calls.some((c) => c.endsWith('/layout/publish'))).toBe(true))
  }
  const spots = () => tables().map((t) => [t.x, t.z]).sort()

  it('publishes the deleted table again when the owner undid the change', async () => {
    await ready()
    remove('t-old')
    addTable()
    failPost = { nth: 1, stored: false }
    await saveFails()
    expect(tables()).toEqual([])

    fireEvent.click(button('Ångra ändringar'))
    expect(drawnTables()).toBe(1)
    await publishNow()
    expect(spots()).toEqual([[4, 4]])
    const order = writes()
    expect(order.findLastIndex((c) => c.endsWith('/items'))).toBeLessThan(order.findIndex((c) => c.endsWith('/layout/publish')))
  })

  it('keeps the undone table through a live refresh, as an unsaved change', async () => {
    await ready()
    remove('t-old')
    addTable()
    failPost = { nth: 1, stored: false }
    await saveFails()
    fireEvent.click(button('Ångra ändringar'))
    fireEvent(window, new Event('online'))
    await act(() => new Promise<void>((r) => setTimeout(r, 0)))
    expect(drawnTables()).toBe(1)
    expect(button('Spara utkast')).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Ångra ändringar' })).toBeNull()
    fireEvent.click(button('Spara utkast'))
    await waitFor(() => expect(button('Spara utkast')).toBeDisabled())
    expect(spots()).toEqual([[4, 4]])
  })

  it.each([false, true])('moves the first table back when the second one failed (its answer lost: %s)', async (stored) => {
    server.push(element({ elementId: 't-two', x: 8, z: 8, shape: 'rect', seats: 4, floorId: 'floor-s' }))
    await ready()
    moveAll()
    failWrite = { id: 't-two', stored }
    await saveFails()
    expect(spots()).not.toEqual([[4, 4], [8, 8]])
    fireEvent.click(button('Ångra ändringar'))
    await publishNow()
    expect(spots()).toEqual([[4, 4], [8, 8]])
  })

  it('restores a table whose DELETE went through without an answer', async () => {
    await ready()
    remove('t-old')
    failWrite = { id: 't-old', stored: true }
    await saveFails()
    expect(tables()).toEqual([])
    fireEvent.click(button('Ångra ändringar'))
    await publishNow()
    expect(spots()).toEqual([[4, 4]])
  })

  it('still finishes the deletion when the owner saves again instead', async () => {
    await ready()
    remove('t-old')
    addTable()
    failWrite = { id: 't-old', stored: false }
    await saveFails()
    expect(tables()).toHaveLength(1)
    fireEvent.click(button('Spara utkast'))
    await waitFor(() => expect(button('Spara utkast')).toBeDisabled())
    expect(tables().map((t) => t.elementId)).toEqual(['new-1'])
  })
})

describe('LayoutEditorPage, medan utkastet sparas', () => {
  it('takes no edits, so none can vanish when the save lands', async () => {
    let release = () => {}
    open()
    await waitFor(() => expect(button('Publicera layout')).toBeEnabled())
    addTable()
    postGate = new Promise((r) => (release = r))
    fireEvent.click(button('Spara utkast'))
    await screen.findByRole('button', { name: 'Sparar…' })
    expect(screen.getAllByRole('button', { name: /^Fyrkant/ })[0]).toBeDisabled()
    expect(button('Ångra')).toBeDisabled()
    expect(screen.getByTitle(/^Lägg till våning/)).toBeDisabled()
    // Kortkommandon går förbi knapparna.
    fireEvent.keyDown(window, { key: 't' })
    fireEvent.keyDown(window, { key: 'Delete' })
    fireEvent.keyDown(window, { key: 'z', metaKey: true })
    expect(drawnTables()).toBe(2)
    release()
    await waitFor(() => expect(button('Spara utkast')).toBeDisabled())
    await waitFor(() => expect(screen.getAllByRole('button', { name: /^Fyrkant/ })[0]).toBeEnabled())
    expect(drawnTables()).toBe(2)
    expect(tables()).toHaveLength(2)
    addTable()
    expect(drawnTables()).toBe(3)
  })
})

describe('LayoutEditorPage, vyn och våningen', () => {
  beforeEach(() => localStorage.clear())
  const world = () => document.querySelector<HTMLElement>('.floor-world')!
  const spin = () => world().style.getPropertyValue('--spin')

  it('starts straight in 3D; 2D has no rotate buttons, is always straight and is remembered', () => {
    const view = open()
    expect(spin()).toBe('0deg')
    expect(button('3D')).toHaveClass('active')
    expect(world()).toHaveClass('is-3d')
    fireEvent.click(button('Rotera medurs'))
    expect(spin()).toBe('45deg')
    fireEvent.click(button('2D'))
    expect(world()).not.toHaveClass('is-3d')
    expect(spin()).toBe('0deg')
    expect(screen.queryByRole('button', { name: /^Rotera/ })).not.toBeInTheDocument()
    view.unmount()
    open()
    expect(button('2D')).toHaveClass('active')
  })

  it('locks the empty canvas under Försök igen when the layout could not load', async () => {
    listFails = true
    open()
    const retry = await screen.findByRole('button', { name: 'Försök igen' })
    expect(retry.closest('.floor-scene')).not.toBeNull()
    expect(document.querySelector('.layout-prep')).toHaveClass('is-done')
    expect(screen.getAllByRole('button', { name: /^Fyrkant/ })[0]).toBeDisabled()
  })

  it('keeps a floor\'s own name when another floor is removed', async () => {
    server.push(element({ elementId: 'floor-2', type: 'floor', name: 'Uteservering', level: 1 }))
    open()
    await waitFor(() => expect(button('Publicera layout')).toBeEnabled())
    fireEvent.click(button('Mer för Våning 1'))
    fireEvent.click(button('Ta bort Våning 1'))
    fireEvent.click(await screen.findByRole('button', { name: 'Ta bort' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Våning 1' })).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Uteservering' })).toHaveClass('active')
  })

  it('removes a floor from the menu only after asking with the number of tables', async () => {
    server.push(element({ elementId: 'floor-2', type: 'floor', name: 'Våning 2', level: 1 }))
    open()
    await waitFor(() => expect(button('Publicera layout')).toBeEnabled())
    fireEvent.click(button('Mer för Våning 1'))
    fireEvent.click(button('Ta bort Våning 1'))
    expect(await screen.findByRole('alertdialog', { name: 'Ta bort Våning 1 och 1 bord?' })).toBeInTheDocument()
    fireEvent.click(button('Avbryt'))
    expect(screen.getByRole('button', { name: 'Våning 2' })).toBeInTheDocument()
    fireEvent.click(button('Mer för Våning 1'))
    fireEvent.click(button('Ta bort Våning 1'))
    fireEvent.click(await screen.findByRole('button', { name: 'Ta bort' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Våning 2' })).not.toBeInTheDocument())
  })
})
