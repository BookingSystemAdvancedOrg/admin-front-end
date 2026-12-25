import { BOOQY_FAULT, errorText as commonError } from '../../shared/errors'
import { apiFetch, ApiError } from '../../shared/api'
import { BOOKING_HORIZON_DAYS } from '../bokningar/bookingsApi'
import { WORKSPACE, tableSize } from './data'
import type {
  Floor,
  GroundRect,
  Opening,
  OpeningKind,
  TableElement,
  WallSegment,
} from './data'

/** Faktisk räckvidd för fältet är samma som `OpeningKind` minus fönster. */
type DoorKind = Exclude<OpeningKind, 'window'>

/**
 * Klient mot backendens /locations/{id}/layout-elements/*-endpoints.
 *
 * API:t lagrar en PLATT lista av 3D-element (floor/floorArea/wall/door/
 * window/table/cashRegister) med meter som enhet, medan editorn arbetar i
 * 2D-rutnätsenheter med våningar, markytor och inventarier. Den här filen
 * är översättningen mellan de två modellerna - se `toApiLayout`/`toFloors`.
 *
 * Våningar: en våning är ett `floor`-element (`name`, `level`), och varje
 * vägg/öppning/bord/markyta bär `floorId` till sin våning. Vid
 * publicering kräver API:t att alla element hör till en våning i samma
 * utkast. En äldre, platt layout (utan våningar) läses in som en enda
 * våning och migreras automatiskt vid nästa sparning.
 *
 * Vad som fortfarande INTE går att spara (API:ts datamodell saknar
 * fälten, och alla scheman är `additionalProperties: false`):
 *   - bordens etiketter (1, 2 …) - återskapas vid inläsning
 * Markytor (`floorArea`) och skillnaden entré/kökets ingång (`kind` på en
 * `door`) fick stöd i API:t 2026-09-29 och sparas som riktiga element.
 *
 * Kassan (`cashRegister`) är borttagen ur editorn: Booqy är bara online.
 * API:t kan fortfarande returnera en kassa från en äldre layout; den läses
 * inte in, och eftersom den då saknas lokalt tas den bort på servern vid
 * nästa sparning (se `diffLayout`).
 */

export type ApiElementType =
  | 'floor'
  | 'floorArea'
  | 'wall'
  | 'door'
  | 'window'
  | 'table'
  /** Bara äldre layouter: läses aldrig in och skapas aldrig. */
  | 'cashRegister'

export interface LayoutElement {
  elementId: string
  type: ApiElementType
  x: number
  y: number
  z: number
  width: number
  height: number
  depth: number
  rotationY: number
  shape?: 'rect' | 'round'
  seats?: number
  zone?: string
  wallId?: string
  /** Bara dörrar; fönster har ingen klassificering. Äldre dörrar saknar den. */
  kind?: DoorKind
  /** Visningsetikett (API:t tillåter den på bord). */
  label?: string
  /** Bara våningar: namn och signerad ordning (0 = entréplan). */
  name?: string
  level?: number
  /** Bara icke-våningar: elementId för våningen elementet står på. */
  floorId?: string
  updatedBy: string
  updatedAt: string
}

/** Ett komplett element utan de fält API:t själv sätter. */
export type LayoutElementCreate = Omit<
  LayoutElement,
  'elementId' | 'updatedBy' | 'updatedAt'
>

/** Strikt partiell uppdatering. `type` är immutabelt och skickas aldrig. */
export type LayoutElementUpdate = Partial<Omit<LayoutElementCreate, 'type'>>

/**
 * Editor-enheter per meter. Ett fyrsitsigt fyrkantsbord blir 68×45 enheter
 * ≈ 1.36×0.90 m, vilket matchar exempelbordet i spec:en (1.4×0.9) - så
 * skalan är vald för att stämma med backendens verklighetsuppfattning.
 */
export const UNITS_PER_METER = 50

/** Höjder i meter. Editorns 2D-vy har ingen höjd, så de är konstanta. */
const TABLE_HEIGHT_M = 0.75
/** Takhöjd - våningen som volym; editorn har ingen egen siffra för det. */
const FLOOR_HEIGHT_M = 3
const WALL_HEIGHT_M = 1.8
const WALL_THICKNESS_M = 0.2
const DOOR_HEIGHT_M = 2
const WINDOW_HEIGHT_M = 1.2
/** En markyta är bara ett tunt, renderbart golvskikt - ingen egen volym. */
const FLOOR_AREA_THICKNESS_M = 0.02
/** Fönstrets underkant över golvet. */
const WINDOW_SILL_M = 1
const OPENING_THICKNESS_M = 0.28

const toM = (units: number): number => round(units / UNITS_PER_METER)
const toUnits = (meters: number): number => meters * UNITS_PER_METER

/** Fyra decimaler räcker på millimeternivå och håller diffen fri från flyttalsbrus. */
function round(n: number): number {
  return Math.round(n * 10000) / 10000
}

/* --- Editor -> API ------------------------------------------------------- */

/**
 * Våningen som volym: hela arbetsytan, centrerad i origo. Editorn har ingen
 * egen geometri för en våning, så måtten är arbetsytans - det som spelar
 * roll för API:t är namnet, nivån och att barnen pekar hit.
 */
