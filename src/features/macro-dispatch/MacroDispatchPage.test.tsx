import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { WorkspaceTabs } from '../../components/layout/WorkspaceTabs'
import { useMacroDispatchController } from '../../hooks/useMacroDispatchController'
import type { BuffCapturePreview, MacroDispatchState } from '../../lib/buff-sentinel-api'
import {
  createBuffSentinelApi,
  installBuffSentinelApi,
  renderWithUiProviders
} from '../../test/test-utils'
import { MacroDispatchPage } from './MacroDispatchPage'

function Harness({ sharedPreview = null }: { sharedPreview?: BuffCapturePreview | null }) {
  const controller = useMacroDispatchController()
  return <MacroDispatchPage controller={controller} sharedPreview={sharedPreview} />
}

describe('MacroDispatchPage', () => {
  it('hides redundant target and coordinate summary cards', async () => {
    installBuffSentinelApi(createBuffSentinelApi())
    renderWithUiProviders(<Harness />)

    expect(await screen.findByText('已暂停')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '共享游戏窗口' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '坐标采集' })).not.toBeInTheDocument()
    expect(screen.queryByText('清空智能宏配置')).not.toBeInTheDocument()
  })

  it('reuses the shared capture preview without a separate preview button', async () => {
    installBuffSentinelApi(createBuffSentinelApi())
    renderWithUiProviders(
      <Harness
        sharedPreview={{
          windowId: '1',
          dataUrl: 'data:image/png;base64,c2hhcmVk',
          width: 1920,
          height: 1080,
          target: {
            processName: 'game.exe',
            windowTitle: 'Game',
            className: 'GameWindow',
            referenceWidth: 1920,
            referenceHeight: 1080
          }
        }}
      />
    )

    expect(await screen.findByRole('application', { name: '智能宏识别区域' })).toBeVisible()
    expect(screen.queryByRole('button', { name: '捕获预览' })).not.toBeInTheDocument()
  })

  it('records a keyboard trigger gesture and saves it', async () => {
    const api = createBuffSentinelApi()
    installBuffSentinelApi(api)
    renderWithUiProviders(<Harness />)

    await userEvent.click(await screen.findByRole('button', { name: '触发设置' }))
    await userEvent.click(screen.getByRole('button', { name: '触发手势' }))
    fireEvent.keyDown(window, { key: 'F8' })
    expect(screen.getByText('F8')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: '保存设置' }))
    await waitFor(() =>
      expect(api.saveMacroDispatchSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          triggerGesture: {
            type: 'key',
            key: 'F8',
            modifiers: []
          },
          preActionGesture: {
            type: 'mouse',
            button: 'middle',
            modifiers: []
          },
          triggerDelayMs: 500
        })
      )
    )
  })

  it('records bare letter and digit keys for trigger and pre-action', async () => {
    const api = createBuffSentinelApi()
    installBuffSentinelApi(api)
    renderWithUiProviders(<Harness />)

    await userEvent.click(await screen.findByRole('button', { name: '触发设置' }))
    await userEvent.click(screen.getByRole('button', { name: '触发手势' }))
    fireEvent.keyDown(window, { key: 'y' })
    expect(document.getElementById('macro-trigger-gesture')).toHaveTextContent('Y')

    await userEvent.click(screen.getByRole('button', { name: '前置宏动作' }))
    fireEvent.keyDown(window, { key: '4' })
    expect(document.getElementById('macro-pre-action-gesture')).toHaveTextContent('4')

    await userEvent.click(screen.getByRole('button', { name: '保存设置' }))
    await waitFor(() =>
      expect(api.saveMacroDispatchSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          triggerGesture: {
            type: 'key',
            key: 'Y',
            modifiers: []
          },
          preActionGesture: {
            type: 'key',
            key: '4',
            modifiers: []
          }
        })
      )
    )
  })

  it('uses right-click as trigger and middle-click as the pre-action by default', async () => {
    installBuffSentinelApi(createBuffSentinelApi())
    renderWithUiProviders(<Harness />)

    await userEvent.click(await screen.findByRole('button', { name: '触发设置' }))

    expect(document.getElementById('macro-trigger-gesture')).toHaveTextContent('鼠标右键')
    expect(document.getElementById('macro-pre-action-gesture')).toHaveTextContent('鼠标中键')
    expect(document.getElementById('macro-toggle-gesture')).toHaveTextContent('未设置')
    expect(screen.getByText('前置动作后等待（毫秒）')).toBeInTheDocument()
  })

  it('records and clears the optional enable-toggle hotkey', async () => {
    installBuffSentinelApi(createBuffSentinelApi())
    renderWithUiProviders(<Harness />)

    await userEvent.click(await screen.findByRole('button', { name: '触发设置' }))
    await userEvent.click(screen.getByRole('button', { name: '启停热键' }))
    fireEvent.keyDown(window, { key: 'F9' })
    expect(screen.getByText('F9')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: '清除启停热键' }))
    expect(document.getElementById('macro-toggle-gesture')).toHaveTextContent('未设置')
  })

  it('allows required-looking gestures to be cleared and saved as empty', async () => {
    const api = createBuffSentinelApi()
    installBuffSentinelApi(api)
    renderWithUiProviders(<Harness />)

    await userEvent.click(await screen.findByRole('button', { name: '触发设置' }))
    await userEvent.click(screen.getByRole('button', { name: '清除触发手势' }))
    await userEvent.click(screen.getByRole('button', { name: '清除前置宏动作' }))
    await userEvent.click(screen.getByRole('button', { name: '清除坐标采集手势' }))

    expect(document.getElementById('macro-trigger-gesture')).toHaveTextContent('未设置')
    expect(document.getElementById('macro-pre-action-gesture')).toHaveTextContent('未设置')
    expect(document.getElementById('macro-coordinate-gesture')).toHaveTextContent('未设置')

    await userEvent.click(screen.getByRole('button', { name: '保存设置' }))
    await waitFor(() =>
      expect(api.saveMacroDispatchSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          triggerGesture: null,
          preActionGesture: null,
          coordinateGesture: null
        })
      )
    )
  })

  it('allows clearing and replacing a numeric setting before validating it', async () => {
    const api = createBuffSentinelApi()
    installBuffSentinelApi(api)
    renderWithUiProviders(<Harness />)

    await userEvent.click(await screen.findByRole('button', { name: '触发设置' }))
    const threshold = screen.getByRole('spinbutton', { name: '新状态默认阈值（%）' })
    await userEvent.clear(threshold)
    expect(threshold).toHaveValue(null)
    await userEvent.type(threshold, '86')
    expect(threshold).toHaveValue(86)

    await userEvent.click(screen.getByRole('button', { name: '保存设置' }))
    await waitFor(() =>
      expect(api.saveMacroDispatchSettings).toHaveBeenCalledWith(
        expect.objectContaining({ threshold: 0.86 })
      )
    )
  })

  it('opens an existing state without entering an update loop', async () => {
    const macroState: MacroDispatchState = {
      config: {
        schemaVersion: 2,
        settings: {
          enabled: false,
          triggerGesture: { type: 'mouse', button: 'right', modifiers: [] },
          preActionGesture: { type: 'mouse', button: 'middle', modifiers: [] },
          triggerDelayMs: 500,
          threshold: 0.9,
          ambiguityMargin: 0.05,
          coordinateGesture: {
            type: 'key',
            key: 'Q',
            modifiers: ['control', 'alt']
          },
          toggleGesture: null,
          restoreCursorDefault: true
        },
        searchRegion: { x: 0, y: 0, width: 1, height: 1 },
        targetFingerprint: { processName: 'game.exe', className: 'GameWindow' },
        states: [
          {
            id: 'state-1',
            name: '战斗状态',
            enabled: true,
            matchMode: 'pixel',
            threshold: 0.9,
            template: { id: 'state-template', width: 32, height: 32 },
            branches: []
          }
        ]
      },
      activity: 'disabled',
      target: {
        processName: 'game.exe',
        windowTitle: 'Game',
        className: 'GameWindow',
        referenceWidth: 1920,
        referenceHeight: 1080
      },
      targetReady: false,
      coordinateCaptureBranchId: null,
      lastMatch: null,
      lastError: null,
      hotkeyErrors: [],
      logs: []
    }
    const api = createBuffSentinelApi(undefined, macroState)
    installBuffSentinelApi(api)
    renderWithUiProviders(<Harness />)

    await userEvent.click(await screen.findByRole('button', { name: '编辑' }))
    expect(await screen.findByRole('dialog', { name: '编辑状态' })).toBeVisible()
    expect(screen.getByText('战斗状态')).toBeVisible()
  })
})

describe('WorkspaceTabs', () => {
  it('supports accessible tab selection and keyboard navigation', async () => {
    const onChange = vi.fn()
    renderWithUiProviders(<WorkspaceTabs active="buff" macroVisible onChange={onChange} />)

    const buffTab = screen.getByRole('tab', { name: /Buff 监控/ })
    const macroTab = screen.getByRole('tab', { name: /智能宏/ })
    expect(buffTab).toHaveAttribute('aria-selected', 'true')

    fireEvent.keyDown(buffTab, { key: 'ArrowRight' })
    expect(onChange).toHaveBeenCalledWith('macro')
    expect(macroTab).toHaveAttribute('tabindex', '-1')
  })
})
