import { X } from 'lucide-react'
import { useTranslation } from 'react-i18next'

export function GitDiffFloatingBar({
  onOpenInlineAsk,
  onAddToComposer,
  onClear
}: {
  onOpenInlineAsk(): void
  onAddToComposer(): void
  onClear(): void
}) {
  const { t } = useTranslation()

  return (
    <div
      role="toolbar"
      aria-label={t('diff.selectionActions', 'Diff selection actions')}
      onPointerDown={(e) => e.stopPropagation()}
      className="pointer-events-auto inline-flex max-w-full items-center gap-1 rounded-xl border border-border/90 bg-popover/95 px-2 py-1 font-sans text-xs shadow-sm"
    >
      <button
        type="button"
        onClick={onOpenInlineAsk}
        className="inline-flex h-6 items-center rounded-lg bg-primary px-2.5 font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary-hover"
      >
        {t('diff.askAction', 'Ask')}
      </button>

      <button
        type="button"
        onClick={onAddToComposer}
        className="inline-flex h-6 items-center rounded-lg border border-border/80 bg-secondary/90 px-2.5 font-medium text-secondary-foreground transition-colors hover:bg-accent"
      >
        {t('diff.addToComposer', 'Add to composer')}
      </button>

      <button
        type="button"
        title={t('common.cancel', 'Cancel')}
        aria-label={t('common.cancel', 'Cancel')}
        onClick={onClear}
        className="inline-flex size-6 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        <X className="size-3.5" />
      </button>
    </div>
  )
}