function floorToApi(floor: Floor, level: number): LayoutElementCreate {
  return {
    type: 'floor',
    x: 0,
    y: 0,
    z: 0,
    width: toM(WORKSPACE.w),
    height: FLOOR_HEIGHT_M,
    depth: toM(WORKSPACE.h),
    rotationY: 0,
    name: floor.name.trim() || `Våning ${level + 1}`,
    level,
  }
}

function wallToApi(w: WallSegment): LayoutElementCreate {
  const horizontal = w.dir === 'h'
  return {
    type: 'wall',
    // API:t placerar elementets mittpunkt, editorn väggens startpunkt.
    x: toM(horizontal ? w.x + w.length / 2 : w.x),
    y: 0,
    z: toM(horizontal ? w.y : w.y + w.length / 2),
    width: toM(w.length),
    height: WALL_HEIGHT_M,
    depth: WALL_THICKNESS_M,
    rotationY: horizontal ? 0 : 90,
  }
}

function openingToApi(
  o: Opening,
  wall: WallSegment,
): LayoutElementCreate | null {
  if (o.length <= 0) return null
  const horizontal = wall.dir === 'h'
  // Öppningens mittpunkt räknad från väggens start längs väggen.
  const along = o.offset + o.length / 2
  const common = {
    x: toM(horizontal ? wall.x + along : wall.x),
    z: toM(horizontal ? wall.y : wall.y + along),
    width: toM(o.length),
    depth: OPENING_THICKNESS_M,
    rotationY: horizontal ? 0 : 90,
    wallId: o.wallId,
  }
  if (o.kind === 'window') {
    return { type: 'window', ...common, y: WINDOW_SILL_M, height: WINDOW_HEIGHT_M }
  }
  // Entré och kökets ingång är båda dörrar i API:t, skilda åt av `kind`.
  return { type: 'door', ...common, y: 0, height: DOOR_HEIGHT_M, kind: o.kind }
}

/** Markytans mittpunkt räknat från dess hörn (`GroundRect` är hörn+mått). */
function groundToApi(g: GroundRect): LayoutElementCreate | null {
  if (g.w <= 0 || g.h <= 0) return null
  return {
    type: 'floorArea',
    x: toM(g.x + g.w / 2),
    y: 0,
    z: toM(g.y + g.h / 2),
    width: toM(g.w),
    height: FLOOR_AREA_THICKNESS_M,
    depth: toM(g.h),
    rotationY: 0,
  }
}

function tableToApi(t: TableElement): LayoutElementCreate {
  // Måtten är satta manuellt (resize-handtagen) - API:t har egna width/
  // depth-fält för dem, så de läses tillbaka i tableFromApi nedan.
  const size = tableSize(t)
  return {
    type: 'table',
    x: toM(t.x),
    y: 0,
    z: toM(t.y),
    width: toM(size.w),
    height: TABLE_HEIGHT_M,
    depth: toM(size.h),
    rotationY: t.rotation,
    shape: t.shape === 'round' ? 'round' : 'rect',
    seats: Math.max(1, Math.round(t.seats)),
    zone: t.zone.trim() || 'Ospecificerad',
  }
}

/**
 * Översätter en vånings innehåll till API-element, nycklade på editorns
 * lokala id så att diffen mot serverns lista kan matcha ihop dem. Element
 * utan giltig geometri (nollängd) utelämnas - API:t kräver dimensioner > 0.
 * Med `floorId` stämplas varje element med sin våning (editorns lokala id;
 * `saveLayout` byter det mot serverns när våningen skapats).
 */
export function toApiElements(
  floor: Floor,
  floorId?: string,
): Map<string, LayoutElementCreate> {
  const out = new Map<string, LayoutElementCreate>()
  const wallById = new Map(floor.walls.map((w) => [w.id, w]))
  const onFloor = (el: LayoutElementCreate): LayoutElementCreate =>
    floorId ? { ...el, floorId } : el

  for (const g of floor.grounds) {
    const el = groundToApi(g)
    if (el) out.set(g.id, onFloor(el))
  }
  for (const w of floor.walls) {
    if (w.length > 0) out.set(w.id, onFloor(wallToApi(w)))
  }
  for (const o of floor.openings) {
    const wall = wallById.get(o.wallId)
    if (!wall) continue
    const el = openingToApi(o, wall)
    if (el) out.set(o.id, onFloor(el))
  }
  for (const t of floor.tables) {
    out.set(t.id, onFloor(tableToApi(t)))
  }
  return out
}

/**
 * Hela layouten som API-element: ett `floor` per våning (nivå = ordningen i
 * listan) följt av våningens innehåll med `floorId` satt. Våningens lokala
 * id är nyckeln, så en ny våning och dess barn hänger ihop tills servern
 * gett den ett riktigt elementId.
 */
export function toApiLayout(floors: Floor[]): Map<string, LayoutElementCreate> {
  const out = new Map<string, LayoutElementCreate>()
  floors.forEach((floor, level) => {
    out.set(floor.id, floorToApi(floor, level))
    for (const [id, el] of toApiElements(floor, floor.id)) out.set(id, el)
  })
  return out
}

/* --- API -> Editor ------------------------------------------------------- */

/** Vågrät om rotationen ligger närmare 0° än 90° (modulo 180°). */
function isHorizontal(rotationY: number): boolean {
  const a = ((rotationY % 180) + 180) % 180
  return a < 45 || a >= 135
}

