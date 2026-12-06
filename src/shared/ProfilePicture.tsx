import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useSupport } from './support'
import { coverCrop, cropSquare, getMyAvatar, loadMyAvatar, removeMyAvatar, saveMyAvatar, subscribeMyAvatar } from './avatarStore'
import { Avatar } from './Avatar'
import ModalOverlay from './ModalOverlay'
import { ErrorNote } from './ErrorNote'
import { booqyFaultText } from './errors'
import { looksLikeImage, useFileDrop } from './fileDrop'
import { FileDropHint } from './FileDropHint'

const VIEW = 240

/** Den inloggades profilbild i sidomenyn: en knapp som öppnar en liten dialog. */
export function MyAvatarButton({ name, email }: { name?: string | null; email?: string | null }) {
  const mine = useSyncExternalStore(subscribeMyAvatar, getMyAvatar, getMyAvatar)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!mine.loaded) void loadMyAvatar()
  }, [mine.loaded])
  // Booqy-support kan inte byta profilbild (servern stänger uppladdningen): bara bilden.
  const support = useSupport() !== null
  if (support) return <span className="admin-avatar-btn"><Avatar url={mine.url} name={name} email={email} size="sm" /></span>
  return (
    <>
      <button type="button" className="admin-avatar-btn" aria-label="Profilbild" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Avatar url={mine.url} name={name} email={email} size="sm" />
      </button>
      {open && <ProfilePictureDialog name={name} email={email} onClose={() => setOpen(false)} />}
    </>
  )
}

function ProfilePictureDialog({ name, email, onClose }: { name?: string | null; email?: string | null; onClose: () => void }) {
  const mine = useSyncExternalStore(subscribeMyAvatar, getMyAvatar, getMyAvatar)
  const [src, setSrc] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const [removeFailed, setRemoveFailed] = useState(false)
  const remove = () => {
    setError(null)
    void removeMyAvatar().then((ok) => {
      setRemoveFailed(!ok)
      if (!ok) setError(booqyFaultText('Bilden kunde inte tas bort.'))
    })
  }

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [onClose])
  useEffect(() => () => void (src && URL.revokeObjectURL(src)), [src])

  /** En vald eller släppt fil: samma väg till beskärningen för båda. */
  function takeFile(f: File) {
    if (!looksLikeImage(f)) {
      setError('Det där är ingen bild. Välj en JPG-, PNG-, WebP- eller HEIC-bild.')
      return
    }
    setError(null)
    setSrc(URL.createObjectURL(f))
  }
  // Hela rutan tar emot en släppt bild, utom under beskärningen.
  const drop = useFileDrop({ onFile: takeFile, disabled: src !== null })

  return (
    <ModalOverlay onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      {/* Hela dialogen tar emot släppet; ramen ritas runt bilden och knapparna. */}
      <div className="modal profile-picture" {...drop.handlers} role="dialog" aria-modal="true" aria-label="Profilbild">
        <h2>Profilbild</h2>
        {src ? (
          <CropStep
            src={src}
            onCancel={() => setSrc(null)}
            onSaved={(result) => {
              setSrc(null)
              setRemoveFailed(false)
              if (result === 'unreadable') setError('Bilden gick inte att öppna. Välj en JPG- eller PNG-bild i stället.')
              else if (result === 'failed') setError(booqyFaultText('Bilden kunde inte sparas.'))
            }}
          />
        ) : (
          <div className={drop.className('profile-picture-drop')} data-testid="profile-picture-drop">
            <FileDropHint show={drop.dragging} />
            <div className="profile-picture-now">
              <Avatar url={mine.url} name={name} email={email} size="lg" />
              <p className="modal-text">Frivilligt</p>
            </div>
            <ErrorNote text={error} onRetry={removeFailed ? remove : () => input.current?.click()} />
            <div className="modal-actions">
              {mine.url && (
                <button type="button" className="btn danger-outline square" onClick={remove}>
                  Ta bort bild
                </button>
              )}
              <button type="button" className="btn outline square" onClick={onClose}>
                Stäng
              </button>
              <label className="btn primary square profile-picture-choose">
                <input
                  ref={input}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
                  className="profile-picture-input"
                  onChange={(e) => {
                    const f = e.currentTarget.files?.[0]
                    e.currentTarget.value = ''
                    if (f) takeFile(f)
                    else setError(null)
                  }}
                />
                {mine.url ? 'Byt bild' : 'Välj bild'}
              </label>
            </div>
          </div>
        )}
      </div>
    </ModalOverlay>
  )
}

function CropStep({ src, onCancel, onSaved }: { src: string; onCancel: () => void; onSaved: (result: 'saved' | 'failed' | 'unreadable') => void }) {
  const img = useRef<HTMLImageElement>(null)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  const [zoom, setZoom] = useState(1)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [busy, setBusy] = useState(false)
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null)
  const crop = size ? coverCrop(size.w, size.h, VIEW, zoom, offset.x, offset.y) : null
  const nudge = (dx: number, dy: number) => setOffset((o) => ({ x: o.x + dx, y: o.y + dy }))

  async function save() {
    if (!img.current || !crop) return
    setBusy(true)
    let ok = false
    try {
      ok = await saveMyAvatar(await cropSquare(img.current, crop, VIEW))
    } catch {
      ok = false
    }
    setBusy(false)
    onSaved(ok ? 'saved' : 'failed')
  }

  return (
    <div className="avatar-crop">
      <div
        className="avatar-crop-view"
        style={{ inlineSize: VIEW, blockSize: VIEW }}
        tabIndex={0}
        role="application"
        aria-label="Dra, eller använd piltangenterna, för att flytta bilden"
        onKeyDown={(e) => {
          const step = e.shiftKey ? 24 : 8
          if (e.key === 'ArrowLeft') nudge(-step, 0)
          else if (e.key === 'ArrowRight') nudge(step, 0)
          else if (e.key === 'ArrowUp') nudge(0, -step)
          else if (e.key === 'ArrowDown') nudge(0, step)
          else return
          e.preventDefault()
        }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y }
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (d) setOffset({ x: d.ox + e.clientX - d.x, y: d.oy + e.clientY - d.y })
        }}
        onPointerUp={() => (drag.current = null)}
      >
        <img
          ref={img}
          src={src}
          alt=""
          draggable={false}
          onLoad={(e) => setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
          onError={() => onSaved('unreadable')}
          style={crop ? { transform: `translate(${crop.x}px, ${crop.y}px) scale(${crop.scale})` } : { opacity: 0 }}
        />
      </div>
      <label className="avatar-crop-zoom">
        <span className="cell-muted">Zooma</span>
        <input type="range" min={1} max={3} step={0.01} value={zoom} onChange={(e) => setZoom(Number(e.currentTarget.value))} />
      </label>
      <div className="modal-actions">
        <button type="button" className="btn outline square" onClick={onCancel} disabled={busy}>
          Avbryt
        </button>
        <button type="button" className="btn primary square" onClick={() => void save()} disabled={!crop || busy}>
          {busy ? 'Sparar…' : 'Spara bild'}
        </button>
      </div>
    </div>
  )
}
