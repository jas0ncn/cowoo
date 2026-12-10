import type { AgentAssetRevision } from '@cowoo/shared'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/class-names'
import { computeLineDiff } from './growth-diff'

function formatAssetPath(revision: AgentAssetRevision): string {
  switch (revision.assetKind) {
    case 'memory_topic':
      return `memory/${revision.assetKey}.md`
    case 'skill':
      return `skills/${revision.assetKey}/SKILL.md`
    default:
      return revision.assetKey
  }
}

function operationBadgeVariant(
  operation: AgentAssetRevision['operation']
): 'ready' | 'brand' | 'destructive' {
  switch (operation) {
    case 'create':
      return 'ready'
    case 'update':
      return 'brand'
    case 'delete':
      return 'destructive'
  }
}

export function GrowthRevisionDiffBlock({ revision }: { readonly revision: AgentAssetRevision }) {
  const { t } = useTranslation()
  const lines = useMemo(
    () => computeLineDiff(revision.beforeContent, revision.afterContent),
    [revision.beforeContent, revision.afterContent]
  )

  return (
    <section
      data-slot="growth-revision-diff"
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-3 py-2">
        <span className="truncate font-mono text-xs font-medium text-foreground select-text">
          {formatAssetPath(revision)}
        </span>
        <div className="flex items-center gap-1.5">
          <Badge variant={operationBadgeVariant(revision.operation)} className="text-[10px]">
            {t(`growth.op_${revision.operation}`, revision.operation)}
          </Badge>
          {revision.revertedAt !== null && (
            <Badge variant="neutral" className="text-[10px]">
              {t('growth.reverted', 'Reverted')}
            </Badge>
          )}
        </div>
      </header>
      {lines.length === 0 ? (
        <p className="px-3 py-2 font-mono text-xs text-muted-foreground">
          {t('growth.emptyDiff', 'No content changes.')}
        </p>
      ) : (
        <div className="max-h-72 overflow-auto font-mono text-[11.5px] leading-[1.55] select-text">
          {lines.map((line, idx) => (
            <div
              key={idx}
              className={cn(
                'flex gap-2 px-3 py-px whitespace-pre-wrap break-all',
                line.kind === 'add' && 'bg-status-ready/12 text-foreground',
                line.kind === 'remove' && 'bg-destructive/10 text-foreground'
              )}
            >
              <span className="w-7 shrink-0 text-right text-[10px] text-muted-foreground/70 tabular-nums select-none">
                {line.oldLine ?? ''}
              </span>
              <span className="w-7 shrink-0 text-right text-[10px] text-muted-foreground/70 tabular-nums select-none">
                {line.newLine ?? ''}
              </span>
              <span
                aria-hidden="true"
                className={cn(
                  'w-3 shrink-0 select-none',
                  line.kind === 'add' && 'text-status-ready',
                  line.kind === 'remove' && 'text-destructive',
                  line.kind === 'context' && 'text-muted-foreground/50'
                )}
              >
                {line.kind === 'add' ? '+' : line.kind === 'remove' ? '-' : ' '}
              </span>
              <span className="min-w-0 flex-1">{line.text || ' '}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
