import { Button, Modal, toast } from '@booqy/brand'
import { InfoTooltip } from '../../shared/InfoTooltip'

/**
 * Den nya koden, en enda gång. Den ligger bara i föräldrens tillstånd medan rutan
 * är öppen: stängs den är koden borta från webbläsaren (aldrig i adressen, lagring
 * eller loggar), och servern kan inte visa den igen, bara byta den.
 */
export function CodeDialog({ code, name, onClose }: { code: string; name: string; onClose: () => void }) {
  async function copy() {
    try {
      await navigator.clipboard.writeText(code)
      toast('Kopierad.', { tone: 'success' })
    } catch {
      toast('Kopieringen gick inte. Skriv av koden istället.', { tone: 'danger' })
    }
  }
  return (
    <Modal
      open
      title={`Personlig kod, ${name}`}
      onClose={onClose}
      closeLabel="Stäng"
      footer={
        <>
          <Button variant="secondary" onClick={() => void copy()}>Kopiera</Button>
          <Button onClick={onClose}>Klar</Button>
        </>
      }
    >
      <p className="pl-newcode" aria-label={`Kod ${code.split('').join(' ')}`}>
        <span aria-hidden="true">{code.slice(0, 3)} {code.slice(3)}</span>
      </p>
      <p className="pl-newcode__info">
        <InfoTooltip label="Personlig kod">
          Koden visas bara nu. Ge den till personen direkt. Den som glömmer den får en ny kod.
        </InfoTooltip>
      </p>
    </Modal>
  )
}
