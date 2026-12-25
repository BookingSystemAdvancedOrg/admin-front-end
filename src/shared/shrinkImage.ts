/** Bilden ritad med längsta sidan högst `maxSide` px och kodad som `type`. */
export async function shrink(
  bitmap: ImageBitmap,
  { maxSide, type, quality, background }: { maxSide: number; type: string; quality: number; background?: string },
): Promise<{ blob: Blob; width: number; height: number }> {
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas')
  // JPEG har ingen genomskinlighet: utan botten blir den svart.
  if (background) {
    ctx.fillStyle = background
    ctx.fillRect(0, 0, width, height)
  }
  ctx.drawImage(bitmap, 0, 0, width, height)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality))
  if (!blob) throw new Error('encode')
  return { blob, width, height }
}
