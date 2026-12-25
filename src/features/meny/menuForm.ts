import type { OptionGroup } from './data'
import { parsePrice } from './menuApi'
import { normalizeServing } from './serving'
import type { ServingPeriod } from './serving'

/* Formulärlogik för tillval och kategorier (OptionsEditor, CategoriesModal). */

/** En grupp under redigering: priserna är text tills de sparas. */
export interface DraftGroup {
  name: string
  required: boolean
  maxChoices: number
  choices: { name: string; price: string }[]
}

export const MAX_GROUPS = 10
export const MAX_CHOICES = 20
export const NAME_MAX = 40

export function toDraft(groups: OptionGroup[] | undefined): DraftGroup[] {
  return (groups ?? []).map((g) => ({
    name: g.name,
    required: g.required,
    maxChoices: g.maxChoices,
    choices: g.choices.map((c) => ({ name: c.name, price: c.price ? String(c.price).replace('.', ',') : '' })),
  }))
}

/**
 * Utkasten -> det som sparas, eller första felet på svenska. Ett tomt pris
 * betyder gratis (0 kr). Samma regler som servern (shared/menu.py): namn
 * 1-40 tecken och unika, minst ett val per grupp, max antal val högst
 * antalet val.
 */
export function draftToGroups(drafts: DraftGroup[]): { groups: OptionGroup[]; error: null } | { groups: null; error: string } {
  const groups: OptionGroup[] = []
  const names = new Set<string>()
  for (const [i, d] of drafts.entries()) {
    const name = d.name.trim()
    // En grupp som aldrig fylldes i sparas inte och klagar inte.
    if (!name && d.choices.every((c) => !c.name.trim() && !c.price.trim())) continue
    const label = name || `grupp ${i + 1}`
    if (!name) return { groups: null, error: `Ge tillvalsgrupp ${i + 1} ett namn, till exempel Storlek.` }
    if (name.length > NAME_MAX) return { groups: null, error: `Namnet på ${label} får vara högst ${NAME_MAX} tecken.` }
    if (names.has(name.toLowerCase())) return { groups: null, error: `Två tillvalsgrupper heter ${name}. Byt namn på en av dem.` }
    names.add(name.toLowerCase())
    if (!d.choices.length) return { groups: null, error: `Lägg till minst ett val i ${label}.` }
    const choiceNames = new Set<string>()
    const choices = []
    for (const [j, c] of d.choices.entries()) {
      const cname = c.name.trim()
      if (!cname) return { groups: null, error: `Val ${j + 1} i ${label} saknar namn. Skriv till exempel Stor.` }
      if (cname.length > NAME_MAX) return { groups: null, error: `${cname} får vara högst ${NAME_MAX} tecken.` }
      if (choiceNames.has(cname.toLowerCase())) return { groups: null, error: `${label} har två val som heter ${cname}. Byt namn på ett av dem.` }
      choiceNames.add(cname.toLowerCase())
      const price = parseAddonPrice(c.price)
      if (price.error !== null) return { groups: null, error: `${label}, ${cname}: ${price.error}` }
      choices.push({ name: cname, price: price.value })
    }
    groups.push({ name, required: d.required, maxChoices: Math.min(Math.max(1, d.maxChoices), choices.length), choices })
  }
  return { groups, error: null }
}

/**
 * Tillvalets pristillägg: tomt är gratis och ett inledande "+" ("+10",
 * "+ 10 kr") godtas, eftersom det är så tillägg brukar skrivas. Annars
 * samma regler som rättens pris (parsePrice).
 */
export function parseAddonPrice(text: string): ReturnType<typeof parsePrice> {
  if (text.trim() === '') return { value: 0, error: null }
  return parsePrice(text.trim().replace(/^\+/, ''))
}

export interface CategoryRow {
  categoryId?: string
  name: string
  description?: string | null
  serving?: ServingPeriod[] | null
}

export const DESCRIPTION_MAX = 200

/** Texten under rubriken som den sparas: styrtecken bort, mellanslag ihopslagna. "" = ingen. */
export function cleanDescription(text: string): string {
  return text.replace(/\s+/g, ' ').replace(/\p{Cc}/gu, '').trim()
}

type Extra = 'description' | 'serving'
const EXTRAS: Extra[] = ['description', 'serving']

const extraKey = (row: CategoryRow, field: Extra) =>
  JSON.stringify(field === 'serving' ? normalizeServing(row.serving) : cleanDescription(row.description ?? ''))

