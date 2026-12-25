import { useState } from 'react'
import { Bar, Button, Field, Input, Modal, toast } from '@booqy/brand'
import { errorText, focusErrorField } from '../../shared/errors'
import { normalizePhone } from '../../shared/phone'
import { useFormCheck } from '../../shared/useFormCheck'
import { ERRORS, QUEUE_MAX_PARTY, addWalkIn, newEntryId } from './api'

const FIELDS = { name: 'walkin-name', partySize: 'walkin-party', phone: 'walkin-phone' }
const CODES = { invalid_party_size: FIELDS.partySize, invalid_phone: FIELDS.phone, already_queued: FIELDS.phone }

/** Ställ en gäst i kön. */
export function WalkInModal({ locationId, initialParty = 2, onClose, onAdded }: {
  locationId: string
  initialParty?: number
  onClose: () => void
  onAdded: () => void
}) {
  const [entryId] = useState(newEntryId)
  const [name, setName] = useState('')
  const [party, setParty] = useState(String(initialParty))
  const [phone, setPhone] = useState('')
  const [saving, setSaving] = useState(false)
  const check = useFormCheck({
    name: { name: 'namnet', value: name },
    party: { name: 'antal personer', value: party, kind: 'number', min: 1, max: QUEUE_MAX_PARTY },
    phone: { name: 'mobilnumret', value: phone, required: false, fault: phone.trim() !== '' && !normalizePhone(phone) && ERRORS.invalid_phone },
  })

  async function save() {
    if (saving) return
    setSaving(true)
    try {
      await addWalkIn(locationId, { entryId, name: name.trim(), partySize: Number(party), ...(phone.trim() ? { phone: phone.trim() } : {}) })
      toast(`${name.trim()} står i kö.`, { tone: 'success' })
      onAdded()
    } catch (err) {
      toast(errorText(err, 'Gästen ställdes inte i kö.', ERRORS), { tone: 'danger' })
      // Tillbaka till fältet som är fel, med Ställ i kö kvar att trycka igen.
      focusErrorField(err, FIELDS, CODES)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open title="Ställ i kö" onClose={onClose}>
      <form className="form-grid" {...check.form(() => void save())} aria-label="Ställ i kö">
        <Field label="Namn" required error={check.errors.name}>
          <Input id={FIELDS.name} value={name} maxLength={80} required onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Antal personer" required error={check.errors.party}>
          <Input id={FIELDS.partySize} type="number" min={1} max={QUEUE_MAX_PARTY} value={party} required onChange={(e) => setParty(e.target.value)} />
        </Field>
        <Field label="Mobilnummer" hint="Sms när bordet är klart." error={check.errors.phone}>
          <Input id={FIELDS.phone} type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </Field>
        <Bar variant="action" label="Ställ i kö">
          <Button type="button" variant="ghost" onClick={onClose}>Avbryt</Button>
          <Button type="submit" variant="primary" busy={saving} busyLabel="Sparar…">Ställ i kö</Button>
        </Bar>
      </form>
    </Modal>
  )
}
