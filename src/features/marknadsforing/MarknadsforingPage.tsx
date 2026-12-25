import { useSearchParams } from 'react-router-dom'
import { AdminTopbar } from '../../shared/AdminTopbar'
import { PlanLocked } from '../../shared/PlanLocked'
import { useTenant } from '../../shared/tenant'
import { canOpen } from '../../shared/access'
import { Slot, slotVisible } from '../../shared/slots'
import { Select } from '../../shared/Select'
import { OverviewTab } from './OverviewTab'
import { TemplatesTab } from './TemplatesTab'
import { CampaignsTab } from './CampaignsTab'
import { SubscribersTab } from './SubscribersTab'
import { LinksTab } from './LinksTab'
import { OfferTab } from './OfferTab'
import './marknadsforing.css'

/**
 * Flikarna i ordning, grupperade i telefonens rullista. Utan `slot` kräver
 * fliken "marketing"; med `slot` sin egen planfunktion (CONTRACTS.md 8.2).
 */
const TABS = [
  { id: 'oversikt', label: 'Översikt', group: 'Resultat' },
  { id: 'kampanjer', label: 'Kampanjer', group: 'Utskick' },
  { id: 'mallar', label: 'Mallar', group: 'Utskick' },
  { id: 'mottagare', label: 'Mottagare', group: 'Utskick' },
  { id: 'erbjudande', label: 'Välkomsterbjudande', group: 'Webbplats' },
  { id: 'lankar', label: 'Länkar och QR', group: 'Webbplats' },
  { id: 'omdomen', label: 'Omdömen', group: 'Google och sociala medier', slot: 'marketing.tab.omdomen' },
  { id: 'inlagg', label: 'Inlägg', group: 'Google och sociala medier', slot: 'marketing.tab.inlagg' },
  { id: 'annonser', label: 'Annonser', group: 'Google och sociala medier', slot: 'marketing.tab.annonser' },
] as const

type Tab = (typeof TABS)[number]
type TabId = Tab['id']

/**
 * Marknadsföring (planfunktionen "marketing", bara ägare).
 *
 *  - Översikt: besök på webbplatsen per kanal och kampanj (utan cookies) och
 *    vad de gav: bokningar, gäster, beställningar och omsättning.
 *  - Kampanjer: välj mall och målgrupp, testa, skicka nu eller schemalägg.
 *  - Mallar: e-postmallar byggda av block, med förhandsvisning.
 *  - Välkomsterbjudande: rabattkupongen på webbplatsen (e-post mot en kod
 *    som gäller en gång), när och hur ofta den visas, och resultatet.
 *  - Mottagare: gäster som sagt ja till erbjudanden (bokning, beställning,
 *    catering eller välkomsterbjudandet).
 *  - Länkar och QR: spårbara länkar för Instagram, affischer och annat.
 *
 * Fliken står i adressen (?flik=), så en länk kan peka direkt på den.
 */
export default function MarknadsforingPage() {
  const { tenant } = useTenant()
  const [params, setParams] = useSearchParams()
  const marketing = Boolean(tenant?.entitlements?.features?.marketing)
  // De sex vanliga flikarna kräver "marketing"; de övriga sin egen funktion.
  // Booqy-support: inget välkomsterbjudande (rabatt) och inga annonser (kostnad); servern vägrar dem.
  const support = Boolean(tenant?.support)
  const tabs: Tab[] = TABS.filter((t) =>
    'slot' in t
      ? slotVisible(tenant, t.slot) && !(support && t.id === 'annonser')
      : marketing && !(support && t.id === 'erbjudande'),
  )
  const requested = params.get('flik') as TabId | null
  // Utan "marketing" är Annonser förvald.
  const fallback: TabId = (!marketing && tabs.find((t) => t.id === 'annonser')?.id) || (tabs[0]?.id ?? 'oversikt')
  const tab: TabId = tabs.some((t) => t.id === requested) ? (requested as TabId) : fallback
  const groups = [...new Set(tabs.map((t) => t.group))]
  // Samma "någon av" som menyn (AdminLayout): sidan finns när minst en ingår.
  const enabled = (['marketing', 'metaAds', 'googleBusiness', 'socialPosting'] as const).some((k) =>
    Boolean(tenant?.entitlements?.features?.[k]),
  )
  const allowed = canOpen(tenant, 'marknadsforing')

  const select = (id: TabId) => {
    const next = new URLSearchParams(params)
    if (id === fallback) next.delete('flik')
    else next.set('flik', id)
    setParams(next, { replace: true })
  }

  if (!enabled || !allowed) {
    return (
      <>
        <AdminTopbar title="Marknadsföring" />
        <main className="admin-main">
          {enabled ? (
            <section className="admin-card table-card">
              <p className="cell-muted">Du har inte behörighet till Marknadsföring. Be ägaren om behörighet.</p>
            </section>
          ) : (
            <PlanLocked />
          )}
        </main>
      </>
    )
  }

  return (
    <>
      <AdminTopbar title="Marknadsföring" />
      <main className="admin-main">
        {/* Telefonen har en rullista i stället för flikarna (marknadsforing.css). */}
        {tabs.length > 1 && (
          <Select className="mk-tab-select" aria-label="Del av marknadsföringen" value={tab}
            onChange={(e) => select(e.target.value as TabId)}>
            {groups.map((g) => (
              <optgroup key={g} label={g}>
                {tabs.filter((t) => t.group === g).map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              </optgroup>
            ))}
          </Select>
        )}
        <nav className={tabs.length > 1 ? 'mk-tabs mk-tabs--select' : 'mk-tabs'} role="tablist" aria-label="Marknadsföring">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`mk-tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls={`mk-panel-${t.id}`}
              className={tab === t.id ? 'mk-tab active' : 'mk-tab'}
              onClick={() => select(t.id)}
            >
              {t.label}
            </button>
          ))}
        </nav>
        <div role="tabpanel" id={`mk-panel-${tab}`} aria-labelledby={`mk-tab-${tab}`} className="mk-panel">
          {tab === 'oversikt' && <OverviewTab onOpen={select} />}
          {tab === 'kampanjer' && <CampaignsTab onOpen={select} support={support} />}
          {tab === 'mallar' && <TemplatesTab />}
          {tab === 'erbjudande' && !support && <OfferTab />}
          {/* Överst i Mottagare; ligger här eftersom SubscribersTab inte läser restaurangen själv. */}
          {tab === 'mottagare' && <Slot id="marketing.mottagare.segments" props={{}} />}
          {tab === 'mottagare' && <SubscribersTab support={support} staff={tenant?.role !== 'owner_user'} />}
          {tab === 'lankar' && <LinksTab primaryDomain={tenant?.primaryDomain ?? null} />}
          {tabs.map((t) => 'slot' in t && tab === t.id && <Slot key={t.id} id={t.slot} props={{}} />)}
        </div>
      </main>
    </>
  )
}

export type { TabId }
