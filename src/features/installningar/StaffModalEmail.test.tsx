import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { StaffModal } from './StaffModal'
import { ApiError } from '../../shared/api'
import { errorText } from '../../shared/errors'
import type { User } from './usersApi'

const anna = { cognitoSub: 's1', role: 'staff', locationId: 'loc-1', name: 'Anna Servis', email: 'anna@example.com', phone: '+46701234568', status: 'active' } as User

function open(lockEmail: boolean) {
  render(
    <StaffModal title="Redigera medarbetare" initial={anna} callerGroups={['staff_user']} lockRole={false} lockEmail={lockEmail}
      locations={[{ locationId: 'loc-1', name: 'Roma' }]} onSave={vi.fn()} onCancel={vi.fn()} />,
  )
}

describe('StaffModal e-post', () => {
  it('cannot be edited when locked, and says who can', () => {
    open(true)
    expect(screen.getByLabelText('E-post')).toBeDisabled()
    expect(screen.getByText('Bara ägaren kan byta e-post.')).toBeInTheDocument()
  })

  it('stays editable for the owner', () => {
    open(false)
    expect(screen.getByLabelText('E-post')).toBeEnabled()
  })

  it('has Swedish text for both refusal reasons', () => {
    expect(errorText(new ApiError(403, 'no', { code: 'email_owner_only' }))).toContain('Bara restaurangens ägare')
    expect(errorText(new ApiError(403, 'no', { code: 'own_email_locked' }))).toContain('din egen e-post')
  })
})