function wallFromApi(el: LayoutElement): WallSegment {
  const horizontal = isHorizontal(el.rotationY)
  const length = toUnits(el.width)
  const cx = toUnits(el.x)
  const cz = toUnits(el.z)
  return {
    id: el.elementId,
    dir: horizontal ? 'h' : 'v',
    x: horizontal ? cx - length / 2 : cx,
    y: horizontal ? cz : cz - length / 2,
    length,
  }
}

function openingFromApi(el: LayoutElement, wall: WallSegment): Opening {
  const length = toUnits(el.width)
  const along = wall.dir === 'h' ? toUnits(el.x) - wall.x : toUnits(el.z) - wall.y
  // Äldre dörrar (skapade innan API:t fick `kind`) saknar fältet - de blir
  // en entré, precis som innan.
  const kind: OpeningKind =
    el.type === 'window' ? 'window' : el.kind === 'kitchen' ? 'kitchen' : 'entrance'
  return {
    id: el.elementId,
    kind,
    wallId: wall.id,
    offset: Math.max(0, along - length / 2),
    length,
  }
}

function groundFromApi(el: LayoutElement): GroundRect {
  const w = toUnits(el.width)
  const h = toUnits(el.depth)
  return {
    id: el.elementId,
    x: toUnits(el.x) - w / 2,
    y: toUnits(el.z) - h / 2,
    w,
    h,
  }
}

function tableFromApi(el: LayoutElement, index: number): TableElement {
  return {
    id: el.elementId,
    // Numreras om över alla våningar i toFloors (numberTables).
    label: String(index + 1),
    shape: el.shape === 'round' ? 'round' : 'square',
    seats: el.seats ?? 2,
    zone: el.zone ?? '',
    x: toUnits(el.x),
    y: toUnits(el.z),
    rotation: el.rotationY,
    w: toUnits(el.width),
    h: toUnits(el.depth),
  }
}

/**
 * Bygger en vånings innehåll ur en lista API-element. Våningselement
 * ignoreras (de har ingen 2D-motsvarighet), liksom en kassa från en äldre
 * layout (`cashRegister`) - den tas bort på servern vid nästa sparning.
 */
export function toFloorElements(
  elements: LayoutElement[],
): Pick<Floor, 'walls' | 'openings' | 'tables' | 'grounds'> {
  const walls = elements.filter((e) => e.type === 'wall').map(wallFromApi)
  const wallById = new Map(walls.map((w) => [w.id, w]))

  const openings: Opening[] = []
  for (const el of elements) {
    if (el.type !== 'door' && el.type !== 'window') continue
    // En öppning utan sin vägg går inte att placera - API:t garanterar
    // ingen relation, så den hoppas över istället för att hamna fel.
    const wall = el.wallId ? wallById.get(el.wallId) : undefined
    if (wall) openings.push(openingFromApi(el, wall))
  }

  const tables = elements
    .filter((e) => e.type === 'table')
    .map((el, i) => tableFromApi(el, i))
  const grounds = elements.filter((e) => e.type === 'floorArea').map(groundFromApi)

  return { walls, openings, tables, grounds }
}

/** Editorns id för den enda våningen i en äldre, platt layout. */
export const LEGACY_FLOOR_ID = 'floor-1'

/**
 * Bygger editorns våningar ur serverns lista. Finns `floor`-element blir
 * varje sådant en våning (i nivåordning) och innehållet fördelas via
 * `floorId`; element som saknar våning eller pekar på en okänd hamnar på
 * den första, och rättas vid nästa sparning. Utan våningselement (äldre,
 * platt layout) blir allt en enda våning.
 */
export function toFloors(elements: LayoutElement[]): Floor[] {
  const floorElements = elements
    .filter((e) => e.type === 'floor')
    .sort(
      (a, b) =>
        (a.level ?? 0) - (b.level ?? 0) ||
        a.elementId.localeCompare(b.elementId),
    )

  if (floorElements.length === 0) {
    return numberTables(
      [
        {
          id: LEGACY_FLOOR_ID,
          name: 'Våning 1',
          ...toFloorElements(elements),
        },
      ],
      elements,
    )
  }

  const known = new Set(floorElements.map((f) => f.elementId))
  const floors = floorElements.map((f, i) => {
    const own = elements.filter(
      (e) =>
        e.type !== 'floor' &&
        (e.floorId === f.elementId ||
          (i === 0 && (!e.floorId || !known.has(e.floorId)))),
    )
    return {
      id: f.elementId,
      name: f.name?.trim() || `Våning ${i + 1}`,
      ...toFloorElements(own),
    }
  })
  return numberTables(floors, elements)
}

/**
 * Bordens nummer som gästsajten, Bokningar och bongarna säger dem
 * (shared/tables.ts tablesFromLayout): över alla våningar i nivåordning,
 * borden i ritningens ordning; ett bord med egen etikett ("Bar") heter så.
 */
function numberTables(floors: Floor[], elements: LayoutElement[]): Floor[] {
  const own = new Map(
    elements
      .filter((e) => e.type === 'table' && e.label?.trim())
      .map((e) => [e.elementId, e.label!.trim()]),
  )
  let n = 0
  return floors.map((f) => ({
    ...f,
    tables: f.tables.map((t) => {
      n += 1
      return { ...t, label: own.get(t.id) ?? String(n) }
    }),
  }))
}

