import { WorkspaceToolPanels } from './WorkspaceToolPanels'
import { useArtifactSync, useHasGitWorkspace } from '@/state/thread-artifacts-store'
import { GitDiffScopeAskDock } from '@/components/git-review/GitDiffScopeAskDock'
import { PanelRightClose, Plus } from 'lucide-react'
import { Tabs } from 'radix-ui'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { EMPTY_TABS, isRightSidebarVisible, sidebarDrawer } from '@/state/right-sidebar-session'
import { parseSidebarScope, useSidebarKey } from '@/state/sidebar-context'
import { useUiShellStore } from '@/state/ui-shell-store'
import { EMPTY_THREADS, useWorkspaceStore } from '@/state/workspace-store'
import { toolTabId } from '@/state/workspace-tool-tabs'
import { MIN_RIGHT_WIDTH, useSidebarResize } from './use-sidebar-resize'
import { WorkspaceSidebarDrawers } from './WorkspaceSidebarDrawers'
import { WorkspaceToolsHome } from './WorkspaceToolsHome'
import { WorkspaceToolTabItem } from './WorkspaceToolTabItem'

export function WorkspaceRightSidebar() {
  const { t } = useTranslation()
  const scope = useSidebarKey()
  const { projectId, threadId, pendingDirectAgentId } = parseSidebarScope(scope)
  const thread = useWorkspaceStore((s) =>
    (s.threadsByProject[projectId ?? ''] ?? EMPTY_THREADS).find((item) => item.id === threadId)
  )
  const directAgentId = pendingDirectAgentId ?? thread?.directAgentId ?? null
  const artifactsPending = Boolean(directAgentId && thread?.lastUserMessageAt == null)
  useArtifactSync(projectId, artifactsPending ? null : threadId)
  const hasGit = useHasGitWorkspace(projectId, threadId)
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
  const { width: widthPercent, isResizing, startResize, resize } = useSidebarResize('right')
  const current = tabs.find((tab) => toolTabId(tab) === active)
  const agentTabActive = current?.kind === 'agent'
  const drawer = sidebarDrawer(session)
  const fileTreeOpen = open && Boolean(projectId) && drawer === 'files' && !agentTabActive
  const changesOpen = open && hasGit && Boolean(threadId) && drawer === 'changes' && !agentTabActive
  const artifactsOpen =
    open && Boolean(threadId) && drawer === 'artifacts' && !artifactsPending && !agentTabActive
  const setDrawer = useUiShellStore((s) => s.setSidebarDrawer)
  useEffect(() => {
    if ((agentTabActive && drawer !== null) || (threadId && !hasGit && drawer === 'changes'))
      setDrawer(null)
  }, [agentTabActive, drawer, hasGit, setDrawer, threadId])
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
      style={{ width: open ? `${widthPercent}vw` : 0, minWidth: open ? MIN_RIGHT_WIDTH : 0 }}
      data-resizing={isResizing}
      data-open={open}
      className="relative min-w-0 opacity-0 data-[open=false]:overflow-clip transition-[width,opacity] duration-200 ease-out data-[resizing=true]:transition-none data-[open=true]:opacity-100 motion-reduce:transition-none"
    >
      <Tabs.Root value={active} onValueChange={select} className="flex h-full w-full flex-col">
        <div className="titlebar-drag flex items-center gap-1 px-1.5">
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
                  className="titlebar-no-drag shrink-0 data-[state=active]:bg-card data-[state=active]:shadow-xs"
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
            artifactsOpen={artifactsOpen}
            artifactsPending={artifactsPending}
            hasGit={hasGit}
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
          className="workspace-panel min-h-0 flex-1 overflow-auto outline-none"
        >
          <WorkspaceToolsHome
            key={scope}
            projectId={projectId}
            threadId={threadId}
            directAgentId={directAgentId}
            artifactsPending={artifactsPending}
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
        <WorkspaceToolPanels
          sessions={sessions}
          scope={scope}
          active={active}
          open={open}
          occluded={overlayOccluded || artifactsOpen || fileTreeOpen || changesOpen || isResizing}
        />
      </Tabs.Root>
      <GitDiffScopeAskDock />
      {open && (
        <div
          role="separator"
          tabIndex={0}
          aria-label={t('sidebar.resizeRight')}
          aria-orientation="vertical"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(widthPercent)}
          onMouseDown={startResize}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
            event.preventDefault()
            resize(
              event.currentTarget.parentElement!.getBoundingClientRect().width +
                (event.key === 'ArrowLeft' ? 16 : -16)
            )
          }}
          className="titlebar-no-drag absolute inset-y-0 right-full z-40 w-[var(--workspace-gutter)] cursor-col-resize outline-none"
        />
      )}
    </aside>
  )
}
