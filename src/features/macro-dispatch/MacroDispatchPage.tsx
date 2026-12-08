import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  CircleOff,
  Crosshair,
  Images,
  Keyboard,
  Pause,
  Play,
  Plus,
  Save,
  ScanSearch,
  Settings2,
  Trash2
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import { Button } from '../../components/ui/button'
import { Checkbox } from '../../components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '../../components/ui/dialog'
import { Input } from '../../components/ui/input'
import type { MacroDispatchController } from '../../hooks/useMacroDispatchController'
import type {
  BuffCapturePreview,
  MacroDispatchBranch,
  MacroDispatchSettings,
  MacroDispatchState,
  MacroDispatchStateConfig,
  MacroInputGesture,
  NormalizedRect,
  SaveMacroDispatchBranchRequest
} from '../../lib/buff-sentinel-api'
import { RegionSelector } from '../buff-assistant/RegionSelector'
import { RegionEditorDialog } from '../buff-assistant/RegionEditorDialog'
import { GestureRecorder, formatGesture } from './GestureRecorder'
import { MacroBranchDialog } from './MacroBranchDialog'
import { MacroStateDialog } from './MacroStateDialog'

import './MacroDispatchPage.css'

type MacroDispatchPageProps = {
  controller: MacroDispatchController
  sharedPreview: BuffCapturePreview | null
}

const defaultSearchRegion: NormalizedRect = {
  x: 0.45,
  y: 0.03,
  width: 0.5,
  height: 0.35
}

