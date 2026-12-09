import type { Agent } from '@cowoo/shared'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useDirectAgentStatus } from '@/state/direct-thread-status-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { AgentAvatar } from './AgentAvatar'
import { DirectThinkingBubble, DirectUnreadBadge } from './DirectStatusBadges'

interface ProjectAgentAvatarItemProps {
  readonly agent: Agent
  readonly projectId: string
  readonly isActive: boolean
}

export const ProjectAgentAvatarItem = memo(function ProjectAgentAvatarItem({
  agent,
  projectId,
  isActive
}: ProjectAgentAvatarItemProps) {
  const { t } = useTranslation()
  const { mode, loading, unreadCount } = useDirectAgentStatus(projectId, agent.id)

  const label = loading
    ? unreadCount > 0
      ? t('sidebar.dmThinkingWithUnread', { name: agent.name, count: unreadCount })
      : t('sidebar.dmThinking', { name: agent.name })
    : unreadCount > 0
      ? t('sidebar.dmUnread', { name: agent.name, count: unreadCount })
      : agent.name

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          aria-current={isActive ? 'page' : undefined}
          onClick={() => useWorkspaceStore.getState().openDirectChat(projectId, agent.id)}
          className="relative inline-flex size-7 items-center justify-center rounded-[28%] hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-ring aria-[current=page]:ring-2 aria-[current=page]:ring-brand-text"
        >
          <AgentAvatar agent={agent} size="sm" className="size-6.5" />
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
