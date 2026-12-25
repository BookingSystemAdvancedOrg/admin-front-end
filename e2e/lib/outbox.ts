import { expect, type Browser } from '@playwright/test'
import { env, optEnv } from './env'
import { fillPassword } from './login'
import { nextTotp } from './totp'

/**
 * What dev has e-mailed, read as the console's test operator (Mail, Outbox in
 * the dev console keeps a copy of every message). For what a guest only gets
 * by e-mail: the simulator address of the suite has no mailbox to look in.
 */
export const hasOutbox = () => Boolean(optEnv('E2E_OPERATOR_EMAIL') && optEnv('E2E_OPERATOR_TOTP_SECRET'))

type Summary = { id: string; to: string; subject: string | null }

export class Outbox {
  private constructor(private read: (path: string) => Promise<unknown>) {}

  static async open(browser: Browser): Promise<Outbox> {
    const baseURL = optEnv('E2E_CONSOLE_URL') ?? 'https://admin.dev.booqy.se'
    if (/\/\/admin\.booqy\.se/.test(baseURL)) throw new Error('Refusing to read the outbox of prod')
    const page = await (await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } })).newPage()
    let token = ''
    let base = ''
    page.on('request', (r) => {
      const m = r.url().match(/^(.*)\/platform\//)
      const auth = r.headers()['authorization']
      if (m && auth) [base, token] = [m[1], auth]
    })
    // A code works once, and another run may have used this one: the next code then.
    await expect(async () => {
      await page.goto('/')
      await page.getByLabel('Email').fill(env('E2E_OPERATOR_EMAIL'))
      await fillPassword(page.getByLabel('Password', { exact: true }), env('E2E_OPERATOR_PASSWORD'))
      await page.locator('.auth__submit').click()
      await page.getByLabel('6-digit code').fill(await nextTotp(env('E2E_OPERATOR_TOTP_SECRET')), { timeout: 20000 })
      await page.locator('.auth__submit').click()
      await expect(page.locator('.auth')).toHaveCount(0, { timeout: 15000 })
      await expect.poll(() => token !== '', { timeout: 15000 }).toBe(true)
    }).toPass({ intervals: [31_000], timeout: 150_000 })
    return new Outbox(async (path) => {
      const r = await page.request.get(`${base}/platform/outbox${path}`, { headers: { Authorization: token } })
      expect(r.ok(), `the outbox answers: ${r.status()}`).toBe(true)
      return r.json()
    })
  }

  /** The text of the newest e-mail to this address with this in its subject. Waits for it. */
  async textTo(to: string, subject: RegExp): Promise<string> {
    let id = ''
    await expect.poll(async () => {
      const { messages } = (await this.read('')) as { messages: Summary[] }
      id = messages.find((m) => m.to === to && subject.test(m.subject ?? ''))?.id ?? ''
      return id !== ''
    }, { message: `an e-mail with the subject ${subject}`, timeout: 90_000, intervals: [3000] }).toBe(true)
    return ((await this.read(`/${encodeURIComponent(id)}`)) as { message: { text?: string } }).message.text ?? ''
  }
}
