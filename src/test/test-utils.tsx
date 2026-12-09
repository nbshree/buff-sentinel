import { render, type RenderOptions } from '@testing-library/react'
import type { ReactElement } from 'react'
import { vi } from 'vitest'

import type {
  BuffAssistantState,
  BuffSentinelAPI,
  MacroDispatchState
} from '@/lib/buff-sentinel-api'

export function createBuffSentinelApi(
  buffStateOverride?: BuffAssistantState,
  macroStateOverride?: MacroDispatchState
) {
  const buffState: BuffAssistantState = buffStateOverride ?? {
    config: {
      schemaVersion: 12,
      target: null,
      searchRegion: null,
      listeners: [],
      settings: {
        overlay: {
          x: 40,
          y: 100,
          showWaitingDot: false,
          excludeFromCapture: false,
          width: 330,
          height: 92,
          colorScheme: 'blackWhite',
          customBackgroundColor: '#080808',
          customBackgroundOpacity: 95,
          customTextColor: '#FFFFFF'
        },
        capture: {
          showSystemBorder: true
        },
        monitorHotkey: null,
        audioOutputDeviceId: null
      }
    },
    activity: 'stopped',
    captureRestoreStatus: 'idle',
    isMonitoring: false,
    listeners: [],
    lastError: null,
    captureBorderSupported: true,
    captureBorderNotice: null,
    hotkeyRegistrationError: null
  }
  const macroState: MacroDispatchState = macroStateOverride ?? {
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
      searchRegion: null,
      targetFingerprint: null,
      states: []
    },
    activity: 'disabled',
    target: null,
    targetReady: false,
    coordinateCaptureBranchId: null,
    lastMatch: null,
    lastError: null,
    hotkeyErrors: [],
    logs: []
  }

  return {
    getAppVersion: vi.fn(async () => '0.1.0'),
    getFeatureAccessStatus: vi.fn(async () => ({ macroUnlocked: false })),
    submitFeedback: vi.fn(async () => ({ macroUnlocked: false })),
    checkForUpdate: vi.fn(async () => ({ currentVersion: '0.1.0', update: null })),
    installUpdate: vi.fn(async () => undefined),
    getBuffAssistantState: vi.fn(async () => buffState),
    listBuffCaptureWindows: vi.fn<BuffSentinelAPI['listBuffCaptureWindows']>(async () => []),
    listBuffSoundTemplates: vi.fn(async () => [{ id: 'template-1', name: '模板一' }]),
    listBuffAudioOutputDevices: vi.fn(async () => [
      { id: 'wasapi:speakers', name: '扬声器', isDefault: true },
      { id: 'wasapi:headphones', name: '耳机', isDefault: false }
    ]),
    captureBuffPreview: vi.fn<BuffSentinelAPI['captureBuffPreview']>(async () => {
      throw new Error('not configured')
    }),
    clearBuffCaptureTarget: vi.fn(async () => buffState),
    startBuffCaptureRestore: vi.fn(async () => buffState),
    cancelBuffCaptureRestore: vi.fn(async () => buffState),
    updateBuffSearchRegion: vi.fn(async () => buffState),
    getBuffListenerTemplate: vi.fn(async () => ({
      imageDataUrl: 'data:image/png;base64,dGVtcGxhdGU=',
      maskDataUrl: 'data:image/png;base64,bWFzaw==',
      crop: { x: 0.2, y: 0.2, width: 0.3, height: 0.3 }
    })),
    saveBuffListener: vi.fn(async () => buffState),
    updateBuffListener: vi.fn(async () => buffState),
    deleteBuffListener: vi.fn(async () => buffState),
    updateBuffAssistantSettings: vi.fn(async () => buffState),
    resetBuffAssistantConfig: vi.fn(async () => buffState),
    requestBuffBorderlessCaptureAccess: vi.fn<
      BuffSentinelAPI['requestBuffBorderlessCaptureAccess']
    >(async () => 'allowed'),
    startBuffMonitor: vi.fn(async () => buffState),
    stopBuffMonitor: vi.fn(async () => buffState),
    startBuffTemplateTest: vi.fn(async () => buffState),
    stopBuffTemplateTest: vi.fn(async () => buffState),
    importBuffAssistantSound: vi.fn<BuffSentinelAPI['importBuffAssistantSound']>(async () => null),
    playBuffAssistantSound: vi.fn(async () => undefined),
    testBuffAudioOutput: vi.fn(async () => undefined),
    openTtsOnline: vi.fn(async () => undefined),
    setBuffOverlayEditMode: vi.fn(async () => buffState),
    setBuffOverlayPreviewMode: vi.fn(async () => undefined),
    onBuffAssistantState: vi.fn(() => () => undefined),
    onBuffMetric: vi.fn(() => () => undefined),
    onBuffExecutionLog: vi.fn(() => () => undefined),
    onBuffCapturePreview: vi.fn<BuffSentinelAPI['onBuffCapturePreview']>(() => () => undefined),
    onBuffOverlayState: vi.fn(() => () => undefined),
    getMacroDispatchState: vi.fn(async () => macroState),
    captureMacroDispatchPreview: vi.fn<BuffSentinelAPI['captureMacroDispatchPreview']>(async () => {
      throw new Error('not configured')
    }),
    saveMacroDispatchSettings: vi.fn(async () => macroState),
    updateMacroDispatchSearchRegion: vi.fn(async () => macroState),
    saveMacroDispatchState: vi.fn(async () => macroState),
    saveMacroDispatchBranch: vi.fn(async () => macroState),
    deleteMacroDispatchState: vi.fn(async () => macroState),
    deleteMacroDispatchBranch: vi.fn(async () => macroState),
    getMacroDispatchTemplate: vi.fn(async () => ({
      imageDataUrl: 'data:image/png;base64,dGVtcGxhdGU=',
      maskDataUrl: 'data:image/png;base64,bWFzaw==',
      crop: { x: 0.2, y: 0.2, width: 0.3, height: 0.3 }
    })),
    setMacroDispatchEnabled: vi.fn(async () => macroState),
    startMacroCoordinateCapture: vi.fn(async () => macroState),
    stopMacroCoordinateCapture: vi.fn(async () => macroState),
    resetMacroDispatchConfig: vi.fn(async () => macroState),
    onMacroDispatchState: vi.fn(() => () => undefined),
    onMacroDispatchMatch: vi.fn(() => () => undefined),
    window: {
      minimize: vi.fn(async () => undefined),
      toggleMaximize: vi.fn(async () => undefined),
      isMaximized: vi.fn(async () => false),
      close: vi.fn(async () => undefined),
      startDragging: vi.fn(async () => undefined),
      startResizeDragging: vi.fn(async () => undefined),
      onResized: vi.fn(() => () => undefined)
    }
  } satisfies BuffSentinelAPI
}

export function installBuffSentinelApi(api: BuffSentinelAPI): void {
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: api,
    writable: true
  })
}

export function renderWithUiProviders(ui: ReactElement, options?: RenderOptions) {
  return render(ui, options)
}
