import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { useCollapsedProjectStatus } from '@/state/thread-status-hooks'
import { formatUnreadCount } from '@/state/thread-status-selectors'

export function UnreadCountBadge({
  count,
  variant = 'solid',
  className
}: {
  readonly count: number
  readonly variant?: 'solid' | 'soft'
  readonly className?: string
}) {
  if (count <= 0) return null
  const isOverflow = count > 99
  return (
    <span
      aria-hidden="true"
      className={cn(
        'sidebar-count-badge inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full px-1',
        variant === 'soft' ? 'bg-brand-soft text-brand-text' : 'bg-brand text-primary-foreground',
        isOverflow && 'sidebar-count-badge-overflow',
        className
      )}
    >
      {formatUnreadCount(count)}
    </span>
  )
}

export function WaitingAlertBadge({
  label,
  className
}: {
  readonly label?: string
  readonly className?: string
}) {
  return (
    <span
      aria-label={label}
      aria-hidden={label ? undefined : 'true'}
      className={cn(
        'dm-waiting-badge inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-status-attention-solid text-status-attention-solid-foreground',
        className
      )}
    >
      !
    </span>
  )
}

export function DirectWaitingBadge({
  variant = 'avatar'
}: {
  readonly variant?: 'avatar' | 'overflow'
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'dm-bubble-cutout dm-waiting-badge pointer-events-none absolute z-10 inline-flex size-[15px] items-center justify-center rounded-full bg-status-attention-solid text-status-attention-solid-foreground',
        variant === 'overflow' ? '-top-[5px] -right-1' : '-top-1 -right-[3px]'
      )}
    >
      !
    </span>
  )
}

export const CollapsedProjectIndicator = memo(function CollapsedProjectIndicator({
  projectId
}: {
  readonly projectId: string
}) {
  const { t } = useTranslation()
  const { mode, waitingCount, loadingCount, taskUnreadCount, dmUnreadCount, totalUnreadCount } =
    useCollapsedProjectStatus(projectId)
  if (mode === 'idle') return null

  const parts: string[] = []
  if (waitingCount > 0) parts.push(t('sidebar.projectSummaryWaiting', { count: waitingCount }))
  if (loadingCount > 0) parts.push(t('sidebar.projectSummaryRunning', { count: loadingCount }))
  if (totalUnreadCount > 0) {
    if (taskUnreadCount > 0 && dmUnreadCount > 0) {
      parts.push(
        t('sidebar.projectSummaryUnreadBreakdown', {
          total: totalUnreadCount,
          task: taskUnreadCount,
          direct: dmUnreadCount
        })
      )
    } else {
      parts.push(t('sidebar.projectSummaryUnread', { count: totalUnreadCount }))
    }
  }
  const label = parts.join(' · ')

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {mode === 'waiting' ? (
          <span aria-label={label} className="ml-1 inline-flex shrink-0 items-center">
            <WaitingAlertBadge />
          </span>
        ) : mode === 'loading' ? (
          <span
            aria-label={label}
            className="ml-1 inline-flex h-[15px] shrink-0 items-center gap-[2.5px] rounded-full bg-brand-soft px-[5px]"
          >
            <span className="dm-thinking-dot dm-thinking-dot-1 size-[2.8px] rounded-full bg-brand-text" />
            <span className="dm-thinking-dot dm-thinking-dot-2 size-[2.8px] rounded-full bg-brand-text" />
            <span className="dm-thinking-dot dm-thinking-dot-3 size-[2.8px] rounded-full bg-brand-text" />
          </span>
        ) : (
          <span aria-label={label} className="ml-1 inline-flex shrink-0 items-center">
            <UnreadCountBadge count={totalUnreadCount} variant="solid" />
          </span>
        )}
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={8}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
})
