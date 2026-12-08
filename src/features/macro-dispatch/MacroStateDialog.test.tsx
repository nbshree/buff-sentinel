import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { renderWithUiProviders } from '../../test/test-utils'
import { MacroStateDialog } from './MacroStateDialog'

describe('MacroStateDialog', () => {
  it('edits recognition mode and threshold for the state', async () => {
    const user = userEvent.setup()
    renderWithUiProviders(
      <MacroStateDialog
        busy={false}
        defaultThreshold={0.95}
        getTemplate={() => new Promise(() => undefined)}
        open
        preview={null}
        searchRegion={{ x: 0, y: 0, width: 1, height: 1 }}
        stateConfig={{
          id: 'state-1',
          name: '战斗状态',
          enabled: true,
          matchMode: 'pixel',
          threshold: 0.95,
          template: { id: 'state-template', width: 32, height: 32 },
          branches: []
        }}
        onCapturePreview={vi.fn(async () => {
          throw new Error('not configured')
        })}
        onOpenChange={() => undefined}
        onSave={vi.fn(async () => undefined)}
      />
    )

    const threshold = screen.getByRole('spinbutton', { name: '状态匹配阈值' })
    expect(threshold).toHaveValue(0.95)

    await user.click(screen.getByRole('combobox', { name: '状态识别模式' }))
    await user.click(await screen.findByRole('option', { name: '亮色文字' }))
    expect(threshold).toHaveValue(0.84)
  })

  it('loads the persisted template before using the current preview', async () => {
    const user = userEvent.setup()
    const getTemplate = vi.fn(async () => ({
      imageDataUrl: 'data:image/png;base64,c2F2ZWQ=',
      maskDataUrl: 'data:image/png;base64,bWFzaw==',
      crop: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 }
    }))
    const onSave = vi.fn(async () => undefined)
    renderWithUiProviders(
      <MacroStateDialog
        busy={false}
        defaultThreshold={0.95}
        getTemplate={getTemplate}
        open
        preview={{
          windowId: '1',
          dataUrl: 'data:image/png;base64,cHJldmlldw==',
          width: 1280,
          height: 720,
          target: {
            processName: 'game.exe',
            windowTitle: 'Game',
            className: 'GameWindow',
            referenceWidth: 1280,
            referenceHeight: 720
          }
        }}
        searchRegion={{ x: 0, y: 0, width: 1, height: 1 }}
        stateConfig={{
          id: 'state-1',
          name: '战斗状态',
          enabled: true,
          matchMode: 'pixel',
          threshold: 0.95,
          template: { id: 'state-template', width: 32, height: 32 },
          branches: []
        }}
        onCapturePreview={vi.fn(async () => {
          throw new Error('should not capture preview')
        })}
        onOpenChange={vi.fn()}
        onSave={onSave}
      />
    )

    await waitFor(() => expect(getTemplate).toHaveBeenCalledWith('state-1'))
    await user.click(screen.getByRole('button', { name: '保存状态' }))

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        stateId: 'state-1',
        crop: null,
        maskDataUrl: undefined
      })
    )
  })

  it('keeps a refreshed preview instead of reloading the old template', async () => {
    const user = userEvent.setup()
    const getTemplate = vi.fn(async () => ({
      imageDataUrl: 'data:image/png;base64,c2F2ZWQ=',
      maskDataUrl: 'data:image/png;base64,bWFzaw==',
      crop: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 }
    }))
    const onCapturePreview = vi.fn(async () => ({
      windowId: '1',
      dataUrl: 'data:image/png;base64,bmV3LXByZXZpZXc=',
      width: 1280,
      height: 720,
      target: {
        processName: 'game.exe',
        windowTitle: 'Game',
        className: 'GameWindow',
        referenceWidth: 1280,
        referenceHeight: 720
      }
    }))
    const preview = {
      windowId: '1',
      dataUrl: 'data:image/png;base64,b2xkLXByZXZpZXc=',
      width: 1280,
      height: 720,
      target: {
        processName: 'game.exe',
        windowTitle: 'Game',
        className: 'GameWindow',
        referenceWidth: 1280,
        referenceHeight: 720
      }
    }
    const renderDialog = (nextPreview: typeof preview) => (
      <MacroStateDialog
        busy={false}
        defaultThreshold={0.95}
        getTemplate={getTemplate}
        open
        preview={nextPreview}
        searchRegion={{ x: 0, y: 0, width: 1, height: 1 }}
        stateConfig={{
          id: 'state-1',
          name: '战斗状态',
          enabled: true,
          matchMode: 'pixel',
          threshold: 0.95,
          template: { id: 'state-template', width: 32, height: 32 },
          branches: []
        }}
        onCapturePreview={onCapturePreview}
        onOpenChange={vi.fn()}
        onSave={vi.fn(async () => undefined)}
      />
    )
    const { rerender } = renderWithUiProviders(renderDialog(preview))

    await waitFor(() => expect(getTemplate).toHaveBeenCalledTimes(1))
    await user.click(screen.getByRole('button', { name: '从当前区域刷新模板' }))
    await waitFor(() => expect(onCapturePreview).toHaveBeenCalledTimes(1))

    rerender(renderDialog(await onCapturePreview.mock.results[0].value))

    await waitFor(() => expect(getTemplate).toHaveBeenCalledTimes(1))
  })
})
