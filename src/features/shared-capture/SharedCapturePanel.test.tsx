import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { useBuffAssistantController } from '../../hooks/useBuffAssistantController'
import {
  createBuffSentinelApi,
  installBuffSentinelApi,
  renderWithUiProviders
} from '../../test/test-utils'
import { SharedCapturePanel } from './SharedCapturePanel'

function Harness() {
  const controller = useBuffAssistantController()
  return <SharedCapturePanel controller={controller} />
}

const gameWindow = {
  id: 'game',
  processName: 'game.exe',
  windowTitle: 'Game',
  className: 'GameWindow',
  width: 1920,
  height: 1080
}

describe('SharedCapturePanel', () => {
  it('selects a window and captures the shared preview', async () => {
    const user = userEvent.setup()
    const api = createBuffSentinelApi()
    api.listBuffCaptureWindows.mockResolvedValue([gameWindow])
    api.captureBuffPreview.mockResolvedValue({
      windowId: gameWindow.id,
      dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      width: 1920,
      height: 1080,
      target: {
        processName: gameWindow.processName,
        windowTitle: gameWindow.windowTitle,
        className: gameWindow.className,
        referenceWidth: gameWindow.width,
        referenceHeight: gameWindow.height
      }
    })
    installBuffSentinelApi(api)
    renderWithUiProviders(<Harness />)

    const capture = await screen.findByRole('button', { name: '捕获共享预览' })
    await waitFor(() => expect(capture).toBeEnabled())
    await user.click(capture)

    expect(api.captureBuffPreview).toHaveBeenCalledWith('game')
    expect(await screen.findByAltText('Game共享捕获预览')).toBeVisible()
  })

  it('refreshes the window list when requested', async () => {
    const user = userEvent.setup()
    const api = createBuffSentinelApi()
    api.listBuffCaptureWindows.mockResolvedValueOnce([]).mockResolvedValueOnce([gameWindow])
    installBuffSentinelApi(api)
    renderWithUiProviders(<Harness />)

    await waitFor(() => expect(api.listBuffCaptureWindows).toHaveBeenCalledOnce())
    await user.click(screen.getByRole('button', { name: '刷新窗口列表' }))

    await waitFor(() => expect(api.listBuffCaptureWindows).toHaveBeenCalledTimes(2))
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: '目标游戏窗口' })).toHaveTextContent(
        'game.exe · Game · 1920×1080'
      )
    )
  })

  it('clears the shared target without touching module templates', async () => {
    const user = userEvent.setup()
    const api = createBuffSentinelApi()
    const state = await api.getBuffAssistantState()
    const configured = {
      ...state,
      config: {
        ...state.config,
        target: {
          processName: gameWindow.processName,
          windowTitle: gameWindow.windowTitle,
          className: gameWindow.className,
          referenceWidth: gameWindow.width,
          referenceHeight: gameWindow.height
        }
      }
    }
    const configuredApi = createBuffSentinelApi(configured)
    configuredApi.clearBuffCaptureTarget.mockResolvedValue({
      ...state,
      config: { ...state.config, target: null }
    })
    installBuffSentinelApi(configuredApi)
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderWithUiProviders(<Harness />)

    await user.click(await screen.findByRole('button', { name: '清空共享游戏窗口' }))
    await waitFor(() => expect(configuredApi.clearBuffCaptureTarget).toHaveBeenCalledOnce())
    expect(screen.queryByText(/还没有共享目标/)).not.toBeInTheDocument()
  })

  it('shows previews emitted by the monitor hotkey', async () => {
    const api = createBuffSentinelApi()
    let emitPreview: ((preview: ReturnType<typeof capturePreview>) => void) | null = null
    let unlistenCalled = false
    api.onBuffCapturePreview.mockImplementation((callback) => {
      emitPreview = callback
      return () => {
        unlistenCalled = true
      }
    })
    installBuffSentinelApi(api)
    const result = renderWithUiProviders(<Harness />)

    act(() => {
      emitPreview?.(capturePreview())
    })
    expect(await screen.findByAltText('Game共享捕获预览')).toBeVisible()

    result.unmount()
    expect(unlistenCalled).toBe(true)
  })

  it('restores a saved shared target once', async () => {
    const base = createBuffSentinelApi()
    const emptyState = await base.getBuffAssistantState()
    const api = createBuffSentinelApi({
      ...emptyState,
      config: {
        ...emptyState.config,
        target: {
          processName: gameWindow.processName,
          windowTitle: gameWindow.windowTitle,
          className: gameWindow.className,
          referenceWidth: gameWindow.width,
          referenceHeight: gameWindow.height
        }
      }
    })
    api.startBuffCaptureRestore.mockResolvedValue({
      ...emptyState,
      captureRestoreStatus: 'waitingForWindow'
    })
    installBuffSentinelApi(api)
    renderWithUiProviders(
      <StrictMode>
        <Harness />
      </StrictMode>
    )

    expect(await screen.findByText('等待游戏窗口恢复')).toBeVisible()
    await waitFor(() => expect(api.startBuffCaptureRestore).toHaveBeenCalledOnce())
  })
})

function capturePreview() {
  return {
    windowId: gameWindow.id,
    dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    width: gameWindow.width,
    height: gameWindow.height,
    target: {
      processName: gameWindow.processName,
      windowTitle: gameWindow.windowTitle,
      className: gameWindow.className,
      referenceWidth: gameWindow.width,
      referenceHeight: gameWindow.height
    }
  }
}
