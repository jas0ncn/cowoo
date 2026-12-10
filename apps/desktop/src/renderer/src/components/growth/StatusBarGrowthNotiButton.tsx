import { Sparkles } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Popover, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/class-names'
import { useGrowthEventsStore } from '@/state/growth-events-store'
import { GrowthNotiPopover } from './GrowthNotiPopover'

interface StatusBarGrowthNotiButtonProps {
  readonly onOpenDomainMap?: (projectId: string) => void
  readonly onRefreshViaLearn?: (projectId: string) => void
  readonly className?: string
}

export function StatusBarGrowthNotiButton({
  onOpenDomainMap,
  onRefreshViaLearn,
  className
}: StatusBarGrowthNotiButtonProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const unreadCount = useGrowthEventsStore((s) => s.unreadCount)
  const hasUnread = unreadCount > 0
  const label = hasUnread
    ? t('growth.statusBarButtonUnread', {
        count: unreadCount,
        defaultValue: 'Growth Activity ({{count}} unread)'
      })
    : t('growth.statusBarButton', 'Growth Activity')

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-slot="status-bar-growth-noti-button"
          aria-label={label}
          title={label}
          className={cn(
            'relative inline-flex h-5 items-center gap-1 rounded px-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
            hasUnread && 'text-foreground',
            className
          )}
        >
          <Sparkles className={cn('size-3.5 shrink-0', hasUnread && 'text-brand-text')} />
          {hasUnread && (
            <span className="inline-flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-semibold text-primary-foreground tabular-nums">
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <GrowthNotiPopover
        onClose={() => setOpen(false)}
        onOpenDomainMap={onOpenDomainMap}
        onRefreshViaLearn={onRefreshViaLearn}
      />
    </Popover>
  )
}
