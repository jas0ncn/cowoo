import type { Project } from '@cowoo/shared'
import { ChevronRight, Pencil } from 'lucide-react'
import { memo, useMemo, useState, type DragEventHandler } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { useExternalSessionsStore } from '@/state/external-sessions-store'
import { sortActiveTaskThreads, sortArchivedTaskThreads } from '@/state/thread-focus-target'
import { useUiShellStore } from '@/state/ui-shell-store'
import { EMPTY_AGENTS, EMPTY_THREADS, useWorkspaceStore } from '@/state/workspace-store'
import { CreateThreadDirectoryDialog } from './CreateThreadDirectoryDialog'
import { CollapsedProjectIndicator } from './SidebarStatusBadges'
import { NewThreadMenuButton } from './NewThreadMenuButton'
import { PickThreadDirectoryDialog } from './PickThreadDirectoryDialog'
import { ProjectAgentList } from './ProjectAgentList'
import { ProjectContextMenu } from './ProjectContextMenu'
import { ProjectThreadList } from './ProjectThreadList'

interface SidebarProjectItemProps {
  readonly project: Project
  readonly dropPosition?: 'before' | 'after'
  readonly onDragStart: DragEventHandler<HTMLDivElement>
  readonly onDragEnd: DragEventHandler<HTMLDivElement>
  readonly onDragOver: DragEventHandler<HTMLDivElement>
  readonly onDrop: DragEventHandler<HTMLDivElement>
  readonly onMove: (direction: -1 | 1) => void
}

export const SidebarProjectItem = memo(function SidebarProjectItem({
  project,
  dropPosition,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
  onMove
}: SidebarProjectItemProps) {
  const { t } = useTranslation()
  const [dirDialog, setDirDialog] = useState<'pick' | 'create' | null>(null)

  // Scope subscriptions strictly to this project so sibling branches never re-render.
  const isChatView = useUiShellStore((s) => s.workspaceView === 'chat')
  const expanded = useWorkspaceStore((s) => s.expandedProjectIds.has(project.id))
  const isActiveProject = useWorkspaceStore((s) => s.activeProjectId === project.id)
  const activeThreadId = useWorkspaceStore((s) =>
    s.activeProjectId === project.id ? s.activeThreadId : null
  )
  const hasActiveExternal = useExternalSessionsStore((s) => s.activeExternalSession !== null)
  const projectThreads = useWorkspaceStore((s) => s.threadsByProject[project.id] ?? EMPTY_THREADS)
  const projectAgents = useWorkspaceStore((s) => s.agentsByProject[project.id] ?? EMPTY_AGENTS)
  const agentsById = useMemo(
    () => new Map(projectAgents.map((agent) => [agent.id, agent])),
    [projectAgents]
  )
  const toggleProject = useWorkspaceStore((s) => s.toggleProject)
  const openTaskThreadDraft = useWorkspaceStore((s) => s.openTaskThreadDraft)
  const openEditProject = useUiShellStore((s) => s.openEditProject)
  const pendingDirectAgentId = useWorkspaceStore((s) =>
    s.activeProjectId === project.id ? s.pendingDirectAgentId : null
  )
  const activeTaskThreads = useMemo(() => sortActiveTaskThreads(projectThreads), [projectThreads])
  const archivedTaskThreads = useMemo(
    () => sortArchivedTaskThreads(projectThreads),
    [projectThreads]
  )
  const activeDirectAgentId = useMemo(
    () =>
      pendingDirectAgentId ??
      projectThreads.find((thread) => thread.id === activeThreadId)?.directAgentId ??
      null,
    [pendingDirectAgentId, projectThreads, activeThreadId]
  )

  return (
    <li className="space-y-0.5">
      <ProjectContextMenu project={project}>
        <div
          draggable
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onDragOver={onDragOver}
          onDrop={onDrop}
          className={cn(
            'group relative flex h-7 items-center gap-1 rounded-lg px-1.5 transition hover:bg-sidebar-accent/50',
            dropPosition === 'before' &&
              'before:absolute before:inset-x-0 before:top-0 before:h-0.5 before:bg-brand-text',
            dropPosition === 'after' &&
              'after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-brand-text'
          )}
        >
          <button
            type="button"
            aria-expanded={expanded}
            aria-description={t(
              'sidebar.reorderProjectHint',
              'Drag to reorder; use arrow keys to move'
            )}
            onKeyDown={(event) => {
              if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
              event.preventDefault()
              onMove(event.key === 'ArrowUp' ? -1 : 1)
            }}
            onClick={() => void toggleProject(project.id)}
            className={cn(
              'flex min-w-0 flex-1 items-center gap-1.5 py-0.5 text-left transition-colors',
              isActiveProject
                ? 'font-semibold text-foreground'
                : 'font-medium text-sidebar-foreground hover:text-foreground'
            )}
          >
            <ChevronRight
              className={cn(
                'size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 ease-out',
                expanded && 'rotate-90'
              )}
            />
            <span className="truncate">{project.name}</span>
          </button>

          {!expanded && <CollapsedProjectIndicator projectId={project.id} />}

          <div className="flex shrink-0 items-center gap-0.5">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost-sidebar"
                  size="icon-sm"
                  aria-label={t('sidebar.editProject', 'Edit Project & Folders')}
                  onClick={() => openEditProject(project.id)}
                  className="pointer-events-none size-6 opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100"
                >
                  <Pencil className="size-3" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="right">
                {t('sidebar.editProject', 'Edit Project & Folders')}
              </TooltipContent>
            </Tooltip>
            <NewThreadMenuButton
              project={project}
              onCreateDefault={() => openTaskThreadDraft(project.id)}
              onPickExistingDir={() => setDirDialog('pick')}
              onCreateNewDir={() => setDirDialog('create')}
            />
          </div>
        </div>
      </ProjectContextMenu>
      <PickThreadDirectoryDialog
        project={project}
        open={dirDialog === 'pick'}
        onOpenChange={(open) => !open && setDirDialog(null)}
      />
      <CreateThreadDirectoryDialog
        project={project}
        open={dirDialog === 'create'}
        onOpenChange={(open) => !open && setDirDialog(null)}
      />
      {/* Smooth CSS Grid accordion animation for collapsing/expanding project branches. */}
      <div
        className={cn(
          'grid transition-[grid-template-rows,opacity] duration-200 ease-out',
          expanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
        )}
      >
        <div className="overflow-hidden" inert={!expanded}>
          <div className="space-y-2.5 py-1.5">
            <ProjectAgentList
              projectId={project.id}
              agents={projectAgents}
              activeId={isChatView && !hasActiveExternal ? activeDirectAgentId : null}
            />
            <ProjectThreadList
              projectId={project.id}
              activeThreads={activeTaskThreads}
              archivedThreads={archivedTaskThreads}
              agentsById={agentsById}
              activeThreadId={isChatView && !hasActiveExternal ? activeThreadId : null}
            />
          </div>
        </div>
      </div>
    </li>
  )
})
