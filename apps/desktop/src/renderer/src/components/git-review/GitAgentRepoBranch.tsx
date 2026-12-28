import { FoldContent } from '@/components/ui/fold-content'
import type { GitFileAttributionSummary, GitStatusFile, RepoGitStatus } from '@cowoo/shared'
import { ChevronRight, CornerDownLeft, MessageSquare } from 'lucide-react'
import { memo, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/class-names'
import type { WorkspaceGitDiffTab } from '@/state/workspace-tool-tabs'
import { resolveChangeOriginBadge, type ChangeOriginBadge } from './git-change-origin'
import { buildCompactChangeTree } from './git-change-tree'
import type { GitFileSelectModifiers } from './GitChangeFileRow'
import { GitChangeSectionBlock } from './GitChangeSectionBlock'
import { GitChangeFlatList, GitChangeTreeNodes } from './GitChangeTreeNodes'
import type { ScopedChangedFile } from './diff-scope-quote-builder'

export interface AgentRepoSlice {
  readonly repo: RepoGitStatus
  readonly staged: GitStatusFile[]
  readonly unstaged: GitStatusFile[]
  readonly attributionByFileKey?: ReadonlyMap<string, GitFileAttributionSummary>
}

export interface AgentActionHandlers {
  readonly currentThreadId: string
  readonly treeMode: boolean
  readonly activeDiff?: WorkspaceGitDiffTab
  readonly selectedFileKeys: ReadonlySet<string>
  onSelectFile(repo: RepoGitStatus, file: GitStatusFile, modifiers: GitFileSelectModifiers): void
  onSelectFolder(repo: RepoGitStatus, files: GitStatusFile[], mode: 'toggle' | 'range'): void
  onOpenSourceFile(repo: RepoGitStatus, file: GitStatusFile): void
  onQuoteFile(repo: RepoGitStatus, file: GitStatusFile): void
  onAskFile(repo: RepoGitStatus, file: GitStatusFile): void
  onQuoteFolder(repo: RepoGitStatus, label: string, files: GitStatusFile[]): void
  onAskFolder(repo: RepoGitStatus, label: string, files: GitStatusFile[]): void
  onQuoteGroup(scope: 'repo' | 'agent', label: string, files: readonly ScopedChangedFile[]): void
  onAskGroup(scope: 'repo' | 'agent', label: string, files: readonly ScopedChangedFile[]): void
}

export const GitAgentRepoBranch = memo(function GitAgentRepoBranch({
  slice,
  currentThreadId,
  treeMode,
  activeDiff,
  selectedFileKeys,
  onSelectFile,
  onSelectFolder,
  onOpenSourceFile,
  onQuoteFile,
  onAskFile,
  onQuoteFolder,
  onAskFolder,
  onQuoteGroup,
  onAskGroup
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

  const repoSelectedKeys = useMemo(() => {
    const prefix = `${repo.repoId}:`
    const next = new Set<string>()
    for (const k of selectedFileKeys) {
      if (k.startsWith(prefix)) next.add(k.slice(prefix.length))
    }
    return next
  }, [selectedFileKeys, repo.repoId])

  const activeFileKey =
    activeDiff && activeDiff.repoId === repo.repoId
      ? `${activeDiff.section}:${activeDiff.path}`
      : null

  const sliceFiles = useMemo<ScopedChangedFile[]>(
    () => [...staged, ...unstaged].map((file) => ({ repo, file })),
    [repo, staged, unstaged]
  )

  const originByFileKey = useMemo(() => {
    if (!slice.attributionByFileKey?.size) return undefined
    const map = new Map<string, ChangeOriginBadge>()
    for (const [fileKey, attr] of slice.attributionByFileKey) {
      const badge = resolveChangeOriginBadge(attr, currentThreadId, t)
      if (badge) map.set(fileKey, badge)
    }
    return map.size > 0 ? map : undefined
  }, [slice.attributionByFileKey, currentThreadId, t])

  const rowHandlers = {
    repoId: repo.repoId,
    activeKey: activeFileKey,
    selectedFileKeys: repoSelectedKeys,
    hasMultiSelection: selectedFileKeys.size > 0,
    originByFileKey,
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
    <div>
      <div className="group flex h-7 w-full items-center justify-between gap-1 rounded-md px-1.5 text-xs font-medium text-foreground transition-colors hover:bg-accent/70">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
          className="flex min-w-0 flex-1 items-center gap-1 text-left outline-none"
        >
          <ChevronRight
            className={cn(
              'size-3 shrink-0 text-muted-foreground motion-safe:transition-transform',
              expanded && 'rotate-90'
            )}
          />
          <span className="truncate">{repo.repoName}</span>
          {repo.branch && (
            <span className="truncate font-mono text-[10px] font-normal text-muted-foreground">
              {repo.branch}
            </span>
          )}
        </button>

        <span className="flex shrink-0 items-center gap-0.5">
          <span className="hidden items-center gap-0.5 group-hover:inline-flex group-focus-within:inline-flex">
            <button
              type="button"
              title={t('diff.quoteRepo', 'Add repository changes to composer')}
              aria-label={t('diff.quoteRepo', 'Add repository changes to composer')}
              onClick={(e) => {
                e.stopPropagation()
                onQuoteGroup('repo', repo.repoName, sliceFiles)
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
                onAskGroup('repo', repo.repoName, sliceFiles)
              }}
              className="inline-flex size-4 items-center justify-center rounded text-muted-foreground hover:bg-background hover:text-foreground"
            >
              <MessageSquare className="size-3" />
            </button>
          </span>
          <span className="ml-0.5 text-[11px] font-normal tabular-nums text-muted-foreground">
            {total}
          </span>
        </span>
      </div>

      <FoldContent open={expanded}>
        <div className="ml-2 space-y-0.5 border-l border-border/80 pt-0.5 pl-1.5">
          {staged.length > 0 && (
            <GitChangeSectionBlock
              title={t('diff.stagedChanges', 'Staged Changes')}
              count={staged.length}
              open={stagedOpen}
              onToggle={() => setStagedOpen((prev) => !prev)}
            >
              {treeMode ? (
                <GitChangeTreeNodes nodes={stagedTree} {...rowHandlers} />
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
            >
              {treeMode ? (
                <GitChangeTreeNodes nodes={unstagedTree} {...rowHandlers} />
              ) : (
                <GitChangeFlatList files={unstaged} {...rowHandlers} />
              )}
            </GitChangeSectionBlock>
          )}
        </div>
      </FoldContent>
    </div>
  )
})
