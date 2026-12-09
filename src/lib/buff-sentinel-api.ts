import { Channel, invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'

export type NormalizedRect = {
  x: number
  y: number
  width: number
  height: number
}

export type BuffAssistantActivity =
  | 'stopped'
  | 'waiting'
  | 'tracking'
  | 'prewarning'
  | 'confirming'
  | 'testing'
  | 'targetUnavailable'
  | 'error'

export type BuffCaptureRestoreStatus = 'idle' | 'waitingForWindow' | 'capturing'

export type BuffTarget = {
  processName: string
  windowTitle: string
  className: string
  referenceWidth: number
  referenceHeight: number
}

export type BuffTemplateSummary = {
  id: string
  width: number
  height: number
  crop?: NormalizedRect | null
}

export type BuffTemplatePreview = {
  imageDataUrl: string
  maskDataUrl: string
  sourceDataUrl?: string | null
  crop: NormalizedRect | null
}

export type BuffSoundCue =
  'triggered' | 'prewarnThree' | 'prewarnTwo' | 'prewarnOne' | 'promptAppeared' | 'promptFinished'

export type BuffSoundTemplateSummary = {
  id: string
  name: string
}

export type BuffCustomSoundAsset = {
  assetId: string
  fileName: string
}

export type BuffSoundSource =
  | { type: 'sine' }
  | { type: 'template'; templateId: string }
  | { type: 'custom'; assetId: string; fileName: string }

export type BuffSoundSettings = {
  triggerEnabled: boolean
  prewarnThreeEnabled: boolean
  prewarnTwoEnabled: boolean
  prewarnOneEnabled: boolean
  triggerSource: BuffSoundSource
  prewarnThreeSource: BuffSoundSource
  prewarnTwoSource: BuffSoundSource
  prewarnOneSource: BuffSoundSource
  volume: number
}

export type BuffPromptSoundSettings = {
  appearedEnabled: boolean
  finishedEnabled: boolean
  appearedSource: BuffSoundSource
  finishedSource: BuffSoundSource
}

export type BuffAudioOutputDevice = {
  id: string
  name: string
  isDefault: boolean
}

export type BuffOverlaySettings = {
  x: number
  y: number
  showWaitingDot: boolean
  excludeFromCapture: boolean
  width: number
  height: number
  colorScheme: 'gold' | 'blackWhite' | 'custom'
  customBackgroundColor?: string
  customBackgroundOpacity?: number
  customTextColor?: string
}

export type BuffCaptureSettings = {
  showSystemBorder: boolean
}

export type BuffMatchMode = 'pixel' | 'brightText'
export type BuffListenerKind = 'cycle' | 'prompt'

export type BuffListenerSettings = {
  cycleMs: number
  deadlineGraceMs: number
  matchMode: BuffMatchMode
  threshold: number
  confirmFrames: number
  missingFrames: number
  sound: BuffSoundSettings
  promptSound: BuffPromptSoundSettings
}

export type BuffGlobalSettings = {
  overlay: BuffOverlaySettings
  capture: BuffCaptureSettings
  monitorHotkey: string | null
  audioOutputDeviceId: string | null
}

export type BuffListenerConfig = {
  id: string
  name: string
  kind: BuffListenerKind
  enabled: boolean
  hideInOverlay: boolean
  template: BuffTemplateSummary | null
  settings: BuffListenerSettings
}

export type BuffAssistantConfig = {
  schemaVersion: number
  target: BuffTarget | null
  searchRegion: NormalizedRect | null
  listeners: BuffListenerConfig[]
  settings: BuffGlobalSettings
}

export type BuffListenerRuntimeState = {
  id: string
  activity: BuffAssistantActivity
  expectedAtUnixMs: number | null
  lastConfidence: number
  lastError: string | null
}

export type BuffAssistantState = {
  config: BuffAssistantConfig
  activity: BuffAssistantActivity
  captureRestoreStatus: BuffCaptureRestoreStatus
  isMonitoring: boolean
  listeners: BuffListenerRuntimeState[]
  lastError: string | null
  captureBorderSupported: boolean
  captureBorderNotice: string | null
  hotkeyRegistrationError: string | null
}

export type BorderlessCaptureAccessResult =
  'allowed' | 'unsupported' | 'deniedByUser' | 'deniedBySystem' | 'notDeclared'

export type CaptureWindowCandidate = {
  id: string
  processName: string
  windowTitle: string
  className: string
  width: number
  height: number
}

export type BuffCapturePreview = {
  windowId: string
  dataUrl: string
  width: number
  height: number
  target: BuffTarget
}

export type BuffOverlayMode =
  | 'hidden'
  | 'waiting'
  | 'triggered'
  | 'countdown'
  | 'confirming'
  | 'reset'
  | 'targetUnavailable'
  | 'editing'

export type BuffOverlayPreviewMode = 'waiting' | 'countdown' | 'confirming' | 'targetUnavailable'

export type BuffOverlayState = {
  mode: BuffOverlayMode
  message: string
  items: BuffOverlayItem[]
  emittedAtUnixMs: number
  editable: boolean
  colorScheme: BuffOverlaySettings['colorScheme']
  customBackgroundColor?: string
  customBackgroundOpacity?: number
  customTextColor?: string
}

export type BuffOverlayItem = {
  listenerId: string
  name: string
  mode: BuffOverlayMode
  expectedAtUnixMs: number | null
}

export type BuffMetric = {
  listenerId: string
  confidence: number
  present: boolean
}

export type BuffMetricBatch = { metrics: BuffMetric[] }

export type MacroInputModifier = 'control' | 'alt' | 'shift'

export type MacroMouseButton = 'left' | 'right' | 'middle' | 'x1' | 'x2'
export type MacroMatchMode = 'pixel' | 'brightText'

export type MacroInputGesture =
  | {
      type: 'mouse'
      button: MacroMouseButton
      modifiers: MacroInputModifier[]
    }
  | {
      type: 'key'
      key: string
      modifiers: MacroInputModifier[]
    }

export type MacroDispatchSettings = {
  enabled: boolean
  triggerGesture: MacroInputGesture | null
  preActionGesture: MacroInputGesture | null
  triggerDelayMs: number
  threshold: number
  ambiguityMargin: number
  coordinateGesture: MacroInputGesture | null
  toggleGesture: MacroInputGesture | null
  restoreCursorDefault: boolean
}

export type MacroActionKind =
  | { type: 'move'; x: number; y: number }
  | {
      type: 'click'
      x: number
      y: number
      button: MacroMouseButton
      clickCount: number
    }
  | { type: 'mouseButton'; button: MacroMouseButton }
  | { type: 'key'; key: string; modifiers: MacroInputModifier[] }
  | { type: 'wait'; durationMs: number }

export type MacroAction = {
  id: string
  enabled: boolean
  delayAfterMs: number
  action: MacroActionKind
}

export type MacroDispatchBranch = {
  id: string
  name: string
  enabled: boolean
  template: BuffTemplateSummary | null
  restoreCursor: boolean
  actions: MacroAction[]
}

export type MacroDispatchStateConfig = {
  id: string
  name: string
  enabled: boolean
  matchMode: MacroMatchMode
  threshold: number
  template: BuffTemplateSummary | null
  branches: MacroDispatchBranch[]
}

export type MacroTargetFingerprint = {
  processName: string
  className: string
}

export type MacroDispatchConfig = {
  schemaVersion: number
  settings: MacroDispatchSettings
  searchRegion: NormalizedRect | null
  targetFingerprint: MacroTargetFingerprint | null
  states: MacroDispatchStateConfig[]
}

export type MacroActivity = 'disabled' | 'ready' | 'capturing' | 'matching' | 'executing' | 'error'

export type MacroMatchOutcome =
  | 'matched'
  | 'stateMiss'
  | 'branchMiss'
  | 'ambiguousState'
  | 'ambiguousBranch'
  | 'targetUnavailable'
  | 'error'

export type MacroMatchResult = {
  outcome: MacroMatchOutcome
  stateId: string | null
  stateName: string | null
  stateConfidence: number | null
  branchId: string | null
  branchName: string | null
  branchConfidence: number | null
  matchedAtUnixMs: number
}

export type MacroDispatchState = {
  config: MacroDispatchConfig
  activity: MacroActivity
  target: BuffTarget | null
  targetReady: boolean
  coordinateCaptureBranchId: string | null
  lastMatch: MacroMatchResult | null
  lastError: string | null
  hotkeyErrors: string[]
  logs: string[]
}

export type SaveMacroDispatchStateRequest = {
  stateId: string | null
  name: string
  enabled: boolean
  matchMode: MacroMatchMode
  threshold: number
  searchRegion: NormalizedRect | null
  crop: NormalizedRect | null
  maskDataUrl?: string
}

export type SaveMacroDispatchBranchRequest = {
  stateId: string
  branchId: string | null
  name: string
  enabled: boolean
  restoreCursor: boolean
  searchRegion: NormalizedRect | null
  crop: NormalizedRect | null
  maskDataUrl?: string
  actions: MacroAction[]
}

export type WindowResizeDirection =
  'East' | 'North' | 'NorthEast' | 'NorthWest' | 'South' | 'SouthEast' | 'SouthWest' | 'West'

export type WindowSize = {
  width: number
  height: number
}

export type AppUpdateInfo = {
  version: string
  notes: string
  publishedAt: string | null
}

export type AppUpdateCheckResult = {
  currentVersion: string
  update: AppUpdateInfo | null
}

export type AppUpdateDownloadEvent = {
  event: 'started' | 'progress' | 'finished'
  downloaded: number
  total: number | null
}

export type FeatureAccessStatus = {
  macroUnlocked: boolean
}

export type WindowControlsAPI = {
  minimize: () => Promise<void>
  toggleMaximize: () => Promise<void>
  isMaximized: () => Promise<boolean>
  close: () => Promise<void>
  startDragging: () => Promise<void>
  startResizeDragging: (direction: WindowResizeDirection) => Promise<void>
  onResized: (callback: (size: WindowSize) => void) => () => void
}

export type BuffSentinelAPI = {
  getAppVersion: () => Promise<string>
  getFeatureAccessStatus: () => Promise<FeatureAccessStatus>
  submitFeedback: (content: string) => Promise<FeatureAccessStatus>
  checkForUpdate: () => Promise<AppUpdateCheckResult>
  installUpdate: (onEvent: (event: AppUpdateDownloadEvent) => void) => Promise<void>
  getBuffAssistantState: () => Promise<BuffAssistantState>
  listBuffCaptureWindows: () => Promise<CaptureWindowCandidate[]>
  listBuffSoundTemplates: () => Promise<BuffSoundTemplateSummary[]>
  listBuffAudioOutputDevices: () => Promise<BuffAudioOutputDevice[]>
  captureBuffPreview: (windowId: string) => Promise<BuffCapturePreview>
  clearBuffCaptureTarget: () => Promise<BuffAssistantState>
  startBuffCaptureRestore: () => Promise<BuffAssistantState>
  cancelBuffCaptureRestore: () => Promise<BuffAssistantState>
  updateBuffSearchRegion: (searchRegion: NormalizedRect) => Promise<BuffAssistantState>
  getBuffListenerTemplate: (listenerId: string) => Promise<BuffTemplatePreview>
  saveBuffListener: (
    listenerId: string | null,
    kind: BuffListenerKind,
    name: string,
    enabled: boolean,
    hideInOverlay: boolean,
    settings: BuffListenerSettings,
    searchRegion: NormalizedRect,
    crop: NormalizedRect,
    maskDataUrl?: string
  ) => Promise<BuffAssistantState>
  updateBuffListener: (
    listenerId: string,
    name: string,
    enabled: boolean,
    hideInOverlay: boolean,
    settings: BuffListenerSettings,
    maskDataUrl?: string,
    crop?: NormalizedRect
  ) => Promise<BuffAssistantState>
  deleteBuffListener: (listenerId: string) => Promise<BuffAssistantState>
  updateBuffAssistantSettings: (settings: BuffGlobalSettings) => Promise<BuffAssistantState>
  resetBuffAssistantConfig: () => Promise<BuffAssistantState>
  requestBuffBorderlessCaptureAccess: () => Promise<BorderlessCaptureAccessResult>
  startBuffMonitor: () => Promise<BuffAssistantState>
  stopBuffMonitor: () => Promise<BuffAssistantState>
  startBuffTemplateTest: (windowId: string, listenerId: string) => Promise<BuffAssistantState>
  stopBuffTemplateTest: () => Promise<BuffAssistantState>
  importBuffAssistantSound: (cue: BuffSoundCue) => Promise<BuffCustomSoundAsset | null>
  playBuffAssistantSound: (
    cue: BuffSoundCue,
    source: BuffSoundSource,
    volume: number
  ) => Promise<void>
  testBuffAudioOutput: (outputDeviceId: string | null) => Promise<void>
  openTtsOnline: () => Promise<void>
  setBuffOverlayEditMode: (enabled: boolean) => Promise<BuffAssistantState>
  setBuffOverlayPreviewMode: (mode: BuffOverlayPreviewMode) => Promise<void>
  onBuffAssistantState: (callback: (state: BuffAssistantState) => void) => () => void
  onBuffMetric: (callback: (metric: BuffMetricBatch) => void) => () => void
  onBuffExecutionLog: (callback: (message: string) => void) => () => void
  onBuffCapturePreview: (callback: (preview: BuffCapturePreview) => void) => () => void
  onBuffOverlayState: (callback: (state: BuffOverlayState) => void) => () => void
  getMacroDispatchState: () => Promise<MacroDispatchState>
  captureMacroDispatchPreview: () => Promise<BuffCapturePreview>
  saveMacroDispatchSettings: (settings: MacroDispatchSettings) => Promise<MacroDispatchState>
  updateMacroDispatchSearchRegion: (searchRegion: NormalizedRect) => Promise<MacroDispatchState>
  saveMacroDispatchState: (request: SaveMacroDispatchStateRequest) => Promise<MacroDispatchState>
  saveMacroDispatchBranch: (request: SaveMacroDispatchBranchRequest) => Promise<MacroDispatchState>
  deleteMacroDispatchState: (stateId: string) => Promise<MacroDispatchState>
  deleteMacroDispatchBranch: (stateId: string, branchId: string) => Promise<MacroDispatchState>
  getMacroDispatchTemplate: (
    stateId: string,
    branchId?: string | null
  ) => Promise<BuffTemplatePreview>
  setMacroDispatchEnabled: (enabled: boolean) => Promise<MacroDispatchState>
  startMacroCoordinateCapture: (stateId: string, branchId: string) => Promise<MacroDispatchState>
  stopMacroCoordinateCapture: () => Promise<MacroDispatchState>
  resetMacroDispatchConfig: () => Promise<MacroDispatchState>
  onMacroDispatchState: (callback: (state: MacroDispatchState) => void) => () => void
  onMacroDispatchMatch: (callback: (result: MacroMatchResult) => void) => () => void
  window: WindowControlsAPI
}

function callTauri<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return operation()
  } catch (error) {
    return Promise.reject(error)
  }
}

