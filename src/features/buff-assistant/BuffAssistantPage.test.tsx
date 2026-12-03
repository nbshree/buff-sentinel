import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { describe, expect, it } from 'vitest'

import { useBuffAssistantController } from '@/hooks/useBuffAssistantController'
import type { BuffCapturePreview, BuffListenerKind } from '@/lib/buff-sentinel-api'
import { createBuffSentinelApi, installBuffSentinelApi } from '@/test/test-utils'

import { BuffAssistantPage } from './BuffAssistantPage'

function BuffAssistantHarness() {
  const controller = useBuffAssistantController()
  return <BuffAssistantPage controller={controller} />
}

async function createListenerApi(hideInOverlay = false, kind: BuffListenerKind = 'cycle') {
  const baseApi = createBuffSentinelApi()
  const baseState = await baseApi.getBuffAssistantState()
  const api = createBuffSentinelApi({
    ...baseState,
    config: {
      ...baseState.config,
      target: {
        processName: 'game.exe',
        windowTitle: 'Game',
        className: 'GameWindow',
        referenceWidth: 1920,
        referenceHeight: 1080
      },
      searchRegion: { x: 0.5, y: 0, width: 0.4, height: 0.2 },
      listeners: [
        {
          id: 'jinzhoutian',
          name: '金周天',
          kind,
          enabled: true,
          hideInOverlay,
          template: { id: 'template', width: 32, height: 32 },
          settings: {
            cycleMs: kind === 'prompt' ? 60_000 : 20_000,
            deadlineGraceMs: kind === 'prompt' ? 0 : 1500,
            matchMode: kind === 'prompt' ? 'brightText' : 'pixel',
            threshold: kind === 'prompt' ? 0.84 : 0.95,
            confirmFrames: 3,
            missingFrames: 5,
            sound: {
              triggerEnabled: true,
              prewarnThreeEnabled: true,
              prewarnTwoEnabled: true,
              prewarnOneEnabled: true,
              triggerSource: { type: 'sine' },
              prewarnThreeSource: { type: 'sine' },
              prewarnTwoSource: { type: 'sine' },
              prewarnOneSource: { type: 'sine' },
              volume: 0.45
            },
            promptSound: {
              appearedEnabled: true,
              finishedEnabled: true,
              appearedSource: { type: 'sine' },
              finishedSource: { type: 'sine' }
            }
          }
        }
      ]
    },
    listeners: [
      {
        id: 'jinzhoutian',
        activity: 'stopped',
        expectedAtUnixMs: null,
        lastConfidence: 0,
        lastError: null
      }
    ]
  })
  api.listBuffCaptureWindows.mockResolvedValue([
    {
      id: '1',
      processName: 'game.exe',
      windowTitle: 'Game',
      className: 'GameWindow',
      width: 1920,
      height: 1080
    }
  ])
  api.captureBuffPreview.mockResolvedValue({
    windowId: '1',
    dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    width: 1920,
    height: 1080,
    target: {
      processName: 'game.exe',
      windowTitle: 'Game',
      className: 'GameWindow',
      referenceWidth: 1920,
      referenceHeight: 1080
    }
  })
  api.startBuffCaptureRestore.mockResolvedValue(await api.getBuffAssistantState())
  return api
}

async function captureConfiguredPreview(user: ReturnType<typeof userEvent.setup>) {
  const previewButton = await screen.findByRole('button', { name: '捕获预览' })
  await waitFor(() => expect(previewButton).toBeEnabled())
  await user.click(previewButton)
}

async function openGlobalSettings(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: '设置' }))
  return screen.findByRole('dialog', { name: '设置' })
}

async function openListenerEditor(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: '编辑' }))
  return screen.findByRole('dialog', { name: '编辑监听图标' })
}

