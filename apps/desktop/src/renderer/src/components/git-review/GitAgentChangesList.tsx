import type { RepoGitStatus } from '@cowoo/shared'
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
  ...handlers
}: AgentActionHandlers & { readonly repos: readonly RepoGitStatus[] }) {
  const groups = useMemo(() => groupChangesByAgent(repos), [repos])

  return (
    <>
      {groups.map((group) => (
        <AgentGroupBlock key={group.key} group={group} {...handlers} />
      ))}
    </>
  )
})

function sliceGroupByRepo(group: AgentChangeGroup): AgentRepoSlice[] {
  const byRepo = new Map<string, AgentRepoSlice>()
  for (const entry of group.entries) {
    let slice = byRepo.get(entry.repo.repoId)
    if (!slice) {
      slice = { repo: entry.repo, staged: [], unstaged: [] }
      byRepo.set(entry.repo.repoId, slice)
    }
    if (entry.file.section === 'staged') slice.staged.push(entry.file)
    else slice.unstaged.push(entry.file)
  }
  return Array.from(byRepo.values())
}

function AgentGroupBlock({
  group,
  ...handlers
}: AgentActionHandlers & { readonly group: AgentChangeGroup }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(true)
  const repoSlices = useMemo(() => sliceGroupByRepo(group), [group])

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
    <div className="border-b border-border/70 py-1 last:border-b-0">
      <div className="group flex h-6 w-full items-center justify-between gap-1 rounded-sm px-1 text-[11.5px] font-semibold text-foreground hover:bg-accent">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left outline-none"
        >
          <ChevronRight
            className={cn(
              'size-3 shrink-0 text-muted-foreground transition-transform',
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
          <span className="ml-0.5 font-mono text-[10.5px] font-normal tabular-nums text-muted-foreground">
            {group.entries.length}
          </span>
        </span>
      </div>

      {open && (
        <div className="mt-1 space-y-1 pl-2">
          {repoSlices.map((slice) => (
            <GitAgentRepoBranch key={slice.repo.repoId} slice={slice} {...handlers} />
          ))}
        </div>
      )}
    </div>
  )
}
