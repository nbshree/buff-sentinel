import { describe, expect, it } from 'vitest'

import { collectMetricLogUpdates } from '@/hooks/useBuffAssistantController'
import type { BuffAssistantState, BuffListenerConfig } from '@/lib/buff-sentinel-api'

const baseListener = {
  enabled: true,
  hideInOverlay: false,
  template: null,
  settings: {
    cycleMs: 20_000,
    deadlineGraceMs: 1_500,
    matchMode: 'pixel',
    threshold: 0.95,
    confirmFrames: 3,
    missingFrames: 5,
    sound: {
      triggerEnabled: true,
      prewarnThreeEnabled: true,
      prewarnTwoEnabled: true,
      prewarnOneEnabled: true,
      triggerSource: { type: 'sine' },
      prewarnThreeSource: { type: 'sine' },
      prewarnTwoSource: { type: 'sine' },
      prewarnOneSource: { type: 'sine' },
      volume: 0.45
    },
    promptSound: {
      appearedEnabled: true,
      finishedEnabled: true,
      appearedSource: { type: 'sine' },
      finishedSource: { type: 'sine' }
    }
  }
} satisfies Omit<BuffListenerConfig, 'id' | 'name' | 'kind'>

const state: BuffAssistantState = {
  config: {
    schemaVersion: 12,
    target: null,
    searchRegion: null,
    listeners: [
      {
        ...baseListener,
        id: 'cycle-1',
        name: '监听图标 1',
        kind: 'cycle'
      },
      {
        ...baseListener,
        id: 'prompt-1',
        name: '提示图标 1',
        kind: 'prompt',
        settings: {
          ...baseListener.settings,
          cycleMs: 60_000,
          matchMode: 'brightText',
          threshold: 0.84
        }
      }
    ],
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
  activity: 'waiting',
  captureRestoreStatus: 'idle',
  isMonitoring: true,
  listeners: [
    {
      id: 'cycle-1',
      activity: 'waiting',
      expectedAtUnixMs: 6_100,
      lastConfidence: 0.96,
      lastError: null
    },
    {
      id: 'prompt-1',
      activity: 'waiting',
      expectedAtUnixMs: null,
      lastConfidence: 0.82,
      lastError: null
    }
  ],
  lastError: null,
  captureBorderSupported: true,
  captureBorderNotice: null,
  hotkeyRegistrationError: null
}

describe('collectMetricLogUpdates', () => {
  it('writes confidence logs for every listener and throttles each listener separately', () => {
    const metrics = [
      { listenerId: 'cycle-1', confidence: 0.96, present: true },
      { listenerId: 'prompt-1', confidence: 0.82, present: false }
    ]

    const initial = collectMetricLogUpdates(metrics, state, {}, 1_000)
    expect(initial.messages).toHaveLength(2)
    expect(initial.messages[0]).toContain(
      '监听图标 1 · 监听图标 · 监控：置信度 96%（阈值 95%），已确认图标，时间轴剩余 5.1 秒'
    )
    expect(initial.messages[1]).toContain(
      '提示图标 1 · 提示图标 · 监控：置信度 82%（阈值 84%），未确认'
    )

    const throttled = collectMetricLogUpdates(metrics, state, initial.nextState, 1_500)
    expect(throttled.messages).toHaveLength(0)

    const changed = collectMetricLogUpdates(
      [{ ...metrics[0], present: false }, metrics[1]],
      state,
      initial.nextState,
      1_600
    )
    expect(changed.messages).toHaveLength(1)
    expect(changed.messages[0]).toContain('监听图标 1')
    expect(changed.messages[0]).toContain('未确认')
  })
})
