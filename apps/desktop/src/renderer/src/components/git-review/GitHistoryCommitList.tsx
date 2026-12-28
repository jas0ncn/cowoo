import type { GitCommitSummary } from '@cowoo/shared'
import { Loader2 } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useDebouncedValue } from '@/components/files/use-debounced-value'
import {
  formatFullMessageTimestamp,
  formatMessageTimestamp
} from '@/components/thread/message-timestamp'
import { commitsQueryKey, useGitCommitsStore } from '@/state/git-commits-store'

export function GitHistoryCommitList({
  threadId,
  repoId,
  repoName,
  searchOpen,
  query,
  refreshSeq,
  onQueryChange,
  onSelectCommit
}: {
  readonly threadId: string
  readonly repoId: string
  readonly repoName: string
  readonly searchOpen: boolean
  readonly query: string
  readonly refreshSeq: number
  onQueryChange(next: string): void
  onSelectCommit(commit: GitCommitSummary, allCommits: readonly GitCommitSummary[]): void
}) {
  const { t, i18n } = useTranslation()
  const debouncedQuery = useDebouncedValue(query.trim(), 220)
  const key = commitsQueryKey(threadId, repoId, debouncedQuery)
  const response = useGitCommitsStore((s) => s.commitsByKey[key])
  const loading = useGitCommitsStore((s) => s.commitsLoadingByKey[key] === true)
  const error = useGitCommitsStore((s) => s.commitsErrorByKey[key] ?? null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    void useGitCommitsStore
      .getState()
      .fetchCommits(threadId, repoId, { q: debouncedQuery, force: refreshSeq > 0 })
  }, [threadId, repoId, debouncedQuery, refreshSeq])

  useEffect(() => {
    if (searchOpen) inputRef.current?.focus()
  }, [searchOpen])

  const commits = response?.commits ?? []

  const renderCommitRow = (commit: GitCommitSummary) => (
    <button
      key={commit.sha}
      type="button"
      data-commit-row={commit.shortSha}
      onClick={() => onSelectCommit(commit, commits)}
      className="flex w-full flex-col gap-0.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-accent/70"
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
          {commit.subject}
        </span>
        {commit.authoredAt > 0 && (
          <time
            dateTime={new Date(commit.authoredAt).toISOString()}
            title={formatFullMessageTimestamp(commit.authoredAt, i18n.language)}
            className="shrink-0 text-[10.5px] tabular-nums text-muted-foreground"
          >
            {formatMessageTimestamp(commit.authoredAt, i18n.language)}
          </time>
        )}
      </div>
      <div className="flex min-w-0 items-center gap-1.5 text-[10.5px] text-muted-foreground">
        <span className="shrink-0 font-mono text-foreground/80">{commit.shortSha}</span>
        {commit.isMerge && (
          <span className="shrink-0 rounded bg-muted px-1 py-px text-[9.5px] font-medium">
            {t('diff.mergeBadge', 'Merge')}
          </span>
        )}
        <span aria-hidden="true">·</span>
        <span className="min-w-0 truncate">{commit.authorName}</span>
        {commit.filesChanged > 0 && (
          <>
            <span aria-hidden="true">·</span>
            <span className="shrink-0 tabular-nums">
              {t('diff.fileCount', {
                count: commit.filesChanged,
                defaultValue: '{{count}} files'
              })}
            </span>
          </>
        )}
      </div>
    </button>
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-git-history-commit-list>
      {(searchOpen || query) && (
        <div className="shrink-0 border-b border-border/70 px-2.5 py-2">
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder={t('diff.searchCommitsPlaceholder', {
              repo: repoName,
              defaultValue: 'Search commits in {{repo}}...'
            })}
            className="h-7 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground placeholder:text-muted-foreground outline-none focus:border-ring"
          />
        </div>
      )}

      {error && (
        <div className="shrink-0 border-b border-border bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive">
          {error}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-1.5">
        {loading && commits.length === 0 ? (
          <div className="flex items-center justify-center gap-1.5 py-8 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" />
            <span>{t('files.loading', 'Loading...')}</span>
          </div>
        ) : commits.length === 0 ? (
          <div className="px-2 py-8 text-center">
            <p className="text-xs text-muted-foreground">
              {debouncedQuery
                ? t('diff.noMatchingCommits', 'No matching commits')
                : t('diff.noCommitsYet', 'No commits yet')}
            </p>
            {debouncedQuery && (
              <button
                type="button"
                onClick={() => onQueryChange('')}
                className="mt-2 rounded-md border border-border px-2.5 py-1 text-xs font-medium text-foreground hover:bg-accent"
              >
                {t('diff.clearSearch', 'Clear search')}
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-0.5">
            {commits.map(renderCommitRow)}
            {response?.hasMore && (
              <div className="pt-2 pb-2 text-center">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() =>
                    void useGitCommitsStore
                      .getState()
                      .fetchCommits(threadId, repoId, { q: debouncedQuery, append: true })
                  }
                  className="rounded-md border border-border px-3 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
                >
                  {loading
                    ? t('files.loading', 'Loading...')
                    : t('diff.loadMoreCommits', 'Load more commits')}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
