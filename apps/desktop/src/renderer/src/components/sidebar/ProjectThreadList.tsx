import type { Agent, Thread } from '@cowoo/shared'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { memo, useId, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { useHiddenTaskThreadsStatus } from '@/state/thread-status-hooks'
import { useWorkspaceStore } from '@/state/workspace-store'
import { ArchivedThreadSection } from './ArchivedThreadSection'
import { UnreadCountBadge, WaitingAlertBadge } from './SidebarStatusBadges'
import { SidebarThreadItem } from './SidebarThreadItem'

const COLLAPSED_THREAD_LIMIT = 6

export const ProjectThreadList = memo(function ProjectThreadList({
  projectId,
  activeThreads,
  archivedThreads,
  agentsById,
  activeThreadId
}: {
  projectId: string
  activeThreads: readonly Thread[]
  archivedThreads: readonly Thread[]
  agentsById: ReadonlyMap<string, Agent>
  activeThreadId: string | null
}) {
  const { t } = useTranslation()
  const listId = useId()
  const expanded = useWorkspaceStore((state) => state.expandedThreadListProjectIds.has(projectId))
  const canCollapse = activeThreads.length > COLLAPSED_THREAD_LIMIT
  const visibleThreads =
    canCollapse && !expanded ? activeThreads.slice(0, COLLAPSED_THREAD_LIMIT) : activeThreads
  const hiddenThreadIds = useMemo(
    () =>
      canCollapse && !expanded
        ? new Set(activeThreads.slice(COLLAPSED_THREAD_LIMIT).map((thread) => thread.id))
        : new Set<string>(),
    [canCollapse, expanded, activeThreads]
  )
  const { waitingCount, unreadCount } = useHiddenTaskThreadsStatus(projectId, hiddenThreadIds)
  const Chevron = expanded ? ChevronUp : ChevronDown
  const hasHiddenSignals = !expanded && (waitingCount > 0 || unreadCount > 0)

  const hiddenTooltip =
    waitingCount > 0 && unreadCount > 0
      ? t('sidebar.hiddenThreadsWaitingAndUnread', { waiting: waitingCount, unread: unreadCount })
      : waitingCount > 0
        ? t('sidebar.hiddenThreadsWaiting', { count: waitingCount })
        : unreadCount > 0
          ? t('sidebar.hiddenThreadsUnread', { count: unreadCount })
          : undefined

  if (activeThreads.length === 0 && archivedThreads.length === 0) {
    return (
      <p className="px-2 py-0.5 text-xs text-muted-foreground">
        {t('sidebar.noThreads', 'No threads yet.')}
      </p>
    )
  }

  return (
    <div className="space-y-0.5">
      {activeThreads.length === 0 ? (
        <p className="px-2 py-1 text-xs text-muted-foreground">
          {t('sidebar.noActiveThreads', 'No active threads')}
        </p>
      ) : (
        <ul id={listId} className="space-y-0.5">
          {visibleThreads.map((thread) => (
            <SidebarThreadItem
              key={thread.id}
              thread={thread}
              agentsById={agentsById}
              active={thread.id === activeThreadId}
            />
          ))}
        </ul>
      )}
      {canCollapse && (
        <Button
          variant="ghost-sidebar"
          size="xs"
          className={cn('relative w-full text-muted-foreground/70', hasHiddenSignals && 'px-14')}
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={() => useWorkspaceStore.getState().toggleProjectThreadList(projectId)}
        >
          <Chevron aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate">
            {expanded
              ? t('sidebar.collapseThreads', 'Collapse thread list')
              : t('sidebar.expandThreads', 'Show all threads')}
          </span>
          {hasHiddenSignals && hiddenTooltip && (
            <Tooltip>
              <TooltipTrigger asChild>
                <span
                  aria-label={hiddenTooltip}
                  className="absolute inset-y-0 end-2 flex items-center gap-1"
                >
                  {waitingCount > 0 && <WaitingAlertBadge />}
                  {unreadCount > 0 && <UnreadCountBadge count={unreadCount} variant="soft" />}
                </span>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={8}>
                {hiddenTooltip}
              </TooltipContent>
            </Tooltip>
          )}
        </Button>
      )}
      <ArchivedThreadSection
        projectId={projectId}
        threads={archivedThreads}
        agentsById={agentsById}
        activeThreadId={activeThreadId}
      />
    </div>
  )
})
