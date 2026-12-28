import type { ArtifactRevisionSummary } from '@cowoo/shared'
import { RotateCcw } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'

export interface CompareModeOption<T extends string> {
  readonly id: T
  readonly label: string
}

export function ArtifactCompareHeader<T extends string = string>({
  revision,
  archived,
  restoring,
  summary,
  modes,
  activeMode,
  extraActions,
  onModeChange,
  onRestore,
  onClose
}: {
  readonly revision: ArtifactRevisionSummary
  readonly archived: boolean
  readonly restoring: boolean
  readonly summary?: string
  readonly modes?: readonly CompareModeOption<NoInfer<T>>[]
  readonly activeMode?: T
  readonly extraActions?: ReactNode
  onModeChange?(next: NoInfer<T>): void
  onRestore(): void
  onClose(): void
}) {
  const { t } = useTranslation()

  return (
    <div
      data-artifact-compare-header
      className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-muted/40 px-3 py-1.5 text-xs"
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className="truncate font-medium text-foreground">
          {t('studio.comparingWith', { version: revision.revNum })}
        </span>
        {summary && (
          <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{summary}</span>
        )}
      </div>

      {modes && modes.length > 1 && activeMode && onModeChange && (
        <div
          role="tablist"
          aria-label={t('studio.compare')}
          className="inline-flex shrink-0 items-center rounded-md bg-muted/80 p-0.5 text-[11px]"
        >
          {modes.map((option) => (
            <button
              key={option.id}
              type="button"
              role="tab"
              aria-selected={activeMode === option.id}
              data-compare-mode={option.id}
              onClick={() => onModeChange(option.id)}
              className={cn(
                'flex h-6 items-center rounded-[5px] px-2 font-medium whitespace-nowrap transition-colors',
                activeMode === option.id
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
      )}

      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        {extraActions}
        {!archived && (
          <Button size="xs" variant="outline" disabled={restoring} onClick={onRestore}>
            <RotateCcw className="size-3" />
            <span>{t('studio.restoreVersion', { version: revision.revNum })}</span>
          </Button>
        )}
        <Button size="xs" variant="ghost" onClick={onClose}>
          {t('studio.exitCompare')}
        </Button>
      </div>
    </div>
  )
}
