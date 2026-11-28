import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fileTransfer } from '../test/dropFile'
import { installFileDropGuard, pickDroppedFile, useFileDrop } from './fileDrop'
import { FileDropHint } from './FileDropHint'

const png = () => new File(['x'], 'lax.png', { type: 'image/png' })
const pdf = () => new File(['x'], 'meny.pdf', { type: 'application/pdf' })

function Zone({ onFile, disabled }: { onFile: (f: File) => void; disabled?: boolean }) {
  const drop = useFileDrop({ onFile, disabled })
  return (
    <div data-testid="zone" className={drop.className('zone')} {...drop.handlers}>
      <FileDropHint show={drop.dragging} />
      <button type="button" data-testid="child">Ladda upp bild</button>
      <span data-testid="nested"><img alt="" data-testid="grandchild" /></span>
    </div>
  )
}

const zone = () => screen.getByTestId('zone')
const hint = () => zone().querySelector('.file-drop-hint')!

describe('useFileDrop', () => {
  it('shows the droppable state when a file enters and hides it when it leaves', () => {
    render(<Zone onFile={() => {}} />)
    expect(zone()).toHaveClass('zone', 'file-drop')
    expect(zone()).not.toHaveClass('is-dropping')
    fireEvent.dragEnter(zone(), { dataTransfer: fileTransfer([png()]) })
    expect(zone()).toHaveClass('is-dropping')
    expect(hint()).toHaveClass('is-shown')
    expect(hint()).toHaveTextContent('Släpp bilden här')
    expect(hint()).toHaveAttribute('aria-hidden', 'true')
    fireEvent.dragLeave(zone(), { dataTransfer: fileTransfer([png()]) })
    expect(zone()).not.toHaveClass('is-dropping')
    expect(hint()).not.toHaveClass('is-shown')
  })

  it('does not flicker while the pointer moves over nested children', () => {
    render(<Zone onFile={() => {}} />)
    const dt = fileTransfer([png()])
    fireEvent.dragEnter(zone(), { dataTransfer: dt })
    // in på ett barn (enter kommer före leave), sedan ett barnbarn
    fireEvent.dragEnter(screen.getByTestId('child'), { dataTransfer: dt })
    fireEvent.dragLeave(zone(), { dataTransfer: dt })
    expect(zone()).toHaveClass('is-dropping')
    fireEvent.dragEnter(screen.getByTestId('grandchild'), { dataTransfer: dt })
    fireEvent.dragLeave(screen.getByTestId('child'), { dataTransfer: dt })
    expect(zone()).toHaveClass('is-dropping')
    // tillbaka till rutan och sedan ut
    fireEvent.dragEnter(zone(), { dataTransfer: dt })
    fireEvent.dragLeave(screen.getByTestId('grandchild'), { dataTransfer: dt })
    expect(zone()).toHaveClass('is-dropping')
    fireEvent.dragLeave(zone(), { dataTransfer: dt })
    expect(zone()).not.toHaveClass('is-dropping')
  })

  it('drops an image: the same onFile as the picker, the state goes away and the browser does not open the file', () => {
    const onFile = vi.fn()
    render(<Zone onFile={onFile} />)
    const file = png()
    fireEvent.dragEnter(screen.getByTestId('child'), { dataTransfer: fileTransfer([file]) })
    const over = fireEvent.dragOver(zone(), { dataTransfer: fileTransfer([file]) })
    expect(over).toBe(false) // preventDefault: annars kommer inget drop
    const dropped = fireEvent.drop(screen.getByTestId('child'), { dataTransfer: fileTransfer([file]) })
    expect(dropped).toBe(false)
    expect(onFile).toHaveBeenCalledTimes(1)
    expect(onFile).toHaveBeenCalledWith(file)
    expect(zone()).not.toHaveClass('is-dropping')
  })

  it('passes a non-image on to onFile, so the spot shows its own error', () => {
    const onFile = vi.fn()
    render(<Zone onFile={onFile} />)
    const file = pdf()
    fireEvent.dragEnter(zone(), { dataTransfer: fileTransfer([file]) })
    fireEvent.drop(zone(), { dataTransfer: fileTransfer([file]) })
    expect(onFile).toHaveBeenCalledWith(file)
  })

  it('takes the first image of several files', () => {
    const onFile = vi.fn()
    render(<Zone onFile={onFile} />)
    const first = png()
    fireEvent.drop(zone(), { dataTransfer: fileTransfer([pdf(), first, png()]) })
    expect(onFile).toHaveBeenCalledTimes(1)
    expect(onFile).toHaveBeenCalledWith(first)
  })

  it('ignores drags that are not files (text, the app’s own drags)', () => {
    const onFile = vi.fn()
    render(<Zone onFile={onFile} />)
    fireEvent.dragEnter(zone(), { dataTransfer: fileTransfer([], ['text/plain']) })
    expect(zone()).not.toHaveClass('is-dropping')
    expect(fireEvent.drop(zone(), { dataTransfer: fileTransfer([], ['text/plain']) })).toBe(true)
    expect(onFile).not.toHaveBeenCalled()
  })

  it('shows nothing and takes nothing while disabled', () => {
    const onFile = vi.fn()
    render(<Zone onFile={onFile} disabled />)
    fireEvent.dragEnter(zone(), { dataTransfer: fileTransfer([png()]) })
    expect(zone()).not.toHaveClass('is-dropping')
    fireEvent.drop(zone(), { dataTransfer: fileTransfer([png()]) })
    expect(onFile).not.toHaveBeenCalled()
  })

  it('clears the state when the drag ends somewhere else', () => {
    render(<Zone onFile={() => {}} />)
    fireEvent.dragEnter(zone(), { dataTransfer: fileTransfer([png()]) })
    expect(zone()).toHaveClass('is-dropping')
    act(() => {
      window.dispatchEvent(new Event('dragend'))
    })
    expect(zone()).not.toHaveClass('is-dropping')
  })
})

