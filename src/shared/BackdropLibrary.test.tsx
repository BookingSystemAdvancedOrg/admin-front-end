import { render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BackdropLibrary } from './BackdropLibrary'
import { dropFile } from '../test/dropFile'

const store = vi.hoisted(() => ({
  uploadBackdrop: vi.fn(),
  selectBackdrop: vi.fn(),
  lib: { loaded: true, items: [] as unknown[], max: 12, selectedId: null as string | null },
}))
vi.mock('./backdropStore', async (orig) => ({
  ...(await orig<typeof import('./backdropStore')>()),
  getLibrary: () => store.lib,
  subscribeLibrary: () => () => {},
  loadLibrary: vi.fn(),
  uploadBackdrop: store.uploadBackdrop,
  selectBackdrop: store.selectBackdrop,
}))

beforeEach(() => {
  store.uploadBackdrop.mockReset()
  store.selectBackdrop.mockReset()
  store.lib.selectedId = null
  store.lib.items = []
})

describe('BackdropLibrary drop', () => {
  it('an image dropped on the upload tile goes through the same upload as a picked one', async () => {
    store.uploadBackdrop.mockResolvedValue(null)
    render(<BackdropLibrary />)
    const file = new File(['x'], 'vy.jpg', { type: 'image/jpeg' })
    dropFile(screen.getByTestId('backdrop-upload-drop'), file)
    await waitFor(() => expect(store.uploadBackdrop).toHaveBeenCalledWith(file, expect.any(Function)))
  })

  it('a dropped non-image shows the same error as picking one', async () => {
    store.uploadBackdrop.mockResolvedValue('not-image')
    render(<BackdropLibrary />)
    dropFile(screen.getByTestId('backdrop-upload-drop'), new File(['x'], 'meny.pdf', { type: 'application/pdf' }))
    expect(await screen.findByText(/Det där är ingen bild/)).toBeInTheDocument()
  })

  it('a full library takes no drop', () => {
    store.lib.items = Array.from({ length: 12 }, (_, i) => ({ id: `b${i}`, url: 'u', thumbUrl: 't', uploadedAt: '2026-01-01', width: 1, height: 1 }))
    render(<BackdropLibrary />)
    dropFile(screen.getByTestId('backdrop-upload-drop'), new File(['x'], 'vy.jpg', { type: 'image/jpeg' }))
    expect(store.uploadBackdrop).not.toHaveBeenCalled()
    expect(screen.getByTestId('backdrop-upload-drop')).not.toHaveClass('is-dropping')
  })
})

describe('BackdropLibrary tick', () => {
  const item = { id: 'b0', url: 'u', thumbUrl: 't', uploadedAt: '2026-01-01', width: 1, height: 1 }

  it('unticking the chosen picture goes back to the default background and keeps the picture', async () => {
    store.lib.items = [item]
    store.lib.selectedId = 'b0'
    store.selectBackdrop.mockResolvedValue(true)
    render(<BackdropLibrary />)
    screen.getByRole('button', { name: 'Avmarkera, använd Booqys bakgrund' }).click()
    await waitFor(() => expect(store.selectBackdrop).toHaveBeenCalledWith(null, undefined))
    expect(screen.getByRole('img')).toBeInTheDocument()
  })

  it('says so and retries when the untick is not saved', async () => {
    store.lib.items = [item]
    store.lib.selectedId = 'b0'
    store.selectBackdrop.mockResolvedValue(false)
    render(<BackdropLibrary />)
    screen.getByRole('button', { name: 'Avmarkera, använd Booqys bakgrund' }).click()
    expect(await screen.findByText(/Bakgrunden kunde inte ändras/)).toBeInTheDocument()
    screen.getByRole('button', { name: /Försök igen/ }).click()
    await waitFor(() => expect(store.selectBackdrop).toHaveBeenCalledTimes(2))
  })
})
