import { Link } from 'react-router-dom'
import { Icon } from '../../shared/Icon'
import type { IconName } from '../../shared/Icon'
import { TornSlot } from '../../shared/TornSlot'
import { Num } from '../../shared/motion/Num'
import type { TodoItem } from './overview'

const ICONS: Record<TodoItem['id'], IconName> = {
  prints: 'printer',
  payments: 'card',
  late: 'receipt',
  catering: 'tray',
  unconfirmed: 'calendar',
  callbacks: 'phone',
}

/** "Att hantera": ett rivet kvitto med en rad per sorts sak, varje rad en länk dit den åtgärdas. */
export function TodoTicket({ items, sample }: { items: TodoItem[]; sample: boolean }) {
  return (
    <section className="todo-section" aria-label="Att hantera">
      <TornSlot>
        <div className="todo-ticket">
          <h2 className="todo-title">Att hantera</h2>
          <ul>
            {items.map((item) => (
              <li key={item.id}>
                <Link
                  className={item.id === 'prints' ? 'todo-row todo-row--danger' : 'todo-row'}
                  to={item.to}
                  // Exemplets bokningar finns inte: då öppnas bara listan.
                  state={item.open && !sample ? { open: item.open } : undefined}
                >
                  <Icon name={ICONS[item.id]} size={20} />
                  <span className="todo-text">
                    {item.lead ? `${item.lead} ` : ''}
                    <strong><Num>{item.count}</Num></strong> {item.label}
                  </span>
                  <span className="todo-action">
                    {item.action}
                    <Icon name="arrow-right" size={16} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </TornSlot>
    </section>
  )
}
