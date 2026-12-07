import type { RepoGitStatus } from '@cowoo/shared'
import { ChevronRight, User } from 'lucide-react'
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

  return (
    <div className="border-b border-border/70 py-1 last:border-b-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="flex h-6 w-full items-center justify-between gap-1 rounded-sm px-1 text-left text-[11.5px] font-semibold text-foreground hover:bg-accent"
      >
        <span className="flex min-w-0 items-center gap-1.5">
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
        </span>
        <span className="shrink-0 font-mono text-[10.5px] font-normal tabular-nums text-muted-foreground">
          {group.entries.length}
        </span>
      </button>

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
