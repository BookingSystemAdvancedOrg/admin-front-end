import { Component } from 'react'
import type { ReactNode } from 'react'
import { ErrorNote } from './ErrorNote'
import { booqyFaultText } from './errors'
import { PAGE_RELOAD_KEY } from './storageRegistry'
import { hasUnsaved } from './unsaved'
import './pageBoundary.css'

/** En sidas kod kom inte fram (nätet, eller en ny version har ersatt filen). */
const LOAD_FAILED = /dynamically imported module|importing a module script failed|unable to preload css|not a valid javascript mime type/i

/** Filens namn har byggets hash: en automatisk omladdning per bygge, aldrig en slinga. */
const BUILD = import.meta.url

function reloadOnce(reload: () => void) {
  if (navigator.onLine === false || hasUnsaved()) return
  try {
    if (sessionStorage.getItem(PAGE_RELOAD_KEY) === BUILD) return
    sessionStorage.setItem(PAGE_RELOAD_KEY, BUILD)
  } catch {
    // Utan lagring går det inte att veta om vi redan har laddat om.
    return
  }
  reload()
}

/** `screen`: utan skalets meny (kiosken), rutan mitt på skärmen. */
type Props = { resetKey: string; children: ReactNode; screen?: boolean; reload?: () => void }
type State = { error: Error | null }

/**
 * Runt varje sida: går den inte att hämta eller rita står menyn kvar och
 * sidan säger vad man gör, i stället för en tom app. Nytt försök vid sidbyte.
 */
export class PageBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  componentDidCatch(error: unknown) {
    if (LOAD_FAILED.test(String(error))) reloadOnce(this.reload)
  }

  componentDidUpdate(prev: Props, before: State) {
    if (before.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null })
  }

  reload = () => (this.props.reload ?? (() => window.location.reload()))()

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    const loading = LOAD_FAILED.test(String(error))
    return (
      <main className={this.props.screen ? 'admin-main page-error--screen' : 'admin-main'}>
        <section className="admin-card table-card tenant-notice" role="alert">
          <h2 className="card-title">{loading ? 'Sidan kunde inte hämtas' : 'Sidan kunde inte visas'}</h2>
          {loading ? (
            <p className="cell-muted">Kolla att wifi eller mobildata är på och tryck Ladda om.</p>
          ) : (
            <ErrorNote text={booqyFaultText('Något gick fel på sidan.')} onRetry={() => this.setState({ error: null })} />
          )}
          <div className="row-actions">
            <button type="button" className="btn primary square" onClick={this.reload}>
              Ladda om
            </button>
          </div>
        </section>
      </main>
    )
  }
}
