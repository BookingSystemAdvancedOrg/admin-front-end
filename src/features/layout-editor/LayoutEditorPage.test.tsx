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
    if (id && method === 'DELETE') server = server.filter((e) => e.elementId !== id)
    if (id && method === 'PUT') server = server.map((e) => (e.elementId === id ? { ...e, ...JSON.parse(String(init?.body)) } : e))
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