export function MacroDispatchPage({
  controller,
  sharedPreview
}: MacroDispatchPageProps): React.JSX.Element {
  const {
    state,
    preview,
    busy,
    error,
    clearError,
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
  } = controller
  const [searchRegion, setSearchRegion] = useState<NormalizedRect | null>(state.config.searchRegion)
  const [searchRegionEditorOpen, setSearchRegionEditorOpen] = useState(false)
  const [settingsDraft, setSettingsDraft] = useState<MacroDispatchSettings>(state.config.settings)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [stateDialogOpen, setStateDialogOpen] = useState(false)
  const [editingState, setEditingState] = useState<MacroDispatchStateConfig | null>(null)
  const [branchDialogOpen, setBranchDialogOpen] = useState(false)
  const [branchStateId, setBranchStateId] = useState('')
  const [editingBranch, setEditingBranch] = useState<MacroDispatchBranch | null>(null)
  const [resetConfirming, setResetConfirming] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)
  const getStateTemplate = useCallback(
    (stateId: string) => getTemplate(stateId, null),
    [getTemplate]
  )
  const getBranchTemplate = useCallback(
    (stateId: string, branchId: string) => getTemplate(stateId, branchId),
    [getTemplate]
  )
  const activePreview = sharedPreview ?? preview

  useEffect(() => {
    setSearchRegion(state.config.searchRegion)
  }, [state.config.searchRegion])

  useEffect(() => {
    setSettingsDraft(state.config.settings)
  }, [state.config.settings])

  useEffect(() => {
    if (activePreview && !searchRegion) setSearchRegion(defaultSearchRegion)
  }, [activePreview, searchRegion])

  useEffect(() => {
    if (!branchDialogOpen || !editingBranch) return
    const currentBranch = state.config.states
      .find((item) => item.id === branchStateId)
      ?.branches.find((item) => item.id === editingBranch.id)
    if (currentBranch && currentBranch !== editingBranch) setEditingBranch(currentBranch)
  }, [branchDialogOpen, branchStateId, editingBranch, state.config.states])

  async function handleSaveSettings(): Promise<void> {
    setLocalError(null)
    try {
      await saveSettings(settingsDraft)
      setSettingsOpen(false)
    } catch (reason) {
      setLocalError(toMessage(reason))
    }
  }

  async function handleSaveBranch(
    request: SaveMacroDispatchBranchRequest
  ): Promise<MacroDispatchState> {
    const nextState = await saveBranch(request)
    if (!editingBranch && request.branchId) {
      const savedBranch = nextState.config.states
        .find((item) => item.id === request.stateId)
        ?.branches.find((item) => item.id === request.branchId)
      if (savedBranch) setEditingBranch(savedBranch)
    }
    return nextState
  }

  function handleSearchRegionChange(region: NormalizedRect): void {
    setSearchRegion(region)
    if (state.config.states.some((stateConfig) => stateConfig.template)) {
      void updateSearchRegion(region).catch((reason: unknown) => {
        setLocalError(toMessage(reason))
      })
    }
  }

  async function handleToggleEnabled(): Promise<void> {
    setLocalError(null)
    try {
      await setEnabled(!state.config.settings.enabled)
    } catch (reason) {
      setLocalError(toMessage(reason))
    }
  }

  function openAddState(): void {
    setEditingState(null)
    setStateDialogOpen(true)
  }

  function openEditState(stateConfig: MacroDispatchStateConfig): void {
    setEditingState(stateConfig)
    setStateDialogOpen(true)
  }

  async function prepareBranchDialog(): Promise<boolean> {
    if (!state.coordinateCaptureBranchId) return true
    setLocalError(null)
    try {
      await stopCoordinateCapture()
      return true
    } catch (reason) {
      setLocalError(toMessage(reason))
      return false
    }
  }

  async function openAddBranch(stateId: string): Promise<void> {
    if (!(await prepareBranchDialog())) return
    setBranchStateId(stateId)
    setEditingBranch(null)
    setBranchDialogOpen(true)
  }

  async function openEditBranch(stateId: string, branch: MacroDispatchBranch): Promise<void> {
    if (!(await prepareBranchDialog())) return
    setBranchStateId(stateId)
    setEditingBranch(branch)
    setBranchDialogOpen(true)
  }

  async function handleDeleteState(stateConfig: MacroDispatchStateConfig): Promise<void> {
    if (!window.confirm(`确定删除状态“${stateConfig.name}”及其全部模板和分支吗？`)) return
    setLocalError(null)
    try {
      await deleteState(stateConfig.id)
    } catch (reason) {
      setLocalError(toMessage(reason))
    }
  }

  async function handleDeleteBranch(
    stateConfig: MacroDispatchStateConfig,
    branch: MacroDispatchBranch
  ): Promise<void> {
    if (!window.confirm(`确定删除分支“${branch.name}”吗？`)) return
    setLocalError(null)
    try {
      await deleteBranch(stateConfig.id, branch.id)
    } catch (reason) {
      setLocalError(toMessage(reason))
    }
  }

  async function handleReset(): Promise<void> {
    setLocalError(null)
    if (!resetConfirming) {
      setResetConfirming(true)
      return
    }
    try {
      await resetConfig()
      setResetConfirming(false)
      setSearchRegion(null)
      setSearchRegionEditorOpen(false)
      setSettingsOpen(false)
    } catch (reason) {
      setLocalError(toMessage(reason))
    }
  }

  const locked = state.config.settings.enabled || isActivityBusy(state.activity)
  const status = statusFor(state.activity, state.config.settings.enabled)
  const branchCount = state.config.states.reduce(
    (count, stateConfig) => count + stateConfig.branches.length,
    0
  )
  const displayedError = localError ?? error ?? state.lastError

  return (
    <div className="macro-dispatch-page">
      {displayedError ? (
        <div className="macro-page-error" role="alert">
          <AlertTriangle aria-hidden="true" />
          <span>{displayedError}</span>
          <Button
            size="xs"
            type="button"
            variant="ghost"
            onClick={() => {
              setLocalError(null)
              clearError()
            }}
          >
            关闭
          </Button>
        </div>
      ) : null}

      <aside className="macro-dispatch-sidebar" aria-label="智能宏基础设置">
        <section className="macro-card macro-status-card">
          <div className="macro-status-card__icon" data-tone={status.tone}>
            <Activity aria-hidden="true" />
          </div>
          <div>
            <span className="macro-section-kicker">MACRO DISPATCH</span>
            <h2>{status.label}</h2>
            <p>{status.detail}</p>
          </div>
          <div className="macro-status-card__actions">
            <Button
              disabled={busy || (!state.config.settings.enabled && !state.targetReady)}
              type="button"
              variant={state.config.settings.enabled ? 'destructive' : 'default'}
              onClick={() => void handleToggleEnabled()}
            >
              {state.config.settings.enabled ? (
                <Pause aria-hidden="true" />
              ) : (
                <Play aria-hidden="true" />
              )}
              {state.config.settings.enabled ? '暂停智能宏' : '启用智能宏'}
            </Button>
            <Button
              disabled={busy || locked}
              type="button"
              variant="outline"
              onClick={() => {
                setSettingsDraft(state.config.settings)
                setSettingsOpen(true)
              }}
            >
              <Settings2 aria-hidden="true" />
              触发设置
            </Button>
          </div>
        </section>

        <section className="macro-card macro-target-card">
          <header>
            <div>
              <span className="macro-section-kicker">SHARED TARGET</span>
              <h3>共享游戏窗口</h3>
            </div>
            <span className="macro-shared-source-badge">左侧统一管理</span>
          </header>
          {state.target ? (
            <>
              <strong>{state.target.windowTitle || state.target.processName}</strong>
              <p>
                {state.target.processName} · {state.target.referenceWidth}×
                {state.target.referenceHeight}
              </p>
              <span className="macro-target-state" data-ready={state.targetReady}>
                {state.targetReady ? '目标与模板已就绪' : '目标已选择，模板或动作未完成'}
              </span>
            </>
          ) : (
            <div className="macro-empty-inline">
              <CircleOff aria-hidden="true" />
              <p>请先在共享捕获中选择游戏窗口并完成捕获预览。</p>
            </div>
          )}
          <dl className="macro-summary-list">
            <div>
              <dt>状态</dt>
              <dd>{state.config.states.length}/12</dd>
            </div>
            <div>
              <dt>分支</dt>
              <dd>{branchCount}</dd>
            </div>
            <div>
              <dt>触发</dt>
              <dd>{formatOptionalGesture(state.config.settings.triggerGesture)}</dd>
            </div>
            <div>
              <dt>前置动作</dt>
              <dd>{formatOptionalGesture(state.config.settings.preActionGesture)}</dd>
            </div>
            <div>
              <dt>启停热键</dt>
              <dd>{formatOptionalGesture(state.config.settings.toggleGesture)}</dd>
            </div>
          </dl>
        </section>

        <section className="macro-card macro-preview-card">
          <header>
            <div>
              <span className="macro-section-kicker">RECOGNITION AREA</span>
              <h3>智能宏识别区域</h3>
            </div>
          </header>
          <p className="macro-card-help">
            自动复用左侧共享捕获预览；区域独立于 Buff 监控，仅用于状态和分支模板匹配。
          </p>
          {activePreview ? (
            <>
              <RegionSelector
                imageUrl={activePreview.dataUrl}
                label="智能宏识别区域"
                value={searchRegion}
                onChange={handleSearchRegionChange}
                onRequestExpand={() => setSearchRegionEditorOpen(true)}
              />
            </>
          ) : (
            <div className="macro-preview-placeholder">
              <Images aria-hidden="true" />
              <strong>等待共享捕获预览</strong>
              <p>左侧完成共享捕获后，这里会自动显示相同画面。</p>
            </div>
          )}
        </section>

        <section className="macro-card macro-coordinate-card">
          <header>
            <div>
              <span className="macro-section-kicker">COORDINATE PICKER</span>
              <h3>坐标采集</h3>
            </div>
            <Crosshair aria-hidden="true" />
          </header>
          <p>
            在“编辑分支宏”弹窗中点击“采集坐标”，移动鼠标后按
            <strong> {formatOptionalGesture(state.config.settings.coordinateGesture)} </strong>
            记录当前屏幕坐标。
          </p>
        </section>

        <section className="macro-card macro-danger-card">
          <div>
            <strong>清空智能宏配置</strong>
            <p>删除全部状态、分支、模板、动作与热键设置，不影响 Buff 监控。</p>
          </div>
          <div className="macro-danger-card__actions">
            <Button
              disabled={busy || locked}
              type="button"
              variant="destructive"
              onClick={() => void handleReset()}
            >
              <Trash2 aria-hidden="true" />
              {resetConfirming ? '确认全部清空' : '清空全部配置'}
            </Button>
            {resetConfirming ? (
              <Button type="button" variant="outline" onClick={() => setResetConfirming(false)}>
                取消
              </Button>
            ) : null}
          </div>
        </section>
      </aside>

      <main className="macro-dispatch-dashboard">
        <section className="macro-card macro-last-match">
          <div>
            <span className="macro-section-kicker">LAST RESULT</span>
            <h3>{lastMatchLabel(state.lastMatch)}</h3>
            <p>{lastMatchDescription(state.lastMatch)}</p>
          </div>
          {state.lastMatch?.stateConfidence !== null &&
          state.lastMatch?.stateConfidence !== undefined ? (
            <div className="macro-confidence-stack">
              <span>STATE {percent(state.lastMatch.stateConfidence)}</span>
              {state.lastMatch.branchConfidence !== null ? (
                <span>BRANCH {percent(state.lastMatch.branchConfidence)}</span>
              ) : null}
            </div>
          ) : null}
        </section>

        <section className="macro-card macro-states-card">
          <header className="macro-states-card__header">
            <div>
              <span className="macro-section-kicker">STATE GRAPH</span>
              <h3>状态与分支</h3>
              <p>每次触发重新判定 state，仅执行唯一最佳匹配分支。</p>
            </div>
            <Button
              disabled={busy || locked || !searchRegion || state.config.states.length >= 12}
              type="button"
              onClick={openAddState}
            >
              <Plus aria-hidden="true" />
              添加状态
            </Button>
          </header>

          {state.config.states.length === 0 ? (
            <div className="macro-empty-state">
              <ScanSearch aria-hidden="true" />
              <strong>还没有状态</strong>
              <p>先捕获游戏预览和共享识别区域，再添加第一个 state 模板。</p>
            </div>
          ) : (
            <div className="macro-state-list">
              {state.config.states.map((stateConfig) => (
                <StateCard
                  key={stateConfig.id}
                  stateConfig={stateConfig}
                  disabled={busy || locked}
                  onAddBranch={() => openAddBranch(stateConfig.id)}
                  onEdit={() => openEditState(stateConfig)}
                  onDelete={() => void handleDeleteState(stateConfig)}
                  onEditBranch={(branch) => openEditBranch(stateConfig.id, branch)}
                  onDeleteBranch={(branch) => void handleDeleteBranch(stateConfig, branch)}
                />
              ))}
            </div>
          )}
        </section>

        <section className="macro-card macro-log-card">
          <header>
            <div>
              <span className="macro-section-kicker">EXECUTION LOG</span>
              <h3>运行日志</h3>
            </div>
            <span className="macro-count-badge">{state.logs.length}</span>
          </header>
          <div className="macro-log-list" aria-live="polite">
            {state.logs.length === 0 ? (
              <p className="macro-log-empty">启用智能宏后，匹配和动作结果会显示在这里。</p>
            ) : (
              state.logs.map((message, index) => (
                <p key={`${message}-${index}`} data-tone={logTone(message)}>
                  {message}
                </p>
              ))
            )}
          </div>
        </section>
      </main>

      <MacroStateDialog
        busy={busy}
        defaultThreshold={state.config.settings.threshold}
        getTemplate={getStateTemplate}
        open={stateDialogOpen}
        preview={activePreview}
        searchRegion={searchRegion}
        stateConfig={editingState}
        onCapturePreview={capturePreview}
        onOpenChange={setStateDialogOpen}
        onSave={saveState}
      />
      <MacroBranchDialog
        branch={editingBranch}
        busy={busy}
        defaultRestoreCursor={state.config.settings.restoreCursorDefault}
        getTemplate={getBranchTemplate}
        open={branchDialogOpen}
        preview={activePreview}
        searchRegion={searchRegion}
        stateId={branchStateId}
        onCapturePreview={capturePreview}
        onOpenChange={setBranchDialogOpen}
        onSave={handleSaveBranch}
        coordinateCaptureEnabled={Boolean(state.config.settings.coordinateGesture)}
        coordinateGestureLabel={formatOptionalGesture(state.config.settings.coordinateGesture)}
        coordinateCaptureBranchId={state.coordinateCaptureBranchId}
        onStartCoordinateCapture={startCoordinateCapture}
        onStopCoordinateCapture={stopCoordinateCapture}
      />

      {activePreview ? (
        <RegionEditorDialog
          description="框内拖动可整体移动，拖动四边或四角可精确调整智能宏识别范围。"
          imageUrl={activePreview.dataUrl}
          label="智能宏识别区域"
          open={searchRegionEditorOpen}
          title="精调智能宏识别区域"
          value={searchRegion}
          onApply={handleSearchRegionChange}
          onOpenChange={setSearchRegionEditorOpen}
        />
      ) : null}

      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent className="macro-settings-dialog">
          <DialogHeader>
            <DialogTitle>智能宏触发设置</DialogTitle>
            <DialogDescription>
              触发手势全局启动流程；先执行前置宏动作，等待指定时间后再识别游戏窗口。
            </DialogDescription>
          </DialogHeader>
          <div className="macro-settings-dialog__body">
            <GestureRecorder
              allowClear
              id="macro-trigger-gesture"
              label="触发手势"
              value={settingsDraft.triggerGesture}
              onChange={(triggerGesture) =>
                setSettingsDraft((current) => ({ ...current, triggerGesture }))
              }
            />
            <GestureRecorder
              allowClear
              id="macro-pre-action-gesture"
              label="前置宏动作"
              value={settingsDraft.preActionGesture}
              onChange={(preActionGesture) =>
                setSettingsDraft((current) => ({ ...current, preActionGesture }))
              }
            />
            <GestureRecorder
              allowClear
              id="macro-coordinate-gesture"
              label="坐标采集手势"
              value={settingsDraft.coordinateGesture}
              onChange={(coordinateGesture) =>
                setSettingsDraft((current) => ({ ...current, coordinateGesture }))
              }
            />
            <GestureRecorder
              allowClear
              id="macro-toggle-gesture"
              label="启停热键"
              value={settingsDraft.toggleGesture}
              onChange={(toggleGesture) =>
                setSettingsDraft((current) => ({ ...current, toggleGesture }))
              }
            />
            <div className="macro-settings-grid">
              <label>
                <span>前置动作后等待（毫秒）</span>
                <BoundedNumberInput
                  max={5000}
                  min={0}
                  value={settingsDraft.triggerDelayMs}
                  onValueChange={(value) =>
                    setSettingsDraft((current) => ({
                      ...current,
                      triggerDelayMs: value
                    }))
                  }
                />
              </label>
              <label>
                <span>新状态默认阈值（%）</span>
                <BoundedNumberInput
                  max={99}
                  min={50}
                  value={Math.round(settingsDraft.threshold * 100)}
                  onValueChange={(value) =>
                    setSettingsDraft((current) => ({
                      ...current,
                      threshold: value / 100
                    }))
                  }
                />
              </label>
              <label>
                <span>歧义安全差（%）</span>
                <BoundedNumberInput
                  max={25}
                  min={0}
                  value={Math.round(settingsDraft.ambiguityMargin * 100)}
                  onValueChange={(value) =>
                    setSettingsDraft((current) => ({
                      ...current,
                      ambiguityMargin: value / 100
                    }))
                  }
                />
              </label>
              <label className="macro-inline-check" htmlFor="macro-restore-default">
                <Checkbox
                  id="macro-restore-default"
                  checked={settingsDraft.restoreCursorDefault}
                  onCheckedChange={(checked) =>
                    setSettingsDraft((current) => ({
                      ...current,
                      restoreCursorDefault: checked === true
                    }))
                  }
                />
                新分支默认恢复光标
              </label>
            </div>
            {state.hotkeyErrors.length > 0 ? (
              <div className="macro-error-summary" role="alert">
                {state.hotkeyErrors.join('；')}
              </div>
            ) : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setSettingsOpen(false)}>
              取消
            </Button>
            <Button disabled={busy} type="button" onClick={() => void handleSaveSettings()}>
              <Save aria-hidden="true" />
              保存设置
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

type StateCardProps = {
  stateConfig: MacroDispatchStateConfig
  disabled: boolean
  onAddBranch: () => void
  onEdit: () => void
  onDelete: () => void
  onEditBranch: (branch: MacroDispatchBranch) => void
  onDeleteBranch: (branch: MacroDispatchBranch) => void
}

function StateCard({
  stateConfig,
  disabled,
  onAddBranch,
  onEdit,
  onDelete,
  onEditBranch,
  onDeleteBranch
}: StateCardProps) {
  return (
    <article className="macro-state-card" data-enabled={stateConfig.enabled}>
      <header>
        <div className="macro-state-card__identity">
          <span className="macro-state-index">
            {stateConfig.enabled ? (
              <CheckCircle2 aria-hidden="true" />
            ) : (
              <CircleOff aria-hidden="true" />
            )}
          </span>
          <div>
            <h4>{stateConfig.name}</h4>
            <p>
              {stateConfig.template ? '状态模板已配置' : '缺少状态模板'} ·{' '}
              {stateConfig.matchMode === 'brightText' ? '亮色文字' : '像素图标'} ·{' '}
              {Math.round(stateConfig.threshold * 100)}% · {stateConfig.branches.length}/16 分支
            </p>
          </div>
        </div>
        <div className="macro-card-actions">
          <Button
            disabled={disabled || stateConfig.branches.length >= 16}
            size="compact"
            type="button"
            variant="outline"
            onClick={onAddBranch}
          >
            <Plus aria-hidden="true" />
            添加分支
          </Button>
          <Button disabled={disabled} size="compact" type="button" variant="ghost" onClick={onEdit}>
            编辑
          </Button>
          <Button
            aria-label={`删除状态 ${stateConfig.name}`}
            disabled={disabled}
            size="icon-compact"
            type="button"
            variant="ghost"
            onClick={onDelete}
          >
            <Trash2 aria-hidden="true" />
          </Button>
        </div>
      </header>
      {stateConfig.branches.length === 0 ? (
        <div className="macro-branch-empty">此状态还没有分支，添加至少一个分支后才能启用。</div>
      ) : (
        <div className="macro-branch-list">
          {stateConfig.branches.map((branch) => {
            const enabledActions = branch.actions.filter((action) => action.enabled).length
            return (
              <div className="macro-branch-row" data-enabled={branch.enabled} key={branch.id}>
                <div>
                  <strong>{branch.name}</strong>
                  <p>
                    {branch.template ? '模板已配置' : '缺少模板'} · {enabledActions}/
                    {branch.actions.length} 个动作 ·{' '}
                    {branch.restoreCursor ? '恢复光标' : '保留光标位置'}
                  </p>
                </div>
                <div className="macro-card-actions">
                  <Button
                    disabled={disabled}
                    size="compact"
                    type="button"
                    variant="ghost"
                    onClick={() => onEditBranch(branch)}
                  >
                    <Keyboard aria-hidden="true" />
                    编辑动作
                  </Button>
                  <Button
                    aria-label={`删除分支 ${branch.name}`}
                    disabled={disabled}
                    size="icon-compact"
                    type="button"
                    variant="ghost"
                    onClick={() => onDeleteBranch(branch)}
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </article>
  )
}

function statusFor(
  activity: MacroDispatchController['state']['activity'],
  enabled: boolean
): { label: string; detail: string; tone: string } {
  if (activity === 'capturing') {
    return {
      label: '等待识别界面',
      detail: '正在准备识别配置，并按前置动作后的等待时间抓取最新画面。',
      tone: 'pending'
    }
  }
  if (activity === 'matching') {
    return { label: '单帧识别中', detail: '正在匹配状态与当前状态下的分支模板。', tone: 'pending' }
  }
  if (activity === 'executing') {
    return { label: '宏执行中', detail: '动作序列正在运行；重复触发会被忽略。', tone: 'active' }
  }
  if (activity === 'error') {
    return {
      label: '需要检查',
      detail: '最近一次触发或配置操作失败，请查看错误与日志。',
      tone: 'error'
    }
  }
  if (enabled) {
    return {
      label: '等待触发',
      detail: '智能宏已启用，触发手势与 Buff 监控可同时运行。',
      tone: 'active'
    }
  }
  return { label: '已暂停', detail: '完成配置后启用智能宏，触发键才会执行识别。', tone: 'idle' }
}

function lastMatchLabel(result: MacroDispatchController['state']['lastMatch']): string {
  if (!result) return '尚无识别结果'
  const labels = {
    matched: '匹配成功',
    stateMiss: '未匹配到状态',
    branchMiss: '未匹配到分支',
    ambiguousState: '状态模板存在歧义',
    ambiguousBranch: '分支模板存在歧义',
    targetUnavailable: '目标窗口不可用',
    error: '识别或执行失败'
  } as const
  return labels[result.outcome]
}

function lastMatchDescription(result: MacroDispatchController['state']['lastMatch']): string {
  if (!result) return '启用后按触发手势，等待界面出现即可开始识别。'
  if (result.stateName) {
    return result.branchName
      ? `${result.stateName} → ${result.branchName}`
      : `${result.stateName} 已命中，但没有可执行分支。`
  }
  return '本次没有执行宏，详细信息可在下方日志中查看。'
}

function percent(value: number | null): string {
  return value === null ? '--' : `${(value * 100).toFixed(1)}%`
}

function formatOptionalGesture(gesture: MacroInputGesture | null): string {
  return gesture ? formatGesture(gesture) : '未设置'
}

function BoundedNumberInput({
  max,
  min,
  onValueChange,
  value
}: {
  max: number
  min: number
  onValueChange: (value: number) => void
  value: number
}) {
  const [draft, setDraft] = useState(String(value))
  const [focused, setFocused] = useState(false)

  useEffect(() => {
    if (!focused) setDraft(String(value))
  }, [focused, value])

  function commit(): void {
    const parsed = Number(draft)
    if (!Number.isFinite(parsed)) {
      setDraft(String(value))
      return
    }
    const next = Math.min(max, Math.max(min, Math.round(parsed)))
    setDraft(String(next))
    onValueChange(next)
  }

  return (
    <Input
      max={max}
      min={min}
      step={1}
      type="number"
      value={draft}
      onBlur={() => {
        setFocused(false)
        commit()
      }}
      onChange={(event) => setDraft(event.target.value)}
      onFocus={() => setFocused(true)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault()
          event.currentTarget.blur()
        }
      }}
    />
  )
}

function isActivityBusy(activity: MacroDispatchController['state']['activity']): boolean {
  return activity === 'capturing' || activity === 'matching' || activity === 'executing'
}

function logTone(message: string): 'normal' | 'success' | 'warning' | 'error' {
  if (message.includes('失败') || message.includes('错误')) return 'error'
  if (message.includes('拒绝') || message.includes('忽略') || message.includes('未匹配')) {
    return 'warning'
  }
  if (message.includes('完成') || message.includes('命中') || message.includes('启用')) {
    return 'success'
  }
  return 'normal'
}

function toMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason)
}
