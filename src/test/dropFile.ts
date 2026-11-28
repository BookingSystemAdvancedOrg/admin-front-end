import { fireEvent } from '@testing-library/react'

/** Ett DataTransfer som ett fildrag från Finder eller Bilder (jsdom har inget eget). */
export function fileTransfer(files: File[], types: string[] = ['Files']) {
  return { types, files, dropEffect: 'none', items: [] }
}

/** Drar en fil över elementet och släpper den där, som från skrivbordet. */
export function dropFile(target: Element, file: File | File[]) {
  const files = Array.isArray(file) ? file : [file]
  fireEvent.dragEnter(target, { dataTransfer: fileTransfer(files) })
  fireEvent.dragOver(target, { dataTransfer: fileTransfer(files) })
  fireEvent.drop(target, { dataTransfer: fileTransfer(files) })
}
