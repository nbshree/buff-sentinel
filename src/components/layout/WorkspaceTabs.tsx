import { Activity, Workflow } from 'lucide-react'

export type WorkspaceTab = 'buff' | 'macro'

type WorkspaceTabsProps = {
  active: WorkspaceTab
  macroVisible: boolean
  onChange: (tab: WorkspaceTab) => void
}

const tabs: Array<{
  id: WorkspaceTab
  label: string
  description: string
  icon: typeof Activity
}> = [
  {
    id: 'buff',
    label: 'Buff 监控',
    description: '图标、时间轴、提示音与悬浮窗',
    icon: Activity
  },
  {
    id: 'macro',
    label: '智能宏',
    description: '状态识别、分支匹配与坐标动作',
    icon: Workflow
  }
]

export function WorkspaceTabs({ active, macroVisible, onChange }: WorkspaceTabsProps) {
  const visibleTabs = macroVisible ? tabs : tabs.filter((tab) => tab.id !== 'macro')

  function handleKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number): void {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const direction = event.key === 'ArrowRight' ? 1 : -1
    const nextIndex = (index + direction + visibleTabs.length) % visibleTabs.length
    onChange(visibleTabs[nextIndex].id)
    document.getElementById(`workspace-tab-${visibleTabs[nextIndex].id}`)?.focus()
  }

  return (
    <nav className="workspace-tabs" aria-label="功能模块">
      <div className="workspace-tabs__list" role="tablist" aria-label="BuffFlow 工作区">
        {visibleTabs.map((tab, index) => {
          const Icon = tab.icon
          const selected = active === tab.id
          return (
            <button
              aria-controls={`workspace-panel-${tab.id}`}
              aria-selected={selected}
              className="workspace-tab"
              id={`workspace-tab-${tab.id}`}
              key={tab.id}
              role="tab"
              tabIndex={selected ? 0 : -1}
              type="button"
              onClick={() => onChange(tab.id)}
              onKeyDown={(event) => handleKeyDown(event, index)}
            >
              <Icon aria-hidden="true" />
              <span>
                <strong>{tab.label}</strong>
                <small>{tab.description}</small>
              </span>
            </button>
          )
        })}
      </div>
    </nav>
  )
}
