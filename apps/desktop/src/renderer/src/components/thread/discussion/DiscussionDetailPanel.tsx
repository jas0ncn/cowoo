import { useState, useLayoutEffect, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { AgentAvatar } from '@/components/avatar/AgentAvatar'
import { Button } from '@/components/ui/button'
import { useWorkspaceStore, EMPTY_AGENTS } from '@/state/workspace-store'
import { useThreadDiscussionsStore, EMPTY_PEEK_MESSAGES } from '@/state/thread-discussions-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import type { WorkspaceDiscussionTab } from '@/state/workspace-tool-tabs'
import {
  DiscussionAction,
  DiscussionDuration,
  DiscussionStatus,
  useArchivedTask
} from './discussion-controls'
import { DiscussionAgentHoverCard } from './DiscussionAgentHoverCard'
import { DiscussionFeed } from './DiscussionFeed'

export function DiscussionDetailPanel({
  tab,
  active
}: {
  tab: WorkspaceDiscussionTab
  active: boolean
}) {
  const { threadId, projectId, discussionId } = tab
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const agents = useWorkspaceStore((s) => s.agentsByProject[projectId] ?? EMPTY_AGENTS)
  const archived = useArchivedTask(projectId, threadId)
  const discussions = useThreadDiscussionsStore((s) => s.discussionsByThread[threadId])
  const d = discussions?.find((item) => item.id === discussionId)
  const earlier = useThreadDiscussionsStore((s) => s.earlierByDiscussion[discussionId])
  const messages = useThreadDiscussionsStore(
    (s) => s.peekMessagesByDiscussion[discussionId] ?? EMPTY_PEEK_MESSAGES
  )
  const [filter, setFilter] = useState<string>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!discussions && daemon && active)
      void useThreadDiscussionsStore
        .getState()
        .loadDiscussions(daemon, threadId)
        .catch(() => setFailed(true))
  }, [discussions, daemon, threadId, active])
  useLayoutEffect(() => {
    if (tab.focusMessageId) setFilter(undefined)
  }, [tab.focusRequestSeq, tab.focusMessageId])
  if (!d)
    return (
      <p className="p-4 text-xs text-muted-foreground">
        {t(failed || discussions ? 'discussion.missing' : 'discussion.loadingPeek')}
      </p>
    )
  return (
    <>
      <header className="shrink-0 space-y-2 border-b border-border/60 p-3">
        <div className="flex items-center gap-2">
          <h3 title={d.topic} className="flex-1 truncate text-sm font-semibold">
            {d.topic}
          </h3>
          <DiscussionStatus d={d} />
          <Button
            size="xs"
            variant="ghost"
            onClick={() => useUiShellStore.getState().selectToolTab('home')}
          >
            {t('discussion.all')} ({discussions?.length})
          </Button>
        </div>
        <div className="flex items-center justify-between text-[11px] tabular-nums text-muted-foreground">
          <span>
            {t('discussion.messageCount', { count: d.messageCount })} ·{' '}
            {t('discussion.members', { count: d.participants.length })} ·{' '}
            <DiscussionDuration d={d} />
          </span>
          {!archived && <DiscussionAction d={d} />}
        </div>
        {d.status === 'paused_guard' && (
          <div className="flex flex-wrap items-center justify-between gap-1 rounded-lg bg-status-attention/15 p-2 text-xs">
            {d.guardReason ?? t('discussion.statusPaused')}
            {!archived && <DiscussionAction d={d} approve />}
          </div>
        )}
        <div className="flex items-center gap-1 overflow-x-auto py-0.5">
          <Button
            size="xs"
            className="rounded-full"
            variant={filter ? 'ghost' : 'secondary'}
            aria-pressed={!filter}
            onClick={() => setFilter(undefined)}
          >
            {t('discussion.all')} ({d.messageCount})
          </Button>
          {d.participants.map(({ agentId }) => {
            const agent = agents.find((a) => a.id === agentId)
            const count =
              (earlier?.[agentId] ?? 0) +
              messages.filter((m) => m.fromAgentId === agentId || m.toAgentId === agentId).length
            return (
              agent && (
                <DiscussionAgentHoverCard key={agentId} agent={agent} discussion={d}>
                  {(activity) => (
                    <Button
                      size="xs"
                      variant={filter === agentId ? 'secondary' : 'ghost'}
                      aria-pressed={filter === agentId}
                      onClick={() => setFilter(filter === agentId ? undefined : agentId)}
                      className="rounded-full"
                    >
                      <AgentAvatar agent={agent} activity={activity} className="size-5" />
                      <span className="max-w-24 truncate">{agent.name}</span>
                      {count}
                    </Button>
                  )}
                </DiscussionAgentHoverCard>
              )
            )
          })}
        </div>
      </header>
      <DiscussionFeed
        projectId={projectId}
        d={d}
        active={active}
        filter={filter}
        focusMessageId={tab.focusMessageId}
        focusRequestSeq={tab.focusRequestSeq}
      />
      <footer className="border-t border-border/60 px-3 py-2 text-[11px] text-muted-foreground">
        {t(
          archived
            ? 'discussion.readOnly'
            : d.status === 'closed'
              ? 'discussion.archiveFooter'
              : 'discussion.activeFooter'
        )}
      </footer>
    </>
  )
}
