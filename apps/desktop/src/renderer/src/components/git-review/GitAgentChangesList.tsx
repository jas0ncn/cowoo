import { FoldContent } from '@/components/ui/fold-content'
import type { GitFileAttributionSummary, RepoGitStatus } from '@cowoo/shared'
import { ChevronRight, CornerDownLeft, MessageSquare, User } from 'lucide-react'
import { memo, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/class-names'
import { groupChangesByAgent, type AgentChangeGroup } from './git-agent-groups'
import {
  GitAgentRepoBranch,
  type AgentActionHandlers,
  type AgentRepoSlice
} from './GitAgentRepoBranch'

export const GitAgentChangesList = memo(function GitAgentChangesList({
  repos,
  preferredAgentId = null,
  ...handlers
}: AgentActionHandlers & {
  readonly repos: readonly RepoGitStatus[]
  readonly preferredAgentId?: string | null
}) {
  const groups = useMemo(
    () => groupChangesByAgent(repos, { preferredAgentId }),
    [repos, preferredAgentId]
  )

  return (
    <div className="space-y-1">
      {groups.map((group) => (
        <AgentGroupBlock
          key={group.key}
          group={group}
          preferredAgentId={preferredAgentId}
          {...handlers}
        />
      ))}
    </div>
  )
})

function sliceGroupByRepo(group: AgentChangeGroup): AgentRepoSlice[] {
  const byRepo = new Map<
    string,
    {
      repo: RepoGitStatus
      staged: AgentRepoSlice['staged']
      unstaged: AgentRepoSlice['unstaged']
      attributionByFileKey: Map<string, GitFileAttributionSummary>
    }
  >()
  for (const entry of group.entries) {
    let slice = byRepo.get(entry.repo.repoId)
    if (!slice) {
      slice = {
        repo: entry.repo,
        staged: [],
        unstaged: [],
        attributionByFileKey: new Map()
      }
      byRepo.set(entry.repo.repoId, slice)
    }
    if (entry.file.section === 'staged') slice.staged.push(entry.file)
    else slice.unstaged.push(entry.file)
    if (entry.attribution) {
      slice.attributionByFileKey.set(`${entry.file.section}:${entry.file.path}`, entry.attribution)
    }
  }
  return Array.from(byRepo.values())
}

function AgentGroupBlock({
  group,
  preferredAgentId,
  ...handlers
}: AgentActionHandlers & {
  readonly group: AgentChangeGroup
  readonly preferredAgentId: string | null
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(true)
  const repoSlices = useMemo(() => sliceGroupByRepo(group), [group])
  const isPreferred = Boolean(
    preferredAgentId && group.kind === 'agent' && group.agentId === preferredAgentId
  )

  const title =
    group.kind === 'agent'
      ? `@${group.label}`
      : group.kind === 'human'
        ? t('diff.agentGroupHuman', 'Manual edits')
        : t('diff.agentGroupUnattributed', 'Local / Unattributed')

  const groupFiles = useMemo(
    () => group.entries.map((entry) => ({ repo: entry.repo, file: entry.file })),
    [group.entries]
  )

  return (
    <div className={cn(isPreferred && 'rounded-lg border border-brand/25 bg-brand-soft/40 p-1')}>
      <div
        className={cn(
          'group flex h-7 w-full items-center justify-between gap-1 rounded-md px-1.5 text-xs font-medium text-foreground transition-colors',
          isPreferred ? 'bg-brand-soft hover:bg-brand-soft/90' : 'hover:bg-accent/70'
        )}
      >
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left outline-none"
        >
          <ChevronRight
            className={cn(
              'size-3 shrink-0 text-muted-foreground motion-safe:transition-transform',
              open && 'rotate-90'
            )}
          />
          <span
            className={cn(
              'inline-flex size-4 shrink-0 items-center justify-center rounded-full text-[9.5px] font-bold',
              group.kind === 'agent'
                ? 'bg-brand-soft text-brand-text'
                : 'bg-muted text-muted-foreground'
            )}
          >
            {group.kind === 'agent' ? (
              group.label.slice(0, 1).toUpperCase()
            ) : (
              <User className="size-2.5" />
            )}
          </span>
          <span className="truncate">{title}</span>
          {isPreferred && (
            <span className="shrink-0 rounded-full border border-brand/25 bg-background/80 px-1.5 py-px text-[10px] leading-4 font-medium text-brand-text">
              {t('diff.currentAgentBadge', 'Current')}
            </span>
          )}
        </button>

        <span className="flex shrink-0 items-center gap-0.5">
          <span className="hidden items-center gap-0.5 group-hover:inline-flex group-focus-within:inline-flex">
            <button
              type="button"
              title={t('diff.quoteAgentGroup', 'Add group changes to composer')}
              aria-label={t('diff.quoteAgentGroup', 'Add group changes to composer')}
              onClick={(e) => {
                e.stopPropagation()
                handlers.onQuoteGroup('agent', title, groupFiles)
              }}
              className="inline-flex size-4 items-center justify-center rounded text-muted-foreground hover:bg-background hover:text-foreground"
            >
              <CornerDownLeft className="size-3" />
            </button>
            <button
              type="button"
              title={t('diff.askAgentGroup', 'Ask about group changes')}
              aria-label={t('diff.askAgentGroup', 'Ask about group changes')}
              onClick={(e) => {
                e.stopPropagation()
                handlers.onAskGroup('agent', title, groupFiles)
              }}
              className="inline-flex size-4 items-center justify-center rounded text-muted-foreground hover:bg-background hover:text-foreground"
            >
              <MessageSquare className="size-3" />
            </button>
          </span>
          <span className="ml-0.5 text-[11px] font-normal tabular-nums text-muted-foreground">
            {group.entries.length}
          </span>
        </span>
      </div>

      <FoldContent open={open}>
        <div className="ml-2 space-y-0.5 border-l border-border/80 pt-0.5 pl-1.5">
          {repoSlices.map((slice) => (
            <GitAgentRepoBranch key={slice.repo.repoId} slice={slice} {...handlers} />
          ))}
        </div>
      </FoldContent>
    </div>
  )
}
