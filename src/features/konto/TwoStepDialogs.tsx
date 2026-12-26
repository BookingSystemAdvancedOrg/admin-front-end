import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode, Ref } from 'react'
import QRCode from 'qrcode'
import { tokens } from '@booqy/brand'
import { CODE_MISSING, CodeField, sixDigits } from '../../shared/CodeField'
import { ErrorNote } from '../../shared/ErrorNote'
import { errorCode, errorText } from '../../shared/errors'
import { Loading } from '../../shared/Loading'
import ModalOverlay from '../../shared/ModalOverlay'
import { shake } from '../../shared/motion/shake'
import { useEscape } from '../../shared/useEscape'
import { useModalFocus } from '../../shared/useModalFocus'
import { TWO_STEP_ERRORS } from '../auth/cognito'
import { startTwoStep, turnOffTwoStep, verifyTwoStep } from './twoStepApi'
import type { TwoStepKey } from './twoStepApi'
import './konto.css'

const KNOWN = {
  ...TWO_STEP_ERRORS,
  too_many_requests: TWO_STEP_ERRORS.too_many_attempts,
  wrong_password: 'Lösenordet stämmer inte. Skriv det igen.',
}

function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const focus = useModalFocus()
  useEscape(onClose)
  return (
    <ModalOverlay onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={focus} className="modal two-step" role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        {children}
      </div>
    </ModalOverlay>
  )
}

const PASSWORD_MISSING = 'Skriv ditt lösenord.'
const faultField = (err: unknown) => (errorCode(err) === 'wrong_password' ? 'password' : 'code')

type Fault = { field: 'code' | 'password'; text: string }

/** Ett fält fel: texten under formuläret, fältet markerat, skakat och i fokus. */
function useFault() {
  const [fault, setFault] = useState<Fault | null>(null)
  const code = useRef<HTMLInputElement>(null)
  const password = useRef<HTMLInputElement>(null)
  const fail = (field: Fault['field'], text: string) => {
    setFault({ field, text })
    const el = (field === 'code' ? code : password).current
    shake(el)
    el?.select()
  }
  return { fault, clear: () => setFault(null), fail, code, password }
}

/** Lösenordet krävs både på och av: en olåst dator eller surfplatta räcker inte. */
function PasswordField({ value, onChange, inputRef, invalid }: {
  value: string
  onChange: (value: string) => void
  inputRef: Ref<HTMLInputElement>
  invalid: boolean
}) {
  return (
    <div className="form-field">
      <label htmlFor="two-step-password">Lösenord</label>
      <input ref={inputRef} id="two-step-password" type="password" autoComplete="current-password" value={value}
        onChange={(e) => onChange(e.target.value)}
        {...(invalid ? { 'aria-invalid': true, 'aria-describedby': 'two-step-error' } : {})} />
    </div>
  )
}