/* --- HTTP ---------------------------------------------------------------- */

function basePath(locationId: string): string {
  return `/locations/${encodeURIComponent(locationId)}/layout-elements/items`
}

/**
 * Mappar API:ts fel till svenska meddelanden, som usersApi/locationApi.
 * Statuskoden bevaras, så felet förblir en ApiError.
 */
function toFriendlyLayoutError(err: unknown): Error {
  if (!(err instanceof ApiError)) {
    return err instanceof Error ? err : new Error('Något gick fel hos Booqy. Försök igen om en stund.')
  }
  // offline, utloggad, pausat konto, för många försök: samma text överallt
  if (err.status === 0 || err.status === 429 || (err.status === 403 && err.code !== 'forbidden')) {
    return new ApiError(err.status, commonError(err), { code: err.code })
  }

  switch (err.status) {
    case 400:
      return new ApiError(400, 'Layouten sparades inte. Kolla storlek, platser och namn på borden och spara igen.', { code: err.code, field: err.field })
    case 401:
      return new ApiError(401, 'Du har loggats ut. Logga in igen och gör om det du höll på med.')
    case 403:
      return new ApiError(403, 'Ditt konto får inte ändra layouten. Be restaurangens ägare om hjälp.')
    case 404:
      return new ApiError(404, 'Någon annan tog bort en del av layouten. Spara igen, så läggs dina ändringar ovanpå.')
    case 409:
      return new ApiError(
        409,
        'Någon annan ändrade layouten samtidigt. Spara igen, så läggs dina ändringar ovanpå.',
        { code: err.code },
      )
    case 503:
      return new ApiError(
        503,
        `Layouten går inte att nå just nu. ${BOOQY_FAULT}`,
      )
    default:
      return new ApiError(err.status, commonError(err, 'Något gick fel med layouten.'), { code: err.code })
  }
}

async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    throw toFriendlyLayoutError(err)
  }
}

export function listLayoutElements(locationId: string): Promise<LayoutElement[]> {
  return call(async () => {
    const res = await apiFetch<{ items?: LayoutElement[] }>(basePath(locationId))
    return res.items ?? []
  })
}

export function createLayoutElement(
  locationId: string,
  element: LayoutElementCreate,
): Promise<LayoutElement> {
  return call(() =>
    apiFetch<LayoutElement>(basePath(locationId), {
      method: 'POST',
      body: JSON.stringify(element),
    }),
  )
}

export function updateLayoutElement(
  locationId: string,
  elementId: string,
  updates: LayoutElementUpdate,
): Promise<LayoutElement> {
  return call(() =>
    apiFetch<LayoutElement>(
      `${basePath(locationId)}/${encodeURIComponent(elementId)}`,
      { method: 'PUT', body: JSON.stringify(updates) },
    ),
  )
}

export function deleteLayoutElement(
  locationId: string,
  elementId: string,
): Promise<void> {
  return call(() =>
    apiFetch<void>(`${basePath(locationId)}/${encodeURIComponent(elementId)}`, {
      method: 'DELETE',
    }),
  )
}

/* --- Publicerade versioner ----------------------------------------------- */

/**
 * En publicerad ögonblicksbild av layouten. Innehållet är oföränderligt:
 * publish kopierar utkastet till en ny numrerad version och rör inga äldre.
 */
export interface PublishedLayoutSnapshot {
  version: number
  label: string
  /** Om versionen är den som gäller. Publish sätter alltid `false` - API:t
   *  har ingen aktiveringsrutt än, så en publicerad version blir aldrig
   *  gällande av sig själv. */
  isCurrent: boolean
  effectiveFrom: string | null
  effectiveTo: string | null
  expiresAt: string | null
  elements: LayoutElement[]
  createdBy: string
  createdAt: string
  updatedBy: string
  updatedAt: string
}

/** POST .../layout/publish - utan body; API:t numrerar och etiketterar själv. */
export function publishLayout(
  locationId: string,
): Promise<PublishedLayoutSnapshot> {
  return call(() =>
    apiFetch<PublishedLayoutSnapshot>(
      `/locations/${encodeURIComponent(locationId)}/layout/publish`,
      { method: 'POST' },
    ),
  )
}

/**
 * Svaret från en aktivering. Diskrimineras på `status`, eftersom API:t
 * svarar 200 för "gäller nu" och 202 för "schemalagt byte" - och `apiFetch`
 * skiljer inte på statuskoderna.
 */
export type LayoutActivation =
  | { status: 'active'; version: number; effectiveFrom: string }
  | {
      status: 'pending'
      version: number
      currentVersion: number
      cutoverAt: string
    }

/** En bokning efter bytet på bord som den nya versionen tar bort. */
export interface RemovedTableBooking {
  reservationId: string
  /** Lokalt datum, YYYY-MM-DD. */
  date: string
  /** Lokal tid, HH:MM. */
  startTime: string
  /** Borden (i den gällande ritningen) som försvinner. */
  tableIds: string[]
}

const REMOVED_TABLES_TEXT =
  'Det finns bokningar på bord som inte finns i den nya layouten. ' +
  'Flytta bokningarna till andra bord, eller lägg tillbaka borden. Aktivera sedan igen.'

