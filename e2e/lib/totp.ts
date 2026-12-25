import { createHmac } from 'node:crypto'

function base32(s: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = ''
  for (const c of s.replace(/[=\s]/g, '').toUpperCase()) bits += alphabet.indexOf(c).toString(2).padStart(5, '0')
  const bytes: number[] = []
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2))
  return Buffer.from(bytes)
}

const step = () => Math.floor(Date.now() / 30_000)

/** RFC 6238 TOTP, 30 s, 6 digits. */
export function totp(secret: string, counter = step()): string {
  const buf = Buffer.alloc(8)
  buf.writeBigUInt64BE(BigInt(counter))
  const h = createHmac('sha1', base32(secret)).update(buf).digest()
  const o = h[h.length - 1] & 0xf
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

const used = new Map<string, number>()

/** A code Cognito has not seen (it refuses one used twice), with at least 5 s left. */
export async function nextTotp(secret: string): Promise<string> {
  while (step() <= (used.get(secret) ?? 0) || Date.now() % 30_000 > 25_000) await new Promise((r) => setTimeout(r, 500))
  used.set(secret, step())
  return totp(secret)
}

/** Six digits that no code near now has. */
export function wrongTotp(secret: string): string {
  const near = new Set([-3, -2, -1, 0, 1, 2, 3].map((n) => totp(secret, step() + n)))
  for (let n = 111_111; ; n += 1) if (!near.has(String(n))) return String(n)
}
