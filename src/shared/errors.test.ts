import { describe, expect, it, vi } from 'vitest'
import { ApiError, NetworkError } from './api'
import { BOOQY_FAULT, booqyFaultText, describeError, errorCode, errorInfo, errorText, focusErrorField } from './errors'

const server = (status: number, message: string, opts: { code?: string; field?: string } = {}) =>
  new ApiError(status, message, { ...opts, fromServer: true })

describe('errorText', () => {
  it('visar aldrig serverns råtext', () => {
    const texts = [
      errorText(server(400, 'partySize must be at most 50', { code: 'invalid_value', field: 'partySize' }), 'Kunde inte spara.'),
      errorText(server(500, 'Internal Server Error'), 'Kunde inte spara.'),
      errorText(server(502, 'stripe_refused_xyz'), 'Kunde inte spara.'),
      errorText(new TypeError('Failed to fetch'), 'Kunde inte spara.'),
      errorText(new Error('offline'), 'Kunde inte spara.'),
      errorText({ some: 'object' }, 'Kunde inte spara.'),
      errorText('raw string', 'Kunde inte spara.'),
    ]
    for (const text of texts) {
      expect(text).not.toMatch(/partySize|Internal Server|stripe_|Failed to fetch|offline|object Object|raw string/)
      expect(text).toMatch(/^[A-ZÅÄÖ].*\.$/)
    }
  })

  it('säger vad som hände och vad man kan göra', () => {
    expect(errorText(server(503, 'catering service unavailable', { code: 'catering_service_unavailable' }), 'Kunde inte spara.'))
      .toBe(`Kunde inte spara. ${BOOQY_FAULT}`)
    expect(errorText(server(400, 'name is required', { code: 'required', field: 'name' }), 'Kunde inte spara.'))
      .toMatch(/måste fyllas i/)
    expect(errorText(server(404, 'not found', { code: 'not_found' }), 'Kunde inte spara.')).toMatch(/någon har tagit bort det/)
    expect(describeError(server(404, 'Not Found', { code: 'route_not_found' }), 'Kunde inte spara.').actor).toBe('booqy')
  })

  it('gemensamma koder har samma text överallt', () => {
    expect(errorText(new NetworkError())).toMatch(/^Vi når inte Booqy just nu\. Kolla att wifi eller mobildata är på/)
    expect(errorText(server(403, 'tenant_inactive'))).toMatch(/pausat/)
    expect(errorText(server(429, 'too_many_requests'))).toMatch(/Vänta en minut/)
    expect(errorText(server(409, 'changed_retry'))).toMatch(/Nu syns det senaste/)
    expect(errorText(server(401, 'Unauthorized', { code: 'unauthorized' }))).toMatch(/Logga in igen/)
  })

  it('BankID inte aktiverad: Booqys sak, med Rapportera till Booqy', () => {
    const info = describeError(server(503, 'signing_not_configured'), 'Signeringen blev inte klar.')
    expect(info.text).toMatch(/^Signering med BankID är inte aktiverad än, Booqy slutför anslutningen\. Det är inte ert fel\./)
    expect(info.actor).toBe('booqy')
  })

  it('en sidas text som ber om en rapport får knappen Rapportera till Booqy', () => {
    const text = 'BankID tog inte emot det. Försök igen om en stund, eller rapportera det till Booqy.'
    expect(describeError(server(409, 'signing_x'), 'X.', { signing_x: text }).actor).toBe('booqy')
    expect(describeError(server(409, 'table_taken'), 'X.', { table_taken: 'Bordet är upptaget.' }).actor).toBe('user')
  })

  it('sidans egna texter och fältnamn går före', () => {
    expect(errorText(server(409, 'table_taken'), 'X.', { table_taken: 'Bordet är upptaget.' })).toBe('Bordet är upptaget.')
    expect(errorText(server(400, 'lines[2].price must be positive', { code: 'invalid_value', field: 'lines[2].price' }),
      'Kunde inte spara.', {}, { lines: 'raderna' })).toBe('Kunde inte spara. Kolla raderna och försök igen.')
    expect(errorText(server(400, 'accounts.sales must be 4 digits', { code: 'invalid_value', field: 'accounts.sales' }),
      'Kunde inte spara.', {}, { accounts: 'kontonumren' })).toBe('Kunde inte spara. Kolla kontonumren och försök igen.')
  })

  it('engelska fel från webbläsaren eller ett bibliotek visas aldrig', () => {
    expect(errorText(new Error('The operation was aborted.'), 'Kunde inte spara.')).toBe(`Kunde inte spara. ${BOOQY_FAULT}`)
    expect(errorText(new ApiError(400, 'Unexpected end of input.'), 'Kunde inte spara.')).not.toMatch(/Unexpected/)
  })

  it('felen är korta och fria från teknikord', () => {
    const codes = ['network', 'unauthorized', 'forbidden', 'owner_only', 'tenant_inactive', 'feature_not_in_plan', 'plan_limit_reached',
      'dpa_version_outdated', 'dpa_required', 'changed_retry', 'too_many_requests', 'too_large', 'unsupported_fields', 'stripe_refused',
      'no_stripe_account', 'signing_not_configured', 'no_tenant', 'timeout', 'route_not_found', 'invalid_json', 'stripe_unavailable', 'internal_error',
      'service_unavailable', 'required', 'invalid_request', 'invalid_value', 'not_found']
    for (const code of codes) {
      const text = errorText(server(code === 'network' ? 0 : 400, code, { code }), 'Kunde inte spara.')
      expect(text, code).not.toMatch(/servern|server\b|API|token|session|request|status|endpoint|validering|ogiltig|invalid|parameter|konflikt|timeout|\b\d{3}\b|[\u2013\u2014!]/i)
      expect(text.split(/(?<=[.?])\s+/).length, code).toBeLessThanOrEqual(4)
    }
  })

  it('redan översatta fel visas som de är', () => {
    expect(errorText(new ApiError(409, 'Bordet har hunnit bokas.'), 'X.')).toBe('Bordet har hunnit bokas.')
    expect(errorText(new Error('Lösenordet är för kort.'), 'X.')).toBe('Lösenordet är för kort.')
  })

  it('errorCode känner igen fel som aldrig nådde fram', () => {
    expect(errorCode(new TypeError('Failed to fetch'))).toBe('network')
    expect(errorCode(new DOMException('t', 'TimeoutError'))).toBe('timeout')
    expect(errorCode(server(409, 'table_taken'))).toBe('table_taken')
  })
})

