import { useCallback, useEffect, useRef, useState } from 'react'

import type {
  BorderlessCaptureAccessResult,
  BuffAssistantState,
  BuffCapturePreview,
  BuffGlobalSettings,
  BuffListenerKind,
  BuffListenerSettings,
  BuffMetric,
  BuffOverlayPreviewMode,
  CaptureWindowCandidate,
  NormalizedRect
} from '../lib/buff-sentinel-api'

const defaultState: BuffAssistantState = {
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
        colorScheme: 'blackWhite'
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
  captureBorderSupported: false,
  captureBorderNotice: null,
  hotkeyRegistrationError: null
}

const METRIC_LOG_INTERVAL_MS = 1_000

type MetricLogState = {
  at: number
  present: boolean
}

type MetricLogUpdates = {
  messages: string[]
  nextState: Record<string, MetricLogState>
}

export type BuffAssistantController = ReturnType<typeof useBuffAssistantController>

export function useBuffAssistantController() {
  const [state, setState] = useState<BuffAssistantState>(defaultState)
  const [windows, setWindows] = useState<CaptureWindowCandidate[]>([])
  const [windowsLoading, setWindowsLoading] = useState(false)
  const [preview, setPreview] = useState<BuffCapturePreview | null>(null)
  const [metrics, setMetrics] = useState<Record<string, BuffMetric>>({})
  const [logs, setLogs] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const stateRef = useRef(state)
  const lastMetricLogsRef = useRef<Record<string, MetricLogState>>({})
  const captureRestoreStartedRef = useRef(false)
  const windowsRequestGenerationRef = useRef(0)

  const appendLog = useCallback((message: string) => {
    setLogs((current) => [`${formatLogTime(new Date())} ${message}`, ...current].slice(0, 150))
  }, [])

  const fetchWindows = useCallback(async (showBusy: boolean) => {
    const generation = ++windowsRequestGenerationRef.current
    setWindowsLoading(true)
    if (showBusy) {
      setBusy(true)
      setError(null)
    }
    try {
      const items = await window.api.listBuffCaptureWindows()
      if (generation === windowsRequestGenerationRef.current) setWindows(items)
      return items
    } catch (reason) {
      if (generation === windowsRequestGenerationRef.current) setError(toMessage(reason))
      throw reason
    } finally {
      if (generation === windowsRequestGenerationRef.current) setWindowsLoading(false)
      if (showBusy) setBusy(false)
    }
  }, [])

  useEffect(() => {
    let disposed = false
    void window.api
      .getBuffAssistantState()
      .then((nextState) => {
        if (disposed) return
        updateRuntimeState(nextState)
        if (
          !nextState.config.target ||
          nextState.isMonitoring ||
          nextState.activity === 'testing'
        ) {
          return
        }
        if (!captureRestoreStartedRef.current) {
          captureRestoreStartedRef.current = true
          void window.api
            .startBuffCaptureRestore()
            .then((result) => {
              if (disposed) return
              stateRef.current = result
              setState(result)
            })
            .catch((reason: unknown) => {
              captureRestoreStartedRef.current = false
              if (!disposed) setError(toMessage(reason))
            })
        }
      })
      .catch((reason: unknown) => {
        if (!disposed) setError(toMessage(reason))
      })
    const stopState = window.api.onBuffAssistantState(updateRuntimeState)
    const stopExecutionLog = window.api.onBuffExecutionLog(appendLog)
    const stopCapturePreview = window.api.onBuffCapturePreview((nextPreview) => {
      setPreview(nextPreview)
      setError(null)
      setWindows((current) => addCaptureWindow(current, nextPreview))
      void fetchWindows(false).catch(() => undefined)
    })
    const stopMetric = window.api.onBuffMetric(({ metrics: nextMetrics }) => {
      setMetrics((current) => {
        const next = { ...current }
        for (const metric of nextMetrics) next[metric.listenerId] = metric
        return next
      })
      const now = Date.now()
      const runtime = stateRef.current
      const { messages, nextState } = collectMetricLogUpdates(
        nextMetrics,
        runtime,
        lastMetricLogsRef.current,
        now
      )
      for (const message of messages) appendLog(message)
      lastMetricLogsRef.current = nextState
    })
    return () => {
      disposed = true
      stopState()
      stopMetric()
      stopExecutionLog()
      stopCapturePreview()
    }

    function updateRuntimeState(nextState: BuffAssistantState): void {
      const previous = stateRef.current
      stateRef.current = nextState
      setState(nextState)
      if (nextState.activity === previous.activity) return

      if (nextState.activity === 'targetUnavailable') {
        appendLog(`游戏窗口不可用：${nextState.lastError ?? '正在等待重新连接'}`)
      } else if (nextState.activity === 'error') {
        appendLog(`识别停止：${nextState.lastError ?? '未知错误'}`)
      }
    }
  }, [appendLog, fetchWindows])

  const run = useCallback(async <T>(operation: () => Promise<T>): Promise<T> => {
    setBusy(true)
    setError(null)
    try {
      return await operation()
    } catch (reason) {
      const message = toMessage(reason)
      setError(message)
      throw reason
    } finally {
      setBusy(false)
    }
  }, [])

  const refreshWindows = useCallback(() => fetchWindows(true), [fetchWindows])

  const capturePreview = useCallback(
    async (windowId: string) => {
      const result = await run(() => window.api.captureBuffPreview(windowId))
      setPreview(result)
      return result
    },
    [run]
  )

  const clearCaptureTarget = useCallback(async () => {
    const result = await run(() => window.api.clearBuffCaptureTarget())
    stateRef.current = result
    setState(result)
    setPreview(null)
    return result
  }, [run])

  const updateBuffSearchRegion = useCallback(
    async (searchRegion: NormalizedRect) => {
      const result = await run(() => window.api.updateBuffSearchRegion(searchRegion))
      stateRef.current = result
      setState(result)
      return result
    },
    [run]
  )

  const getListenerTemplate = useCallback(
    (listenerId: string) => run(() => window.api.getBuffListenerTemplate(listenerId)),
    [run]
  )

  const saveListener = useCallback(
    async (
      listenerId: string | null,
      kind: BuffListenerKind,
      name: string,
      enabled: boolean,
      hideInOverlay: boolean,
      settings: BuffListenerSettings,
      searchRegion: NormalizedRect,
      crop: NormalizedRect,
      maskDataUrl?: string
    ) => {
      const result = await run(() =>
        window.api.saveBuffListener(
          listenerId,
          kind,
          name,
          enabled,
          hideInOverlay,
          settings,
          searchRegion,
          crop,
          maskDataUrl
        )
      )
      setState(result)
      return result
    },
    [run]
  )

  const updateListener = useCallback(
    async (
      listenerId: string,
      name: string,
      enabled: boolean,
      hideInOverlay: boolean,
      settings: BuffListenerSettings,
      maskDataUrl?: string,
      crop?: NormalizedRect
    ) => {
      const result = await run(() =>
        maskDataUrl === undefined && crop === undefined
          ? window.api.updateBuffListener(listenerId, name, enabled, hideInOverlay, settings)
          : window.api.updateBuffListener(
              listenerId,
              name,
              enabled,
              hideInOverlay,
              settings,
              maskDataUrl,
              crop
            )
      )
      setState(result)
      return result
    },
    [run]
  )

  const deleteListener = useCallback(
    async (listenerId: string) => {
      const result = await run(() => window.api.deleteBuffListener(listenerId))
      setState(result)
      return result
    },
    [run]
  )

  const updateSettings = useCallback(
    async (settings: BuffGlobalSettings) => {
      const result = await run(() => window.api.updateBuffAssistantSettings(settings))
      setState(result)
      return result
    },
    [run]
  )

  const resetBuffAssistantConfig = useCallback(async () => {
    const result = await run(() => window.api.resetBuffAssistantConfig())
    stateRef.current = result
    setState(result)
    setPreview(null)
    setMetrics({})
    setLogs([])
    lastMetricLogsRef.current = {}
    captureRestoreStartedRef.current = false
    return result
  }, [run])

  const cancelBuffCaptureRestore = useCallback(async () => {
    const result = await run(() => window.api.cancelBuffCaptureRestore())
    stateRef.current = result
    setState(result)
    return result
  }, [run])

  const requestBorderlessCaptureAccess = useCallback(async () => {
    const result = await run(() => window.api.requestBuffBorderlessCaptureAccess())
    setState((current) => ({
      ...current,
      captureBorderNotice: borderlessAccessNotice(result)
    }))
    return result
  }, [run])

  const startMonitor = useCallback(async () => {
    const result = await run(() => window.api.startBuffMonitor())
    stateRef.current = result
    setState(result)
    lastMetricLogsRef.current = {}
    appendLog('开始日常监控，等待脱战后下一次确认金周天')
    return result
  }, [appendLog, run])

  const stopMonitor = useCallback(async () => {
    const result = await run(() => window.api.stopBuffMonitor())
    stateRef.current = result
    setState(result)
    appendLog('停止日常监控')
    return result
  }, [appendLog, run])

  const startTest = useCallback(
    async (windowId: string, listenerId: string) => {
      setMetrics((current) => ({
        ...current,
        [listenerId]: { listenerId, confidence: 0, present: false }
      }))
      lastMetricLogsRef.current = {}
      const result = await run(() => window.api.startBuffTemplateTest(windowId, listenerId))
      stateRef.current = result
      setState(result)
      appendLog('开始实时识别测试')
      return result
    },
    [appendLog, run]
  )

  const stopTest = useCallback(async () => {
    const result = await run(() => window.api.stopBuffTemplateTest())
    stateRef.current = result
    setState(result)
    appendLog('停止实时识别测试')
    return result
  }, [appendLog, run])

  const clearLogs = useCallback(() => setLogs([]), [])

  const setOverlayEditing = useCallback(
    async (enabled: boolean) => {
      const result = await run(() => window.api.setBuffOverlayEditMode(enabled))
      setState(result)
      return result
    },
    [run]
  )

  const setOverlayPreview = useCallback(
    (mode: BuffOverlayPreviewMode) => run(() => window.api.setBuffOverlayPreviewMode(mode)),
    [run]
  )

  return {
    state,
    windows,
    windowsLoading,
    preview,
    metrics,
    logs,
    busy,
    error,
    setPreview,
    refreshWindows,
    capturePreview,
    clearCaptureTarget,
    updateBuffSearchRegion,
    getListenerTemplate,
    saveListener,
    updateListener,
    deleteListener,
    updateSettings,
    resetBuffAssistantConfig,
    cancelBuffCaptureRestore,
    requestBorderlessCaptureAccess,
    startMonitor,
    stopMonitor,
    startTest,
    stopTest,
    clearLogs,
    setOverlayEditing,
    setOverlayPreview
  }
}

