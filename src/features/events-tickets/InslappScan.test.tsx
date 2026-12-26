import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from './api'
import InslappPage from './InslappPage'
import { signature } from './scanStore'

vi.mock('./api', async (orig) => ({
  ...(await orig<typeof import('./api')>()),
  getGuestList: vi.fn(), sendCheckIns: vi.fn(),
}))
/** Koden framför kameran. */
let shown: string | null = null
const jsQR = vi.hoisted(() => vi.fn())
vi.mock('jsqr', () => ({ default: jsQR }))

const KEY = 'ab'.repeat(32)
const stop = vi.fn()
const getUserMedia = vi.fn()
const drawn: number[][] = []

beforeEach(() => {
  shown = null
  drawn.length = 0
  stop.mockReset()
  jsQR.mockReset().mockImplementation(() => (shown ? { data: shown } : null))
  getUserMedia.mockReset().mockResolvedValue({ getTracks: () => [{ stop }] })
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true })
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(1920)
  vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(1080)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: (_v: unknown, _x: number, _y: number, w: number, h: number) => drawn.push([w, h]),
    getImageData: () => ({ data: new Uint8ClampedArray(4) }),
  } as never)
  vi.mocked(api.sendCheckIns).mockReset().mockImplementation(async (_l, _e, _o, batch) => ({
    results: batch.map((c) => ({ clientId: c.clientId, status: 'ok' as const })),
  }))
  vi.mocked(api.getGuestList).mockReset().mockResolvedValue({ scanKey: KEY, counters: { sold: 2, checkedIn: 0, capacity: 40 },
    tickets: [{ ticketId: 'TICKETAAA', typeId: 't', typeName: 'Entré', holderName: 'Sara Ek', status: 'valid' }] })
})
afterEach(() => {
  vi.restoreAllMocks()
  Reflect.deleteProperty(navigator, 'mediaDevices')
  Reflect.deleteProperty(window, 'BarcodeDetector')
})

async function openCamera(id: string) {
  const user = userEvent.setup()
  render(<MemoryRouter><InslappPage locationId="loc" eventId="ev" occurrenceId={`2036-12-01T18:00:00Z-${id}`} /></MemoryRouter>)
  await user.click(await screen.findByRole('button', { name: 'Skanna biljett' }))
  await screen.findByLabelText('Kamerabild för QR-koder')
  return user
}
const answer = () => document.querySelector('.evenemang-result')

describe('Skanna biljett', () => {
  it('reads with the bundled decoder when the browser has none, at most 640 px, and answers over the camera', async () => {
    const user = await openCamera('jsqr')
    await waitFor(() => expect(jsQR).toHaveBeenCalled())
    expect(drawn[0]).toEqual([640, 360])
    shown = `TICKETAAA.${await signature(KEY, 'TICKETAAA')}`
    await waitFor(() => expect(answer()).toHaveTextContent('Välkommen, Sara Ek'))
    expect(answer()?.querySelector('svg')).not.toBeNull()
    expect(screen.getByText('Välkommen, Sara Ek! Entré').closest('[aria-live="polite"]')).not.toBeNull()
    await waitFor(() => expect(api.sendCheckIns).toHaveBeenCalledTimes(1))
    // Svaret står i två sekunder, sedan syns bilden igen.
    await waitFor(() => expect(answer()).toBeNull(), { timeout: 3000 })
    await user.click(screen.getByRole('button', { name: 'Stäng kameran' }))
    expect(stop).toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Skanna biljett' })).toBeInTheDocument()
  })

  it('warns when the same ticket is shown again after it left the picture, not while it is held still', async () => {
    const user = await openCamera('twice')
    const code = `TICKETAAA.${await signature(KEY, 'TICKETAAA')}`
    shown = code
    await waitFor(() => expect(answer()).toHaveTextContent('Välkommen, Sara Ek'))
    // En enstaka bild som inte går att läsa: koden är kvar framför kameran.
    const frames = jsQR.mock.calls.length
    jsQR.mockImplementationOnce(() => null)
    await waitFor(() => expect(jsQR.mock.calls.length).toBeGreaterThan(frames + 3), { timeout: 3000 })
    expect(screen.getByText('Välkommen, Sara Ek! Entré')).toBeInTheDocument()
    expect(screen.queryByText(/Redan insläppt/)).toBeNull()

    // Nästa person visar en skärmbild av samma kod.
    shown = null
    await act(() => new Promise((done) => window.setTimeout(done, 2000)))
    shown = code
    await waitFor(() => expect(answer()).toHaveTextContent(/Redan insläppt/), { timeout: 3000 })
    expect(screen.queryByText('Välkommen, Sara Ek! Entré')).toBeNull()
    expect(api.sendCheckIns).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole('button', { name: 'Stäng kameran' }))
  }, 15000)

  it('says "Gäller inte" over the camera for a false code', async () => {
    await openCamera('false')
    shown = 'TICKETAAA.0123456789abcdef'
    await waitFor(() => expect(answer()).toHaveTextContent('Gäller inte'))
    expect(api.sendCheckIns).not.toHaveBeenCalled()
  })

  it("uses the browser's own reader when it reads QR codes", async () => {
    const detect = vi.fn(async () => [{ rawValue: '' }])
    Object.defineProperty(window, 'BarcodeDetector', { configurable: true,
      value: Object.assign(class { detect = detect }, { getSupportedFormats: async () => ['qr_code'] }) })
    await openCamera('native')
    await waitFor(() => expect(detect).toHaveBeenCalled())
    expect(jsQR).not.toHaveBeenCalled()
  })

  it('points to the code field when the camera is refused', async () => {
    getUserMedia.mockRejectedValue(new Error('NotAllowedError'))
    const user = userEvent.setup()
    render(<MemoryRouter><InslappPage locationId="loc" eventId="ev" occurrenceId="2036-12-01T18:00:00Z-refused" /></MemoryRouter>)
    await user.click(await screen.findByRole('button', { name: 'Skanna biljett' }))
    expect(await screen.findByText('Kameran gick inte att starta. Skriv in koden i stället.')).toBeInTheDocument()
    await act(async () => {})
    expect(screen.getByRole('button', { name: 'Skanna biljett' })).toBeInTheDocument()
  })
})
