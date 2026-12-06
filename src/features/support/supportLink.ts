/**
 * Booqys engångslänk (Booqy Console, "Open admin"): /support#<base64url JSON
 * {u, p}>. Kontot är ett engångskonto för en restaurang; bara adresser på
 * den domänen tas emot, så länken kan aldrig logga in någon på ett vanligt konto.
 */
export const SUPPORT_DOMAIN = '@support.booqy.invalid'

export type SupportLogin = { username: string; password: string }

export function readSupportLink(hash: string): SupportLogin | null {
  const raw = hash.replace(/^#/, '')
  if (!raw || raw.length > 600 || !/^[A-Za-z0-9_-]+$/.test(raw)) return null
  try {
    const data = JSON.parse(atob(raw.replace(/-/g, '+').replace(/_/g, '/'))) as { u?: unknown; p?: unknown }
    if (typeof data.u !== 'string' || typeof data.p !== 'string' || !data.p) return null
    if (!data.u.endsWith(SUPPORT_DOMAIN)) return null
    return { username: data.u, password: data.p }
  } catch {
    return null
  }
}

/** Det nya lösenordet efter engångslänken: slumpat, visas och sparas aldrig. */
export function randomPassword(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return `${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}aA1!`
}
