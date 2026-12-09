import { ChevronUp } from 'lucide-react'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useDirectGroupStatus } from '@/state/direct-thread-status-store'
import { DirectThinkingBubble, DirectUnreadBadge } from './DirectStatusBadges'

interface ProjectAgentOverflowButtonProps {
  readonly projectId: string
  readonly hiddenAgentIds: ReadonlySet<string>
  readonly hiddenCount: number
  readonly expanded: boolean
  readonly listId: string
  readonly onToggle: () => void
}

export const ProjectAgentOverflowButton = memo(function ProjectAgentOverflowButton({
  projectId,
  hiddenAgentIds,
  hiddenCount,
  expanded,
  listId,
  onToggle
}: ProjectAgentOverflowButtonProps) {
  const { t } = useTranslation()
  const { mode, loadingCount, unreadCount } = useDirectGroupStatus(projectId, hiddenAgentIds)

  const label = expanded
    ? t('sidebar.collapseAgents')
    : loadingCount > 0 && unreadCount > 0
      ? t('sidebar.expandAgentsWithBoth', { loading: loadingCount, unread: unreadCount })
      : loadingCount > 0
        ? t('sidebar.expandAgentsWithLoading', { loading: loadingCount })
        : unreadCount > 0
          ? t('sidebar.expandAgentsWithUnread', { unread: unreadCount })
          : t('sidebar.expandAgents')

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={onToggle}
          className="relative inline-flex h-7 min-w-7 items-center justify-center rounded-[28%] bg-muted/80 px-1.5 text-[11px] font-medium tabular-nums text-muted-foreground transition hover:bg-sidebar-accent hover:text-foreground"
        >
          {expanded ? <ChevronUp className="size-3.5" /> : `+${hiddenCount}`}
          {!expanded && mode === 'loading' && <DirectThinkingBubble variant="overflow" />}
          {!expanded && mode === 'unread' && (
            <DirectUnreadBadge count={unreadCount} variant="overflow" />
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={8}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
})
