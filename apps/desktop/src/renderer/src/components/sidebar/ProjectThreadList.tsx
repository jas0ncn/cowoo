import type { Agent, Thread } from '@cowoo/shared'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { memo, useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useWorkspaceStore } from '@/state/workspace-store'
import { SidebarThreadItem } from './SidebarThreadItem'

const COLLAPSED_THREAD_LIMIT = 6

export const ProjectThreadList = memo(function ProjectThreadList({
  projectId,
  threads,
  agentsById,
  activeThreadId
}: {
  projectId: string
  threads: readonly Thread[]
  agentsById: ReadonlyMap<string, Agent>
  activeThreadId: string | null
}) {
  const { t } = useTranslation()
  const listId = useId()
  const expanded = useWorkspaceStore((state) => state.expandedThreadListProjectIds.has(projectId))
  const canCollapse = threads.length > COLLAPSED_THREAD_LIMIT
  const visibleThreads =
    canCollapse && !expanded ? threads.slice(0, COLLAPSED_THREAD_LIMIT) : threads
  const Chevron = expanded ? ChevronUp : ChevronDown

  if (threads.length === 0) {
    return (
      <p className="px-2 py-0.5 text-xs text-muted-foreground">
        {t('sidebar.noThreads', 'No threads yet.')}
      </p>
    )
  }

  return (
    <div className="space-y-0.5">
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
      {canCollapse && (
        <Button
          variant="ghost-sidebar"
          size="xs"
          className="w-full text-muted-foreground/70 pl-0"
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={() => useWorkspaceStore.getState().toggleProjectThreadList(projectId)}
        >
          <Chevron aria-hidden="true" className="size-3.5" />
          {expanded
            ? t('sidebar.collapseThreads', 'Collapse thread list')
            : t('sidebar.expandThreads', 'Show all threads')}
        </Button>
      )}
    </div>
  )
})
