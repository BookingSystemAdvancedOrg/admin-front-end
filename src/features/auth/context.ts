import { createContext } from 'react'

export type AuthStatus = 'loading' | 'signed-out' | 'signed-in'

export interface AuthContextValue {
  status: AuthStatus
  /** E-postadressen för den inloggade (eller pågående) användaren. */
  email: string | null
  /** Cognito-subet (unikt användar-ID) för den inloggade användaren. */
  sub: string | null
  /** Cognito-grupperna (staff_user/owner_user/super_user) för behörighetskoll i UI:t. */
  groups: string[]
  /** True när inloggningen väntar på att ett nytt lösenord ska väljas. */
  hasPendingNewPassword: boolean
  /** True när inloggningen väntar på koden ur autentiseringsappen (tvåstegsinloggning). */
  hasPendingCode: boolean
  /** Returnerar 'ok' vid inloggning, 'new-password' när nytt lösenord krävs, 'code' när koden ur appen krävs. */
  login: (email: string, password: string) => Promise<'ok' | 'new-password' | 'code'>
  /** Slutför "nytt lösenord"-steget för konton med tillfälligt lösenord. */
  finishNewPassword: (newPassword: string) => Promise<void>
  /** Slutför inloggningen med den sexsiffriga koden; en fel kod går att skriva om. */
  finishCode: (code: string) => Promise<void>
  /** Tillbaka till lösenordet. */
  cancelCode: () => void
  logout: () => void
  /** Färsk access-token (JWT) för Authorization-headern - den API:ts authorizer validerar. */
  getToken: () => Promise<string | null>
  /** True när servern inte går att nå: fortfarande inloggad, appen försöker igen. */
  connectionLost: boolean
}

export const AuthContext = createContext<AuthContextValue | null>(null)
