import { ChevronUp, Keyboard } from 'lucide-react'
import { memo, type DragEvent, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useDirectGroupStatus } from '@/state/thread-status-hooks'
import { DirectUnreadBadge } from './DirectStatusBadges'
import { DirectWaitingBadge } from './SidebarStatusBadges'

interface ProjectAgentOverflowButtonProps {
  readonly projectId: string
  readonly hiddenAgentIds: ReadonlySet<string>
  readonly hiddenCount: number
  readonly expanded: boolean
  readonly listId: string
  readonly onToggle: () => void
  readonly buttonRef?: RefObject<HTMLButtonElement | null>
  readonly isDraggingAny?: boolean
}

function preventNativeDrag(event: DragEvent<HTMLButtonElement>): void {
  event.preventDefault()
  event.stopPropagation()
}

export const ProjectAgentOverflowButton = memo(function ProjectAgentOverflowButton({
  projectId,
  hiddenAgentIds,
  hiddenCount,
  expanded,
  listId,
  onToggle,
  buttonRef,
  isDraggingAny
}: ProjectAgentOverflowButtonProps) {
  const { t } = useTranslation()
  const { mode, waitingCount, loadingCount, unreadCount } = useDirectGroupStatus(
    projectId,
    hiddenAgentIds
  )

  const detailParts: string[] = []
  if (waitingCount > 0)
    detailParts.push(t('sidebar.projectSummaryWaiting', { count: waitingCount }))
  if (loadingCount > 0)
    detailParts.push(t('sidebar.projectSummaryRunning', { count: loadingCount }))
  if (unreadCount > 0) detailParts.push(t('sidebar.projectSummaryUnread', { count: unreadCount }))

  const label = expanded
    ? t('sidebar.collapseAgents')
    : detailParts.length > 0
      ? `${t('sidebar.expandAgents')} · ${detailParts.join(' · ')}`
      : t('sidebar.expandAgents')

  return (
    <Tooltip open={isDraggingAny ? false : undefined}>
      <TooltipTrigger asChild>
        <button
          ref={buttonRef}
          type="button"
          draggable={false}
          onDragStart={preventNativeDrag}
          aria-label={label}
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={onToggle}
          className="relative inline-flex h-10 min-w-10 items-center justify-center rounded-[28%] bg-muted/80 px-1.5 text-[11px] font-medium tabular-nums text-muted-foreground transition hover:bg-sidebar-accent hover:text-foreground"
        >
          {expanded ? <ChevronUp className="size-3.5" /> : `+${hiddenCount}`}
          {!expanded && mode === 'loading' && (
            <Keyboard
              aria-hidden
              className="absolute -right-1 -top-1 size-3.5 bg-sidebar text-status-working"
            />
          )}
          {!expanded && mode === 'waiting' && <DirectWaitingBadge variant="overflow" />}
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
