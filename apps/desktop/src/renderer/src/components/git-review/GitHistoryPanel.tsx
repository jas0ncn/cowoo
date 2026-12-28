import type { GitCommitSummary, RepoGitStatus } from '@cowoo/shared'
import { ArrowLeft, GitBranch } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { commitsQueryKey, useGitCommitsStore } from '@/state/git-commits-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import type { WorkspaceGitDiffTab } from '@/state/workspace-tool-tabs'
import { GitHistoryCommitDetail } from './GitHistoryCommitDetail'
import { GitHistoryCommitList } from './GitHistoryCommitList'
import { GitHistoryRepoPicker } from './GitHistoryRepoPicker'

export type GitHistorySubView = 'repos' | 'commits' | 'detail'

export function GitHistoryPanel({
  projectId,
  threadId,
  repos,
  treeMode,
  pinned,
  activeDiff,
  searchOpen,
  refreshSeq,
  onSubViewChange,
  onDismiss
}: {
  readonly projectId: string
  readonly threadId: string
  readonly repos: readonly RepoGitStatus[]
  readonly treeMode: boolean
  readonly pinned: boolean
  readonly activeDiff?: WorkspaceGitDiffTab
  readonly searchOpen: boolean
  readonly refreshSeq: number
  onSubViewChange(subView: GitHistorySubView): void
  onDismiss(): void
}) {
  const { t } = useTranslation()
  const isMultiRepo = repos.length > 1
  const storedRepoId = useGitCommitsStore((s) => s.selectedRepoByThread[threadId] ?? null)
  const effectiveRepoId = isMultiRepo
    ? storedRepoId && repos.some((r) => r.repoId === storedRepoId)
      ? storedRepoId
      : null
    : (repos[0]?.repoId ?? null)
  const activeRepo = effectiveRepoId
    ? (repos.find((r) => r.repoId === effectiveRepoId) ?? null)
    : null
  const baseCommitsKey = activeRepo ? commitsQueryKey(threadId, activeRepo.repoId, '') : null
  const commitsBranch = useGitCommitsStore((s) =>
    baseCommitsKey ? (s.commitsByKey[baseCommitsKey]?.branch ?? null) : null
  )
  const displayBranch = commitsBranch || activeRepo?.branch || null

  const [query, setQuery] = useState('')
  const [selectedCommit, setSelectedCommit] = useState<GitCommitSummary | null>(null)
  const [commitPool, setCommitPool] = useState<readonly GitCommitSummary[]>([])

  useEffect(() => {
    setSelectedCommit(null)
    setCommitPool([])
  }, [threadId, effectiveRepoId])

  const subView: GitHistorySubView = !activeRepo ? 'repos' : selectedCommit ? 'detail' : 'commits'

  useEffect(() => {
    onSubViewChange(subView)
  }, [subView, onSubViewChange])

  if (repos.length === 0) {
    return (
      <p className="px-3 py-6 text-center text-xs text-muted-foreground">
        {t('diff.noRepos', 'No Git repositories found in this workspace.')}
      </p>
    )
  }

  if (!activeRepo) {
    return (
      <GitHistoryRepoPicker
        threadId={threadId}
        repos={repos}
        onSelectRepo={(repoId) => {
          setQuery('')
          useGitCommitsStore.getState().setSelectedRepo(threadId, repoId)
        }}
      />
    )
  }

  const openFirstCommitFile = (commit: GitCommitSummary) => {
    void useGitCommitsStore
      .getState()
      .fetchCommitDetail(threadId, activeRepo.repoId, commit.sha)
      .then((detail) => {
        const first = detail?.files[0]
        if (!first) return
        useUiShellStore.getState().openTool({
          kind: 'git-diff',
          projectId,
          threadId,
          repoId: activeRepo.repoId,
          repoName: activeRepo.repoName,
          path: first.path,
          ...(first.originalPath ? { originalPath: first.originalPath } : {}),
          section: 'staged',
          commitSha: commit.sha,
          commitShortSha: commit.shortSha,
          commitSubject: commit.subject
        })
      })
  }

  if (selectedCommit) {
    const idx = commitPool.findIndex((c) => c.sha === selectedCommit.sha)
    return (
      <GitHistoryCommitDetail
        projectId={projectId}
        threadId={threadId}
        repoId={activeRepo.repoId}
        repoName={activeRepo.repoName}
        commit={selectedCommit}
        commitIndex={idx}
        totalCommits={commitPool.length}
        treeMode={treeMode}
        pinned={pinned}
        activeDiff={activeDiff}
        refreshSeq={refreshSeq}
        backLabel={
          isMultiRepo
            ? t('diff.backToRepoCommits', {
                repo: activeRepo.repoName,
                defaultValue: '{{repo}} commits'
              })
            : t('diff.backToCommits', 'Commits')
        }
        onBack={() => setSelectedCommit(null)}
        onStepCommit={(delta) => {
          const next = commitPool[idx + delta]
          if (!next) return
          setSelectedCommit(next)
          openFirstCommitFile(next)
        }}
        onDismiss={onDismiss}
      />
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {isMultiRepo ? (
        <div
          data-git-history-branch-bar
          className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-border bg-muted/30 px-2"
        >
          <button
            type="button"
            data-switch-history-repo
            onClick={() => useGitCommitsStore.getState().setSelectedRepo(threadId, null)}
            className="inline-flex h-6 shrink-0 items-center gap-1 rounded px-1.5 text-[11.5px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <ArrowLeft className="size-3" />
            <span>
              {t('diff.switchRepo', {
                count: repos.length,
                defaultValue: 'Switch repo ({{count}})'
              })}
            </span>
          </button>
          <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5">
            <span
              title={activeRepo.repoName}
              className="min-w-0 truncate text-[11.5px] font-semibold text-foreground"
            >
              {activeRepo.repoName}
            </span>
            {displayBranch && (
              <span
                data-git-history-branch
                title={displayBranch}
                className="inline-flex min-w-[44px] max-w-[55%] shrink items-center gap-0.5 font-mono text-[10.5px] text-muted-foreground"
              >
                <GitBranch className="size-3 shrink-0" />
                <span className="truncate">{displayBranch}</span>
              </span>
            )}
          </div>
        </div>
      ) : (
        <div
          data-git-history-branch-bar
          className="flex h-7 shrink-0 items-center justify-between gap-2 border-b border-border bg-muted/30 px-2.5"
        >
          <span
            title={activeRepo.repoName}
            className="min-w-0 truncate text-[11.5px] font-semibold text-foreground"
          >
            {activeRepo.repoName}
          </span>
          {displayBranch && (
            <span
              data-git-history-branch
              title={displayBranch}
              className="inline-flex min-w-0 max-w-[60%] shrink-0 items-center gap-1 font-mono text-[10.5px] text-muted-foreground"
            >
              <GitBranch className="size-3 shrink-0" />
              <span className="truncate">{displayBranch}</span>
            </span>
          )}
        </div>
      )}

      <GitHistoryCommitList
        threadId={threadId}
        repoId={activeRepo.repoId}
        repoName={activeRepo.repoName}
        searchOpen={searchOpen}
        query={query}
        refreshSeq={refreshSeq}
        onQueryChange={setQuery}
        onSelectCommit={(commit, allCommits) => {
          setCommitPool(allCommits)
          setSelectedCommit(commit)
          openFirstCommitFile(commit)
        }}
      />
    </div>
  )
}