/** Stoppa eller flytta ett väntande byte: bokningarna står på den nya versionens egna bord. */
const NEW_TABLES_TEXT = 'det finns bokningar på bord som bara finns i den nya versionen. Flytta dem till andra bord först.'
export const CANCEL_NEW_TABLES_TEXT = `Bytet går inte att stoppa: ${NEW_TABLES_TEXT}`
export const MOVE_NEW_TABLES_TEXT = `Datumet går inte att flytta: ${NEW_TABLES_TEXT}`

/**
 * 409 bookings_on_removed_tables: texten plus bokningarna som måste flyttas
 * först. `tablesIn` säger vilken ritning bordens nummer finns i: 'current'
 * när en aktivering tar bort bord ur den gällande, 'next' när ett väntande
 * byte stoppas eller flyttas till ett senare datum och bokningarna står på
 * bord som bara den väntande versionen har.
 */
export class BookingsOnRemovedTablesError extends ApiError {
  bookings: RemovedTableBooking[]
  tablesIn: 'current' | 'next'

  constructor(message: string, bookings: RemovedTableBooking[], tablesIn: 'current' | 'next' = 'current') {
    super(409, message, { code: 'bookings_on_removed_tables' })
    this.name = 'BookingsOnRemovedTablesError'
    this.bookings = bookings
    this.tablesIn = tablesIn
  }
}

function removedTableBookings(raw: unknown): RemovedTableBooking[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((item): RemovedTableBooking[] => {
    if (!item || typeof item !== 'object') return []
    const r = item as Record<string, unknown>
    if (typeof r.date !== 'string' || typeof r.startTime !== 'string') return []
    return [{
      reservationId: typeof r.reservationId === 'string' ? r.reservationId : '',
      date: r.date,
      startTime: r.startTime,
      tableIds: Array.isArray(r.tableIds) ? r.tableIds.map(String) : [],
    }]
  })
}

/** Ett annat versionsbyte är redan inbokat (bara ett kan vänta åt gången). */
export class PendingSwitchError extends ApiError {
  constructor() {
    super(
      409,
      'En annan version väntar redan på att ta över. Öppna Versioner och avbryt det bytet först.',
      { code: 'pending_switch' },
    )
    this.name = 'PendingSwitchError'
  }
}

/** Datumet ligger innanför bokningsfönstret (409 too_early). */
export class TooEarlyError extends ApiError {
  earliestCutoverAt: string

  constructor(earliestCutoverAt: string) {
    super(
      409,
      `Det datumet är för tidigt. Välj ${formatSwedishDate(earliestCutoverAt)} eller senare.`,
      { code: 'too_early' },
    )
    this.name = 'TooEarlyError'
    this.earliestCutoverAt = earliestCutoverAt
  }
}

/** "2026-12-17..." -> "17 december 2026" (svensk tid). */
export function formatSwedishDate(iso: string): string {
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso)
  if (Number.isNaN(d.getTime())) return iso
  return new Intl.DateTimeFormat('sv-SE', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Stockholm',
  }).format(d)
}

/**
 * POST .../layout/versions/{n}/activate.
 *
 * Aktiveringen är omedelbar bara när platsen saknar gällande version. Finns
 * redan en, schemaläggs bytet tidigast vid lokal midnatt som inleder idag +
 * 22 dagar (dagen efter bokningsfönstret), i dev som i prod, så ingen
 * bokning hamnar på en ritning som ändrats under den. `effectiveDate`
 * (ÅÅÅÅ-MM-DD) väljer ett senare datum, aldrig ett tidigare. Lita på
 * `cutoverAt` i svaret. Att begära en ANNAN version medan ett byte väntar
 * ger PendingSwitchError.
 */
export async function activateLayoutVersion(
  locationId: string,
  version: number,
  effectiveDate?: string,
): Promise<LayoutActivation> {
  try {
    return await apiFetch<LayoutActivation>(
      `/locations/${encodeURIComponent(locationId)}/layout/versions/${version}/activate`,
      effectiveDate
        ? { method: 'POST', body: JSON.stringify({ effectiveDate }) }
        : { method: 'POST' },
    )
  } catch (err) {
    // 409 betyder här något annat än i resten av layout-API:t. Antingen
    // ligger bokningar efter bytet på bord som den nya versionen tar bort
    // (egen kod och lista), eller så är ett byte till en annan version redan
    // inbokat. Den generiska "ändrades samtidigt" hade pekat användaren fel.
    if (err instanceof ApiError && err.status === 409 && err.code === 'bookings_on_removed_tables') {
      throw new BookingsOnRemovedTablesError(
        REMOVED_TABLES_TEXT,
        removedTableBookings(err.details?.reservations),
      )
    }
    if (err instanceof ApiError && err.status === 409 && err.code === 'too_early') {
      const earliest = err.details?.earliestCutoverAt
      throw new TooEarlyError(typeof earliest === 'string' ? earliest : '')
    }
    if (err instanceof ApiError && err.status === 409 && /activation is pending/.test(err.message)) {
      throw new PendingSwitchError()
    }
    if (err instanceof ApiError && err.status === 409) {
      throw new ApiError(
        409,
        'Versionerna ändrades samtidigt någon annanstans. Stäng Versioner, öppna igen och försök en gång till.',
        { code: err.code },
      )
    }
    throw toFriendlyLayoutError(err)
  }
}

