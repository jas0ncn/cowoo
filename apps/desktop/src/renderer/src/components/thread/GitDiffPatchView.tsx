import type { GitDiffFile, GitFileStatus } from '@cowoo/shared'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/class-names'

interface GitDiffPatchViewProps {
  readonly repoName: string
  readonly file: GitDiffFile
}

export function statusShortCode(status: GitFileStatus): string {
  switch (status) {
    case 'added':
      return 'A'
    case 'deleted':
      return 'D'
    case 'renamed':
      return 'R'
    case 'untracked':
      return '?'
    default:
      return 'M'
  }
}

export function statusColorClass(status: GitFileStatus): string {
  switch (status) {
    case 'added':
    case 'untracked':
      return 'text-emerald-600 dark:text-emerald-400'
    case 'deleted':
      return 'text-rose-600 dark:text-rose-400'
    case 'renamed':
      return 'text-brand'
    default:
      return 'text-amber-600 dark:text-amber-400'
  }
}

function patchLineClass(line: string): string {
  if (line.startsWith('@@')) {
    return 'bg-brand-soft/60 text-brand'
  }
  if (line.startsWith('+') && !line.startsWith('+++')) {
    return 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
  }
  if (line.startsWith('-') && !line.startsWith('---')) {
    return 'bg-rose-500/12 text-rose-700 dark:text-rose-300'
  }
  if (
    line.startsWith('diff --git') ||
    line.startsWith('index ') ||
    line.startsWith('--- ') ||
    line.startsWith('+++ ')
  ) {
    return 'text-muted-foreground'
  }
  return 'text-foreground'
}

export const GitDiffPatchView = memo(function GitDiffPatchView({
  repoName,
  file
}: GitDiffPatchViewProps) {
  const { t } = useTranslation()
  const lines = file.patch ? file.patch.split('\n') : []

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 bg-secondary/30 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={cn('font-mono text-[11px] font-semibold', statusColorClass(file.status))}
          >
            {statusShortCode(file.status)}
          </span>
          <span
            className="select-text truncate font-mono text-[12px] text-foreground"
            title={file.path}
          >
            {repoName}/{file.path}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5 font-mono text-[11px]">
          {file.additions > 0 && (
            <span className="text-emerald-600 dark:text-emerald-400">+{file.additions}</span>
          )}
          {file.deletions > 0 && (
            <span className="text-rose-600 dark:text-rose-400">-{file.deletions}</span>
          )}
        </div>
      </div>

      {file.truncated && (
        <div className="shrink-0 border-b border-border bg-amber-500/10 px-3 py-1 text-[11px] text-amber-700 dark:text-amber-300">
          {t('diff.truncatedNotice', 'Large diff truncated at 64 KB for responsiveness.')}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-auto bg-background">
        {lines.length === 0 ? (
          <div className="p-4 text-[12px] text-muted-foreground">
            {t('diff.emptyPatch', 'No textual diff available for this file.')}
          </div>
        ) : (
          <pre className="m-0 py-2 font-mono text-[11.5px] leading-[1.45]">
            {lines.map((line, index) => (
              <div
                key={index}
                className={cn('min-w-max whitespace-pre px-3', patchLineClass(line))}
              >
                {line || ' '}
              </div>
            ))}
          </pre>
        )}
      </div>
    </div>
  )
})
