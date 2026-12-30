import { useState } from 'react'
import { MessagesSquare, ChevronDown, ChevronUp } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { AgentAvatar } from '@/components/avatar/AgentAvatar'
import { Button } from '@/components/ui/button'
import { WorkspaceCountBadge } from '@/components/ui/workspace-count-badge'
import { useWorkspaceStore, EMPTY_AGENTS } from '@/state/workspace-store'
import { useThreadDiscussionsStore } from '@/state/thread-discussions-store'
import { DiscussionAgentHoverCard } from '@/components/thread/discussion/DiscussionAgentHoverCard'
import { formatMessageTimestamp } from '@/components/thread/message-timestamp'
import {
  DiscussionAction,
  DiscussionDuration,
  DiscussionStatus,
  openDiscussion,
  useArchivedTask
} from '@/components/thread/discussion/discussion-controls'

export function WorkspaceDiscussionsSection({
  projectId,
  threadId
}: {
  projectId: string
  threadId: string
}) {
  const { t, i18n } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const items = useThreadDiscussionsStore((s) => s.discussionsByThread[threadId])
  const agents = useWorkspaceStore((s) => s.agentsByProject[projectId] ?? EMPTY_AGENTS)
  const archived = useArchivedTask(projectId, threadId)
  if (!items?.length) return null
  const sorted = items
    .toReversed()
    .toSorted(
      (a, b) =>
        Number(a.status === 'closed') - Number(b.status === 'closed') || b.createdAt - a.createdAt
    )
  return (
    <section className="space-y-2">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        {t('discussion.title')}
        <WorkspaceCountBadge count={items.length} variant="home" />
      </h3>
      {sorted.slice(0, expanded ? undefined : 3).map((d) => (
        <div
          key={d.id}
          className="space-y-1.5 rounded-xl border border-border/60 bg-card px-3 py-2 text-xs"
        >
          <div className="flex items-center gap-2">
            <MessagesSquare className="size-3.5 shrink-0 text-brand-text" />
            <span title={d.topic} className="flex-1 truncate font-medium">
              {d.topic}
            </span>
            {d.closedAt != null ? (
              <time className="text-[11px] text-muted-foreground">
                {formatMessageTimestamp(d.closedAt, i18n.language)}
              </time>
            ) : (
              <DiscussionStatus d={d} />
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <div className="flex max-w-[42%] -space-x-1.5 overflow-x-auto py-0.5">
              {d.participants.map((p) => {
                const agent = agents.find((a) => a.id === p.agentId)
                return (
                  agent && (
                    <DiscussionAgentHoverCard
                      key={agent.id}
                      agent={agent}
                      discussion={d}
                      idleTooltipName
                    >
                      {(activity) => (
                        <span className="shrink-0 rounded-full bg-card ring-1 ring-card">
                          <AgentAvatar agent={agent} activity={activity} className="size-5" />
                        </span>
                      )}
                    </DiscussionAgentHoverCard>
                  )
                )
              })}
            </div>
            <span className="text-[11px] tabular-nums text-muted-foreground">
              {t('discussion.messageCount', { count: d.messageCount })} ·{' '}
              <DiscussionDuration d={d} />
            </span>
            <div className="ml-auto flex">
              <Button
                variant="ghost"
                size="xs"
                className="text-brand-text"
                onClick={() => openDiscussion(projectId, d)}
              >
                {t('discussion.peek')}
              </Button>
              {!archived && <DiscussionAction d={d} />}
            </div>
          </div>
        </div>
      ))}
      {items.length > 3 && (
        <Button
          size="xs"
          variant="ghost"
          className="w-full text-muted-foreground"
          onClick={() => setExpanded(!expanded)}
        >
          {t(expanded ? 'discussion.collapse' : 'discussion.showAll')}
          {expanded ? <ChevronUp /> : <ChevronDown />}
        </Button>
      )}
    </section>
  )
}
