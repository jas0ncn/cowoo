import type { GitCommitSummary, GitStatusFile } from '@cowoo/shared'
import { Loader2 } from 'lucide-react'
import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { commitDetailKey, useGitCommitsStore } from '@/state/git-commits-store'
import type { WorkspaceGitDiffTab } from '@/state/workspace-tool-tabs'
import { buildCompactChangeTree } from './git-change-tree'
import { GitChangeFlatList, GitChangeTreeNodes } from './GitChangeTreeNodes'
import { GitHistoryCommitSummary } from './GitHistoryCommitSummary'
import { GitMultiSelectDock } from './GitMultiSelectDock'
import { useCommitDetailActions } from './use-commit-detail-actions'

export function GitHistoryCommitDetail({
  projectId,
  threadId,
  repoId,
  repoName,
  commit,
  commitIndex,
  totalCommits,
  treeMode,
  pinned,
  activeDiff,
  refreshSeq,
  backLabel,
  onBack,
  onStepCommit,
  onDismiss
}: {
  readonly projectId: string
  readonly threadId: string
  readonly repoId: string
  readonly repoName: string
  readonly commit: GitCommitSummary
  readonly commitIndex: number
  readonly totalCommits: number
  readonly treeMode: boolean
  readonly pinned: boolean
  readonly activeDiff?: WorkspaceGitDiffTab
  readonly refreshSeq: number
  readonly backLabel: string
  onBack(): void
  onStepCommit(delta: -1 | 1): void
  onDismiss(): void
}) {
  const { t } = useTranslation()
  const key = commitDetailKey(threadId, repoId, commit.sha)
  const detail = useGitCommitsStore((s) => s.detailByKey[key])
  const loading = useGitCommitsStore((s) => s.detailLoadingByKey[key] === true)
  const error = useGitCommitsStore((s) => s.detailErrorByKey[key] ?? null)

  useEffect(() => {
    void useGitCommitsStore
      .getState()
      .fetchCommitDetail(threadId, repoId, commit.sha, refreshSeq > 0)
  }, [threadId, repoId, commit.sha, refreshSeq])

  const meta = detail?.commit ?? commit
  const files = detail?.files ?? []
  const statusFiles = useMemo<GitStatusFile[]>(
    () =>
      files.map((f) => ({
        path: f.path,
        ...(f.originalPath ? { originalPath: f.originalPath } : {}),
        status: f.status,
        section: 'staged',
        additions: f.additions,
        deletions: f.deletions
      })),
    [files]
  )
  const treeNodes = useMemo(
    () => (treeMode ? buildCompactChangeTree(statusFiles) : []),
    [statusFiles, treeMode]
  )
  const activeKey =
    activeDiff && activeDiff.repoId === repoId && activeDiff.commitSha === commit.sha
      ? `staged:${activeDiff.path}`
      : null

  const actions = useCommitDetailActions({
    projectId,
    threadId,
    repoId,
    repoName,
    meta,
    detail,
    files,
    pinned,
    onDismiss
  })

  const rowHandlers = {
    repoId,
    activeKey,
    selectedFileKeys: actions.selectedFileKeys,
    hasMultiSelection: actions.selectedPaths.size > 0,
    onSelectFile: actions.onSelectFile,
    onSelectFolder: actions.onSelectFolder,
    onOpenSourceFile: actions.onOpenSourceFile,
    onQuoteFile: (file: GitStatusFile) => actions.quoteFileAction(file, false),
    onAskFile: (file: GitStatusFile) => actions.quoteFileAction(file, true),
    onQuoteFolder: (_label: string, folderFiles: GitStatusFile[]) =>
      actions.quoteFolderAction(folderFiles, false),
    onAskFolder: (_label: string, folderFiles: GitStatusFile[]) =>
      actions.quoteFolderAction(folderFiles, true)
  }

  const selectedCommitFiles = files.filter((f) => actions.selectedPaths.has(f.path))

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-git-history-commit-detail>
      <GitHistoryCommitSummary
        key={meta.sha}
        meta={meta}
        totalFiles={detail?.totalFiles ?? meta.filesChanged}
        totalAdditions={detail?.totalAdditions ?? meta.additions}
        totalDeletions={detail?.totalDeletions ?? meta.deletions}
        commitIndex={commitIndex}
        totalCommits={totalCommits}
        backLabel={backLabel}
        onBack={onBack}
        onStepCommit={onStepCommit}
        onQuoteWholeCommit={() => actions.quoteWholeCommit(false)}
        onAskWholeCommit={() => actions.quoteWholeCommit(true)}
      />

      {error && (
        <div className="shrink-0 border-b border-border bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive">
          {error}
        </div>
      )}
      {detail?.truncated && (
        <div className="shrink-0 border-b border-border bg-muted/40 px-2.5 py-1 text-[11px] text-muted-foreground">
          {t('diff.commitFilesTruncated', 'Showing first 400 changed files.')}
        </div>
      )}

      <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-1.5">
        {loading && !detail ? (
          <div className="flex items-center justify-center gap-1.5 py-8 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" />
            <span>{t('files.loading', 'Loading...')}</span>
          </div>
        ) : treeMode ? (
          <GitChangeTreeNodes nodes={treeNodes} {...rowHandlers} />
        ) : (
          <GitChangeFlatList files={statusFiles} {...rowHandlers} />
        )}
        <GitMultiSelectDock
          count={selectedCommitFiles.length}
          onAsk={() => {
            actions.quoteFolderAction(
              selectedCommitFiles.map((f) => ({ ...f, section: 'staged' })),
              true
            )
            actions.clearSelection()
          }}
          onQuote={() => {
            actions.quoteFolderAction(
              selectedCommitFiles.map((f) => ({ ...f, section: 'staged' })),
              false
            )
            actions.clearSelection()
          }}
          onClear={actions.clearSelection}
        />
      </div>
    </div>
  )
}
