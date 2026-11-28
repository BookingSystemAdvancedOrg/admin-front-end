import { isApiConfigured } from '../../shared/api'
import { withBusy } from '../../shared/motion/busy'
import { menuImageUrl, uploadMenuImage } from '../meny/menuApi'
import laxtallrik from './mock/laxtallrik.svg'
import kottbullar from './mock/kottbullar.svg'

/**
 * Cateringrätternas bilder är vanliga menybilder (samma uppladdning, samma
 * CDN). Utan API (mockläget) visas några inbyggda bilder, och en vald fil
 * lever bara i webbläsaren tills sidan laddas om.
 */
const MOCK_IMAGES = new Map<string, string>([
  ['mock/laxtallrik', laxtallrik],
  ['mock/kottbullar', kottbullar],
])

/** Visningsbar URL för en bildnyckel, eller null (då visas platshållaren). */
export function cateringImageUrl(imageKey: string | null | undefined): string | null {
  if (!imageKey) return null
  if (!isApiConfigured()) return MOCK_IMAGES.get(imageKey) ?? null
  return menuImageUrl(imageKey)
}

let mockSeq = 0

/** Laddar upp bilden som en menybild och ger nyckeln att spara på rätten. */
export async function uploadCateringImage(locationId: string, file: File): Promise<string> {
  if (isApiConfigured()) return uploadMenuImage(locationId, file)
  return withBusy(async () => {
    mockSeq += 1
    const key = `mock/upload-${mockSeq}`
    MOCK_IMAGES.set(key, typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : '')
    return key
  })
}
