/** Högst så många sidor hämtas; nås taket säger sidan det. */
export const MAX_PAGES = 20

/**
 * Följer `cursor` tills listan är slut, så summor och sökningar gäller allt och
 * inte bara första sidan. `capped`: det fanns mer än MAX_PAGES sidor.
 */
export async function fetchAll<R extends { cursor: string | null }, T>(
  page: (cursor: string | null) => Promise<R>,
  items: (res: R) => T[],
): Promise<{ items: T[]; capped: boolean; first: R }> {
  const first = await page(null)
  const all = [...items(first)]
  let cursor = first.cursor
  for (let n = 1; cursor && n < MAX_PAGES; n++) {
    const next = await page(cursor)
    all.push(...items(next))
    cursor = next.cursor
  }
  return { items: all, capped: Boolean(cursor), first }
}
