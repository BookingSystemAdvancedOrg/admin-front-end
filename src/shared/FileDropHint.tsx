import './fileDrop.css'

/** Texten i rutan medan en fil hålls över den. */
export function FileDropHint({ show, label = 'Släpp bilden här' }: { show: boolean; label?: string }) {
  return (
    <span className={`file-drop-hint${show ? ' is-shown' : ''}`} aria-hidden="true">
      <span className="file-drop-hint-label">{label}</span>
    </span>
  )
}
