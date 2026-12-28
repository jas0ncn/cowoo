import type { GitRepoActivitySummary, RepoGitStatus } from '@cowoo/shared'
import { GitBranch } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formatMessageTimestamp } from '@/components/thread/message-timestamp'
import { useGitCommitsStore } from '@/state/git-commits-store'

interface RepoItem {
  readonly repo: RepoGitStatus
  readonly dirtyCount: number
  readonly activity?: GitRepoActivitySummary
}

export function GitHistoryRepoPicker({
  threadId,
  repos,
  onSelectRepo
}: {
  readonly threadId: string
  readonly repos: readonly RepoGitStatus[]
  onSelectRepo(repoId: string): void
}) {
  const { t, i18n } = useTranslation()
  const [query, setQuery] = useState('')
  const activity = useGitCommitsStore((s) => s.activityByThread[threadId])

  useEffect(() => {
    void useGitCommitsStore.getState().fetchRepoActivity(threadId)
  }, [threadId])

  const { activeRepos, otherRepos } = useMemo(() => {
    const activityMap = new Map((activity?.repos ?? []).map((item) => [item.repoId, item]))
    const q = query.trim().toLowerCase()
    const items: RepoItem[] = repos
      .filter((repo) => {
        if (!q) return true
        return (
          repo.repoName.toLowerCase().includes(q) ||
          (repo.branch?.toLowerCase().includes(q) ?? false)
        )
      })
      .map((repo) => ({
        repo,
        dirtyCount: repo.staged.length + repo.unstaged.length,
        activity: activityMap.get(repo.repoId)
      }))

    items.sort((a, b) => {
      const aHot = a.repo.ahead > 0 || a.dirtyCount > 0 ? 1 : 0
      const bHot = b.repo.ahead > 0 || b.dirtyCount > 0 ? 1 : 0
      if (aHot !== bHot) return bHot - aHot
      const aTime = a.activity?.lastCommitAt ?? 0
      const bTime = b.activity?.lastCommitAt ?? 0
      if (aTime !== bTime) return bTime - aTime
      return a.repo.repoName.localeCompare(b.repo.repoName)
    })

    const hot = items.filter((item) => item.repo.ahead > 0 || item.dirtyCount > 0)
    const pinned = hot.length > 0 ? hot : items.filter((i) => i.activity?.lastCommitAt).slice(0, 3)
    const pinnedIds = new Set(pinned.map((item) => item.repo.repoId))
    const rest = items.filter((item) => !pinnedIds.has(item.repo.repoId))
    return { activeRepos: pinned, otherRepos: rest }
  }, [repos, activity, query])

  const renderRow = ({ repo, dirtyCount, activity: act }: RepoItem) => (
    <button
      key={repo.repoId}
      type="button"
      data-history-repo-item={repo.repoId}
      onClick={() => onSelectRepo(repo.repoId)}
      className="flex w-full flex-col gap-0.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-accent/70"
    >
      <div className="flex min-w-0 items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-foreground">
          <GitBranch className="size-3 shrink-0 text-muted-foreground" />
          <span className="truncate">{repo.repoName}</span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5 text-[10.5px] tabular-nums text-muted-foreground">
          {repo.ahead > 0 && (
            <span className="rounded bg-brand-soft px-1 py-px font-medium text-brand-text">
              +{repo.ahead}
            </span>
          )}
          {dirtyCount > 0 && (
            <span>
              {t('diff.dirtyShort', { count: dirtyCount, defaultValue: '{{count}} changed' })}
            </span>
          )}
          {act?.lastCommitAt && (
            <span>{formatMessageTimestamp(act.lastCommitAt, i18n.language)}</span>
          )}
        </span>
      </div>
      <div className="flex min-w-0 items-center gap-1.5 pl-4 text-[10.5px] text-muted-foreground">
        {repo.branch && <span className="shrink-0 font-mono">{repo.branch}</span>}
        {act?.lastCommitSubject && (
          <>
            {repo.branch && <span aria-hidden="true">·</span>}
            <span className="truncate">{act.lastCommitSubject}</span>
          </>
        )}
      </div>
    </button>
  )

  return (
    <div className="flex h-full min-h-0 flex-col" data-git-history-repo-picker>
      <div className="shrink-0 border-b border-border/70 px-2.5 py-2">
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('diff.searchReposPlaceholder', {
            count: repos.length,
            defaultValue: 'Search {{count}} repositories...'
          })}
          className="h-7 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground placeholder:text-muted-foreground outline-none focus:border-ring"
        />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-1.5">
        {activeRepos.length === 0 && otherRepos.length === 0 ? (
          <p className="px-2 py-6 text-center text-xs text-muted-foreground">
            {t('diff.noMatchingRepos', 'No matching repositories')}
          </p>
        ) : (
          <div className="space-y-2">
            {activeRepos.length > 0 && (
              <div>
                <div className="flex h-6 items-center justify-between px-1.5 text-[11px] font-medium text-muted-foreground">
                  <span>{t('diff.activeAheadRepos', 'Active / Ahead')}</span>
                  <span className="tabular-nums">{activeRepos.length}</span>
                </div>
                <div className="space-y-0.5">{activeRepos.map(renderRow)}</div>
              </div>
            )}
            {otherRepos.length > 0 && (
              <div>
                <div className="flex h-6 items-center justify-between px-1.5 text-[11px] font-medium text-muted-foreground">
                  <span>{t('diff.allRepos', 'All repositories')}</span>
                  <span className="tabular-nums">{otherRepos.length}</span>
                </div>
                <div className="space-y-0.5">{otherRepos.map(renderRow)}</div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
