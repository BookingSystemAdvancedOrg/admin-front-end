import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../shared/api'
import { describeError } from '../../shared/errors'
import * as api from '../../shared/api'
import type { Dish } from './data'
import {
  MENU_IMAGE_BASE_URL,
  menuImageUrl,
  dishChanges,
  toDish,
  dishAsCreate,
  updateMenuItem,
  uploadMenuImage,
  validateDishPrice,
  parsePrice,
  isStaleDish,
} from './menuApi'
import type { MenuItem, MenuItemCreate } from './menuApi'

vi.mock('../../shared/api', async () => {
  const actual =
    await vi.importActual<typeof import('../../shared/api')>('../../shared/api')
  return { ...actual, apiFetch: vi.fn() }
})

const mockedApiFetch = vi.mocked(api.apiFetch)

function menuItem(over: Partial<MenuItem> = {}): MenuItem {
  return {
    menuItemId: 'm1',
    name: 'Toast Skagen',
    description: 'Klassikern',
    price: 145,
    category: 'starters',
    imageKey: 'locations/loc-1/menu/img-1.webp',
    active: true,
    createdBy: 'sub-1',
    createdAt: '2026-09-01T10:00:00Z',
    updatedBy: 'sub-1',
    updatedAt: '2026-09-01T10:00:00Z',
    ...over,
  }
}

beforeEach(() => {
  mockedApiFetch.mockReset()
})


describe('toDish', () => {
  it('reads the focal point, with the centre and junk as null', () => {
    expect(toDish({ ...menuItem(), imageFocus: { x: 10, y: 90 } }).imageFocus).toEqual({ x: 10, y: 90 })
    expect(toDish({ ...menuItem(), imageFocus: { x: 50, y: 50 } }).imageFocus).toBeNull()
    expect(toDish(menuItem()).imageFocus).toBeNull()
    expect(toDish({ ...menuItem(), imageFocus: { x: 400, y: -3 } }).imageFocus).toEqual({ x: 100, y: 0 })
  })

  it('maps an API item to the UI shape', () => {
    const dish = toDish(menuItem())
    expect(dish).toMatchObject({
      id: 'm1',
      name: 'Toast Skagen',
      description: 'Klassikern',
      category: 'starters',
      price: 145,
      active: true,
      imageKey: 'locations/loc-1/menu/img-1.webp',
    })
    // Bild-URL:en beror på VITE_MENU_IMAGE_BASE_URL (satt i .env lokalt,
    // inte i CI): finns basen är den <bas>/<imageKey>, annars null.
    expect(dish.image).toBe(
      MENU_IMAGE_BASE_URL
        ? `${MENU_IMAGE_BASE_URL}/locations/loc-1/menu/img-1.webp`
        : null,
    )
  })

  it('builds the CDN URL as base + "/" + imageKey, never doubling slashes', () => {
    expect(menuImageUrl('')).toBeNull()
    if (MENU_IMAGE_BASE_URL) {
      expect(MENU_IMAGE_BASE_URL.endsWith('/')).toBe(false)
      expect(menuImageUrl('menu-images/locations/x/menu/y.png')).toBe(
        `${MENU_IMAGE_BASE_URL}/menu-images/locations/x/menu/y.png`,
      )
    } else {
      expect(menuImageUrl('menu-images/locations/x/menu/y.png')).toBeNull()
    }
  })
})

describe('validateDishPrice', () => {
  it('accepts zero, integers, and two decimals', () => {
    expect(validateDishPrice(0)).toBeNull()
    expect(validateDishPrice(195)).toBeNull()
    expect(validateDishPrice(129.5)).toBeNull()
    expect(validateDishPrice(129.55)).toBeNull()
  })

  it('caps a price at 10 000 kr (typo guard, same as the server)', () => {
    expect(validateDishPrice(10000)).toBeNull()
    expect(validateDishPrice(10000.01)).toBe('Priset får vara högst 10\u00a0000 kr.')
    expect(validateDishPrice(3500000)).not.toBeNull()
  })

  it('rejects negatives and more than two decimals', () => {
    expect(validateDishPrice(-1)).not.toBeNull()
    expect(validateDishPrice(129.555)).not.toBeNull()
    expect(validateDishPrice(Number.NaN)).not.toBeNull()
  })
})

