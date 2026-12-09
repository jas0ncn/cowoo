import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { formatUnreadCount, useDirectGroupStatus } from '@/state/direct-thread-status-store'

const BUBBLE_HAIRLINE = 'color-mix(in oklab, var(--foreground) 15%, transparent)'

export function DirectThinkingBubble({
  variant = 'avatar'
}: {
  readonly variant?: 'avatar' | 'overflow'
}) {
  if (variant === 'overflow') {
    return (
      <svg
        aria-hidden="true"
        width="17"
        height="12"
        viewBox="0 0 17 12"
        overflow="visible"
        className="pointer-events-none absolute -top-[5px] -right-[3px] z-10"
      >
        <rect
          x="0.5"
          y="0.75"
          width="16"
          height="10.5"
          rx="5.25"
          fill="var(--sidebar)"
          stroke="var(--sidebar)"
          strokeWidth="3.5"
        />
        <rect
          x="0.5"
          y="0.75"
          width="16"
          height="10.5"
          rx="5.25"
          fill="var(--popover)"
          stroke={BUBBLE_HAIRLINE}
          strokeWidth="0.9"
        />
        <circle
          cx="5"
          cy="6"
          r="1.15"
          fill="var(--brand-text)"
          className="dm-thinking-dot dm-thinking-dot-1"
        />
        <circle
          cx="8.5"
          cy="6"
          r="1.15"
          fill="var(--brand-text)"
          className="dm-thinking-dot dm-thinking-dot-2"
        />
        <circle
          cx="12"
          cy="6"
          r="1.15"
          fill="var(--brand-text)"
          className="dm-thinking-dot dm-thinking-dot-3"
        />
      </svg>
    )
  }

  return (
    <svg
      aria-hidden="true"
      width="20"
      height="15"
      viewBox="0 0 20 15"
      overflow="visible"
      className="pointer-events-none absolute -top-1.5 -right-0.5 z-10"
    >
      {/* Cutout layer paints both pill and tail bead in --sidebar with 1.75px outward stroke. */}
      <rect
        x="1.5"
        y="0.5"
        width="18"
        height="11"
        rx="5.5"
        fill="var(--sidebar)"
        stroke="var(--sidebar)"
        strokeWidth="3.5"
      />
      <circle
        cx="3.2"
        cy="12.6"
        r="1.6"
        fill="var(--sidebar)"
        stroke="var(--sidebar)"
        strokeWidth="3.5"
      />
      <rect
        x="1.5"
        y="0.5"
        width="18"
        height="11"
        rx="5.5"
        fill="var(--popover)"
        stroke={BUBBLE_HAIRLINE}
        strokeWidth="0.9"
      />
      <circle
        cx="3.2"
        cy="12.6"
        r="1.6"
        fill="var(--popover)"
        stroke={BUBBLE_HAIRLINE}
        strokeWidth="0.9"
      />
      <circle
        cx="6.7"
        cy="6"
        r="1.25"
        fill="var(--brand-text)"
        className="dm-thinking-dot dm-thinking-dot-1"
      />
      <circle
        cx="10.5"
        cy="6"
        r="1.25"
        fill="var(--brand-text)"
        className="dm-thinking-dot dm-thinking-dot-2"
      />
      <circle
        cx="14.3"
        cy="6"
        r="1.25"
        fill="var(--brand-text)"
        className="dm-thinking-dot dm-thinking-dot-3"
      />
    </svg>
  )
}

export function DirectUnreadBadge({
  count,
  variant = 'avatar'
}: {
  readonly count: number
  readonly variant?: 'avatar' | 'overflow'
}) {
  const isSingleDigit = count < 10
  const isOverflow = count > 99
  return (
    <span
      aria-hidden="true"
      className={cn(
        'dm-bubble-cutout dm-unread-badge pointer-events-none absolute z-10 inline-flex h-[15px] items-center justify-center rounded-full bg-brand text-primary-foreground',
        variant === 'overflow' ? '-top-[5px] -right-1' : '-top-1 -right-[3px]',
        isSingleDigit ? 'w-[15px]' : 'min-w-[15px] px-[3.5px]',
        isOverflow && 'dm-unread-badge-overflow'
      )}
    >
      {formatUnreadCount(count)}
    </span>
  )
}

export const CollapsedProjectDirectIndicator = memo(function CollapsedProjectDirectIndicator({
  projectId
}: {
  readonly projectId: string
}) {
  const { t } = useTranslation()
  const { mode, loadingCount, unreadCount } = useDirectGroupStatus(projectId, null)
  if (mode === 'idle') return null

  const label =
    mode === 'loading'
      ? t('sidebar.projectDmThinking', { count: loadingCount })
      : t('sidebar.projectDmUnread', { count: unreadCount })

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {mode === 'loading' ? (
          <span
            aria-label={label}
            className="ml-1 inline-flex h-[15px] shrink-0 items-center gap-[2.5px] rounded-full bg-brand-soft px-[5px]"
          >
            <span className="dm-thinking-dot dm-thinking-dot-1 size-[2.8px] rounded-full bg-brand-text" />
            <span className="dm-thinking-dot dm-thinking-dot-2 size-[2.8px] rounded-full bg-brand-text" />
            <span className="dm-thinking-dot dm-thinking-dot-3 size-[2.8px] rounded-full bg-brand-text" />
          </span>
        ) : (
          <span
            aria-label={label}
            className={cn(
              'dm-collapsed-unread-badge ml-1 inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-brand px-1 text-primary-foreground',
              unreadCount > 99 && 'dm-collapsed-unread-badge-overflow'
            )}
          >
            {formatUnreadCount(unreadCount)}
          </span>
        )}
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={8}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
})
