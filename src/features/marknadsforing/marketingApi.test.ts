import { describe, expect, it } from 'vitest'
import { ApiError } from '../../shared/api'
import { errorInfo } from '../../shared/errors'
import { campaignSlug, cleanTemplate, discountErrors, errorText, templateTexts, percent, templateErrors, trackedLink, offerState, stockholmDay } from './marketingApi'
import type { TemplateInput } from './marketingApi'

const base: TemplateInput = {
  name: 'Vår',
  subject: 'Hej {förnamn}',
  preheader: '',
  blocks: [{ type: 'heading', text: 'Rubrik' }],
}

describe('templateErrors', () => {
  it('accepts a valid template', () => {
    expect(templateErrors(base)).toEqual([])
  })

  it('mirrors the server rules', () => {
    const errors = templateErrors({
      ...base,
      subject: '',
      blocks: [
        { type: 'image', url: 'http://x.se/a.png' },
        { type: 'button', label: 'Gå', destination: 'custom', url: 'javascript:alert(1)' },
        { type: 'dish', menuItemId: '', locationId: 'l' },
      ],
    })
    expect(errors).toHaveLength(4)
    expect(errors[0]).toMatch(/ämnesrad/)
  })

  it('requires at least one block', () => {
    expect(templateErrors({ ...base, blocks: [] })).toContain('Lägg till minst ett block.')
  })
})

describe('cleanTemplate', () => {
  it('drops the custom url on non-custom buttons and trims text', () => {
    const out = cleanTemplate({
      ...base,
      name: '  Namn  ',
      blocks: [{ type: 'button', label: ' Boka ', destination: 'book', url: 'https://x.se' }],
    })
    expect(out.name).toBe('Namn')
    expect(out.blocks).toEqual([{ type: 'button', label: 'Boka', destination: 'book' }])
  })
})

describe('tracked links', () => {
  it('builds utm tags the API counts', () => {
    expect(trackedLink('https://roma.se', 'book', 'instagram', 'Vårens Meny!')).toBe(
      'https://roma.se/boka-bord?utm_source=instagram&utm_medium=social&utm_campaign=varens-meny',
    )
  })

  it('keeps a preview address restaurant parameter', () => {
    expect(trackedLink('https://d1.cloudfront.net/?restaurang=roma', 'menu', 'qr', 'affisch')).toBe(
      'https://d1.cloudfront.net/meny?restaurang=roma&utm_source=qr&utm_medium=qr&utm_campaign=affisch',
    )
  })

  it('refuses non-https and empty campaigns', () => {
    expect(trackedLink('http://roma.se', 'home', 'sms', 'x')).toBeNull()
    expect(trackedLink('https://roma.se', 'home', 'sms', '!!!')).toBeNull()
    expect(trackedLink('inte en adress', 'home', 'sms', 'x')).toBeNull()
  })

  it('slugs Swedish names', () => {
    expect(campaignSlug('Höstens Ölprovning 2026')).toBe('hostens-olprovning-2026')
  })
})

describe('format', () => {
  it('formats percent', () => {
    expect(percent(1, 3)).toBe('33,3 %')
    expect(percent(1, 0)).toBe('-')
  })
})

describe('errorText', () => {
  it('explains a send refused for a missing legal sender in Swedish', () => {
    const err = new ApiError(400, 'the restaurant has no legal name and address for the footer')
    expect(errorText(err, 'Kunde inte skicka.')).toMatch(/^Företagsnamn och adress saknas/)
  })
})

describe('errorText who acts', () => {
  it('a 403 links to the plan, and a Booqy-only fix gets the report button', () => {
    const plan = errorText(new ApiError(403, 'forbidden', { fromServer: true }), 'Kampanjen sparades inte.')
    expect(errorInfo(plan)?.link?.to).toBe('/installningar#abonnemang')
    const legal = errorText(
      new ApiError(400, 'the restaurant has no legal name and address for the footer', { fromServer: true }),
      'Kampanjen skickades inte.',
    )
    expect(legal).toMatch(/Be Booqy/)
    expect(errorInfo(legal)?.actor).toBe('booqy')
  })
})

describe('offerState', () => {
  const s = { enabled: true, activeFrom: '2026-12-02', activeTo: '2026-12-05' }

  it('follows the same window as the public API, both ends included', () => {
    expect(offerState(s, '2026-12-01')).toBe('upcoming')
    expect(offerState(s, '2026-12-02')).toBe('live')
    expect(offerState(s, '2026-12-05')).toBe('live')
    expect(offerState(s, '2026-12-06')).toBe('ended')
    expect(offerState({ ...s, enabled: false }, '2026-12-03')).toBe('off')
    expect(offerState({ enabled: true, activeFrom: null, activeTo: null }, '2026-12-03')).toBe('live')
  })

  it('takes the day in Sweden, not in UTC', () => {
    expect(stockholmDay(new Date('2026-12-05T23:30:00Z'))).toBe('2026-12-06')
  })
})

describe('campaign discount', () => {
  const d = { percent: 15, minOrderOre: 20000, validDays: 30 }

  it('accepts the same or no percent in the texts', () => {
    expect(discountErrors(d, ['Hej', '15 % till dig', 'Boka bord'])).toEqual([])
  })

  it('refuses another percent and a minimum outside the range', () => {
    expect(discountErrors(d, ['Spara 30%'])[0]).toMatch(/30 % men rabattkoden ger 15 %/)
    expect(discountErrors({ ...d, minOrderOre: 600000 }, [])[0]).toMatch(/Minsta beställning/)
  })

  it('reads the subject (or the template one when empty), headings, texts and buttons', () => {
    const t = { subject: 'Mallens ämne', blocks: [
      { type: 'heading' as const, text: 'Rubrik' }, { type: 'divider' as const },
      { type: 'button' as const, label: 'Boka', destination: 'book' as const },
    ] }
    expect(templateTexts(' ', t)).toEqual(['Mallens ämne', 'Rubrik', 'Boka'])
    expect(templateTexts('Eget', t)[0]).toBe('Eget')
  })

  it('also reads the preheader and image alt text, so a wrong percent there is caught', () => {
    const t = { subject: 'Hej', preheader: '20 % i helgen', blocks: [{ type: 'image' as const, url: 'x', alt: '30 % rabatt' }] }
    expect(templateTexts('', t)).toEqual(['Hej', '20 % i helgen', '30 % rabatt'])
    const d = { percent: 10, minOrderOre: 0, validDays: 30 }
    expect(discountErrors(d, templateTexts('', t))).toHaveLength(2)
  })

  it('tells the owner what to do when the server finds a wrong percent at send', () => {
    const text = errorText(new ApiError(400, 'discount_claim_mismatch', { fromServer: true }), 'Kampanjen skickades inte.')
    expect(text).toMatch(/^Mejlet nämner en annan procentsats/)
  })
})