describe('dishChanges', () => {
  const original: Dish = toDish(menuItem())

  function desired(over: Partial<MenuItemCreate> = {}): MenuItemCreate {
    return {
      name: original.name,
      description: original.description,
      price: original.price,
      category: original.category,
      imageKey: original.imageKey,
      active: original.active,
      ...over,
    }
  }

  it('sends inactiveUntil with the switch off, and clears it when switched on', () => {
    const until = '2026-12-03T13:00:00Z'
    expect(dishChanges(original, desired({ active: false, inactiveUntil: until }))).toEqual({ active: false, inactiveUntil: until })
    expect(dishChanges(original, desired({ active: false, inactiveUntil: null }))).toEqual({ active: false })
    const paused: Dish = { ...original, active: false, inactiveUntil: until }
    expect(dishChanges(paused, desired({ active: false, inactiveUntil: until }))).toEqual({})
    expect(dishChanges(paused, desired({ active: false, inactiveUntil: null }))).toEqual({ inactiveUntil: null })
    expect(dishChanges(paused, desired({ active: true }))).toEqual({ active: true, inactiveUntil: null })
    // a value left over with the switch on is never sent
    expect(dishChanges(original, desired({ active: true, inactiveUntil: until }))).toEqual({})
    expect(toDish(menuItem({ active: false, inactiveUntil: until })).inactiveUntil).toBe(until)
    expect(toDish(menuItem()).inactiveUntil).toBeNull()
  })

  it('sends the ticket station and combo parts only when they change, and clears them', () => {
    const combo: Dish = { ...original, station: 'kok', components: [{ name: 'Burgare' }, { name: 'Läsk', station: 'bar' }] }
    const same = desired({ station: 'kok', components: [{ name: 'Burgare' }, { name: 'Läsk', station: 'bar' }] })
    expect(dishChanges(combo, same)).toEqual({})
    expect(dishChanges(combo, { ...same, station: 'none' })).toEqual({ station: 'none' })
    expect(dishChanges(combo, { ...same, components: [] })).toEqual({ components: null })
    expect(toDish(menuItem()).station).toBeNull()
  })

  it('sends a changed or cleared schedule and skips an unchanged one', () => {
    const scheduled: Dish = { ...original, availableFrom: '2026-11-01T10:00:00Z', availableUntil: null }
    const keep = { ...desired(), availableFrom: '2026-11-01T10:00:00Z', availableUntil: null }
    expect(dishChanges(scheduled, keep)).toEqual({})
    expect(dishChanges(scheduled, { ...keep, availableFrom: null })).toEqual({ availableFrom: null })
    expect(dishChanges(scheduled, { ...keep, availableUntil: '2026-11-02T10:00:00Z' })).toEqual({
      availableUntil: '2026-11-02T10:00:00Z',
    })
  })

  it('sends a moved focal point, clears it on the centre and skips an unchanged one', () => {
    expect(dishChanges(original, desired({ imageFocus: { x: 50, y: 50 } }))).toEqual({})
    expect(dishChanges(original, desired({ imageFocus: { x: 20, y: 80 } }))).toEqual({ imageFocus: { x: 20, y: 80 } })
    const focused: Dish = { ...original, imageFocus: { x: 20, y: 80 } }
    expect(dishChanges(focused, desired({ imageFocus: { x: 20, y: 80 } }))).toEqual({})
    expect(dishChanges(focused, desired({ imageFocus: { x: 50, y: 50 } }))).toEqual({ imageFocus: null })
  })

  it('returns an empty diff when nothing changed', () => {
    expect(dishChanges(original, desired())).toEqual({})
  })

  it('includes only the changed fields', () => {
    expect(dishChanges(original, desired({ price: 155, active: false }))).toEqual(
      { price: 155, active: false },
    )
  })

  it('sends the alcohol flag when it changes', () => {
    expect(original.alcohol).toBe(false)
    expect(dishChanges(original, desired({ alcohol: true }))).toEqual({ alcohol: true })
    expect(dishChanges(original, desired({ alcohol: false }))).toEqual({})
  })

  it('never sends an empty imageKey - the API cannot clear it', () => {
    expect(dishChanges(original, desired({ imageKey: '' }))).toEqual({})
  })
})

