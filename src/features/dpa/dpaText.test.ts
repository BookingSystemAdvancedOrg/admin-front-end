import { describe, expect, it } from 'vitest'
import { DPA_SECTIONS, DPA_VERSION } from './dpaText'

const paragraphs = DPA_SECTIONS.flatMap((s) => s.paragraphs)

describe('DPA text', () => {
  it('names AWS WAF as the bot protection, not Cloudflare', () => {
    expect(paragraphs.join('\n')).not.toMatch(/Cloudflare|Turnstile/)
    expect(paragraphs).toContain('Skydd mot automatiserade bokningar (AWS WAF) och begränsning av SMS till nordiska nummer.')
    expect(paragraphs.find((p) => p.startsWith('Amazon Web Services EMEA'))).toContain('(AWS WAF)')
  })

  it('has a new version since the sub-processors changed', () => {
    expect(DPA_VERSION).toBe('2026-12-v1')
  })
})
