import type { GitStatusFile, RepoGitStatus } from '@cowoo/shared'
import { ChevronRight, Minus, Plus, Undo2 } from 'lucide-react'
import { memo, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/class-names'
import { buildCompactChangeTree } from './git-change-tree'
import { GitChangeSectionBlock } from './GitChangeSectionBlock'
import { GitChangeFlatList, GitChangeTreeNodes } from './GitChangeTreeNodes'
import { GitRepoCommitForm } from './GitRepoCommitForm'

interface GitRepoTreeSectionProps {
  readonly repo: RepoGitStatus
  readonly treeMode: boolean
  readonly activeFileKey: string | null
  readonly busy: boolean
  onSelectFile(repo: RepoGitStatus, file: GitStatusFile, pin: boolean): void
  onOpenSourceFile(repo: RepoGitStatus, file: GitStatusFile): void
  onStageFiles(repoId: string, input: { paths?: string[]; all?: boolean }): Promise<void>
  onUnstageFiles(repoId: string, input: { paths?: string[]; all?: boolean }): Promise<void>
  onDiscardFile(repoId: string, file: GitStatusFile): Promise<void>
  onDiscardPaths(repoId: string, label: string, paths: string[]): Promise<void>
  onCommit(repoId: string, message: string): Promise<boolean>
}

export const GitRepoTreeSection = memo(function GitRepoTreeSection({
  repo,
  treeMode,
  activeFileKey,
  busy,
  onSelectFile,
  onOpenSourceFile,
  onStageFiles,
  onUnstageFiles,
  onDiscardFile,
  onDiscardPaths,
  onCommit
}: GitRepoTreeSectionProps) {
  const { t } = useTranslation()
  const total = repo.staged.length + repo.unstaged.length
  const [expanded, setExpanded] = useState(total > 0)
  const [stagedOpen, setStagedOpen] = useState(true)
  const [unstagedOpen, setUnstagedOpen] = useState(true)

  const stagedTree = useMemo(
    () => (treeMode ? buildCompactChangeTree(repo.staged) : []),
    [repo.staged, treeMode]
  )
  const unstagedTree = useMemo(
    () => (treeMode ? buildCompactChangeTree(repo.unstaged) : []),
    [repo.unstaged, treeMode]
  )

  const rowHandlers = {
    activeKey: activeFileKey,
    busy,
    onSelectFile: (file: GitStatusFile, pin: boolean) => onSelectFile(repo, file, pin),
    onOpenSourceFile: (file: GitStatusFile) => onOpenSourceFile(repo, file),
    onStageFile: (file: GitStatusFile) => void onStageFiles(repo.repoId, { paths: [file.path] }),
    onStagePaths: (paths: string[]) => void onStageFiles(repo.repoId, { paths }),
    onUnstageFile: (file: GitStatusFile) =>
      void onUnstageFiles(repo.repoId, { paths: [file.path] }),
    onUnstagePaths: (paths: string[]) => void onUnstageFiles(repo.repoId, { paths }),
    onDiscardFile: (file: GitStatusFile) => void onDiscardFile(repo.repoId, file),
    onDiscardPaths: (label: string, paths: string[]) =>
      void onDiscardPaths(repo.repoId, label, paths)
  }

  return (
    <div className="border-b border-border/70 py-1 last:border-b-0">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        className="flex h-6 w-full items-center justify-between gap-1 rounded-sm px-1 text-left text-[11.5px] font-semibold text-foreground hover:bg-accent"
      >
        <span className="flex min-w-0 items-center gap-1">
          <ChevronRight
            className={cn(
              'size-3 shrink-0 text-muted-foreground transition-transform',
              expanded && 'rotate-90'
            )}
          />
          <span className={cn('truncate', total === 0 && 'font-medium text-muted-foreground')}>
            {repo.repoName}
          </span>
          {repo.branch && (
            <span className="truncate font-mono text-[10px] font-normal text-muted-foreground">
              {repo.branch}
            </span>
          )}
        </span>
        {total > 0 && (
          <span className="shrink-0 font-mono text-[10.5px] font-normal tabular-nums text-muted-foreground">
            {total}
          </span>
        )}
      </button>

      {expanded && total > 0 && (
        <div className="mt-1 space-y-1">
          <GitRepoCommitForm
            branch={repo.branch}
            stagedCount={repo.staged.length}
            disabled={busy}
            onCommit={(msg) => onCommit(repo.repoId, msg)}
          />

          {repo.staged.length > 0 && (
            <GitChangeSectionBlock
              title={t('diff.stagedChanges', 'Staged Changes')}
              count={repo.staged.length}
              open={stagedOpen}
              onToggle={() => setStagedOpen((prev) => !prev)}
              actionLabel={t('diff.unstageAll', 'Unstage all changes')}
              actionIcon={<Minus className="size-3" />}
              disabled={busy}
              onAction={() => void onUnstageFiles(repo.repoId, { all: true })}
            >
              {treeMode ? (
                <GitChangeTreeNodes
                  section="staged"
                  nodes={stagedTree}
                  depth={1}
                  {...rowHandlers}
                />
              ) : (
                <GitChangeFlatList files={repo.staged} {...rowHandlers} />
              )}
            </GitChangeSectionBlock>
          )}

          {repo.unstaged.length > 0 && (
            <GitChangeSectionBlock
              title={t('diff.unstagedChanges', 'Changes')}
              count={repo.unstaged.length}
              open={unstagedOpen}
              onToggle={() => setUnstagedOpen((prev) => !prev)}
              actionLabel={t('diff.stageAll', 'Stage all changes')}
              actionIcon={<Plus className="size-3" />}
              secondaryAction={{
                label: t('diff.discardAll', 'Discard all changes'),
                icon: <Undo2 className="size-3" />,
                destructive: true,
                onClick: () =>
                  void onDiscardPaths(
                    repo.repoId,
                    repo.repoName,
                    repo.unstaged.map((file) => file.path)
                  )
              }}
              disabled={busy}
              onAction={() => void onStageFiles(repo.repoId, { all: true })}
            >
              {treeMode ? (
                <GitChangeTreeNodes
                  section="unstaged"
                  nodes={unstagedTree}
                  depth={1}
                  {...rowHandlers}
                />
              ) : (
                <GitChangeFlatList files={repo.unstaged} {...rowHandlers} />
              )}
            </GitChangeSectionBlock>
          )}
        </div>
      )}
    </div>
  )
})