describe('error mapping', () => {
  it('maps a Lambda 404 to a missing-item message', async () => {
    mockedApiFetch.mockRejectedValue(new ApiError(404, 'menu item not found'))
    const err = await updateMenuItem('loc-1', 'm1', { price: 1 }).catch((e) => e)
    expect(err.message).toMatch(/finns inte längre/)
  })
})

describe('uploadMenuImage', () => {
  it('rejects unsupported file types before any API call', async () => {
    const file = new File(['x'], 'bild.gif', { type: 'image/gif' })
    await expect(uploadMenuImage('loc-1', file)).rejects.toThrow(/AVIF/)
    expect(mockedApiFetch).not.toHaveBeenCalled()
  })

  it('stops an empty or too large file before any API call', async () => {
    const empty = new File([], 'tom.webp', { type: 'image/webp' })
    await expect(uploadMenuImage('loc-1', empty)).rejects.toThrow(/tom/)
    const big = new File(['x'], 'stor.webp', { type: 'image/webp' })
    Object.defineProperty(big, 'size', { value: 10 * 1024 * 1024 + 1 })
    await expect(uploadMenuImage('loc-1', big)).rejects.toThrow(/högst 10 MB/)
    expect(mockedApiFetch).not.toHaveBeenCalled()
  })

  it('PUTs the file to the presigned URL and returns the imageKey', async () => {
    mockedApiFetch.mockResolvedValue({
      uploadUrl: 'https://s3.example/upload',
      imageKey: 'locations/loc-1/menu/new.webp',
      expiresIn: 300,
      requiredHeaders: { 'Content-Type': 'image/webp' },
    })
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }))

    const file = new File(['x'], 'bild.webp', { type: 'image/webp' })
    await expect(uploadMenuImage('loc-1', file)).resolves.toBe(
      'locations/loc-1/menu/new.webp',
    )
    expect(mockedApiFetch).toHaveBeenCalledWith(
      '/menu-images/presigned-url?locationId=loc-1&contentType=image%2Fwebp&size=1',
    )
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://s3.example/upload',
      expect.objectContaining({
        method: 'PUT',
        headers: { 'Content-Type': 'image/webp' },
      }),
    )
    fetchSpy.mockRestore()
  })

  it('treats a failed S3 upload as Booqys fault, with Rapportera', async () => {
    mockedApiFetch.mockResolvedValue({
      uploadUrl: 'https://s3.example/upload',
      imageKey: 'k',
      expiresIn: 300,
      requiredHeaders: { 'Content-Type': 'image/webp' },
    })
    for (const status of [403, 503]) {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status }))
      const err = await uploadMenuImage('loc-1', new File(['x'], 'bild.webp', { type: 'image/webp' })).catch((e: unknown) => e)
      expect(err).toBeInstanceOf(ApiError)
      expect((err as ApiError).status).toBeGreaterThanOrEqual(500)
      const info = describeError(err, 'Kunde inte spara.')
      expect(info.actor).toBe('booqy')
      expect(info.text).toMatch(/^Kunde inte spara\. Felet ligger hos Booqy/)
      fetchSpy.mockRestore()
    }
  })
})