/** Versionslistan plus tidigaste dag ett byte får ske (ur samma svar). */
export interface LayoutVersionList {
  items: PublishedLayoutSnapshot[]
  /** Lokalt datum ÅÅÅÅ-MM-DD; saknas hos ett äldre API. */
  earliestChangeDate: string | null
  /** Hur många dagar fram gäster kan boka. */
  bookingHorizonDays: number
}

/** GET .../layout/versions - nyast först enligt kontraktet. */
export function loadLayoutVersions(locationId: string): Promise<LayoutVersionList> {
  return call(async () => {
    const res = await apiFetch<{
      items?: PublishedLayoutSnapshot[]
      earliestChangeDate?: string
      bookingHorizonDays?: number
    }>(`/locations/${encodeURIComponent(locationId)}/layout/versions`)
    return {
      items: res.items ?? [],
      earliestChangeDate: typeof res.earliestChangeDate === 'string' ? res.earliestChangeDate : null,
      bookingHorizonDays: typeof res.bookingHorizonDays === 'number' ? res.bookingHorizonDays : BOOKING_HORIZON_DAYS,
    }
  })
}

export async function listLayoutVersions(
  locationId: string,
): Promise<PublishedLayoutSnapshot[]> {
  return (await loadLayoutVersions(locationId)).items
}

/**
 * DELETE .../layout/versions/{version} - mjuk arkivering av en INAKTIV
 * version (utan body). Ögonblicksbilden ligger kvar i lagringen (historik/
 * versionsnumrering), men försvinner ur `listLayoutVersions` och går inte
 * längre att aktivera - inget sätt att ångra via API:t. Gällande eller
 * väntande version ger 409 (samma sak som "kan aldrig arkiveras" - de
 * filtreras därför bort från knappen i LayoutVersionsModal redan innan
 * anropet görs).
 */
export async function archiveLayoutVersion(
  locationId: string,
  version: number,
): Promise<void> {
  try {
    await apiFetch<void>(
      `/locations/${encodeURIComponent(locationId)}/layout/versions/${version}`,
      { method: 'DELETE' },
    )
  } catch (err) {
    if (err instanceof ApiError && err.status === 409) {
      throw new ApiError(
        409,
        'Den här versionen gäller eller väntar på att aktiveras och kan inte arkiveras.',
      )
    }
    throw toFriendlyLayoutError(err)
  }
}

/**
 * DELETE .../layout/pending-activation - avbryter ett väntande versionsbyte
 * (utan body). Rör bara SCHEMALÄGGNINGEN: den gällande versionen fortsätter
 * gälla utan slutdatum, och versionen som väntade blir en helt vanlig
 * inaktiv version igen (kan därefter arkiveras precis som vilken annan
 * inaktiv version som helst). Idempotent - ingen väntande aktivering alls
 * ger också 204. Ett byte som redan hunnit gå i mål (förfallet) ger 409 och
 * avbryts inte. Finns redan bokningar på bord som bara den väntande versionen
 * har, nekas stoppet (409 bookings_on_removed_tables, med bokningarna).
 */
export async function cancelPendingLayoutActivation(
  locationId: string,
): Promise<void> {
  try {
    await apiFetch<void>(
      `/locations/${encodeURIComponent(locationId)}/layout/pending-activation`,
      { method: 'DELETE' },
    )
  } catch (err) {
    if (err instanceof ApiError && err.status === 409 && err.code === 'bookings_on_removed_tables') {
      throw new BookingsOnRemovedTablesError(
        CANCEL_NEW_TABLES_TEXT,
        removedTableBookings(err.details?.reservations),
        'next',
      )
    }
    if (err instanceof ApiError && err.status === 409) {
      throw new ApiError(
        409,
        'Bytet hann redan genomföras eller ändrades samtidigt. Listan visar nu läget.',
      )
    }
    throw toFriendlyLayoutError(err)
  }
}

/**
 * PUT .../layout/pending-activation - flyttar det väntande bytet till ett nytt
 * datum. Ett senare datum nekas (409 bookings_on_removed_tables, med
 * bokningarna) när bokningar före det står på bord som bara den väntande
 * versionen har.
 */
export async function reschedulePendingLayoutActivation(
  locationId: string,
  effectiveDate: string,
): Promise<LayoutActivation> {
  try {
    return await apiFetch<LayoutActivation>(
      `/locations/${encodeURIComponent(locationId)}/layout/pending-activation`,
      { method: 'PUT', body: JSON.stringify({ effectiveDate }) },
    )
  } catch (err) {
    if (err instanceof ApiError && err.status === 409 && err.code === 'too_early') {
      const earliest = err.details?.earliestCutoverAt
      throw new TooEarlyError(typeof earliest === 'string' ? earliest : '')
    }
    if (err instanceof ApiError && err.status === 409 && err.code === 'bookings_on_removed_tables') {
      // Senare datum: borden finns bara i den väntande versionen. Tidigare
      // datum: bokningar före det gamla datumet står på bord den nya tar bort.
      const onNewTables = err.details?.missingFrom === 'current'
      throw new BookingsOnRemovedTablesError(
        onNewTables ? MOVE_NEW_TABLES_TEXT : REMOVED_TABLES_TEXT,
        removedTableBookings(err.details?.reservations),
        onNewTables ? 'next' : 'current',
      )
    }
    if (err instanceof ApiError && (err.status === 409 || err.status === 404)) {
      throw new ApiError(
        409,
        'Bytet hann redan ske eller ändrades samtidigt. Listan visar nu läget.',
        { code: err.code },
      )
    }
    throw toFriendlyLayoutError(err)
  }
}

