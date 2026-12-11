import { AgentProfileTab } from '@/components/agents/AgentProfileTab'
import { BrowserPanel } from '@/components/browser/BrowserPanel'
import { WorkspaceFilePanel } from '@/components/files/WorkspaceFilePanel'
import { GitDiffScopeAskDock } from '@/components/git-review/GitDiffScopeAskDock'
import { GitDiffTabPanel } from '@/components/git-review/GitDiffTabPanel'
import { PanelRightClose, Plus } from 'lucide-react'
import { Tabs } from 'radix-ui'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { GitDiffDrawer } from '@/components/thread/GitDiffDrawer'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { EMPTY_TABS, isRightSidebarVisible, sidebarDrawer } from '@/state/right-sidebar-session'
import { parseSidebarScope, useSidebarKey } from '@/state/sidebar-context'
import { useUiShellStore } from '@/state/ui-shell-store'
import { EMPTY_THREADS, useWorkspaceStore } from '@/state/workspace-store'
import { toolTabId } from '@/state/workspace-tool-tabs'
import { useSidebarResize } from './use-sidebar-resize'
import { WorkspaceSidebarDrawers } from './WorkspaceSidebarDrawers'
import { WorkspaceToolsHome } from './WorkspaceToolsHome'
import { WorkspaceToolTabItem } from './WorkspaceToolTabItem'

