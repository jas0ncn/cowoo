import { useHasGitWorkspace } from '@/state/thread-artifacts-store'
import { isThreadArchived, type Agent } from '@cowoo/shared'
import { Archive, Settings2, ChevronRight, FileDiff, PanelLeft, PanelRightOpen } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { AgentContactPopover } from './AgentContactPopover'
import { AgentAvatar } from '@/components/avatar/AgentAvatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { FLOATING_CHANGES_ID } from '@/components/git-review/FloatingGitChanges'
import { useGitReviewStore } from '@/state/git-review-store'
import { sidebarDrawer } from '@/state/right-sidebar-session'
import {
  useCurrentSidebarTabs,
  useRightSidebarVisible,
  useUiShellStore
} from '@/state/ui-shell-store'
import { EMPTY_THREADS, useWorkspaceStore } from '@/state/workspace-store'
import { LocalWorkspaceBadgePopover } from './LocalWorkspaceBadgePopover'
import { ThreadConnectorPillPopover } from './ThreadConnectorPillPopover'
import { ThreadMoreMenuPopover } from './ThreadMoreMenuPopover'
import { WorktreeControlPopover } from './WorktreeControlPopover'

interface WorkspaceHeaderProps {
  readonly projectId: string | null
  readonly directAgent?: Agent
  readonly threadId: string | null
}

export function WorkspaceHeader({ projectId, threadId, directAgent }: WorkspaceHeaderProps) {
  const { t } = useTranslation()
  const sidebarOpen = useUiShellStore((s) => s.sidebarOpen)
  const setSidebarOpen = useUiShellStore((s) => s.setSidebarOpen)
  const rightOpen = useRightSidebarVisible()
  const toggleRight = useUiShellStore((s) => s.toggleRightSidebar)
  const rightLabel = t(rightOpen ? 'sidebar.collapseRight' : 'sidebar.expandRight')
  const changesOpen = sidebarDrawer(useCurrentSidebarTabs()) === 'changes'
  const setDrawer = useUiShellStore((s) => s.setSidebarDrawer)
  const hasGit = useHasGitWorkspace(projectId, threadId)
  const totalChanges = useGitReviewStore((s) =>
    threadId ? (s.statusByThread[threadId]?.totalFiles ?? 0) : 0
  )

  const project = useWorkspaceStore(
    (s) => (projectId ? s.projects.find((p) => p.id === projectId) : undefined) ?? null
  )
  const thread = useWorkspaceStore((s) => {
    if (!projectId || !threadId) {
      return null
    }
    const list = s.threadsByProject[projectId] ?? EMPTY_THREADS
    return list.find((item) => item.id === threadId) ?? null
  })
  const draftWorkspace = useWorkspaceStore((s) =>
    projectId && !threadId && !directAgent
      ? s.taskThreadDrafts[projectId]?.localWorkspace
      : undefined
  )
  const isArchived = Boolean(thread && !directAgent && isThreadArchived(thread))

  return (
    <header className="titlebar-drag flex shrink-0 items-center justify-between gap-2 border-b border-border px-3">
      <div className="flex min-w-0 items-center gap-2">
        {!sidebarOpen && (
          <>
            <div className="traffic-light-pad" />
            <span className="titlebar-no-drag text-[13px] font-semibold tracking-tight text-foreground">
              {t('app.name', 'Cowoo')}
            </span>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setSidebarOpen(true)}
                  className="titlebar-no-drag"
                >
                  <PanelLeft className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">{t('sidebar.expand', 'Expand Sidebar')}</TooltipContent>
            </Tooltip>
            <Separator orientation="vertical" className="h-3.5" />
          </>
        )}

        <div className="flex min-w-0 items-center gap-1.5 text-[13px]">
          <span className="truncate font-medium text-foreground">
            {project?.name ?? t('workspace.welcomeTitle', 'Cowoo Workspace')}
          </span>
          {directAgent ? (
            <>
              <ChevronRight className="size-3.5" />
              <AgentContactPopover agent={directAgent}>
                <button type="button" className="titlebar-no-drag" aria-label={directAgent.name}>
                  <AgentAvatar agent={directAgent} size="sm" className="size-6" />
                </button>
              </AgentContactPopover>
              <span className="font-medium">{directAgent.name}</span>
              <span className="text-xs text-muted-foreground">{t('agent.directChat')}</span>
            </>
          ) : (
            project && (
              <>
                <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate text-muted-foreground">
                  {thread?.title ?? t('sidebar.newThread', 'New Thread')}
                </span>
                {draftWorkspace && (
                  <Badge variant="neutral" className="min-w-0 truncate" title={draftWorkspace.path}>
                    {draftWorkspace.path}
                  </Badge>
                )}
                {isArchived && (
                  <Badge variant="neutral" className="shrink-0 gap-1">
                    <Archive className="size-3" aria-hidden="true" />
                    {t('thread.archivedBadge', 'Archived')}
                  </Badge>
                )}
              </>
            )
          )}
        </div>
      </div>

      <div className="titlebar-no-drag flex shrink-0 items-center gap-1 whitespace-nowrap">
        <ThreadConnectorPillPopover
          projectId={projectId}
          thread={thread}
          directAgent={directAgent}
        />
        {directAgent && directAgent.archivedAt == null && projectId && (
          <Button
            variant="ghost"
            size="xs"
            aria-label={t('agent.configureNamed', { name: directAgent.name })}
            title={t('agent.configureNamed', { name: directAgent.name })}
            onClick={() =>
              useUiShellStore.getState().inspectAgent({ projectId, agentId: directAgent.id })
            }
          >
            <Settings2 className="size-4" />
            <span>{t('agent.configure', 'Configure')}</span>
          </Button>
        )}
        {thread && (
          <>
            {thread.localWorkspaceSubpath ? (
              <LocalWorkspaceBadgePopover project={project} thread={thread} />
            ) : (
              <WorktreeControlPopover project={project} thread={thread} readOnly={isArchived} />
            )}

            {hasGit && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="xs"
                    aria-controls={FLOATING_CHANGES_ID}
                    aria-expanded={rightOpen && changesOpen}
                    data-active={rightOpen && changesOpen}
                    onClick={() => {
                      setDrawer(rightOpen && changesOpen ? null : 'changes')
                    }}
                    className="data-[active=true]:bg-brand-soft data-[active=true]:text-brand-text"
                  >
                    <FileDiff className="size-3" />
                    <span>{t('diff.toggleButton', 'Diff')}</span>
                    {totalChanges > 0 && (
                      <span className="rounded-full bg-primary px-1.5 text-[10px] leading-4 font-semibold tabular-nums text-primary-foreground">
                        {totalChanges}
                      </span>
                    )}
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  {t('diff.toggleTooltip', 'Open changes for this conversation')}
                </TooltipContent>
              </Tooltip>
            )}

            {!directAgent && !isArchived && <ThreadMoreMenuPopover thread={thread} />}
          </>
        )}
        {!rightOpen && (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-controls="workspace-right-sidebar"
            aria-expanded={rightOpen}
            aria-label={rightLabel}
            title={rightLabel}
            onClick={toggleRight}
          >
            <PanelRightOpen />
          </Button>
        )}
      </div>
    </header>
  )
}