/* --- Synkronisering ------------------------------------------------------ */

export interface LayoutDiff {
  created: [string, LayoutElementCreate][]
  updated: [string, LayoutElementUpdate][]
  deleted: string[]
}

/** Fälten som får ingå i en PUT (allt utom det immutabla `type`). */
const UPDATABLE_FIELDS = [
  'x',
  'y',
  'z',
  'width',
  'height',
  'depth',
  'rotationY',
  'shape',
  'seats',
  'zone',
  'wallId',
  'name',
  'level',
  'floorId',
  'kind',
  'label',
] as const

function changedFields(
  desired: LayoutElementCreate,
  stored: LayoutElement,
): LayoutElementUpdate {
  const updates: Record<string, unknown> = {}
  for (const key of UPDATABLE_FIELDS) {
    const next = desired[key]
    if (next === undefined) continue
    const prev = stored[key]
    const same =
      typeof next === 'number' && typeof prev === 'number'
        ? Math.abs(next - prev) < 1e-6
        : next === prev
    if (!same) updates[key] = next
  }
  return updates as LayoutElementUpdate
}

/**
 * Jämför våningens element mot serverns lista. Editorns lokala id är samma
 * som `elementId` för allt som lästs in från API:t, så nya element (med
 * lokalt genererade id:n) hamnar i `created` och borttagna i `deleted`.
 */
export function diffLayout(
  desired: Map<string, LayoutElementCreate>,
  stored: LayoutElement[],
): LayoutDiff {
  const storedById = new Map(stored.map((e) => [e.elementId, e]))
  const diff: LayoutDiff = { created: [], updated: [], deleted: [] }

  for (const [localId, element] of desired) {
    const existing = storedById.get(localId)
    if (!existing) {
      diff.created.push([localId, element])
      continue
    }
    // Typbyte går inte att uppdatera - elementet måste ersättas.
    if (existing.type !== element.type) {
      diff.deleted.push(localId)
      diff.created.push([localId, element])
      continue
    }
    const updates = changedFields(element, existing)
    if (Object.keys(updates).length > 0) diff.updated.push([localId, updates])
  }

  for (const el of stored) {
    if (!desired.has(el.elementId)) diff.deleted.push(el.elementId)
  }
  return diff
}

export interface LayoutSaveResult {
  created: number
  updated: number
  deleted: number
  /** Serverns lista efter sparandet - används för att läsa in layouten igen. */
  elements: LayoutElement[]
  /**
   * Lokalt id -> serverns elementId för allt som just skapades. Behövs för
   * att hitta rätt våning/element igen efter en sparning (t.ex. vilket
   * elementId den nyss skapade våningen fick).
   */
  idMap: Map<string, string>
}

/**
 * Dina ändringar (`desired` mot `base`, layouten som den lästes in) lagda
 * ovanpå serverns lista nu (`stored`). Det någon annan lagt till, ändrat
 * eller tagit bort under tiden står kvar; bara det du själv ändrat skrivs.
 * Ett element du ändrat som tagits bort på annat håll skapas igen.
 */
export function diffOnto(
  desired: Map<string, LayoutElementCreate>,
  base: LayoutElement[],
  stored: LayoutElement[],
): LayoutDiff {
  const mine = diffLayout(desired, base)
  const onServer = new Set(stored.map((e) => e.elementId))
  const recreate = mine.updated.filter(([id]) => !onServer.has(id)).map(([id]) => [id, desired.get(id) as LayoutElementCreate] as [string, LayoutElementCreate])
  return {
    created: [...mine.created, ...recreate],
    updated: mine.updated.filter(([id]) => onServer.has(id)),
    deleted: mine.deleted.filter((id) => onServer.has(id)),
  }
}

/**
 * En sparning som avbröts efter att ha börjat: vad som hann skapas (lokalt id
 * -> elementId) och `base` med allt som hann skrivas (skapat, ändrat och
 * borttaget). Felet som stoppade den ligger i `cause`.
 */
export class PartialSaveError extends Error {
  readonly idMap: Map<string, string>
  readonly base: LayoutElement[]

  constructor(cause: unknown, idMap: Map<string, string>, base: LayoutElement[]) {
    super(cause instanceof Error ? cause.message : 'Layouten sparades inte.', { cause })
    this.idMap = idMap
    this.base = base
  }
}

/** Editorns våningar med serverns id i stället för de lokala, även i referenserna. */
export function withServerIds(floors: Floor[], idMap: Map<string, string>): Floor[] {
  const id = (local: string) => idMap.get(local) ?? local
  const all = <T extends { id: string }>(list: T[]) => list.map((e) => ({ ...e, id: id(e.id) }))
  return floors.map((f) => ({
    ...f,
    id: id(f.id),
    grounds: all(f.grounds),
    walls: all(f.walls),
    openings: all(f.openings).map((o) => ({ ...o, wallId: id(o.wallId) })),
    tables: all(f.tables),
  }))
}

/**
 * Sparar hela layouten med våningar. Bara det du ändrat mot `base` (layouten
 * som den lästes in) skrivs, ovanpå det som sparats på annat håll under tiden
 * (diffOnto). `base` är obligatorisk: utan den hade allt på servern som saknas
 * i editorn raderats.
 */
