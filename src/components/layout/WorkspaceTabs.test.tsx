import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { WorkspaceTabs } from './WorkspaceTabs'

describe('WorkspaceTabs', () => {
  it('hides the macro workspace while feature access is locked', () => {
    render(<WorkspaceTabs active="buff" macroVisible={false} onChange={vi.fn()} />)

    expect(screen.getByRole('tab', { name: /Buff 监控/ })).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: /智能宏/ })).not.toBeInTheDocument()
  })

  it('shows the macro workspace after feature access is unlocked', () => {
    render(<WorkspaceTabs active="buff" macroVisible onChange={vi.fn()} />)

    expect(screen.getByRole('tab', { name: /Buff 监控/ })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /智能宏/ })).toBeInTheDocument()
  })

  it('limits keyboard navigation to the visible workspaces', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<WorkspaceTabs active="buff" macroVisible={false} onChange={onChange} />)

    const buffTab = screen.getByRole('tab', { name: /Buff 监控/ })
    buffTab.focus()
    await user.keyboard('{ArrowLeft}')

    expect(onChange).toHaveBeenCalledWith('buff')
    expect(buffTab).toHaveFocus()
  })
})