describe('focusErrorField', () => {
  it('flyttar fokus till fältet servern pekade ut och markerar det', () => {
    document.body.innerHTML = '<input id="dish-price" value="99999"><input id="dish-name">'
    const err = new ApiError(400, 'price may be at most 10000 kr', { fromServer: true, field: 'price' })
    expect(focusErrorField(err, { price: 'dish-price', name: 'dish-name' })).toBe(true)
    const input = document.getElementById('dish-price') as HTMLInputElement
    expect(document.activeElement).toBe(input)
    expect(input).toHaveAttribute('aria-invalid', 'true')
    input.dispatchEvent(new Event('input'))
    expect(input).not.toHaveAttribute('aria-invalid')
  })

  it('gör ingenting utan fält eller okänt fält', () => {
    expect(focusErrorField(new Error('x'), { price: 'dish-price' })).toBe(false)
    expect(focusErrorField(new ApiError(400, 'x', { field: 'other' }), { price: 'dish-price' })).toBe(false)
  })

  it('markerar och fokuserar en rullista (combobox-knapp) tills ett nytt val görs', () => {
    document.body.innerHTML = '<button id="dish-category" role="combobox" type="button">Förrätt</button>'
    const err = new ApiError(400, 'unknown category', { fromServer: true, field: 'category' })
    expect(focusErrorField(err, { category: 'dish-category' })).toBe(true)
    const box = document.getElementById('dish-category') as HTMLButtonElement
    expect(document.activeElement).toBe(box)
    expect(box).toHaveAttribute('aria-invalid', 'true')
    box.dispatchEvent(new Event('input', { bubbles: true }))
    expect(box).not.toHaveAttribute('aria-invalid')
  })

  it('hittar fältet från felkoden när servern inte namnger något, och rullar dit', () => {
    document.body.innerHTML = '<input id="walkin-name"><input id="walkin-phone" value="123">'
    const phone = document.getElementById('walkin-phone') as HTMLInputElement
    const scroll = vi.fn()
    phone.scrollIntoView = scroll
    const err = new ApiError(400, 'bad phone', { fromServer: true, code: 'invalid_phone' })
    expect(focusErrorField(err, { name: 'walkin-name' }, { invalid_phone: 'walkin-phone' })).toBe(true)
    expect(document.activeElement).toBe(phone)
    expect(phone).toHaveAttribute('aria-invalid', 'true')
    expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ block: 'center' }))
    expect(focusErrorField(new ApiError(500, 'x', { code: 'internal_error' }), {}, { invalid_phone: 'walkin-phone' })).toBe(false)
  })

  it('tar inte en vanlig knapp som fält', () => {
    document.body.innerHTML = '<button id="dish-category" type="button">Spara</button>'
    const err = new ApiError(400, 'x', { fromServer: true, field: 'category' })
    expect(focusErrorField(err, { category: 'dish-category' })).toBe(false)
  })
})

