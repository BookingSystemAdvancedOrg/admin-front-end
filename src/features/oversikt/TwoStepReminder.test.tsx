import { act, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TwoStepReminder } from './TwoStepReminder'

const getTwoStep = vi.hoisted(() => vi.fn())
vi.mock('../konto/twoStepApi', () => ({ getTwoStep }))
const show = () => render(<MemoryRouter><TwoStepReminder /></MemoryRouter>)

describe('påminnelsen om tvåstegsinloggning', () => {
  beforeEach(() => void getTwoStep.mockReset())

  it('leads to Mitt konto and says it is optional', async () => {
    getTwoStep.mockResolvedValue(false)
    show()
    const link = await screen.findByRole('link', { name: /Tvåstegsinloggning/ })
    expect(link).toHaveAttribute('href', '/konto')
    expect(link).toHaveTextContent('Valfritt')
  })

  it.each(['on', 'unknown'])('is not there when it is %s', async (state) => {
    if (state === 'on') getTwoStep.mockResolvedValue(true)
    else getTwoStep.mockRejectedValue(new Error('x'))
    show()
    await act(async () => {})
    expect(screen.queryByRole('link')).toBeNull()
  })
})