export function saveLayout(
  locationId: string,
  floors: Floor[],
  base: LayoutElement[],
): Promise<LayoutSaveResult> {
  return saveElements(locationId, toApiLayout(floors), base)
}

/**
 * Hämtar serverns nuvarande lista, räknar ut skillnaden mot `desired` och
 * kör de anrop som behövs.
 *
 * Skapandet sker i beroendeordning: våningar först, sedan väggar, sedan
 * resten. En ny dörr/fönster bär väggens LOKALA id i `wallId`, och allt
 * nytt bär våningens lokala id i `floorId` - de måste bytas mot serverns id
 * innan elementet skapas, annars pekar det ut i tomma intet. Samma
 * ommappning gäller uppdateringar (en gammal vägg som nu får en våning).
 */
async function saveElements(
  locationId: string,
  desired: Map<string, LayoutElementCreate>,
  base: LayoutElement[],
): Promise<LayoutSaveResult> {
  const stored = await listLayoutElements(locationId)
  const diff = diffOnto(desired, base, stored)

  // Lokalt id -> serverns elementId för allt som just skapats.
  const idMap = new Map<string, string>()
  // `base` med det som hunnit skrivas, så en avbruten sparning vet vad som gick fram.
  let written = base
  const wasDeleted = (id: string) => {
    written = written.filter((e) => e.elementId !== id)
  }
  // Bara fälten vi skickade: det en kollega ändrat i samma element är inte vårt.
  const wasUpdated = (id: string, updates: LayoutElementUpdate, saved: LayoutElement) => {
    const { updatedAt, updatedBy } = saved
    written = written.map((e) => (e.elementId === id ? { ...e, ...updates, updatedAt, updatedBy } : e))
  }
  /** Skrivningen som pågår: tappas svaret kan den ändå ha gått fram. */
  let pending: { id: string; updates?: LayoutElementUpdate } | null = null
  // Ett skapande vars svar tappades bort står redan på servern: ett likadant
  // element som inte fanns i `base` tas över i stället för att skapas igen.
  const known = new Set(base.map((e) => e.elementId))
  const unclaimed = stored.filter((e) => !known.has(e.elementId))
  const create = async (localId: string, element: LayoutElementCreate) => {
    const at = unclaimed.findIndex(
      (e) => e.type === element.type && Object.keys(changedFields(element, e)).length === 0,
    )
    const saved = at >= 0 ? unclaimed.splice(at, 1)[0] : await createLayoutElement(locationId, element)
    idMap.set(localId, saved.elementId)
    written = [...written.filter((e) => e.elementId !== localId), saved]
  }
  const ofType = (match: (t: ApiElementType) => boolean) =>
    diff.created.filter(([, el]) => match(el.type))

  try {
    for (const id of diff.deleted) {
      pending = { id }
      await deleteLayoutElement(locationId, id)
      wasDeleted(id)
    }
    pending = null
    for (const [localId, element] of ofType((t) => t === 'floor')) {
      await create(localId, element)
    }
    for (const [localId, element] of ofType((t) => t === 'wall')) {
      await create(localId, withMappedRefs(element, idMap))
    }
    for (const [localId, element] of ofType((t) => t !== 'floor' && t !== 'wall')) {
      await create(localId, withMappedRefs(element, idMap))
    }
    // En vägg eller våning som skapats igen har fått ett nytt id: det som står kvar på den pekas om.
    const updated = new Map(diff.updated)
    for (const { elementId } of stored) {
      const { wallId, floorId } = desired.get(elementId) ?? {}
      if (idMap.has(elementId) || !(idMap.has(wallId ?? '') || idMap.has(floorId ?? ''))) continue
      updated.set(elementId, { ...updated.get(elementId), ...(wallId && { wallId }), ...(floorId && { floorId }) })
    }
    for (const [id, changes] of updated) {
      const updates = withMappedRefs(changes, idMap)
      pending = { id, updates }
      wasUpdated(id, updates, await updateLayoutElement(locationId, id, updates))
    }
    pending = null

    return {
      created: diff.created.length,
      updated: updated.size,
      deleted: diff.deleted.length,
      elements: await listLayoutElements(locationId),
      idMap,
    }
  } catch (err) {
    const lost = pending && err instanceof ApiError && (err.status === 0 || err.status >= 500)
      ? await listLayoutElements(locationId).catch(() => null)
      : null
    if (pending && lost) {
      const { id, updates } = pending
      const now = lost.find((e) => e.elementId === id)
      if (!now) wasDeleted(id)
      else if (updates && Object.keys(changedFields({ ...now, ...updates }, now)).length === 0) wasUpdated(id, updates, now)
    }
    throw new PartialSaveError(err, idMap, written)
  }
}

/**
 * Byter lokala vägg- och våningsreferenser mot serverns id, när väggen
 * eller våningen skapades i samma sparning.
 */
function withMappedRefs<T extends { wallId?: string; floorId?: string }>(
  element: T,
  newIds: Map<string, string>,
): T {
  let out = element
  const wallId = element.wallId && newIds.get(element.wallId)
  if (wallId) out = { ...out, wallId }
  const floorId = element.floorId && newIds.get(element.floorId)
  if (floorId) out = { ...out, floorId }
  return out
}