describe('pickDroppedFile', () => {
  it('prefers an image, falls back to the first file, and handles nothing', () => {
    const heic = new File(['x'], 'IMG_0001.HEIC', { type: '' })
    expect(pickDroppedFile([pdf(), heic])).toBe(heic)
    const only = pdf()
    expect(pickDroppedFile([only])).toBe(only)
    expect(pickDroppedFile([])).toBeUndefined()
    expect(pickDroppedFile(null)).toBeUndefined()
  })

  it('with accepts, takes the first file the field accepts (HEIC then JPG gives the JPG)', () => {
    const heic = new File(['x'], 'IMG_1.heic', { type: 'image/heic' })
    const jpg = new File(['x'], 'IMG_2.jpg', { type: 'image/jpeg' })
    const accepts = (f: File) => f.type === 'image/jpeg'
    expect(pickDroppedFile([heic, jpg], accepts)).toBe(jpg)
    // inget godtas: första bilden, så rutan visar sitt vanliga fel
    expect(pickDroppedFile([pdf(), heic], accepts)).toBe(heic)
  })
})

describe('installFileDropGuard', () => {
  let uninstall: (() => void) | null = null
  afterEach(() => {
    uninstall?.()
    uninstall = null
  })

  function dragEvent(type: string, types: string[]) {
    const e = new Event(type, { bubbles: true, cancelable: true })
    Object.defineProperty(e, 'dataTransfer', { value: { types, files: [], dropEffect: 'copy' } })
    return e
  }

  it('keeps a file dropped outside a drop zone from opening in the browser', () => {
    uninstall = installFileDropGuard(window)
    const over = dragEvent('dragover', ['Files'])
    document.body.dispatchEvent(over)
    expect(over.defaultPrevented).toBe(true)
    expect((over as unknown as { dataTransfer: DataTransfer }).dataTransfer.dropEffect).toBe('none')
    const drop = dragEvent('drop', ['Files'])
    document.body.dispatchEvent(drop)
    expect(drop.defaultPrevented).toBe(true)
  })

  it('leaves text drags alone', () => {
    uninstall = installFileDropGuard(window)
    const drop = dragEvent('drop', ['text/plain'])
    document.body.dispatchEvent(drop)
    expect(drop.defaultPrevented).toBe(false)
  })
})
