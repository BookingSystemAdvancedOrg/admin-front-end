/* Vilka bildfiler menybilderna tar emot (menyn, cateringmenyn, evenemang). */

export const MENU_IMAGE_CONTENT_TYPES = [
  'image/avif',
  'image/jpeg',
  'image/png',
  'image/webp',
] as const

export type MenuImageContentType = (typeof MENU_IMAGE_CONTENT_TYPES)[number]

/** Största bild som presigned-url godtar (pre-signed-url MAX_IMAGE_BYTES). */
export const MENU_IMAGE_MAX_BYTES = 10 * 1024 * 1024

/**
 * Felet för en fil som inte går att ladda upp som menybild, eller null. Samma
 * kontroll när filen väljs eller släpps (DishImageField) och när den laddas
 * upp (uploadMenuImage).
 */
export function menuImageFileError(file: File): string | null {
  if (!MENU_IMAGE_CONTENT_TYPES.includes(file.type as MenuImageContentType)) {
    return 'Den bildtypen går inte. Välj en JPG-, PNG-, WebP- eller AVIF-bild.'
  }
  // API:t signerar storleken och tar 1 byte till 10 MB: säg det här i stället för ett 400.
  if (file.size < 1) return 'Bildfilen är tom. Välj en annan bild.'
  if (file.size > MENU_IMAGE_MAX_BYTES) return 'Bilden är för stor. Välj en bild på högst 10 MB.'
  return null
}
