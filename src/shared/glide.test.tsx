import { render, screen, waitFor } from '@testing-library/react'
import { expect, it } from 'vitest'
import { installGlide } from './glide'
import { Segmented } from './Segmented'

it('leaves Segmented alone: two markers on one switch made the chosen label unreadable', async () => {
  installGlide()
  const options = [{ value: '2d', label: '2D' }, { value: '3d', label: '3D' }]
  render(
    <>
      <Segmented className="view-toggle" label="Vy" value="3d" onChange={() => {}} options={options} />
      <div className="view-toggle" data-testid="plain"><button className="active">A</button><button>B</button></div>
    </>,
  )
  await waitFor(() => expect(screen.getByTestId('plain')).toHaveAttribute('data-glide'))
  expect(screen.getByRole('tablist', { name: 'Vy' })).not.toHaveAttribute('data-glide')
})
