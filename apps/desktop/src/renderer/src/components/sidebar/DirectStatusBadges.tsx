import { cn } from '@/lib/class-names'
import { formatUnreadCount } from '@/state/thread-status-selectors'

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