describe('BuffAssistantPage', () => {
  it('requires inline confirmation before clearing all configuration', async () => {
    const user = userEvent.setup()
    const api = await createListenerApi()
    const emptyState = await createBuffSentinelApi().getBuffAssistantState()
    api.resetBuffAssistantConfig.mockResolvedValue(emptyState)
    installBuffSentinelApi(api)
    render(<BuffAssistantHarness />)

    const dialog = await openGlobalSettings(user)
    await user.click(within(dialog).getByRole('button', { name: '清空所有配置' }))

    expect(api.resetBuffAssistantConfig).not.toHaveBeenCalled()
    expect(within(dialog).getByRole('button', { name: '确认清空' })).toBeVisible()

    await user.click(within(dialog).getByRole('button', { name: '取消清空配置' }))
    expect(within(dialog).getByRole('button', { name: '清空所有配置' })).toBeVisible()
    expect(api.resetBuffAssistantConfig).not.toHaveBeenCalled()

    await user.click(within(dialog).getByRole('button', { name: '清空所有配置' }))
    await user.click(within(dialog).getByRole('button', { name: '确认清空' }))

    await waitFor(() => expect(api.resetBuffAssistantConfig).toHaveBeenCalledOnce())
    await waitFor(() => expect(dialog).not.toBeVisible())
    expect(await screen.findByText('等待捕获预览')).toBeVisible()
    expect(screen.queryByText('金周天')).not.toBeInTheDocument()
  })

  it('keeps the settings dialog open when clearing configuration fails', async () => {
    const user = userEvent.setup()
    const api = await createListenerApi()
    api.resetBuffAssistantConfig.mockRejectedValue(new Error('清理旧配置失败'))
    installBuffSentinelApi(api)
    render(<BuffAssistantHarness />)

    const dialog = await openGlobalSettings(user)
    await user.click(within(dialog).getByRole('button', { name: '清空所有配置' }))
    await user.click(within(dialog).getByRole('button', { name: '确认清空' }))

    expect(await within(dialog).findByText('清理旧配置失败')).toBeVisible()
    expect(dialog).toBeVisible()
    expect(api.resetBuffAssistantConfig).toHaveBeenCalledOnce()
  })

  it('shows a preview captured by the monitor hotkey', async () => {
    const api = createBuffSentinelApi()
    api.listBuffCaptureWindows.mockResolvedValue([
      {
        id: 'foreground',
        processName: 'game.exe',
        windowTitle: 'Game',
        className: 'GameWindow',
        width: 1920,
        height: 1080
      }
    ])
    let emitPreview: ((preview: BuffCapturePreview) => void) | null = null
    let unlistenCalled = false
    api.onBuffCapturePreview.mockImplementation((callback) => {
      emitPreview = callback
      return () => {
        unlistenCalled = true
      }
    })
    installBuffSentinelApi(api)
    const result = render(<BuffAssistantHarness />)

    await waitFor(() => expect(api.listBuffCaptureWindows).toHaveBeenCalledOnce())
    act(() => {
      emitPreview?.({
        windowId: 'foreground',
        dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
        width: 1920,
        height: 1080,
        target: {
          processName: 'game.exe',
          windowTitle: 'Game',
          className: 'GameWindow',
          referenceWidth: 1920,
          referenceHeight: 1080
        }
      })
    })

    expect(await screen.findByAltText('游戏窗口捕获预览')).toBeVisible()
    expect(screen.getByRole('combobox', { name: '目标游戏窗口' })).toHaveTextContent(
      'game.exe · Game · 1920×1080'
    )

    result.unmount()
    expect(unlistenCalled).toBe(true)
  })

  it('selects and refreshes a restored target that was missing from the initial window list', async () => {
    const api = createBuffSentinelApi()
    const targetWindow = {
      id: 'restored',
      processName: 'game.exe',
      windowTitle: 'Game',
      className: 'GameWindow',
      width: 1920,
      height: 1080
    }
    api.listBuffCaptureWindows.mockResolvedValueOnce([]).mockResolvedValueOnce([targetWindow])
    let emitPreview: ((preview: BuffCapturePreview) => void) | null = null
    api.onBuffCapturePreview.mockImplementation((callback) => {
      emitPreview = callback
      return () => undefined
    })
    installBuffSentinelApi(api)
    render(<BuffAssistantHarness />)

    await waitFor(() => expect(api.listBuffCaptureWindows).toHaveBeenCalledOnce())
    act(() => {
      emitPreview?.({
        windowId: targetWindow.id,
        dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
        width: targetWindow.width,
        height: targetWindow.height,
        target: {
          processName: targetWindow.processName,
          windowTitle: targetWindow.windowTitle,
          className: targetWindow.className,
          referenceWidth: targetWindow.width,
          referenceHeight: targetWindow.height
        }
      })
    })

    await waitFor(() => expect(api.listBuffCaptureWindows).toHaveBeenCalledTimes(2))
    expect(await screen.findByAltText('游戏窗口捕获预览')).toBeVisible()
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: '目标游戏窗口' })).toHaveTextContent(
        'game.exe · Game · 1920×1080'
      )
    )
  })

  it('starts background capture restoration once when a target is saved', async () => {
    const api = await createListenerApi()
    const waitingState = await api.getBuffAssistantState()
    api.startBuffCaptureRestore.mockResolvedValue({
      ...waitingState,
      captureRestoreStatus: 'waitingForWindow'
    })
    installBuffSentinelApi(api)
    render(
      <StrictMode>
        <BuffAssistantHarness />
      </StrictMode>
    )

    expect(await screen.findByText('等待游戏窗口恢复')).toBeVisible()
    await waitFor(() => expect(api.startBuffCaptureRestore).toHaveBeenCalledOnce())
    expect(api.captureBuffPreview).not.toHaveBeenCalled()

    const cancelState = { ...waitingState, captureRestoreStatus: 'idle' as const }
    api.cancelBuffCaptureRestore.mockResolvedValue(cancelState)
    await userEvent.setup().click(screen.getByRole('button', { name: '取消等待' }))
    await waitFor(() => expect(api.cancelBuffCaptureRestore).toHaveBeenCalledOnce())
    expect(await screen.findByText('等待捕获预览')).toBeVisible()
  })

  it('does not start capture restoration without a saved target', async () => {
    const api = createBuffSentinelApi()
    installBuffSentinelApi(api)
    render(<BuffAssistantHarness />)

    await waitFor(() => expect(api.listBuffCaptureWindows).toHaveBeenCalledOnce())
    expect(await screen.findByText('等待捕获预览')).toBeVisible()
    expect(api.startBuffCaptureRestore).not.toHaveBeenCalled()
  })

  it('refreshes the target window list whenever the select opens', async () => {
    const user = userEvent.setup()
    const api = createBuffSentinelApi()
    api.listBuffCaptureWindows.mockResolvedValueOnce([]).mockResolvedValueOnce([
      {
        id: 'game',
        processName: 'game.exe',
        windowTitle: 'Game',
        className: 'GameWindow',
        width: 1920,
        height: 1080
      }
    ])
    installBuffSentinelApi(api)
    render(<BuffAssistantHarness />)

    await waitFor(() => expect(api.listBuffCaptureWindows).toHaveBeenCalledOnce())
    expect(screen.queryByRole('button', { name: '刷新窗口' })).not.toBeInTheDocument()
    const targetSelect = screen.getByRole('combobox', { name: '目标游戏窗口' })
    expect(targetSelect).toBeEnabled()

    await user.click(targetSelect)

    await waitFor(() => expect(api.listBuffCaptureWindows).toHaveBeenCalledTimes(2))
    expect(await screen.findByRole('option', { name: 'game.exe · Game · 1920×1080' })).toBeVisible()
  })

  it('clears the selected target and preview without removing listener configuration', async () => {
    const user = userEvent.setup()
    const api = await createListenerApi()
    const configuredState = await api.getBuffAssistantState()
    api.clearBuffCaptureTarget.mockResolvedValue({
      ...configuredState,
      config: {
        ...configuredState.config,
        target: null
      }
    })
    installBuffSentinelApi(api)
    render(<BuffAssistantHarness />)

    await captureConfiguredPreview(user)
    expect(await screen.findByAltText('游戏窗口捕获预览')).toBeVisible()

    const clearButton = screen.getByRole('button', { name: '清空目标窗口' })
    expect(clearButton).toBeEnabled()
    await user.click(clearButton)

    await waitFor(() => expect(api.clearBuffCaptureTarget).toHaveBeenCalledOnce())
    expect(await screen.findByText('等待捕获预览')).toBeVisible()
    expect(screen.getByRole('combobox', { name: '目标游戏窗口' })).toHaveTextContent(
      '请选择游戏窗口'
    )
    expect(screen.getByText('金周天')).toBeVisible()

    await user.click(screen.getByRole('combobox', { name: '目标游戏窗口' }))
    expect(await screen.findByRole('option', { name: 'game.exe · Game · 1920×1080' })).toBeVisible()
  })

  it('keeps the target selection when clearing the target window fails', async () => {
    const user = userEvent.setup()
    const api = await createListenerApi()
    api.clearBuffCaptureTarget.mockRejectedValue(new Error('清空目标窗口失败'))
    installBuffSentinelApi(api)
    render(<BuffAssistantHarness />)

    const clearButton = screen.getByRole('button', { name: '清空目标窗口' })
    await waitFor(() => expect(clearButton).toBeEnabled())
    await user.click(clearButton)

    expect(await screen.findByText('清空目标窗口失败')).toBeVisible()
    expect(screen.getByRole('combobox', { name: '目标游戏窗口' })).toHaveTextContent(
      'game.exe · Game · 1920×1080'
    )
  })

  it('disables target clearing while monitoring', async () => {
    const api = await createListenerApi()
    const configuredState = await api.getBuffAssistantState()
    installBuffSentinelApi(
      createBuffSentinelApi({
        ...configuredState,
        isMonitoring: true
      })
    )
    render(<BuffAssistantHarness />)

    await waitFor(() => expect(screen.getByRole('button', { name: '清空目标窗口' })).toBeDisabled())
  })

  it('keeps manual preview bound to the selected window', async () => {
    const user = userEvent.setup()
    const api = await createListenerApi()
    installBuffSentinelApi(api)
    render(<BuffAssistantHarness />)

    const previewButton = screen.getByRole('button', { name: '捕获预览' })
    await waitFor(() => expect(previewButton).toBeEnabled())
    await user.click(previewButton)

    expect(api.captureBuffPreview).toHaveBeenCalledWith('1')
  })

  it('keeps global capture settings in the top-level dialog', async () => {
    const user = userEvent.setup()
    const api = await createListenerApi()
    installBuffSentinelApi(api)
    render(<BuffAssistantHarness />)

    const dialog = await openGlobalSettings(user)
    expect(within(dialog).getByRole('checkbox', { name: '排除录屏捕获' })).toBeVisible()
    expect(within(dialog).queryByRole('spinbutton', { name: /触发宽限期/ })).toBeNull()

    await user.click(within(dialog).getByRole('checkbox', { name: '排除录屏捕获' }))
    await user.click(within(dialog).getByRole('button', { name: '保存设置' }))
    await waitFor(() =>
      expect(api.updateBuffAssistantSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          overlay: expect.objectContaining({ excludeFromCapture: true })
        })
      )
    )
  })

  it('lists, tests and saves a global audio output device', async () => {
    const user = userEvent.setup()
    const api = await createListenerApi()
    installBuffSentinelApi(api)
    render(<BuffAssistantHarness />)

    const dialog = await openGlobalSettings(user)
    await waitFor(() => expect(api.listBuffAudioOutputDevices).toHaveBeenCalledOnce())
    const output = within(dialog).getByRole('combobox', { name: '播报输出设备' })
    await user.click(output)
    await user.click(await screen.findByRole('option', { name: '耳机' }))
    await user.click(within(dialog).getByRole('button', { name: '测试声音' }))

    expect(api.testBuffAudioOutput).toHaveBeenCalledWith('wasapi:headphones')

    await user.click(within(dialog).getByRole('button', { name: '保存设置' }))
    await waitFor(() =>
      expect(api.updateBuffAssistantSettings).toHaveBeenCalledWith(
        expect.objectContaining({ audioOutputDeviceId: 'wasapi:headphones' })
      )
    )
  })

  it('refreshes audio outputs and reports enumeration failures', async () => {
    const user = userEvent.setup()
    const api = await createListenerApi()
    api.listBuffAudioOutputDevices.mockRejectedValue(new Error('无法读取声音输出设备'))
    installBuffSentinelApi(api)
    render(<BuffAssistantHarness />)

    const dialog = await openGlobalSettings(user)
    expect(await within(dialog).findByText('无法读取声音输出设备')).toBeVisible()
    await user.click(within(dialog).getByRole('button', { name: '刷新播报输出设备' }))
    await waitFor(() => expect(api.listBuffAudioOutputDevices).toHaveBeenCalledTimes(2))
  })

  it('keeps an unavailable saved audio output and shows the fallback', async () => {
    const user = userEvent.setup()
    const baseApi = await createListenerApi()
    const baseState = await baseApi.getBuffAssistantState()
    const api = createBuffSentinelApi({
      ...baseState,
      config: {
        ...baseState.config,
        settings: {
          ...baseState.config.settings,
          audioOutputDeviceId: 'wasapi:missing-headset'
        }
      }
    })
    api.listBuffAudioOutputDevices.mockResolvedValue([
      { id: 'wasapi:speakers', name: '扬声器', isDefault: true }
    ])
    installBuffSentinelApi(api)
    render(<BuffAssistantHarness />)

    const dialog = await openGlobalSettings(user)
    expect(
      await within(dialog).findByText('已选设备当前不可用，播报会临时使用系统默认设备。')
    ).toBeVisible()
    expect(within(dialog).getByRole('button', { name: '测试声音' })).toBeDisabled()
  })

  it('records and saves a global monitor hotkey', async () => {
    const user = userEvent.setup()
    const api = await createListenerApi()
    installBuffSentinelApi(api)
    render(<BuffAssistantHarness />)

    const dialog = await openGlobalSettings(user)
    const hotkey = within(dialog).getByRole('textbox', { name: '监控热键' })
    const hotkeyHelp = within(dialog).getByRole('button', { name: '查看监控热键说明' })
    expect(hotkey).toHaveValue('')
    expect(hotkeyHelp).toBeVisible()
    await user.hover(hotkeyHelp)
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      '切换开始 / 停止监控；应用最小化到托盘或游戏位于前台时也能切换监控。'
    )

    await user.click(hotkey)
    await user.keyboard('{Control>}{Shift>}k{/Shift}{/Control}')
    expect(hotkey).toHaveValue('Ctrl + Shift + K')
    await user.click(within(dialog).getByRole('button', { name: '保存设置' }))

    await waitFor(() =>
      expect(api.updateBuffAssistantSettings).toHaveBeenCalledWith(
        expect.objectContaining({ monitorHotkey: 'Ctrl+Shift+K' })
      )
    )
  })

  it('clears the monitor hotkey to disable it', async () => {
    const user = userEvent.setup()
    const api = await createListenerApi()
    installBuffSentinelApi(api)
    render(<BuffAssistantHarness />)

    const dialog = await openGlobalSettings(user)
    const hotkey = within(dialog).getByRole('textbox', { name: '监控热键' })
    await user.click(hotkey)
    await user.keyboard('{Control>}{Shift>}k{/Shift}{/Control}')
    await user.click(within(dialog).getByRole('button', { name: '清空' }))
    expect(hotkey).toHaveValue('')
    await user.click(within(dialog).getByRole('button', { name: '保存设置' }))

    await waitFor(() =>
      expect(api.updateBuffAssistantSettings).toHaveBeenCalledWith(
        expect.objectContaining({ monitorHotkey: null })
      )
    )
  })

  it('keeps settings open and shows a hotkey registration failure', async () => {
    const user = userEvent.setup()
    const api = await createListenerApi()
    api.updateBuffAssistantSettings.mockRejectedValueOnce(
      new Error('监控热键注册失败：Ctrl+Alt+F10 可能已被其他程序占用')
    )
    installBuffSentinelApi(api)
    render(<BuffAssistantHarness />)

    const dialog = await openGlobalSettings(user)
    const hotkey = within(dialog).getByRole('textbox', { name: '监控热键' })
    await user.click(hotkey)
    await user.keyboard('{Control>}{Alt>}{F10}{/Alt}{/Control}')
    await user.click(within(dialog).getByRole('button', { name: '保存设置' }))

    expect(await within(dialog).findByText(/监控热键注册失败：Ctrl\+Alt\+F10/)).toBeVisible()
    expect(dialog).toBeVisible()
  })

  it('edits recognition, timing and sound settings per listener', async () => {
    const user = userEvent.setup()
    const api = await createListenerApi()
    installBuffSentinelApi(api)
    render(<BuffAssistantHarness />)

    const dialog = await openListenerEditor(user)
    expect(within(dialog).getByRole('spinbutton', { name: /触发宽限期/ })).toHaveValue(1500)
    expect(within(dialog).getByRole('checkbox', { name: '真实触发确认音' })).toBeChecked()
    expect(within(dialog).getByRole('checkbox', { name: '隐藏浮窗显示' })).not.toBeChecked()
    await user.clear(within(dialog).getByRole('spinbutton', { name: '周期（秒）' }))
    await user.type(within(dialog).getByRole('spinbutton', { name: '周期（秒）' }), '30')
    await user.click(within(dialog).getByRole('button', { name: '保存监听图标' }))

    await waitFor(() =>
      expect(api.updateBuffListener).toHaveBeenCalledWith(
        'jinzhoutian',
        '金周天',
        true,
        false,
        expect.objectContaining({ cycleMs: 30_000 })
      )
    )
  })

  it('edits whether a listener is shown in the overlay', async () => {
    const user = userEvent.setup()
    const api = await createListenerApi(true)
    installBuffSentinelApi(api)
    render(<BuffAssistantHarness />)

    const dialog = await openListenerEditor(user)
    const hideInOverlay = within(dialog).getByRole('checkbox', { name: '隐藏浮窗显示' })
    expect(hideInOverlay).toBeChecked()
    expect(within(dialog).getByText('仍会继续监听和播放提示音，仅不显示在悬浮窗中。')).toBeVisible()

    await user.click(hideInOverlay)
    await user.click(within(dialog).getByRole('button', { name: '保存监听图标' }))

    await waitFor(() =>
      expect(api.updateBuffListener).toHaveBeenCalledWith(
        'jinzhoutian',
        '金周天',
        true,
        false,
        expect.any(Object)
      )
    )
  })

  it('offers prompt and cycle creation actions in the listener section', async () => {
    const api = await createListenerApi()
    installBuffSentinelApi(api)
    render(<BuffAssistantHarness />)

    expect(await screen.findByRole('button', { name: '添加提示图标' })).toBeVisible()
    expect(screen.getByRole('button', { name: '添加监听图标' })).toBeVisible()
  })

  it('edits a prompt listener with a fixed countdown and two sounds', async () => {
    const user = userEvent.setup()
    const api = await createListenerApi(false, 'prompt')
    installBuffSentinelApi(api)
    render(<BuffAssistantHarness />)

    expect(await screen.findByText('提示图标模板已配置')).toBeVisible()
    await user.click(screen.getByRole('button', { name: '编辑' }))
    const dialog = await screen.findByRole('dialog', { name: '编辑提示图标' })
    const duration = within(dialog).getByRole('spinbutton', { name: '倒计时（秒）' })

    expect(duration).toHaveValue(60)
    expect(duration).toHaveAttribute('step', '1')
    expect(within(dialog).getByRole('combobox', { name: '识别模式' })).toHaveTextContent('亮色文字')
    expect(within(dialog).getByRole('spinbutton', { name: '匹配阈值' })).toHaveValue(0.84)
    expect(within(dialog).queryByRole('spinbutton', { name: /触发宽限期/ })).toBeNull()
    expect(within(dialog).getByRole('checkbox', { name: '出现提示音' })).toBeChecked()
    expect(within(dialog).getByRole('checkbox', { name: '倒计时结束提示音' })).toBeChecked()
    expect(within(dialog).queryByRole('checkbox', { name: '倒计时 1 秒提示音' })).toBeNull()

    await user.clear(duration)
    await user.type(duration, '30')
    await user.click(within(dialog).getByRole('button', { name: '保存提示图标' }))

    await waitFor(() =>
      expect(api.updateBuffListener).toHaveBeenCalledWith(
        'jinzhoutian',
        '金周天',
        true,
        false,
        expect.objectContaining({
          cycleMs: 30_000,
          promptSound: expect.objectContaining({
            appearedEnabled: true,
            finishedEnabled: true
          })
        })
      )
    )
  })

  it('switches recognition modes with smart default thresholds', async () => {
    const user = userEvent.setup()
    const api = await createListenerApi()
    installBuffSentinelApi(api)
    render(<BuffAssistantHarness />)

    const dialog = await openListenerEditor(user)
    const mode = within(dialog).getByRole('combobox', { name: '识别模式' })
    const threshold = within(dialog).getByRole('spinbutton', { name: '匹配阈值' })
    expect(mode).toHaveTextContent('像素图标')
    expect(threshold).toHaveValue(0.95)
    expect(within(dialog).getByRole('button', { name: '查看识别模式说明' })).toBeVisible()

    await user.click(mode)
    await user.click(await screen.findByRole('option', { name: '亮色文字' }))
    expect(threshold).toHaveValue(0.84)

    await user.click(mode)
    await user.click(await screen.findByRole('option', { name: '像素图标' }))
    expect(threshold).toHaveValue(0.95)
  })

  it('preserves a customized threshold when switching recognition modes', async () => {
    const user = userEvent.setup()
    const api = await createListenerApi()
    installBuffSentinelApi(api)
    render(<BuffAssistantHarness />)

    const dialog = await openListenerEditor(user)
    const mode = within(dialog).getByRole('combobox', { name: '识别模式' })
    const threshold = within(dialog).getByRole('spinbutton', { name: '匹配阈值' })
    await user.clear(threshold)
    await user.type(threshold, '0.9')
    await user.click(mode)
    await user.click(await screen.findByRole('option', { name: '亮色文字' }))

    expect(threshold).toHaveValue(0.9)
  })

  it('reloads the saved icon and mask when editing a listener', async () => {
    const user = userEvent.setup()
    const api = await createListenerApi()
    installBuffSentinelApi(api)
    render(<BuffAssistantHarness />)

    const dialog = await openListenerEditor(user)

    await waitFor(() => expect(api.getBuffListenerTemplate).toHaveBeenCalledWith('jinzhoutian'))
    expect(await within(dialog).findByText('裁剪图标主体')).toBeVisible()
    expect(within(dialog).getByRole('application', { name: '金周天' })).toBeVisible()
    expect(within(dialog).getByLabelText('模板忽略区域画笔')).toBeVisible()

    await user.click(within(dialog).getByRole('button', { name: '取消' }))
    await waitFor(() => expect(dialog).not.toBeVisible())
    const reopened = await openListenerEditor(user)
    await waitFor(() => expect(api.getBuffListenerTemplate).toHaveBeenCalledTimes(2))
    expect(await within(reopened).findByText('裁剪图标主体')).toBeVisible()
    expect(within(reopened).getByRole('application', { name: '金周天' })).toBeVisible()
  })

  it('shows the listener list and starts all enabled configured items', async () => {
    const user = userEvent.setup()
    const api = await createListenerApi()
    installBuffSentinelApi(api)
    render(<BuffAssistantHarness />)

    expect(await screen.findByText('已添加 1/8 个，启用项会同时监听。')).toBeVisible()
    expect(screen.getByText('金周天')).toBeVisible()
    const start = screen.getByRole('button', { name: '开始监控' })
    await captureConfiguredPreview(user)
    await waitFor(() => expect(start).toBeEnabled())
    await user.click(start)
    expect(api.startBuffMonitor).toHaveBeenCalledOnce()
  })

  it('updates the enabled state through the listener API', async () => {
    const user = userEvent.setup()
    const api = await createListenerApi()
    installBuffSentinelApi(api)
    render(<BuffAssistantHarness />)

    await user.click(await screen.findByRole('checkbox', { name: '金周天' }))
    await waitFor(() =>
      expect(api.updateBuffListener).toHaveBeenCalledWith(
        'jinzhoutian',
        '金周天',
        false,
        false,
        expect.any(Object)
      )
    )
  })

  it('keeps configuration controls outside the global settings dialog', async () => {
    const user = userEvent.setup()
    const api = await createListenerApi()
    installBuffSentinelApi(api)
    render(<BuffAssistantHarness />)

    expect(await screen.findByRole('button', { name: '开始监控' })).toBeVisible()
    expect(screen.getByRole('button', { name: '调整悬浮位置' })).toBeVisible()
    const dialog = await openGlobalSettings(user)
    expect(within(dialog).queryByRole('button', { name: '开始监控' })).toBeNull()
    expect(within(dialog).queryByRole('button', { name: '调整悬浮位置' })).toBeNull()
  })

  it('switches the live overlay preview while adjusting its position', async () => {
    const user = userEvent.setup()
    const api = await createListenerApi()
    installBuffSentinelApi(api)
    render(<BuffAssistantHarness />)

    await user.click(await screen.findByRole('button', { name: '调整悬浮位置' }))
    expect(api.setBuffOverlayEditMode).toHaveBeenCalledWith(true)

    const previewSelect = await screen.findByRole('combobox', { name: '悬浮窗预览状态' })
    expect(previewSelect).toHaveTextContent('倒计时')
    await user.click(previewSelect)
    await user.click(await screen.findByRole('option', { name: '等待确认' }))

    await waitFor(() => expect(api.setBuffOverlayPreviewMode).toHaveBeenCalledWith('confirming'))
  })

  it('requires saving the overlay position before monitoring can start', async () => {
    const user = userEvent.setup()
    const api = await createListenerApi()
    installBuffSentinelApi(api)
    render(<BuffAssistantHarness />)

    const editButton = await screen.findByRole('button', { name: '调整悬浮位置' })
    const startButton = screen.getByRole('button', { name: '开始监控' })
    await captureConfiguredPreview(user)
    await waitFor(() => expect(startButton).toBeEnabled())

    await user.click(editButton)
    expect(startButton).toBeDisabled()
    expect(startButton).toHaveAttribute('title', '请先保存悬浮位置')

    await user.click(screen.getByRole('button', { name: '保存悬浮位置' }))
    expect(startButton).toBeEnabled()
  })

  it('offers TTS Online from the per-listener sound editor', async () => {
    const user = userEvent.setup()
    const api = await createListenerApi()
    installBuffSentinelApi(api)
    render(<BuffAssistantHarness />)

    const dialog = await openListenerEditor(user)
    await user.click(within(dialog).getByRole('button', { name: '前往 TTS Online' }))
    expect(api.openTtsOnline).toHaveBeenCalledOnce()
  })
})
