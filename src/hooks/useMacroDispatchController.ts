import { useCallback, useEffect, useRef, useState } from 'react'

import type {
  BuffCapturePreview,
  BuffTemplatePreview,
  MacroDispatchSettings,
  MacroDispatchState,
  NormalizedRect,
  SaveMacroDispatchBranchRequest,
  SaveMacroDispatchStateRequest
} from '../lib/buff-sentinel-api'

const defaultState: MacroDispatchState = {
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
      emergencyStopGesture: {
        type: 'key',
        key: 'Esc',
        modifiers: ['control', 'alt']
      },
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

export type MacroDispatchController = ReturnType<typeof useMacroDispatchController>

export function useMacroDispatchController() {
  const [state, setState] = useState<MacroDispatchState>(defaultState)
  const [preview, setPreview] = useState<BuffCapturePreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const stateRef = useRef(state)

  const applyState = useCallback((nextState: MacroDispatchState) => {
    stateRef.current = nextState
    setState(nextState)
  }, [])

  useEffect(() => {
    let disposed = false
    const unlistenState = window.api.onMacroDispatchState((nextState) => {
      if (!disposed) applyState(nextState)
    })

    void window.api
      .getMacroDispatchState()
      .then((nextState) => {
        if (!disposed) applyState(nextState)
      })
      .catch((reason: unknown) => {
        if (!disposed) setError(toMessage(reason))
      })

    return () => {
      disposed = true
      unlistenState()
    }
  }, [applyState])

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

  const capturePreview = useCallback(async () => {
    const result = await run(() => window.api.captureMacroDispatchPreview())
    setPreview(result)
    return result
  }, [run])

  const saveSettings = useCallback(
    async (settings: MacroDispatchSettings) => {
      const result = await run(() => window.api.saveMacroDispatchSettings(settings))
      applyState(result)
      return result
    },
    [applyState, run]
  )

  const updateSearchRegion = useCallback(
    async (searchRegion: NormalizedRect) => {
      const result = await run(() => window.api.updateMacroDispatchSearchRegion(searchRegion))
      applyState(result)
      return result
    },
    [applyState, run]
  )

  const saveState = useCallback(
    async (request: SaveMacroDispatchStateRequest) => {
      const result = await run(() => window.api.saveMacroDispatchState(request))
      applyState(result)
      return result
    },
    [applyState, run]
  )

  const saveBranch = useCallback(
    async (request: SaveMacroDispatchBranchRequest) => {
      const result = await run(() => window.api.saveMacroDispatchBranch(request))
      applyState(result)
      return result
    },
    [applyState, run]
  )

  const deleteState = useCallback(
    async (stateId: string) => {
      const result = await run(() => window.api.deleteMacroDispatchState(stateId))
      applyState(result)
      return result
    },
    [applyState, run]
  )

  const deleteBranch = useCallback(
    async (stateId: string, branchId: string) => {
      const result = await run(() => window.api.deleteMacroDispatchBranch(stateId, branchId))
      applyState(result)
      return result
    },
    [applyState, run]
  )

  const getTemplate = useCallback(
    (stateId: string, branchId?: string | null): Promise<BuffTemplatePreview> =>
      run(() => window.api.getMacroDispatchTemplate(stateId, branchId)),
    [run]
  )

  const setEnabled = useCallback(
    async (enabled: boolean) => {
      const result = await run(() => window.api.setMacroDispatchEnabled(enabled))
      applyState(result)
      return result
    },
    [applyState, run]
  )

  const startCoordinateCapture = useCallback(
    async (stateId: string, branchId: string) => {
      const result = await run(() => window.api.startMacroCoordinateCapture(stateId, branchId))
      applyState(result)
      return result
    },
    [applyState, run]
  )

  const stopCoordinateCapture = useCallback(async () => {
    const result = await run(() => window.api.stopMacroCoordinateCapture())
    applyState(result)
    return result
  }, [applyState, run])

  const resetConfig = useCallback(async () => {
    const result = await run(() => window.api.resetMacroDispatchConfig())
    applyState(result)
    setPreview(null)
    return result
  }, [applyState, run])

  return {
    state,
    preview,
    busy,
    error,
    clearError: () => setError(null),
    capturePreview,
    saveSettings,
    updateSearchRegion,
    saveState,
    saveBranch,
    deleteState,
    deleteBranch,
    getTemplate,
    setEnabled,
    startCoordinateCapture,
    stopCoordinateCapture,
    resetConfig
  }
}

function toMessage(reason: unknown): string {
  if (reason instanceof Error) return reason.message
  return String(reason)
}
