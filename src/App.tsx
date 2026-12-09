import { useEffect, useRef, useState } from 'react'

import { FeedbackDialog } from './components/feedback'
import { WindowTitleBar } from './components/layout/WindowTitleBar'
import { WorkspaceTabs, type WorkspaceTab } from './components/layout/WorkspaceTabs'
import { UpdateDialog } from './components/update/UpdateDialog'
import { BuffAssistantPage } from './features/buff-assistant'
import { MacroDispatchPage } from './features/macro-dispatch/MacroDispatchPage'
import { SharedCapturePanel } from './features/shared-capture/SharedCapturePanel'
import { useBuffAssistantController } from './hooks/useBuffAssistantController'
import { useAppUpdater } from './hooks/useAppUpdater'
import { useMacroDispatchController } from './hooks/useMacroDispatchController'
import type { FeatureAccessStatus } from './lib/buff-sentinel-api'

function App(): React.JSX.Element {
  const controller = useBuffAssistantController()
  const macroController = useMacroDispatchController()
  const updater = useAppUpdater(
    controller.state.isMonitoring ? 'Buff 监控正在运行，请先停止监控再安装更新。' : null
  )
  const [appVersion, setAppVersion] = useState<string | null>(null)
  const [activeWorkspace, setActiveWorkspace] = useState<WorkspaceTab>('buff')
  const [macroUnlocked, setMacroUnlocked] = useState(false)
  const [feedbackDialogOpen, setFeedbackDialogOpen] = useState(false)
  const feedbackTriggerRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    let disposed = false

    void window.api
      .getAppVersion()
      .then((version) => {
        if (!disposed) setAppVersion(version)
      })
      .catch((error: unknown) => {
        if (!disposed) console.error('读取应用版本失败', error)
      })

    return () => {
      disposed = true
    }
  }, [])

  useEffect(() => {
    let disposed = false

    void window.api
      .getFeatureAccessStatus()
      .then((status) => {
        if (!disposed) setMacroUnlocked(status.macroUnlocked)
      })
      .catch((error: unknown) => {
        if (!disposed) console.error('读取功能访问状态失败', error)
      })

    return () => {
      disposed = true
    }
  }, [])

  useEffect(() => {
    void updater.checkOnStartup()
  }, [updater.checkOnStartup])

  useEffect(() => {
    if (!macroUnlocked) setActiveWorkspace('buff')
  }, [macroUnlocked])

  async function submitFeedback(content: string): Promise<FeatureAccessStatus> {
    const status = await window.api.submitFeedback(content)
    setMacroUnlocked(status.macroUnlocked)
    if (!status.macroUnlocked) setActiveWorkspace('buff')
    return status
  }

  return (
    <main className="app-shell">
      <WindowTitleBar
        title="BuffFlow"
        version={appVersion ? `v${appVersion}` : undefined}
        feedbackTriggerRef={feedbackTriggerRef}
        onCheckForUpdate={() => void updater.checkForUpdate()}
        onOpenFeedback={() => setFeedbackDialogOpen(true)}
        updateBusy={updater.isBusy}
      />
      <section aria-label="应用工作区" className="app-content app-workspace-shell">
        <SharedCapturePanel controller={controller} />
        <section className="workspace-main">
          <WorkspaceTabs
            active={activeWorkspace}
            macroVisible={macroUnlocked}
            onChange={setActiveWorkspace}
          />
          <div
            className="workspace-panel"
            id={`workspace-panel-${activeWorkspace}`}
            role="tabpanel"
          >
            {activeWorkspace === 'buff' ? (
              <BuffAssistantPage controller={controller} />
            ) : (
              <MacroDispatchPage controller={macroController} sharedPreview={controller.preview} />
            )}
          </div>
        </section>
      </section>
      <FeedbackDialog
        macroUnlocked={macroUnlocked}
        open={feedbackDialogOpen}
        returnFocusRef={feedbackTriggerRef}
        onOpenChange={setFeedbackDialogOpen}
        onSubmit={submitFeedback}
      />
      <UpdateDialog updater={updater} />
    </main>
  )
}

export default App
