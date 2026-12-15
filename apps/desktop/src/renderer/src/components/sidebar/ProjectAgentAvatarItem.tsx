import type { Agent } from '@cowoo/shared'
import { Plug, Settings2 } from 'lucide-react'
import { ContextMenu } from 'radix-ui'
import { memo, useState, type DragEvent, type KeyboardEvent, type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { useConnectorsStore } from '@/state/connectors-store'
import { useDirectAgentStatus } from '@/state/thread-status-hooks'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { AgentAvatar } from '@/components/avatar/AgentAvatar'
import { DirectUnreadBadge } from './DirectStatusBadges'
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
  const hasAgentBot = useConnectorsStore(
    (state) => state.providers.feishu?.agentBots.some((bot) => bot.agentId === agent.id) ?? false
  )
  const [menuOpen, setMenuOpen] = useState(false)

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
    <ContextMenu.Root onOpenChange={setMenuOpen}>
      <Tooltip open={isDraggingAny || menuOpen ? false : undefined}>
        <ContextMenu.Trigger asChild>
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
                'relative inline-flex size-10 items-center justify-center rounded-[28%] hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-ring aria-[current=page]:bg-brand-soft aria-[current=page]:ring-1 aria-[current=page]:ring-brand/25',
                canSort ? (isDraggingAny ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-pointer'
              )}
            >
              <AgentAvatar
                agent={agent}
                activity={waiting ? 'waiting' : loading ? 'working' : 'idle'}
                className="size-full"
              />
              {mode === 'waiting' && <DirectWaitingBadge variant="avatar" />}
              {mode === 'unread' && <DirectUnreadBadge count={unreadCount} variant="avatar" />}
            </button>
          </TooltipTrigger>
        </ContextMenu.Trigger>
        <TooltipContent side="bottom" sideOffset={8}>
          {label}
        </TooltipContent>
      </Tooltip>
      <ContextMenu.Portal>
        <ContextMenu.Content
          collisionPadding={8}
          className="z-50 min-w-36 rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-xl"
        >
          <ContextMenu.Item
            className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] outline-none data-[highlighted]:bg-accent"
            onSelect={() =>
              useUiShellStore.getState().inspectAgent({ projectId, agentId: agent.id })
            }
          >
            <Settings2 className="size-3.5" />
            {t('agent.configure', 'Configure')}
          </ContextMenu.Item>
          <ContextMenu.Item
            className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] outline-none data-[highlighted]:bg-accent"
            onSelect={() => useUiShellStore.getState().openAgentConnector(projectId, agent.id)}
          >
            <Plug className="size-3.5" />
            {hasAgentBot
              ? t('connectors.feishuBot', 'Feishu Bot')
              : t('connectors.createFeishuBot', 'Create Feishu Bot')}
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
})
