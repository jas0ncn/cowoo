import type { GitCommitSummary } from '@cowoo/shared'
import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  formatFullMessageTimestamp,
  formatMessageTimestamp
} from '@/components/thread/message-timestamp'
import { Button } from '@/components/ui/button'

export function GitHistoryCommitSummary({
  meta,
  totalFiles,
  totalAdditions,
  totalDeletions,
  commitIndex,
  totalCommits,
  backLabel,
  onBack,
  onStepCommit,
  onQuoteWholeCommit,
  onAskWholeCommit
}: {
  readonly meta: GitCommitSummary
  readonly totalFiles: number
  readonly totalAdditions: number
  readonly totalDeletions: number
  readonly commitIndex: number
  readonly totalCommits: number
  readonly backLabel: string
  onBack(): void
  onStepCommit(delta: -1 | 1): void
  onQuoteWholeCommit(): void
  onAskWholeCommit(): void
}) {
  const { t, i18n } = useTranslation()
  const [bodyExpanded, setBodyExpanded] = useState(false)
  const [copiedSha, setCopiedSha] = useState(false)

  return (
    <>
      <div className="flex h-8 shrink-0 items-center justify-between gap-1 border-b border-border bg-muted/30 px-2">
        <button
          type="button"
          data-commit-detail-back
          onClick={onBack}
          className="inline-flex h-6 min-w-0 items-center gap-1 rounded px-1.5 text-[11.5px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <ArrowLeft className="size-3 shrink-0" />
          <span className="truncate">{backLabel}</span>
        </button>
        {totalCommits > 1 && commitIndex >= 0 && (
          <div className="flex shrink-0 items-center gap-0.5">
            <Button
              size="icon-xs"
              variant="ghost"
              disabled={commitIndex <= 0}
              aria-label={t('diff.prevCommit', 'Previous commit')}
              onClick={() => onStepCommit(-1)}
            >
              <ChevronLeft className="size-3.5" />
            </Button>
            <span className="px-0.5 font-mono text-[10.5px] tabular-nums text-muted-foreground">
              {commitIndex + 1}/{totalCommits}
            </span>
            <Button
              size="icon-xs"
              variant="ghost"
              disabled={commitIndex >= totalCommits - 1}
              aria-label={t('diff.nextCommit', 'Next commit')}
              onClick={() => onStepCommit(1)}
            >
              <ChevronRight className="size-3.5" />
            </Button>
          </div>
        )}
      </div>

      <div className="shrink-0 space-y-1.5 border-b border-border bg-muted/20 px-2.5 py-2">
        <p className="select-text text-xs leading-snug font-semibold text-foreground">
          {meta.subject}
        </p>
        {meta.body && (
          <div>
            {bodyExpanded && (
              <pre className="mb-1 max-h-28 overflow-auto whitespace-pre-wrap font-sans text-[11px] text-muted-foreground select-text">
                {meta.body}
              </pre>
            )}
            <button
              type="button"
              onClick={() => setBodyExpanded((prev) => !prev)}
              className="text-[11px] font-medium text-brand-text hover:underline"
            >
              {bodyExpanded
                ? t('diff.hideCommitBody', 'Hide details')
                : t('diff.showCommitBody', 'Show details')}
            </button>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-muted-foreground">
          <button
            type="button"
            data-copy-commit-sha
            title={meta.sha}
            onClick={() => {
              void navigator.clipboard?.writeText(meta.sha)
              setCopiedSha(true)
              window.setTimeout(() => setCopiedSha(false), 1500)
            }}
            className="rounded bg-muted px-1.5 py-px font-mono text-foreground hover:bg-accent"
          >
            {copiedSha ? t('diff.copiedSha', 'Copied') : meta.shortSha}
          </button>
          {meta.isAhead && (
            <span className="rounded bg-brand-soft px-1.5 py-px text-[10px] font-medium text-brand-text">
              {t('diff.thisBranchCommits', 'This branch')}
            </span>
          )}
          <span className="truncate">{meta.authorName}</span>
          {meta.authoredAt > 0 && (
            <time
              dateTime={new Date(meta.authoredAt).toISOString()}
              title={formatFullMessageTimestamp(meta.authoredAt, i18n.language)}
              className="tabular-nums"
            >
              {formatMessageTimestamp(meta.authoredAt, i18n.language)}
            </time>
          )}
        </div>
        <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px]">
          <span className="flex items-center gap-1.5 tabular-nums text-muted-foreground">
            <span>
              {t('diff.fileCount', {
                count: totalFiles,
                defaultValue: '{{count}} files'
              })}
            </span>
            <span className="font-mono text-emerald-600 dark:text-emerald-400">
              +{totalAdditions}
            </span>
            <span className="font-mono text-destructive">-{totalDeletions}</span>
          </span>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={onQuoteWholeCommit}
              className="h-6 rounded-md border border-border bg-background px-2 text-[11px] font-medium text-foreground transition-colors hover:bg-accent"
            >
              {t('diff.addToComposer', 'Add to composer')}
            </button>
            <button
              type="button"
              onClick={onAskWholeCommit}
              className="h-6 rounded-md bg-primary px-2 text-[11px] font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
            >
              {t('diff.askAction', 'Ask')}
            </button>
          </div>
        </div>
      </div>
    </>
  )
}
