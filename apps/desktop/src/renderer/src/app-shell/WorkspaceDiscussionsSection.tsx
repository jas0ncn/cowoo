import { useState } from 'react'
import { MessagesSquare, ChevronDown, ChevronUp } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { AgentAvatar } from '@/components/avatar/AgentAvatar'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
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
import {
  WORKSPACE_HOME_GROUP_PANEL_CLASS,
  WorkspaceHomeSectionHeader
} from './WorkspaceHomeSectionHeader'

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
    <section>
      <WorkspaceHomeSectionHeader title={t('discussion.title')} count={items.length} />
      <div className={WORKSPACE_HOME_GROUP_PANEL_CLASS}>
        {sorted.slice(0, expanded ? undefined : 3).map((d, index) => (
          <div
            key={d.id}
            className={cn(
              'relative space-y-1.5 rounded-md px-2.5 py-2 transition-colors',
              index > 0 &&
                'before:pointer-events-none before:absolute before:inset-x-2.5 before:-top-px before:h-px before:bg-border/65',
              d.status === 'closed'
                ? 'bg-transparent hover:bg-accent/70 [--disc-ring:color-mix(in_srgb,var(--muted)_40%,var(--background))] hover:[--disc-ring:color-mix(in_srgb,var(--accent)_70%,var(--background))]'
                : 'bg-card/75 hover:bg-card [--disc-ring:color-mix(in_srgb,var(--card)_75%,var(--background))] hover:[--disc-ring:var(--card)]'
            )}
          >
            <div className="flex items-center gap-2">
              <MessagesSquare
                className={cn(
                  'size-3.5 shrink-0',
                  d.status === 'closed' ? 'text-muted-foreground' : 'text-brand-text'
                )}
              />
              <span
                title={d.topic}
                className="flex-1 truncate text-[13px] font-medium leading-[1.35] text-foreground"
              >
                {d.topic}
              </span>
              {d.closedAt != null ? (
                <time className="shrink-0 py-0.5 text-[11px] tabular-nums text-muted-foreground">
                  {formatMessageTimestamp(d.closedAt, i18n.language)}
                </time>
              ) : (
                <DiscussionStatus d={d} />
              )}
            </div>
            <div className="@container flex min-w-0 flex-nowrap items-center gap-1.5">
              <div className="flex min-w-5 max-w-[36%] empty:hidden items-center -space-x-1.5 overflow-x-auto py-0.5 [scrollbar-width:none]">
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
                          <span className="shrink-0 rounded-full bg-[var(--disc-ring)] ring-[1.5px] ring-[var(--disc-ring)]">
                            <AgentAvatar agent={agent} activity={activity} className="size-5" />
                          </span>
                        )}
                      </DiscussionAgentHoverCard>
                    )
                  )
                })}
              </div>
              <DiscussionDuration
                d={d}
                messageCountLabel={t('discussion.messageCount', { count: d.messageCount })}
              />
              <div className="ml-auto flex max-w-[calc(100%-3.75rem)] shrink-0 items-center gap-0.5 @max-[14rem]:[&_button]:px-0.5">
                <Button
                  variant="ghost"
                  size="xs"
                  title={t('discussion.peek')}
                  className="min-w-0 shrink px-1.5 text-brand-text hover:bg-foreground/8"
                  onClick={() => openDiscussion(projectId, d)}
                >
                  <span className="truncate">{t('discussion.peek')}</span>
                </Button>
                {!archived && <DiscussionAction d={d} compact />}
              </div>
            </div>
          </div>
        ))}
      </div>
      {items.length > 3 && (
        <Button
          size="xs"
          variant="ghost"
          className="mt-1 w-full text-muted-foreground"
          onClick={() => setExpanded(!expanded)}
        >
          {t(expanded ? 'discussion.collapse' : 'discussion.showAll')}
          {expanded ? <ChevronUp /> : <ChevronDown />}
        </Button>
      )}
    </section>
  )
}
