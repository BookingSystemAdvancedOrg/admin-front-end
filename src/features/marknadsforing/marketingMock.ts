import { ApiError, type ApiFetchOptions } from '../../shared/api'
import type { Campaign, CampaignDiscount, CampaignInput, Template, TemplateInput } from './marketingApi'

/**
 * Mallar och kampanjer utan API (VITE_API_BASE_URL osatt): i minnet, med samma
 * fält som application/functions/marketing. Allt annat under /marketing
 * lämnas till det riktiga anropet. Skickade kampanjer får inga nya siffror.
 */

const NOW = '2026-11-20T09:00:00Z'
const id = (n: number) => String(n).padStart(16, '0')
const ZERO = {
  targeted: 0, sent: 0, failed: 0, delivered: 0, bounced: 0, complained: 0, clicked: 0, unsubscribed: 0,
  bookings: 0, guests: 0, orders: 0, revenueOre: 0, codes: 0, codesRedeemed: 0, codeRevenueOre: 0, codeDiscountOre: 0,
}

const templates: Template[] = [
  {
    templateId: id(1), name: 'Nyhetsbrev', subject: 'Nytt hos {restaurang}', preheader: '', createdAt: NOW, updatedAt: NOW,
    blocks: [
      { type: 'heading', text: 'Hej {förnamn}!' },
      { type: 'text', text: 'Vi har en ny meny. Välkommen in.' },
      { type: 'button', label: 'Boka bord', destination: 'book' },
    ],
  },
]

let campaigns: Campaign[] = [
  {
    campaignId: id(11), name: 'Julbord', templateId: id(1), subject: null, audience: { type: 'all' },
    discount: { percent: 15, minOrderOre: 20000, validDays: 30 }, status: 'sent', scheduledAt: null,
    startedAt: '2026-11-18T10:00:00Z', sentAt: '2026-11-18T10:05:00Z', finishedAt: '2026-11-18T10:05:00Z',
    createdAt: NOW, updatedAt: NOW,
    stats: {
      ...ZERO, targeted: 240, sent: 238, delivered: 232, bounced: 2, clicked: 64, bookings: 9, guests: 31, orders: 12,
      revenueOre: 612000, codes: 238, codesRedeemed: 21, codeRevenueOre: 468000, codeDiscountOre: 82600,
    },
  },
  {
    campaignId: id(12), name: 'Vårmeny', templateId: id(1), subject: null, audience: { type: 'recent', days: 90 },
    discount: null, status: 'draft', scheduledAt: null, startedAt: null, sentAt: null, finishedAt: null,
    createdAt: NOW, updatedAt: NOW, stats: { ...ZERO },
  },
]

let nextId = 20

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function fromInput(input: CampaignInput): Pick<Campaign, 'name' | 'templateId' | 'subject' | 'audience' | 'discount'> {
  return {
    name: input.name, templateId: input.templateId, subject: input.subject ?? null, audience: input.audience,
    discount: input.discount ?? null,
  }
}

const escape = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

/** Förhandsvisningen: mallens texter, och rutan med en exempelkod före knappen (som application/shared/marketing.py). */
function preview({ template, discount }: { template: TemplateInput; discount?: CampaignDiscount }) {
  const fill = (text: string) => escape(text.replaceAll('{förnamn}', 'Anna').replaceAll('{restaurang}', 'Roma'))
  const parts = template.blocks.map((b) =>
    b.type === 'heading' ? `<h1>${fill(b.text)}</h1>`
      : b.type === 'text' ? `<p>${fill(b.text)}</p>`
        : b.type === 'button' ? `<p><b>${fill(b.label)}</b></p>` : '')
  if (discount) {
    const button = template.blocks.findIndex((b) => b.type === 'button')
    const min = discount.minOrderOre ? `, minst ${discount.minOrderOre / 100} kr` : ''
    parts.splice(button < 0 ? parts.length : button, 0,
      `<div style="border:2px dashed #350001;padding:16px;text-align:center"><p>Din rabattkod</p><h2>TEST-0000</h2><p>${discount.percent} % på din nästa beställning${min}.</p></div>`)
  }
  return { subject: template.subject.replaceAll('{restaurang}', 'Roma'), html: parts.join('') }
}

/** Svar för mallar, kampanjer och målgruppsstorlek, annars undefined. */
export function mockMarketing(path: string, options: ApiFetchOptions = {}): Promise<unknown> | undefined {
  const method = (options.method ?? 'GET').toUpperCase()
  const [route, query = ''] = path.split('?')
  const parts = route.replace(/^\/marketing\//, '').split('/')
  if (!route.startsWith('/marketing/')) return undefined
  const body = (): CampaignInput => JSON.parse(String(options.body ?? '{}')) as CampaignInput
  const done = (value: unknown) => Promise.resolve(clone(value))

  if (parts[0] === 'templates' && parts.length === 1 && method === 'GET') return done({ templates })
  if (parts[0] === 'audience' && method === 'GET') {
    return done({ count: new URLSearchParams(query).get('type') === 'all' ? 240 : 96 })
  }
  if (parts[0] === 'preview' && method === 'POST') return done(preview(JSON.parse(String(options.body))))
  if (parts[0] !== 'campaigns') return undefined

  if (parts.length === 1) {
    if (method === 'GET') return done({ campaigns })
    if (method === 'POST') {
      const created: Campaign = {
        ...fromInput(body()), campaignId: id(nextId++), status: 'draft', scheduledAt: null, startedAt: null,
        sentAt: null, finishedAt: null, createdAt: NOW, updatedAt: NOW, stats: { ...ZERO },
      }
      campaigns = [created, ...campaigns]
      return done(created)
    }
    return undefined
  }
  const found = campaigns.find((c) => c.campaignId === parts[1])
  if (!found) return Promise.reject(new ApiError(404, 'not_found'))
  if (parts.length === 2 && method === 'GET') return done(found)
  if (parts.length === 2 && method === 'PUT') {
    Object.assign(found, fromInput(body()))
    return done(found)
  }
  if (parts.length === 2 && method === 'DELETE') {
    campaigns = campaigns.filter((c) => c !== found)
    return done(undefined)
  }
  if (parts[2] === 'test') return done({ sentTo: 'agare@exempel.se' })
  if (parts[2] === 'send') {
    Object.assign(found, { status: 'scheduled', scheduledAt: new Date().toISOString() })
    return done({ ...found, audienceSize: 240 })
  }
  if (parts[2] === 'cancel') {
    found.status = 'cancelled'
    return done({ status: 'cancelled' })
  }
  if (parts[2] === 'resume') return done({ status: 'scheduled', scheduledAt: new Date().toISOString() })
  return undefined
}
