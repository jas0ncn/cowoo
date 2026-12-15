import { CornerDownLeft, MessageSquare, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'

export function GitMultiSelectDock({
  count,
  onAsk,
  onQuote,
  onClear
}: {
  readonly count: number
  onAsk(): void
  onQuote(): void
  onClear(): void
}) {
  const { t } = useTranslation()
  if (count === 0) return null

  return (
    <div className="pointer-events-none sticky bottom-2 z-20 flex justify-center px-1.5 pt-2">
      <div
        role="toolbar"
        aria-label={t('diff.selectionActions', 'Diff selection actions')}
        className="pointer-events-auto flex w-full items-center justify-between gap-1.5 rounded-xl border border-border/90 bg-popover/95 px-2 py-1.5 text-[11px] shadow-xl ring-1 ring-brand/15 backdrop-blur-md"
      >
        <span className="truncate font-medium text-brand-text">
          {t('diff.selectedFilesCount', { count, defaultValue: '{{count}} selected' })}
        </span>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            title={`${t('diff.askShort', 'Ask')} (⌘K)`}
            onClick={onAsk}
            className="inline-flex items-center gap-1 rounded-lg bg-primary px-2 py-1 font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
          >
            <MessageSquare className="size-3" />
            <span>{t('diff.askShort', 'Ask')}</span>
          </button>
          <button
            type="button"
            title={`${t('diff.quoteShort', 'Quote')} (⌘L)`}
            onClick={onQuote}
            className="inline-flex items-center gap-1 rounded-lg border border-border/80 bg-secondary/90 px-2 py-1 font-medium text-secondary-foreground transition-colors hover:bg-accent"
          >
            <CornerDownLeft className="size-3" />
            <span>{t('diff.quoteShort', 'Quote')}</span>
          </button>
          <button
            type="button"
            title={t('common.cancel', 'Cancel')}
            aria-label={t('common.cancel', 'Cancel')}
            onClick={onClear}
            className="inline-flex size-5 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="size-3" />
          </button>
        </div>
      </div>
    </div>
  )
}
