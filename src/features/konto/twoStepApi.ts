import { apiFetch, isApiConfigured } from '../../shared/api'

/**
 * Tvåstegsinloggning (backend manage-auth, /auth/mfa/*): alltid för den
 * inloggade själv, med den egna access-tokenen. `quiet` = inget av det här
 * ändrar restaurangens data, så ingen annan sida hämtar om.
 */
const post = <T,>(action: string, body: object = {}) =>
  apiFetch<T>(`/auth/mfa/${action}`, { method: 'POST', body: JSON.stringify(body), quiet: true })

// Utan API: samma steg i minnet, med vilken kod som helst.
let mockOn = false

export async function getTwoStep(): Promise<boolean> {
  if (!isApiConfigured()) return mockOn
  return (await post<{ enabled: boolean }>('status')).enabled
}

export interface TwoStepKey {
  secret: string
  otpauthUri: string
}

export async function startTwoStep(): Promise<TwoStepKey> {
  if (!isApiConfigured()) {
    const secret = 'EXEMPELNYCKELEXEMPELNYCKEL234567'
    return { secret, otpauthUri: `otpauth://totp/Booqy:test%40test.se?secret=${secret}&issuer=Booqy` }
  }
  return post<TwoStepKey>('start')
}

export async function verifyTwoStep(password: string, code: string): Promise<void> {
  if (isApiConfigured()) await post('verify', { password, code })
  else mockOn = true
}

export async function turnOffTwoStep(password: string, code: string): Promise<void> {
  if (isApiConfigured()) await post('off', { password, code })
  else mockOn = false
}
