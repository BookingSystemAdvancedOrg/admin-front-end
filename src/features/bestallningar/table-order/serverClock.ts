/**
 * The device clock may be minutes off. Countdowns (Bokningstid, auto-free)
 * run on the server's time: each table list carries serverTime, and the
 * difference to this device is kept here.
 */
let offset = 0

/** Records the server's time from a response that just arrived (sent at `sentAt`, device time). */
export function noteServerTime(serverTime: string | undefined, sentAt: number, receivedAt = Date.now()): void {
  const server = serverTime ? Date.parse(serverTime) : NaN
  // A slow round trip (retries, a token refresh) says little about when the server read its clock.
  if (Number.isNaN(server) || receivedAt < sentAt || receivedAt - sentAt > 1500) return
  // The server read its clock somewhere between send and receive: the middle is the best guess.
  offset = Math.round(server - (sentAt + receivedAt) / 2)
}

/** Now on the server's clock, in ms. */
export function serverNow(): number {
  return Date.now() + offset
}