describe('parsePrice', () => {
  it('accepts whole kronor, comma and point decimals and spaces', () => {
    expect(parsePrice('89')).toEqual({ value: 89, error: null })
    expect(parsePrice('89,50')).toEqual({ value: 89.5, error: null })
    expect(parsePrice('89.5')).toEqual({ value: 89.5, error: null })
    expect(parsePrice(' 1 250 kr')).toEqual({ value: 1250, error: null })
    expect(parsePrice('0')).toEqual({ value: 0, error: null })
  })

  it('refuses text, negative numbers, empty and three decimals in Swedish', () => {
    expect(parsePrice('abc').error).toMatch(/siffror/)
    expect(parsePrice('-10').error).toBe('Priset kan inte vara under 0 kr. Skriv till exempel 89.')
    expect(parsePrice('').error).toBe('Skriv ett pris, till exempel 89.')
    expect(parsePrice('12,345').error).toBe('Priset får ha högst två siffror efter kommat, till exempel 89,50.')
    expect(parsePrice('1,2,3').error).toMatch(/siffror/)
    expect(parsePrice('10e3').error).toMatch(/siffror/)
    expect(parsePrice('10001').error).toMatch(/högst/)
  })
})

describe('allergens, options and photo in dishChanges', () => {
  const original: Dish = toDish(menuItem({ allergens: ['milk'], options: [] }))
  const base: MenuItemCreate = {
    name: original.name, description: original.description, price: original.price,
    category: original.category, imageKey: original.imageKey, active: original.active,
  }

  it('sends allergens and options only when changed, empty clears', () => {
    expect(dishChanges(original, { ...base, allergens: ['milk'] })).toEqual({})
    expect(dishChanges(original, { ...base, allergens: [] })).toEqual({ allergens: null })
    const groups = [{ name: 'Storlek', required: true, maxChoices: 1, choices: [{ name: 'Stor', price: 30 }] }]
    expect(dishChanges(original, { ...base, options: groups })).toEqual({ options: groups })
  })

  it('removes the photo with null, never sends an empty key', () => {
    expect(dishChanges(original, { ...base, imageKey: null })).toEqual({ imageKey: null })
    const noPhoto = toDish(menuItem({ imageKey: null }))
    expect(noPhoto.imageKey).toBe('')
    expect(noPhoto.image).toBeNull()
    expect(dishChanges(noPhoto, { ...base, imageKey: null })).toEqual({})
  })
})

describe('stale saves', () => {
  it('sends expectedUpdatedAt and says in Swedish that someone else changed the dish', async () => {
    mockedApiFetch.mockRejectedValueOnce(new ApiError(409, 'menu item was changed by someone else', { code: 'stale_item' }))
    const err = await updateMenuItem('loc-1', 'm1', { price: 99 }, '2026-09-01T10:00:00Z').catch((e: unknown) => e)
    expect(mockedApiFetch).toHaveBeenCalledWith('/locations/loc-1/menu/items/m1', {
      method: 'PUT', body: JSON.stringify({ price: 99, expectedUpdatedAt: '2026-09-01T10:00:00Z' }),
    })
    expect(isStaleDish(err)).toBe(true)
    expect((err as Error).message).toMatch(/Någon annan ändrade rätten/)
  })
})

