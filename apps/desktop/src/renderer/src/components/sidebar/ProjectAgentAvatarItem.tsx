import type { Agent } from '@cowoo/shared'
import { memo, type DragEvent, type KeyboardEvent, type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { useDirectAgentStatus } from '@/state/thread-status-hooks'
import { useWorkspaceStore } from '@/state/workspace-store'
import { AgentAvatar } from './AgentAvatar'
import { DirectThinkingBubble, DirectUnreadBadge } from './DirectStatusBadges'
import { DirectWaitingBadge } from './SidebarStatusBadges'

interface ProjectAgentAvatarItemProps {
  readonly agent: Agent
  readonly projectId: string
  readonly isActive: boolean
  readonly canSort: boolean
  readonly isDraggingAny: boolean
  readonly reorderHint: string
  readonly onPointerDown?: (event: PointerEvent<HTMLButtonElement>) => void
  readonly onKeyDown?: (event: KeyboardEvent<HTMLButtonElement>) => void
}

function preventNativeDrag(event: DragEvent<HTMLButtonElement>): void {
  event.preventDefault()
  event.stopPropagation()
}

export const ProjectAgentAvatarItem = memo(function ProjectAgentAvatarItem({
  agent,
  projectId,
  isActive,
  canSort,
  isDraggingAny,
  reorderHint,
  onPointerDown,
  onKeyDown
}: ProjectAgentAvatarItemProps) {
  const { t } = useTranslation()
  const { mode, waiting, loading, unreadCount } = useDirectAgentStatus(projectId, agent.id)

  const label = waiting
    ? unreadCount > 0
      ? t('sidebar.dmWaitingWithUnread', { name: agent.name, count: unreadCount })
      : t('sidebar.dmWaiting', { name: agent.name })
    : loading
      ? unreadCount > 0
        ? t('sidebar.dmThinkingWithUnread', { name: agent.name, count: unreadCount })
        : t('sidebar.dmThinking', { name: agent.name })
      : unreadCount > 0
        ? t('sidebar.dmUnread', { name: agent.name, count: unreadCount })
        : agent.name

  return (
    <Tooltip open={isDraggingAny ? false : undefined}>
      <TooltipTrigger asChild>
        <button
          type="button"
          data-agent-sort-item="true"
          data-agent-sort-id={agent.id}
          draggable={false}
          onDragStart={preventNativeDrag}
          onPointerDown={canSort ? onPointerDown : undefined}
          onKeyDown={canSort ? onKeyDown : undefined}
          aria-label={label}
          aria-description={canSort ? reorderHint : undefined}
          aria-current={isActive ? 'page' : undefined}
          onClick={() => useWorkspaceStore.getState().openDirectChat(projectId, agent.id)}
          className={cn(
            'relative inline-flex size-7 items-center justify-center rounded-[28%] hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-ring aria-[current=page]:ring-2 aria-[current=page]:ring-brand-text',
            canSort ? (isDraggingAny ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-pointer'
          )}
        >
          <AgentAvatar agent={agent} size="sm" className="size-6.5" />
          {mode === 'waiting' && <DirectWaitingBadge variant="avatar" />}
          {mode === 'loading' && <DirectThinkingBubble variant="avatar" />}
          {mode === 'unread' && <DirectUnreadBadge count={unreadCount} variant="avatar" />}
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={8}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
})
