import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { NumberPad } from './NumberPad'

function Harness({ initial = '', maxDecimals = 2, fresh = false }) {
  const [value, setValue] = useState(initial)
  return (
    <>
      <output data-testid="value">{value}</output>
      <NumberPad value={value} onChange={setValue} maxDecimals={maxDecimals} fresh={fresh} />
    </>
  )
}

describe('NumberPad', () => {
  it('enters a decimal amount with the on-screen keys', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    for (const key of ['1', '2', 'Decimal point', '5']) {
      await user.click(screen.getByRole('button', { name: key }))
    }
    expect(screen.getByTestId('value')).toHaveTextContent('12.5')
  })

  it('deletes with the labelled backspace key', async () => {
    const user = userEvent.setup()
    render(<Harness initial="125" />)
    await user.click(screen.getByRole('button', { name: 'Delete last digit' }))
    expect(screen.getByTestId('value')).toHaveTextContent('12')
  })

  it('hides the decimal key for whole numbers', () => {
    render(<Harness maxDecimals={0} />)
    expect(screen.queryByRole('button', { name: 'Decimal point' })).not.toBeInTheDocument()
    expect(screen.getAllByRole('button')).toHaveLength(11)
  })

  it('fresh mode replaces the old value on the first key only', async () => {
    const user = userEvent.setup()
    render(<Harness initial="640" fresh />)
    await user.click(screen.getByRole('button', { name: '5' }))
    await user.click(screen.getByRole('button', { name: '0' }))
    expect(screen.getByTestId('value')).toHaveTextContent('50')
  })

  it('accepts hardware keys when focused', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    screen.getByRole('button', { name: '1' }).focus()
    await user.keyboard('42{Backspace}7')
    expect(screen.getByTestId('value')).toHaveTextContent('47')
  })

  it('has touch targets of at least 44px (h-14 = 56px)', () => {
    render(<Harness />)
    expect(screen.getByRole('button', { name: '1' }).className).toContain('h-14')
  })
})
