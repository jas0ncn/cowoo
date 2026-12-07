import type { GitStatusFile, RepoGitStatus } from '@cowoo/shared'
import { ChevronRight, CornerDownLeft, MessageSquare } from 'lucide-react'
import { memo, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/class-names'
import { buildCompactChangeTree } from './git-change-tree'
import type { GitFileSelectModifiers } from './GitChangeFileRow'
import { GitChangeSectionBlock } from './GitChangeSectionBlock'
import { GitChangeFlatList, GitChangeTreeNodes } from './GitChangeTreeNodes'

interface GitRepoTreeSectionProps {
  readonly repo: RepoGitStatus
  readonly treeMode: boolean
  readonly activeFileKey: string | null
  readonly selectedFileKeys: ReadonlySet<string>
  onSelectFile(repo: RepoGitStatus, file: GitStatusFile, modifiers: GitFileSelectModifiers): void
  onSelectFolder(repo: RepoGitStatus, files: GitStatusFile[], mode: 'toggle' | 'range'): void
  onOpenSourceFile(repo: RepoGitStatus, file: GitStatusFile): void
  onQuoteFile(repo: RepoGitStatus, file: GitStatusFile): void
  onAskFile(repo: RepoGitStatus, file: GitStatusFile): void
  onQuoteFolder(repo: RepoGitStatus, label: string, files: GitStatusFile[]): void
  onAskFolder(repo: RepoGitStatus, label: string, files: GitStatusFile[]): void
  onQuoteRepo(repo: RepoGitStatus): void
  onAskRepo(repo: RepoGitStatus): void
}

export const GitRepoTreeSection = memo(function GitRepoTreeSection({
  repo,
  treeMode,
  activeFileKey,
  selectedFileKeys,
  onSelectFile,
  onSelectFolder,
  onOpenSourceFile,
  onQuoteFile,
  onAskFile,
  onQuoteFolder,
  onAskFolder,
  onQuoteRepo,
  onAskRepo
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

  const repoSelectedKeys = useMemo(() => {
    const prefix = `${repo.repoId}:`
    const next = new Set<string>()
    for (const k of selectedFileKeys) {
      if (k.startsWith(prefix)) next.add(k.slice(prefix.length))
    }
    return next
  }, [selectedFileKeys, repo.repoId])

  const rowHandlers = {
    repoId: repo.repoId,
    activeKey: activeFileKey,
    selectedFileKeys: repoSelectedKeys,
    hasMultiSelection: selectedFileKeys.size > 0,
    onSelectFile: (file: GitStatusFile, modifiers: GitFileSelectModifiers) =>
      onSelectFile(repo, file, modifiers),
    onSelectFolder: (files: GitStatusFile[], mode: 'toggle' | 'range') =>
      onSelectFolder(repo, files, mode),
    onOpenSourceFile: (file: GitStatusFile) => onOpenSourceFile(repo, file),
    onQuoteFile: (file: GitStatusFile) => onQuoteFile(repo, file),
    onAskFile: (file: GitStatusFile) => onAskFile(repo, file),
    onQuoteFolder: (label: string, files: GitStatusFile[]) => onQuoteFolder(repo, label, files),
    onAskFolder: (label: string, files: GitStatusFile[]) => onAskFolder(repo, label, files)
  }

  return (
    <div className="border-b border-border/70 py-1 last:border-b-0">
      <div className="group flex h-6 w-full items-center justify-between gap-1 rounded-sm px-1 text-[11.5px] font-semibold text-foreground hover:bg-accent">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
          className="flex min-w-0 flex-1 items-center gap-1 text-left outline-none"
        >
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
        </button>

        {total > 0 && (
          <span className="flex shrink-0 items-center gap-0.5">
            <span className="hidden items-center gap-0.5 group-hover:inline-flex group-focus-within:inline-flex">
              <button
                type="button"
                title={t('diff.quoteRepo', 'Add repository changes to composer')}
                aria-label={t('diff.quoteRepo', 'Add repository changes to composer')}
                onClick={(e) => {
                  e.stopPropagation()
                  onQuoteRepo(repo)
                }}
                className="inline-flex size-4 items-center justify-center rounded text-muted-foreground hover:bg-background hover:text-foreground"
              >
                <CornerDownLeft className="size-3" />
              </button>
              <button
                type="button"
                title={t('diff.askRepo', 'Ask about repository changes')}
                aria-label={t('diff.askRepo', 'Ask about repository changes')}
                onClick={(e) => {
                  e.stopPropagation()
                  onAskRepo(repo)
                }}
                className="inline-flex size-4 items-center justify-center rounded text-muted-foreground hover:bg-background hover:text-foreground"
              >
                <MessageSquare className="size-3" />
              </button>
            </span>
            <span className="ml-0.5 font-mono text-[10.5px] font-normal tabular-nums text-muted-foreground">
              {total}
            </span>
          </span>
        )}
      </div>

      {expanded && total > 0 && (
        <div className="mt-1 space-y-1">
          {repo.staged.length > 0 && (
            <GitChangeSectionBlock
              title={t('diff.stagedChanges', 'Staged Changes')}
              count={repo.staged.length}
              open={stagedOpen}
              onToggle={() => setStagedOpen((prev) => !prev)}
            >
              {treeMode ? (
                <GitChangeTreeNodes nodes={stagedTree} depth={1} {...rowHandlers} />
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
            >
              {treeMode ? (
                <GitChangeTreeNodes nodes={unstagedTree} depth={1} {...rowHandlers} />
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
