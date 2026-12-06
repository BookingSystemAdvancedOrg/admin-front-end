import { describe, expect, it } from 'vitest'
import { randomPassword, readSupportLink } from './supportLink'

const link = (data: unknown) => '#' + btoa(JSON.stringify(data)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

describe('readSupportLink', () => {
  it('reads a support account', () => {
    expect(readSupportLink(link({ u: 's-1@support.booqy.invalid', p: 'x' }))).toEqual({
      username: 's-1@support.booqy.invalid',
      password: 'x',
    })
  })

  it('refuses any other account, so a link can never sign someone into a normal one', () => {
    expect(readSupportLink(link({ u: 'owner@restaurang.se', p: 'x' }))).toBeNull()
    expect(readSupportLink(link({ u: 's-1@support.booqy.invalid.example.se', p: 'x' }))).toBeNull()
  })

  it('refuses junk', () => {
    for (const hash of ['', '#', '#%%%', '#abc', link({ u: 1, p: 2 }), link({ u: 's@support.booqy.invalid' })]) {
      expect(readSupportLink(hash)).toBeNull()
    }
  })

  it('makes a password that meets the rules and differs every time', () => {
    const first = randomPassword()
    expect(first).toMatch(/[a-z]/)
    expect(first).toMatch(/[A-Z]/)
    expect(first).toMatch(/[0-9]/)
    expect(first.length).toBeGreaterThan(40)
    expect(randomPassword()).not.toBe(first)
  })
})
