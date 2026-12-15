import type { Agent, ThreadDiscussion } from '@cowoo/shared'
import { MessagesSquare } from 'lucide-react'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { AgentAvatar } from '@/components/avatar/AgentAvatar'

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(1, Math.round(ms / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  if (minutes === 0) return `${seconds}s`
  return `${minutes}m ${seconds}s`
}

export const ClosedDiscussionBar = memo(function ClosedDiscussionBar({
  discussion,
  agentsById
}: {
  readonly discussion: ThreadDiscussion
  readonly agentsById: ReadonlyMap<string, Agent>
}) {
  const { t } = useTranslation()
  const durationLabel =
    discussion.closedAt != null ? formatDuration(discussion.closedAt - discussion.createdAt) : null

  return (
    <div className="mb-1.5 flex flex-wrap items-center gap-2 rounded-lg border border-border/60 bg-muted/35 px-3 py-1.5 text-xs text-muted-foreground">
      <MessagesSquare className="size-3.5 shrink-0 text-brand-text" aria-hidden="true" />
      <span className="min-w-0 truncate font-medium text-foreground">{discussion.topic}</span>
      <span className="flex shrink-0 items-center -space-x-1">
        {discussion.participants.map((participant) => {
          const agent = agentsById.get(participant.agentId)
          if (!agent) return null
          return (
            <AgentAvatar
              key={agent.id}
              agent={agent}
              size="sm"
              className="size-5 ring-1 ring-background"
            />
          )
        })}
      </span>
      <span className="shrink-0 tabular-nums">
        {t('discussion.closedSummary', {
          count: discussion.messageCount,
          duration: durationLabel ?? '',
          defaultValue: durationLabel ? '{{count}} peer msgs · {{duration}}' : '{{count}} peer msgs'
        })}
      </span>
    </div>
  )
})
