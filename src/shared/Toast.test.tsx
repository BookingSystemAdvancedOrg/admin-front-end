import { act, render, screen, waitFor } from '@testing-library/react'
import { dismissToast, toast } from '@booqy/brand'
import { describe, expect, it } from 'vitest'
import { Toasts } from './Toast'

// jsdom saknar showModal: den öppnar en dialog som redan står i sidan.
const showModal = (d: HTMLDialogElement | null) => d?.setAttribute('open', '')

describe('Toasts', () => {
  it('mounts the notice region with Swedish labels and shows a toast', async () => {
    render(<Toasts />)
    let id = 0
    await act(async () => {
      id = toast('Presentkortet är skickat')
    })
    expect(await screen.findByText('Presentkortet är skickat')).toBeInTheDocument()
    expect(screen.getByLabelText('Aviseringar')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Stäng' })).toBeInTheDocument()
    act(() => dismissToast(id))
  })

  it('follows into the topmost open dialog and back, with the same element and without being read again', async () => {
    const view = (first: boolean, second: boolean) => (
      <>
        <Toasts />
        {first && <dialog ref={showModal} data-testid="first" />}
        {second && <dialog ref={showModal} data-testid="second" />}
      </>
    )
    const { rerender } = render(view(false, false))
    let id = 0
    await act(async () => {
      id = toast('Kunde inte spara.', { tone: 'danger' })
    })
    const note = await screen.findByText('Kunde inte spara.')
    expect(note.closest('[role="alert"]')).not.toBeNull()

    rerender(view(true, false))
    await waitFor(() => expect(screen.getByTestId('first')).toContainElement(note))
    expect(note.closest('[role="alert"]')).toBeNull()
    rerender(view(true, true))
    await waitFor(() => expect(screen.getByTestId('second')).toContainElement(note))
    rerender(view(true, false))
    await waitFor(() => expect(screen.getByTestId('first')).toContainElement(note))
    rerender(view(false, false))
    await waitFor(() => expect(note).toBeInTheDocument())
    expect(note.closest('dialog')).toBeNull()
    act(() => dismissToast(id))
    await waitFor(() => expect(note).not.toBeInTheDocument())
  })
})
