import { ImagePlus, ScanLine } from 'lucide-react'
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
  MacroDispatchStateConfig,
  MacroMatchMode,
  NormalizedRect,
  SaveMacroDispatchStateRequest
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

type MacroStateDialogProps = {
  open: boolean
  stateConfig: MacroDispatchStateConfig | null
  preview: BuffCapturePreview | null
  searchRegion: NormalizedRect | null
  defaultThreshold: number
  busy: boolean
  onOpenChange: (open: boolean) => void
  onCapturePreview: () => Promise<BuffCapturePreview>
  getTemplate: (stateId: string) => Promise<BuffTemplatePreview>
  onSave: (request: SaveMacroDispatchStateRequest) => Promise<unknown>
}

export function MacroStateDialog({
  open,
  stateConfig,
  preview,
  searchRegion,
  defaultThreshold,
  busy,
  onOpenChange,
  onCapturePreview,
  getTemplate,
  onSave
}: MacroStateDialogProps) {
  const [name, setName] = useState('')
  const [enabled, setEnabled] = useState(true)
  const [matchMode, setMatchMode] = useState<MacroMatchMode>('pixel')
  const [threshold, setThreshold] = useState(defaultThreshold)
  const [source, setSource] = useState<string | null>(null)
  const [crop, setCrop] = useState<NormalizedRect | null>(null)
  const [maskHistory, setMaskHistory] = useState<MaskHistory>(() => createMaskHistory())
  const [maskChanged, setMaskChanged] = useState(false)
  const [maskExpandOpen, setMaskExpandOpen] = useState(false)
  const [templateCropEditorOpen, setTemplateCropEditorOpen] = useState(false)
  const [templateChanged, setTemplateChanged] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const maskRef = useRef<MaskEditorHandle>(null)
  const initializedSessionRef = useRef<string | null>(null)

  useEffect(() => {
    if (!open) {
      initializedSessionRef.current = null
      return
    }
    const sessionKey = stateConfig?.id ?? 'new-state'
    if (initializedSessionRef.current === sessionKey) return
    initializedSessionRef.current = sessionKey
    setName(stateConfig?.name ?? `状态 ${Date.now().toString().slice(-3)}`)
    setEnabled(stateConfig?.enabled ?? true)
    setMatchMode(stateConfig?.matchMode ?? 'pixel')
    setThreshold(stateConfig?.threshold ?? defaultThreshold)
    setCrop(null)
    setMaskHistory(createMaskHistory())
    setMaskChanged(false)
    setMaskExpandOpen(false)
    setTemplateCropEditorOpen(false)
    setTemplateChanged(false)
    setError(null)
    setLoading(false)

    if (stateConfig?.template) {
      setLoading(true)
      void getTemplate(stateConfig.id)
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
  }, [defaultThreshold, getTemplate, open, preview, searchRegion, stateConfig])

  function changeMatchMode(nextMode: MacroMatchMode): void {
    const nextThreshold =
      nextMode === 'brightText' && threshold === 0.95
        ? 0.84
        : nextMode === 'pixel' && threshold === 0.84
          ? 0.95
          : threshold
    setMatchMode(nextMode)
    setThreshold(nextThreshold)
  }

  async function capturePreview(): Promise<void> {
    setError(null)
    try {
      const result = await onCapturePreview()
      if (!searchRegion) {
        setError('请先在智能宏页面框选识别区域')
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

  async function save(): Promise<void> {
    setError(null)
    const trimmed = name.trim()
    if (!trimmed) {
      setError('请输入状态名称')
      return
    }
    if (!stateConfig && !crop) {
      setError('请先框选状态识别模板')
      return
    }
    try {
      const maskDataUrl =
        templateChanged || maskChanged ? maskRef.current?.getMaskDataUrl() : undefined
      await onSave({
        stateId: stateConfig?.id ?? null,
        name: trimmed,
        enabled,
        matchMode,
        threshold,
        searchRegion,
        crop: templateChanged ? crop : null,
        maskDataUrl
      })
      onOpenChange(false)
    } catch (reason) {
      setError(toMessage(reason))
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="macro-editor-dialog">
          <DialogHeader>
            <DialogTitle>{stateConfig ? '编辑状态' : '添加状态'}</DialogTitle>
            <DialogDescription>
              状态模板决定本次触发属于哪一组分支；识别模式与阈值只作用于当前状态及其分支。
            </DialogDescription>
          </DialogHeader>

          <div className="macro-editor-dialog__body">
            {error ? (
              <div className="macro-error-summary" role="alert" tabIndex={-1}>
                {error}
              </div>
            ) : null}
            <div className="macro-form-row">
              <label htmlFor="macro-state-name">状态名称</label>
              <Input
                id="macro-state-name"
                maxLength={30}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
              <label className="macro-inline-check" htmlFor="macro-state-enabled">
                <Checkbox
                  id="macro-state-enabled"
                  checked={enabled}
                  onCheckedChange={(checked) => setEnabled(checked === true)}
                />
                启用此状态
              </label>
            </div>

            <section className="macro-dialog-section">
              <div className="macro-template-editor__heading">
                <div>
                  <strong>识别参数</strong>
                  <p>识别模式与阈值会同时用于当前状态模板和该状态下的全部分支模板。</p>
                </div>
              </div>
              <div className="macro-form-grid">
                <label>
                  <span>识别模式</span>
                  <Select
                    value={matchMode}
                    onValueChange={(value) => changeMatchMode(value as MacroMatchMode)}
                  >
                    <SelectTrigger aria-label="状态识别模式">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="pixel">像素图标</SelectItem>
                      <SelectItem value="brightText">亮色文字</SelectItem>
                    </SelectContent>
                  </Select>
                </label>
                <label>
                  <span>匹配阈值</span>
                  <Input
                    aria-label="状态匹配阈值"
                    max={0.99}
                    min={0.5}
                    step={0.01}
                    type="number"
                    value={threshold}
                    onChange={(event) => {
                      const value = Number(event.target.value)
                      setThreshold(Number.isFinite(value) ? value : defaultThreshold)
                    }}
                  />
                </label>
                <p className="macro-state-match-note">
                  智能宏采用单帧判定，不使用确认帧数和消失帧数。
                </p>
              </div>
            </section>

            <div className="macro-template-editor">
              <div className="macro-template-editor__heading">
                <div>
                  <strong>状态识别模板</strong>
                  <p>框选在同一触发界面中稳定出现、能区分该状态的图标或文字区域。</p>
                </div>
                <Button
                  disabled={busy || loading}
                  type="button"
                  variant="outline"
                  onClick={() => void capturePreview()}
                >
                  <ScanLine aria-hidden="true" />
                  {stateConfig ? '从当前区域刷新模板' : '捕获预览'}
                </Button>
              </div>
              {loading ? (
                <div className="macro-editor-placeholder" role="status">
                  正在读取已保存模板…
                </div>
              ) : source && searchRegion ? (
                <RegionSelector
                  imageUrl={source}
                  label="状态模板区域"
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
                  <span>先捕获预览，再在当前搜索区域内框选状态模板。</span>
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
            </div>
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
              {stateConfig ? '保存状态' : '添加状态'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {source ? (
        <RegionEditorDialog
          description="框内拖动可整体移动，拖动四边或四角可精确调整状态模板范围。"
          imageUrl={source}
          label="状态模板区域"
          open={templateCropEditorOpen}
          title="精调状态模板"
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

export function cropImageDataUrl(imageUrl: string, region: NormalizedRect): Promise<string> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.decoding = 'async'
    image.onload = () => {
      const startX = clamp(Math.floor(image.naturalWidth * region.x), 0, image.naturalWidth - 1)
      const startY = clamp(Math.floor(image.naturalHeight * region.y), 0, image.naturalHeight - 1)
      const endX = clamp(
        Math.ceil(image.naturalWidth * (region.x + region.width)),
        startX + 1,
        image.naturalWidth
      )
      const endY = clamp(
        Math.ceil(image.naturalHeight * (region.y + region.height)),
        startY + 1,
        image.naturalHeight
      )
      const canvas = document.createElement('canvas')
      canvas.width = endX - startX
      canvas.height = endY - startY
      const context = canvas.getContext('2d')
      if (!context) {
        reject(new Error('无法创建模板编辑画布'))
        return
      }
      context.drawImage(
        image,
        startX,
        startY,
        canvas.width,
        canvas.height,
        0,
        0,
        canvas.width,
        canvas.height
      )
      resolve(canvas.toDataURL('image/png'))
    }
    image.onerror = () => reject(new Error('无法读取捕获预览'))
    image.src = imageUrl
  })
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value))
}

function toMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason)
}
