import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { smsLevel } from './smsUsage'

describe('smsLevel', () => {
  it('switches at 80 % and 100 %', () => {
    expect(smsLevel({ used: 479, limit: 600 })).toBe('ok')
    expect(smsLevel({ used: 480, limit: 600 })).toBe('warn')
    expect(smsLevel({ used: 599, limit: 600 })).toBe('warn')
    expect(smsLevel({ used: 600, limit: 600 })).toBe('full')
    expect(smsLevel({ used: 700, limit: 600 })).toBe('full')
  })
  it('stays quiet without usage or with no allowance', () => {
    expect(smsLevel(undefined)).toBe('ok')
    expect(smsLevel({ used: 0, limit: 0 })).toBe('ok')
  })
})

describe('smsUsage.css', () => {
  it('gives the Översikt card side padding (.admin-card has none of its own)', () => {
    const css = readFileSync(join(__dirname, 'smsUsage.css'), 'utf8')
    expect(css).toMatch(/\.admin-card\.sms-usage-card\s*\{[^}]*padding:\s*12px 20px/)
  })
})
