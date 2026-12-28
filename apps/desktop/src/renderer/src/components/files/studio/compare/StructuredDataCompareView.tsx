import type { ArtifactRevisionSummary } from '@cowoo/shared'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/class-names'
import { ArtifactCompareHeader } from './ArtifactCompareHeader'
import { computeStructuredDiff, type StructuredDiffOutcome } from './structured-data-diff'
import { TextDiffBody } from './TextDiffBody'
import { useRevisionRestore, useRevisionText } from './use-revision-content'

type StructuredCompareMode = 'structured' | 'source'

export function StructuredDataCompareView({
  threadId,
  artifactId,
  revision,
  kind,
  currentText,
  archived,
  onClose,
  onRestored
}: {
  readonly threadId: string
  readonly artifactId: string
  readonly revision: ArtifactRevisionSummary
  readonly kind: 'json' | 'yaml'
  readonly currentText: string
  readonly archived: boolean
  onClose(): void
  onRestored?(): void
}) {
  const { t } = useTranslation()
  const [mode, setMode] = useState<StructuredCompareMode>('structured')
  const [changesOnly, setChangesOnly] = useState(true)
  const { text: beforeText, error } = useRevisionText(threadId, artifactId, revision.id)
  const { restoring, restore } = useRevisionRestore(
    threadId,
    artifactId,
    revision.id,
    onClose,
    onRestored
  )
  const [outcome, setOutcome] = useState<StructuredDiffOutcome | null>(null)

  useEffect(() => {
    if (beforeText === null) {
      setOutcome(null)
      return
    }
    let active = true
    void computeStructuredDiff(beforeText, currentText, kind).then((result) => {
      if (active) setOutcome(result)
    })
    return () => {
      active = false
    }
  }, [beforeText, currentText, kind])

  const summary =
    outcome && outcome.ok
      ? t('studio.compareStructuredSummary', {
          added: outcome.added,
          removed: outcome.removed,
          modified: outcome.modified
        })
      : undefined

  const visibleEntries =
    outcome && outcome.ok
      ? changesOnly
        ? outcome.entries.filter((entry) => entry.kind !== 'unchanged')
        : outcome.entries
      : []

  return (
    <div className="flex h-full min-h-0 flex-col bg-background" data-structured-compare-view>
      <ArtifactCompareHeader
        revision={revision}
        archived={archived}
        restoring={restoring}
        summary={summary}
        activeMode={mode}
        modes={[
          { id: 'structured', label: t('studio.compareModeStructuredDiff') },
          { id: 'source', label: t('studio.compareModeSourceDiff') }
        ]}
        onModeChange={setMode}
        onRestore={() => void restore()}
        onClose={onClose}
      />

      {error ? (
        <p className="p-4 text-xs text-destructive">{t('artifacts.requestFailed')}</p>
      ) : beforeText === null ? (
        <p className="p-4 text-xs text-muted-foreground">{t('files.loading')}</p>
      ) : mode === 'source' ? (
        <TextDiffBody beforeText={beforeText} currentText={currentText} mode="inline" />
      ) : !outcome ? (
        <p className="p-4 text-xs text-muted-foreground">{t('files.loading')}</p>
      ) : !outcome.ok ? (
        <div className="space-y-2 p-4 text-xs">
          <p className="text-destructive">{outcome.message}</p>
          <button
            type="button"
            className="font-medium text-brand-text hover:underline"
            onClick={() => setMode('source')}
          >
            {t('studio.compareModeSourceDiff')}
          </button>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center justify-between border-b border-border/60 bg-muted/20 px-3 py-1.5 text-[11px]">
            <div className="inline-flex rounded-md bg-muted/80 p-0.5">
              {[
                { id: true, label: t('studio.compareFilterChanged') },
                { id: false, label: t('studio.compareFilterAll') }
              ].map((opt) => (
                <button
                  key={String(opt.id)}
                  type="button"
                  aria-pressed={changesOnly === opt.id}
                  data-structured-filter={opt.id ? 'changed' : 'all'}
                  onClick={() => setChangesOnly(opt.id)}
                  className={cn(
                    'flex h-5 items-center rounded-[5px] px-2 font-medium transition-colors',
                    changesOnly === opt.id
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <span className="text-muted-foreground tabular-nums">{visibleEntries.length}</span>
          </div>

          <div className="min-h-0 flex-1 overflow-auto">
            {visibleEntries.length === 0 ? (
              <p className="p-4 text-xs text-muted-foreground">{t('studio.compareNoChanges')}</p>
            ) : (
              <div className="divide-y divide-border/40 font-mono text-xs">
                {visibleEntries.map((entry) => (
                  <div
                    key={`${entry.kind}:${entry.path}`}
                    data-structured-diff-kind={entry.kind}
                    className={cn(
                      'grid grid-cols-[4.5rem_minmax(0,1fr)_minmax(0,1.4fr)] items-baseline gap-2 px-3 py-1.5',
                      entry.kind === 'added' && 'bg-status-ready/12',
                      entry.kind === 'removed' && 'bg-destructive/12',
                      entry.kind === 'modified' && 'bg-status-attention/12'
                    )}
                  >
                    <span
                      className={cn(
                        'font-sans text-[10.5px] font-medium',
                        entry.kind === 'added' && 'text-status-ready',
                        entry.kind === 'removed' && 'text-destructive',
                        entry.kind === 'modified' && 'text-brand-text',
                        entry.kind === 'unchanged' && 'text-muted-foreground'
                      )}
                    >
                      {t(`studio.compareKind_${entry.kind}`)}
                    </span>
                    <span className="min-w-0 truncate text-foreground" title={entry.path}>
                      {entry.path}
                    </span>
                    <div className="min-w-0 break-all">
                      {entry.kind === 'modified' ? (
                        <span className="inline-flex flex-wrap items-baseline gap-1.5">
                          <span className="text-muted-foreground line-through">{entry.before}</span>
                          <span aria-hidden="true" className="text-muted-foreground">
                            →
                          </span>
                          <span className="font-medium text-foreground">{entry.after}</span>
                        </span>
                      ) : entry.kind === 'added' ? (
                        <span className="font-medium text-foreground">{entry.after}</span>
                      ) : entry.kind === 'removed' ? (
                        <span className="text-muted-foreground line-through">{entry.before}</span>
                      ) : (
                        <span className="text-muted-foreground">{entry.after}</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