function createEventListener<T>(eventName: string, callback: (payload: T) => void): () => void {
  let disposed = false
  let unlisten: UnlistenFn | undefined

  void callTauri(() =>
    listen<T>(eventName, (event) => {
      if (!disposed) callback(event.payload)
    })
  )
    .then((nextUnlisten) => {
      if (disposed) nextUnlisten()
      else unlisten = nextUnlisten
    })
    .catch((error: unknown) => {
      if (!disposed) console.error(`监听 ${eventName} 事件失败`, error)
    })

  return () => {
    disposed = true
    unlisten?.()
    unlisten = undefined
  }
}

const windowControls: WindowControlsAPI = {
  minimize: () => callTauri(() => getCurrentWindow().minimize()),
  toggleMaximize: () => callTauri(() => getCurrentWindow().toggleMaximize()),
  isMaximized: () => callTauri(() => getCurrentWindow().isMaximized()),
  close: () => callTauri(() => getCurrentWindow().close()),
  startDragging: () => callTauri(() => getCurrentWindow().startDragging()),
  startResizeDragging: (direction) =>
    callTauri(() => getCurrentWindow().startResizeDragging(direction)),
  onResized: (callback) => {
    let disposed = false
    let unlisten: UnlistenFn | undefined

    void callTauri(() =>
      getCurrentWindow().onResized(({ payload }) => {
        if (!disposed) callback({ width: payload.width, height: payload.height })
      })
    ).then((nextUnlisten) => {
      if (disposed) nextUnlisten()
      else unlisten = nextUnlisten
    })

    return () => {
      disposed = true
      unlisten?.()
      unlisten = undefined
    }
  }
}

