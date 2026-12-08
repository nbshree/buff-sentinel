import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { renderWithUiProviders } from '../../test/test-utils'
import type { SaveMacroDispatchBranchRequest } from '../../lib/buff-sentinel-api'
import { MacroBranchDialog } from './MacroBranchDialog'

vi.mock('./MacroStateDialog', () => ({
  cropImageDataUrl: vi.fn(async () => 'data:image/png;base64,Y3JvcHBlZA==')
}))

describe('MacroBranchDialog', () => {
  it('loads the persisted branch template before using the current preview', async () => {
    const user = userEvent.setup()
    const getTemplate = vi.fn(async () => ({
      imageDataUrl: 'data:image/png;base64,c2F2ZWQ=',
      maskDataUrl: 'data:image/png;base64,bWFzaw==',
      crop: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 }
    }))
    const onSave = vi.fn(async () => undefined)
    renderWithUiProviders(
      <MacroBranchDialog
        branch={{
          id: 'branch-1',
          name: '分支一',
          enabled: true,
          template: { id: 'branch-template', width: 32, height: 32 },
          restoreCursor: true,
          actions: []
        }}
        busy={false}
        defaultRestoreCursor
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
        stateId="state-1"
        onCapturePreview={vi.fn(async () => {
          throw new Error('should not capture preview')
        })}
        onOpenChange={vi.fn()}
        onSave={onSave}
        coordinateGestureLabel="Ctrl+Alt+Q"
        coordinateCaptureBranchId={null}
        onStartCoordinateCapture={vi.fn(async () => undefined)}
        onStopCoordinateCapture={vi.fn(async () => undefined)}
      />
    )

    await waitFor(() => expect(getTemplate).toHaveBeenCalledWith('state-1', 'branch-1'))
    await user.click(screen.getByRole('button', { name: '保存分支' }))

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        stateId: 'state-1',
        branchId: 'branch-1',
        crop: null,
        maskDataUrl: undefined
      })
    )
  })

  it('stops coordinate capture before saving and closing the branch', async () => {
    const user = userEvent.setup()
    const getTemplate = vi.fn(async () => ({
      imageDataUrl: 'data:image/png;base64,c2F2ZWQ=',
      maskDataUrl: 'data:image/png;base64,bWFzaw==',
      crop: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 }
    }))
    const onSave = vi.fn(async () => undefined)
    const onStopCoordinateCapture = vi.fn(async () => undefined)
    const onOpenChange = vi.fn()
    renderWithUiProviders(
      <MacroBranchDialog
        branch={{
          id: 'branch-1',
          name: '分支一',
          enabled: true,
          template: { id: 'branch-template', width: 32, height: 32 },
          restoreCursor: true,
          actions: []
        }}
        busy={false}
        defaultRestoreCursor
        getTemplate={getTemplate}
        open
        preview={null}
        searchRegion={{ x: 0, y: 0, width: 1, height: 1 }}
        stateId="state-1"
        onCapturePreview={vi.fn(async () => {
          throw new Error('should not capture preview')
        })}
        onOpenChange={onOpenChange}
        onSave={onSave}
        coordinateGestureLabel="Ctrl+Alt+Q"
        coordinateCaptureBranchId="branch-1"
        onStartCoordinateCapture={vi.fn(async () => undefined)}
        onStopCoordinateCapture={onStopCoordinateCapture}
      />
    )

    await waitFor(() => expect(getTemplate).toHaveBeenCalledTimes(1))
    await user.click(screen.getByRole('button', { name: '保存分支' }))

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(onStopCoordinateCapture).toHaveBeenCalledTimes(1)
    expect(onStopCoordinateCapture.mock.invocationCallOrder[0]).toBeLessThan(
      onSave.mock.invocationCallOrder[0]
    )
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('waits for coordinate capture to stop before closing the branch dialog', async () => {
    const user = userEvent.setup()
    const getTemplate = vi.fn(async () => ({
      imageDataUrl: 'data:image/png;base64,c2F2ZWQ=',
      maskDataUrl: 'data:image/png;base64,bWFzaw==',
      crop: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 }
    }))
    const onOpenChange = vi.fn()
    let resolveStop: (() => void) | undefined
    const onStopCoordinateCapture = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveStop = resolve
        })
    )
    renderWithUiProviders(
      <MacroBranchDialog
        branch={{
          id: 'branch-1',
          name: '分支一',
          enabled: true,
          template: { id: 'branch-template', width: 32, height: 32 },
          restoreCursor: true,
          actions: []
        }}
        busy={false}
        defaultRestoreCursor
        getTemplate={getTemplate}
        open
        preview={null}
        searchRegion={{ x: 0, y: 0, width: 1, height: 1 }}
        stateId="state-1"
        onCapturePreview={vi.fn(async () => {
          throw new Error('should not capture preview')
        })}
        onOpenChange={onOpenChange}
        onSave={vi.fn(async () => undefined)}
        coordinateGestureLabel="Ctrl+Alt+Q"
        coordinateCaptureBranchId="branch-1"
        onStartCoordinateCapture={vi.fn(async () => undefined)}
        onStopCoordinateCapture={onStopCoordinateCapture}
      />
    )

    await waitFor(() => expect(getTemplate).toHaveBeenCalledTimes(1))
    await user.click(screen.getByRole('button', { name: '关闭' }))

    expect(onStopCoordinateCapture).toHaveBeenCalledTimes(1)
    expect(onOpenChange).not.toHaveBeenCalled()
    await act(async () => resolveStop?.())
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  })

  it('stops a capture started from another branch before opening this branch', async () => {
    const getTemplate = vi.fn(async () => ({
      imageDataUrl: 'data:image/png;base64,c2F2ZWQ=',
      maskDataUrl: 'data:image/png;base64,bWFzaw==',
      crop: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 }
    }))
    const onStopCoordinateCapture = vi.fn(async () => undefined)
    renderWithUiProviders(
      <MacroBranchDialog
        branch={{
          id: 'branch-1',
          name: '分支一',
          enabled: true,
          template: { id: 'branch-template', width: 32, height: 32 },
          restoreCursor: true,
          actions: []
        }}
        busy={false}
        defaultRestoreCursor
        getTemplate={getTemplate}
        open
        preview={null}
        searchRegion={{ x: 0, y: 0, width: 1, height: 1 }}
        stateId="state-1"
        onCapturePreview={vi.fn(async () => {
          throw new Error('should not capture preview')
        })}
        onOpenChange={vi.fn()}
        onSave={vi.fn(async () => undefined)}
        coordinateGestureLabel="Ctrl+Alt+Q"
        coordinateCaptureBranchId="branch-2"
        onStartCoordinateCapture={vi.fn(async () => undefined)}
        onStopCoordinateCapture={onStopCoordinateCapture}
      />
    )

    await waitFor(() => expect(onStopCoordinateCapture).toHaveBeenCalledTimes(1))
  })

  it('stops capture when the parent closes the dialog', async () => {
    const getTemplate = vi.fn(async () => ({
      imageDataUrl: 'data:image/png;base64,c2F2ZWQ=',
      maskDataUrl: 'data:image/png;base64,bWFzaw==',
      crop: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 }
    }))
    const onStopCoordinateCapture = vi.fn(async () => undefined)
    const renderDialog = (open: boolean) => (
      <MacroBranchDialog
        branch={{
          id: 'branch-1',
          name: '分支一',
          enabled: true,
          template: { id: 'branch-template', width: 32, height: 32 },
          restoreCursor: true,
          actions: []
        }}
        busy={false}
        defaultRestoreCursor
        getTemplate={getTemplate}
        open={open}
        preview={null}
        searchRegion={{ x: 0, y: 0, width: 1, height: 1 }}
        stateId="state-1"
        onCapturePreview={vi.fn(async () => {
          throw new Error('should not capture preview')
        })}
        onOpenChange={vi.fn()}
        onSave={vi.fn(async () => undefined)}
        coordinateGestureLabel="Ctrl+Alt+Q"
        coordinateCaptureBranchId="branch-1"
        onStartCoordinateCapture={vi.fn(async () => undefined)}
        onStopCoordinateCapture={onStopCoordinateCapture}
      />
    )
    const { rerender } = renderWithUiProviders(renderDialog(true))

    await waitFor(() => expect(getTemplate).toHaveBeenCalledTimes(1))
    rerender(renderDialog(false))

    await waitFor(() => expect(onStopCoordinateCapture).toHaveBeenCalledTimes(1))
  })

  it('keeps a refreshed preview instead of reloading the old branch template', async () => {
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
      <MacroBranchDialog
        branch={{
          id: 'branch-1',
          name: '分支一',
          enabled: true,
          template: { id: 'branch-template', width: 32, height: 32 },
          restoreCursor: true,
          actions: []
        }}
        busy={false}
        defaultRestoreCursor
        getTemplate={getTemplate}
        open
        preview={nextPreview}
        searchRegion={{ x: 0, y: 0, width: 1, height: 1 }}
        stateId="state-1"
        onCapturePreview={onCapturePreview}
        onOpenChange={vi.fn()}
        onSave={vi.fn(async () => undefined)}
        coordinateGestureLabel="Ctrl+Alt+Q"
        coordinateCaptureBranchId={null}
        onStartCoordinateCapture={vi.fn(async () => undefined)}
        onStopCoordinateCapture={vi.fn(async () => undefined)}
      />
    )
    const { rerender } = renderWithUiProviders(renderDialog(preview))

    await waitFor(() => expect(getTemplate).toHaveBeenCalledTimes(1))
    await user.click(screen.getByRole('button', { name: '从当前区域刷新模板' }))
    await waitFor(() => expect(onCapturePreview).toHaveBeenCalledTimes(1))

    rerender(renderDialog(await onCapturePreview.mock.results[0].value))

    await waitFor(() => expect(getTemplate).toHaveBeenCalledTimes(1))
  })

  it('saves the branch and starts coordinate capture from the editor', async () => {
    const user = userEvent.setup()
    const getTemplate = vi.fn(async () => ({
      imageDataUrl: 'data:image/png;base64,c2F2ZWQ=',
      maskDataUrl: 'data:image/png;base64,bWFzaw==',
      crop: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 }
    }))
    const onSave = vi.fn(async () => undefined)
    const onStartCoordinateCapture = vi.fn(async () => undefined)
    const onOpenChange = vi.fn()
    renderWithUiProviders(
      <MacroBranchDialog
        branch={{
          id: 'branch-1',
          name: '分支一',
          enabled: true,
          template: { id: 'branch-template', width: 32, height: 32 },
          restoreCursor: true,
          actions: []
        }}
        busy={false}
        defaultRestoreCursor
        getTemplate={getTemplate}
        open
        preview={null}
        searchRegion={{ x: 0, y: 0, width: 1, height: 1 }}
        stateId="state-1"
        onCapturePreview={vi.fn(async () => {
          throw new Error('should not capture preview')
        })}
        onOpenChange={onOpenChange}
        onSave={onSave}
        coordinateGestureLabel="Ctrl+Alt+Q"
        coordinateCaptureBranchId={null}
        onStartCoordinateCapture={onStartCoordinateCapture}
        onStopCoordinateCapture={vi.fn(async () => undefined)}
      />
    )

    await waitFor(() => expect(getTemplate).toHaveBeenCalledTimes(1))
    const button = screen.getByRole('button', { name: '采集坐标' })
    await waitFor(() => expect(button).toBeEnabled())
    await user.click(button)

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(onStartCoordinateCapture).toHaveBeenCalledWith('state-1', 'branch-1')
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('uses one generated branch id when saving a new branch for coordinate capture', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async (_request: SaveMacroDispatchBranchRequest) => undefined)
    const onStartCoordinateCapture = vi.fn(async () => undefined)
    renderWithUiProviders(
      <MacroBranchDialog
        branch={null}
        busy={false}
        defaultRestoreCursor
        getTemplate={vi.fn(async () => {
          throw new Error('should not load an existing template')
        })}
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
        stateId="state-1"
        onCapturePreview={vi.fn(async () => {
          throw new Error('should not recapture preview')
        })}
        onOpenChange={vi.fn()}
        onSave={onSave}
        coordinateGestureLabel="Ctrl+Alt+Q"
        coordinateCaptureBranchId={null}
        onStartCoordinateCapture={onStartCoordinateCapture}
        onStopCoordinateCapture={vi.fn(async () => undefined)}
      />
    )

    await user.type(await screen.findByRole('textbox', { name: '分支名称' }), '新建分支')
    const selector = await screen.findByRole('application', { name: '分支模板区域' })
    vi.spyOn(selector, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      width: 400,
      height: 200,
      top: 0,
      right: 400,
      bottom: 200,
      left: 0,
      toJSON: () => ({})
    })
    fireEvent.pointerDown(selector, {
      button: 0,
      clientX: 20,
      clientY: 20,
      detail: 1,
      pointerId: 1
    })
    fireEvent.pointerMove(selector, { clientX: 180, clientY: 100, pointerId: 1 })
    fireEvent.pointerUp(selector, {
      button: 0,
      clientX: 180,
      clientY: 100,
      detail: 1,
      pointerId: 1
    })

    const captureButton = screen.getByRole('button', { name: '采集坐标' })
    await waitFor(() => expect(captureButton).toBeEnabled())
    await user.click(captureButton)

    await waitFor(() => expect(onStartCoordinateCapture).toHaveBeenCalledTimes(1))
    const savedBranchId = onSave.mock.calls[0][0].branchId
    expect(savedBranchId).toMatch(/^branch-/)
    expect(onStartCoordinateCapture).toHaveBeenCalledWith('state-1', savedBranchId)
  })

  it('shows screen coordinates when a capture appends an action', async () => {
    const getTemplate = vi.fn(async () => ({
      imageDataUrl: 'data:image/png;base64,c2F2ZWQ=',
      maskDataUrl: 'data:image/png;base64,bWFzaw==',
      crop: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 }
    }))
    const renderDialog = (actions: Array<{
      id: string
      enabled: boolean
      delayAfterMs: number
      action: {
        type: 'click'
        x: number
        y: number
        button: 'left'
        clickCount: number
      }
    }>) => (
      <MacroBranchDialog
        branch={{
          id: 'branch-1',
          name: '分支一',
          enabled: true,
          template: { id: 'branch-template', width: 32, height: 32 },
          restoreCursor: true,
          actions
        }}
        busy={false}
        defaultRestoreCursor
        getTemplate={getTemplate}
        open
        preview={null}
        searchRegion={{ x: 0, y: 0, width: 1, height: 1 }}
        stateId="state-1"
        onCapturePreview={vi.fn(async () => {
          throw new Error('should not capture preview')
        })}
        onOpenChange={vi.fn()}
        onSave={vi.fn(async () => undefined)}
        coordinateGestureLabel="Ctrl+Alt+Q"
        coordinateCaptureBranchId="branch-1"
        onStartCoordinateCapture={vi.fn(async () => undefined)}
        onStopCoordinateCapture={vi.fn(async () => undefined)}
      />
    )
    const { rerender } = renderWithUiProviders(renderDialog([]))

    await waitFor(() => expect(getTemplate).toHaveBeenCalledTimes(1))
    rerender(
      renderDialog([
        {
          id: 'captured-screen-click',
          enabled: true,
          delayAfterMs: 200,
          action: {
            type: 'click',
            x: 1580,
            y: -25,
            button: 'left',
            clickCount: 1
          }
        }
      ])
    )

    expect(await screen.findByText('屏幕 X')).toBeInTheDocument()
    expect(screen.getByText('屏幕 Y')).toBeInTheDocument()
    expect(screen.getByDisplayValue('1580')).toBeInTheDocument()
    expect(screen.getByDisplayValue('-25')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '停止采集坐标' })).toBeInTheDocument()
  })
})