export interface CategoryConflict {
  categoryId: string
  /** Saknas = namnet. */
  field?: Extra
  /** Deras namn, text ("" = ingen). För serveringstider läses deras ur den senaste listan. */
  theirs: string
}

export const MAX_CATEGORIES = 30

/** Första felet i listan, på svenska, eller null. Samma regler som servern. */
export function categoryListError(rows: CategoryRow[]): string | null {
  if (!rows.length) return 'Menyn behöver minst en kategori. Lägg till en, till exempel Varmrätter.'
  const seen = new Set<string>()
  for (const [i, r] of rows.entries()) {
    const name = r.name.trim()
    if (!name) return `Kategori ${i + 1} saknar namn. Skriv till exempel Förrätter.`
    if (name.length > NAME_MAX) return `${name} får vara högst ${NAME_MAX} tecken.`
    if (seen.has(name.toLowerCase())) return `Två kategorier heter ${name}. Byt namn på en av dem.`
    seen.add(name.toLowerCase())
  }
  return null
}


/**
 * Kategorilistan sparades på annat håll medan dialogen var öppen (409
 * stale_categories): lägg dina ändringar ovanpå den senaste listan.
 * - Namn, text och serveringstider du ändrat behålls, resten tas från det
 *   senaste; ändrades samma fält till något annat där också blir det en
 *   konflikt (ditt står kvar, deras visas under).
 * - Kategorier du tog bort tas bort; de som togs bort där försvinner.
 * - Nya kategorier från båda hållen kommer med (dina sist).
 * - Flyttade du om gäller din ordning, annars deras.
 */
export function mergeCategoryRows(
  base: readonly CategoryRow[],
  mine: readonly CategoryRow[],
  theirs: readonly CategoryRow[],
): { rows: CategoryRow[]; conflicts: CategoryConflict[] } {
  const baseById = new Map(base.filter((r) => r.categoryId).map((r) => [r.categoryId as string, r]))
  const theirsById = new Map(theirs.filter((r) => r.categoryId).map((r) => [r.categoryId as string, r]))
  const mineIds = new Set(mine.filter((r) => r.categoryId).map((r) => r.categoryId as string))
  const conflicts: CategoryConflict[] = []

  const named = (id: string): CategoryRow | null => {
    const t = theirsById.get(id)
    if (!t) return null // borttagen där
    const b = baseById.get(id)
    const m = mine.find((r) => r.categoryId === id)
    const row: CategoryRow = { categoryId: id, name: t.name }
    if (m && b && m.name.trim() !== b.name.trim()) {
      row.name = m.name
      if (t.name.trim() !== b.name.trim() && t.name.trim() !== m.name.trim()) conflicts.push({ categoryId: id, theirs: t.name })
    }
    for (const field of EXTRAS) {
      let from = t
      if (m && b && extraKey(m, field) !== extraKey(b, field)) {
        from = m
        if (extraKey(t, field) !== extraKey(b, field) && extraKey(t, field) !== extraKey(m, field)) {
          conflicts.push({ categoryId: id, field, theirs: field === 'description' ? t.description ?? '' : '' })
        }
      }
      if (field === 'description' && from.description) row.description = from.description
      if (field === 'serving' && from.serving?.length) row.serving = from.serving
    }
    return row
  }

  const baseOrder = base.filter((r) => r.categoryId && mineIds.has(r.categoryId)).map((r) => r.categoryId)
  const myOrder = mine.filter((r) => r.categoryId && baseById.has(r.categoryId)).map((r) => r.categoryId)
  const reordered = baseOrder.join('|') !== myOrder.join('|')
  const removedByMe = (id: string) => baseById.has(id) && !mineIds.has(id)

  const rows: CategoryRow[] = []
  if (reordered) {
    for (const r of mine) if (r.categoryId) { const row = named(r.categoryId); if (row) rows.push(row) }
    for (const t of theirs) if (t.categoryId && !baseById.has(t.categoryId)) rows.push({ ...t })
  } else {
    for (const t of theirs) {
      const id = t.categoryId as string
      if (removedByMe(id)) continue
      const row = baseById.has(id) ? named(id) : { ...t }
      if (row) rows.push(row)
    }
  }
  for (const r of mine) if (!r.categoryId) rows.push({ ...r })
  return { rows, conflicts }
}
