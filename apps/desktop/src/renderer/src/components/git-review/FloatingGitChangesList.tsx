import type { GitStatusFile, RepoGitStatus, ThreadGitStatusResponse } from '@cowoo/shared'
import { Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useUiShellStore } from '@/state/ui-shell-store'
import type { WorkspaceGitDiffTab } from '@/state/workspace-tool-tabs'
import { scopedFileKey } from './changes-selection-order'
import type { ScopedChangedFile } from './diff-scope-quote-builder'
import type { ChangesGroupMode } from './git-agent-groups'
import { GitAgentChangesList } from './GitAgentChangesList'
import type { GitFileSelectModifiers } from './GitChangeFileRow'
import { GitRepoTreeSection } from './GitRepoTreeSection'

export function FloatingGitChangesList({
  projectId,
  threadId,
  preferredAgentId = null,
  status,
  loading,
  groupMode,
  treeMode,
  activeDiff,
  pinned,
  selectedFileKeys,
  onDismiss,
  onToggleMultiSelect,
  onToggleMultiSelectFolder,
  onClearMultiSelect,
  onQuoteScope,
  onAskScope,
  onSwitchToHistory
}: {
  readonly projectId: string
  readonly threadId: string
  readonly preferredAgentId?: string | null
  readonly status: ThreadGitStatusResponse | undefined
  readonly loading: boolean
  readonly groupMode: ChangesGroupMode
  readonly treeMode: boolean
  readonly activeDiff?: WorkspaceGitDiffTab
  readonly pinned: boolean
  readonly selectedFileKeys: ReadonlySet<string>
  onDismiss(): void
  onToggleMultiSelect(repo: RepoGitStatus, file: GitStatusFile, mode: 'toggle' | 'range'): void
  onToggleMultiSelectFolder(
    repo: RepoGitStatus,
    files: GitStatusFile[],
    mode: 'toggle' | 'range'
  ): void
  onClearMultiSelect(nextAnchorKey?: string | null): void
  onQuoteScope(
    files: readonly ScopedChangedFile[],
    groupMeta?: { readonly scope: 'folder' | 'repo' | 'agent'; readonly label: string }
  ): Promise<void>
  onAskScope(
    files: readonly ScopedChangedFile[],
    groupMeta?: { readonly scope: 'folder' | 'repo' | 'agent'; readonly label: string }
  ): Promise<void>
  onSwitchToHistory?(): void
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
        {onSwitchToHistory && (
          <button
            type="button"
            data-clean-view-history
            onClick={onSwitchToHistory}
            className="mt-3 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-accent"
          >
            {t('diff.viewHistory', 'View history')}
          </button>
        )}
      </div>
    )
  }

  const selectFile = (
    targetRepo: RepoGitStatus,
    file: GitStatusFile,
    modifiers: GitFileSelectModifiers
  ) => {
    if (modifiers.range) {
      onToggleMultiSelect(targetRepo, file, 'range')
      return
    }
    if (modifiers.toggle) {
      onToggleMultiSelect(targetRepo, file, 'toggle')
      return
    }
    onClearMultiSelect(scopedFileKey(targetRepo.repoId, file))
    useUiShellStore.getState().openTool({
      kind: 'git-diff',
      projectId,
      threadId,
      repoId: targetRepo.repoId,
      repoName: targetRepo.repoName,
      path: file.path,
      section: file.section,
      ...(modifiers.pin && { pinned: true as const })
    })
    if (!pinned && modifiers.pin) onDismiss()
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

  const quoteFile = (repo: RepoGitStatus, file: GitStatusFile) => {
    void onQuoteScope([{ repo, file }])
  }

  const askFile = (repo: RepoGitStatus, file: GitStatusFile) => {
    void onAskScope([{ repo, file }])
  }

  const quoteFolder = (repo: RepoGitStatus, label: string, files: GitStatusFile[]) => {
    void onQuoteScope(
      files.map((file) => ({ repo, file })),
      { scope: 'folder', label }
    )
  }

  const askFolder = (repo: RepoGitStatus, label: string, files: GitStatusFile[]) => {
    void onAskScope(
      files.map((file) => ({ repo, file })),
      { scope: 'folder', label }
    )
  }

  const quoteRepo = (repo: RepoGitStatus) => {
    const files = [...repo.staged, ...repo.unstaged].map((file) => ({ repo, file }))
    void onQuoteScope(files, { scope: 'repo', label: repo.repoName })
  }

  const askRepo = (repo: RepoGitStatus) => {
    const files = [...repo.staged, ...repo.unstaged].map((file) => ({ repo, file }))
    void onAskScope(files, { scope: 'repo', label: repo.repoName })
  }

  if (groupMode === 'agent') {
    return (
      <GitAgentChangesList
        repos={status.repos}
        preferredAgentId={preferredAgentId}
        currentThreadId={threadId}
        treeMode={treeMode}
        activeDiff={activeDiff}
        selectedFileKeys={selectedFileKeys}
        onSelectFile={selectFile}
        onSelectFolder={onToggleMultiSelectFolder}
        onOpenSourceFile={openSourceFile}
        onQuoteFile={quoteFile}
        onAskFile={askFile}
        onQuoteFolder={quoteFolder}
        onAskFolder={askFolder}
        onQuoteGroup={(scope, label, files) => void onQuoteScope(files, { scope, label })}
        onAskGroup={(scope, label, files) => void onAskScope(files, { scope, label })}
      />
    )
  }

  const changedRepos = status.repos.filter((repo) => repo.staged.length + repo.unstaged.length > 0)

  return (
    <>
      {changedRepos.map((repo: RepoGitStatus) => (
        <GitRepoTreeSection
          key={repo.repoId}
          repo={repo}
          treeMode={treeMode}
          activeFileKey={
            activeDiff && activeDiff.repoId === repo.repoId
              ? `${activeDiff.section}:${activeDiff.path}`
              : null
          }
          selectedFileKeys={selectedFileKeys}
          onSelectFile={selectFile}
          onSelectFolder={onToggleMultiSelectFolder}
          onOpenSourceFile={openSourceFile}
          onQuoteFile={quoteFile}
          onAskFile={askFile}
          onQuoteFolder={quoteFolder}
          onAskFolder={askFolder}
          onQuoteRepo={quoteRepo}
          onAskRepo={askRepo}
        />
      ))}
    </>
  )
}
