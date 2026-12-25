import { useLiveRefresh } from '../../shared/live'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Bar, Button, Card, Field, toast } from '@booqy/brand'
import { useUnsavedGuard } from '../../shared/unsaved'
import { errorText } from '../../shared/errors'
import { menuImageUrl } from '../meny/menuApi'
import {
  CHANNEL_LABEL,
  ERRORS,
  FAILED_LABEL,
  STATUS_LABEL,
  cancelPost,
  deletePost,
  draftsFromMenu,
  listPosts,
  schedulePost,
  toUtc,
  updatePost,
  type Channel,
  type Listing,
  type Post,
} from './api'
import './inlagg.css'
import { ErrorActions } from '../../shared/ErrorNote'
import { DateTimeInput } from '../../shared/DateInput'
import { SkelCard } from '../../shared/Skeleton'
import { useConfirm } from '../../shared/ConfirmDialog'
import { formatDayTime } from '../../shared/dates'
import DishPicker from './DishPicker'

/** Marknadsföring > Inlägg: utkast från menyn, förhandsvisning, publicera nu, schemalägg, avbryt. */
export default function InlaggTab() {
  const [params] = useSearchParams()
  const [listing, setListing] = useState<Listing | null>(null)
  const [openId, setOpenId] = useState<string | null>(params.get('inlagg'))
  const [error, setError] = useState<string | null>(null)
  const [picking, setPicking] = useState(false)
  const [creating, setCreating] = useState(false)
  const editor = useRef<HTMLDivElement>(null)
  const unsaved = useRef(false)
  const [confirmEl, ask] = useConfirm()

  // En ny eller vald redigerare står överst: rulla dit.
  useEffect(() => { editor.current?.scrollIntoView?.({ block: 'nearest' }) }, [openId])

  const load = useCallback(async () => {
    try {
      setListing(await listPosts())
      setError(null)
    } catch (err) {
      setError(errorText(err, 'Inläggen kunde inte visas.', ERRORS))
    }
  }, [])

  useEffect(() => { void load() }, [load])
  useLiveRefresh(async () => {
    setListing(await listPosts())
    setError(null)
  })

  // Medan något publiceras: fråga igen tills det är klart.
  useEffect(() => {
    if (!listing?.posts.some((p) => p.status === 'publishing' || (p.status === 'scheduled' && !p.scheduledAt))) return
    const timer = window.setTimeout(() => void load(), 4000)
    return () => window.clearTimeout(timer)
  }, [listing, load])

  const retry = () => {
    setError(null)
    void load()
  }
  if (error) return <Bar variant="banner" tone="danger" onDismiss={retry} dismissLabel="Stäng" action={<ErrorActions text={error} onRetry={retry} />}>{error}</Bar>
  if (!listing) return <div role="status" aria-label="Hämtar inlägg" aria-busy="true"><SkelCard rows={4} cols={3} /></div>
  const notConnected = !listing.connection.page

  const open = listing.posts.find((p) => p.postId === openId) ?? null

  // Osparad text försvinner när man byter inlägg eller stänger: fråga först.
  async function leave(then: () => void) {
    if (unsaved.current && !(await ask({ title: 'Släng ändringarna?', confirmLabel: 'Släng', cancelLabel: 'Fortsätt redigera', danger: true }))) return
    then()
  }

  async function create(locationId: string, menuItemId: string) {
    setCreating(true)
    try {
      const post = (await draftsFromMenu(locationId, [menuItemId])).posts[0]
      if (!post) {
        toast('Rätten går inte att dela. Den behöver en bild, och drycker med alkohol delas inte.', { tone: 'warning' })
        return
      }
      // Samma rätt samma dag ger det inlägg som redan finns.
      const existed = listing!.posts.some((p) => p.postId === post.postId)
      if (existed) toast('Rätten har redan ett inlägg i dag')
      setListing((l) => l && { ...l, posts: existed ? l.posts.map((p) => (p.postId === post.postId ? post : p)) : [post, ...l.posts] })
      setOpenId(post.postId)
      setPicking(false)
    } catch (err) {
      toast(errorText(err, 'Inlägget skapades inte.', ERRORS), { tone: 'danger' })
    } finally {
      setCreating(false)
    }
  }

  const newPost = (filled: boolean) => (
    <Button size="sm" variant={filled ? 'primary' : 'secondary'} onClick={() => setPicking(true)}>Nytt inlägg</Button>
  )

  return (
    <>
      {notConnected ? (
        <Bar variant="banner" tone="warning" action={<Link className="card-link" to="/marknadsforing?flik=annonser">Koppla Facebook och Instagram</Link>}>
          Inte kopplat.
        </Bar>
      ) : null}
      {open ? (
        <div ref={editor}>
          <Editor key={open.postId} post={open} listing={listing} onClose={() => void leave(() => setOpenId(null))}
            onDirty={(d) => { unsaved.current = d }}
            onChanged={(next) => setListing({ ...listing, posts: listing.posts.map((p) => (p.postId === next.postId ? next : p)) })}
            onDeleted={() => { setOpenId(null); void load() }} />
        </div>
      ) : null}
      <Card title="Inlägg" actions={newPost(!open && listing.posts.length > 0)}>
        {listing.posts.length === 0 ? (
          <div className="inlagg-empty">
            <p className="admin-empty">Inga inlägg än.</p>
            {newPost(!open)}
          </div>
        ) : (
          <ul className="inlagg-list">
            {listing.posts.map((p) => {
              const thumb = menuImageUrl(p.imageKey)
              return (
                <li key={p.postId}>
                  <button type="button" className="inlagg-row" onClick={() => p.postId !== openId && void leave(() => setOpenId(p.postId))} aria-current={p.postId === openId}>
                    {thumb ? <img className="inlagg-thumb" src={thumb} alt="" loading="lazy" /> : <span className="inlagg-thumb inlagg-noimage" aria-hidden="true" />}
                    <span className="inlagg-caption">{p.caption.split('\n')[0]}</span>
                    <span className="inlagg-meta">
                      <span className="status-badge">{STATUS_LABEL[p.status]}</span>
                      {p.scheduledAt && p.status === 'scheduled' ? <span>{formatDayTime(p.scheduledAt)}</span> : null}
                      <span>{(Object.keys(p.channels) as Channel[]).map((c) => CHANNEL_LABEL[c]).join(', ')}</span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </Card>
      {confirmEl}
      {picking ? <DishPicker busy={creating} onPick={(l, id) => void leave(() => void create(l, id))} onClose={() => setPicking(false)} /> : null}
    </>
  )
}

function Editor({ post, listing, onClose, onChanged, onDeleted, onDirty }: {
  post: Post; listing: Listing; onClose: () => void; onChanged: (p: Post) => void; onDeleted: () => void
  onDirty: (dirty: boolean) => void
}) {
  const [caption, setCaption] = useState(post.caption)
  const [channels, setChannels] = useState<Channel[]>(Object.keys(post.channels) as Channel[])
  const [when, setWhen] = useState('')
  // Bara datum eller bara tid ifyllt: ägaren håller på att schemalägga, publicera inte direkt.
  const [timing, setTiming] = useState(false)
  const [alcohol, setAlcohol] = useState(Boolean(post.alcoholConfirmed))
  const [busy, setBusy] = useState<string | null>(null)
  const [confirmEl, ask] = useConfirm()
  const editable = post.status === 'draft' || post.status === 'scheduled'
  // Ändrad text eller kanaler sparas först när inlägget publiceras eller schemaläggs: fråga innan man lämnar sidan.
  const changed = editable && (caption !== post.caption || [...channels].sort().join() !== Object.keys(post.channels).sort().join()
    || alcohol !== Boolean(post.alcoholConfirmed))
  useUnsavedGuard(changed)
  useEffect(() => {
    onDirty(changed)
    return () => onDirty(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [changed])
  const image = menuImageUrl(post.imageKey)

  async function run(name: string, fn: () => Promise<Post | void>, ok: string | undefined, failed: string) {
    setBusy(name)
    try {
      const next = await fn()
      if (next) onChanged(next)
      if (ok) toast(ok, { tone: 'success' })
    } catch (err) {
      toast(errorText(err, failed, ERRORS), { tone: 'danger' })
    } finally {
      setBusy(null)
    }
  }

  async function saved(): Promise<Post> {
    const dirty = caption !== post.caption || channels.join() !== Object.keys(post.channels).join()
      || alcohol !== Boolean(post.alcoholConfirmed)
    return dirty && editable ? updatePost(post, { caption, channels, alcoholConfirmed: alcohol }) : post
  }

  function toggle(c: Channel) {
    setChannels((list) => (list.includes(c) ? list.filter((x) => x !== c) : [...list, c]))
  }

  return (
    <Card title="Inlägg" actions={<Button size="sm" variant="ghost" onClick={onClose}>Stäng</Button>}>
      <div className="inlagg-editor">
        <div className="inlagg-form">
          <Field label="Text" hint="Priset i texten ska vara hela priset med moms." required>
            <textarea className="inlagg-text" rows={6} maxLength={2000} value={caption} disabled={!editable}
              onChange={(e) => setCaption(e.target.value)} />
          </Field>
          <fieldset className="inlagg-checks">
            <legend>Publicera på</legend>
            {(['facebook', 'instagram'] as Channel[]).map((c) => (
              <label key={c}>
                <input type="checkbox" checked={channels.includes(c)} disabled={!editable || (c === 'instagram' && !listing.connection.instagram)}
                  onChange={() => toggle(c)} />
                {CHANNEL_LABEL[c]}
              </label>
            ))}
          </fieldset>
          <label className="inlagg-confirm">
            <input type="checkbox" checked={alcohol} disabled={!editable} onChange={(e) => setAlcohol(e.target.checked)} />
            Inlägget handlar om alkohol och är återhållsamt, riktar sig inte till personer under 25 år och följer alkohollagen.
          </label>
          <Field label="Schemalägg till">
            <DateTimeInput inputClassName="bq-input" timeLabel="Schemalägg till, tid" value={when} onChange={(e) => setWhen(e.target.value)} onFilled={setTiming} />
          </Field>
          {Object.entries(post.channels).map(([c, s]) => (s?.state === 'failed' || s?.state === 'needs_check') ? (
            <p key={c} className="inlagg-warn">
              {CHANNEL_LABEL[c as Channel]}: {s.state === 'needs_check' ? 'Vi kontrollerar om inlägget redan kom ut innan vi försöker igen.'
                : FAILED_LABEL[s.lastError?.code ?? ''] ?? 'Inlägget publicerades inte. Försök igen.'}
            </p>
          ) : null)}
          <Bar variant="action" label="Inlägg">
            {post.status === 'draft' ? (
              <button type="button" className="link-action danger inlagg-delete" disabled={busy !== null}
                onClick={() => void (async () => {
                  if (!(await ask({ title: 'Ta bort utkastet?', confirmLabel: 'Ta bort', cancelLabel: 'Behåll', danger: true }))) return
                  await run('delete', async () => { await deletePost(post); onDeleted() }, undefined, 'Inlägget togs inte bort.')
                })()}>
                Ta bort
              </button>
            ) : null}
            {post.status === 'scheduled' ? (
              <Button variant="secondary" busy={busy === 'cancel'} onClick={() => void run('cancel', () => cancelPost(post), 'Avbrutet.', 'Inlägget avbröts inte.')}>Avbryt</Button>
            ) : null}
            {when || timing ? (
              <Button variant="primary" disabled={!channels.length || post.status === 'published'} busy={busy === 'schedule'}
                onClick={() => {
                  if (!when) return void toast('Fyll i både datum och tid för att schemalägga.', { tone: 'warning' })
                  void run('schedule', async () => schedulePost(await saved(), { scheduledAt: toUtc(when) }), 'Schemalagt.', 'Inlägget schemalades inte.')
                }}>
                Schemalägg
              </Button>
            ) : (
              <Button variant="primary" disabled={!channels.length || post.status === 'published'} busy={busy === 'now'} busyLabel="Publicerar…"
                onClick={() => void run('now', async () => schedulePost(await saved(), { now: true }), 'Publiceras nu.', 'Inlägget publicerades inte.')}>
                Publicera nu
              </Button>
            )}
          </Bar>
        </div>
        <div className="inlagg-previews" aria-label="Förhandsvisning">
          {channels.map((c) => (
            <Card key={c} title={CHANNEL_LABEL[c]} level={3} surface="paper">
              {image ? <img className="inlagg-image" src={image} alt="" /> : null}
              <p className="inlagg-preview-text">{caption}</p>
              {post.channels[c]?.permalink ? <a className="card-link" href={post.channels[c]!.permalink} target="_blank" rel="noreferrer">Visa inlägget</a> : null}
            </Card>
          ))}
        </div>
      </div>
      {confirmEl}
    </Card>
  )
}
