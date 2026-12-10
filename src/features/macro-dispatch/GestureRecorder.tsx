import { Keyboard, MousePointer2, RotateCcw, X } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Button } from '../../components/ui/button'
import type {
  MacroInputGesture,
  MacroInputModifier,
  MacroMouseButton
} from '../../lib/buff-sentinel-api'

type GestureRecorderProps = {
  id: string
  label: string
  value: MacroInputGesture | null
  disabled?: boolean
  allowClear?: boolean
  allowBareLetterOrDigit?: boolean
  onChange: (gesture: MacroInputGesture | null) => void
}

export function GestureRecorder({
  id,
  label,
  value,
  disabled = false,
  allowClear = false,
  allowBareLetterOrDigit = false,
  onChange
}: GestureRecorderProps) {
  const [recording, setRecording] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!recording) return

    function finish(gesture: MacroInputGesture): void {
      onChange(gesture)
      setRecording(false)
      setError(null)
    }

    function handleKeyDown(event: KeyboardEvent): void {
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Escape') {
        setRecording(false)
        setError(null)
        return
      }
      if (['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) return
      if (event.metaKey) {
        setError('不支持 Windows 键')
        return
      }
      const key = normalizeEventKey(event.key)
      if (!key) return
      const modifiers = readModifiers(event)
      if (
        !allowBareLetterOrDigit &&
        isLetterOrDigit(key) &&
        modifiers.length === 0
      ) {
        setError('字母或数字热键至少需要 Ctrl、Alt、Shift 中的一个')
        return
      }
      finish({ type: 'key', key, modifiers })
    }

    function handleMouseDown(event: MouseEvent): void {
      event.preventDefault()
      event.stopPropagation()
      if (event.button < 0 || event.button > 4) return
      const button = mouseButtonFromEvent(event.button)
      const modifiers = readModifiers(event)
      if (button === 'left' && modifiers.length === 0) {
        setError('鼠标左键必须搭配 Ctrl、Alt 或 Shift')
        return
      }
      finish({ type: 'mouse', button, modifiers })
    }

    window.addEventListener('keydown', handleKeyDown, true)
    window.addEventListener('mousedown', handleMouseDown, true)
    window.addEventListener('contextmenu', preventDefault, true)
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true)
      window.removeEventListener('mousedown', handleMouseDown, true)
      window.removeEventListener('contextmenu', preventDefault, true)
    }
  }, [allowBareLetterOrDigit, onChange, recording])

  return (
    <div className="macro-gesture-recorder">
      <label id={`${id}-label`} htmlFor={id}>
        {label}
      </label>
      <div className="macro-gesture-recorder__control">
        <button
          id={id}
          aria-describedby={error ? `${id}-error` : `${id}-help`}
          aria-invalid={Boolean(error)}
          className="macro-gesture-recorder__display"
          disabled={disabled}
          type="button"
          onClick={() => {
            setRecording(true)
            setError(null)
          }}
        >
          {value?.type === 'mouse' ? (
            <MousePointer2 aria-hidden="true" />
          ) : (
            <Keyboard aria-hidden="true" />
          )}
          <span>
            {recording
              ? `请按下鼠标键${allowBareLetterOrDigit ? '或按键' : '或组合键'}…`
              : value
                ? formatGesture(value)
                : '未设置'}
          </span>
        </button>
        <Button
          aria-label={allowClear && value ? `清除${label}` : `重新录入${label}`}
          disabled={disabled}
          size="icon"
          type="button"
          variant="outline"
          onClick={() => {
            if (allowClear && value) {
              onChange(null)
              setRecording(false)
              setError(null)
            } else {
              setRecording(true)
              setError(null)
            }
          }}
        >
          {allowClear && value ? <X aria-hidden="true" /> : <RotateCcw aria-hidden="true" />}
        </Button>
      </div>
      <p id={`${id}-help`}>
        {allowBareLetterOrDigit
          ? '支持鼠标中键、右键、侧键和普通键盘按键；字母与数字可直接录入。'
          : '支持鼠标中键、右键、侧键和键盘组合；字母与数字必须搭配修饰键。'}
        {allowClear ? '留空表示不使用此热键。' : ''}
      </p>
      {error ? (
        <p id={`${id}-error`} className="macro-field-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  )
}

export function formatGesture(gesture: MacroInputGesture): string {
  const modifiers = gesture.modifiers.map(formatModifier)
  const primary = gesture.type === 'mouse' ? formatMouseButton(gesture.button) : gesture.key
  return [...modifiers, primary].join('+')
}

function normalizeEventKey(key: string): string | null {
  if (key === 'Escape') return 'Esc'
  if (key === ' ') return 'Space'
  if (key.length === 1) return key.toUpperCase()
  if (
    [
      'Backspace',
      'Tab',
      'Enter',
      'PageUp',
      'PageDown',
      'End',
      'Home',
      'ArrowLeft',
      'ArrowUp',
      'ArrowRight',
      'ArrowDown',
      'Insert',
      'Delete'
    ].includes(key) ||
    /^F(?:[1-9]|1\d|2[0-4])$/.test(key)
  ) {
    return key
  }
  return null
}

function readModifiers(event: MouseEvent | KeyboardEvent): MacroInputModifier[] {
  const modifiers: MacroInputModifier[] = []
  if (event.ctrlKey) modifiers.push('control')
  if (event.altKey) modifiers.push('alt')
  if (event.shiftKey) modifiers.push('shift')
  return modifiers
}

function mouseButtonFromEvent(button: number): MacroMouseButton {
  return (['left', 'middle', 'right', 'x1', 'x2'] as const)[button]
}

function formatModifier(modifier: MacroInputModifier): string {
  return modifier === 'control' ? 'Ctrl' : modifier === 'alt' ? 'Alt' : 'Shift'
}

function formatMouseButton(button: MacroMouseButton): string {
  const labels: Record<MacroMouseButton, string> = {
    left: '鼠标左键',
    right: '鼠标右键',
    middle: '鼠标中键',
    x1: '鼠标侧键 1',
    x2: '鼠标侧键 2'
  }
  return labels[button]
}

function isLetterOrDigit(key: string): boolean {
  return key.length === 1 && /^[A-Z0-9]$/.test(key)
}

function preventDefault(event: Event): void {
  event.preventDefault()
}