export const buffSentinelApi: BuffSentinelAPI = {
  getAppVersion: () => callTauri(() => invoke<string>('get_app_version')),
  getFeatureAccessStatus: () =>
    callTauri(() => invoke<FeatureAccessStatus>('get_feature_access_status')),
  submitFeedback: (content) =>
    callTauri(() => invoke<FeatureAccessStatus>('submit_feedback', { content })),
  checkForUpdate: () => callTauri(() => invoke<AppUpdateCheckResult>('check_for_update')),
  installUpdate: (onEvent) => {
    const eventChannel = new Channel<AppUpdateDownloadEvent>()
    eventChannel.onmessage = onEvent
    return callTauri(() => invoke<void>('install_update', { onEvent: eventChannel }))
  },
  getBuffAssistantState: () =>
    callTauri(() => invoke<BuffAssistantState>('get_buff_assistant_state')),
  listBuffCaptureWindows: () =>
    callTauri(() => invoke<CaptureWindowCandidate[]>('list_buff_capture_windows')),
  listBuffSoundTemplates: () =>
    callTauri(() => invoke<BuffSoundTemplateSummary[]>('list_buff_sound_templates')),
  listBuffAudioOutputDevices: () =>
    callTauri(() => invoke<BuffAudioOutputDevice[]>('list_buff_audio_output_devices')),
  captureBuffPreview: (windowId) =>
    callTauri(() => invoke<BuffCapturePreview>('capture_buff_preview', { windowId })),
  clearBuffCaptureTarget: () =>
    callTauri(() => invoke<BuffAssistantState>('clear_buff_capture_target')),
  startBuffCaptureRestore: () =>
    callTauri(() => invoke<BuffAssistantState>('start_buff_capture_restore')),
  cancelBuffCaptureRestore: () =>
    callTauri(() => invoke<BuffAssistantState>('cancel_buff_capture_restore')),
  updateBuffSearchRegion: (searchRegion) =>
    callTauri(() => invoke<BuffAssistantState>('update_buff_search_region', { searchRegion })),
  getBuffListenerTemplate: (listenerId) =>
    callTauri(() => invoke<BuffTemplatePreview>('get_buff_listener_template', { listenerId })),
  saveBuffListener: (
    listenerId,
    kind,
    name,
    enabled,
    hideInOverlay,
    settings,
    searchRegion,
    crop,
    maskDataUrl
  ) =>
    callTauri(() =>
      invoke<BuffAssistantState>('save_buff_listener', {
        request: {
          listenerId,
          kind,
          name,
          enabled,
          hideInOverlay,
          settings,
          searchRegion,
          crop,
          maskDataUrl
        }
      })
    ),
  updateBuffListener: (listenerId, name, enabled, hideInOverlay, settings, maskDataUrl, crop) =>
    callTauri(() =>
      invoke<BuffAssistantState>('update_buff_listener', {
        request: {
          listenerId,
          name,
          enabled,
          hideInOverlay,
          settings,
          maskDataUrl,
          crop
        }
      })
    ),
  deleteBuffListener: (listenerId) =>
    callTauri(() => invoke<BuffAssistantState>('delete_buff_listener', { listenerId })),
  updateBuffAssistantSettings: (settings) =>
    callTauri(() => invoke<BuffAssistantState>('update_buff_assistant_settings', { settings })),
  resetBuffAssistantConfig: () =>
    callTauri(() => invoke<BuffAssistantState>('reset_buff_assistant_config')),
  requestBuffBorderlessCaptureAccess: () =>
    callTauri(() =>
      invoke<BorderlessCaptureAccessResult>('request_buff_borderless_capture_access')
    ),
  startBuffMonitor: () => callTauri(() => invoke<BuffAssistantState>('start_buff_monitor')),
  stopBuffMonitor: () => callTauri(() => invoke<BuffAssistantState>('stop_buff_monitor')),
  startBuffTemplateTest: (windowId, listenerId) =>
    callTauri(() =>
      invoke<BuffAssistantState>('start_buff_template_test', { windowId, listenerId })
    ),
  stopBuffTemplateTest: () =>
    callTauri(() => invoke<BuffAssistantState>('stop_buff_template_test')),
  importBuffAssistantSound: (cue) =>
    callTauri(() => invoke<BuffCustomSoundAsset | null>('import_buff_assistant_sound', { cue })),
  playBuffAssistantSound: (cue, source, volume) =>
    callTauri(() => invoke<void>('play_buff_assistant_sound', { cue, source, volume })),
  testBuffAudioOutput: (outputDeviceId) =>
    callTauri(() => invoke<void>('test_buff_audio_output', { outputDeviceId })),
  openTtsOnline: () => callTauri(() => invoke<void>('open_tts_online')),
  setBuffOverlayEditMode: (enabled) =>
    callTauri(() => invoke<BuffAssistantState>('set_buff_overlay_edit_mode', { enabled })),
  setBuffOverlayPreviewMode: (mode) =>
    callTauri(() => invoke<void>('set_buff_overlay_preview_mode', { mode })),
  onBuffAssistantState: (callback) => createEventListener('buff-assistant-state', callback),
  onBuffMetric: (callback) => createEventListener('buff-assistant-metric', callback),
  onBuffExecutionLog: (callback) => createEventListener('buff-assistant-execution-log', callback),
  onBuffCapturePreview: (callback) =>
    createEventListener<BuffCapturePreview>('buff-capture-preview', callback),
  onBuffOverlayState: (callback) => createEventListener('buff-overlay-state', callback),
  getMacroDispatchState: () =>
    callTauri(() => invoke<MacroDispatchState>('get_macro_dispatch_state')),
  captureMacroDispatchPreview: () =>
    callTauri(() => invoke<BuffCapturePreview>('capture_macro_dispatch_preview')),
  saveMacroDispatchSettings: (settings) =>
    callTauri(() => invoke<MacroDispatchState>('save_macro_dispatch_settings', { settings })),
  updateMacroDispatchSearchRegion: (searchRegion) =>
    callTauri(() =>
      invoke<MacroDispatchState>('update_macro_dispatch_search_region', { searchRegion })
    ),
  saveMacroDispatchState: (request) =>
    callTauri(() => invoke<MacroDispatchState>('save_macro_dispatch_state', { request })),
  saveMacroDispatchBranch: (request) =>
    callTauri(() => invoke<MacroDispatchState>('save_macro_dispatch_branch', { request })),
  deleteMacroDispatchState: (stateId) =>
    callTauri(() => invoke<MacroDispatchState>('delete_macro_dispatch_state', { stateId })),
  deleteMacroDispatchBranch: (stateId, branchId) =>
    callTauri(() =>
      invoke<MacroDispatchState>('delete_macro_dispatch_branch', { stateId, branchId })
    ),
  getMacroDispatchTemplate: (stateId, branchId) =>
    callTauri(() =>
      invoke<BuffTemplatePreview>('get_macro_dispatch_template', {
        stateId,
        branchId: branchId ?? null
      })
    ),
  setMacroDispatchEnabled: (enabled) =>
    callTauri(() => invoke<MacroDispatchState>('set_macro_dispatch_enabled', { enabled })),
  startMacroCoordinateCapture: (stateId, branchId) =>
    callTauri(() =>
      invoke<MacroDispatchState>('start_macro_coordinate_capture', { stateId, branchId })
    ),
  stopMacroCoordinateCapture: () =>
    callTauri(() => invoke<MacroDispatchState>('stop_macro_coordinate_capture')),
  resetMacroDispatchConfig: () =>
    callTauri(() => invoke<MacroDispatchState>('reset_macro_dispatch_config')),
  onMacroDispatchState: (callback) =>
    createEventListener<MacroDispatchState>('macro-dispatch-state', callback),
  onMacroDispatchMatch: (callback) =>
    createEventListener<MacroMatchResult>('macro-dispatch-match', callback),
  window: windowControls
}

window.api = buffSentinelApi
