import type { GitStatusFile, RepoGitStatus, ThreadGitStatusResponse } from '@cowoo/shared'
import { Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useGitReviewStore } from '@/state/git-review-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import type { WorkspaceGitDiffTab } from '@/state/workspace-tool-tabs'
import type { ChangesGroupMode } from './git-agent-groups'
import { GitAgentChangesList } from './GitAgentChangesList'
import { GitRepoTreeSection } from './GitRepoTreeSection'

export function FloatingGitChangesList({
  projectId,
  threadId,
  status,
  loading,
  groupMode,
  treeMode,
  activeDiff,
  pinned,
  busy,
  onDismiss,
  runAction
}: {
  readonly projectId: string
  readonly threadId: string
  readonly status: ThreadGitStatusResponse | undefined
  readonly loading: boolean
  readonly groupMode: ChangesGroupMode
  readonly treeMode: boolean
  readonly activeDiff?: WorkspaceGitDiffTab
  readonly pinned: boolean
  readonly busy: boolean
  onDismiss(): void
  runAction<T>(fn: () => Promise<T>): Promise<T | null>
}) {
  const { t } = useTranslation()

  if (loading && !status) {
    return (
      <div className="flex items-center justify-center gap-1.5 py-8 text-xs text-muted-foreground">
        <Loader2 className="size-3.5 animate-spin" />
        <span>{t('diff.loading', 'Scanning repositories...')}</span>
      </div>
    )
  }
  if (!status || status.repos.length === 0) {
    return (
      <p className="px-2 py-6 text-center text-xs text-muted-foreground">
        {t('diff.noRepos', 'No Git repositories found in this workspace.')}
      </p>
    )
  }
  if (status.totalFiles === 0) {
    return (
      <div className="px-2 py-6 text-center">
        <p className="text-xs font-medium text-foreground">
          {t('diff.cleanTitle', 'Working tree is clean')}
        </p>
        <p className="mt-1 text-[11px] text-muted-foreground">
          {t(
            'diff.cleanDescription',
            'Modified, added, and untracked files in this thread workspace will appear here.'
          )}
        </p>
      </div>
    )
  }

  const selectFile = (targetRepo: RepoGitStatus, file: GitStatusFile, pinTab: boolean) => {
    useUiShellStore.getState().openTool({
      kind: 'git-diff',
      projectId,
      threadId,
      repoId: targetRepo.repoId,
      repoName: targetRepo.repoName,
      path: file.path,
      section: file.section,
      ...(pinTab && { pinned: true as const })
    })
    // Keep the unpinned drawer open on single-click preview (matching FloatingFileTree)
    // so a second click lands cleanly to pin the tab, then dismiss on pin.
    if (!pinned && pinTab) onDismiss()
  }

  const openSourceFile = (targetRepo: RepoGitStatus, file: GitStatusFile) => {
    const workspacePath = `${targetRepo.workspacePrefix}/${file.path}`
    useUiShellStore.getState().openTool({
      kind: 'file',
      projectId,
      threadId,
      path: workspacePath,
      workspacePath
    })
    if (!pinned) onDismiss()
  }

  const discardSingleFile = async (repoId: string, file: GitStatusFile) => {
    if (
      !window.confirm(
        t('diff.confirmDiscard', {
          path: file.path,
          defaultValue: 'Discard all unstaged changes in {{path}}?'
        })
      )
    ) {
      return
    }
    await runAction(() => useGitReviewStore.getState().discardFiles(threadId, repoId, [file.path]))
  }

  const stageFiles = async (repoId: string, input: { paths?: string[]; all?: boolean }) => {
    await runAction(() => useGitReviewStore.getState().stageFiles(threadId, { repoId, ...input }))
  }

  const unstageFiles = async (repoId: string, input: { paths?: string[]; all?: boolean }) => {
    await runAction(() => useGitReviewStore.getState().unstageFiles(threadId, { repoId, ...input }))
  }

  const discardPaths = async (repoId: string, label: string, paths: string[]) => {
    if (
      paths.length === 0 ||
      !window.confirm(
        t('diff.confirmDiscardFolder', {
          count: paths.length,
          path: label,
          defaultValue: 'Discard all {{count}} unstaged changes in {{path}}?'
        })
      )
    ) {
      return
    }
    await runAction(() => useGitReviewStore.getState().discardFiles(threadId, repoId, paths))
  }

  if (groupMode === 'agent') {
    return (
      <GitAgentChangesList
        repos={status.repos}
        treeMode={treeMode}
        activeDiff={activeDiff}
        busy={busy}
        onSelectFile={selectFile}
        onOpenSourceFile={openSourceFile}
        onStageFiles={stageFiles}
        onUnstageFiles={unstageFiles}
        onDiscardFile={discardSingleFile}
        onDiscardPaths={discardPaths}
      />
    )
  }

  return (
    <>
      {status.repos.map((repo: RepoGitStatus) => (
        <GitRepoTreeSection
          key={repo.repoId}
          repo={repo}
          treeMode={treeMode}
          activeFileKey={
            activeDiff && activeDiff.repoId === repo.repoId
              ? `${activeDiff.section}:${activeDiff.path}`
              : null
          }
          busy={busy}
          onSelectFile={selectFile}
          onOpenSourceFile={openSourceFile}
          onStageFiles={stageFiles}
          onUnstageFiles={unstageFiles}
          onDiscardFile={discardSingleFile}
          onDiscardPaths={discardPaths}
          onCommit={async (repoId, msg) => {
            const res = await runAction(() =>
              useGitReviewStore.getState().commitRepo(threadId, repoId, msg)
            )
            return res !== null
          }}
        />
      ))}
    </>
  )
}
