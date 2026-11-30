import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { BackdropPreview } from './BackdropPreview'

const items = [
  { id: 'a', url: 'u1', thumbUrl: 't1', uploadedAt: '2026-11-20', width: 1600, height: 900 },
  { id: 'b', url: 'u2', thumbUrl: 't2', uploadedAt: '2026-11-21', width: 1600, height: 900 },
]

function setup(selectedId: string | null, index = 0) {
  const onUse = vi.fn()
  render(<BackdropPreview items={items} index={index} selectedId={selectedId} onIndex={() => {}} onClose={() => {}} onUse={onUse} onDelete={() => {}} />)
  return { onUse }
}

describe('BackdropPreview action row', () => {
  it('shows a status, not a disabled button, when the image already is the background', () => {
    setup('a')
    expect(document.querySelector('.bg-preview-status')).toHaveTextContent('Används som bakgrund')
    expect(screen.queryByRole('button', { name: /bakgrund/i })).toBeNull()
    expect(document.querySelectorAll('.bg-preview-actions button:disabled')).toHaveLength(0)
  })

  it('shows an enabled primary button for another image and calls onUse with its id', () => {
    const { onUse } = setup('b')
    const btn = screen.getByRole('button', { name: 'Använd som bakgrund' })
    expect(btn).toBeEnabled()
    expect(btn).toHaveClass('primary')
    expect(document.querySelector('.bg-preview-status')).toBeNull()
    fireEvent.click(btn)
    expect(onUse).toHaveBeenCalledWith('a', undefined)
  })

  it('shows the enabled button when no background is chosen', () => {
    setup(null)
    expect(screen.getByRole('button', { name: 'Använd som bakgrund' })).toBeEnabled()
  })
})