describe('uploadMenuImage shrinks photos', () => {
  const KB = 1024
  const photo = (bytes: number, type = 'image/jpeg') => new File([new Uint8Array(bytes)], 'foto', { type })
  let encoded: (type: string, quality?: number) => Blob
  let draws: { width: number; height: number; fill?: string; type: string; quality?: number }[]
  let signed: URLSearchParams
  let put: { body: Blob; type: string }

  function decodesTo(width: number, height: number) {
    const decode = vi.fn().mockResolvedValue({ width, height, close: vi.fn() })
    vi.stubGlobal('createImageBitmap', decode)
    return decode
  }

  beforeEach(() => {
    draws = []
    encoded = (type) => new Blob([new Uint8Array(200 * KB)], { type })
    let fill: string | undefined
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function () {
      fill = undefined
      const ctx = { fillStyle: '', fillRect: () => { fill = ctx.fillStyle }, drawImage: () => {} }
      return ctx as unknown as CanvasRenderingContext2D
    } as never)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, done, type = 'image/png', quality) {
      draws.push({ width: this.width, height: this.height, fill, type, quality })
      done(encoded(type, quality))
    })
    mockedApiFetch.mockReset().mockImplementation(async (path: string) => {
      signed = new URLSearchParams(path.split('?')[1])
      return { uploadUrl: 'https://s3.example/upload', imageKey: 'k', expiresIn: 300, requiredHeaders: { 'Content-Type': signed.get('contentType') } }
    })
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      put = { body: init!.body as Blob, type: (init!.headers as Record<string, string>)['Content-Type']! }
      return new Response(null, { status: 200 })
    })
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  const sent = () => [signed.get('contentType'), Number(signed.get('size')), put.type, put.body.size]

  it('makes a large photo 1600 px WebP, turned the right way, and signs the new type and size', async () => {
    const decode = decodesTo(4000, 3000)
    await uploadMenuImage('loc-1', photo(3000 * KB))
    expect(decode).toHaveBeenCalledWith(expect.any(File), { imageOrientation: 'from-image' })
    expect(draws).toEqual([{ width: 1600, height: 1200, type: 'image/webp', quality: 0.82 }])
    expect(sent()).toEqual(['image/webp', 200 * KB, 'image/webp', 200 * KB])
  })

  it('re-encodes a heavy photo that is already small in pixels', async () => {
    decodesTo(1200, 900)
    await uploadMenuImage('loc-1', photo(2000 * KB))
    expect(sent()).toEqual(['image/webp', 200 * KB, 'image/webp', 200 * KB])
  })

  it('leaves a small light photo as it is', async () => {
    decodesTo(1600, 900)
    await uploadMenuImage('loc-1', photo(300 * KB))
    expect(draws).toEqual([])
    expect(sent()).toEqual(['image/jpeg', 300 * KB, 'image/jpeg', 300 * KB])
  })

  it('keeps the original when the result would be larger', async () => {
    decodesTo(4000, 3000)
    encoded = (type) => new Blob([new Uint8Array(900 * KB)], { type })
    await uploadMenuImage('loc-1', photo(500 * KB, 'image/avif'))
    expect(sent()).toEqual(['image/avif', 500 * KB, 'image/avif', 500 * KB])
  })

  it('keeps the original when it cannot be decoded', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('broken')))
    await uploadMenuImage('loc-1', photo(3000 * KB, 'image/png'))
    expect(sent()).toEqual(['image/png', 3000 * KB, 'image/png', 3000 * KB])
  })

  it('makes a JPEG on white where the browser cannot write WebP (Safari)', async () => {
    decodesTo(3000, 4000)
    encoded = (type) => new Blob([new Uint8Array(250 * KB)], { type: type === 'image/webp' ? 'image/png' : type })
    await uploadMenuImage('loc-1', photo(3000 * KB, 'image/png'))
    expect(draws.at(-1)).toEqual({ width: 1200, height: 1600, fill: '#fff', type: 'image/jpeg', quality: 0.85 })
    expect(sent()).toEqual(['image/jpeg', 250 * KB, 'image/jpeg', 250 * KB])
  })
})

describe('allergensNone', () => {
  const base = toDish({
    menuItemId: 'm', name: 'A', description: '', price: 1, category: 'mains', imageKey: null, active: true,
    createdBy: 'u', createdAt: '', updatedBy: 'u', updatedAt: '',
  })

  it('tells unanswered apart from none, and sends it only when it changes', () => {
    expect(base.allergensNone).toBeUndefined()
    expect(dishChanges(base, dishAsCreate(base))).toEqual({})
    expect(dishChanges(base, { ...dishAsCreate(base), allergensNone: true })).toEqual({ allergensNone: true })
    const none = { ...base, allergensNone: true }
    expect(dishChanges(none, { ...dishAsCreate(none), allergens: ['fish'], allergensNone: null })).toEqual({ allergens: ['fish'], allergensNone: null })
  })
})
