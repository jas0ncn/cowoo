import type { GitStatusFile, RepoGitStatus } from '@cowoo/shared'
import { ChevronRight, Minus, Plus, Undo2 } from 'lucide-react'
import { memo, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/class-names'
import type { WorkspaceGitDiffTab } from '@/state/workspace-tool-tabs'
import { buildCompactChangeTree } from './git-change-tree'
import { GitChangeSectionBlock } from './GitChangeSectionBlock'
import { GitChangeFlatList, GitChangeTreeNodes } from './GitChangeTreeNodes'

export interface AgentRepoSlice {
  readonly repo: RepoGitStatus
  readonly staged: GitStatusFile[]
  readonly unstaged: GitStatusFile[]
}

export interface AgentActionHandlers {
  readonly treeMode: boolean
  readonly activeDiff?: WorkspaceGitDiffTab
  readonly busy: boolean
  onSelectFile(repo: RepoGitStatus, file: GitStatusFile, pin: boolean): void
  onOpenSourceFile(repo: RepoGitStatus, file: GitStatusFile): void
  onStageFiles(repoId: string, input: { paths?: string[]; all?: boolean }): Promise<void>
  onUnstageFiles(repoId: string, input: { paths?: string[]; all?: boolean }): Promise<void>
  onDiscardFile(repoId: string, file: GitStatusFile): Promise<void>
  onDiscardPaths(repoId: string, label: string, paths: string[]): Promise<void>
}

export const GitAgentRepoBranch = memo(function GitAgentRepoBranch({
  slice,
  treeMode,
  activeDiff,
  busy,
  onSelectFile,
  onOpenSourceFile,
  onStageFiles,
  onUnstageFiles,
  onDiscardFile,
  onDiscardPaths
}: AgentActionHandlers & { readonly slice: AgentRepoSlice }) {
  const { t } = useTranslation()
  const { repo, staged, unstaged } = slice
  const total = staged.length + unstaged.length
  const [expanded, setExpanded] = useState(true)
  const [stagedOpen, setStagedOpen] = useState(true)
  const [unstagedOpen, setUnstagedOpen] = useState(true)

  const stagedTree = useMemo(
    () => (treeMode ? buildCompactChangeTree(staged) : []),
    [staged, treeMode]
  )
  const unstagedTree = useMemo(
    () => (treeMode ? buildCompactChangeTree(unstaged) : []),
    [unstaged, treeMode]
  )

  const activeFileKey =
    activeDiff && activeDiff.repoId === repo.repoId
      ? `${activeDiff.section}:${activeDiff.path}`
      : null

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
    <div>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        className="flex h-6 w-full items-center justify-between gap-1 rounded-sm px-1 text-left text-[11.5px] font-medium text-foreground hover:bg-accent"
      >
        <span className="flex min-w-0 items-center gap-1">
          <ChevronRight
            className={cn(
              'size-3 shrink-0 text-muted-foreground transition-transform',
              expanded && 'rotate-90'
            )}
          />
          <span className="truncate">{repo.repoName}</span>
          {repo.branch && (
            <span className="truncate font-mono text-[10px] font-normal text-muted-foreground">
              {repo.branch}
            </span>
          )}
        </span>
        <span className="shrink-0 font-mono text-[10.5px] font-normal tabular-nums text-muted-foreground">
          {total}
        </span>
      </button>

      {expanded && (
        <div className="mt-0.5 space-y-1">
          {staged.length > 0 && (
            <GitChangeSectionBlock
              title={t('diff.stagedChanges', 'Staged Changes')}
              count={staged.length}
              open={stagedOpen}
              onToggle={() => setStagedOpen((prev) => !prev)}
              actionLabel={t('diff.unstageAll', 'Unstage all changes')}
              actionIcon={<Minus className="size-3" />}
              disabled={busy}
              onAction={() =>
                void onUnstageFiles(repo.repoId, { paths: staged.map((file) => file.path) })
              }
            >
              {treeMode ? (
                <GitChangeTreeNodes
                  section="staged"
                  nodes={stagedTree}
                  depth={1}
                  {...rowHandlers}
                />
              ) : (
                <GitChangeFlatList files={staged} {...rowHandlers} />
              )}
            </GitChangeSectionBlock>
          )}

          {unstaged.length > 0 && (
            <GitChangeSectionBlock
              title={t('diff.unstagedChanges', 'Changes')}
              count={unstaged.length}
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
                    unstaged.map((file) => file.path)
                  )
              }}
              disabled={busy}
              onAction={() =>
                void onStageFiles(repo.repoId, { paths: unstaged.map((file) => file.path) })
              }
            >
              {treeMode ? (
                <GitChangeTreeNodes
                  section="unstaged"
                  nodes={unstagedTree}
                  depth={1}
                  {...rowHandlers}
                />
              ) : (
                <GitChangeFlatList files={unstaged} {...rowHandlers} />
              )}
            </GitChangeSectionBlock>
          )}
        </div>
      )}
    </div>
  )
})
