import type { Course, Tab } from '../table-order/types'
import { courseProgress, fireLabel, nextHeldCourse } from './tabState'

/**
 * A visit in the order it happens at the table: the guests arrive, drinks
 * first, then food (more can be added at any time), they pay, they leave.
 * Pure presentation: it reads a tab and says where the visit stands and
 * which single button is the next step. It changes nothing in how tabs,
 * courses or closing work.
 */
export type VisitStep = 'arrived' | 'drinks' | 'food' | 'pay' | 'left'

export const VISIT_STEPS: { id: VisitStep; label: string }[] = [
  { id: 'arrived', label: 'Anlänt' },
  { id: 'drinks', label: 'Dryck' },
  { id: 'food', label: 'Mat' },
  { id: 'pay', label: 'Betala' },
  { id: 'left', label: 'Gått' },
]

/** Sent to the kitchen or bar: a held dish is ordered but not on its way yet. */
const sent = (tab: Tab | null | undefined, food: boolean) =>
  Boolean(tab?.items.some((i) => i.state === 'sent' && (i.course === 'drinks') !== food))

/** The kitchen is still cooking something (a station marked it Tillagas). */
const cooking = (tab: Tab | null | undefined) => Boolean(tab && courseProgress(tab).some((c) => c.state === 'preparing'))

/**
 * The step the visit is on. Food without drinks skips Dryck: staff are
 * never sent back for a step the guests did not want. Betala comes once
 * the food is sent, nothing waits and nothing is cooking. Without kitchen
 * screens a sent dish never reads Tillagas, so it then counts as served.
 */
export function visitStep({ arrived, tab, left = false }: { arrived: boolean; tab?: Tab | null; left?: boolean }): VisitStep {
  if (left || tab?.status === 'closed') return 'left'
  if (!arrived && !tab) return 'arrived'
  if (sent(tab, true)) return nextHeldCourse(tab!) || cooking(tab) ? 'food' : 'pay'
  if (sent(tab, false)) return 'food'
  return 'drinks'
}

export type NextAction =
  | { kind: 'add'; label: string }
  | { kind: 'fire'; label: string; course: Course }
  | { kind: 'pay'; label: string }

/**
 * The one primary button on an open tab: send what is waiting, else take
 * the next part of the order, else take payment. "Lägg till" is always
 * there beside it for more drinks or desserts (not on a parked tab, whose
 * table is already free).
 */
export function nextAction(tab: Tab): NextAction {
  // Ej betald: the table is already free, all that is left is the payment.
  if (tab.parkedAt) return { kind: 'pay', label: 'Betald' }
  const held = nextHeldCourse(tab)
  if (held) return { kind: 'fire', label: fireLabel(held), course: held }
  const step = visitStep({ arrived: true, tab })
  if (step === 'drinks') return { kind: 'add', label: 'Ta beställning' }
  if (step === 'food') return { kind: 'add', label: sent(tab, true) ? 'Lägg till' : 'Beställ mat' }
  return { kind: 'pay', label: 'Betald' }
}
