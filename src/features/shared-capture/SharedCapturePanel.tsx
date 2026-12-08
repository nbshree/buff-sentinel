import {
  Activity,
  Camera,
  CheckCircle2,
  CircleOff,
  Eye,
  RefreshCw,
  ScanLine,
  Trash2
} from 'lucide-react'
import { useEffect, useState } from 'react'

import { Button } from '../../components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '../../components/ui/select'
import type { BuffAssistantController } from '../../hooks/useBuffAssistantController'

import './SharedCapturePanel.css'

type SharedCapturePanelProps = {
  controller: BuffAssistantController
}

export function SharedCapturePanel({ controller }: SharedCapturePanelProps): React.JSX.Element {
  const {
    state,
    windows,
    windowsLoading,
    preview,
    busy,
    error,
    refreshWindows,
    capturePreview,
    clearCaptureTarget,
    cancelBuffCaptureRestore
  } = controller
  const [selectedWindowId, setSelectedWindowId] = useState('')
  const [localError, setLocalError] = useState<string | null>(null)

  useEffect(() => {
    void refreshWindows().catch(() => undefined)
  }, [refreshWindows])

  useEffect(() => {
    if (preview && windows.some((candidate) => candidate.id === preview.windowId)) {
      setSelectedWindowId(preview.windowId)
      return
    }
    if (selectedWindowId || windows.length === 0) return
    const configured = state.config.target
      ? windows.find(
          (candidate) =>
            candidate.processName.toLowerCase() ===
              state.config.target?.processName.toLowerCase() &&
            candidate.windowTitle === state.config.target.windowTitle
        )
      : undefined
    setSelectedWindowId((configured ?? windows[0]).id)
  }, [preview, selectedWindowId, state.config.target, windows])

  async function refreshWindowList(): Promise<void> {
    setLocalError(null)
    try {
      const nextWindows = await refreshWindows()
      if (selectedWindowId && !nextWindows.some((candidate) => candidate.id === selectedWindowId)) {
        setSelectedWindowId('')
      }
    } catch (reason) {
      setLocalError(toMessage(reason))
    }
  }

  async function capture(): Promise<void> {
    setLocalError(null)
    if (!selectedWindowId) {
      setLocalError('请先选择目标游戏窗口')
      return
    }
    try {
      await capturePreview(selectedWindowId)
    } catch (reason) {
      setLocalError(toMessage(reason))
    }
  }

  async function clearTarget(): Promise<void> {
    setLocalError(null)
    if (!window.confirm('确定清空共享游戏窗口吗？Buff 监控和智能宏都会停止使用当前目标。')) {
      return
    }
    try {
      await clearCaptureTarget()
      setSelectedWindowId('')
    } catch (reason) {
      setLocalError(toMessage(reason))
    }
  }

  const displayedError = localError ?? error ?? state.lastError
  const hasTarget = Boolean(state.config.target)
  const status = captureStatus(state.captureRestoreStatus, Boolean(preview), busy)

  return (
    <div className="shared-capture-panel">
      {displayedError ? (
        <div className="shared-capture-error" role="alert">
          {displayedError}
        </div>
      ) : null}

      <aside className="shared-capture-sidebar" aria-label="共享捕获设置">
        <section className="shared-capture-card shared-capture-source">
          <header>
            <div className="shared-capture-source__icon">
              <Camera aria-hidden="true" />
            </div>
            <div>
              <span className="shared-capture-kicker">SHARED CAPTURE SOURCE</span>
              <h2>共享捕获</h2>
              <p>Buff 监控与智能宏共用同一个游戏窗口和捕获预览。</p>
            </div>
          </header>

          <div className="shared-capture-field">
            <span id="shared-capture-window-label">目标游戏窗口</span>
            <div className="shared-capture-window-row">
              <Select
                disabled={busy || state.isMonitoring}
                value={selectedWindowId || (state.config.target ? 'saved-target' : '')}
                onValueChange={(value) => {
                  if (value !== 'saved-target') setSelectedWindowId(value)
                }}
                onOpenChange={(open) => {
                  if (open) void refreshWindowList()
                }}
              >
                <SelectTrigger aria-labelledby="shared-capture-window-label">
                  <SelectValue
                    placeholder={
                      windowsLoading
                        ? '正在加载窗口'
                        : windows.length > 0
                          ? '请选择游戏窗口'
                          : '没有可捕获窗口'
                    }
                  />
                </SelectTrigger>
                <SelectContent>
                  {windowsLoading ? (
                    <div className="shared-capture-select-status" role="status">
                      正在刷新窗口列表
                    </div>
                  ) : null}
                  {state.config.target &&
                  !windows.some((candidate) => candidate.id === selectedWindowId) ? (
                    <SelectItem value="saved-target">
                      {state.config.target.processName} · {state.config.target.windowTitle} ·
                      已保存但当前不可用
                    </SelectItem>
                  ) : null}
                  {windows.map((candidate) => (
                    <SelectItem key={candidate.id} value={candidate.id}>
                      {candidate.processName} · {candidate.windowTitle} · {candidate.width}×
                      {candidate.height}
                    </SelectItem>
                  ))}
                  {!windowsLoading && windows.length === 0 ? (
                    <div className="shared-capture-select-status">没有可捕获窗口</div>
                  ) : null}
                </SelectContent>
              </Select>
              <Button
                aria-label="刷新窗口列表"
                disabled={busy || windowsLoading || state.isMonitoring}
                size="icon-lg"
                type="button"
                variant="outline"
                onClick={() => void refreshWindowList()}
              >
                <RefreshCw aria-hidden="true" />
              </Button>
              <Button
                aria-label="清空共享游戏窗口"
                disabled={busy || !hasTarget}
                size="icon-lg"
                type="button"
                variant="outline"
                onClick={() => void clearTarget()}
              >
                <Trash2 aria-hidden="true" />
              </Button>
            </div>
          </div>

          <Button
            className="shared-capture-primary"
            disabled={
              busy ||
              state.isMonitoring ||
              !selectedWindowId ||
              state.captureRestoreStatus !== 'idle'
            }
            type="button"
            onClick={() => void capture()}
          >
            <ScanLine aria-hidden="true" />
            {preview ? '重新捕获共享预览' : '捕获共享预览'}
          </Button>

          <div className="shared-capture-status" data-tone={status.tone}>
            <Activity aria-hidden="true" />
            <div>
              <strong>{status.label}</strong>
              <p>{status.detail}</p>
            </div>
          </div>

          {state.captureRestoreStatus !== 'idle' ? (
            <div className="shared-capture-restore" aria-live="polite">
              <Eye aria-hidden="true" />
              <div>
                <strong>
                  {state.captureRestoreStatus === 'capturing'
                    ? '正在准备捕获预览'
                    : '等待游戏窗口恢复'}
                </strong>
                <p>
                  {state.captureRestoreStatus === 'capturing'
                    ? '正在等待游戏画面稳定，请保持窗口可见。'
                    : '恢复上次游戏窗口后，将自动重新准备共享预览。'}
                </p>
              </div>
              {state.captureRestoreStatus === 'waitingForWindow' ? (
                <Button
                  disabled={busy}
                  size="compact"
                  type="button"
                  variant="outline"
                  onClick={() => void cancelBuffCaptureRestore()}
                >
                  取消等待
                </Button>
              ) : null}
            </div>
          ) : null}
        </section>

        <section className="shared-capture-card shared-capture-target-card">
          <span className="shared-capture-kicker">CURRENT TARGET</span>
          {state.config.target ? (
            <>
              <div className="shared-capture-target-card__heading">
                <CheckCircle2 aria-hidden="true" />
                <strong>
                  {state.config.target.windowTitle || state.config.target.processName}
                </strong>
              </div>
              <p>
                {state.config.target.processName} · {state.config.target.className}
              </p>
              <dl>
                <div>
                  <dt>参考尺寸</dt>
                  <dd>
                    {state.config.target.referenceWidth}×{state.config.target.referenceHeight}
                  </dd>
                </div>
                <div>
                  <dt>捕获状态</dt>
                  <dd>{preview ? '预览可用' : '等待预览'}</dd>
                </div>
              </dl>
            </>
          ) : (
            <div className="shared-capture-no-target">
              <CircleOff aria-hidden="true" />
              <p>还没有共享目标。请选择一个游戏窗口并捕获预览。</p>
            </div>
          )}
        </section>

        <section className="shared-capture-card shared-capture-mini-preview">
          <header>
            <div>
              <span className="shared-capture-kicker">CAPTURE PREVIEW</span>
              <h3>共享预览</h3>
            </div>
            {preview ? (
              <span className="shared-capture-dimensions">
                {preview.width}×{preview.height}
              </span>
            ) : null}
          </header>
          {preview ? (
            <div className="shared-capture-mini-preview__image">
              <img
                alt={`${preview.target.windowTitle || '游戏窗口'}共享捕获预览`}
                src={preview.dataUrl}
              />
            </div>
          ) : (
            <div className="shared-capture-mini-preview__empty">
              <Camera aria-hidden="true" />
              <span>捕获预览后，Buff 和智能宏会复用同一画面来源。</span>
            </div>
          )}
        </section>
      </aside>
    </div>
  )
}

function captureStatus(
  restoreStatus: BuffAssistantController['state']['captureRestoreStatus'],
  hasPreview: boolean,
  busy: boolean
): { label: string; detail: string; tone: string } {
  if (busy) {
    return { label: '正在处理', detail: '正在读取窗口或生成捕获预览。', tone: 'pending' }
  }
  if (restoreStatus === 'capturing') {
    return {
      label: '正在捕获',
      detail: '游戏画面已经开始传输，正在等待稳定帧。',
      tone: 'pending'
    }
  }
  if (restoreStatus === 'waitingForWindow') {
    return {
      label: '等待窗口',
      detail: '恢复上次游戏窗口后会自动继续捕获。',
      tone: 'pending'
    }
  }
  if (hasPreview) {
    return {
      label: '共享预览就绪',
      detail: 'Buff 监控和智能宏可以分别框选自己的识别区域。',
      tone: 'ready'
    }
  }
  return {
    label: '等待配置',
    detail: '先选择游戏窗口，再生成共享捕获预览。',
    tone: 'idle'
  }
}

function toMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason)
}
