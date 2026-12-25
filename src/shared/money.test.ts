import { describe, expect, it } from 'vitest'
import { kr as giftKr } from '../features/gift-cards/api'
import { kr as eventKr } from '../features/events-tickets/api'
import { formatKr } from '../features/bokningar/bookingsApi'
import { refundKr } from './RefundDialog'

// sv-SE uses a no-break space and a real minus sign.
const plain = (s: string) => s.replace(/\s/g, ' ').replace('\u2212', '-')

describe('kronor from öre', () => {
  it.each([
    [1250, '12,50 kr'],
    [12500, '125 kr'],
    [0, '0 kr'],
    [-1250, '-12,50 kr'],
    [-12500, '-125 kr'],
    [123456700, '1 234 567 kr'],
    [100005, '1 000,05 kr'],
  ])('%s öre is %s everywhere', (ore, text) => {
    for (const format of [giftKr, eventKr, formatKr, refundKr]) expect(plain(format(ore))).toBe(text)
  })
})