describe('vem gör något', () => {
  const who = (err: unknown, known: Record<string, string> = {}) => describeError(err, 'Kunde inte spara.', known)

  it('Booqys fel: 5xx, *_unavailable, internal_error, AccessDenied, timeout', () => {
    for (const err of [
      server(500, 'Internal Server Error'),
      server(502, 'Bad Gateway'),
      server(503, 'x', { code: 'service_unavailable' }),
      server(503, 'x', { code: 'fortnox_unavailable' }),
      server(500, 'x', { code: 'internal_error' }),
      server(403, 'AccessDenied', { code: 'AccessDenied' }),
      server(403, 'x', { code: 'access_denied' }),
      new DOMException('t', 'TimeoutError'),
    ]) {
      const info = who(err)
      expect(info.actor, info.code).toBe('booqy')
      expect(info.text).toMatch(/Booqy/)
      expect(info.link).toBeUndefined()
    }
  })

  it.each([
    [500, 'internal_error', `Kunde inte spara. ${BOOQY_FAULT}`],
    [403, 'access_denied', `Kunde inte spara. ${BOOQY_FAULT}`],
    [403, 'AccessDenied', `Kunde inte spara. ${BOOQY_FAULT}`],
    [403, 'AccessDeniedException', `Kunde inte spara. ${BOOQY_FAULT}`],
    [503, 'service_unavailable', `Kunde inte spara. Booqy svarar inte just nu. ${BOOQY_FAULT}`],
  ])('%i %s börjar med vad som inte gick', (status, code, text) => {
    expect(who(server(status, 'x', { code })).text).toBe(text)
  })

  it('okända koder räknas som Booqys fel', () => {
    for (const err of [server(400, 'x', { code: 'weird_new_thing' }), server(418, 'teapot'), new Error('x'), 'raw', { a: 1 }]) {
      const info = who(err)
      expect(info.actor).toBe('booqy')
      expect(info.text).toBe(`Kunde inte spara. ${BOOQY_FAULT}`)
    }
  })

  it('användarens fel säger vad man gör, och leder till rätt ställe när det finns ett', () => {
    expect(who(server(403, 'dpa_version_outdated')).link).toEqual({ to: '/avtal', label: 'Öppna Avtal' })
    expect(who(server(403, 'dpa_version_outdated')).text).toMatch(/under Avtal/)
    expect(who(server(403, 'feature_not_in_plan')).link?.to).toBe('/installningar#abonnemang')
    expect(who(server(409, 'no_stripe_account')).link?.to).toBe('/installningar#betalningar')
    expect(who(server(401, 'Unauthorized', { code: 'unauthorized' })).link?.to).toBe('/logga-in')
    for (const err of [
      new NetworkError(),
      server(400, 'x', { code: 'required', field: 'name' }),
      server(400, 'x', { code: 'invalid_value' }),
      server(404, 'not found', { code: 'not_found' }),
      server(409, 'changed_retry'),
      server(429, 'too_many_requests'),
      server(403, 'owner_only'),
    ]) {
      const info = who(err)
      expect(info.actor, info.code).toBe('user')
      // "Vi når inte Booqy" (nätet) säger var, inte vems felet är.
      expect(info.text).not.toMatch(info.code === 'network' ? /Booqys?\b.*fel|fel.*Booqy/ : /Booqy/)
    }
  })

  it('sidans egna texter behåller vem som gör något efter koden', () => {
    expect(who(server(502, 'x', { code: 'google_unavailable' }), { google_unavailable: 'Google svarar inte.' }))
      .toMatchObject({ text: 'Google svarar inte.', actor: 'booqy' })
    expect(who(server(409, 'table_taken'), { table_taken: 'Bordet är upptaget.' }))
      .toMatchObject({ text: 'Bordet är upptaget.', actor: 'user' })
    expect(who(new ApiError(503, 'Tjänsten svarar inte.'))).toMatchObject({ actor: 'booqy' })
  })

  it('ingen text slutar med ett ensamt "försök igen om en stund"', () => {
    const codes = ['network', 'timeout', 'internal_error', 'service_unavailable', 'stripe_unavailable', 'payment_unavailable',
      'invalid_json', 'no_tenant', 'tenant_inactive', 'x_unavailable']
    for (const code of codes) {
      expect(errorText(server(code === 'network' ? 0 : 503, code, { code }), 'Kunde inte spara.')).not.toMatch(/försök igen om en stund\.$/i)
    }
  })

  it('felrutan hittar vem som gör något utifrån texten, och request id följer med', () => {
    const text = errorText(new ApiError(500, 'Boom happened', { fromServer: true, requestId: 'abc=' }), 'Kunde inte spara.')
    expect(errorInfo(text)).toMatchObject({ actor: 'booqy', status: 500, code: 'internal_error', requestId: 'abc=' })
    expect(errorInfo('Fyll i namn.')).toBeUndefined()
    expect(errorInfo(booqyFaultText('Kunde inte hämta siffrorna.'))?.actor).toBe('booqy')
  })
})
