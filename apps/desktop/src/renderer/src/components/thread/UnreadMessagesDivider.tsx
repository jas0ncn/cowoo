import { useTranslation } from 'react-i18next'
import { formatUnreadCount } from '@/state/thread-status-selectors'

interface UnreadMessagesDividerProps {
  readonly count: number
}

export function UnreadMessagesDivider({ count }: UnreadMessagesDividerProps) {
  const { t } = useTranslation()
  const displayCount = formatUnreadCount(count)

  return (
    <div
      role="separator"
      aria-label={t('workspace.newMessagesDivider', { count, displayCount })}
      className="flex select-none items-center gap-3 pt-1 pb-3"
    >
      <span
        aria-hidden="true"
        className="h-px flex-1 bg-gradient-to-r from-transparent to-brand/25"
      />
      <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-brand/25 bg-brand-soft px-3 py-0.5 text-[11px] font-medium text-brand-text">
        <span aria-hidden="true" className="size-1.5 rounded-full bg-brand" />
        <span>{t('workspace.newMessagesDivider', { count, displayCount })}</span>
      </span>
      <span
        aria-hidden="true"
        className="h-px flex-1 bg-gradient-to-l from-transparent to-brand/25"
      />
    </div>
  )
}
