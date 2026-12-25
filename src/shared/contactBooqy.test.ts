import { describe, expect, it } from 'vitest'
import { asksContact, contactHref } from './contactBooqy'

describe('Kontakta Booqy', () => {
  it('prefills the page and the version, and never an id or a search from the address', () => {
    const href = contactHref('/catering/loc-1/req-anna-andersson?q=anna#anna')
    expect(href).toMatch(/^mailto:support@ithjalparna\.se\?subject=/)
    const body = new URL(href).searchParams.get('body')
    expect(body?.trim()).toBe('Sida: /catering\r\nVersion: dev')
    expect(decodeURIComponent(href)).not.toMatch(/anna|loc-1/)
  })

  it('writes the start page as /', () => {
    expect(new URL(contactHref('/')).searchParams.get('body')).toContain('Sida: /\r\n')
  })

  it('belongs to texts that send the user to Booqy, not to every text that names Booqy', () => {
    expect(asksContact('Kontakta Booqy så hjälper vi er.')).toBe(true)
    expect(asksContact('Ägaren kan öppna det igen genom att kontakta Booqy.')).toBe(true)
    expect(asksContact('Vi når inte Booqy just nu.')).toBe(false)
    expect(asksContact(null)).toBe(false)
  })
})
