import { act, render, screen } from '@testing-library/react'
import { dismissToast, toast } from '@booqy/brand'
import { describe, expect, it } from 'vitest'
import { Toasts } from './Toast'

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
})