export function WorkspaceRightSidebar() {
  const { t } = useTranslation()
  const scope = useSidebarKey()
  const { projectId, threadId, pendingDirectAgentId } = parseSidebarScope(scope)
  const threadDirectAgentId = useWorkspaceStore((s) => {
    if (!projectId || !threadId) return null
    return (
      (s.threadsByProject[projectId] ?? EMPTY_THREADS).find((item) => item.id === threadId)
        ?.directAgentId ?? null
    )
  })
  const directAgentId = pendingDirectAgentId ?? threadDirectAgentId
  const sessions = useUiShellStore((s) => s.sessions)
  const session = sessions[scope] ?? EMPTY_TABS
  const { toolTabs: tabs, activeToolTab: active } = session
  const open = useUiShellStore((s) => isRightSidebarVisible(s.rightSidebarOpen, session))
  const overlayOccluded = useUiShellStore(
    (s) =>
      s.settingsOpen ||
      s.welcomeOpen ||
      s.projectEditor !== null ||
      s.agentCreationProjectId !== null
  )
  const { width, isResizing, startResize, resize } = useSidebarResize('right')
  const current = tabs.find((tab) => toolTabId(tab) === active)
  const agentTabActive = current?.kind === 'agent'
  const panelWidth = width
  const drawer = sidebarDrawer(session)
  const fileTreeOpen = open && Boolean(projectId) && drawer === 'files' && !agentTabActive
  const changesOpen = open && Boolean(threadId) && drawer === 'changes' && !agentTabActive
  const setDrawer = useUiShellStore((s) => s.setSidebarDrawer)
  useEffect(() => {
    if (agentTabActive && drawer !== null) setDrawer(null)
  }, [agentTabActive, drawer, setDrawer])
  const fileTreeOpener = useRef<HTMLButtonElement>(null)
  const changesOpener = useRef<HTMLButtonElement>(null)
  const select = useUiShellStore((s) => s.selectToolTab)
  const handleFileTreeChange = (next: boolean) => setDrawer(next ? 'files' : null)
  const handleChangesChange = (next: boolean) => setDrawer(next ? 'changes' : null)
  return (
    <aside
      id="workspace-right-sidebar"
      inert={!open}
      aria-hidden={!open}
      style={{ width: open ? panelWidth : 0, minWidth: open ? 280 : 0 }}
      data-resizing={isResizing}
      data-open={open}
      className="relative min-w-0 overflow-clip opacity-0 transition-[width,opacity] duration-200 ease-out data-[resizing=true]:transition-none data-[open=true]:opacity-100 motion-reduce:transition-none"
    >
      <Tabs.Root
        value={active}
        onValueChange={select}
        className="flex h-full w-full flex-col border-l border-border bg-background"
      >
        <div className="titlebar-drag flex items-center gap-1 border-b border-border bg-background px-1.5">
          <Tabs.List
            aria-label={t('sidebar.tools')}
            className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [app-region:drag] [scrollbar-width:none]"
          >
            {tabs.length > 0 && (
              <Tabs.Trigger value="home" asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  title={t('sidebar.newTab')}
                  aria-label={t('sidebar.newTab')}
                  className="titlebar-no-drag shrink-0 data-[state=active]:bg-muted"
                >
                  <Plus />
                </Button>
              </Tabs.Trigger>
            )}
            {tabs.map((tab) => (
              <WorkspaceToolTabItem
                key={toolTabId(tab)}
                tab={tab}
                active={active === toolTabId(tab)}
              />
            ))}
          </Tabs.List>
          <WorkspaceSidebarDrawers
            scope={scope}
            projectId={projectId}
            threadId={threadId}
            directAgentId={directAgentId}
            activeTab={current}
            changesOpen={changesOpen}
            fileTreeOpen={fileTreeOpen}
            onChangesChange={handleChangesChange}
            onFilesChange={handleFileTreeChange}
            changesOpener={changesOpener}
            fileTreeOpener={fileTreeOpener}
          />
          <Button
            variant="ghost"
            size="icon-sm"
            className="titlebar-no-drag"
            aria-label={t('sidebar.collapseRight')}
            title={t('sidebar.collapseRight')}
            aria-expanded={open}
            aria-controls="workspace-right-sidebar"
            onClick={() => useUiShellStore.getState().toggleRightSidebar()}
          >
            <PanelRightClose />
          </Button>
        </div>
        <Tabs.Content
          value="home"
          data-right-sidebar-panel
          className="min-h-0 flex-1 overflow-auto outline-none"
        >
          <WorkspaceToolsHome
            key={scope}
            projectId={projectId}
            threadId={threadId}
            directAgentId={directAgentId}
            fileTreeOpen={fileTreeOpen === true}
            changesOpen={changesOpen === true}
            onOpenFiles={(button) => {
              fileTreeOpener.current = button
              handleFileTreeChange(true)
            }}
            onOpenChanges={(button) => {
              changesOpener.current = button
              handleChangesChange(true)
            }}
          />
        </Tabs.Content>
        {Object.entries(sessions).flatMap(([owner, group]) =>
          group.toolTabs.flatMap((tab) => {
            const visible = owner === scope
            const id = toolTabId(tab)
            const selected = visible && open && active === id
            if (tab.kind === 'file' ? !selected && !tab.dirty : !visible && tab.kind !== 'agent')
              return []
            if (tab.kind === 'browser' && !selected) return []
            const panelKey = JSON.stringify([group.mountKey ?? owner, id])
            return (
              <Tabs.Content
                key={panelKey}
                value={visible ? id : panelKey}
                data-right-sidebar-panel
                forceMount
                className={cn(
                  'min-h-0 flex-1 overflow-auto bg-background outline-none data-[state=inactive]:hidden',
                  tab.kind === 'agent' && 'flex flex-col'
                )}
              >
                {tab.kind === 'file' ? (
                  <WorkspaceFilePanel tab={tab} scope={owner} />
                ) : tab.kind === 'agent' ? (
                  <AgentProfileTab tab={tab} scope={owner} />
                ) : tab.kind === 'git-diff' ? (
                  <GitDiffTabPanel tab={tab} active={selected} />
                ) : tab.kind === 'browser' ? (
                  <BrowserPanel
                    tab={tab}
                    active={selected}
                    occluded={
                      overlayOccluded || fileTreeOpen === true || changesOpen === true || isResizing
                    }
                  />
                ) : (
                  <GitDiffDrawer
                    projectId={tab.projectId}
                    threadId={tab.threadId}
                    open={selected}
                  />
                )}
              </Tabs.Content>
            )
          })
        )}
      </Tabs.Root>
      <GitDiffScopeAskDock />
      {open && (
        <div
          role="separator"
          tabIndex={0}
          aria-label={t('sidebar.resizeRight')}
          aria-orientation="vertical"
          aria-valuemin={280}
          aria-valuenow={width}
          onMouseDown={startResize}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
            event.preventDefault()
            resize(
              event.currentTarget.parentElement!.getBoundingClientRect().width +
                (event.key === 'ArrowLeft' ? 16 : -16)
            )
          }}
          className="titlebar-no-drag absolute inset-y-0 left-0 z-40 w-1.5 cursor-col-resize hover:bg-brand-soft focus-visible:bg-brand-soft"
        />
      )}
    </aside>
  )
}