/** Nyckeln till appen (QR-kod ritad här i webbläsaren), sedan en kod som visar att den fungerar. */
export function TurnOnDialog({ onDone, onClose }: { onDone: () => void; onClose: () => void }) {
  const [key, setKey] = useState<(TwoStepKey & { image: string }) | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const { fault, clear, fail, code: codeField, password: passwordField } = useFault()

  // Redan på (en annan flik hann före): inget att göra här.
  const already = useRef(onDone)
  already.current = onDone
  const load = useCallback(() => {
    let gone = false
    setLoadError(null)
    startTwoStep()
      .then(async (next) => ({ ...next, image: await QRCode.toDataURL(next.otpauthUri, { margin: 2, width: 400, color: { light: tokens.palette.snow } }) }))
      .then(
        (next) => { if (!gone) setKey(next) },
        (err) => {
          if (gone) return
          if (errorCode(err) === 'two_step_already_on') already.current()
          else setLoadError(errorText(err, 'QR-koden kunde inte visas.', KNOWN))
        },
      )
    return () => { gone = true }
  }, [])
  useEffect(load, [load])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    const digits = sixDigits(code)
    if (!digits) return fail('code', CODE_MISSING)
    if (!password) return fail('password', PASSWORD_MISSING)
    clear()
    setBusy(true)
    try {
      await verifyTwoStep(password, digits)
      onDone()
    } catch (err) {
      setBusy(false)
      if (errorCode(err) === 'two_step_already_on') onDone()
      else fail(faultField(err), errorText(err, 'Tvåstegsinloggning slogs inte på.', KNOWN))
    }
  }

  return (
    <Dialog title="Slå på tvåstegsinloggning" onClose={onClose}>
      {loadError ? (
        <>
          <ErrorNote text={loadError} onRetry={load} alwaysRetry />
          <div className="modal-actions">
            <button type="button" className="btn outline square" onClick={onClose}>Avbryt</button>
          </div>
        </>
      ) : !key ? (
        <Loading label="Hämtar QR-koden" />
      ) : (
        <form className="two-step-form" onSubmit={submit} noValidate>
          <ol className="two-step-steps">
            <li>
              <p>Skanna med en autentiseringsapp på telefonen.</p>
              <div className="two-step-key">
                <img src={key.image} alt="QR-kod för autentiseringsappen" width={168} height={168} />
                <div>
                  {/* På telefonen går koden inte att skanna: länken öppnar appen med nyckeln ifylld. */}
                  <a className="btn outline square two-step-open" href={key.otpauthUri}>Öppna i appen</a>
                  <p className="cell-muted">Eller skriv nyckeln</p>
                  <code>{key.secret.replace(/(.{4})(?=.)/g, '$1 ')}</code>
                </div>
              </div>
            </li>
            <li>
              <CodeField id="two-step-code" label="Kod från appen" value={code} onChange={setCode} inputRef={codeField}
                invalid={fault?.field === 'code' ? 'two-step-error' : undefined} />
            </li>
            <li>
              <PasswordField value={password} onChange={setPassword} inputRef={passwordField} invalid={fault?.field === 'password'} />
            </li>
          </ol>
          {fault && <ErrorNote id="two-step-error" text={fault.text} />}
          <div className="modal-actions">
            <button type="button" className="btn outline square" onClick={onClose}>Avbryt</button>
            <button type="submit" className="btn primary square" disabled={busy}>{busy ? 'Slår på…' : 'Slå på'}</button>
          </div>
        </form>
      )}
    </Dialog>
  )
}

/** Av kräver lösenordet och en kod. */
export function TurnOffDialog({ onDone, onClose }: { onDone: () => void; onClose: () => void }) {
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const { fault, clear, fail, code: codeField, password: passwordField } = useFault()

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    if (!password) return fail('password', PASSWORD_MISSING)
    const digits = sixDigits(code)
    if (!digits) return fail('code', CODE_MISSING)
    clear()
    setBusy(true)
    try {
      await turnOffTwoStep(password, digits)
      onDone()
    } catch (err) {
      setBusy(false)
      fail(faultField(err), errorText(err, 'Tvåstegsinloggning stängdes inte av.', KNOWN))
    }
  }

  return (
    <Dialog title="Stäng av tvåstegsinloggning" onClose={onClose}>
      <form className="two-step-form" onSubmit={submit} noValidate>
        <PasswordField value={password} onChange={setPassword} inputRef={passwordField} invalid={fault?.field === 'password'} />
        <CodeField id="two-step-code" label="Kod från appen" value={code} onChange={setCode} inputRef={codeField}
          invalid={fault?.field === 'code' ? 'two-step-error' : undefined} />
        {fault && <ErrorNote id="two-step-error" text={fault.text} />}
        <div className="modal-actions">
          <button type="button" className="btn outline square" onClick={onClose}>Avbryt</button>
          <button type="submit" className="btn primary square" disabled={busy}>{busy ? 'Stänger av…' : 'Stäng av'}</button>
        </div>
      </form>
    </Dialog>
  )
}
