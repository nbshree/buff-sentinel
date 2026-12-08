import { afterEach, describe, expect, it } from 'vitest'

import { disableWebviewContextMenu } from './webview-context-menu'

describe('disableWebviewContextMenu', () => {
  let cleanup: (() => void) | undefined

  afterEach(() => {
    cleanup?.()
    cleanup = undefined
  })

  it('prevents the WebView context menu from opening', () => {
    cleanup = disableWebviewContextMenu(window)
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
  })

  it('stops intercepting after cleanup', () => {
    cleanup = disableWebviewContextMenu(window)
    cleanup()
    cleanup = undefined
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
  })
})
