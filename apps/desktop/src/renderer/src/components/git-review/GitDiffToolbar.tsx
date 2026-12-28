import type { GitChangeSection } from '@cowoo/shared'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  Columns2,
  Rows2
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { gitStatusLetter, gitStatusTextClass } from './git-change-tree'
import type { UnifiedTabDiff } from './use-git-diff-tab-data'

export function GitDiffToolbar({
  repoName,
  path,
  section,
  diff,
  commitShortSha,
  commitSubject,
  commitAuthorName,
  fileCount,
  currentIdx,
  hunkCount,
  viewMode,
  askingFile,
  onNavigateFile,
  onJumpHunk,
  onToggleViewMode,
  onOpenSource,
  onQuoteFile,
  onAskFile
}: {
  readonly repoName: string
  readonly path: string
  readonly section: GitChangeSection
  readonly diff: UnifiedTabDiff | null
  readonly commitShortSha?: string
  readonly commitSubject?: string
  readonly commitAuthorName?: string
  readonly fileCount: number
  readonly currentIdx: number
  readonly hunkCount: number
  readonly viewMode: 'inline' | 'split'
  readonly askingFile: boolean
  onNavigateFile(delta: -1 | 1): void
  onJumpHunk(delta: -1 | 1): void
  onToggleViewMode(): void
  onOpenSource(): void
  onQuoteFile(): void
  onAskFile(): void
}) {
  const { t } = useTranslation()
  const isReadOnlyCommit = Boolean(commitShortSha)
  const commitTooltip = [commitSubject, commitAuthorName].filter(Boolean).join(' · ')
  const canOpenCurrent = diff ? diff.currentFileExists : true

  return (
    <div className="@container shrink-0 border-b border-border/60 bg-secondary/25 px-2.5 py-1">
      <div className="flex min-h-[26px] flex-col gap-1 @[560px]:flex-row @[560px]:items-center @[560px]:justify-between @[560px]:gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
          {diff && (
            <span
              className={cn(
                'shrink-0 font-mono text-[11px] font-bold',
                gitStatusTextClass(diff.status)
              )}
            >
              {gitStatusLetter(diff.status)}
            </span>
          )}
          <span
            className="select-text min-w-0 flex-1 truncate font-mono text-[11.5px] font-medium text-foreground @[560px]:flex-initial"
            title={`${repoName}/${path}`}
          >
            {repoName}/{path}
          </span>
          {isReadOnlyCommit ? (
            <span
              title={commitTooltip || commitShortSha}
              className="inline-flex shrink-0 items-center gap-1 rounded bg-brand-soft px-1.5 py-0.5 text-[10px] font-medium text-brand-text"
            >
              <span className="font-mono">{commitShortSha}</span>
              <span>·</span>
              <span>{t('diff.commitReadOnly', 'Read-only')}</span>
            </span>
          ) : (
            <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
              {section === 'staged'
                ? t('diff.sectionStaged', 'Staged')
                : t('diff.sectionUnstaged', 'Working Tree')}
            </span>
          )}
          {diff && (diff.additions > 0 || diff.deletions > 0) && (
            <span className="flex shrink-0 items-center gap-1 font-mono text-[10.5px]">
              {diff.additions > 0 && (
                <span className="text-emerald-600 dark:text-emerald-400">+{diff.additions}</span>
              )}
              {diff.deletions > 0 && <span className="text-destructive">-{diff.deletions}</span>}
            </span>
          )}
        </div>

        <div className="flex max-w-full shrink-0 flex-wrap items-center gap-1">
          {fileCount > 1 && (
            <div className="flex items-center rounded-md border border-border bg-background">
              <Button
                size="icon-xs"
                variant="ghost"
                title={t('diff.prevFile', 'Previous changed file')}
                aria-label={t('diff.prevFile', 'Previous changed file')}
                onClick={() => onNavigateFile(-1)}
              >
                <ArrowLeft className="size-3" />
              </Button>
              <span className="px-1 font-mono text-[10.5px] tabular-nums text-muted-foreground">
                {currentIdx >= 0 ? `${currentIdx + 1}/${fileCount}` : fileCount}
              </span>
              <Button
                size="icon-xs"
                variant="ghost"
                title={t('diff.nextFile', 'Next changed file')}
                aria-label={t('diff.nextFile', 'Next changed file')}
                onClick={() => onNavigateFile(1)}
              >
                <ArrowRight className="size-3" />
              </Button>
            </div>
          )}

          {hunkCount > 1 && (
            <div className="flex items-center rounded-md border border-border bg-background">
              <Button
                size="icon-xs"
                variant="ghost"
                title={t('diff.prevHunk', 'Previous change')}
                aria-label={t('diff.prevHunk', 'Previous change')}
                onClick={() => onJumpHunk(-1)}
              >
                <ArrowUp className="size-3" />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                title={t('diff.nextHunk', 'Next change')}
                aria-label={t('diff.nextHunk', 'Next change')}
                onClick={() => onJumpHunk(1)}
              >
                <ArrowDown className="size-3" />
              </Button>
            </div>
          )}

          <Button
            size="icon-xs"
            variant="ghost"
            title={
              viewMode === 'inline'
                ? t('diff.splitView', 'Side-by-side diff')
                : t('diff.inlineView', 'Inline diff')
            }
            aria-label={
              viewMode === 'inline'
                ? t('diff.splitView', 'Side-by-side diff')
                : t('diff.inlineView', 'Inline diff')
            }
            onClick={onToggleViewMode}
          >
            {viewMode === 'inline' ? (
              <Columns2 className="size-3.5" />
            ) : (
              <Rows2 className="size-3.5" />
            )}
          </Button>

          <Button
            size="icon-xs"
            variant="ghost"
            disabled={!canOpenCurrent}
            title={
              canOpenCurrent
                ? t('diff.openSource', 'Open source file')
                : t('diff.fileMissingOnDisk', 'File no longer exists on disk')
            }
            aria-label={
              canOpenCurrent
                ? t('diff.openSource', 'Open source file')
                : t('diff.fileMissingOnDisk', 'File no longer exists on disk')
            }
            onClick={onOpenSource}
          >
            <ArrowUpRight className="size-3.5" />
          </Button>

          <Button
            size="xs"
            variant="secondary"
            onClick={onQuoteFile}
            className="h-[22px] px-2 text-[11px]"
          >
            {t('diff.addToComposer', 'Add to composer')}
          </Button>

          <Button
            size="xs"
            variant="secondary"
            onClick={onAskFile}
            className={cn(
              'h-[22px] px-2 text-[11px]',
              askingFile && 'bg-brand-soft text-brand-text hover:bg-brand-soft/80'
            )}
          >
            {t('diff.askAction', 'Ask')}
          </Button>
        </div>
      </div>
    </div>
  )
}
