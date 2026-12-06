import { MOCK_SESSION_KEY } from '../../shared/storageRegistry'

// Bara i npm run dev (finns inte i produktionsbygget), därför inte i
// registrets tabell.
const STORAGE_KEY = MOCK_SESSION_KEY

/**
 * Dev-inloggningens uppgifter. Vite ersätter `import.meta.env.DEV` med
 * `false` i produktionsbygget, så båda blir tomma strängar och själva
 * texterna försvinner ur den publika JS-bundeln.
 *
 * Det spelar roll: mock-inloggningen är visserligen avstängd utanför dev
 * ändå, men en bundel som skyltar med "test@test.se / test1234" ger vem som
 * helst ett färdigt par att prova mot det RIKTIGA /auth/login - skulle
 * kontot någon gång ha skapats på riktigt i Cognito vore det en direkt väg in.
 */
export const MOCK_EMAIL = import.meta.env.DEV ? 'test@test.se' : ''
export const MOCK_PASSWORD = import.meta.env.DEV ? 'test1234' : ''
/**
 * Förhandsvisning av Booqy-support utan API: samma lösenord, men adressen
 * support@test.se. Bara i Vite-dev (som mock-inloggningen i övrigt), och
 * restaurangen byggs bara när API:t inte är konfigurerat (shared/tenant.ts),
 * så ett bygge mot riktiga API:t kan aldrig bli "support" den här vägen.
 */
export const MOCK_SUPPORT_EMAIL = import.meta.env.DEV ? 'support@test.se' : ''

/** Mock-inloggning finns bara i Vite-dev, aldrig i `npm run build`. */
export function isMockAuthEnabled(): boolean {
  return import.meta.env.DEV
}

export function tryMockSignIn(email: string, password: string): boolean {
  // Tomma konstanter (produktionsbygget) får aldrig matcha tomma fält.
  if (!isMockAuthEnabled() || !MOCK_EMAIL || !MOCK_PASSWORD) return false
  const given = email.trim().toLowerCase()
  const match = (given === MOCK_EMAIL || given === MOCK_SUPPORT_EMAIL) && password === MOCK_PASSWORD
  if (match) sessionStorage.setItem(STORAGE_KEY, given)
  return match
}

/** Är den mockinloggade förhandsvisningen av Booqy-support? */
export function isMockSupportSession(): boolean {
  return Boolean(MOCK_SUPPORT_EMAIL) && getMockSessionEmail() === MOCK_SUPPORT_EMAIL
}

export function getMockSessionEmail(): string | null {
  if (!isMockAuthEnabled()) return null
  return sessionStorage.getItem(STORAGE_KEY)
}

export function clearMockSession(): void {
  sessionStorage.removeItem(STORAGE_KEY)
}
