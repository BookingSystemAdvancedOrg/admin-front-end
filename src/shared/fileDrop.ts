import { useCallback, useEffect, useRef, useState } from 'react'
import type { DragEvent } from 'react'

/**
 * Dra och släpp bilder (ägaren 2026-11-28): varje bilduppladdning i admin tar
 * emot en fil som dras dit från Finder, Bilder eller webbläsaren. Medan en fil
 * hålls över rutan syns att den går att släppa (.is-dropping och
 * FileDropHint). En släppt fil går exakt samma väg som en vald fil: samma
 * kontroll, samma fel, samma uppladdning. Texten i rutan: FileDropHint.tsx. Klick och tangentbord fungerar som
 * förut; det här är bara ett till sätt att lämna filen.
 *
 * dragenter och dragleave räknas, så att rutan inte blinkar när pekaren går
 * över knappar och bilder inuti den. installFileDropGuard ser till att en fil
 * som släpps bredvid rutan inte öppnas i webbläsaren i stället för appen.
 */

type DragLike = { dataTransfer: DataTransfer | null }

/** Sant när det som dras är filer (inte text, länkar eller appens egna drag). */
export function isFileDrag(e: DragLike): boolean {
  const types = e.dataTransfer?.types
  if (!types) return false
  return Array.from(types).includes('Files')
}

/** Ser filen ut som en bild? HEIC från iPhone saknar ibland typ i webbläsaren. */
export function looksLikeImage(file: File): boolean {
  return file.type.startsWith('image/') || /\.(avif|heic|heif|jpe?g|png|webp)$/i.test(file.name)
}

/**
 * Filen att använda av flera släppta: den första som rutan tar emot (`accepts`,
 * t.ex. rätt bildtyp och storlek), annars den första bilden, annars den första
 * filen (då visar rutans egen kontroll sitt vanliga fel, t.ex. "ingen bild").
 */
export function pickDroppedFile(
  files: FileList | readonly File[] | null | undefined,
  accepts?: (file: File) => boolean,
): File | undefined {
  if (!files || files.length === 0) return undefined
  const list = Array.from(files)
  return (accepts ? list.find(accepts) : undefined) ?? list.find(looksLikeImage) ?? list[0]
}

export interface FileDropHandlers {
  onDragEnter: (e: DragEvent<HTMLElement>) => void
  onDragOver: (e: DragEvent<HTMLElement>) => void
  onDragLeave: (e: DragEvent<HTMLElement>) => void
  onDrop: (e: DragEvent<HTMLElement>) => void
}

export interface FileDrop {
  /** En fil hålls över rutan just nu. */
  dragging: boolean
  /** Läggs på rutan som tar emot filen. */
  handlers: FileDropHandlers
  /** Rutans klasser plus file-drop (och is-dropping medan en fil hålls över). */
  className: (base?: string) => string
}

/**
 * Gör ett element till en släppyta för en bildfil.
 *
 * `onFile` får den släppta filen och ska vara samma funktion som filväljaren
 * använder. `disabled` (t.ex. under uppladdning eller när biblioteket är
 * fullt) visar inget släppläge och tar inte emot filen. `accepts` väljer bland
 * flera släppta filer den första som rutan godtar (en HEIC före en JPG ger då JPG:n).
 */
export function useFileDrop({ onFile, disabled = false, accepts }: {
  onFile: (file: File) => void
  disabled?: boolean
  accepts?: (file: File) => boolean
}): FileDrop {
  const [dragging, setDragging] = useState(false)
  const depth = useRef(0)
  const onFileRef = useRef(onFile)
  const acceptsRef = useRef(accepts)
  useEffect(() => {
    onFileRef.current = onFile
    acceptsRef.current = accepts
  }, [onFile, accepts])

  const reset = useCallback(() => {
    depth.current = 0
    setDragging(false)
  }, [])

  // Avbrutet drag (Escape, släppt utanför fönstret eller bredvid rutan) ger
  // inte alltid en sista dragleave här: nollställ då via fönstret.
  useEffect(() => {
    if (!dragging) return
    window.addEventListener('drop', reset)
    window.addEventListener('dragend', reset)
    return () => {
      window.removeEventListener('drop', reset)
      window.removeEventListener('dragend', reset)
    }
  }, [dragging, reset])

  const handlers: FileDropHandlers = {
    onDragEnter: (e) => {
      if (!isFileDrag(e)) return
      e.preventDefault()
      if (disabled) return
      depth.current += 1
      setDragging(true)
    },
    onDragOver: (e) => {
      if (!isFileDrag(e)) return
      // utan preventDefault på dragover kommer inget drop
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = disabled ? 'none' : 'copy'
    },
    onDragLeave: (e) => {
      if (!isFileDrag(e)) return
      if (disabled) return
      depth.current = Math.max(0, depth.current - 1)
      if (depth.current === 0) setDragging(false)
    },
    onDrop: (e) => {
      if (!isFileDrag(e)) return
      e.preventDefault()
      reset()
      if (disabled) return
      const file = pickDroppedFile(e.dataTransfer?.files, acceptsRef.current)
      if (file) onFileRef.current(file)
    },
  }

  // avstängd (uppladdning pågår, biblioteket fullt): inget släppläge
  const shown = dragging && !disabled
  const className = (base = '') => [base, 'file-drop', shown ? 'is-dropping' : ''].filter(Boolean).join(' ')

  return { dragging: shown, handlers, className }
}

/**
 * En fil som släpps utanför en släppyta öppnas annars i webbläsaren och appen
 * lämnas (osparade ändringar försvinner). Fönstret tar därför emot alla
 * fildrag och gör ingenting med dem; släppytorna hanterar sina egna först.
 * Text och appens egna drag (bordskartan, menyns ordning) påverkas inte.
 */
export function installFileDropGuard(target: Window = window): () => void {
  const over = (e: Event) => {
    const d = e as globalThis.DragEvent
    if (!isFileDrag(d) || d.defaultPrevented) return
    d.preventDefault()
    if (d.dataTransfer) d.dataTransfer.dropEffect = 'none'
  }
  const drop = (e: Event) => {
    if (isFileDrag(e as globalThis.DragEvent)) e.preventDefault()
  }
  target.addEventListener('dragover', over)
  target.addEventListener('drop', drop)
  return () => {
    target.removeEventListener('dragover', over)
    target.removeEventListener('drop', drop)
  }
}
