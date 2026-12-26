import { Link } from 'react-router-dom'
import { Icon } from './Icon'

/**
 * Samma tomläge på alla sidor när restaurangen inte har någon plats än.
 * Personal kan inte skapa platsen: de hänvisas till ägaren.
 */
export function NoLocation({ staff = false }: { staff?: boolean }) {
  return (
    <section className="admin-card table-card tenant-notice">
      <h2 className="card-title">Ingen plats än</h2>
      {staff ? (
        <p className="cell-muted">Fråga ägaren.</p>
      ) : (
        <Link className="card-link" to="/installningar#profil">
          Fyll i restaurangens uppgifter
          <Icon name="arrow-right" size={16} />
        </Link>
      )}
    </section>
  )
}
