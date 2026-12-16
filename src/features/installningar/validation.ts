import { PHONE_INVALID } from '../../shared/phone'

export const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
export const PHONE_PATTERN = /^\+[1-9]\d{7,14}$/
/** Same wording everywhere the app rejects a phone number. */
export const PHONE_ERROR = PHONE_INVALID
