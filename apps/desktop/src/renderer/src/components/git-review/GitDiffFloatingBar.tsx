import { CornerDownLeft, MessageSquare, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { DiffRoutingOption } from './diff-selection-routing'

export function GitDiffFloatingBar({
  rangeLabel,
  lineCount,
  primaryRoute,
  authorCount,
  onOpenInlineAsk,
  onAddToComposer,
  onClear
}: {
  readonly rangeLabel: string
  readonly lineCount: number
  readonly primaryRoute: DiffRoutingOption | undefined
  readonly authorCount: number
  onOpenInlineAsk(): void
  onAddToComposer(): void
  onClear(): void
}) {
  const { t } = useTranslation()

  const authorBadge = primaryRoute?.isAuthorMatch
    ? authorCount > 1
      ? t('diff.selectionMultiAuthors', {
          count: authorCount,
          defaultValue: '{{count}} authors'
        })
      : `@${primaryRoute.agentName}`
    : null

  return (
    <div
      role="toolbar"
      aria-label={t('diff.selectionActions', 'Diff selection actions')}
      onPointerDown={(e) => e.stopPropagation()}
      className="pointer-events-auto inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-xl border border-border/90 bg-popover/95 px-2.5 py-1.5 font-sans text-[11.5px] shadow-sm"
    >
      <span className="flex items-center gap-1.5 border-r border-border/80 pr-2">
        <span className="font-mono text-[11px] font-semibold text-brand-text">{rangeLabel}</span>
        {lineCount > 1 && (
          <span className="text-[11px] text-muted-foreground">
            {t('diff.selectedLinesCount', { count: lineCount, defaultValue: '{{count}} lines' })}
          </span>
        )}
        {authorBadge && (
          <span className="rounded-md bg-brand-soft px-1.5 py-0.5 text-[10px] font-medium text-brand-text">
            {authorBadge}
          </span>
        )}
      </span>

      <button
        type="button"
        onClick={onOpenInlineAsk}
        className="inline-flex items-center gap-1 rounded-lg bg-primary px-2.5 py-1 font-medium text-primary-foreground shadow-xs transition-colors hover:bg-primary-hover"
      >
        <MessageSquare className="size-3" />
        <span>{t('diff.askAction', 'Ask')}</span>
        <kbd className="ml-0.5 font-mono text-[9.5px] opacity-80">⌘K</kbd>
      </button>

      <button
        type="button"
        onClick={onAddToComposer}
        className="inline-flex items-center gap-1 rounded-lg border border-border/80 bg-secondary/90 px-2.5 py-1 font-medium text-secondary-foreground transition-colors hover:bg-accent"
      >
        <CornerDownLeft className="size-3" />
        <span>{t('diff.addToComposer', 'Add to composer')}</span>
        <kbd className="ml-0.5 font-mono text-[9.5px] opacity-70">⌘L</kbd>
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
