import type { Agent } from '@cowoo/shared'
import { ChevronDown, ChevronUp, Check, MessagesSquare, Square } from 'lucide-react'
import { memo, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { AgentAvatar } from '@/components/avatar/AgentAvatar'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { EMPTY_DISCUSSIONS, useThreadDiscussionsStore } from '@/state/thread-discussions-store'
import { EMPTY_INTERACTIONS, useThreadInteractionsStore } from '@/state/thread-interactions-store'
import { EMPTY_MESSAGES, useThreadMessagesStore } from '@/state/thread-messages-store'
import { EMPTY_AGENTS, useWorkspaceStore } from '@/state/workspace-store'
import { resolveParticipantActivity, statusMeta } from './discussion-activity'
import { DiscussionPeekDrawer } from './DiscussionPeekDrawer'

export const DiscussionCard = memo(function DiscussionCard({
  projectId,
  threadId
}: {
  readonly projectId: string
  readonly threadId: string
}) {
  const { t } = useTranslation()
  const [peekOpen, setPeekOpen] = useState(false)
  const daemon = useWorkspaceStore((s) => s.daemon)
  const agents = useWorkspaceStore((s) => s.agentsByProject[projectId] ?? EMPTY_AGENTS)
  const discussion = useThreadDiscussionsStore(
    (s) =>
      (s.discussionsByThread[threadId] ?? EMPTY_DISCUSSIONS).find(
        (item) => item.status !== 'closed'
      ) ?? null
  )
  const busy = useThreadDiscussionsStore((s) =>
    Boolean(discussion && s.busyDiscussionId === discussion.id)
  )
  const streamingAnchors = useThreadMessagesStore(
    useShallow((s) =>
      (s.messagesByThread[threadId] ?? EMPTY_MESSAGES).filter(
        (msg) => msg.senderType === 'agent' && msg.status === 'streaming'
      )
    )
  )
  const interactions = useThreadInteractionsStore(
    (s) => s.interactionsByThread[threadId] ?? EMPTY_INTERACTIONS
  )

  const agentsById = useMemo(() => new Map<string, Agent>(agents.map((a) => [a.id, a])), [agents])
  const waitingMessageIds = useMemo(
    () => new Set(interactions.map((item) => item.messageId)),
    [interactions]
  )

  if (!discussion) return null

  const badge = statusMeta(discussion, t)

  return (
    <section
      aria-label={discussion.topic}
      className="thread-content-column mb-2 shrink-0 overflow-hidden rounded-xl border border-border/65 bg-card shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <MessagesSquare className="size-4 shrink-0 text-brand-text" aria-hidden="true" />
          <span className="truncate text-[13px] font-semibold text-foreground">
            {discussion.topic}
          </span>
          <span
            className={cn(
              'shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium',
              badge.badgeClass
            )}
          >
            {badge.label}
          </span>
          <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
            {t('discussion.messageCount', {
              count: discussion.messageCount,
              defaultValue: '{{count}} msgs'
            })}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => setPeekOpen((open) => !open)}
            aria-expanded={peekOpen}
          >
            {peekOpen ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
            <span>
              {peekOpen ? t('discussion.hidePeek', 'Hide') : t('discussion.peek', 'Peek')}
            </span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={!daemon || busy}
            onClick={() => {
              if (!daemon) return
              void useThreadDiscussionsStore
                .getState()
                .requestCloseDiscussion(daemon, threadId, discussion.id)
            }}
          >
            {t('discussion.requestSummary', 'Summarize')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={!daemon || busy}
            onClick={() => {
              if (!daemon) return
              void useThreadDiscussionsStore
                .getState()
                .forceCloseDiscussion(daemon, threadId, discussion.id)
            }}
            className="text-muted-foreground hover:text-destructive"
          >
            <Square className="size-2.5 fill-current" />
            <span>{t('discussion.stop', 'Stop')}</span>
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 px-3 pb-2.5">
        {discussion.participants.map((participant) => {
          const agent = agentsById.get(participant.agentId)
          if (!agent) return null
          const activity = resolveParticipantActivity(agent.id, streamingAnchors, waitingMessageIds)
          return (
            <div
              key={agent.id}
              className="inline-flex items-center gap-1.5 rounded-lg bg-muted/50 px-2 py-1 text-xs text-foreground"
            >
              <AgentAvatar agent={agent} size="sm" activity={activity} className="size-7" />
              <span className="max-w-28 truncate font-medium">{agent.name}</span>
            </div>
          )
        })}
      </div>

      {discussion.status === 'paused_guard' && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 bg-status-attention/10 px-3 py-2 text-xs">
          <span className="min-w-0 flex-1 text-foreground">
            {discussion.guardReason ??
              t('discussion.statusPaused', 'Paused by discussion guardrail')}
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              size="xs"
              disabled={!daemon || busy}
              onClick={() => {
                if (!daemon) return
                void useThreadDiscussionsStore
                  .getState()
                  .approveDiscussion(daemon, threadId, discussion.id)
              }}
            >
              <Check className="size-3" />
              <span>{t('discussion.approveContinue', 'Approve & Continue')}</span>
            </Button>
            <Button
              type="button"
              size="xs"
              variant="secondary"
              disabled={!daemon || busy}
              onClick={() => {
                if (!daemon) return
                void useThreadDiscussionsStore
                  .getState()
                  .requestCloseDiscussion(daemon, threadId, discussion.id)
              }}
            >
              {t('discussion.requestSummary', 'Summarize')}
            </Button>
          </div>
        </div>
      )}

      {peekOpen && daemon && (
        <DiscussionPeekDrawer
          daemon={daemon}
          threadId={threadId}
          discussionId={discussion.id}
          agentsById={agentsById}
        />
      )}
    </section>
  )
})
