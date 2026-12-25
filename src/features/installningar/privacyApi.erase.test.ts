import { describe, expect, it } from 'vitest'
import { eraseSummary } from './privacyApi'
import type { EraseResult } from './privacyApi'

const done: EraseResult = { consentWithdrawn: [], marketingRowsDeleted: 0, anonymised: 1, kept: [] }

describe('eraseSummary', () => {
  it('says that a signed contract keeps the signer, and until when', () => {
    expect(eraseSummary({ ...done, keptEvidence: [{ id: 'r1', kept: [{ lockedUntil: '2034-12-31T12:00:00Z' }] }] }))
      .toBe('Klart: 1 post anonymiserades. Ett påskrivet avtal sparas låst med undertecknarens uppgifter (namn och, med BankID, personnummer) till 31 december 2034.')
  })

  it('counts several, with the latest date, and says the bookkeeping period when there is none', () => {
    const two = [{ kept: [{ lockedUntil: '2033-01-15T12:00:00Z' }] }, { kept: [{ lockedUntil: '2035-03-01T12:00:00Z' }] }]
    expect(eraseSummary({ ...done, keptEvidence: two })).toContain('2 påskrivna avtal sparas låsta')
    expect(eraseSummary({ ...done, keptEvidence: two })).toContain('som längst till 1 mars 2035.')
    expect(eraseSummary({ ...done, keptEvidence: [{}] })).toContain('tills bokföringstiden är slut.')
  })

  it('names what the add-ons keep', () => {
    const features = { 'events-tickets': { kept: { ticketTransactions: 2 } }, 'gift-cards': { kept: { giftCards: 0 } } }
    expect(eraseSummary({ ...done, features })).toContain('Sparat för bokföringen: 2 biljettransaktioner.')
  })

  it('asks to cancel only what is still on, not a gift card or a booking that is over', () => {
    const item = { locationId: 'l', status: 'x', date: null }
    const kept: EraseResult['kept'] = [
      { ...item, kind: 'giftCard', id: 'g' }, { ...item, kind: 'booking', id: 'b', reason: 'fee_open' }]
    expect(eraseSummary({ ...done, kept })).toBe('Klart: 1 post anonymiserades.')
    expect(eraseSummary({ ...done, kept: [...kept, { ...item, kind: 'ticketOrder', id: 't' }] })).toContain('1 pågående post finns kvar')
  })

  it('adds nothing for an older server', () => {
    expect(eraseSummary(done)).toBe('Klart: 1 post anonymiserades.')
  })
})
