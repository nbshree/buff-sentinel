import {
  ArrowDown,
  ArrowUp,
  Crosshair,
  ImagePlus,
  Keyboard,
  MousePointer2,
  Plus,
  ScanLine,
  Square,
  Trash2
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '../../components/ui/select'
import type {
  BuffCapturePreview,
  BuffTemplatePreview,
  MacroAction,
  MacroActionKind,
  MacroDispatchBranch,
  MacroInputModifier,
  MacroMouseButton,
  NormalizedRect,
  SaveMacroDispatchBranchRequest
} from '../../lib/buff-sentinel-api'
import {
  createMaskHistory,
  MaskEditor,
  type MaskEditorHandle,
  type MaskHistory
} from '../buff-assistant/MaskEditor'
import { MaskEditorDialog } from '../buff-assistant/MaskEditorDialog'
import { RegionEditorDialog } from '../buff-assistant/RegionEditorDialog'
import { RegionSelector } from '../buff-assistant/RegionSelector'
import { cropImageDataUrl } from './MacroStateDialog'

type MacroBranchDialogProps = {
  open: boolean
  stateId: string
  branch: MacroDispatchBranch | null
  preview: BuffCapturePreview | null
  searchRegion: NormalizedRect | null
  defaultRestoreCursor: boolean
  busy: boolean
  onOpenChange: (open: boolean) => void
  onCapturePreview: () => Promise<BuffCapturePreview>
  getTemplate: (stateId: string, branchId: string) => Promise<BuffTemplatePreview>
  onSave: (request: SaveMacroDispatchBranchRequest) => Promise<unknown>
  coordinateGestureLabel: string
  coordinateCaptureEnabled?: boolean
  coordinateCaptureBranchId: string | null
  onStartCoordinateCapture: (stateId: string, branchId: string) => Promise<unknown>
  onStopCoordinateCapture: () => Promise<unknown>
}

export function MacroBranchDialog({
  open,
  stateId,
  branch,
  preview,
  searchRegion,
  defaultRestoreCursor,
  busy,
  onOpenChange,
  onCapturePreview,
  getTemplate,
  onSave,
  coordinateGestureLabel,
  coordinateCaptureEnabled = true,
  coordinateCaptureBranchId,
  onStartCoordinateCapture,
  onStopCoordinateCapture
}: MacroBranchDialogProps) {
  const [name, setName] = useState('')
  const [enabled, setEnabled] = useState(true)
  const [restoreCursor, setRestoreCursor] = useState(defaultRestoreCursor)
  const [source, setSource] = useState<string | null>(null)
  const [crop, setCrop] = useState<NormalizedRect | null>(null)
  const [maskHistory, setMaskHistory] = useState<MaskHistory>(() => createMaskHistory())
  const [maskChanged, setMaskChanged] = useState(false)
  const [maskExpandOpen, setMaskExpandOpen] = useState(false)
  const [templateCropEditorOpen, setTemplateCropEditorOpen] = useState(false)
  const [templateChanged, setTemplateChanged] = useState(false)
  const [actions, setActions] = useState<MacroAction[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [draftBranchId, setDraftBranchId] = useState(createDraftBranchId)
  const maskRef = useRef<MaskEditorHandle>(null)
  const initializedSessionRef = useRef<string | null>(null)
  const captureOwnerRef = useRef(false)
  const stoppingForeignBranchRef = useRef<string | null>(null)

  useEffect(() => {
    if (!open) {
      initializedSessionRef.current = null
      return
    }
    const sessionKey = `${stateId}:${branch?.id ?? 'new-branch'}`
    if (initializedSessionRef.current === sessionKey) return
    initializedSessionRef.current = sessionKey
    if (!branch) setDraftBranchId(createDraftBranchId())
    setName(branch?.name ?? '')
    setEnabled(branch?.enabled ?? true)
    setRestoreCursor(branch?.restoreCursor ?? defaultRestoreCursor)
    setActions(branch?.actions ?? [])
    setCrop(null)
    setMaskHistory(createMaskHistory())
    setMaskChanged(false)
    setMaskExpandOpen(false)
    setTemplateCropEditorOpen(false)
    setTemplateChanged(false)
    setError(null)
    setLoading(false)

    if (branch?.template) {
      setLoading(true)
      void getTemplate(stateId, branch.id)
        .then((template) => {
          setSource(template.sourceDataUrl ?? template.imageDataUrl)
          setCrop(template.crop ?? { x: 0, y: 0, width: 1, height: 1 })
          setMaskHistory(createMaskHistory(template.maskDataUrl))
          setMaskChanged(false)
        })
        .catch((reason: unknown) => setError(toMessage(reason)))
        .finally(() => setLoading(false))
      return
    }
    if (preview && searchRegion) {
      void cropImageDataUrl(preview.dataUrl, searchRegion)
        .then(setSource)
        .catch((reason: unknown) => setError(toMessage(reason)))
      return
    }
    setSource(null)
  }, [branch, defaultRestoreCursor, getTemplate, open, preview, searchRegion, stateId])

  useEffect(() => {
    if (open && branch) setActions(branch.actions)
  }, [branch, open])

  const activeBranchId = branch?.id ?? draftBranchId
  const capturingCoordinates = coordinateCaptureBranchId === activeBranchId
  captureOwnerRef.current = capturingCoordinates

  async function capturePreview(): Promise<void> {
    setError(null)
    try {
      const result = await onCapturePreview()
      if (!searchRegion) {
        setError('请先在页面左侧框选共享识别区域')
        return
      }
      setSource(await cropImageDataUrl(result.dataUrl, searchRegion))
      setCrop(null)
      setMaskHistory(createMaskHistory())
      setMaskChanged(false)
      setTemplateChanged(true)
    } catch (reason) {
      setError(toMessage(reason))
    }
  }

  useEffect(() => {
    if (!open || !coordinateCaptureBranchId || coordinateCaptureBranchId === activeBranchId) {
      stoppingForeignBranchRef.current = null
      return
    }
    if (stoppingForeignBranchRef.current === coordinateCaptureBranchId) return
    stoppingForeignBranchRef.current = coordinateCaptureBranchId
    void onStopCoordinateCapture()
      .catch((reason: unknown) => setError(toMessage(reason)))
      .finally(() => {
        stoppingForeignBranchRef.current = null
      })
  }, [activeBranchId, coordinateCaptureBranchId, onStopCoordinateCapture, open])

  useEffect(
    () => () => {
      if (!captureOwnerRef.current) return
      captureOwnerRef.current = false
      void onStopCoordinateCapture().catch(() => undefined)
    },
    [onStopCoordinateCapture]
  )

  useEffect(() => {
    if (open || !captureOwnerRef.current) return
    captureOwnerRef.current = false
    void onStopCoordinateCapture().catch(() => undefined)
  }, [onStopCoordinateCapture, open])

  async function save(): Promise<void> {
    if (capturingCoordinates) {
      try {
        await onStopCoordinateCapture()
      } catch (reason) {
        setError(toMessage(reason))
        return
      }
    }
    await persistBranch(true)
  }

  async function persistBranch(closeAfterSave: boolean): Promise<boolean> {
    setError(null)
    const trimmed = name.trim()
    if (!trimmed) {
      setError('请输入分支名称')
      return false
    }
    if (!branch && !crop) {
      setError('请先框选分支识别模板')
      return false
    }
    try {
      const maskDataUrl =
        templateChanged || maskChanged ? maskRef.current?.getMaskDataUrl() : undefined
      await onSave({
        stateId,
        branchId: activeBranchId,
        name: trimmed,
        enabled,
        restoreCursor,
        searchRegion,
        crop: templateChanged ? crop : null,
        maskDataUrl,
        actions
      })
      if (closeAfterSave) onOpenChange(false)
      return true
    } catch (reason) {
      setError(toMessage(reason))
      return false
    }
  }

  async function saveAndStartCoordinateCapture(): Promise<void> {
    if (!coordinateCaptureEnabled) {
      setError('请先在触发设置中配置坐标采集手势')
      return
    }
    if (coordinateCaptureBranchId === activeBranchId) {
      try {
        await onStopCoordinateCapture()
      } catch (reason) {
        setError(toMessage(reason))
      }
      return
    }
    if (!(await persistBranch(false))) return
    try {
      await onStartCoordinateCapture(stateId, activeBranchId)
    } catch (reason) {
      setError(toMessage(reason))
    }
  }

  function addAction(kind: MacroActionKind['type']): void {
    setActions((current) => [...current, createDefaultAction(kind)])
  }

  function updateAction(id: string, patch: Partial<MacroAction>): void {
    setActions((current) =>
      current.map((action) => (action.id === id ? { ...action, ...patch } : action))
    )
  }

  function updateActionKind(id: string, type: MacroActionKind['type']): void {
    setActions((current) =>
      current.map((action) =>
        action.id === id ? { ...action, action: createDefaultAction(type).action } : action
      )
    )
  }

  function moveAction(index: number, direction: -1 | 1): void {
    setActions((current) => {
      const target = index + direction
      if (target < 0 || target >= current.length) return current
      const next = [...current]
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
  }

  const hasEnabledAction = actions.some((action) => action.enabled)

  function handleOpenChange(nextOpen: boolean): void {
    if (nextOpen) {
      onOpenChange(true)
      return
    }
    if (!capturingCoordinates) {
      captureOwnerRef.current = false
      onOpenChange(false)
      return
    }
    void onStopCoordinateCapture()
      .then(() => {
        captureOwnerRef.current = false
        onOpenChange(false)
      })
      .catch((reason: unknown) => setError(toMessage(reason)))
  }

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className="macro-branch-dialog">
          <DialogHeader>
            <DialogTitle>{branch ? '编辑分支宏' : '添加分支宏'}</DialogTitle>
            <DialogDescription>
              只有当前状态胜出后才会匹配其分支；识别模式与阈值继承所属状态，动作按顺序执行。
            </DialogDescription>
          </DialogHeader>

          <div className="macro-branch-dialog__body">
            {error ? (
              <div className="macro-error-summary" role="alert" tabIndex={-1}>
                {error}
              </div>
            ) : null}
            <section className="macro-dialog-section">
              <div className="macro-form-grid">
                <label>
                  <span>分支名称</span>
                  <Input
                    maxLength={30}
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                  />
                </label>
                <label className="macro-inline-check" htmlFor="macro-branch-enabled">
                  <Checkbox
                    id="macro-branch-enabled"
                    checked={enabled}
                    onCheckedChange={(checked) => setEnabled(checked === true)}
                  />
                  启用分支
                </label>
                <label className="macro-inline-check" htmlFor="macro-branch-restore-cursor">
                  <Checkbox
                    id="macro-branch-restore-cursor"
                    checked={restoreCursor}
                    onCheckedChange={(checked) => setRestoreCursor(checked === true)}
                  />
                  执行后恢复光标
                </label>
              </div>
            </section>

            <section className="macro-dialog-section">
              <div className="macro-template-editor__heading">
                <div>
                  <strong>分支识别模板</strong>
                  <p>框选只在目标分支出现时显示、且能稳定识别的区域。</p>
                </div>
                <Button
                  disabled={busy || loading}
                  type="button"
                  variant="outline"
                  onClick={() => void capturePreview()}
                >
                  <ScanLine aria-hidden="true" />
                  {branch ? '从当前区域刷新模板' : '捕获预览'}
                </Button>
              </div>
              {loading ? (
                <div className="macro-editor-placeholder" role="status">
                  正在读取已保存模板…
                </div>
              ) : source && searchRegion ? (
                <RegionSelector
                  imageUrl={source}
                  label="分支模板区域"
                  value={crop}
                  onChange={(nextCrop) => {
                    setCrop(nextCrop)
                    setTemplateChanged(true)
                    setMaskHistory(createMaskHistory())
                    setMaskChanged(false)
                  }}
                  onRequestExpand={() => setTemplateCropEditorOpen(true)}
                />
              ) : (
                <div className="macro-editor-placeholder">
                  <ImagePlus aria-hidden="true" />
                  <span>先捕获预览，再在当前搜索区域内框选分支模板。</span>
                </div>
              )}
              {source && crop ? (
                <MaskEditor
                  ref={maskRef}
                  crop={crop}
                  imageUrl={source}
                  value={maskHistory}
                  onRequestExpand={() => setMaskExpandOpen(true)}
                  onChange={(history) => {
                    setMaskHistory(history)
                    setMaskChanged(true)
                  }}
                />
              ) : null}
            </section>

            <section className="macro-dialog-section macro-action-editor">
              <div className="macro-template-editor__heading">
                <div>
                  <strong>执行动作</strong>
                  <p>
                    坐标点击按屏幕像素保存。未启用动作时分支不可执行。
                  </p>
                </div>
                <span className="macro-count-badge">{actions.length}/64</span>
              </div>
              <div className="macro-action-toolbar" aria-label="添加动作">
                <Button
                  disabled={busy || loading || !coordinateCaptureEnabled || (!branch && !crop)}
                  type="button"
                  variant={capturingCoordinates ? 'destructive' : 'outline'}
                  onClick={() => void saveAndStartCoordinateCapture()}
                >
                  {capturingCoordinates ? (
                    <Square aria-hidden="true" />
                  ) : (
                    <Crosshair aria-hidden="true" />
                  )}
                  {capturingCoordinates ? '停止采集坐标' : '采集坐标'}
                </Button>
                <Button type="button" variant="outline" onClick={() => addAction('click')}>
                  <MousePointer2 aria-hidden="true" />
                  坐标点击
                </Button>
                <Button type="button" variant="outline" onClick={() => addAction('mouseButton')}>
                  <MousePointer2 aria-hidden="true" />
                  当前鼠标键
                </Button>
                <Button type="button" variant="outline" onClick={() => addAction('key')}>
                  <Keyboard aria-hidden="true" />
                  键盘按键
                </Button>
                <Button type="button" variant="outline" onClick={() => addAction('wait')}>
                  <Plus aria-hidden="true" />
                  等待
                </Button>
              </div>
              {actions.length === 0 ? (
                <div className="macro-editor-placeholder">
                  {branch
                    ? '可在分支卡片或这里启动坐标采集。'
                    : '新建分支会先保存当前配置，再进入坐标采集。'}
                </div>
              ) : (
                <div className="macro-action-list">
                  {actions.map((action, index) => (
                    <ActionEditorRow
                      key={action.id}
                      action={action}
                      index={index}
                      total={actions.length}
                      onChange={(patch) => updateAction(action.id, patch)}
                      onKindChange={(type) => updateActionKind(action.id, type)}
                      onMove={(direction) => moveAction(index, direction)}
                      onRemove={() =>
                        setActions((current) => current.filter((item) => item.id !== action.id))
                      }
                    />
                  ))}
                </div>
              )}
              {!hasEnabledAction ? (
                <p className="macro-field-error">当前没有启用动作，保存后该分支仍不可执行。</p>
              ) : null}
              <p className="macro-card-help">
                点击“采集坐标”后弹窗保持打开；移动鼠标并按 {coordinateGestureLabel}
                ，当前屏幕坐标会追加为一个点击动作。
              </p>
            </section>
          </div>

          <DialogFooter>
            <Button
              disabled={busy}
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              取消
            </Button>
            <Button disabled={busy} type="button" onClick={() => void save()}>
              {branch ? '保存分支' : '添加分支'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {source ? (
        <RegionEditorDialog
          description="框内拖动可整体移动，拖动四边或四角可精确调整分支模板范围。"
          imageUrl={source}
          label="分支模板区域"
          open={templateCropEditorOpen}
          title="精调分支模板"
          value={crop}
          warning={
            maskHistory.present.length > 0 || maskHistory.baseMaskDataUrl
              ? '应用新的模板范围后，将清空已涂抹的忽略区域。'
              : undefined
          }
          onApply={(nextCrop) => {
            setCrop(nextCrop)
            setTemplateChanged(true)
            setMaskHistory(createMaskHistory())
            setMaskChanged(false)
          }}
          onOpenChange={setTemplateCropEditorOpen}
        />
      ) : null}
      {source && crop ? (
        <MaskEditorDialog
          crop={crop}
          imageUrl={source}
          open={maskExpandOpen}
          value={maskHistory}
          onApply={(history) => {
            setMaskHistory(history)
            setMaskChanged(true)
          }}
          onOpenChange={setMaskExpandOpen}
        />
      ) : null}
    </>
  )
}

type ActionEditorRowProps = {
  action: MacroAction
  index: number
  total: number
  onChange: (patch: Partial<MacroAction>) => void
  onKindChange: (type: MacroActionKind['type']) => void
  onMove: (direction: -1 | 1) => void
  onRemove: () => void
}

function ActionEditorRow({
  action,
  index,
  total,
  onChange,
  onKindChange,
  onMove,
  onRemove
}: ActionEditorRowProps) {
  return (
    <article className="macro-action-row" data-type={action.action.type}>
      <header>
        <label className="macro-inline-check" htmlFor={`${action.id}-enabled`}>
          <Checkbox
            id={`${action.id}-enabled`}
            checked={action.enabled}
            onCheckedChange={(checked) => onChange({ enabled: checked === true })}
          />
          步骤 {index + 1}
        </label>
        <Select
          value={action.action.type}
          onValueChange={(value) => onKindChange(value as MacroActionKind['type'])}
        >
          <SelectTrigger aria-label={`步骤 ${index + 1} 类型`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="click">坐标点击</SelectItem>
            <SelectItem value="move">移动鼠标</SelectItem>
            <SelectItem value="mouseButton">当前鼠标键</SelectItem>
            <SelectItem value="key">键盘按键</SelectItem>
            <SelectItem value="wait">等待</SelectItem>
          </SelectContent>
        </Select>
        <div className="macro-action-row__buttons">
          <Button
            aria-label={`上移步骤 ${index + 1}`}
            disabled={index === 0}
            size="icon-compact"
            type="button"
            variant="ghost"
            onClick={() => onMove(-1)}
          >
            <ArrowUp aria-hidden="true" />
          </Button>
          <Button
            aria-label={`下移步骤 ${index + 1}`}
            disabled={index === total - 1}
            size="icon-compact"
            type="button"
            variant="ghost"
            onClick={() => onMove(1)}
          >
            <ArrowDown aria-hidden="true" />
          </Button>
          <Button
            aria-label={`删除步骤 ${index + 1}`}
            size="icon-compact"
            type="button"
            variant="ghost"
            onClick={onRemove}
          >
            <Trash2 aria-hidden="true" />
          </Button>
        </div>
      </header>
      <ActionFields action={action} onChange={onChange} />
      <label className="macro-action-delay">
        <span>后置延时（毫秒）</span>
        <Input
          max={10000}
          min={0}
          type="number"
          value={action.delayAfterMs}
          onChange={(event) =>
            onChange({ delayAfterMs: Math.max(0, Number(event.target.value) || 0) })
          }
        />
      </label>
    </article>
  )
}

function ActionFields({
  action,
  onChange
}: {
  action: MacroAction
  onChange: (patch: Partial<MacroAction>) => void
}) {
  const value = action.action
  if (value.type === 'click') {
    return (
      <div className="macro-action-fields">
        <CoordinateField
          x={value.x}
          y={value.y}
          onChange={(x, y) => onChange({ action: { ...value, x, y } })}
        />
        <MouseButtonField
          value={value.button}
          onChange={(button) => onChange({ action: { ...value, button } })}
        />
        <label>
          <span>点击次数</span>
          <Select
            value={String(value.clickCount)}
            onValueChange={(next) => onChange({ action: { ...value, clickCount: Number(next) } })}
          >
            <SelectTrigger aria-label="点击次数">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="1">单击</SelectItem>
              <SelectItem value="2">双击</SelectItem>
            </SelectContent>
          </Select>
        </label>
      </div>
    )
  }
  if (value.type === 'move') {
    return (
      <CoordinateField
        x={value.x}
        y={value.y}
        onChange={(x, y) => onChange({ action: { ...value, x, y } })}
      />
    )
  }
  if (value.type === 'mouseButton') {
    return (
      <MouseButtonField
        value={value.button}
        onChange={(button) => onChange({ action: { ...value, button } })}
      />
    )
  }
  if (value.type === 'key') {
    return (
      <div className="macro-action-fields">
        <label>
          <span>按键</span>
          <Input
            maxLength={20}
            value={value.key}
            onChange={(event) => onChange({ action: { ...value, key: event.target.value } })}
          />
        </label>
        <ModifierChecks
          value={value.modifiers}
          onChange={(modifiers) => onChange({ action: { ...value, modifiers } })}
        />
      </div>
    )
  }
  return (
    <label className="macro-action-wait-field">
      <span>等待时长（毫秒）</span>
      <Input
        max={60000}
        min={1}
        type="number"
        value={value.durationMs}
        onChange={(event) =>
          onChange({
            action: {
              ...value,
              durationMs: Math.max(1, Number(event.target.value) || 1)
            }
          })
        }
      />
    </label>
  )
}

function CoordinateField({
  x,
  y,
  onChange
}: {
  x: number
  y: number
  onChange: (x: number, y: number) => void
}) {
  return (
    <div className="macro-coordinate-fields">
      <label>
        <span>屏幕 X</span>
        <Input
          max={100000}
          min={-100000}
          step={1}
          type="number"
          value={Math.round(x)}
          onChange={(event) =>
            onChange(clampScreenCoordinate(event.target.value), Math.round(y))
          }
        />
      </label>
      <label>
        <span>屏幕 Y</span>
        <Input
          max={100000}
          min={-100000}
          step={1}
          type="number"
          value={Math.round(y)}
          onChange={(event) =>
            onChange(Math.round(x), clampScreenCoordinate(event.target.value))
          }
        />
      </label>
    </div>
  )
}

function MouseButtonField({
  value,
  onChange
}: {
  value: MacroMouseButton
  onChange: (button: MacroMouseButton) => void
}) {
  return (
    <label>
      <span>鼠标键</span>
      <Select value={value} onValueChange={(next) => onChange(next as MacroMouseButton)}>
        <SelectTrigger aria-label="鼠标按键">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="left">左键</SelectItem>
          <SelectItem value="right">右键</SelectItem>
          <SelectItem value="middle">中键</SelectItem>
          <SelectItem value="x1">侧键 1</SelectItem>
          <SelectItem value="x2">侧键 2</SelectItem>
        </SelectContent>
      </Select>
    </label>
  )
}

function ModifierChecks({
  value,
  onChange
}: {
  value: MacroInputModifier[]
  onChange: (modifiers: MacroInputModifier[]) => void
}) {
  return (
    <div className="macro-modifier-checks" aria-label="按键修饰符">
      {(['control', 'alt', 'shift'] as const).map((modifier) => (
        <label className="macro-inline-check" key={modifier}>
          <Checkbox
            checked={value.includes(modifier)}
            onCheckedChange={(checked) =>
              onChange(
                checked === true
                  ? [...value, modifier].filter(
                      (item, index, items) => items.indexOf(item) === index
                    )
                  : value.filter((item) => item !== modifier)
              )
            }
          />
          {modifier === 'control' ? 'Ctrl' : modifier === 'alt' ? 'Alt' : 'Shift'}
        </label>
      ))}
    </div>
  )
}

function createDraftBranchId(): string {
  const suffix =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  return `branch-${suffix}`
}

function createDefaultAction(type: MacroActionKind['type']): MacroAction {
  const id = `action-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  const action: MacroActionKind =
    type === 'click'
      ? {
          type,
          x: 0,
          y: 0,
          button: 'left',
          clickCount: 1
        }
      : type === 'move'
        ? { type, x: 0.5, y: 0.5 }
        : type === 'mouseButton'
          ? { type, button: 'middle' }
          : type === 'key'
            ? { type, key: 'Esc', modifiers: [] }
            : { type: 'wait', durationMs: 300 }
  return { id, enabled: true, delayAfterMs: 200, action }
}

function clampScreenCoordinate(value: string): number {
  return Math.round(Math.min(100000, Math.max(-100000, Number(value) || 0)))
}

function toMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason)
}
