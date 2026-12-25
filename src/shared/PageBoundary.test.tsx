import { readFileSync } from 'node:fs'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { lazy, Suspense } from 'react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { pages } from '../pages'
import { PageBoundary } from './PageBoundary'
import { useUnsavedGuard } from './unsaved'

const failing = () => lazy(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module: /assets/x.js')))

function page(Page: React.ComponentType, reload: () => void, resetKey = '/a', extra?: ReactNode) {
  return (
    <>
      <nav>Meny</nav>
      {extra}
      <PageBoundary resetKey={resetKey} reload={reload}>
        <Suspense fallback="Hämtar">
          <Page />
        </Suspense>
      </PageBoundary>
    </>
  )
}

function Unsaved() {
  useUnsavedGuard(true)
  return null
}

function Broken(): never {
  throw new Error('boom')
}

beforeEach(() => {
  vi.restoreAllMocks()
  sessionStorage.clear()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('PageBoundary', () => {
  it('en sida som inte går att hämta visar rutan, behåller menyn och laddar om en gång', async () => {
    const reload = vi.fn()
    const first = render(page(failing(), reload))
    expect(await screen.findByText('Sidan kunde inte hämtas')).toBeInTheDocument()
    expect(screen.getByText('Meny')).toBeInTheDocument()
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    first.unmount()
    // Efter omladdningen går det fortfarande inte: ingen slinga.
    render(page(failing(), reload))
    expect(await screen.findByText('Sidan kunde inte hämtas')).toBeInTheDocument()
    expect(reload).toHaveBeenCalledTimes(1)
    await userEvent.click(screen.getByRole('button', { name: 'Ladda om' }))
    expect(reload).toHaveBeenCalledTimes(2)
  })

  it('osparat arbete stoppar den automatiska omladdningen', async () => {
    const reload = vi.fn()
    const { rerender } = render(page(() => null, reload, '/a', <Unsaved />))
    rerender(page(failing(), reload, '/b', <Unsaved />))
    expect(await screen.findByText('Sidan kunde inte hämtas')).toBeInTheDocument()
    expect(reload).not.toHaveBeenCalled()
  })

  it('utan nät laddas inget om av sig självt', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const reload = vi.fn()
    render(page(failing(), reload))
    expect(await screen.findByText('Sidan kunde inte hämtas')).toBeInTheDocument()
    expect(reload).not.toHaveBeenCalled()
  })

  it('andra fel går att rapportera till Booqy, och nästa sida visas', async () => {
    const reload = vi.fn()
    const { rerender } = render(page(Broken, reload))
    expect(screen.getByRole('button', { name: 'Rapportera till Booqy' })).toBeInTheDocument()
    expect(reload).not.toHaveBeenCalled()
    rerender(page(() => <p>Nästa sida</p>, reload, '/b'))
    expect(await screen.findByText('Nästa sida')).toBeInTheDocument()
  })

  it('alla sidor som laddas sent förladdas', () => {
    const app = readFileSync('src/App.tsx', 'utf8')
    const loaders = [...app.matchAll(/\blazy\(([^)]*)/g)].map((m) => m[1])
    expect(loaders.length).toBeGreaterThan(20)
    for (const loader of loaders) {
      expect(loader).toMatch(/^pages\.\w+$/)
      expect(Object.keys(pages)).toContain(loader.slice('pages.'.length))
    }
  })
})