function addCaptureWindow(
  windows: CaptureWindowCandidate[],
  preview: BuffCapturePreview
): CaptureWindowCandidate[] {
  if (windows.some((candidate) => candidate.id === preview.windowId)) return windows
  return [
    ...windows,
    {
      id: preview.windowId,
      processName: preview.target.processName,
      windowTitle: preview.target.windowTitle,
      className: preview.target.className,
      width: preview.width,
      height: preview.height
    }
  ]
}

function formatLogTime(date: Date): string {
  return [date.getHours(), date.getMinutes(), date.getSeconds()]
    .map((part) => String(part).padStart(2, '0'))
    .join(':')
}

export function collectMetricLogUpdates(
  metrics: BuffMetric[],
  state: BuffAssistantState,
  lastLogs: Record<string, MetricLogState>,
  now: number
): MetricLogUpdates {
  const monitoring = state.isMonitoring && state.activity !== 'testing'
  const messages: string[] = []
  const nextState = { ...lastLogs }
  for (const metric of metrics) {
    const previous = lastLogs[metric.listenerId]
    const statusChanged = previous?.present !== metric.present
    if (!statusChanged && previous && now - previous.at < METRIC_LOG_INTERVAL_MS) {
      continue
    }
    const listener = state.config.listeners.find((item) => item.id === metric.listenerId)
    const listenerRuntime = state.listeners.find((item) => item.id === metric.listenerId)
    const threshold = Math.round((listener?.settings.threshold ?? 0) * 100)
    const remaining = listenerRuntime?.expectedAtUnixMs
      ? Math.max(0, (listenerRuntime.expectedAtUnixMs - now) / 1000)
      : null
    const kind = listener?.kind === 'prompt' ? '提示图标' : '监听图标'
    messages.push(
      `${listener?.name ?? '监听项'} · ${kind} · ${
        monitoring ? '监控' : '模板测试'
      }：置信度 ${Math.round(metric.confidence * 100)}%（阈值 ${threshold}%），${
        metric.present ? '已确认图标' : '未确认'
      }${remaining === null ? '' : `，时间轴剩余 ${remaining.toFixed(1)} 秒`}`
    )
    nextState[metric.listenerId] = {
      at: now,
      present: metric.present
    }
  }
  return { messages, nextState }
}

function toMessage(reason: unknown): string {
  if (reason instanceof Error) return reason.message
  return String(reason)
}

function borderlessAccessNotice(result: BorderlessCaptureAccessResult): string | null {
  const notices = {
    allowed: null,
    unsupported: '当前 Windows 版本不支持隐藏系统捕获黄色边框',
    deniedByUser: '未获得隐藏系统捕获边框的用户授权，已继续显示黄色边框',
    deniedBySystem: 'Windows 未允许隐藏系统捕获边框，已继续显示黄色边框',
    notDeclared: '当前应用安装方式不允许隐藏系统捕获边框'
  } satisfies Record<typeof result, string | null>
  return notices[result]
}
