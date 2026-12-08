import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { Chips } from './Chips'

type Method = 'cash' | 'bank' | 'mobile'

function Harness({ disabledValue }: { disabledValue?: Method }) {
  const [value, setValue] = useState<Method | null>('cash')
  return (
    <Chips<Method>
      label="Payment method"
      value={value}
      onChange={setValue}
      options={[
        { value: 'cash', label: 'Cash' },
        { value: 'bank', label: 'Bank', disabled: disabledValue === 'bank' },
        { value: 'mobile', label: 'Mobile' },
      ]}
    />
  )
}

describe('Chips', () => {
  it('has radio-group semantics', () => {
    render(<Harness />)
    expect(screen.getByRole('radiogroup', { name: 'Payment method' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Cash' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'Bank' })).not.toBeChecked()
  })

  it('selects on click', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('radio', { name: 'Mobile' }))
    expect(screen.getByRole('radio', { name: 'Mobile' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'Cash' })).not.toBeChecked()
  })

  it('is one tab stop; arrow keys move and select, wrapping around', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.tab()
    expect(screen.getByRole('radio', { name: 'Cash' })).toHaveFocus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('radio', { name: 'Bank' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'Bank' })).toHaveFocus()
    await user.keyboard('{ArrowLeft}{ArrowLeft}')
    expect(screen.getByRole('radio', { name: 'Mobile' })).toBeChecked()
    await user.tab()
    expect(document.body).toHaveFocus()
  })

  it('skips disabled options', async () => {
    const user = userEvent.setup()
    render(<Harness disabledValue="bank" />)
    await user.tab()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('radio', { name: 'Mobile' })).toBeChecked()
  })
})
