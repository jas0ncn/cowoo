import type { Agent, Thread } from '@cowoo/shared'
import { Archive, ChevronRight } from 'lucide-react'
import { memo, useId } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/class-names'
import { useWorkspaceStore } from '@/state/workspace-store'
import { SidebarThreadItem } from './SidebarThreadItem'

export const ArchivedThreadSection = memo(function ArchivedThreadSection({
  projectId,
  threads,
  agentsById,
  activeThreadId
}: {
  readonly projectId: string
  readonly threads: readonly Thread[]
  readonly agentsById: ReadonlyMap<string, Agent>
  readonly activeThreadId: string | null
}) {
  const { t } = useTranslation()
  const listId = useId()
  const expanded = useWorkspaceStore((state) => state.expandedArchivedProjectIds.has(projectId))

  if (threads.length === 0) return null

  return (
    <div className="pt-1">
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={listId}
        onClick={() => useWorkspaceStore.getState().toggleProjectArchivedList(projectId)}
        className="flex h-7 w-full items-center gap-1.5 rounded-lg px-2 text-left text-xs font-medium text-muted-foreground transition hover:bg-sidebar-accent/50 hover:text-foreground"
      >
        <Archive aria-hidden="true" className="size-3.5 shrink-0 opacity-75" />
        <span className="min-w-0 flex-1 truncate">
          {t('sidebar.archivedThreadsCount', {
            count: threads.length,
            defaultValue: 'Archived ({{count}})'
          })}
        </span>
        <ChevronRight
          aria-hidden="true"
          className={cn(
            'size-3.5 shrink-0 opacity-70 transition-transform duration-150',
            expanded && 'rotate-90'
          )}
        />
      </button>
      {expanded && (
        <ul id={listId} className="mt-0.5 space-y-0.5 pl-1">
          {threads.map((thread) => (
            <SidebarThreadItem
              key={thread.id}
              thread={thread}
              agentsById={agentsById}
              active={thread.id === activeThreadId}
            />
          ))}
        </ul>
      )}
    </div>
  )
})
